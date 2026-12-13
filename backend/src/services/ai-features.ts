/**
 * THE builder of AI score requests (contract 1.2) from a stored verification event (Decision 084, docs/ai/integration.md
 * §5). The context features follow the Python definitions EXACTLY (ai-service/pipeline/features_context.py,
 * docs/ai/dataset-v1.md §3); the golden fixtures in docs/api/ai-service/golden/ prove it (test/ai-features-parity.test.ts
 * here, tests/test_pipeline_golden.py there).
 *
 * The rules:
 * - Order: events are ordered by (occurred_at, chain_key, chain_seq), the analytics export's order (the pipeline's seq).
 *   An event's features read only the events at or before it in that order: never a later one, even one written in the
 *   same millisecond after it. The event itself counts ("windows end at occurred_at, inclusive").
 * - Windows: 1 hour = (t - 1 h, t]; org_failure_rate_24h = (t - 24 h, t]; network_hint_sessions_1h also stays within the
 *   event's UTC day (a hint's key changes at 00:00 UTC, Decision 063) and counts sessions of ANY organisation.
 * - org_seconds_since_last_session: whole seconds (floor) from the organisation's latest session_created STRICTLY before
 *   the event, capped at 315 360 000; null without one. Recomputed here like the pipeline does (the stored value of
 *   recordEvent() is the same by construction).
 * - Without an organisation: every org_* count 0, the rate 0, the gap null. Without a network hint: null.
 * - org_failure_rate_24h = rejected / (verified + rejected), rounded to 4 decimals like Python's round() (half to even on
 *   the exact binary value: pyRound()), 0 when there was neither.
 * - hour_of_day / day_of_week on the Asia/Colombo clock (fixed UTC+05:30, no daylight saving), 0 = Sunday.
 * - The credential counts, device_unrecognised and org_distinct_credentials_1h are the event's stored values (the
 *   credential hashes never leave the backend; the pipeline keeps them from the export too).
 * - anomaly_scored rows are in the same chains but inert: no hint, no device, not a counted type.
 */
import { and, countDistinct, eq, gt, gte, isNotNull, lt, lte, max, or } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { verificationEvents, type VerificationEvent } from '../db/schema.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Executor = Db | Tx;

export const CONTRACT_VERSION = '1.2';
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
/** Asia/Colombo: UTC+05:30 all year. */
export const COLOMBO_OFFSET_MS = 19_800_000;
/** The pipeline's MAX_SECONDS_SINCE_LAST (and recordEvent()'s cap). */
export const MAX_SECONDS_SINCE_LAST = 315_360_000;

export interface ScoreEvent {
  event_type: string;
  template_id: string | null;
  template_version: number | null;
  credential_type: string | null;
  hour_of_day: number;
  day_of_week: number;
  outcome: string | null;
  reason_codes: string[];
  status_result: string | null;
  status_age_seconds: number | null;
  request_fetch_count: number | null;
  device_platform: string | null;
  fetch_after_create_ms: number | null;
  response_after_fetch_ms: number | null;
  verification_duration_ms: number | null;
  device_unrecognised: boolean | null;
}

export interface ScoreContext {
  org_sessions_1h: number;
  org_failures_1h: number;
  org_refusals_1h: number;
  org_failure_rate_24h: number;
  org_wrong_nonce_1h: number;
  org_status_stale_1h: number;
  org_fetch_limit_exceeded_1h: number;
  org_distinct_network_hints_1h: number;
  network_hint_sessions_1h: number | null;
  credential_verifications_1h: number | null;
  credential_distinct_verifiers_1h: number | null;
  org_unrecognised_device_1h: number;
  org_distinct_credentials_1h: number | null;
  org_seconds_since_last_session: number | null;
}

export interface ScoreRequest {
  contract_version: typeof CONTRACT_VERSION;
  event: ScoreEvent;
  context: ScoreContext;
}

/** What the organisation features read of one earlier (or the same) event of the organisation. */
export interface OrgHistoryRow {
  occurredAt: Date;
  eventType: string;
  reasonCodes: readonly string[];
  networkHint: string | null;
  deviceUnrecognised: boolean | null;
}

/** The position of an event in the export's order. */
type Position = Pick<VerificationEvent, 'occurredAt' | 'chainKey' | 'chainSeq'>;

/**
 * Python's round(x, digits) for a finite double: the exact binary value rounded half to even, then the nearest double
 * (JavaScript's Math.round and toFixed round an exact tie up: 1/32 = 0.03125 → 0.0313, Python 0.0312).
 */
