/**
 * Verification sessions: a verifier's presentation request, from the QR code to the answer (OpenID4VP 1.0,
 * Decision 041, docs/api/verification-sessions-api.md). Nothing of a holder is stored here.
 *
 * - The address in the QR code has a 256-bit value (the handle) of its own, stored as a hash: the session id, which
 *   staff use and logs show, opens nothing.
 * - The nonce is made when a wallet FETCHES the request and is only in that request; its hash is stored. Fetching
 *   again (at most MAX_REQUEST_FETCHES times, for a lost answer) makes a new one: only the newest counts.
 * - `expired` is computed, never stored (as in Decision 013).
 */
import { randomBytes } from 'node:crypto';
import { findTemplate, toDcqlQuery } from '@univault/claims-validation/templates';
import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import type { VerifierSession } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import { verificationSessions, type VerificationSession } from '../db/schema.js';
import { PLATFORM_KEY_OWNER, verifierKeyOwner, type KeyStore } from '../keys/key-store.js';
import { AppError, notImplemented } from '../lib/errors.js';
import { verificationUri, verifierClientId } from '../lib/issuer-identifier.js';
import { hashBase64Url } from './dpop-proof.js';
import type { RequestObjectSigner } from './request-object.js';
import type { TemplatesService } from './templates.service.js';

/** Once, and twice more for an answer that got lost on the way (as in Decision 032; CHECK in migration 0017). */
export const MAX_REQUEST_FETCHES = 3;

/** OpenID4VP 1.0 §5.1 and B.3.4: issuers sign with RS256, holders with ES256. */
export const CLIENT_METADATA = {
  vp_formats_supported: {
    'dc+sd-jwt': { 'sd-jwt_alg_values': ['RS256'], 'kb-jwt_alg_values': ['ES256'] },
  },
};

export type SessionStatus = VerificationSession['status'] | 'expired';

export interface SessionView {
  sessionId: string;
  templateId: string;
  templateVersion: number;
  status: SessionStatus;
  createdAt: Date;
  expiresAt: Date;
  fetchedAt: Date | null;
  completedAt: Date | null;
  serverTime: Date;
}

/** The states in which a wallet may still fetch the request and answer. */
const OPEN = ['pending', 'request_fetched'] as const;
const isOpen = (status: SessionStatus) => (OPEN as readonly SessionStatus[]).includes(status);

/** THE status rule: an open session is expired from `expires_at` on (inclusive). */
export function sessionStatus(
  session: Pick<VerificationSession, 'status' | 'expiresAt'>,
  now: Date,
): SessionStatus {
  return isOpen(session.status) && now >= session.expiresAt ? 'expired' : session.status;
}

const secret = () => randomBytes(32).toString('base64url');

const sessionNotFound = () =>
  new AppError(404, 'VERIFICATION_SESSION_NOT_FOUND', 'Verification session not found');
/** One answer for unknown, expired, cancelled, answered and used up. */
const requestNotAvailable = () =>
  new AppError(404, 'VERIFICATION_REQUEST_NOT_AVAILABLE', 'This request is not available');

export type VerificationSessionsService = ReturnType<typeof createVerificationSessionsService>;

export function createVerificationSessionsService(
  db: Db,
  options: {
    templates: TemplatesService;
    signer: RequestObjectSigner;
    keyStore: KeyStore;
    publicBaseUrl: string;
    ttlSeconds: number;
    now: () => Date;
  },
) {
  const { publicBaseUrl, now } = options;
  const view = (row: VerificationSession, at: Date): SessionView => ({
    sessionId: row.id,
    templateId: row.templateId,
    templateVersion: row.templateVersion,
    status: sessionStatus(row, at),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    fetchedAt: row.fetchedAt,
    completedAt: row.completedAt,
    serverTime: at,
  });
  const own = (staff: VerifierSession, sessionId: string) =>
    and(
      eq(verificationSessions.id, sessionId),
      eq(verificationSessions.organisationId, staff.organisation.id),
    );
  const open = (at: Date) =>
    and(inArray(verificationSessions.status, OPEN), gt(verificationSessions.expiresAt, at));

  const get = async (staff: VerifierSession, sessionId: string): Promise<SessionView> => {
    const [row] = await db.select().from(verificationSessions).where(own(staff, sessionId));
    if (!row) throw sessionNotFound();
    return view(row, now());
  };
  /** The open session of an address, or the one refusal. */
  const openSession = async (handle: string): Promise<VerificationSession> => {
    const [row] = await db
      .select()
      .from(verificationSessions)
      .where(eq(verificationSessions.requestHandleHash, hashBase64Url(handle)));
    if (!row || !isOpen(sessionStatus(row, now()))) throw requestNotAvailable();
    return row;
  };

  return {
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
      const [row] = await db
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
          expiresAt: new Date((Math.floor(createdAt.getTime() / 1000) + options.ttlSeconds) * 1000),
        })
        .returning();
      const clientId = encodeURIComponent(verifierClientId(publicBaseUrl, organisationId));
      const requestUri = encodeURIComponent(verificationUri(publicBaseUrl, handle, 'request'));
      return {
        ...view(row!, createdAt),
        qrContent: `openid4vp://?client_id=${clientId}&request_uri=${requestUri}`,
      };
    },

    /** For polling: own organisation only. */
    get,

    /** Ends an open session; 409 for one that has ended or was answered. */
    async cancel(staff: VerifierSession, sessionId: string): Promise<SessionView> {
      const at = now();
      const [row] = await db
        .update(verificationSessions)
        .set({ status: 'cancelled', completedAt: at })
        .where(and(own(staff, sessionId), open(at)))
        .returning();
      if (row) return view(row, at);
      const { status } = await get(staff, sessionId);
      throw new AppError(
        409,
        'VERIFICATION_SESSION_NOT_ACTIVE',
        'This verification can no longer be cancelled',
        { status },
      );
    },

    /**
     * The signed request object for a wallet. Signed first and handed out only if the session is still open then:
     * a failure to sign uses up nothing, and a cancellation in between wins.
     */
    async requestObject(handle: string): Promise<{ jws: string; session: VerificationSession }> {
      const session = await openSession(handle);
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
          client_metadata: CLIENT_METADATA,
        },
        session.expiresAt,
      );
      const at = now();
      const [handedOut] = await db
        .update(verificationSessions)
        .set({
          status: 'request_fetched',
          nonceHash: hashBase64Url(nonce),
          fetches: sql`${verificationSessions.fetches} + 1`,
          fetchedAt: sql`coalesce(${verificationSessions.fetchedAt}, ${at.toISOString()}::timestamptz)`,
        })
        .where(
          and(
            eq(verificationSessions.id, session.id),
            open(at),
            lt(verificationSessions.fetches, MAX_REQUEST_FETCHES),
          ),
        )
        .returning();
      if (!handedOut) throw requestNotAvailable();
      return { jws, session: handedOut };
    },

    /** PART 2: checks only that the session is open. The answer itself is neither read nor kept. */
    async receiveResponse(handle: string): Promise<never> {
      await openSession(handle);
      throw notImplemented('the next task (checking the presentation)');
    },
  };
}
