/**
 * SYNTHETIC verification history for the verifier portal's History page (Decision 045): the final sessions of
 * seed-data/verification-history.json, spread over the last 30 days from the moment of seeding, with their history entries
 * and, for checked presentations, a result whose checks satisfy migration 0019's CHECK (accepted only when all five
 * passed). No disclosures (as after the retention period), no holder, no claim, no token.
 *
 * Some checked sessions carry a SYNTHETIC activity check (`anomaly`, Decision 088): the result's anomaly fields (migration
 * 0028) and the anomaly_scored event right after the verified / rejected one, as the backend writes them (Decision 083), so
 * that the portal's activity check card and history filter have every state to show. The others have none (as results from
 * before scoring).
 *
 * Flagged activity (Decision 089): a session may also carry a background score of its session_created event
 * (`created_anomaly`, e.g. a late-evening burst), a refused submission after it ended (`refusal`, with its own score), and
 * staff `reviews` of those flags (flagged_event_reviews, migration 0030), so that the Flagged activity page is
 * demonstrable without the AI service. Every score goes through recordEvent() in the chain's order (the hash chains
 * verify), every review through the CHECKs of 0030 (a category that goes with its decision, a reviewer of the
 * organisation) and only of a flag that is suspicious.
 *
 * Idempotent: the sessions have fixed ids; a session that exists is left as it is (its dates included).
 */
import { randomBytes } from 'node:crypto';
import {
  effectiveStatusMaxAge,
  findTemplate,
  PLATFORM_STATUS_MAX_AGE_SECONDS,
  type VerificationTemplate,
} from '@univault/claims-validation/templates';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { anomalyEvent } from '../services/anomaly-scoring.js';
import { hashBase64Url } from '../services/dpop-proof.js';
import { REVIEW_CATEGORIES } from '../services/flagged-events.js';
import { CHECK_IDS, SUB_CHECKS, type CheckId } from '../services/presentation-verification.js';
import {
  failedReasonCodes,
  OUTCOME_OF,
  recordEvent,
  type AnomalyFields,
  type EventInput,
} from '../services/verification-events.js';
import type { Db } from './client.js';
import {
  flaggedEventReviews,
  organisationStaff,
  verificationResults,
  verificationSessionEvents,
  verificationSessions,
  type FlaggedReviewCategory,
  type FlaggedReviewDecision,
  type StoredCheck,
  type StoredStatusResult,
  type SubmissionRefusal,
  type VerificationEventType,
  type VerificationSessionState,
} from './schema.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface SeedHistorySession {
  id: string;
  days_ago: number;
  /** HH:MM in Asia/Colombo. */
  time: string;
  template: string;
  created_by: 'admin' | 'officer';
  result: 'accepted' | 'rejected' | 'declined' | 'expired' | 'cancelled';
  /** rejected: a reason code of verifyPresentationForSession(); declined: a wallet's OpenID4VP error code. */
  reason?: string;
  /** expired / cancelled: how far it got. */
  reached?: 'pending' | 'request_retrieved';
  /** accepted / rejected: the issuer of the presented credential. */
  issuer?: string;
  /** accepted / rejected: a synthetic activity check (Decision 088); none = a result from before scoring. */
  anomaly?: SeedAnomaly;
  /** The background score of its session_created event (Decision 089), 2 s after the event. */
  created_anomaly?: SeedAnomaly;
  /** A refused submission to the session after it ended (a late wallet), with its background score. */
  refusal?: { reason: SubmissionRefusal; after_seconds: number; anomaly?: SeedAnomaly };
  /** Staff reviews of its flags (Decision 089), oldest first: of the session_created, final or refusal event. */
  reviews?: SeedReview[];
}
export interface SeedReview {
  of: 'created' | 'result' | 'refusal';
  by: 'admin' | 'officer';
  decision: FlaggedReviewDecision;
  category: FlaggedReviewCategory;
  /** How long after the flagged event (never after the moment of seeding). */
  hours_after: number;
}
/** A seeded score of iforest-v1 (its threshold), or a Not Scored reason. */
export type SeedAnomaly =
  | { label: 'normal' | 'suspicious'; score: number; reasons?: string[] }
  | { not_scored: 'timeout' | 'unavailable' | 'circuit_open' };

