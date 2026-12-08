import { performance } from 'node:perf_hooks';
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
import type { SubmissionRefusal, VerificationSession } from '../db/schema.js';
import {
  parseDeviceHint,
  WALLET_HEADER,
  type NetworkHinter,
  type WalletContext,
} from '../services/verification-events.js';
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
 *
 * Verification events (Decision 062): the wallet's `UniVault-Wallet` header (platform and version only) and a network
 * hint (a keyed hash of the address prefix, Decision 063) go with the fetch and the answer. Refusals the service never
 * sees (wrong media type, too large, a malformed address, the rate limit: its first refusal per window only) are
 * recorded here as submission_refused; recording never changes an answer.
 */
export function verificationsRouter(deps: {
  sessions?: VerificationSessionsService;
  rateLimit: { max: number; windowMinutes: number };
  /** Server-Timing on the two answers (VERIFICATION_SERVER_TIMING, Decision 067): durations only. Default off. */
  serverTiming?: boolean;
  /** The network hint of a request's address (createNetworkHinter()); without it hints are null. */
  networkHint?: NetworkHinter;
  now?: () => Date;
}): Router {
  const router = Router();
  const now = deps.now ?? (() => new Date());
  const service = () => {
    if (!deps.sessions)
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Verification is not available');
    return deps.sessions;
  };
  /** Never the raw header or address: the parsed platform and version, and the keyed hash of the prefix. */
  const walletContext = async (req: Request): Promise<WalletContext> => ({
    device: parseDeviceHint(req.get(WALLET_HEADER)),
    networkHint: deps.networkHint
      ? await deps.networkHint(req.ip ?? req.socket.remoteAddress, now())
      : null,
  });
  /** A refusal the service never saw (never throws: the sessions service reports a failure itself). */
  const recordRefusal = async (req: Request, handle: string | null, reason: SubmissionRefusal) => {
    if (!deps.sessions) return;
    await deps.sessions.recordRefusal(handle, reason, await walletContext(req));
  };
  /** The handle of a request, if it is well-formed; null otherwise. */
  const handleOfRequest = (req: Request): string | null => {
    const parsed = verificationHandleParams.safeParse(req.params);
    return parsed.success ? parsed.data.handle : null;
  };
  /**
   * `Server-Timing: <metric>;dur=<ms>` for NFR-07 (Decision 067): the service call's duration, one decimal, nothing else
   * (no description, no identifier). Only on a successful answer, and only when configured.
   */
  const serverTiming = (res: Response, metric: 'request' | 'handling', started: number) => {
    if (deps.serverTiming)
      res.setHeader('Server-Timing', `${metric};dur=${(performance.now() - started).toFixed(1)}`);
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
    handler: (req, _res, next) => {
      const refuse = () =>
        next(
          new AppError(
            429,
            'RATE_LIMITED',
            'Too many requests from this address. Try again later.',
          ),
        );
      // a submission over the limit: recorded once per window and address (the first refusal), so that a flood of
      // refused requests cannot become a flood of rows
      const info = (req as Request & { rateLimit?: { used: number; limit: number } }).rateLimit;
      if (req.method === 'POST' && info && info.used === info.limit + 1)
        void recordRefusal(req, handleOfRequest(req), 'rate_limited').finally(refuse);
      else refuse();
    },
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
      const context = await walletContext(req);
      const started = performance.now();
      const { jws, session } = await service().requestObject(handleOf(res), context);
      serverTiming(res, 'request', started);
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
      if (!req.is('application/x-www-form-urlencoded')) {
        // not form-encoded (express.urlencoded left no body): refused as before, now with its own event
        await recordRefusal(req, handleOf(res), 'unsupported_content_type');
        req.log?.info({ error: 'invalid_request' }, 'Verification response refused');
        throw new OAuthError(400, 'invalid_request', RESPONSE_MALFORMED);
      }
      const form: unknown = req.body ?? {};
      const context = await walletContext(req);
      const started = performance.now();
      const result = await service().receiveResponse(handleOf(res), form, context);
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
      serverTiming(res, 'handling', started);
      res.status(200).json(responseBody(session));
    },
    responseErrors((req, reason) => {
      let handle: string | null = null;
      try {
        handle = handleOfRequest(req);
      } catch {
        handle = null;
      }
      return recordRefusal(req, handle, reason);
    }),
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
const responseErrors =
  (record: (req: Request, reason: SubmissionRefusal) => Promise<void>): ErrorRequestHandler =>
  (err: unknown, req, res, next) => {
    /* v8 ignore next 4 -- the route answers only at its very end */
    if (res.headersSent) {
      next(err);
      return;
    }
    // refusals that never reached the service get their event (Decision 062); the rate limiter recorded its own
    let refusal: SubmissionRefusal | null = null;
    const status = (err as { status?: unknown } | null)?.status;
    let answer: OAuthError;
    if (err instanceof OAuthError) answer = err;
    else if (err instanceof AppError && err.status === 429)
      answer = new OAuthError(429, 'temporarily_unavailable', 'Too many requests. Try again later');
    else if (err instanceof AppError && err.status === 503)
      answer = new OAuthError(503, 'temporarily_unavailable', 'Verification is not available');
    else if (err instanceof ZodError) {
      // a malformed address: like an unknown one
      answer = new OAuthError(400, 'invalid_request', RESPONSE_NOT_AVAILABLE);
      refusal = 'unknown_state';
    } else if (
      !(err instanceof AppError) &&
      typeof status === 'number' &&
      status >= 400 &&
      status < 500
    ) {
      // body parser: malformed, too large, unknown charset
      answer = new OAuthError(status === 413 ? 413 : 400, 'invalid_request', RESPONSE_MALFORMED);
      refusal =
        status === 413 ? 'oversized' : status === 415 ? 'unsupported_content_type' : 'malformed';
    } else {
      next(err); // the central handler: 500 without details, logged without the body
      return;
    }
    const send = () => {
      if (answer.status !== 400)
        req.log?.warn({ error: answer.error, status: answer.status }, answer.message);
      res.status(answer.status).json({ error: answer.error, error_description: answer.message });
    };
    if (refusal) void record(req, refusal).finally(send);
    else send();
  };
