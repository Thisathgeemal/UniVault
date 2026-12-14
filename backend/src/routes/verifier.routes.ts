import { MIXED_SCRIPTS_MESSAGE, mixesScripts } from '@univault/claims-validation';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { VerifierSession } from '../auth/auth-service.js';
import type { VerifierAuthMiddleware } from '../auth/middleware.js';
import type { Db } from '../db/client.js';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';
import { listPortalStaff } from '../services/organisation-staff.service.js';
import { EVENTS_MAX_LIMIT, listOrganisationEvents } from '../services/verification-events-api.js';
import {
  FLAGGED_REVIEW_CATEGORIES,
  FLAGGED_REVIEW_DECISIONS,
  VERIFICATION_EVENT_OUTCOMES,
  VERIFICATION_EVENT_TYPES,
} from '../db/schema.js';
import {
  createFlaggedEvents,
  FLAGGED_MAX_LIMIT,
  FLAGGED_REVIEW_STATES,
} from '../services/flagged-events.js';
import {
  HISTORY_ANOMALY_LABELS,
  HISTORY_SORTS,
  HISTORY_MAX_LIMIT,
  HISTORY_RESULTS,
  type HistoryResult,
} from '../services/verification-history.js';
import type { VerificationResultsService } from '../services/verification-results.service.js';
import type { VerificationSessionsService } from '../services/verification-sessions.service.js';
import type { TemplatesService } from '../services/templates.service.js';
import type { VerifierKeysService } from '../services/verifier-keys.service.js';
import type { VerifierProfileService } from '../services/verifier-profile.service.js';
import { verifierIdentifier, verifierMetadataUri } from '../lib/issuer-identifier.js';
import { verificationSessionParams } from './schemas.js';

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

/**
 * A name holders are shown: also no mixed alphabets (Latin with Cyrillic or Greek …; Sinhala and Tamil may go with
 * Latin), so that a look-alike of another organisation's name is refused (docs/security/verifier-identity.md §1.1).
 */
const name = (min: number, max: number) =>
  text(min, max).refine((value) => !mixesScripts(value), MIXED_SCRIPTS_MESSAGE);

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
    displayName: name(2, 120).optional(),
    displayNameSi: name(2, 120)
      .refine((value) => /\p{Script=Sinhala}/u.test(value), 'must be in Sinhala')
      .nullable()
      .optional(),
    legalName: name(2, 200).optional(),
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

export const templateParams = z.object({ templateId: z.string().max(60) });
export const templateBody = z.strictObject({ enabled: z.boolean() });
/** 120 polls a minute per staff member: a waiting screen polls every 2 to 3 seconds. */
export const SESSION_STATUS_RATE_LIMIT = { max: 120, windowMinutes: 1 };
const sessionListQuery = z.object({ status: z.enum(['active', 'recent']).default('active') });
const sessionStatusQuery = z.object({
  sinceVersion: z
    .string()
    .regex(/^[1-9][0-9]{0,8}$/, 'must be a positive whole number')
    .transform(Number)
    .optional(),
});
export const sessionBody = z.strictObject({ templateId: z.string().min(1).max(60) });
/** ISO 8601 with an offset (Z or ±hh:mm): the client sends its day bounds, e.g. 2026-12-01T00:00:00+05:30. */
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
export const sessionHistoryQuery = z.strictObject({
  from: instant.optional(),
  to: instant.optional(),
  result: z
    .string()
    .transform((value) => [...new Set(value.split(','))])
    .pipe(z.array(z.enum(HISTORY_RESULTS)).min(1))
    .optional(),
  templateId: z.string().min(1).max(60).optional(),
  reference: z
    .string()
    .regex(/^[0-9a-fA-F]{4,8}$/, 'must be 4 to 8 characters of the reference')
    .transform((value) => value.toLowerCase())
    .optional(),
  createdBy: z.uuid().optional(),
  /** The activity check label (Decision 088): one of normal | suspicious | not_scored. */
  anomaly: z.enum(HISTORY_ANOMALY_LABELS).optional(),
  /** The order (Decision 089): completed_at (default) | anomaly_score. */
  sort: z.enum(HISTORY_SORTS).optional(),
  limit: z.coerce.number().int().min(1).max(HISTORY_MAX_LIMIT).optional(),
  cursor: z.string().min(1).max(200).optional(),
});

