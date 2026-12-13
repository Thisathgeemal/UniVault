/**
 * The results of checked presentations (migration 0019, Decision 043, docs/verification/presentation-verification.md
 * §6–§7):
 *
 * - recordResult(): THE insert of a result (and, for an accepted one only, of its disclosures), in the transaction
 *   that ends the session. The database refuses an accepted result with a check that did not pass, and disclosures of
 *   a rejected one, as well.
 * - Disclosed claims are kept for VERIFICATION_RESULT_RETENTION_HOURS (default 24) and deleted lazily after it: by
 *   every read of a result (purgeExpiredDisclosures()) and when the backend starts. There is no scheduler.
 * - They are stored ENCRYPTED (Decision 050, migration 0021): sealDisclosures() before the result is recorded,
 *   openClaims() only in get() (the result endpoint), never in a list, the history or a status. A value that does not
 *   decrypt (another key, tampering) shows as unavailable, and the view records it ('unavailable'); nothing crashes.
 * - get(): GET /verifier/sessions/:id/result, own organisation only; every view is recorded with the NAMES of the
 *   claims shown (verification_result_views), never a value. Nothing here logs.
 */
import { findTemplate } from '@univault/claims-validation/templates';
import { and, eq, lte } from 'drizzle-orm';
import type { VerifierSession } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import type { DataKey } from '../keys/key-store.js';
import {
  issuers,
  verificationDisclosures,
  verificationResults,
  verificationResultViews,
  verificationSessions,
  type DisclosuresShown,
  type StoredCheck,
  type StoredStatusResult,
} from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { openClaims, sealClaims, storedKid } from './disclosure-cipher.js';
import type { Check, PresentationVerification } from './presentation-verification.js';
import type { TemplatesService } from './templates.service.js';
import { failedReasonCodes, recordEvent, type AnomalyFields } from './verification-events.js';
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
 * The claims of an accepted result, encrypted for recordResult(); null when there are none to keep or the data key is
 * not available (the result is then recorded without them and shows them as unavailable). Never throws.
 */
export async function sealDisclosures(
  verification: PresentationVerification,
  sessionId: string,
  dataKey: () => Promise<DataKey>,
): Promise<{ sealed: string | null; failed: boolean }> {
  if (verification.outcome !== 'accepted' || !verification.disclosedClaims)
    return { sealed: null, failed: false };
  try {
    return {
      sealed: sealClaims(verification.disclosedClaims, sessionId, await dataKey()),
      failed: false,
    };
  } catch {
    return { sealed: null, failed: true };
  }
}

/**
 * THE insert of a verification result. Claims are kept only for an accepted result, and only the template's (the
 * policy check refused anything beyond it), encrypted (`sealed`, from sealDisclosures()), until `at` + retention.
 */
