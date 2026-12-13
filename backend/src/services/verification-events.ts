/**
 * Verification events for analytics and audit (migration 0024, Decisions 062-064, docs/analytics/verification-events.md).
 *
 * - recordEvent(): THE insert. It builds the row from an explicit allow-list of fields (EventInput), never from a
 *   spread of anything a caller holds, so nothing else can reach the table: no claim name or value, disclosure,
 *   vp_token, KB-JWT, nonce, state, request handle, credential id, holder key, raw IP address, raw User-Agent or staff
 *   text. Callers run it in the transaction of the change it describes (the lifecycle does), so no event is lost and
 *   no change goes unrecorded.
 * - Tamper evidence (Decision 064): event_hash = SHA-256 of the canonical JSON of the row (prev_hash included),
 *   chained per organisation (no organisation: the 'platform' chain). The chain head is row-locked (FOR UPDATE) for
 *   the insert: concurrent inserts wait for each other and cannot fork the chain. verifyEventChains() recomputes it.
 * - Retention: purgeVerificationEvents() (the database function of migration 0024) deletes the oldest events of each
 *   chain and keeps the hash of the last one deleted as the chain's checkpoint.
 * - Hints (Decision 063): the wallet's own header (platform and app version, parseDeviceHint()) and a keyed hash of
 *   the client's address PREFIX with a key of the day (createNetworkHinter()). Never the address or the User-Agent.
 */
import { createHash, createHmac, randomUUID, type KeyObject } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import { and, asc, countDistinct, eq, gt, lte, max, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  credentialActivity,
  verificationEventChains,
  verificationEvents,
  type AnomalyLabel,
  type AnomalyNotScoredReason,
  type AnomalyStatus,
  type DevicePlatform,
  type StoredCheck,
  type StoredStatusResult,
  type SubmissionRefusal,
  type VerificationEvent,
  type StoredEventType,
  type VerificationEventOutcome,
  type VerificationEventType,
  type VerificationSession,
} from '../db/schema.js';
import { CREDENTIAL_ACTIVITY_WINDOW_MS } from './credential-activity.js';
import { isDeviceUnrecognised } from './wallet-releases.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Executor = Db | Tx;

/**
 * Bump with any change of the stored fields or their meaning (and document it in verification-events.md).
 * 2 (migration 0025, Decision 067): `handling_ms` and `request_object_ms`; the hash covers them only from version 2 on.
 * 3 (migration 0026, Decisions 071, 072): `credential_verifications_1h`, `credential_distinct_verifiers_1h` and
 *   `device_unrecognised`; the hash covers them only from version 3 on.
 * 4 (migration 0027, Decision 075): `org_distinct_credentials_1h` and `org_seconds_since_last_session`, computed by
 *   recordEvent() itself (orgContextOf()); the hash covers them only from version 4 on.
 * 5 (migration 0028, Decision 083): the event type `anomaly_scored` with `scored_event_id` and the `anomaly_*` columns (all
 *   null on every other type); the hash covers them only from version 5 on.
 */
export const EVENT_SCHEMA_VERSION = 5;
/** org_seconds_since_last_session's cap (10 years; the AI contract's maximum and migration 0027's CHECK). */
export const MAX_SECONDS_SINCE_LAST_SESSION = 315_360_000;
export const PLATFORM_CHAIN = 'platform';
/** VERIFICATION_EVENT_RETENTION_DAYS default. */
export const DEFAULT_EVENT_RETENTION_DAYS = 180;
/** The key store's data key whose day keys make network hints (Decision 063). */
export const NETWORK_HINT_DATA_KEY = 'network-hint';
/** The wallet's header (wallet/src/config/app-info.ts): `<android|ios>/<major.minor.patch>`, nothing else. */
export const WALLET_HEADER = 'UniVault-Wallet';

const REASON_CODE = /^[a-z][a-z0-9_]{1,39}$/;
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
/** migration 0024's CHECK: anything else (a presentation's own odd vct) is stored as null, never refused. */
const CREDENTIAL_TYPE = /^urn:[A-Za-z0-9:._-]{1,190}$/;

export const chainKeyOf = (orgId: string | null): string =>
  orgId === null ? PLATFORM_CHAIN : `org:${orgId}`;