/** GET /events (Decision 062): comma lists of types and outcomes, day bounds with an offset, a cursor. */
export const eventsQuery = z.strictObject({
  from: instant.optional(),
  to: instant.optional(),
  type: z
    .string()
    .transform((value) => [...new Set(value.split(','))])
    .pipe(z.array(z.enum(VERIFICATION_EVENT_TYPES)).min(1))
    .optional(),
  outcome: z
    .string()
    .transform((value) => [...new Set(value.split(','))])
    .pipe(z.array(z.enum(VERIFICATION_EVENT_OUTCOMES)).min(1))
    .optional(),
  limit: z.coerce.number().int().min(1).max(EVENTS_MAX_LIMIT).optional(),
  cursor: z.string().min(1).max(100).optional(),
});

/** GET /flagged-events (Decision 089): a comma list of event types, day bounds, the review state, a cursor. */
export const flaggedEventsQuery = z.strictObject({
  from: instant.optional(),
  to: instant.optional(),
  type: z
    .string()
    .transform((value) => [...new Set(value.split(','))])
    .pipe(z.array(z.enum(VERIFICATION_EVENT_TYPES)).min(1))
    .optional(),
  review: z.enum(FLAGGED_REVIEW_STATES).optional(),
  limit: z.coerce.number().int().min(1).max(FLAGGED_MAX_LIMIT).optional(),
  cursor: z.string().min(1).max(200).optional(),
});

export const flaggedEventParams = z.strictObject({ eventId: z.uuid() });

