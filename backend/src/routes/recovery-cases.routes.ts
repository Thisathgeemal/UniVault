import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { readRecoveryCode } from '@univault/claims-validation';
import { z } from 'zod';
import type { AuthMiddleware } from '../auth/middleware.js';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';
import {
  IDENTITY_CHECK_METHODS,
  MAX_CASE_CREDENTIALS,
  RECOVERY_CASE_STATUSES,
  RECOVERY_QUEUE_NAMES,
  referenceProblem,
  type RecoveryCasesService,
  type RecoveryQueue,
} from '../services/recovery-cases.service.js';

/** The longest period of one export (days). */
export const EXPORT_MAX_DAYS = 366;
/** Export days are Sri Lankan days (the portal shows Asia/Colombo times). */
const COLOMBO_OFFSET = '+05:30';
const day = z.iso.date('must be a date (YYYY-MM-DD)');

export const openCaseBody = z.strictObject({
  credentialIds: z
    .array(z.uuid('must be a UUID'))
    .min(1)
    .max(MAX_CASE_CREDENTIALS)
    .refine(
      (ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length,
      'must not contain duplicates',
    ),
  identityCheckMethod: z.enum(IDENTITY_CHECK_METHODS),
  // The issuer's own short reference, never personal data (recovery-cases.service.ts referenceProblem())
  identityCheckReference: z
    .string()
    .trim()
    .superRefine((reference, ctx) => {
      const problem = referenceProblem(reference);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    }),
  // A wallet's recovery request (Decision 091): format and check character here (400), the request itself in the
  // service (unknown, closed or expired: the same 404)
  recoveryRequestCode: z
    .string()
    .max(40)
    .transform((value, ctx) => {
      const read = readRecoveryCode(value);
      if (read.ok) return read.code;
      ctx.addIssue({
        code: 'custom',
        message:
          read.problem === 'check'
            ? 'is not a valid recovery request code (check the characters)'
            : 'must look like RQ-XXXX-XXXX',
      });
      return z.NEVER;
    })
    .optional(),
});

export const listCasesQuery = z.object({
  status: z.enum(RECOVERY_CASE_STATUSES).optional(),
  queue: z.enum(RECOVERY_QUEUE_NAMES as [RecoveryQueue, ...RecoveryQueue[]]).optional(),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const caseParams = z.object({ caseId: z.uuid('must be a UUID') });
export const holderParams = z.object({ holderId: z.uuid('must be a UUID') });

/** A corrected claim value (Decision 093): the schema decides the rest; a portrait data URI fits. */
const claimValue = z.union([z.string().max(60_000), z.number(), z.boolean(), z.null()]);
export const approveBody = z.strictObject({
  corrections: z
    .array(
      z.strictObject({
        credentialId: z.uuid('must be a UUID'),
        claims: z
          .record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'must be a claim name'), claimValue)
          .refine((claims) => Object.keys(claims).length > 0, 'must correct at least one field')
          .refine((claims) => Object.keys(claims).length <= 50, 'at most 50 fields'),
      }),
    )
    .max(MAX_CASE_CREDENTIALS)
    .refine(
      (list) => new Set(list.map((c) => c.credentialId.toLowerCase())).size === list.length,
      'one entry per credential',
    )
    .optional(),
});

/** ?from=YYYY-MM-DD&to=YYYY-MM-DD (both days included, Sri Lankan time), at most EXPORT_MAX_DAYS days. */
export const exportQuery = z
  .object({ from: day, to: day })
  .transform(({ from, to }) => ({
    from: new Date(`${from}T00:00:00${COLOMBO_OFFSET}`),
    to: new Date(new Date(`${to}T00:00:00${COLOMBO_OFFSET}`).getTime() + 86_400_000),
  }))
  .refine(({ from, to }) => to > from, { message: 'to must not be before from', path: ['to'] })
  .refine(({ from, to }) => to.getTime() - from.getTime() <= EXPORT_MAX_DAYS * 86_400_000, {
    message: `at most ${EXPORT_MAX_DAYS} days`,
    path: ['to'],
  });
export const caseCredentialParams = z.object({
  caseId: z.uuid('must be a UUID'),
  credentialId: z.uuid('must be a UUID'),
});

export interface RecoveryCasesRouterDeps {
  auth: AuthMiddleware;
  cases?: RecoveryCasesService;
  /** Per staff member (RECOVERY_RATE_LIMIT_MAX per RECOVERY_RATE_LIMIT_WINDOW_MINUTES). */
  rateLimit: { max: number; windowMinutes: number };
}

/**
 * /api/v1/recovery-cases – lost-device recovery (FR-WAL-04; Decisions 085–087; docs/api/recovery-cases-api.md). Issuer
 * portal only (the issuer audience); the organisation always comes from the token, another organisation's case or
 * credential is 404.
 *   POST /                                       officer/admin – open a case                         → 201
 *   GET  /?status=&cursor=&limit=                officer/admin – the organisation's cases, newest first
 *   GET  /export?from=&to=                       admin – the cases opened in the period as CSV (Decision 093)
 *   GET  /holders/:holderId/credentials          officer/admin – the holder's active credentials (to open a case)
 *   GET  /:caseId                                officer/admin – one case (holder masked, never a code)
 *   GET  /:caseId/events                         officer/admin – the case's audit, in the order written
 *   GET  /:caseId/credentials/:credentialId/claims  admin, while opened – a credential's claims for the corrections
 *                                                form (Decision 093); never cached, logged at debug with ids only
 *   POST /:caseId/approve                        admin, not the opener – keys deactivated, credentials revoked
 *                                                (device_lost), replacements + offers; the offers ONCE; optional
 *                                                { corrections } per credential (Decision 093)
 *   POST /:caseId/offers/:credentialId/refresh   admin – a new offer after the old one expired unredeemed
 *   POST /:caseId/cancel                         the opener or an admin, while opened
 * Logs ids and the action only: never the reference, an offer code or QR content.
 */
export function recoveryCasesRouter(deps: RecoveryCasesRouterDeps): Router {
  const router = Router();
  const { auth } = deps;
  router.use(auth.requireAuth);
  router.use(auth.requireRole('issuer_officer', 'issuer_admin'));
  // requireAuth has run: one counter per staff member (a shared office address must not starve the others)
  router.use(
    rateLimit({
      windowMs: deps.rateLimit.windowMinutes * 60_000,
      limit: deps.rateLimit.max,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      keyGenerator: (req) => `recovery-staff:${req.auth!.id}`,
      handler: (_req, _res, next) =>
        next(new AppError(429, 'RATE_LIMITED', 'Too many recovery requests. Try again later.')),
    }),
  );
  const service = () => {
    if (!deps.cases)
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Recovery service is not available');
    return deps.cases;
  };

  router.post('/', validate({ body: openCaseBody }), async (req, res) => {
    const { body } = getValidated<{ body: z.infer<typeof openCaseBody> }>(res);
    const recoveryCase = await service().open(req.auth!, body);
    req.log?.info(
      {
        caseId: recoveryCase.id,
        issuerId: req.auth!.issuer.id,
        staffId: req.auth!.id,
        credentialIds: recoveryCase.credentials.map((c) => c.credentialId),
        recoveryRequestLinked: recoveryCase.recoveryRequest !== null,
        action: 'recovery_case_open',
      },
      'Recovery case opened',
    );
    res
      .status(201)
      .location(`${req.baseUrl}/${recoveryCase.id}`)
      .set('Cache-Control', 'no-store')
      .json(recoveryCase);
  });

  router.get('/', validate({ query: listCasesQuery }), async (req, res) => {
    const { query } = getValidated<{ query: z.infer<typeof listCasesQuery> }>(res);
    res.set('Cache-Control', 'no-store').json(await service().list(req.auth!, query));
  });

  router.get(
    '/export',
    auth.requireRole('issuer_admin'),
    validate({ query: exportQuery }),
    async (req, res) => {
      const { query } = getValidated<{ query: z.infer<typeof exportQuery> }>(res);
      const { csv, rows } = await service().exportCsv(req.auth!, query);
      req.log?.info(
        {
          issuerId: req.auth!.issuer.id,
          staffId: req.auth!.id,
          rows,
          action: 'recovery_cases_export',
        },
        'Recovery cases exported',
      );
      const name = `recovery-cases-${req.auth!.issuer.id}-${req.query.from as string}-${req.query.to as string}.csv`;
      res
        .set('Cache-Control', 'no-store')
        .type('text/csv; charset=utf-8')
        .attachment(name)
        .send(csv);
    },
  );

  router.get(
    '/holders/:holderId/credentials',
    validate({ params: holderParams }),
    async (req, res) => {
      const { params } = getValidated<{ params: z.infer<typeof holderParams> }>(res);
      res
        .set('Cache-Control', 'no-store')
        .json(await service().candidates(req.auth!, params.holderId));
    },
  );

  router.get('/:caseId', validate({ params: caseParams }), async (req, res) => {
    const { params } = getValidated<{ params: z.infer<typeof caseParams> }>(res);
    res.set('Cache-Control', 'no-store').json(await service().get(req.auth!, params.caseId));
  });

  router.get('/:caseId/events', validate({ params: caseParams }), async (req, res) => {
    const { params } = getValidated<{ params: z.infer<typeof caseParams> }>(res);
    res
      .set('Cache-Control', 'no-store')
      .json({ events: await service().events(req.auth!, params.caseId) });
  });

  router.get(
    '/:caseId/credentials/:credentialId/claims',
    auth.requireRole('issuer_admin'),
    validate({ params: caseCredentialParams }),
    async (req, res) => {
      const { params } = getValidated<{ params: z.infer<typeof caseCredentialParams> }>(res);
      const answer = await service().credentialClaims(
        req.auth!,
        params.caseId,
        params.credentialId,
      );
      // Holds claims: never cached; ids only in the log
      req.log?.debug(
        { caseId: params.caseId, credentialId: answer.credentialId, staffId: req.auth!.id },
        'Recovery credential claims read',
      );
      res.set('Cache-Control', 'no-store').json(answer);
    },
  );

  router.post(
    '/:caseId/approve',
    auth.requireRole('issuer_admin'),
    validate({ params: caseParams, body: approveBody }),
    async (req, res) => {
      const { params, body } = getValidated<{
        params: z.infer<typeof caseParams>;
        body: z.infer<typeof approveBody>;
      }>(res);
      const { recoveryCase, offers } = await service().approve(req.auth!, params.caseId, {
        corrections: body.corrections,
      });
      req.log?.info(
        {
          caseId: recoveryCase.id,
          issuerId: req.auth!.issuer.id,
          staffId: req.auth!.id,
          credentialIds: recoveryCase.credentials.map((c) => c.credentialId),
          offerIds: offers.map((o) => o.offerId),
          correctedCredentials: body.corrections?.length ?? 0, // a count: never a field value
          action: 'recovery_case_approve',
        },
        'Recovery case approved',
      );
      // The one-time codes: never cached, never shown again
      res.set('Cache-Control', 'no-store').json({ recoveryCase, offers });
    },
  );

  router.post(
    '/:caseId/offers/:credentialId/refresh',
    auth.requireRole('issuer_admin'),
    validate({ params: caseCredentialParams }),
    async (req, res) => {
      const { params } = getValidated<{ params: z.infer<typeof caseCredentialParams> }>(res);
      const { recoveryCase, offer } = await service().refreshOffer(
        req.auth!,
        params.caseId,
        params.credentialId,
      );
      req.log?.info(
        {
          caseId: recoveryCase.id,
          issuerId: req.auth!.issuer.id,
          staffId: req.auth!.id,
          offerId: offer.offerId,
          action: 'recovery_offer_refresh',
        },
        'Recovery offer refreshed',
      );
      res.set('Cache-Control', 'no-store').json({ recoveryCase, offer });
    },
  );

  router.post('/:caseId/cancel', validate({ params: caseParams }), async (req, res) => {
    const { params } = getValidated<{ params: z.infer<typeof caseParams> }>(res);
    const recoveryCase = await service().cancel(req.auth!, params.caseId);
    req.log?.info(
      {
        caseId: recoveryCase.id,
        issuerId: req.auth!.issuer.id,
        staffId: req.auth!.id,
        action: 'recovery_case_cancel',
      },
      'Recovery case cancelled',
    );
    res.set('Cache-Control', 'no-store').json(recoveryCase);
  });

  return router;
}