export interface DeviceHint {
  platform: DevicePlatform;
  /** Only with android or ios. */
  walletVersion: string | null;
}
export const UNKNOWN_DEVICE: DeviceHint = { platform: 'unknown', walletVersion: null };

/** What a wallet request contributes to its events: the parsed header and the network hint, nothing raw. */
export interface WalletContext {
  device: DeviceHint;
  networkHint: string | null;
}

/** An anomaly result (migration 0028): of a verification_results row, or of an anomaly_scored event. */
export interface AnomalyFields {
  status: AnomalyStatus;
  label: AnomalyLabel | null;
  score: number | null;
  threshold: number | null;
  modelVersion: string | null;
  contractVersion: string | null;
  /** Request field names only, at most 5. */
  reasons: string[] | null;
  notScoredReason: AnomalyNotScoredReason | null;
  latencyMs: number | null;
  scoredAt: Date;
}

/** THE allow-list: every field an event may hold. Anything not here cannot be stored. */
export interface EventInput {
  type: StoredEventType;
  occurredAt: Date;
  orgId: string | null;
  sessionId: string | null;
  templateId?: string | null;
  templateVersion?: number | null;
  credentialType?: string | null;
  issuerOrgId?: string | null;
  outcome?: VerificationEventOutcome | null;
  reasonCodes?: readonly string[];
  statusResult?: StoredStatusResult | null;
  statusAgeSeconds?: number | null;
  fetchAfterCreateMs?: number | null;
  responseAfterFetchMs?: number | null;
  verificationDurationMs?: number | null;
  /** The response endpoint's own work (final events of an answer; Decision 067). */
  handlingMs?: number | null;
  /** The request_uri's own work (request_retrieved; Decision 067). */
  requestObjectMs?: number | null;
  requestFetchCount?: number | null;
  /** The wallet's header; device_unrecognised is derived from it (Decision 072), never passed in. */
  device?: DeviceHint | null;
  networkHint?: string | null;
  /**
   * The credential's activity counts (credential-activity.ts, Decision 071): verified / rejected only, and only when the
   * checks identified the credential. Counts only: the activity hash never reaches an event.
   */
  credentialCounts?: {
    credentialVerifications1h: number;
    credentialDistinctVerifiers1h: number;
  } | null;
  /** anomaly_scored only (Decision 083): the event this score is of (an event id, never a session or credential id). */
  scoredEventId?: string | null;
  /** anomaly_scored only: the result. */
  anomaly?: AnomalyFields | null;
}

/** The fields of a row that its hash covers (all but event_hash), in the form both writer and verifier read. */
type HashedRow = Omit<VerificationEvent, 'eventHash'>;

/** Canonical JSON: keys sorted at every level, dates as ISO strings, no white space. */
export function canonicalJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * SHA-256 (hex) of the row's canonical JSON; prev_hash is part of it. The fields of version 2 (Decision 067) are part of it
 * only in rows of version 2 or later, those of version 3 (Decisions 071, 072) only in rows of version 3 or later, those of
 * version 4 (Decision 075) only in rows of version 4 or later: an older row hashes exactly as it did when it was written
 * (canonicalJson drops undefined), so earlier chains still verify.
 */
