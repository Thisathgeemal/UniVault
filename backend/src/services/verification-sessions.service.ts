/**
 * Verification sessions: a verifier's presentation request, from the QR code to the answer (OpenID4VP 1.0,
 * Decisions 041 and 042, docs/api/verification-sessions-api.md). Nothing of a holder is stored here.
 *
 * - The address in the QR code has a 256-bit value (the handle) of its own, stored as a hash: the session id, which
 *   staff use and logs show, opens nothing.
 * - The nonce is made when a wallet FETCHES the request and is only in that request; its hash is stored. Fetching
 *   again (at most MAX_REQUEST_FETCHES times, for a lost answer) makes a new one: only the newest counts.
 * - Every change of status goes through verification-session-lifecycle.ts (one transition table, conditional updates,
 *   lazy expiry, version, history). The answer (vp_token) is neither stored nor logged; of an error answer only a
 *   whitelisted OpenID4VP error code is kept.
 * - A presentation is checked in the same request (verifyPresentationForSession(), Decision 043): response_received, then
 *   verified or rejected with the first failure's reason code, and the result (verification-results.service.ts).
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  findTemplate,
  PURPOSE_CLAIM,
  purposeClaim,
  toDcqlQuery,
  type TemplateText,
} from '@univault/claims-validation/templates';
import type { IssuerPublicJwk } from '@univault/crypto-core/node';
import { and, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { VerifierSession } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import {
  holderKeyDeactivations,
  issuerKeys,
  issuers,
  organisationStaff,
  verificationSessions,
  type SubmissionRefusal,
  type VerificationSession,
} from '../db/schema.js';
import {
  PLATFORM_KEY_OWNER,
  VERIFICATION_DATA_KEY,
  verifierKeyOwner,
  type KeyStore,
} from '../keys/key-store.js';
import { AppError } from '../lib/errors.js';
import { verificationUri, verifierClientId } from '../lib/issuer-identifier.js';
import type { CredentialStatusService } from './credential-status.js';
import { hashBase64Url } from './dpop-proof.js';
import {
  STATUS_MAX_AGE_SECONDS,
  verifyPresentationForSession,
  type PresentationDeps,
} from './presentation-verification.js';
import type { RequestObjectSigner } from './request-object.js';
import type { TemplatesService } from './templates.service.js';
import { recordResult, sealDisclosures } from './verification-results.service.js';
import { disabledAnomalyScoring, type AnomalyScoring } from './anomaly-scoring.js';
import {
  CREDENTIAL_ACTIVITY_DATA_KEY,
  createCredentialActivity,
  type CredentialActivity,
  type CredentialCounts,
} from './credential-activity.js';
import {
  failedReasonCodes,
  recordEvent,
  refusalCodes,
  sessionFields,
  type WalletContext,
} from './verification-events.js';
import { createVerificationHistory } from './verification-history.js';
import {
  ACTIVE_STATES,
  createSessionLifecycle,
  isTerminal,
  recordSessionEvent,
  TERMINAL_STATES,
  type SessionState,
} from './verification-session-lifecycle.js';

/** Once, and twice more for an answer that got lost on the way (as in Decision 032; CHECK in migration 0017). */
export const MAX_REQUEST_FETCHES = 3;

/** OpenID4VP 1.0 §5.1 and B.3.4: issuers sign with RS256, holders with ES256. */
export const CLIENT_METADATA = {
  vp_formats_supported: {
    'dc+sd-jwt': { 'sd-jwt_alg_values': ['RS256'], 'kb-jwt_alg_values': ['ES256'] },
  },
};

/**
 * Error codes a wallet may answer with (OpenID4VP 1.0 §8.5, with those of RFC 6749 it names). Any other is kept as
 * WALLET_ERROR_OTHER: the outcome's reason is always one of our codes, never text of the wallet.
 */
export const WALLET_ERROR_CODES = [
  'access_denied',
  'invalid_request',
  'invalid_scope',
  'invalid_client',
  'vp_formats_not_supported',
  'invalid_request_uri_method',
  'invalid_transaction_data',
  'wallet_unavailable',
] as const;
export const WALLET_ERROR_OTHER = 'wallet_error';
export const walletErrorCode = (error: string): string =>
  (WALLET_ERROR_CODES as readonly string[]).includes(error) ? error : WALLET_ERROR_OTHER;

