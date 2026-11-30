import express, { Router, type RequestHandler } from 'express';
import type { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';
import {
  STATUS_RESPONSE_MEDIA_TYPE,
  type StatusResponseService,
} from '../services/status-response.js';
import { credentialIdsBody, issuerIdParams } from './schemas.js';
import { noStorePublic, quietLogs, statusLimiter } from './status.routes.js';

/** What logs show instead of the URL. */
export const ISSUER_STATUS_ROUTE_TEMPLATE = '/api/v1/issuers/:issuerId/status';
/** Any case, as Express matches it. */
const ISSUER_STATUS_PATH = /^\/api\/v1\/issuers\/[^/]+\/status\/?$/i;
export const isIssuerStatusPath = (path: string) => ISSUER_STATUS_PATH.test(path);

/** 50 ids are about 2 KB. */
const BODY_LIMIT = '16kb';

/**
 * POST <issuer identifier>/status – PUBLIC, signed status of up to 50 credentials of one issuer, for
 * wallets (Decision 033, docs/api/status-api.md).
 *
 * - The ids are in the body, so no URL, proxy log or referrer ever has them.
 * - Rate limited per client IP like GET /status, with a counter of its own: one request counts one,
 *   whatever its number of ids. Counted before the body is read.
 * - Cache-Control: no-store; CORS for any origin, POST only (app.ts).
 * - Mounted before the API's JSON parser (own, smaller body limit). Errors in the API's format.
 * - Logged at DEBUG only, with the number of ids; never an id, the nonce or the answer.
 */
export function issuerStatusRouter(deps: {
  responses?: StatusResponseService;
  rateLimit: { max: number; windowMinutes: number };
}): Router {
  const router = Router();

  const answer: RequestHandler = async (req, res) => {
    if (!deps.responses) {
      throw new AppError(503, 'STATUS_UNAVAILABLE', 'The status service is not available');
    }
    const { params, body } = getValidated<{
      params: z.infer<typeof issuerIdParams>;
      body: z.infer<typeof credentialIdsBody>;
    }>(res);
    const jws = await deps.responses.create(params.issuerId, body.credentialIds, body.nonce);
    req.log?.debug(
      { issuerId: params.issuerId, count: body.credentialIds.length },
      'Credential statuses requested',
    );
    res.set('Content-Type', STATUS_RESPONSE_MEDIA_TYPE).send(Buffer.from(jws));
  };

  router.post(
    ISSUER_STATUS_ROUTE_TEMPLATE,
    noStorePublic,
    statusLimiter(deps.rateLimit),
    quietLogs,
    express.json({ limit: BODY_LIMIT }),
    validate({ params: issuerIdParams, body: credentialIdsBody }),
    answer,
  );
  return router;
}