export const eventHashOf = (row: HashedRow): string =>
  createHash('sha256')
    .update(
      canonicalJson({
        id: row.id,
        chainKey: row.chainKey,
        chainSeq: row.chainSeq,
        occurredAt: row.occurredAt,
        eventType: row.eventType,
        orgId: row.orgId,
        sessionId: row.sessionId,
        templateId: row.templateId,
        templateVersion: row.templateVersion,
        credentialType: row.credentialType,
        issuerOrgId: row.issuerOrgId,
        outcome: row.outcome,
        reasonCodes: row.reasonCodes,
        statusResult: row.statusResult,
        statusAgeSeconds: row.statusAgeSeconds,
        fetchAfterCreateMs: row.fetchAfterCreateMs,
        responseAfterFetchMs: row.responseAfterFetchMs,
        verificationDurationMs: row.verificationDurationMs,
        handlingMs: row.schemaVersion >= 2 ? row.handlingMs : undefined,
        requestObjectMs: row.schemaVersion >= 2 ? row.requestObjectMs : undefined,
        credentialVerifications1h:
          row.schemaVersion >= 3 ? row.credentialVerifications1h : undefined,
        credentialDistinctVerifiers1h:
          row.schemaVersion >= 3 ? row.credentialDistinctVerifiers1h : undefined,
        deviceUnrecognised: row.schemaVersion >= 3 ? row.deviceUnrecognised : undefined,
        orgDistinctCredentials1h: row.schemaVersion >= 4 ? row.orgDistinctCredentials1h : undefined,
        orgSecondsSinceLastSession:
          row.schemaVersion >= 4 ? row.orgSecondsSinceLastSession : undefined,
        ...(row.schemaVersion >= 5
          ? {
              scoredEventId: row.scoredEventId,
              anomalyStatus: row.anomalyStatus,
              anomalyLabel: row.anomalyLabel,
              anomalyScore: row.anomalyScore,
              anomalyThreshold: row.anomalyThreshold,
              anomalyModelVersion: row.anomalyModelVersion,
              anomalyContractVersion: row.anomalyContractVersion,
              anomalyReasons: row.anomalyReasons,
              anomalyNotScoredReason: row.anomalyNotScoredReason,
              anomalyLatencyMs: row.anomalyLatencyMs,
              anomalyScoredAt: row.anomalyScoredAt,
            }
          : {}),
        requestFetchCount: row.requestFetchCount,
        devicePlatform: row.devicePlatform,
        walletVersion: row.walletVersion,
        networkHint: row.networkHint,
        schemaVersion: row.schemaVersion,
        prevHash: row.prevHash,
      }),
    )
    .digest('hex');

const wholeMs = (value: number | null | undefined): number | null =>
  value === null || value === undefined || !Number.isFinite(value)
    ? null
    : Math.max(0, Math.round(value));

export interface OrgContext {
  orgDistinctCredentials1h: number;
  orgSecondsSinceLastSession: number | null;
}

/**
 * The two organisation context values of contract 1.2 (Decision 075, migration 0027), read in the caller's transaction at
 * the event's time `at`, BEFORE the event is inserted:
 * - orgDistinctCredentials1h: distinct activity hashes of the organisation in credential_activity in (at − 1 h, at]. The
 *   presentation being recorded is already there (credential-activity.ts record() runs first), so it counts itself. Only
 *   the count leaves the query: never a hash.
 * - orgSecondsSinceLastSession: whole seconds from the latest session_created of the organisation at or before `at`
 *   (the event itself is not inserted yet, so a session_created never counts itself), capped; null without one.
 * An event without an organisation: 0 and null.
 */
export async function orgContextOf(tx: Tx, orgId: string | null, at: Date): Promise<OrgContext> {
  if (orgId === null) return { orgDistinctCredentials1h: 0, orgSecondsSinceLastSession: null };
  const [distinct] = await tx
    .select({ credentials: countDistinct(credentialActivity.activityHash) })
    .from(credentialActivity)
    .where(
      and(
        eq(credentialActivity.orgId, orgId),
        gt(credentialActivity.occurredAt, new Date(at.getTime() - CREDENTIAL_ACTIVITY_WINDOW_MS)),
        lte(credentialActivity.occurredAt, at),
      ),
    );
  const [previous] = await tx
    .select({ at: max(verificationEvents.occurredAt) })
    .from(verificationEvents)
    .where(
      and(
        eq(verificationEvents.orgId, orgId),
        eq(verificationEvents.eventType, 'session_created'),
        lte(verificationEvents.occurredAt, at),
      ),
    );
  const last = previous?.at ? new Date(previous.at) : null;
  return {
    orgDistinctCredentials1h: Number(distinct?.credentials ?? 0),
    orgSecondsSinceLastSession: last
      ? Math.min(Math.floor((at.getTime() - last.getTime()) / 1000), MAX_SECONDS_SINCE_LAST_SESSION)
      : null,
  };
}

/**
 * THE insert of an event, in the caller's transaction. Locks the chain head, appends with the next sequence number and
 * the hash, and moves the head. Throws on a value outside the rules (a programming error): the transaction then rolls
 * back with the change it describes.
 */