/** iforest-v1's threshold (models/iforest-v1/manifest.json, Decision 078). */
export const SEED_ANOMALY_THRESHOLD = 0.6421;

/** The anomaly fields of a seeded activity check (the CHECK of migration 0028: label = score >= threshold). */
export function seededAnomaly(anomaly: SeedAnomaly, at: Date): AnomalyFields {
  if ('not_scored' in anomaly)
    return {
      status: 'not_scored',
      label: null,
      score: null,
      threshold: null,
      modelVersion: null,
      contractVersion: null,
      reasons: null,
      notScoredReason: anomaly.not_scored,
      latencyMs:
        anomaly.not_scored === 'timeout' ? 301 : anomaly.not_scored === 'circuit_open' ? 0 : 3,
      scoredAt: at,
    };
  if (anomaly.score >= SEED_ANOMALY_THRESHOLD !== (anomaly.label === 'suspicious'))
    throw new Error(`seed: the label ${anomaly.label} does not match the score ${anomaly.score}`);
  return {
    status: 'scored',
    label: anomaly.label,
    score: anomaly.score,
    threshold: SEED_ANOMALY_THRESHOLD,
    modelVersion: 'iforest-v1',
    contractVersion: '1.2',
    reasons: anomaly.reasons ?? [],
    notScoredReason: null,
    latencyMs: 8,
    scoredAt: at,
  };
}
export interface SeedHistoryFile {
  _synthetic: true;
  organisation_key: string;
  sessions: SeedHistorySession[];
}

/** Where a seeded rejection failed: the check and its sub-check (presentation-verification.md §3). */
const FAILED_AT: Record<string, [CheckId, string]> = {
  invalid_signature: ['issuer_signature', 'signature'],
  credential_expired: ['credential_integrity', 'validity_period'],
  wrong_nonce: ['holder_binding', 'nonce'],
  key_binding_stale: ['holder_binding', 'freshness'],
  credential_revoked: ['revocation_status', 'status'],
  missing_claim: ['policy', 'required_claims'],
  extra_claim: ['policy', 'no_extra_claims'],
};

/** The five checks of a seeded result: all passed, or one failed (policy not checked after a failed 1 or 2). */
/** The status a seeded rejection's reason stands for (presentation-verification.md §3.4); other reasons: no status. */
const STATUS_OF: Record<string, StoredStatusResult> = {
  credential_revoked: 'revoked',
  credential_superseded: 'superseded',
  credential_status_unknown: 'unknown',
  status_unavailable: 'unavailable',
  status_stale: 'stale',
};

/**
 * The status evidence of a seeded result (Decision 061, migration 0023's CHECKs): an accepted one was active and live at
 * `verifiedAt`; a rejection for a status reason carries that status; any other rejection none (as an older result).
 */
export function seededStatus(
  reason: string | null,
  template: VerificationTemplate | undefined,
  verifiedAt: Date,
): {
  statusResult: StoredStatusResult | null;
  statusSource: 'live' | null;
  statusCheckedAt: Date | null;
  statusAgeSeconds: number | null;
  statusMaxAgeSeconds: number | null;
} {
  const result = reason === null ? 'active' : STATUS_OF[reason];
  if (!result) {
    return {
      statusResult: null,
      statusSource: null,
      statusCheckedAt: null,
      statusAgeSeconds: null,
      statusMaxAgeSeconds: null,
    };
  }
  const max = effectiveStatusMaxAge(PLATFORM_STATUS_MAX_AGE_SECONDS, template ?? {});
  if (result === 'unknown' || result === 'unavailable') {
    return {
      statusResult: result,
      statusSource: null,
      statusCheckedAt: null,
      statusAgeSeconds: null,
      statusMaxAgeSeconds: max,
    };
  }
  const age = result === 'stale' ? max + 1 : 0;
  return {
    statusResult: result,
    statusSource: 'live',
    statusCheckedAt: new Date(verifiedAt.getTime() - age * 1000),
    statusAgeSeconds: age,
    statusMaxAgeSeconds: max,
  };
}