export async function recordResult(
  tx: Tx,
  input: {
    sessionId: string;
    organisationId: string;
    verification: PresentationVerification;
    /** sealDisclosures(): the encrypted claims of an accepted result, or null. */
    sealed: string | null;
    at: Date;
    retentionHours: number;
    /** The advisory anomaly result (Decision 082): scored, or Not Scored with its reason. Never changes the outcome. */
    anomaly: AnomalyFields;
  },
): Promise<void> {
  const { sessionId, organisationId, verification, at, sealed } = input;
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
    // Decision 061: the status evidence at the time of verification (codes and the verifier's clock; never a credential
    // id or the issuer's status time). All null when the status was not checked
    statusResult: verification.status?.result ?? null,
    statusSource: verification.status?.source ?? null,
    statusCheckedAt: verification.status?.checkedAt ?? null,
    statusAgeSeconds: verification.status?.ageSeconds ?? null,
    statusMaxAgeSeconds: verification.status?.maxAgeSeconds ?? null,
    // migration 0028: the anomaly result, written once with the result (results are append-only)
    anomalyStatus: input.anomaly.status,
    anomalyLabel: input.anomaly.label,
    anomalyScore: input.anomaly.score,
    anomalyThreshold: input.anomaly.threshold,
    anomalyModelVersion: input.anomaly.modelVersion,
    anomalyContractVersion: input.anomaly.contractVersion,
    anomalyReasons: input.anomaly.reasons,
    anomalyNotScoredReason: input.anomaly.notScoredReason,
    anomalyLatencyMs:
      input.anomaly.latencyMs === null ? null : Math.max(0, Math.round(input.anomaly.latencyMs)),
    anomalyScoredAt: input.anomaly.scoredAt,
  });
  if (accepted && sealed) {
    await tx.insert(verificationDisclosures).values({
      sessionId,
      organisationId,
      ciphertext: sealed,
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
  /** Accepted and within the retention period, but the claims cannot be shown (not stored, or not decryptable). */
  disclosuresUnavailable: boolean;
  verifiedAt: Date;
  /** When the claims are (or were) deleted; null for a rejected result. */
  retentionExpiresAt: Date | null;
  /**
   * The status evidence AT THE TIME OF VERIFICATION (Decision 061): what the revocation_status check saw, where from,
   * when, how old, and the limit applied. null when the status was not checked (or the result predates migration 0023).
   * Only in this endpoint: never in a list, the history, the events or a status.
   */
  status: {
    result: StoredStatusResult;
    source: 'live' | 'cached' | 'signed_list' | null;
    checkedAt: Date | null;
    ageSeconds: number | null;
    maxAgeSeconds: number;
  } | null;
  /**
   * The advisory anomaly result (Decision 082, docs/ai/integration.md): `scored` with label (normal | suspicious), score,
   * threshold, model and contract version and the top request field names, or `not_scored` with the reason. null for a
   * result older than migration 0028. Only in this endpoint (no score in lists, history, status or events). It never
   * changed the outcome above.
   */
  anomaly: {
    status: 'scored' | 'not_scored';
    label: 'normal' | 'suspicious' | null;
    score: number | null;
    threshold: number | null;
    modelVersion: string | null;
    contractVersion: string | null;
    reasons: string[];
    notScoredReason: string | null;
    latencyMs: number | null;
    scoredAt: Date | null;
  } | null;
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
    /** The key store's VERIFICATION_DATA_KEY (getDataKey()). */
    dataKey: () => Promise<DataKey>;
    /** A data key by its kid (a retired one after a rotation, Decision 055); the active one is `dataKey`. */
    dataKeyByKid?: (kid: string) => Promise<DataKey | null>;
    now: () => Date;
  },
) {
  const { now } = options;
  return {
    /**
     * The result of a session of the staff member's organisation; the view is recorded (claim names only, and what was
     * shown of the claims). `decryptionFailed`: the stored claims did not decrypt (the route logs it, ids only).
     */
    async get(
      staff: VerifierSession,
      sessionId: string,
    ): Promise<ResultView & { decryptionFailed: boolean }> {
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
          disclosure: { ciphertext: verificationDisclosures.ciphertext },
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
      let claims: Record<string, unknown> | null = null;
      let decryptionFailed = false;
      if (accepted && disclosure?.ciphertext) {
        try {
          const active = await options.dataKey();
          const kid = storedKid(disclosure.ciphertext);
          // encrypted with another key (before a rotation, e.g. a restored backup): that key if it is still kept
          const key =
            kid && kid !== active.kid ? ((await options.dataKeyByKid?.(kid)) ?? active) : active;
          claims = openClaims(disclosure.ciphertext, sessionId, key);
        } catch {
          // Another key, a value moved or changed (DisclosureCipherError), or no data key (KeyStoreError):
          // unavailable, never a crash
          decryptionFailed = true;
        }
      }
      const expired =
        accepted &&
        !claims &&
        result.retentionExpiresAt !== null &&
        result.retentionExpiresAt <= at;
      const shownState: DisclosuresShown = !accepted
        ? 'none'
        : claims
          ? 'shown'
          : expired
            ? 'expired'
            : 'unavailable';
      const shown = claims ? Object.keys(claims) : [];
      // the view audit and its verification event (Decision 062) together: codes only, never a claim or staff text
      await db.transaction(async (tx) => {
        await tx.insert(verificationResultViews).values({
          sessionId,
          organisationId,
          staffId: staff.id,
          claimNames: shown,
          viewedAt: at,
          disclosures: shownState,
        });
        await recordEvent(tx, {
          type: 'result_viewed',
          occurredAt: at,
          orgId: organisationId,
          sessionId,
          templateId: session.templateId,
          templateVersion: session.templateVersion,
          credentialType: result.credentialType,
          issuerOrgId: result.issuerOrgId,
          outcome: result.outcome,
          reasonCodes: failedReasonCodes(result.checks),
          statusResult: result.statusResult,
          statusAgeSeconds: result.statusAgeSeconds,
        });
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
        disclosuresExpired: shownState === 'expired',
        disclosuresUnavailable: shownState === 'unavailable',
        verifiedAt: result.verifiedAt,
        retentionExpiresAt: result.retentionExpiresAt,
        status:
          result.statusResult !== null && result.statusMaxAgeSeconds !== null
            ? {
                result: result.statusResult,
                source: result.statusSource,
                checkedAt: result.statusCheckedAt,
                ageSeconds: result.statusAgeSeconds,
                maxAgeSeconds: result.statusMaxAgeSeconds,
              }
            : null,
        anomaly:
          result.anomalyStatus === null
            ? null
            : {
                status: result.anomalyStatus,
                label: result.anomalyLabel,
                score: result.anomalyScore,
                threshold: result.anomalyThreshold,
                modelVersion: result.anomalyModelVersion,
                contractVersion: result.anomalyContractVersion,
                reasons: result.anomalyReasons ?? [],
                notScoredReason: result.anomalyNotScoredReason,
                latencyMs: result.anomalyLatencyMs,
                scoredAt: result.anomalyScoredAt,
              },
        decryptionFailed,
      };
    },
  };
}