export async function recordEvent(tx: Tx, input: EventInput): Promise<VerificationEvent> {
  const reasonCodes = [...new Set(input.reasonCodes ?? [])];
  if (!reasonCodes.every((code) => REASON_CODE.test(code)))
    throw new TypeError('event reason codes are fixed codes');
  const device = input.device ?? null;
  const counts = input.credentialCounts ?? null;
  if (counts && input.type !== 'verified' && input.type !== 'rejected')
    throw new TypeError('credential counts belong to a checked presentation');
  const anomaly = input.anomaly ?? null;
  if ((input.type === 'anomaly_scored') !== (anomaly !== null && Boolean(input.scoredEventId)))
    throw new TypeError('an anomaly result and its scored event belong to an anomaly_scored event');
  const chainKey = chainKeyOf(input.orgId);
  await tx.insert(verificationEventChains).values({ chainKey }).onConflictDoNothing();
  const [head] = await tx
    .select({
      lastSeq: verificationEventChains.lastSeq,
      lastHash: verificationEventChains.lastHash,
    })
    .from(verificationEventChains)
    .where(eq(verificationEventChains.chainKey, chainKey))
    .for('update');
  // after the lock: one organisation's events are counted in their order of writing
  const occurredAt = new Date(input.occurredAt.getTime());
  const orgContext = await orgContextOf(tx, input.orgId, occurredAt);
  const row: HashedRow = {
    id: randomUUID(),
    chainKey,
    chainSeq: head!.lastSeq + 1,
    // the database keeps microseconds, JavaScript milliseconds: stored exactly as hashed
    occurredAt,
    eventType: input.type,
    orgId: input.orgId,
    sessionId: input.sessionId,
    templateId: input.templateId ?? null,
    templateVersion: input.templateVersion ?? null,
    credentialType:
      input.credentialType && CREDENTIAL_TYPE.test(input.credentialType)
        ? input.credentialType
        : null,
    issuerOrgId: input.issuerOrgId ?? null,
    outcome: input.outcome ?? null,
    reasonCodes,
    statusResult: input.statusResult ?? null,
    statusAgeSeconds: input.statusResult ? (input.statusAgeSeconds ?? null) : null,
    fetchAfterCreateMs: wholeMs(input.fetchAfterCreateMs),
    responseAfterFetchMs: wholeMs(input.responseAfterFetchMs),
    verificationDurationMs: wholeMs(input.verificationDurationMs),
    handlingMs: wholeMs(input.handlingMs),
    requestObjectMs: wholeMs(input.requestObjectMs),
    requestFetchCount: input.requestFetchCount ?? null,
    devicePlatform: device?.platform ?? null,
    walletVersion: device && device.platform !== 'unknown' ? device.walletVersion : null,
    networkHint: input.networkHint ?? null,
    schemaVersion: EVENT_SCHEMA_VERSION,
    prevHash: head!.lastHash,
    credentialVerifications1h: counts ? counts.credentialVerifications1h : null,
    credentialDistinctVerifiers1h: counts ? counts.credentialDistinctVerifiers1h : null,
    deviceUnrecognised: device ? isDeviceUnrecognised(device) : null,
    orgDistinctCredentials1h: orgContext.orgDistinctCredentials1h,
    orgSecondsSinceLastSession: orgContext.orgSecondsSinceLastSession,
    scoredEventId: anomaly ? input.scoredEventId! : null,
    anomalyStatus: anomaly?.status ?? null,
    anomalyLabel: anomaly?.label ?? null,
    anomalyScore: anomaly?.score ?? null,
    anomalyThreshold: anomaly?.threshold ?? null,
    anomalyModelVersion: anomaly?.modelVersion ?? null,
    anomalyContractVersion: anomaly?.contractVersion ?? null,
    anomalyReasons: anomaly?.reasons ? [...anomaly.reasons] : null,
    anomalyNotScoredReason: anomaly?.notScoredReason ?? null,
    anomalyLatencyMs: anomaly ? wholeMs(anomaly.latencyMs) : null,
    // the database keeps microseconds: stored exactly as hashed
    anomalyScoredAt: anomaly ? new Date(anomaly.scoredAt.getTime()) : null,
  };
  const event: VerificationEvent = { ...row, eventHash: eventHashOf(row) };
  await tx.insert(verificationEvents).values(event);
  await tx
    .update(verificationEventChains)
    .set({ lastSeq: event.chainSeq, lastHash: event.eventHash })
    .where(eq(verificationEventChains.chainKey, chainKey));
  return event;
}

