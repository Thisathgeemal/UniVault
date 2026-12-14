import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';
import type { RecoveryRequestsService } from '../services/recovery-requests.service.js';

export const createRequestBody = z.strictObject({
  // checked as a public EC P-256 key by the service (validateHolderPublicJwk)
  request_public_jwk: z.record(z.string(), z.unknown()),
});
const requestParams = z.object({ requestId: z.string().max(64) });

export interface WalletRecoveryRouterDeps {
  requests?: RecoveryRequestsService;
  /** Per IP address (RECOVERY_REQUEST_RATE_LIMIT_MAX per RECOVERY_REQUEST_RATE_LIMIT_WINDOW_MINUTES). */
  rateLimit: { max: number; windowMinutes: number };
}

/**
 * /api/v1/wallet/recovery-requests – the recovery request mailbox of a NEW phone (FR-WAL-04; Decision 091;
 * docs/api/recovery-requests-api.md). No login: the request key is the credential.
 *   POST /                       { request_public_jwk } → 201 { id, public_code, expires_at }
 *   GET  /:requestId             DPoP header (htm GET) by the request key → { status, expires_at, items }
 *   POST /:requestId/cancel      DPoP header (htm POST, htu …/cancel) → { status }
 * A missing, bad or replayed proof is 401; an unknown, expired or other key's request the same 404. Logged: the request
 * id and the action; never the code, key, proof or an offer. Every answer is no-store.
 */
export function walletRecoveryRouter(deps: WalletRecoveryRouterDeps): Router {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: deps.rateLimit.windowMinutes * 60_000,
      limit: deps.rateLimit.max,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) =>
        next(new AppError(429, 'RATE_LIMITED', 'Too many recovery requests. Try again later.')),
    }),
  );
  const service = () => {
    if (!deps.requests)
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Recovery service is not available');
    return deps.requests;
  };

  router.post('/', validate({ body: createRequestBody }), async (req, res) => {
    const { body } = getValidated<{ body: z.infer<typeof createRequestBody> }>(res);
    const created = await service().create(body.request_public_jwk);
    req.log?.info(
      { requestId: created.id, action: 'recovery_request_create' },
      'Recovery request created',
    );
    res
      .status(201)
      .set('Cache-Control', 'no-store')
      .json({ id: created.id, public_code: created.publicCode, expires_at: created.expiresAt });
  });

  router.get('/:requestId', validate({ params: requestParams }), async (req, res) => {
    const { params } = getValidated<{ params: z.infer<typeof requestParams> }>(res);
    const view = await service().poll(params.requestId, req.get('DPoP'));
    req.log?.debug(
      {
        requestId: params.requestId,
        items: view.items.length,
        offers: view.items.filter((i) => i.offer !== null).length,
        action: 'recovery_request_poll',
      },
      'Recovery request polled',
    );
    res.set('Cache-Control', 'no-store').json({
      status: view.status,
      expires_at: view.expiresAt,
      items: view.items.map((item) => ({
        item_id: item.itemId,
        issuer_name: item.issuerName,
        credential_type: item.credentialType,
        case_status: item.caseStatus,
        offer: item.offer,
        restored: item.restored,
        replaced: item.replaced
          ? {
              credential_type: item.replaced.credentialType,
              deactivated_at: item.replaced.deactivatedAt,
            }
          : null,
      })),
    });
  });

  router.post('/:requestId/cancel', validate({ params: requestParams }), async (req, res) => {
    const { params } = getValidated<{ params: z.infer<typeof requestParams> }>(res);
    const result = await service().cancel(params.requestId, req.get('DPoP'));
    req.log?.info(
      { requestId: params.requestId, status: result.status, action: 'recovery_request_close' },
      'Recovery request closed',
    );
    res.set('Cache-Control', 'no-store').json({ status: result.status });
  });

  return router;
}