/** Recent = final in the last 24 hours; lists show at most 50. */
export const RECENT_HOURS = 24;
export const LIST_LIMIT = 50;

/** For the portal's QR page (create, GET /sessions/:id, cancel). */
export interface SessionView {
  sessionId: string;
  templateId: string;
  templateVersion: number;
  status: SessionState;
  version: number;
  createdAt: Date;
  expiresAt: Date;
  requestRetrievedAt: Date | null;
  responseReceivedAt: Date | null;
  completedAt: Date | null;
  serverTime: Date;
}

/** Outcomes of the holder's side: an answer that was checked, or one that declined. */
export interface SessionOutcome {
  result: 'verified' | 'rejected' | 'declined';
  reasonCode: string | null;
}

/** GET /sessions/:id/status: what the waiting screen needs, never a secret or a claim. */
export interface SessionStatusView {
  id: string;
  state: SessionState;
  version: number;
  templateId: string;
  templateName: TemplateText | null;
  createdAt: Date;
  expiresAt: Date;
  serverTime: Date;
  requestRetrievedAt: Date | null;
  responseReceivedAt: Date | null;
  completedAt: Date | null;
  outcome: SessionOutcome | null;
}

export interface SessionListItem {
  id: string;
  state: SessionState;
  version: number;
  templateId: string;
  templateName: TemplateText | null;
  /** Display name only. */
  createdBy: string;
  createdAt: Date;
  expiresAt: Date;
  completedAt: Date | null;
}

export type SessionListFilter = 'active' | 'recent';

/** What the response endpoint answers (the router turns a refusal into the OAuth error format). */
export type ResponseResult =
  | {
      ok: true;
      session: VerificationSession;
      from: SessionState;
      /** Accepted, but the claims could not be encrypted (no data key): recorded without them. */
      disclosuresNotStored?: true;
    }
  | {
      ok: false;
      error: 'invalid_request';
      description: string;
      sessionId?: string;
      /** Why it was refused (its submission_refused event, Decision 062). */
      refusal: SubmissionRefusal;
    };

const secret = () => randomBytes(32).toString('base64url');

/**
 * THE scope rule (Decision 045): an administrator sees every session of the organisation, an officer only the sessions
 * they started. Every staff read and write of a session goes through it; a session outside it is the same 404 as an
 * unknown one.
 */
export const visibleTo = (staff: VerifierSession): SQL =>
  staff.role === 'verifier_admin'
    ? eq(verificationSessions.organisationId, staff.organisation.id)
    : and(
        eq(verificationSessions.organisationId, staff.organisation.id),
        eq(verificationSessions.staffId, staff.id),
      )!;

const sessionNotFound = () =>
  new AppError(404, 'VERIFICATION_SESSION_NOT_FOUND', 'Verification session not found');
/** One answer for unknown, expired, cancelled, answered and used up. */
const requestNotAvailable = () =>
  new AppError(404, 'VERIFICATION_REQUEST_NOT_AVAILABLE', 'This request is not available');

/** Fixed texts: never a value of the request. */
export const RESPONSE_MALFORMED = 'The response is malformed';
export const RESPONSE_NOT_AVAILABLE = 'This request is not available';

/**
 * The form of a direct_post answer (OpenID4VP 1.0 §8.2, §8.5): a presentation or an error, and the request's state.
 * vp_token is the DCQL answer (§8.1): a JSON object of query ids, each with presentations. Only its form is read here.
 */
const responseForm = z
  .object({
    state: z.string().min(1).max(512),
    vp_token: z.string().min(2).optional(),
    error: z.string().min(1).max(100).optional(),
    error_description: z.string().max(1000).optional(),
  })
  .refine((form) => (form.vp_token === undefined) !== (form.error === undefined));
const sameState = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export type VerificationSessionsService = ReturnType<typeof createVerificationSessionsService>;