/** The outcome a terminal event stands for. */
export const OUTCOME_OF: Partial<Record<VerificationEventType, VerificationEventOutcome>> = {
  verified: 'accepted',
  rejected: 'rejected',
  declined: 'declined',
  expired: 'expired',
  cancelled: 'cancelled',
  submission_refused: 'refused',
};

/** What a session row contributes to every event about it: organisation, template, fetch count and timings. */
export function sessionFields(
  row: Pick<
    VerificationSession,
    | 'id'
    | 'organisationId'
    | 'templateId'
    | 'templateVersion'
    | 'fetches'
    | 'createdAt'
    | 'requestRetrievedAt'
    | 'responseReceivedAt'
  >,
): Pick<
  EventInput,
  | 'orgId'
  | 'sessionId'
  | 'templateId'
  | 'templateVersion'
  | 'requestFetchCount'
  | 'fetchAfterCreateMs'
  | 'responseAfterFetchMs'
> {
  return {
    orgId: row.organisationId,
    sessionId: row.id,
    templateId: row.templateId,
    templateVersion: row.templateVersion,
    requestFetchCount: row.fetches,
    fetchAfterCreateMs: row.requestRetrievedAt
      ? row.requestRetrievedAt.getTime() - row.createdAt.getTime()
      : null,
    responseAfterFetchMs:
      row.requestRetrievedAt && row.responseReceivedAt
        ? row.responseReceivedAt.getTime() - row.requestRetrievedAt.getTime()
        : null,
  };
}

/** The reason codes of EVERY failed check, in check order (not only the first failure). */
export const failedReasonCodes = (
  checks: readonly Pick<StoredCheck, 'status' | 'reasonCode'>[],
): string[] =>
  checks.flatMap((check) =>
    check.status === 'failed' && check.reasonCode ? [check.reasonCode] : [],
  );

/** A refusal's single reason code. */
export const refusalCodes = (reason: SubmissionRefusal): string[] => [reason];

/**
 * The wallet's header → platform and version (Decision 063). Missing, too long or anything but `android/x.y.z` or
 * `ios/x.y.z` → unknown. Never stored raw.
 */