/** POST /flagged-events/:id/review (Decision 089): fixed lists only, never free text. */
export const flaggedReviewBody = z.strictObject({
  decision: z.enum(FLAGGED_REVIEW_DECISIONS),
  category: z.enum(FLAGGED_REVIEW_CATEGORIES),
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
 *   GET   /templates      any verifier role   every built-in template, and whether it is enabled (Decision 040)
 *   PATCH /templates/:id  verifier_admin      { enabled }
 *   POST  /sessions           any verifier role   { templateId } → a verification session with its QR code (Decision 041)
 *   GET   /sessions?status=active|recent          not final / final in the last 24 h (at most 50; Decision 042)
 *   GET   /sessions/history                       final sessions, filters, cursor (Decision 045); rate limited per user;
 *                                                 each item has the activity check label only (?anomaly=, Decision 088)
 *   GET   /sessions/:id/events                    the session's status changes (reason codes only)
 *   GET   /sessions/:id       any verifier role   the session for the QR page
 *   Scope (Decision 045): verifier_admin = the whole organisation, verifier_officer = the sessions they started; any
 *   other session is the same 404 as an unknown one.
 *   GET   /sessions/:id/status[?sinceVersion=N]   for the waiting screen; 204 while the version is N; rate limited per user
 *   GET   /sessions/:id/result                    the checked presentation (Decision 043); 409 until there is one
 *   POST  /sessions/:id/cancel                    only while not final; the request_uri is refused after it
 *   GET   /staff    verifier_admin      staff with a role in the verifier portal; read-only
 *   GET   /events   verifier_admin      the organisation's verification events (Decision 062): codes, times, device hints;
 *                                       never a network hint or hash; filters from, to, type, outcome; cursor, limit ≤ 100
 */
export function verifierRouter(deps: {
  auth: VerifierAuthMiddleware;
  now: () => Date;
  db?: Db;
  profiles?: VerifierProfileService;
  keys?: VerifierKeysService;
  templates?: TemplatesService;
  sessions?: VerificationSessionsService;
  results?: VerificationResultsService;
  publicBaseUrl: string;
  /** Polls of GET /sessions/:id/status per staff member (VERIFIER_STATUS_RATE_LIMIT_MAX, default SESSION_STATUS_RATE_LIMIT). */
  statusRateLimit: { max: number; windowMinutes: number };
}): Router {
  const router = Router();
  router.use(deps.auth.requireAuth, (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const service = () => {
    if (
      !deps.profiles ||
      !deps.db ||
      !deps.keys ||
      !deps.templates ||
      !deps.sessions ||
      !deps.results
    )
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Verifier service is not available');
    return {
      profiles: deps.profiles,
      db: deps.db,
      keys: deps.keys,
      templates: deps.templates,
      sessions: deps.sessions,
      results: deps.results,
    };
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

  router.get('/templates', async (req, res) => {
    res.json({ templates: await service().templates.list(staffOf(req)) });
  });

  router.patch(
    '/templates/:templateId',
    deps.auth.requireRole('verifier_admin'),
    validate({ params: templateParams, body: templateBody }),
    async (req, res) => {
      const staff = staffOf(req);
      const { params, body } = getValidated<{
        params: z.infer<typeof templateParams>;
        body: z.infer<typeof templateBody>;
      }>(res);
      const { template, changed } = await service().templates.setEnabled(
        staff,
        params.templateId,
        body.enabled,
      );
      if (changed)
        req.log?.info(
          {
            organisationId: staff.organisation.id,
            staffId: staff.id,
            templateId: template.id,
            version: template.version,
            enabled: body.enabled,
          },
          'Verification template enabled or disabled',
        );
      res.json({ template });
    },
  );

  const sessionOf = (res: Parameters<typeof getValidated>[0]) =>
    getValidated<{ params: z.infer<typeof verificationSessionParams> }>(res).params.sessionId;
  const statusLimit = deps.statusRateLimit;
  // Generous (a poll every 0.5 s), per staff member: requireAuth has run, so req.verifier is there
  const statusLimiter = rateLimit({
    windowMs: statusLimit.windowMinutes * 60_000,
    limit: statusLimit.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `verifier-staff:${(req as { verifier?: VerifierSession }).verifier!.id}`,
    handler: (_req, _res, next) =>
      next(new AppError(429, 'RATE_LIMITED', 'Too many status requests. Try again later.')),
  });

  router.get('/sessions', validate({ query: sessionListQuery }), async (req, res) => {
    const { query } = getValidated<{ query: z.infer<typeof sessionListQuery> }>(res);
    const sessions = await service().sessions.list(staffOf(req), query.status);
    // serverTime: the portal counts the time left of each row on the server's clock
    res.json({ sessions, serverTime: deps.now() });
  });

  router.post('/sessions', validate({ body: sessionBody }), async (req, res) => {
    const staff = staffOf(req);
    const { body } = getValidated<{ body: z.infer<typeof sessionBody> }>(res);
    const session = await service().sessions.create(staff, body.templateId);
    req.log?.info(
      {
        organisationId: staff.organisation.id,
        staffId: staff.id,
        sessionId: session.sessionId,
        templateId: session.templateId,
        version: session.templateVersion,
      },
      'Verification session created',
    );
    res.status(201).json(session);
  });

  // Before /sessions/:sessionId ("history" is no id)
  router.get(
    '/sessions/history',
    statusLimiter,
    validate({ query: sessionHistoryQuery }),
    async (req, res) => {
      const { query } = getValidated<{ query: z.infer<typeof sessionHistoryQuery> }>(res);
      if (query.from && query.to && query.from > query.to)
        throw new AppError(400, 'VALIDATION_ERROR', 'from must not be after to');
      const page = await service().sessions.history(staffOf(req), {
        ...(query.from ? { from: query.from } : {}),
        ...(query.to ? { to: query.to } : {}),
        ...(query.result ? { results: query.result as HistoryResult[] } : {}),
        ...(query.templateId ? { templateId: query.templateId } : {}),
        ...(query.reference ? { reference: query.reference } : {}),
        ...(query.createdBy ? { createdBy: query.createdBy } : {}),
        ...(query.anomaly ? { anomaly: query.anomaly } : {}),
        ...(query.sort ? { sort: query.sort } : {}),
        ...(query.limit ? { limit: query.limit } : {}),
        ...(query.cursor ? { cursor: query.cursor } : {}),
      });
      res.json({ ...page, serverTime: deps.now() });
    },
  );

  router.get(
    '/sessions/:sessionId/events',
    statusLimiter,
    validate({ params: verificationSessionParams }),
    async (req, res) => {
      res.json({ items: await service().sessions.events(staffOf(req), sessionOf(res)) });
    },
  );

  router.get(
    '/sessions/:sessionId',
    validate({ params: verificationSessionParams }),
    async (req, res) => {
      res.json(await service().sessions.get(staffOf(req), sessionOf(res)));
    },
  );

  router.get(
    '/sessions/:sessionId/status',
    statusLimiter,
    validate({ params: verificationSessionParams, query: sessionStatusQuery }),
    async (req, res) => {
      const { query } = getValidated<{ query: z.infer<typeof sessionStatusQuery> }>(res);
      const status = await service().sessions.status(
        staffOf(req),
        sessionOf(res),
        query.sinceVersion,
      );
      if (status === 'unchanged') res.status(204).end();
      else res.json(status);
    },
  );

  // The result of a checked presentation (Decision 043): own organisation, 409 until there is one; every view is
  // recorded with the NAMES of the claims shown. The claims themselves are never logged. The ONLY place where stored
  // claims are decrypted (Decision 050): never in a list, the history or a status.
  router.get(
    '/sessions/:sessionId/result',
    validate({ params: verificationSessionParams }),
    async (req, res) => {
      const staff = staffOf(req);
      const { decryptionFailed, ...result } = await service().results.get(staff, sessionOf(res));
      if (decryptionFailed)
        req.log?.warn(
          { organisationId: staff.organisation.id, sessionId: result.sessionId },
          'Verification disclosures could not be decrypted: shown as unavailable',
        );
      req.log?.info(
        {
          organisationId: staff.organisation.id,
          staffId: staff.id,
          sessionId: result.sessionId,
          outcome: result.outcome,
          claims: result.disclosedClaims ? Object.keys(result.disclosedClaims).length : 0,
        },
        'Verification result viewed',
      );
      res.json(result);
    },
  );

  router.post(
    '/sessions/:sessionId/cancel',
    validate({ params: verificationSessionParams }),
    async (req, res) => {
      const staff = staffOf(req);
      const session = await service().sessions.cancel(staff, sessionOf(res));
      req.log?.info(
        {
          organisationId: staff.organisation.id,
          staffId: staff.id,
          sessionId: session.sessionId,
          to: session.status,
        },
        'Verification session cancelled',
      );
      res.json(session);
    },
  );

  // The organisation's own verification events (Decision 062): administrators only; never a network hint or a hash
  router.get(
    '/events',
    deps.auth.requireRole('verifier_admin'),
    statusLimiter,
    validate({ query: eventsQuery }),
    async (req, res) => {
      const { query } = getValidated<{ query: z.infer<typeof eventsQuery> }>(res);
      if (query.from && query.to && query.from > query.to)
        throw new AppError(400, 'VALIDATION_ERROR', 'from must not be after to');
      const page = await listOrganisationEvents(service().db, staffOf(req).organisation.id, {
        ...(query.from ? { from: query.from } : {}),
        ...(query.to ? { to: query.to } : {}),
        ...(query.type ? { types: query.type } : {}),
        ...(query.outcome ? { outcomes: query.outcome } : {}),
        ...(query.limit ? { limit: query.limit } : {}),
        ...(query.cursor ? { cursor: query.cursor } : {}),
      });
      res.json({ ...page, serverTime: deps.now() });
    },
  );

  // Flagged activity (Decision 089): suspicious events for review; admin = organisation, officer = own sessions' events
  const flagged = () => createFlaggedEvents(service().db, { now: deps.now });

  router.get(
    '/flagged-events',
    statusLimiter,
    validate({ query: flaggedEventsQuery }),
    async (req, res) => {
      const { query } = getValidated<{ query: z.infer<typeof flaggedEventsQuery> }>(res);
      if (query.from && query.to && query.from > query.to)
        throw new AppError(400, 'VALIDATION_ERROR', 'from must not be after to');
      const page = await flagged().list(staffOf(req), {
        ...(query.from ? { from: query.from } : {}),
        ...(query.to ? { to: query.to } : {}),
        ...(query.type ? { types: query.type } : {}),
        ...(query.review ? { review: query.review } : {}),
        ...(query.limit ? { limit: query.limit } : {}),
        ...(query.cursor ? { cursor: query.cursor } : {}),
      });
      res.json({ ...page, serverTime: deps.now() });
    },
  );

  // before /:eventId routes (no clash today: those are POST only, but keep the order)
  router.get('/flagged-events/summary', statusLimiter, async (req, res) => {
    res.json(await flagged().summary(staffOf(req)));
  });

  router.post(
    '/flagged-events/:eventId/review',
    validate({ params: flaggedEventParams, body: flaggedReviewBody }),
    async (req, res) => {
      const staff = staffOf(req);
      const { params, body } = getValidated<{
        params: z.infer<typeof flaggedEventParams>;
        body: z.infer<typeof flaggedReviewBody>;
      }>(res);
      const item = await flagged().review(staff, params.eventId, body.decision, body.category);
      // the audit line: ids, decision and category only (the review row itself is the append-only record)
      req.log?.info(
        {
          eventId: params.eventId,
          organisationId: staff.organisation.id,
          staffId: staff.id,
          decision: body.decision,
          category: body.category,
        },
        'Flagged event reviewed',
      );
      res.json(item);
    },
  );

  router.get('/staff', deps.auth.requireRole('verifier_admin'), async (req, res) => {
    const { id } = staffOf(req).organisation;
    res.json({ staff: await listPortalStaff(service().db, id, 'verifier', deps.now()) });
  });

  return router;
}
