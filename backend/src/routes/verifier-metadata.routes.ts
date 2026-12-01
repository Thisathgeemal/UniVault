import { Router } from 'express';
import { AppError } from '../lib/errors.js';
import { PLATFORM_METADATA_PATH } from '../lib/issuer-identifier.js';
import { validate } from '../middleware/validate.js';
import type { VerifierMetadataService } from '../services/verifier-metadata.service.js';
import { verifierIdParams } from './schemas.js';

/** Brief: a withdrawn verification and a rotated key must spread quickly. */
export const VERIFIER_METADATA_CACHE_SECONDS = 60;

/**
 * PUBLIC identity of verifiers for wallets (Decision 039). No login.
 *   GET /.well-known/univault-verifier/api/v1/verifiers/:verifierId   JSON, or with
 *       `Accept: application/jwt` the same signed by the platform
 *   GET /.well-known/univault-platform                                 the platform's keys
 */
export function verifierMetadataRouter(deps: { metadata?: VerifierMetadataService }): Router {
  const router = Router();
  const service = () => {
    if (!deps.metadata) throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Metadata is not available');
    return deps.metadata;
  };
  const CACHE = `public, max-age=${VERIFIER_METADATA_CACHE_SECONDS}`;

  router.get(
    '/.well-known/univault-verifier/api/v1/verifiers/:verifierId',
    validate({ params: verifierIdParams }),
    async (req, res) => {
      const id = String(req.params.verifierId);
      res.vary('Accept');
      if (req.accepts(['application/json', 'application/jwt']) === 'application/jwt') {
        const jws = await service().signedMetadata(id);
        res
          .set('Cache-Control', CACHE)
          .set('Content-Type', 'application/jwt')
          .send(Buffer.from(jws));
        return;
      }
      const document = await service().metadata(id);
      res.set('Cache-Control', CACHE).json(document);
    },
  );

  router.get(PLATFORM_METADATA_PATH, async (_req, res) => {
    const document = await service().platform();
    res.set('Cache-Control', CACHE).json(document);
  });
  return router;
}