export function pyRound(x: number, digits: number): number {
  if (!Number.isFinite(x) || x === 0) return x;
  const negative = x < 0;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(x));
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const exponentBits = (hi >>> 20) & 0x7ff;
  let mantissa = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let exponent: number;
  if (exponentBits === 0) {
    exponent = -1074; // subnormal
  } else {
    mantissa |= 1n << 52n;
    exponent = exponentBits - 1075;
  }
  // value = mantissa * 2^exponent; scaled = value * 10^digits = numerator / denominator
  let numerator = mantissa * 10n ** BigInt(digits);
  let denominator = 1n;
  if (exponent >= 0) numerator <<= BigInt(exponent);
  else denominator <<= BigInt(-exponent);
  let quotient = numerator / denominator;
  const twice = 2n * (numerator % denominator);
  if (twice > denominator || (twice === denominator && quotient % 2n === 1n)) quotient += 1n;
  const rounded = Number(quotient) / 10 ** digits;
  return negative ? -rounded : rounded;
}

/** Hour (0-23) and weekday (0 = Sunday) on the Colombo clock. */
export function colomboHourAndDay(at: Date): { hour: number; day: number } {
  const local = new Date(at.getTime() + COLOMBO_OFFSET_MS);
  return { hour: local.getUTCHours(), day: local.getUTCDay() };
}

/**
 * The nine organisation counts and the rate, from the organisation's events in (t - 24 h, t] at or before the event
 * (the event itself included). Pure: the parity test and the SQL path share it.
 */
export function orgFeatures(
  at: Date,
  rows: readonly OrgHistoryRow[],
): Omit<
  ScoreContext,
  | 'network_hint_sessions_1h'
  | 'credential_verifications_1h'
  | 'credential_distinct_verifiers_1h'
  | 'org_distinct_credentials_1h'
  | 'org_seconds_since_last_session'
> {
  const t = at.getTime();
  let sessions = 0;
  let failures = 0;
  let refusals = 0;
  let wrongNonce = 0;
  let stale = 0;
  let fetchLimit = 0;
  let unrecognised = 0;
  let rejected24 = 0;
  let verified24 = 0;
  const hints = new Set<string>();
  for (const row of rows) {
    const time = row.occurredAt.getTime();
    if (time > t || time <= t - DAY_MS) continue; // the caller's query already keeps (t - 24 h, t]
    const rejected = row.eventType === 'rejected';
    if (rejected) rejected24 += 1;
    if (row.eventType === 'verified') verified24 += 1;
    if (time <= t - HOUR_MS) continue;
    if (row.eventType === 'session_created') sessions += 1;
    if (rejected) failures += 1;
    if (row.eventType === 'submission_refused') refusals += 1;
    if (rejected && row.reasonCodes.includes('wrong_nonce')) wrongNonce += 1;
    if (rejected && row.reasonCodes.includes('status_stale')) stale += 1;
    if (row.eventType === 'request_fetch_limit_exceeded') fetchLimit += 1;
    if (row.networkHint !== null) hints.add(row.networkHint);
    if (row.deviceUnrecognised === true) unrecognised += 1;
  }
  const total = rejected24 + verified24;
  return {
    org_sessions_1h: sessions,
    org_failures_1h: failures,
    org_refusals_1h: refusals,
    // numpy: rej / max(rej + ver, 1) as a double, then round(·, 4)
    org_failure_rate_24h: total > 0 ? pyRound(rejected24 / total, 4) : 0,
    org_wrong_nonce_1h: wrongNonce,
    org_status_stale_1h: stale,
    org_fetch_limit_exceeded_1h: fetchLimit,
    org_distinct_network_hints_1h: hints.size,
    org_unrecognised_device_1h: unrecognised,
  };
}

/** Whole seconds from the previous session_created to the event (floor), capped; null without one. */
export function secondsSince(at: Date, last: Date | null): number | null {
  if (last === null) return null;
  return Math.min(Math.floor((at.getTime() - last.getTime()) / 1000), MAX_SECONDS_SINCE_LAST);
}

/** The event part of the request: the row's own fields, with the hour and weekday on the Colombo clock. */
export function scoreEvent(event: VerificationEvent): ScoreEvent {
  const { hour, day } = colomboHourAndDay(event.occurredAt);
  return {
    event_type: event.eventType,
    template_id: event.templateId,
    template_version: event.templateVersion,
    credential_type: event.credentialType,
    hour_of_day: hour,
    day_of_week: day,
    outcome: event.outcome,
    reason_codes: [...event.reasonCodes],
    status_result: event.statusResult,
    status_age_seconds: event.statusAgeSeconds,
    request_fetch_count: event.requestFetchCount,
    device_platform: event.devicePlatform,
    fetch_after_create_ms: event.fetchAfterCreateMs,
    response_after_fetch_ms: event.responseAfterFetchMs,
    verification_duration_ms: event.verificationDurationMs,
    device_unrecognised: event.deviceUnrecognised,
  };
}

