import { asc, eq } from 'drizzle-orm';
import { Router } from 'express';
import type { AuthMiddleware } from '../auth/middleware.js';
import type { Db } from '../db/client.js';
import { issuerStaff } from '../db/schema.js';
import { AppError } from '../lib/errors.js';

/** /api/v1/staff – staff of the logged-in admin's own issuer (admin only). Read-only. */
export function staffRouter(deps: { auth: AuthMiddleware; db?: Db; now?: () => Date }): Router {
  const now = deps.now ?? (() => new Date());
  const router = Router();
  router.get('/', deps.auth.requireAuth, deps.auth.requireRole('admin'), async (req, res) => {
    if (!deps.db || !req.auth)
      throw new AppError(503, 'AUTH_UNAVAILABLE', 'Database not available');
    const staff = await deps.db
      .select({
        id: issuerStaff.id,
        email: issuerStaff.email,
        displayName: issuerStaff.displayName,
        role: issuerStaff.role,
        isActive: issuerStaff.isActive,
        lastLoginAt: issuerStaff.lastLoginAt,
        lockedUntil: issuerStaff.lockedUntil,
      })
      .from(issuerStaff)
      .where(eq(issuerStaff.issuerId, req.auth.issuer.id)) // never other issuers' staff
      .orderBy(asc(issuerStaff.email));
    // a lockout that has ended is none; the number of failed attempts is nobody's business
    const at = now();
    res.set('Cache-Control', 'no-store').json({
      staff: staff.map((s) => ({
        ...s,
        lockedUntil: s.lockedUntil && s.lockedUntil > at ? s.lockedUntil : null,
      })),
    });
  });
  return router;
}
