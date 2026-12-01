import { Router } from 'express';
import { z } from 'zod';
import type { AuthMiddleware } from '../auth/middleware.js';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';
import type { CredentialOffersService } from '../services/credential-offers.service.js';

export const createOfferBody = z.object({
  credentialId: z.uuid('must be a UUID'),
});

export const offerIdParams = z.object({ offerId: z.uuid('must be a UUID') });

/**
 * /api/v1/credential-offers – pre-authorised offers shown as QR codes (FR-ISS-01).
 *   POST /             officer/admin – create a one-time offer for a pending credential
 *   GET  /:offerId     offer status for the portal to poll (never the code)
 *   POST /:offerId/cancel   officer/admin – cancel an active offer (its code stops working)
 * The wallet redeems an offer at its issuer's token and credential endpoints
 * (openid4vci.routes.ts).
 */
export function credentialOffersRouter(
  auth: AuthMiddleware,
  offers?: CredentialOffersService,
): Router {
  const router = Router();
  const service = () => {
    if (!offers)
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Credential offer service is not available');
    return offers;
  };

  router.post(
    '/',
    auth.requireAuth,
    auth.requireRole('issuer_officer', 'issuer_admin'),
    validate({ body: createOfferBody }),
    async (req, res) => {
      const { body } = getValidated<{ body: z.infer<typeof createOfferBody> }>(res);
      const { invalidatedOfferIds, ...offer } = await service().createOffer(
        req.auth!,
        body.credentialId,
      );
      // Log identifiers only – never the pre-authorised code
      req.log?.info(
        {
          offerId: offer.offerId,
          credentialId: offer.credentialId,
          issuerId: req.auth?.issuer.id,
          staffId: req.auth?.id,
          invalidatedOfferIds,
        },
        'Credential offer created',
      );
      // The response carries a one-time secret: no browser or proxy may keep a copy
      res
        .status(201)
        .location(`${req.baseUrl}/${offer.offerId}`)
        .set('Cache-Control', 'no-store')
        .json(offer);
    },
  );

  router.get(
    '/:offerId',
    auth.requireAuth,
    validate({ params: offerIdParams }),
    async (req, res) => {
      const offer = await service().getOffer(req.auth!, String(req.params.offerId));
      res.set('Cache-Control', 'no-store').json(offer); // polled: always fresh
    },
  );

  router.post(
    '/:offerId/cancel',
    auth.requireAuth,
    auth.requireRole('issuer_officer', 'issuer_admin'),
    validate({ params: offerIdParams }),
    async (req, res) => {
      const offer = await service().cancelOffer(req.auth!, String(req.params.offerId));
      // Identifiers only: the code is not known here (only its hash is stored) and never logged
      req.log?.info(
        {
          offerId: offer.offerId,
          credentialId: offer.credentialId,
          issuerId: req.auth?.issuer.id,
          staffId: req.auth?.id,
        },
        'Credential offer cancelled',
      );
      res.set('Cache-Control', 'no-store').json(offer);
    },
  );

  return router;
}
