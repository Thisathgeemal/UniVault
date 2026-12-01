import { Router } from 'express';
import { z } from 'zod';
import type { VerifierSession } from '../auth/auth-service.js';
import type { VerifierAuthMiddleware } from '../auth/middleware.js';
import type { Db } from '../db/client.js';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';
import { listPortalStaff } from '../services/organisation-staff.service.js';
import type { VerifierProfileService } from '../services/verifier-profile.service.js';

/**
 * Holders are shown these texts when they decide whether to share data, so nothing that changes how
 * the text around it reads: no control characters, no bidirectional overrides. ZWJ and ZWNJ stay
 * allowed (Sinhala needs them).
 */
const UNSAFE_TEXT = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u;
const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !UNSAFE_TEXT.test(value), 'must not contain control characters');

/** https, a public host name (no IP address, no localhost), an optional path, nothing else. */
const website = z
  .string()
  .trim()
  .max(200)
  .pipe(z.url({ protocol: /^https$/, hostname: z.regexes.domain, message: 'must be an https URL' }))
  .transform((value) => new URL(value))
  .refine(
    (url) => !url.username && !url.password && !url.search && !url.hash && !url.port,
    'must be https://host or https://host/path',
  )
  .transform((url) => url.href)
  // escaping (a path in Sinhala) makes it longer
  .refine((href) => href.length <= 200, 'must be at most 200 characters');

export const verifierProfileBody = z
  .strictObject({
    displayName: text(2, 120).optional(),
    website: website.nullable().optional(),
    description: text(1, 500).nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'must change at least one field',
  });

/**
 * /api/v1/verifier – the verifier portal (Decision 037, docs/api/verifier-api.md). The organisation
 * is always the signed-in staff member's own: no path, query or body names one.
 *   GET   /profile  any verifier role   the organisation's verifier profile
 *   PATCH /profile  verifier_admin      { displayName?, website?, description? }
 *   GET   /staff    verifier_admin      staff with a role in the verifier portal; read-only
 */
export function verifierRouter(deps: {
  auth: VerifierAuthMiddleware;
  now: () => Date;
  db?: Db;
  profiles?: VerifierProfileService;
}): Router {
  const router = Router();
  router.use(deps.auth.requireAuth, (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const service = () => {
    if (!deps.profiles || !deps.db)
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Verifier service is not available');
    return { profiles: deps.profiles, db: deps.db };
  };
  const staffOf = (req: { verifier?: VerifierSession }) => {
    if (!req.verifier) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    return req.verifier;
  };

  router.get('/profile', async (req, res) => {
    res.json({ profile: await service().profiles.get(staffOf(req)) });
  });

  router.patch(
    '/profile',
    deps.auth.requireRole('verifier_admin'),
    validate({ body: verifierProfileBody }),
    async (req, res) => {
      const staff = staffOf(req);
      const { body } = getValidated<{ body: z.infer<typeof verifierProfileBody> }>(res);
      const profile = await service().profiles.update(staff, body);
      req.log?.info(
        { organisationId: staff.organisation.id, staffId: staff.id, fields: Object.keys(body) },
        'Verifier profile changed',
      );
      res.json({ profile });
    },
  );

  router.get('/staff', deps.auth.requireRole('verifier_admin'), async (req, res) => {
    const { id } = staffOf(req).organisation;
    res.json({ staff: await listPortalStaff(service().db, id, 'verifier', deps.now()) });
  });

  return router;
}