/** Rows at or before `e` in the export's order (any chain). */
const atOrBefore = (e: Position) =>
  or(
    lt(verificationEvents.occurredAt, e.occurredAt),
    and(
      eq(verificationEvents.occurredAt, e.occurredAt),
      or(
        lt(verificationEvents.chainKey, e.chainKey),
        and(
          eq(verificationEvents.chainKey, e.chainKey),
          lte(verificationEvents.chainSeq, e.chainSeq),
        ),
      ),
    ),
  );

/** Rows of the event's own chain strictly before it. */
const strictlyBeforeInChain = (e: Position) =>
  or(
    lt(verificationEvents.occurredAt, e.occurredAt),
    and(
      eq(verificationEvents.occurredAt, e.occurredAt),
      lt(verificationEvents.chainSeq, e.chainSeq),
    ),
  );

/**
 * The score request of a stored event, read point in time from the database (in the caller's transaction when given:
 * the synchronous score sees the event it is about, written a moment ago in the same transaction).
 */
export async function buildScoreRequest(
  executor: Executor,
  event: VerificationEvent,
): Promise<ScoreRequest> {
  const at = event.occurredAt;
  const t = at.getTime();
  let org: ReturnType<typeof orgFeatures> = orgFeatures(at, []);
  let lastSession: Date | null = null;
  if (event.orgId !== null) {
    // one organisation = one chain: its order is (occurred_at, chain_seq)
    const rows = await executor
      .select({
        occurredAt: verificationEvents.occurredAt,
        eventType: verificationEvents.eventType,
        reasonCodes: verificationEvents.reasonCodes,
        networkHint: verificationEvents.networkHint,
        deviceUnrecognised: verificationEvents.deviceUnrecognised,
      })
      .from(verificationEvents)
      .where(
        and(
          eq(verificationEvents.orgId, event.orgId),
          gt(verificationEvents.occurredAt, new Date(t - DAY_MS)),
          atOrBefore(event),
        ),
      );
    org = orgFeatures(at, rows);
    const [previous] = await executor
      .select({ at: max(verificationEvents.occurredAt) })
      .from(verificationEvents)
      .where(
        and(
          eq(verificationEvents.orgId, event.orgId),
          eq(verificationEvents.eventType, 'session_created'),
          strictlyBeforeInChain(event),
        ),
      );
    lastSession = previous?.at ? new Date(previous.at) : null;
  }
  let hintSessions: number | null = null;
  if (event.networkHint !== null) {
    const dayStart = Math.floor(t / DAY_MS) * DAY_MS;
    const [hint] = await executor
      .select({ sessions: countDistinct(verificationEvents.sessionId) })
      .from(verificationEvents)
      .where(
        and(
          eq(verificationEvents.networkHint, event.networkHint),
          gt(verificationEvents.occurredAt, new Date(t - HOUR_MS)),
          gte(verificationEvents.occurredAt, new Date(dayStart)),
          isNotNull(verificationEvents.sessionId),
          atOrBefore(event),
        ),
      );
    hintSessions = Number(hint?.sessions ?? 0);
  }
  return {
    contract_version: CONTRACT_VERSION,
    event: scoreEvent(event),
    context: {
      org_sessions_1h: org.org_sessions_1h,
      org_failures_1h: org.org_failures_1h,
      org_refusals_1h: org.org_refusals_1h,
      org_failure_rate_24h: org.org_failure_rate_24h,
      org_wrong_nonce_1h: org.org_wrong_nonce_1h,
      org_status_stale_1h: org.org_status_stale_1h,
      org_fetch_limit_exceeded_1h: org.org_fetch_limit_exceeded_1h,
      org_distinct_network_hints_1h: org.org_distinct_network_hints_1h,
      network_hint_sessions_1h: hintSessions,
      credential_verifications_1h: event.credentialVerifications1h,
      credential_distinct_verifiers_1h: event.credentialDistinctVerifiers1h,
      org_unrecognised_device_1h: org.org_unrecognised_device_1h,
      org_distinct_credentials_1h: event.orgDistinctCredentials1h,
      org_seconds_since_last_session: secondsSince(at, lastSession),
    },
  };
}