export function seededChecks(reason: string | null): StoredCheck[] {
  const failed = reason === null ? null : FAILED_AT[reason];
  if (reason !== null && !failed) throw new Error(`seed: no check for the reason ${reason}`);
  const untrusted = failed?.[0] === 'issuer_signature' || failed?.[0] === 'credential_integrity';
  return CHECK_IDS.map((id): StoredCheck => {
    const subs = SUB_CHECKS[id] as readonly string[];
    if (failed?.[0] === id) {
      const at = subs.indexOf(failed[1]);
      return {
        id,
        status: 'failed',
        reasonCode: reason,
        subChecks: subs.map((sub, index) => ({
          id: sub,
          status: index < at ? 'passed' : index === at ? 'failed' : 'not_checked',
          reasonCode: index === at ? reason : null,
        })),
      };
    }
    const status = id === 'policy' && untrusted ? 'not_checked' : 'passed';
    return {
      id,
      status,
      reasonCode: null,
      subChecks: subs.map((sub) => ({ id: sub, status, reasonCode: null })),
    };
  });
}

const COLOMBO_OFFSET_MS = 5.5 * 3600_000;
const secret = () => randomBytes(32).toString('base64url');

/** `days_ago` days before today's date in Colombo, at `time` there. */
function createdAtOf(session: SeedHistorySession, now: Date): Date {
  const colombo = new Date(now.getTime() + COLOMBO_OFFSET_MS);
  const [hours, minutes] = session.time.split(':').map(Number) as [number, number];
  return new Date(
    Date.UTC(
      colombo.getUTCFullYear(),
      colombo.getUTCMonth(),
      colombo.getUTCDate() - session.days_ago,
      hours,
      minutes,
    ) - COLOMBO_OFFSET_MS,
  );
}

