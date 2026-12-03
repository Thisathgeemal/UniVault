import express, {
  Router,
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import { ZodError, type z } from 'zod';
import { AppError } from '../lib/errors.js';
import { OAuthError } from '../lib/oauth-error.js';
import { getValidated, validate } from '../middleware/validate.js';
import type { VerificationSession } from '../db/schema.js';
import {
  RESPONSE_MALFORMED,
  RESPONSE_NOT_AVAILABLE,
  type VerificationSessionsService,
} from '../services/verification-sessions.service.js';
import { verificationHandleParams } from './schemas.js';

/** RFC 9101 §10.2; OpenID4VP 1.0 §5.10.1. */
export const REQUEST_OBJECT_MEDIA_TYPE = 'application/oauth-authz-req+jwt';
/** A presentation with a photo (40 KB of image data, Decision 020) and its disclosures fits with room to spare. */
export const RESPONSE_BODY_LIMIT = '256kb';

const ROUTE = '/api/v1/verifications/:handle';
/** Any case, as Express matches it. */
const VERIFICATION_PATH = /^\/api\/v1\/verifications\/[^/]+(?:\/(request|response))?\/?$/i;
/**
 * The UniVault extension parameter of the response endpoint's 200 body (Decision 049, verification-sessions-api.md §4.3): the
 * outcome of a processed presentation, for the holder (the data subject). ONLY `accepted` or `rejected`: never a reason
 * code, a check or any other detail, which would turn the endpoint into an oracle for forged presentations.
 */
export const HOLDER_OUTCOME_PARAMETER = 'univault_outcome';
export type HolderOutcome = 'accepted' | 'rejected';

/**
 * The 200 body: `{ univault_outcome }` when a presentation was checked (the session is now verified or rejected), `{}`
 * otherwise (a decline, or a session cancelled or expired while it was checked: nothing to tell).
 */
export function responseBody(session: Pick<VerificationSession, 'status'>): {
  [HOLDER_OUTCOME_PARAMETER]?: HolderOutcome;
} {
  if (session.status === 'verified') return { [HOLDER_OUTCOME_PARAMETER]: 'accepted' };
  if (session.status === 'rejected') return { [HOLDER_OUTCOME_PARAMETER]: 'rejected' };
  return {};
}

/** What logs show instead of the URL (the handle opens the request), or null for another path. */
export function verificationRouteTemplate(path: string): string | null {
  const match = VERIFICATION_PATH.exec(path);
  return match && (match[1] ? `${ROUTE}/${match[1].toLowerCase()}` : ROUTE);
}

/**
 * The PUBLIC side of verification sessions, for wallets (OpenID4VP 1.0, Decisions 041 and 042). No login.
 *   GET  /api/v1/verifications/:handle/request    the signed request object (request_uri)
 *   POST /api/v1/verifications/:handle/response   the answer (response_uri, direct_post, §8.2): a presentation or an
 *                                                 error (§8.5); 200 { univault_outcome } for a checked
 *                                                 presentation (Decision 049), 200 {} for a decline, or an OAuth
 *                                                 error (400 invalid_request)
 *
 * Mounted before the API's JSON parser. Only the response route reads a body: form-encoded, at most
 * RESPONSE_BODY_LIMIT, never logged or stored (only a whitelisted error code is kept). HEAD is refused, because Express
 * would run the GET handler for it and use up a fetch. Rate limited per client IP (both together).
 */
export function verificationsRouter(deps: {
  sessions?: VerificationSessionsService;
  rateLimit: { max: number; windowMinutes: number };
}): Router {
  const router = Router();
  const service = () => {
    if (!deps.sessions)
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Verification is not available');
    return deps.sessions;
  };
  const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
  const limiter = rateLimit({
    windowMs: deps.rateLimit.windowMinutes * 60_000,
    limit: deps.rateLimit.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(
        new AppError(429, 'RATE_LIMITED', 'Too many requests from this address. Try again later.'),
      ),
  });
  const handleOf = (res: Parameters<RequestHandler>[1]) =>
    getValidated<{ params: z.infer<typeof verificationHandleParams> }>(res).params.handle;

  router.use('/api/v1/verifications', noStore);
  router.head(`${ROUTE}/request`, () => {
    throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use GET');
  });
  router.get(
    `${ROUTE}/request`,
    limiter,
    validate({ params: verificationHandleParams }),
    async (req, res) => {
      const { jws, session } = await service().requestObject(handleOf(res));
      req.log?.info(
        { sessionId: session.id, templateId: session.templateId, fetches: session.fetches },
        'Verification request fetched',
      );
      res.set('Content-Type', REQUEST_OBJECT_MEDIA_TYPE).send(Buffer.from(jws));
    },
  );
  router.post(
    `${ROUTE}/response`,
    limiter,
    validate({ params: verificationHandleParams }),
    express.urlencoded({ extended: false, limit: RESPONSE_BODY_LIMIT, parameterLimit: 10 }),
    async (req: Request, res: Response) => {
      // Not form-encoded: no body at all (express.urlencoded leaves req.body undefined)
      const form: unknown = req.body ?? {};
      const result = await service().receiveResponse(handleOf(res), form);
      if (!result.ok) {
        req.log?.info(
          { ...(result.sessionId ? { sessionId: result.sessionId } : {}), error: result.error },
          'Verification response refused',
        );
        throw new OAuthError(400, result.error, result.description);
      }
      const { session, from } = result;
      req.log?.info(
        {
          sessionId: session.id,
          organisationId: session.organisationId,
          from,
          to: session.status,
          reasonCode: session.outcomeReasonCode,
        },
        'Verification response received',
      );
      if (result.disclosuresNotStored)
        req.log?.warn(
          { sessionId: session.id },
          'Verification disclosures not stored: the data key is not available',
        );
      res.status(200).json(responseBody(session));
    },
    responseErrors,
  );
  // The general 404 quotes the path, and so would the log: not here, where it holds the handle
  router.use('/api/v1/verifications', () => {
    throw new AppError(404, 'NOT_FOUND', 'Route not found');
  });
  return router;
}

/**
 * Every error of the response route in the OAuth format { error, error_description } (RFC 6749 §5.2; OpenID4VP 1.0
 * defines no error answer of the response endpoint): a malformed handle or body is invalid_request, so is anything a
 * wallet cannot answer any more. Never the body, never the error's own message.
 */
const responseErrors: ErrorRequestHandler = (err: unknown, req, res, next) => {
  /* v8 ignore next 4 -- the route answers only at its very end */
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = (err as { status?: unknown } | null)?.status;
  let answer: OAuthError;
  if (err instanceof OAuthError) answer = err;
  else if (err instanceof AppError && err.status === 429)
    answer = new OAuthError(429, 'temporarily_unavailable', 'Too many requests. Try again later');
  else if (err instanceof AppError && err.status === 503)
    answer = new OAuthError(503, 'temporarily_unavailable', 'Verification is not available');
  else if (err instanceof ZodError)
    // a malformed address: like an unknown one
    answer = new OAuthError(400, 'invalid_request', RESPONSE_NOT_AVAILABLE);
  else if (
    !(err instanceof AppError) &&
    typeof status === 'number' &&
    status >= 400 &&
    status < 500
  )
    // body parser: malformed, too large, unknown charset
    answer = new OAuthError(status === 413 ? 413 : 400, 'invalid_request', RESPONSE_MALFORMED);
  else {
    next(err); // the central handler: 500 without details, logged without the body
    return;
  }
  if (answer.status !== 400)
    req.log?.warn({ error: answer.error, status: answer.status }, answer.message);
  res.status(answer.status).json({ error: answer.error, error_description: answer.message });
};
