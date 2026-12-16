import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { STAFF_LANGUAGES, type AuthService } from '../auth/auth-service.js';
import type { PortalAuthMiddleware } from '../auth/middleware.js';
import { PORTALS } from '../auth/tokens.js';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';

export const loginBody = z.object({
  email: z.string().trim().pipe(z.email().max(254)), // tolerate pasted spaces
  password: z.string().min(1).max(200),
  portal: z.enum(PORTALS),
});

/** PATCH /auth/me: only the language preference may change (Decision 094). */
export const profileBody = z.strictObject({ preferredLanguage: z.enum(STAFF_LANGUAGES) });

/**
 * /api/v1/auth – staff login, for the issuer portal and the verifier portal (Decision 037).
 *   POST /login   { email, password, portal } → { accessToken, tokenType, expiresIn, staff }
 *   GET  /me      current staff member, portal, role, organisation and language preference (token of either portal)
 *   PATCH /me     { preferredLanguage: 'en' | 'si' } → { staff } (Decision 094; token of either portal)
 *   POST /logout  204 – the portal discards its token (tokens are short-lived)
 */
export function authRouter(deps: {
  authService?: AuthService;
  auth: PortalAuthMiddleware['any'];
  rateLimit: { max: number; windowMinutes: number };
}): Router {
  const router = Router();

  // Limit login attempts per client IP, on top of the per-account lockout
  const loginLimiter = rateLimit({
    windowMs: deps.rateLimit.windowMinutes * 60_000,
    limit: deps.rateLimit.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(
        new AppError(
          429,
          'RATE_LIMITED',
          'Too many login attempts from this address. Try again later.',
        ),
      ),
  });

  router.post('/login', loginLimiter, validate({ body: loginBody }), async (req, res) => {
    if (!deps.authService)
      throw new AppError(503, 'AUTH_UNAVAILABLE', 'Authentication service is not available');
    const { body } = getValidated<{ body: z.infer<typeof loginBody> }>(res);
    try {
      const result = await deps.authService.login(body.email, body.password, body.portal);
      req.log?.info(
        {
          staffId: result.staff.id,
          organisationId: result.staff.organisation.id,
          portal: result.staff.portal,
          role: result.staff.role,
        },
        'Staff login succeeded',
      );
      res.json(result);
    } catch (err) {
      if (err instanceof AppError)
        req.log?.warn(
          { email: body.email, portal: body.portal, code: err.code },
          'Staff login failed',
        );
      throw err;
    }
  });

  router.get('/me', deps.auth.requireAuth, (req, res) => {
    res.json({ staff: req.session });
  });

  router.patch('/me', deps.auth.requireAuth, validate({ body: profileBody }), async (req, res) => {
    if (!deps.authService)
      throw new AppError(503, 'AUTH_UNAVAILABLE', 'Authentication service is not available');
    const session = req.session!;
    const { body } = getValidated<{ body: z.infer<typeof profileBody> }>(res);
    const staff = await deps.authService.setPreferredLanguage(
      session.id,
      session.portal,
      body.preferredLanguage,
    );
    // the session was checked a moment ago: gone now = deactivated in between, like any ended session
    if (!staff) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    req.log?.info(
      { staffId: staff.id, portal: staff.portal, language: staff.preferredLanguage },
      'Staff language preference saved',
    );
    res.set('Cache-Control', 'no-store').json({ staff });
  });

  router.post('/logout', deps.auth.requireAuth, (req, res) => {
    req.log?.info({ staffId: req.session?.id, portal: req.session?.portal }, 'Staff logout');
    res.status(204).end();
  });

  return router;
}