/** Inserts the sessions that do not exist yet; returns how many were added. */
export async function seedVerificationHistory(
  tx: Tx,
  file: SeedHistoryFile,
  { emailDomain, now = new Date() }: { emailDomain: string; now?: Date },
): Promise<number> {
  const organisationId = file.organisation_key;
  const staff = await tx
    .select({ id: organisationStaff.id, email: organisationStaff.email })
    .from(organisationStaff)
    .where(
      and(
        eq(organisationStaff.organisationId, organisationId),
        inArray(organisationStaff.email, [`admin@${emailDomain}`, `officer@${emailDomain}`]),
        // staff of the verifier portal only (an organisation that also issues has issuer-only accounts)
        isNotNull(organisationStaff.verifierRole),
      ),
    );
  const staffId = (who: 'admin' | 'officer') => {
    const found = staff.find(({ email }) => email === `${who}@${emailDomain}`);
    if (!found) throw new Error(`seed: no ${who} for ${organisationId}`);
    return found.id;
  };

  let added = 0;
  // the verification events of the new sessions (Decision 062), written oldest first after the loop, so that each
  // organisation's chain follows the time line
  const events: EventInput[] = [];
  // the activity checks of the new sessions, written right after their verified / rejected event
  const anomalies = new Map<string, AnomalyFields>();
  // the background scores (Decision 089): of an event input, written right after it
  const backgroundScores = new Map<EventInput, AnomalyFields>();
  // the reviews of the new sessions' flags, written once their events exist
  const reviews: { input: EventInput; review: SeedReview; label: string | null }[] = [];
  for (const session of file.sessions) {
    const template = findTemplate(session.template);
    if (!template) throw new Error(`seed: unknown template ${session.template}`);
    const createdAt = createdAtOf(session, now);
    const expiresAt = new Date(createdAt.getTime() + 300_000);
    const at = (seconds: number) => new Date(createdAt.getTime() + seconds * 1000);
    const checked = session.result === 'accepted' || session.result === 'rejected';
    const retrieved =
      checked || session.result === 'declined' || session.reached === 'request_retrieved';
    const status: VerificationSessionState =
      session.result === 'accepted' ? 'verified' : session.result;
    const completedAt =
      session.result === 'expired'
        ? expiresAt
        : at(checked ? 46 : session.result === 'declined' ? 60 : 90);

    const [inserted] = await tx
      .insert(verificationSessions)
      .values({
        id: session.id,
        organisationId,
        staffId: staffId(session.created_by),
        templateId: template.id,
        templateVersion: template.version,
        requestHandleHash: hashBase64Url(secret()),
        state: secret(),
        status,
        version: 1 + (retrieved ? 1 : 0) + (checked ? 1 : 0) + 1,
        fetches: retrieved ? 1 : 0,
        nonceHash: retrieved ? hashBase64Url(secret()) : null,
        createdAt,
        expiresAt,
        requestRetrievedAt: retrieved ? at(20) : null,
        responseReceivedAt: checked ? at(45) : null,
        completedAt,
        outcomeReasonCode:
          session.result === 'rejected' || session.result === 'declined' ? session.reason! : null,
      })
      .onConflictDoNothing()
      .returning({ id: verificationSessions.id });
    if (!inserted) continue; // seeded before: left as it is
    added += 1;

    const steps: [VerificationSessionState | null, VerificationSessionState, Date][] = [
      [null, 'pending', createdAt],
    ];
    if (retrieved) steps.push(['pending', 'request_retrieved', at(20)]);
    if (checked) steps.push(['request_retrieved', 'response_received', at(45)]);
    steps.push([steps.at(-1)![1], status, completedAt]);
    await tx.insert(verificationSessionEvents).values(
      steps.map(([fromStatus, toStatus, createdAtOfStep]) => ({
        sessionId: session.id,
        organisationId,
        fromStatus,
        toStatus,
        reasonCode:
          toStatus === 'rejected' || toStatus === 'declined' ? (session.reason ?? null) : null,
        createdAt: createdAtOfStep,
      })),
    );

    // the same events the backend would have written, from the same values
    const base = {
      orgId: organisationId,
      sessionId: session.id,
      templateId: template.id,
      templateVersion: template.version,
    };
    const fetched = retrieved ? { fetchAfterCreateMs: 20_000, requestFetchCount: 1 } : {};
    const answered = checked ? { responseAfterFetchMs: 25_000 } : {};
    const wallet = retrieved
      ? { device: { platform: 'android' as const, walletVersion: '1.0.0' } }
      : {};
    const created: EventInput = {
      ...base,
      type: 'session_created',
      occurredAt: createdAt,
      requestFetchCount: 0,
    };
    events.push(created);
    const inputs: Partial<Record<SeedReview['of'], EventInput>> = { created };
    if (session.created_anomaly)
      backgroundScores.set(created, seededAnomaly(session.created_anomaly, at(2)));
    if (retrieved)
      events.push({
        ...base,
        ...fetched,
        ...wallet,
        type: 'request_retrieved',
        occurredAt: at(20),
      });
    if (checked)
      events.push({
        ...base,
        ...fetched,
        ...answered,
        ...wallet,
        type: 'response_received',
        occurredAt: at(45),
      });
    const finalType: VerificationEventType = status;
    const finalReason = session.result === 'rejected' ? session.reason! : null;
    const finalStatus = checked ? seededStatus(finalReason, template, completedAt) : null;
    const finalChecks = checked ? seededChecks(finalReason) : [];
    const finalTrusted =
      checked && finalChecks[0]!.status === 'passed' && finalChecks[1]!.status === 'passed';
    const final: EventInput = {
      ...base,
      ...fetched,
      ...answered,
      ...(checked || session.result === 'declined' ? wallet : {}),
      requestFetchCount: retrieved ? 1 : 0,
      type: finalType,
      occurredAt: completedAt,
      outcome: OUTCOME_OF[finalType] ?? null,
      reasonCodes: checked
        ? failedReasonCodes(finalChecks)
        : session.result === 'declined' && session.reason
          ? [session.reason]
          : [],
      ...(checked
        ? {
            credentialType: finalTrusted ? template.credentialTypes[0]! : null,
            issuerOrgId: session.issuer ?? null,
            statusResult: finalStatus!.statusResult,
            statusAgeSeconds: finalStatus!.statusAgeSeconds,
            verificationDurationMs: 4,
          }
        : {}),
    };
    events.push(final);
    inputs.result = final;
    if (session.refusal) {
      const refusedAt = new Date(completedAt.getTime() + session.refusal.after_seconds * 1000);
      const refusal: EventInput = {
        ...base,
        ...wallet,
        type: 'submission_refused',
        occurredAt: refusedAt,
        outcome: 'refused',
        reasonCodes: [session.refusal.reason],
      };
      events.push(refusal);
      inputs.refusal = refusal;
      if (session.refusal.anomaly)
        backgroundScores.set(
          refusal,
          seededAnomaly(session.refusal.anomaly, new Date(refusedAt.getTime() + 2000)),
        );
    }

    if (session.anomaly && !checked)
      throw new Error(`seed: an activity check belongs to a checked presentation (${session.id})`);
    const anomaly = session.anomaly ? seededAnomaly(session.anomaly, completedAt) : null;
    if (anomaly) anomalies.set(session.id, anomaly);
    for (const review of session.reviews ?? []) {
      const input = inputs[review.of];
      if (!input) throw new Error(`seed: no ${review.of} event to review (${session.id})`);
      const label = (review.of === 'result' ? anomaly : backgroundScores.get(input))?.label ?? null;
      if (!REVIEW_CATEGORIES[review.decision].includes(review.category))
        throw new Error(`seed: ${review.category} does not go with ${review.decision}`);
      reviews.push({ input, review, label });
    }
    if (checked) {
      const reason = session.result === 'rejected' ? session.reason! : null;
      const checks = seededChecks(reason);
      const trusted = checks[0]!.status === 'passed' && checks[1]!.status === 'passed';
      await tx.insert(verificationResults).values({
        sessionId: session.id,
        organisationId,
        outcome: reason === null ? 'accepted' : 'rejected',
        checks,
        firstFailureCode: reason,
        credentialType: trusted ? template.credentialTypes[0]! : null,
        issuerOrgId: session.issuer ?? null,
        verifiedAt: completedAt,
        // the claims were kept for 24 hours and are gone (no verification_disclosures row)
        retentionExpiresAt:
          reason === null ? new Date(completedAt.getTime() + 24 * 3600_000) : null,
        ...seededStatus(reason, template, completedAt),
        ...(anomaly
          ? {
              anomalyStatus: anomaly.status,
              anomalyLabel: anomaly.label,
              anomalyScore: anomaly.score,
              anomalyThreshold: anomaly.threshold,
              anomalyModelVersion: anomaly.modelVersion,
              anomalyContractVersion: anomaly.contractVersion,
              anomalyReasons: anomaly.reasons,
              anomalyNotScoredReason: anomaly.notScoredReason,
              anomalyLatencyMs: anomaly.latencyMs,
              anomalyScoredAt: anomaly.scoredAt,
            }
          : {}),
      });
    }
  }
  events.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const recordedIds = new Map<EventInput, string>();
  for (const event of events) {
    const recorded = await recordEvent(tx, event);
    recordedIds.set(event, recorded.id);
    const anomaly = event.sessionId ? anomalies.get(event.sessionId) : undefined;
    if (anomaly && (event.type === 'verified' || event.type === 'rejected'))
      await recordEvent(tx, anomalyEvent(recorded, anomaly));
    // a background score (session_created, submission_refused): right after its event, as the queue would
    const background = backgroundScores.get(event);
    if (background) await recordEvent(tx, anomalyEvent(recorded, background));
  }
  for (const { input, review, label } of reviews) {
    if (label !== 'suspicious')
      throw new Error(`seed: only a suspicious flag can be reviewed (${input.sessionId})`);
    const reviewedAt = new Date(
      Math.min(input.occurredAt.getTime() + review.hours_after * 3600_000, now.getTime()),
    );
    await tx.insert(flaggedEventReviews).values({
      eventId: recordedIds.get(input)!,
      orgId: organisationId,
      staffId: staffId(review.by),
      decision: review.decision,
      category: review.category,
      reviewedAt,
    });
  }
  return added;
}
