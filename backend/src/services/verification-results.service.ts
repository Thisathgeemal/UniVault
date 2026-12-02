/**
 * The results of checked presentations (migration 0019, Decision 043, docs/verification/presentation-verification.md
 * §6–§7):
 *
 * - recordResult(): THE insert of a result (and, for an accepted one only, of its disclosures), in the transaction
 *   that ends the session. The database refuses an accepted result with a check that did not pass, and disclosures of
 *   a rejected one, as well.
 * - Disclosed claims are kept for VERIFICATION_RESULT_RETENTION_HOURS (default 24) and deleted lazily after it: by
 *   every read of a result (purgeExpiredDisclosures()) and when the backend starts. There is no scheduler.
 * - get(): GET /verifier/sessions/:id/result, own organisation only; every view is recorded with the NAMES of the
 *   claims shown (verification_result_views), never a value. Nothing here logs.
 */
import { findTemplate } from '@univault/claims-validation/templates';
import { and, eq, lte } from 'drizzle-orm';
import type { VerifierSession } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import {
  issuers,
  verificationDisclosures,
  verificationResults,
  verificationResultViews,
  verificationSessions,
  type StoredCheck,
} from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import type { Check, PresentationVerification } from './presentation-verification.js';
import type { TemplatesService } from './templates.service.js';
import { isTerminal, type SessionState } from './verification-session-lifecycle.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Default of VERIFICATION_RESULT_RETENTION_HOURS. */
export const DEFAULT_RETENTION_HOURS = 24;

/** Only the codes of the checks: nothing else of a verification is stored. */
export const storedChecks = (checks: readonly Check[]): StoredCheck[] =>
  checks.map(({ id, status, reasonCode, subChecks }) => ({
    id,
    status,
    reasonCode,
    subChecks: subChecks.map((sub) => ({
      id: sub.id,
      status: sub.status,
      reasonCode: sub.reasonCode,
    })),
  }));

/**
 * THE insert of a verification result. Claims are kept only for an accepted result, and only the template's (the
 * policy check refused anything beyond it), until `at` + retention.
 */
export async function recordResult(
  tx: Tx,
  input: {
    sessionId: string;
    organisationId: string;
    verification: PresentationVerification;
    at: Date;
    retentionHours: number;
  },
): Promise<void> {
  const { sessionId, organisationId, verification, at } = input;
  const accepted = verification.outcome === 'accepted';
  const retentionExpiresAt = new Date(at.getTime() + input.retentionHours * 3600_000);
  await tx.insert(verificationResults).values({
    sessionId,
    organisationId,
    outcome: verification.outcome,
    checks: storedChecks(verification.checks),
    firstFailureCode: verification.firstFailureCode,
    credentialType: verification.credentialType,
    issuerOrgId: verification.issuerOrgId,
    verifiedAt: at,
    retentionExpiresAt: accepted ? retentionExpiresAt : null,
  });
  if (accepted && verification.disclosedClaims) {
    await tx.insert(verificationDisclosures).values({
      sessionId,
      organisationId,
      claims: verification.disclosedClaims,
      createdAt: at,
      expiresAt: retentionExpiresAt,
    });
  }
}

/** Deletes every disclosure whose retention is over. Returns how many. */
export async function purgeExpiredDisclosures(db: Db, at: Date): Promise<number> {
  const deleted = await db
    .delete(verificationDisclosures)
    .where(lte(verificationDisclosures.expiresAt, at))
    .returning({ sessionId: verificationDisclosures.sessionId });
  return deleted.length;
}

export interface ResultView {
  sessionId: string;
  outcome: 'accepted' | 'rejected';
  /** The first failed check's reason; null when accepted. */
  reasonCode: string | null;
  checks: StoredCheck[];
  credentialType: string | null;
  issuer: { id: string | null; name: string | null; verified: boolean };
  template: {
    id: string;
    version: number;
    name: { en: string; si: string };
    claims: { name: string; label: { en: string; si: string }; required: boolean }[];
  };
  /** Only for an accepted result whose retention is not over; else null. */
  disclosedClaims: Record<string, unknown> | null;
  /** Accepted, but the claims were deleted after the retention period. */
  disclosuresExpired: boolean;
  verifiedAt: Date;
  /** When the claims are (or were) deleted; null for a rejected result. */
  retentionExpiresAt: Date | null;
}

const notAvailable = (status: SessionState) =>
  new AppError(
    409,
    'VERIFICATION_RESULT_NOT_AVAILABLE',
    isTerminal(status)
      ? 'This verification ended without a checked response'
      : 'This verification has no result yet',
    { status },
  );

export type VerificationResultsService = ReturnType<typeof createVerificationResultsService>;

export function createVerificationResultsService(
  db: Db,
  options: {
    templates: TemplatesService;
    /** Lazy expiry of the session first (the lifecycle's), so that a status in the 409 is current. */
    currentStatus: (staff: VerifierSession, sessionId: string) => Promise<SessionState>;
    now: () => Date;
  },
) {
  const { now } = options;
  return {
    /** The result of a session of the staff member's organisation; the view is recorded (claim names only). */
    async get(staff: VerifierSession, sessionId: string): Promise<ResultView> {
      const organisationId = staff.organisation.id;
      const status = await options.currentStatus(staff, sessionId); // 404 for another organisation's
      const at = now();
      await purgeExpiredDisclosures(db, at);
      const [row] = await db
        .select({
          result: verificationResults,
          session: {
            templateId: verificationSessions.templateId,
            templateVersion: verificationSessions.templateVersion,
          },
          disclosure: { claims: verificationDisclosures.claims },
          issuerName: issuers.name,
        })
        .from(verificationResults)
        .innerJoin(verificationSessions, eq(verificationSessions.id, verificationResults.sessionId))
        .leftJoin(
          verificationDisclosures,
          eq(verificationDisclosures.sessionId, verificationResults.sessionId),
        )
        .leftJoin(issuers, eq(issuers.id, verificationResults.issuerOrgId))
        .where(
          and(
            eq(verificationResults.sessionId, sessionId),
            eq(verificationResults.organisationId, organisationId),
          ),
        );
      if (!row) throw notAvailable(status);
      const { result, session, disclosure } = row;
      const template = findTemplate(session.templateId, session.templateVersion);
      // Templates are code and never removed (Decision 040): a session's version is always there
      const described = options.templates.describe(template!);
      const accepted = result.outcome === 'accepted';
      const claims = accepted && disclosure?.claims ? disclosure.claims : null;
      const shown = claims ? Object.keys(claims) : [];
      await db.insert(verificationResultViews).values({
        sessionId,
        organisationId,
        staffId: staff.id,
        claimNames: shown,
        viewedAt: at,
      });
      const signature = result.checks.find((c) => c.id === 'issuer_signature');
      return {
        sessionId,
        outcome: result.outcome,
        reasonCode: result.firstFailureCode,
        checks: result.checks,
        credentialType: result.credentialType,
        issuer: {
          id: result.issuerOrgId,
          name: row.issuerName ?? null,
          verified: signature?.status === 'passed',
        },
        template: {
          id: session.templateId,
          version: session.templateVersion,
          name: described.name,
          claims: described.attributes.map((a) => ({
            name: a.path[0],
            label: a.label,
            required: a.required,
          })),
        },
        disclosedClaims: claims,
        disclosuresExpired: accepted && !claims,
        verifiedAt: result.verifiedAt,
        retentionExpiresAt: result.retentionExpiresAt,
      };
    },
  };
}
