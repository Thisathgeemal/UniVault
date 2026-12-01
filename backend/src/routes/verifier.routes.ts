import { Router } from 'express';
import { z } from 'zod';
import type { VerifierSession } from '../auth/auth-service.js';
import type { VerifierAuthMiddleware } from '../auth/middleware.js';
import type { Db } from '../db/client.js';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';
import { listPortalStaff } from '../services/organisation-staff.service.js';
import type { VerifierKeysService } from '../services/verifier-keys.service.js';
import type { VerifierProfileService } from '../services/verifier-profile.service.js';
import { verifierIdentifier, verifierMetadataUri } from '../lib/issuer-identifier.js';

/**
 * Holders are shown these texts when they decide whether to share data, so nothing that changes how
 * the text around it reads: no control characters, no bidirectional overrides, no HTML. ZWJ and ZWNJ stay
 * allowed (Sinhala needs them).
 */
const UNSAFE_TEXT = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u;
const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !UNSAFE_TEXT.test(value), 'must not contain control characters')
    .refine((value) => !/[<>]/.test(value), 'must not contain < or >');

/** https, a public host name (no IP address, no localhost), an optional path, nothing else. */
const httpsUrl = z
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
    displayNameSi: text(2, 120)
      .refine((value) => /\p{Script=Sinhala}/u.test(value), 'must be in Sinhala')
      .nullable()
      .optional(),
    legalName: text(2, 200).optional(),
    businessRegistrationNo: z
      .string()
      .trim()
      .regex(
        /^[A-Za-z0-9][A-Za-z0-9 /.-]{1,39}$/,
        'must be 2 to 40 letters, digits, spaces or / . -',
      )
      .nullable()
      .optional(),
    website: httpsUrl.nullable().optional(),
    privacyPolicyUrl: httpsUrl.nullable().optional(),
    purpose: text(2, 200).nullable().optional(),
    contactEmail: z
      .string()
      .trim()
      .max(254)
      .pipe(z.email('must be an email address'))
      .nullable()
      .optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'must change at least one field',
  });

/**
 * /api/v1/verifier – the verifier portal (Decision 037, docs/api/verifier-api.md). The organisation
 * is always the signed-in staff member's own: no path, query or body names one.
 *   GET   /profile  any verifier role   the organisation's verifier profile
 *   PATCH /profile  verifier_admin      the fields of verifierProfileBody; a change of a name or the
 *                                       website takes the verification away (Decision 039)
 *   GET   /profile/history  any verifier role   field names, staff and time; verifications
 *   GET   /keys     any verifier role   signing keys: ids, status, dates
 *   POST  /keys     verifier_admin      a new signing key; the active one is retired
 *   GET   /staff    verifier_admin      staff with a role in the verifier portal; read-only
 */
export function verifierRouter(deps: {
  auth: VerifierAuthMiddleware;
  now: () => Date;
  db?: Db;
  profiles?: VerifierProfileService;
  keys?: VerifierKeysService;
  publicBaseUrl: string;
}): Router {
  const router = Router();
  router.use(deps.auth.requireAuth, (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const service = () => {
    if (!deps.profiles || !deps.db || !deps.keys)
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Verifier service is not available');
    return { profiles: deps.profiles, db: deps.db, keys: deps.keys };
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
      const result = await service().profiles.update(staff, body);
      req.log?.info(
        {
          organisationId: staff.organisation.id,
          staffId: staff.id,
          fields: result.changed,
          verificationRemoved: result.verificationRemoved,
        },
        'Verifier profile changed',
      );
      res.json({ profile: result.profile });
    },
  );

  router.get('/profile/history', async (req, res) => {
    res.json({ history: await service().profiles.history(staffOf(req)) });
  });

  router.get('/keys', async (req, res) => {
    const { id } = staffOf(req).organisation;
    res.json({
      verifierId: verifierIdentifier(deps.publicBaseUrl, id),
      metadataUri: verifierMetadataUri(deps.publicBaseUrl, id),
      keys: await service().keys.list(id),
    });
  });

  router.post('/keys', deps.auth.requireRole('verifier_admin'), async (req, res) => {
    const staff = staffOf(req);
    const key = await service().keys.generateForVerifier(staff.organisation.id);
    req.log?.info(
      {
        organisationId: staff.organisation.id,
        staffId: staff.id,
        kid: key.kid,
        retiredKid: key.retiredKid,
      },
      'Verifier signing key generated',
    );
    res.status(201).json(key);
  });

  router.get('/staff', deps.auth.requireRole('verifier_admin'), async (req, res) => {
    const { id } = staffOf(req).organisation;
    res.json({ staff: await listPortalStaff(service().db, id, 'verifier', deps.now()) });
  });

  return router;
}