export function createVerificationSessionsService(
  db: Db,
  options: {
    templates: TemplatesService;
    signer: RequestObjectSigner;
    keyStore: KeyStore;
    /** The status of a presented credential, looked up internally (nothing an issuer can see is written). */
    credentialStatus: CredentialStatusService;
    publicBaseUrl: string;
    ttlSeconds: number;
    /** VERIFICATION_RESULT_RETENTION_HOURS: how long the claims of an accepted result are kept. */
    retentionHours: number;
    now: () => Date;
    /** STATUS_MAX_AGE_SECONDS (Decision 057): how old a status that is not live may be. */
    statusMaxAgeSeconds?: number;
    /** Tests only: other lookups for verifyPresentationForSession() (fail closed). */
    presentationDeps?: Partial<PresentationDeps>;
    /** Tests only: the time limit of a check (default VERIFICATION_TIMEOUT_MS). */
    verificationTimeoutMs?: number;
    /**
     * An event that is written on its own (a refusal, a fetch over the limit) could not be written: told here (app.ts
     * logs a warning with the event type), never to the wallet, whose answer stays the same.
     */
    onEventFailure?: (eventType: string, error: unknown) => void;
    /** Tests only: the credential activity counter (default: day keys of the key store's 'credential-activity' key). */
    credentialActivity?: CredentialActivity;
    /** The anomaly scoring (Decisions 082-084; default: disabled, results Not Scored). Advisory: never changes an outcome. */
    anomalyScoring?: AnomalyScoring;
  },
) {
  const { publicBaseUrl, now } = options;
  // Decision 071: counts per identified credential; fails open (no key → no counts)
  const credentialActivity =
    options.credentialActivity ??
    createCredentialActivity(() => options.keyStore.getDataKey(CREDENTIAL_ACTIVITY_DATA_KEY));
  const lifecycle = createSessionLifecycle(db, { now });
  const anomalyScoring = options.anomalyScoring ?? disabledAnomalyScoring(now);
  const history = createVerificationHistory(db, { lifecycle, visibleTo });
  /** The lookups of verifyPresentationForSession(): issuers only through the `issuers` view, keys active or retired. */
  const presentationDeps: PresentationDeps = {
    publicBaseUrl,
    async findIssuer(issuerId) {
      const [issuer] = await db
        .select({ id: issuers.id })
        .from(issuers)
        .where(eq(issuers.id, issuerId));
      return issuer ?? null;
    },
    async findIssuerKey(issuerId, kid) {
      const [key] = await db
        .select({
          publicJwk: issuerKeys.publicJwk,
          retiredAt: issuerKeys.retiredAt,
          compromisedAt: issuerKeys.compromisedAt,
        })
        .from(issuerKeys)
        .where(and(eq(issuerKeys.issuerId, issuerId), eq(issuerKeys.kid, kid)));
      return key
        ? {
            jwk: key.publicJwk as unknown as IssuerPublicJwk,
            activeUntil: key.retiredAt,
            compromised: key.compromisedAt !== null,
          }
        : null;
    },
    async lookupStatus(issuerId, credentialId, at) {
      // The same rule as the public endpoints, without a request: no log, no record, nothing an issuer can see. Read
      // from the issuer's own records at this moment: `live` (Decision 057), checkedAt = when the read happened
      // (Decision 061), not the start of the check
      const { status, statusUpdatedAt } = await options.credentialStatus.lookupForVerification(
        issuerId,
        credentialId,
        at,
      );
      return { status, source: 'live', checkedAt: now(), statusUpdatedAt };
    },
    // Decision 086: a key the issuer itself deactivated in a recovery case (internal, like the status: nothing an issuer
    // can see is written). Another organisation's deactivation never counts for this issuer's credentials
    async isHolderKeyDeactivated(issuerId, thumbprint) {
      const [row] = await db
        .select({ thumbprint: holderKeyDeactivations.keyThumbprint })
        .from(holderKeyDeactivations)
        .where(
          and(
            eq(holderKeyDeactivations.keyThumbprint, thumbprint),
            eq(holderKeyDeactivations.orgId, issuerId),
          ),
        );
      return row !== undefined;
    },
    statusMaxAgeSeconds: options.statusMaxAgeSeconds ?? STATUS_MAX_AGE_SECONDS,
    ...options.presentationDeps,
  };
  const templateName = (row: VerificationSession) =>
    findTemplate(row.templateId, row.templateVersion)?.name ?? null;

  const view = (row: VerificationSession, at: Date): SessionView => ({
    sessionId: row.id,
    templateId: row.templateId,
    templateVersion: row.templateVersion,
    status: row.status,
    version: row.version,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    requestRetrievedAt: row.requestRetrievedAt,
    responseReceivedAt: row.responseReceivedAt,
    completedAt: row.completedAt,
    serverTime: at,
  });
  const statusView = (row: VerificationSession, at: Date): SessionStatusView => ({
    id: row.id,
    state: row.status,
    version: row.version,
    templateId: row.templateId,
    templateName: templateName(row),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    serverTime: at,
    requestRetrievedAt: row.requestRetrievedAt,
    responseReceivedAt: row.responseReceivedAt,
    completedAt: row.completedAt,
    outcome:
      row.status === 'verified' || row.status === 'rejected' || row.status === 'declined'
        ? { result: row.status, reasonCode: row.outcomeReasonCode }
        : null,
  });
  const own = (staff: VerifierSession, sessionId: string) =>
    and(eq(verificationSessions.id, sessionId), visibleTo(staff));

  /** A session the staff member may see (visibleTo()) after its lazy expiry, or 404. */
  const ownSession = async (staff: VerifierSession, sessionId: string) => {
    const select = () => db.select().from(verificationSessions).where(own(staff, sessionId));
    const [row] = await select();
    if (!row) throw sessionNotFound();
    if (isTerminal(row.status) || now() < row.expiresAt) return row;
    await lifecycle.expireOverdue({ sessionId });
    const [expired] = await select();
    return expired!;
  };

  /**
   * A refused submission's event, written on its own (nothing changed): the session's organisation and template when
   * the handle names one, else the platform chain. Never throws (onEventFailure).
   */
  const recordRefusal = async (
    handle: string | null,
    reason: SubmissionRefusal,
    wallet: WalletContext,
  ): Promise<void> => {
    try {
      const at = now();
      const event = await db.transaction(async (tx) => {
        const [row] = handle
          ? await tx
              .select()
              .from(verificationSessions)
              .where(eq(verificationSessions.requestHandleHash, hashBase64Url(handle)))
          : [];
        return recordEvent(tx, {
          ...(row ? sessionFields(row) : { orgId: null, sessionId: null }),
          type: 'submission_refused',
          occurredAt: at,
          outcome: 'refused',
          reasonCodes: refusalCodes(reason),
          device: wallet.device,
          networkHint: wallet.networkHint,
        });
      });
      // scored in the background, after the commit (Decision 082): the refusal's answer never waits for it
      anomalyScoring.enqueue(event.id);
    } catch (error) {
      options.onEventFailure?.('submission_refused', error);
    }
  };

  /** A wallet may (still) get the request of this session. */
  const handOutAllowed = (row: VerificationSession) =>
    row.status === 'pending' ||
    (row.status === 'request_retrieved' && row.fetches < MAX_REQUEST_FETCHES);

  return {
    /** Final sessions the staff member may see, newest first, with filters and a cursor (Decision 045). */
    history: history.history,
    /** A submission the router refused before the service saw it (too large, wrong media type, rate limit, bad address). */
    recordRefusal,
    /** The status changes of one session the staff member may see. */
    events: history.events,

    /** A session of the staff member's organisation; `qrContent` is returned this once. */
    async create(
      staff: VerifierSession,
      templateId: string,
    ): Promise<SessionView & { qrContent: string }> {
      const organisationId = staff.organisation.id;
      const template = await options.templates.assertTemplateEnabled(organisationId, templateId);
      // Without keys nobody could fetch the request: 503 now, not at the holder's phone
      await options.keyStore.getSigningKey(verifierKeyOwner(organisationId));
      await options.keyStore.getSigningKey(PLATFORM_KEY_OWNER);
      const handle = secret();
      const createdAt = now();
      const { row, event } = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(verificationSessions)
          .values({
            organisationId,
            staffId: staff.id,
            templateId: template.id,
            templateVersion: template.version,
            requestHandleHash: hashBase64Url(handle),
            state: secret(),
            createdAt,
            // whole seconds, so that the request's exp is the same instant
            expiresAt: new Date(
              (Math.floor(createdAt.getTime() / 1000) + options.ttlSeconds) * 1000,
            ),
          })
          .returning();
        return { row: inserted!, event: await lifecycle.recordCreated(tx, inserted!) };
      });
      // scored in the background, after the commit (Decision 082): creating a session never waits for it
      anomalyScoring.enqueue(event.id);
      const clientId = encodeURIComponent(verifierClientId(publicBaseUrl, organisationId));
      const requestUri = encodeURIComponent(verificationUri(publicBaseUrl, handle, 'request'));
      return {
        ...view(row, createdAt),
        qrContent: `openid4vp://?client_id=${clientId}&request_uri=${requestUri}`,
      };
    },

    /** The status of a session of the staff member's organisation (after its lazy expiry), or 404. */
    async currentState(staff: VerifierSession, sessionId: string): Promise<SessionState> {
      return (await ownSession(staff, sessionId)).status;
    },

    /** For the QR page: own organisation only. */
    async get(staff: VerifierSession, sessionId: string): Promise<SessionView> {
      return view(await ownSession(staff, sessionId), now());
    },

    /** For the waiting screen; 'unchanged' when the version is still `sinceVersion` (cheap polling: 204). */
    async status(
      staff: VerifierSession,
      sessionId: string,
      sinceVersion?: number,
    ): Promise<SessionStatusView | 'unchanged'> {
      const row = await ownSession(staff, sessionId);
      if (sinceVersion !== undefined && row.version === sinceVersion) return 'unchanged';
      return statusView(row, now());
    },

    /**
     * Active (not final) or recent (final in the last 24 hours) sessions the staff member may see (all of the
     * organisation for an administrator, their own for an officer); at most 50.
     */
    async list(staff: VerifierSession, filter: SessionListFilter): Promise<SessionListItem[]> {
      const organisationId = staff.organisation.id;
      await lifecycle.expireOverdue({ organisationId });
      const at = now();
      const since = new Date(at.getTime() - RECENT_HOURS * 3600_000);
      const rows = await db
        .select({ session: verificationSessions, createdBy: organisationStaff.displayName })
        .from(verificationSessions)
        .innerJoin(organisationStaff, eq(organisationStaff.id, verificationSessions.staffId))
        .where(
          and(
            visibleTo(staff),
            filter === 'active'
              ? inArray(verificationSessions.status, ACTIVE_STATES)
              : and(
                  inArray(verificationSessions.status, TERMINAL_STATES),
                  gte(verificationSessions.completedAt, since),
                ),
          ),
        )
        .orderBy(
          filter === 'active'
            ? desc(verificationSessions.createdAt)
            : desc(verificationSessions.completedAt),
          desc(verificationSessions.id),
        )
        .limit(LIST_LIMIT);
      return rows.map(({ session, createdBy }) => ({
        id: session.id,
        state: session.status,
        version: session.version,
        templateId: session.templateId,
        templateName: templateName(session),
        createdBy,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
        completedAt: session.completedAt,
      }));
    },

    /** Ends a session that is not final; 409 for one that is. After it the request_uri is refused. */
    async cancel(staff: VerifierSession, sessionId: string): Promise<SessionView> {
      await ownSession(staff, sessionId);
      const result = await lifecycle.transition({ sessionId }, 'cancelled');
      if (result.ok) return view(result.session, now());
      /* v8 ignore next -- the session was found just before; only a deletion in between could get here */
      if (result.reason === 'not-found') throw sessionNotFound();
      throw new AppError(
        409,
        'VERIFICATION_SESSION_NOT_ACTIVE',
        'This verification can no longer be cancelled',
        { status: result.session.status },
      );
    },

    /**
     * The signed request object for a wallet. Signed first and handed out only if the session still allows it then:
     * a failure to sign uses up nothing, and a cancellation in between wins. The first fetch moves the session from
     * pending to request_retrieved; the next (at most MAX_REQUEST_FETCHES in all) renew the nonce only.
     */
    async requestObject(
      handle: string,
      /** The wallet's device and network hints (the routes' walletContext()). */
      wallet: WalletContext,
    ): Promise<{ jws: string; session: VerificationSession }> {
      // NFR-07 (Decision 067): this call's own work up to its event, stored as request_object_ms
      const started = performance.now();
      const handleHash = hashBase64Url(handle);
      await lifecycle.expireOverdue({ handleHash });
      const [session] = await db
        .select()
        .from(verificationSessions)
        .where(eq(verificationSessions.requestHandleHash, handleHash));
      if (session?.status === 'request_retrieved' && session.fetches >= MAX_REQUEST_FETCHES) {
        // one more fetch than allowed: recorded on its own (Decision 062), the answer stays the same 404
        await db
          .transaction((tx) =>
            recordSessionEvent(tx, session, 'request_fetch_limit_exceeded', now(), {
              wallet,
            }),
          )
          .catch((error: unknown) =>
            options.onEventFailure?.('request_fetch_limit_exceeded', error),
          );
      }
      if (!session || !handOutAllowed(session)) throw requestNotAvailable();
      // A template that was disabled since, or an organisation that may not verify any more, asks nothing
      await options.templates
        .assertTemplateEnabled(session.organisationId, session.templateId)
        .catch((error: unknown) => {
          throw error instanceof AppError ? requestNotAvailable() : error;
        });
      const template = findTemplate(session.templateId, session.templateVersion);
      if (!template) throw requestNotAvailable();
      const nonce = secret();
      const jws = await options.signer.signRequestObject(
        session.organisationId,
        {
          response_type: 'vp_token',
          response_mode: 'direct_post',
          response_uri: verificationUri(publicBaseUrl, handle, 'response'),
          nonce,
          state: session.state,
          dcql_query: toDcqlQuery(template),
          // which template's purpose, never a text: the wallet shows its own words for it (Decision 046)
          [PURPOSE_CLAIM]: purposeClaim(template),
          client_metadata: CLIENT_METADATA,
        },
        session.expiresAt,
      );
      const nonceHash = hashBase64Url(nonce);
      const handedOut = await lifecycle.withSession(
        { handleHash },
        async ({ tx, row, at, transition }) => {
          if (row?.status === 'pending') {
            const first = await transition('request_retrieved', {
              set: { nonceHash, fetches: 1, requestRetrievedAt: at },
              event: { wallet, details: { requestObjectMs: performance.now() - started } },
            });
            /* v8 ignore next -- the row is locked and pending: the transition is allowed */
            return first.ok ? first.session : null;
          }
          if (!row || !handOutAllowed(row)) return null;
          // Again: a new nonce, the same status (and version: nothing the portal shows has changed)
          const [again] = await tx
            .update(verificationSessions)
            .set({ nonceHash, fetches: sql`${verificationSessions.fetches} + 1` })
            .where(
              and(
                eq(verificationSessions.id, row.id),
                eq(verificationSessions.status, 'request_retrieved'),
                lt(verificationSessions.fetches, MAX_REQUEST_FETCHES),
              ),
            )
            .returning();
          /* v8 ignore next -- the row is locked and allowed a hand-out: the conditional UPDATE matches */
          if (!again) return null;
          await recordSessionEvent(tx, again, 'request_retrieved', at, {
            wallet,
            details: { requestObjectMs: performance.now() - started },
          });
          return again;
        },
      );
      if (!handedOut) throw requestNotAvailable();
      return { jws, session: handedOut };
    },

    /**
     * A direct_post answer (OpenID4VP 1.0 §8.2). `form` is the parsed body; nothing of it is stored or logged.
     *   error (§8.5)  → declined, with the error code if it is on the whitelist, else WALLET_ERROR_OTHER
     *   vp_token      → response_received, checked at once (verifyPresentationForSession()), then verified or rejected with the
     *                   first failure's reason code (a vp_token that is not a DCQL answer: malformed_presentation)
     * A session that is unknown, not waiting for an answer, ended or over is refused and stays as it is (after its lazy
     * expiry). Never throws for anything a wallet sends. Whether the presentation was accepted is the verifier's
     * business: the wallet gets the same answer either way.
     */
    async receiveResponse(
      handle: string,
      form: unknown,
      /** The wallet's device and network hints (the routes' walletContext()). */
      wallet: WalletContext,
    ): Promise<ResponseResult> {
      // NFR-07 (Decision 067): this call's own work up to the final state, stored as handling_ms
      const handlingStarted = performance.now();
      const event = { wallet };
      const parsed = responseForm.safeParse(form);
      if (!parsed.success) {
        await recordRefusal(handle, 'malformed', wallet);
        return {
          ok: false,
          error: 'invalid_request',
          description: RESPONSE_MALFORMED,
          refusal: 'malformed',
        };
      }
      const answer = parsed.data;

      const received = await lifecycle.withSession(
        { handleHash: hashBase64Url(handle) },
        async ({ row, at, transition }): Promise<ResponseResult> => {
          const refused = (refusal: SubmissionRefusal, sessionId?: string): ResponseResult => ({
            ok: false,
            error: 'invalid_request',
            description: RESPONSE_NOT_AVAILABLE,
            refusal,
            ...(sessionId ? { sessionId } : {}),
          });
          if (!row) return refused('unknown_state');
          if (!sameState(answer.state, row.state)) return refused('unknown_state', row.id);
          const result =
            answer.error !== undefined
              ? await transition('declined', {
                  reasonCode: walletErrorCode(answer.error),
                  event: { ...event, details: { handlingMs: performance.now() - handlingStarted } },
                })
              : await transition('response_received', {
                  set: { responseReceivedAt: at },
                  event,
                });
          if (!result.ok) return refused('session_closed', row.id);
          return { ok: true, session: result.session, from: result.from };
        },
      );
      if (!received.ok) {
        // on its own, after the transaction: a refusal changes nothing, and its event never changes the answer
        await recordRefusal(handle, received.refusal, wallet);
        return received;
      }
      if (answer.vp_token === undefined) return received;

      // Outside the transaction: the lookups use the database (PGlite has one connection)
      const session = received.session;
      const template = findTemplate(session.templateId, session.templateVersion);
      /* v8 ignore next -- a session is only created for a known template (assertTemplateEnabled) */
      if (!template) throw new Error('verification session without a known template');
      const started = performance.now();
      const verification = await verifyPresentationForSession(
        answer.vp_token,
        {
          template,
          clientId: verifierClientId(publicBaseUrl, session.organisationId),
          nonceHash: session.nonceHash,
          now: now(),
        },
        presentationDeps,
        options.verificationTimeoutMs,
      );
      const verificationDurationMs = performance.now() - started;
      // Encrypted before the transaction (the data key may be read from a file the first time)
      const disclosures = await sealDisclosures(verification, session.id, () =>
        options.keyStore.getDataKey(VERIFICATION_DATA_KEY),
      );
      // The credential's activity hashes (Decision 071), also before the transaction (the key may be read from a file);
      // null when the credential was not identified or there is no key
      const activityHashes = verification.credentialRef
        ? await credentialActivity.hashes(verification.credentialRef, now())
        : null;
      const finished = await lifecycle.withSession(
        { sessionId: session.id },
        async ({ tx, at, transition }) => {
          // In a savepoint: a failure leaves the counts null and never fails the verification
          let credentialCounts: CredentialCounts | null = null;
          if (activityHashes)
            credentialCounts = await tx
              .transaction((sp) =>
                credentialActivity.record(sp, activityHashes, session.organisationId, at),
              )
              .catch(() => null);
          const result = await transition(
            verification.outcome === 'accepted' ? 'verified' : 'rejected',
            {
              ...(verification.firstFailureCode
                ? { reasonCode: verification.firstFailureCode }
                : {}),
              // the event has EVERY failed check's code, the session only the first (Decision 062)
              event: {
                ...event,
                reasonCodes: failedReasonCodes(verification.checks),
                details: {
                  credentialType: verification.credentialType,
                  issuerOrgId: verification.issuerOrgId,
                  statusResult: verification.status?.result ?? null,
                  statusAgeSeconds: verification.status?.ageSeconds ?? null,
                  verificationDurationMs,
                  handlingMs: performance.now() - handlingStarted,
                  credentialCounts,
                },
              },
            },
          );
          // Cancelled (or expired) while it was being checked: that stays, and nothing is kept
          /* v8 ignore next -- not-found: the session was there a moment ago */
          if (!result.ok) return result.reason === 'not-allowed' ? result.session : session;
          // The outcome is fixed and its event written: now the advisory score (Decision 082), bounded by the AI timeout,
          // stored with the result and appended as an anomaly_scored event. It changes nothing of the above
          const anomaly = await anomalyScoring.scoreInTransaction(tx, result.event);
          await recordResult(tx, {
            sessionId: session.id,
            organisationId: session.organisationId,
            verification,
            sealed: disclosures.sealed,
            at,
            retentionHours: options.retentionHours,
            anomaly,
          });
          return result.session;
        },
      );
      return {
        ok: true,
        session: finished,
        from: received.from,
        ...(disclosures.failed ? { disclosuresNotStored: true } : {}),
      };
    },
  };
}
