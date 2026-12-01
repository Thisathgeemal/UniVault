import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';
import type { VerificationSessionsService } from '../services/verification-sessions.service.js';
import { verificationHandleParams } from './schemas.js';

/** RFC 9101 §10.2; OpenID4VP 1.0 §5.10.1. */
export const REQUEST_OBJECT_MEDIA_TYPE = 'application/oauth-authz-req+jwt';

const ROUTE = '/api/v1/verifications/:handle';
/** Any case, as Express matches it. */
const VERIFICATION_PATH = /^\/api\/v1\/verifications\/[^/]+(?:\/(request|response))?\/?$/i;
/** What logs show instead of the URL (the handle opens the request), or null for another path. */
export function verificationRouteTemplate(path: string): string | null {
  const match = VERIFICATION_PATH.exec(path);
  return match && (match[1] ? `${ROUTE}/${match[1].toLowerCase()}` : ROUTE);
}

/**
 * The PUBLIC side of verification sessions, for wallets (OpenID4VP 1.0, Decision 041). No login.
 *   GET  /api/v1/verifications/:handle/request    the signed request object (request_uri)
 *   POST /api/v1/verifications/:handle/response   the answer (response_uri): NOT IMPLEMENTED YET
 *
 * Mounted before the API's JSON parser, with no parser of its own: no body is ever read. HEAD is refused, because
 * Express would run the GET handler for it and use up a fetch. Rate limited per client IP (both together).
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
    async (_req, res) => {
      await service().receiveResponse(handleOf(res));
    },
  );
  // The general 404 quotes the path, and so would the log: not here, where it holds the handle
  router.use('/api/v1/verifications', () => {
    throw new AppError(404, 'NOT_FOUND', 'Route not found');
  });
  return router;
}