export function parseDeviceHint(header: string | undefined): DeviceHint {
  if (!header || header.length > 32) return UNKNOWN_DEVICE;
  const match = /^(android|ios)\/(\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(header.trim());
  return match && VERSION.test(match[2]!)
    ? { platform: match[1] as 'android' | 'ios', walletVersion: match[2]! }
    : UNKNOWN_DEVICE;
}

/** The eight groups of an IPv6 address, each as four lower-case hex digits; null if it is not one. */
function ipv6Groups(address: string): string[] | null {
  if (!isIPv6(address)) return null;
  let text = address.toLowerCase().split('%')[0]!;
  // an embedded IPv4 tail (…:1.2.3.4) as two groups
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const [a, b, c, d] = tail[1]!.split('.').map(Number) as [number, number, number, number];
    text = `${text.slice(0, -tail[1]!.length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, rest] = text.split('::') as [string, string | undefined];
  const left = head ? head.split(':') : [];
  const right = rest === undefined ? [] : rest ? rest.split(':') : [];
  const missing = 8 - left.length - right.length;
  const groups =
    rest === undefined ? left : [...left, ...Array<string>(missing).fill('0'), ...right];
  return groups.map((group) => group.padStart(4, '0'));
}

/**
 * The prefix a network hint is made of: IPv4 /24 (`4:a.b.c`), IPv6 /48 (`6:xxxx:xxxx:xxxx`); an IPv4-mapped IPv6
 * address counts as IPv4. Null for anything that is not an address.
 */
export function networkPrefix(address: string | undefined): string | null {
  if (!address) return null;
  if (isIPv4(address)) return `4:${address.split('.').slice(0, 3).join('.')}`;
  const groups = ipv6Groups(address);
  if (!groups) return null;
  if (groups.slice(0, 5).every((g) => g === '0000') && groups[5] === 'ffff') {
    const [hi, lo] = [parseInt(groups[6]!, 16), parseInt(groups[7]!, 16)];
    return `4:${hi >> 8}.${hi & 255}.${lo >> 8}`;
  }
  return `6:${groups.slice(0, 3).join(':')}`;
}

/** The UTC day of an instant: the period of one network-hint key. */
const utcDay = (at: Date) => at.toISOString().slice(0, 10);

/**
 * Network hints (Decision 063): HMAC-SHA256 of the address prefix with the key of the UTC day, itself HMAC-SHA256 of
 * the key store's NETWORK_HINT_DATA_KEY over the date; 32 hex characters. The same network gives the same hint within
 * a day and an unrelated one the next day. Never throws: without a key, or for no address, the hint is null.
 */
export function createNetworkHinter(masterKey: () => Promise<{ key: KeyObject }>) {
  let cached: { day: string; key: Buffer } | null = null;
  return async (address: string | undefined, at: Date): Promise<string | null> => {
    const prefix = networkPrefix(address);
    if (!prefix) return null;
    const day = utcDay(at);
    try {
      if (cached?.day !== day) {
        const { key } = await masterKey();
        cached = {
          day,
          key: createHmac('sha256', key).update(`univault-network-hint|v1|${day}`).digest(),
        };
      }
      return createHmac('sha256', cached.key).update(prefix).digest('hex').slice(0, 32);
    } catch {
      return null;
    }
  };
}
export type NetworkHinter = ReturnType<typeof createNetworkHinter>;

/** Deletes the events before `cutoff` (each chain's oldest, as a prefix) and moves the checkpoints. Returns how many. */
export async function purgeVerificationEvents(db: Executor, cutoff: Date): Promise<number> {
  const result = (await db.execute(
    sql`SELECT purge_verification_events(${cutoff.toISOString()}::timestamptz) AS purged`,
  )) as unknown as { rows: { purged: number }[] };
  return Number(result.rows[0]?.purged ?? 0);
}

export interface ChainReport {
  chainKey: string;
  /** Events checked (after the checkpoint). */
  events: number;
  ok: boolean;
  /** The first event that does not fit, if any. */
  brokenEventId?: string;
  problem?: 'sequence' | 'prev_hash' | 'event_hash' | 'head';
}

/**
 * Recomputes every chain from its checkpoint: sequence numbers without a gap, each prev_hash = the previous event's
 * hash (the first one's = the checkpoint), each event_hash = the hash of its row, and the head = the last event.
 * Reads in pages; changes nothing.
 */
export async function verifyEventChains(db: Executor, pageSize = 1000): Promise<ChainReport[]> {
  const chains = await db
    .select()
    .from(verificationEventChains)
    .orderBy(asc(verificationEventChains.chainKey));
  const reports: ChainReport[] = [];
  for (const chain of chains) {
    let expectedSeq = chain.checkpointSeq + 1;
    let expectedPrev = chain.checkpointHash;
    let checked = 0;
    let broken: Pick<ChainReport, 'brokenEventId' | 'problem'> | null = null;
    let after = chain.checkpointSeq;
    for (;;) {
      const page = await db
        .select()
        .from(verificationEvents)
        .where(
          and(
            eq(verificationEvents.chainKey, chain.chainKey),
            gt(verificationEvents.chainSeq, after),
          ),
        )
        .orderBy(asc(verificationEvents.chainSeq))
        .limit(pageSize);
      for (const event of page) {
        const { eventHash, ...hashed } = event;
        if (event.chainSeq !== expectedSeq)
          broken = { brokenEventId: event.id, problem: 'sequence' };
        else if (event.prevHash !== expectedPrev)
          broken = { brokenEventId: event.id, problem: 'prev_hash' };
        else if (eventHashOf(hashed) !== eventHash)
          broken = { brokenEventId: event.id, problem: 'event_hash' };
        if (broken) break;
        checked += 1;
        expectedSeq += 1;
        expectedPrev = eventHash;
      }
      if (broken || page.length < pageSize) break;
      after = page.at(-1)!.chainSeq;
    }
    if (!broken && (expectedSeq - 1 !== chain.lastSeq || expectedPrev !== chain.lastHash))
      broken = { problem: 'head' };
    reports.push({ chainKey: chain.chainKey, events: checked, ok: !broken, ...(broken ?? {}) });
  }
  return reports;
}
