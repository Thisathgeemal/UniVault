import { Router } from 'express';
import type { AuthMiddleware } from '../auth/middleware.js';
import type { Db } from '../db/client.js';
import { AppError } from '../lib/errors.js';
import { listPortalStaff } from '../services/organisation-staff.service.js';

/** /api/v1/staff – issuer portal staff of the logged-in admin's own organisation. Read-only. */
export function staffRouter(deps: { auth: AuthMiddleware; db?: Db; now?: () => Date }): Router {
  const now = deps.now ?? (() => new Date());
  const router = Router();
  router.get(
    '/',
    deps.auth.requireAuth,
    deps.auth.requireRole('issuer_admin'),
    async (req, res) => {
      if (!deps.db || !req.auth)
        throw new AppError(503, 'AUTH_UNAVAILABLE', 'Database not available');
      const staff = await listPortalStaff(deps.db, req.auth.issuer.id, 'issuer', now());
      res.set('Cache-Control', 'no-store').json({ staff });
    },
  );
  return router;
}
