/**
 * The analytics dataset of verification events (Decision 062, docs/analytics/verification-events.md): the columns of
 * `npm run analytics:export` and of the synthetic dataset (`npm run analytics:generate-synthetic`, which adds three
 * label columns), their data dictionary, and the CSV / JSON Lines writers.
 *
 * Pseudonymised by default: organisation and session ids are replaced by stable PER-EXPORT pseudonyms (HMAC-SHA256
 * with a random key that exists only while the export runs), so one export can be analysed (the same verifier, the
 * same session) but two exports cannot be joined and the pseudonyms cannot be turned back. Never a column that the
 * events table does not hold either: no claims, tokens, nonces, handles, credential ids, addresses or User-Agents.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { EVENT_SCHEMA_VERSION } from '../services/verification-events.js';
import type { VerificationEvent } from '../db/schema.js';

/** One dataset row. Arrays only in reason_codes. */
export interface DatasetRow {
  occurred_at: string;
  event_type: string;
  org: string | null;
  session: string | null;
  template_id: string | null;
  template_version: number | null;
  credential_type: string | null;
  issuer_org: string | null;
  outcome: string | null;
  reason_codes: string[];
  status_result: string | null;
  status_age_seconds: number | null;
  fetch_after_create_ms: number | null;
  response_after_fetch_ms: number | null;
  verification_duration_ms: number | null;
  handling_ms: number | null;
  request_object_ms: number | null;
  request_fetch_count: number | null;
  device_platform: string | null;
  wallet_version: string | null;
  network_hint: string | null;
  credential_verifications_1h: number | null;
  credential_distinct_verifiers_1h: number | null;
  device_unrecognised: boolean | null;
  org_distinct_credentials_1h: number | null;
  org_seconds_since_last_session: number | null;
  /** Schema version 5 (migration 0028, Decision 083): this event and, for anomaly_scored, the event it scores. */
  event: string | null;
  scored_event: string | null;
  anomaly_status: string | null;
  anomaly_label: string | null;
  anomaly_score: number | null;
  anomaly_threshold: number | null;
  anomaly_model_version: string | null;
  anomaly_contract_version: string | null;
  anomaly_reasons: string[] | null;
  anomaly_not_scored_reason: string | null;
  anomaly_latency_ms: number | null;
  anomaly_scored_at: string | null;
  schema_version: number;
  /** Decision 089 (migration 0030): the latest human review of a flagged event, labels only; null without one. */
  review_decision: string | null;
  review_category: string | null;
}
export interface SyntheticRow extends DatasetRow {
  is_anomaly: boolean;
  anomaly_type: string | null;
  is_synthetic: true;
}

/** THE data dictionary: every column, its type and meaning (the export's sidecar and the doc). */
export const DATASET_COLUMNS: readonly {
  name: keyof SyntheticRow;
  type: string;
  description: string;
}[] = [
  {
    name: 'occurred_at',
    type: 'string (ISO 8601, UTC)',
    description: 'When it happened (the backend clock).',
  },
  {
    name: 'event_type',
    type: 'string (code)',
    description:
      'session_created, request_retrieved, request_fetch_limit_exceeded, response_received, verified, rejected, declined, expired, cancelled, submission_refused, result_viewed; anomaly_scored (schema version 5, Decision 083) = the advisory anomaly score of another event (scored_event), not a verification event.',
  },
  {
    name: 'org',
    type: 'string | null',
    description:
      'The verifier organisation: a per-export pseudonym (org-…) unless --keep-org-ids; null for a refusal that names no session.',
  },
  {
    name: 'session',
    type: 'string | null',
    description: 'The verification session: a per-export pseudonym (ses-…) unless --keep-org-ids.',
  },
  {
    name: 'template_id',
    type: 'string | null',
    description: 'The verification template (Decision 040).',
  },
  { name: 'template_version', type: 'integer | null', description: 'Its version.' },
  {
    name: 'credential_type',
    type: 'string | null',
    description: 'The vct of a presented credential whose signature was checked; null otherwise.',
  },
  {
    name: 'issuer_org',
    type: 'string | null',
    description: 'The issuer of a presented credential (pseudonymised like org).',
  },
  {
    name: 'outcome',
    type: 'string | null',
    description:
      'accepted, rejected, declined, expired, cancelled, refused; null for non-final events.',
  },
  {
    name: 'reason_codes',
    type: 'string[] (CSV: joined with |)',
    description:
      'Fixed codes: EVERY failed check of a rejected presentation, a wallet error code, or the refusal reason.',
  },
  {
    name: 'status_result',
    type: 'string | null',
    description:
      'active, revoked, superseded, expired, unknown, unavailable, stale (Decision 061).',
  },
  {
    name: 'status_age_seconds',
    type: 'integer | null',
    description: 'Age of the status data used.',
  },
  {
    name: 'fetch_after_create_ms',
    type: 'integer | null',
    description: 'Milliseconds from session creation to the first request fetch.',
  },
  {
    name: 'response_after_fetch_ms',
    type: 'integer | null',
    description: 'Milliseconds from the first fetch to the answer.',
  },
  {
    name: 'verification_duration_ms',
    type: 'integer | null',
    description: 'Milliseconds the presentation check took.',
  },
  {
    name: 'handling_ms',
    type: 'integer | null',
    description:
      "Milliseconds of the response endpoint's own work, from reading the answer to the final state (schema version 2; NFR-07).",
  },
  {
    name: 'request_object_ms',
    type: 'integer | null',
    description:
      "Milliseconds of the request_uri's own work: lookup, nonce, signature, fetch transaction (schema version 2; NFR-07).",
  },
  {
    name: 'request_fetch_count',
    type: 'integer | null',
    description: 'How often the request had been handed out (at most 3).',
  },
  {
    name: 'device_platform',
    type: 'string | null',
    description: "android, ios or unknown, from the wallet's own header (never a User-Agent).",
  },
  { name: 'wallet_version', type: 'string | null', description: 'The wallet app version (x.y.z).' },
  {
    name: 'network_hint',
    type: 'string | null',
    description:
      'HMAC-SHA256 of the client address /24 (IPv4) or /48 (IPv6) with a key of the UTC day (32 hex): equal within a day for one network, unrelated across days. Never an address.',
  },
  {
    name: 'credential_verifications_1h',
    type: 'integer | null',
    description:
      'verified / rejected with an identified credential (signature and integrity passed): presentations of the same credential in the hour up to and including this one, any verifier (schema version 3; Decision 071). Counts only: the keyed credential hash is never exported.',
  },
  {
    name: 'credential_distinct_verifiers_1h',
    type: 'integer | null',
    description:
      'The same window: distinct verifier organisations among those presentations, this one included (schema version 3).',
  },
  {
    name: 'device_unrecognised',
    type: 'boolean | null',
    description:
      'The wallet header was missing, its platform unknown or its version not in backend/config/wallet-releases.json (schema version 3; Decision 072); null = no wallet contact in this event.',
  },
  {
    name: 'org_distinct_credentials_1h',
    type: 'integer | null',
    description:
      'Distinct credential activity hashes of the organisation in the hour up to and including this event: an approximation of distinct holders (schema version 4; Decision 075). A count only: the keyed hashes are never exported. 0 without an organisation; null before schema version 4.',
  },
  {
    name: 'org_seconds_since_last_session',
    type: 'integer | null',
    description:
      "Whole seconds since the organisation's previous session_created event (a session_created never counts itself), at most 315360000 (schema version 4; Decision 075); null for its first session, without an organisation, or before schema version 4.",
  },
  {
    name: 'event',
    type: 'string',
    description:
      'This event: a per-export pseudonym (evt-…) unless --keep-org-ids (then the event id). Joins an anomaly_scored row to its scored_event within one export.',
  },
  {
    name: 'scored_event',
    type: 'string | null',
    description:
      'anomaly_scored only (schema version 5, Decision 083): the event this score is of (same pseudonym as its event column); null on every other event.',
  },
  {
    name: 'anomaly_status',
    type: 'string | null',
    description:
      'anomaly_scored only: scored | not_scored (Decision 082). The score is advisory: it never changed an outcome.',
  },
  {
    name: 'anomaly_label',
    type: 'string | null',
    description:
      'anomaly_scored only: normal | suspicious (score >= threshold); null when not scored.',
  },
  {
    name: 'anomaly_score',
    type: 'number | null',
    description:
      'anomaly_scored only: the AI service score, 0 (normal) to 1 (anomalous), 4 decimals.',
  },
  {
    name: 'anomaly_threshold',
    type: 'number | null',
    description: "anomaly_scored only: the service's decision threshold (iforest-v1: 0.6421).",
  },
  {
    name: 'anomaly_model_version',
    type: 'string | null',
    description: 'anomaly_scored only: the model that scored, e.g. iforest-v1.',
  },
  {
    name: 'anomaly_contract_version',
    type: 'string | null',
    description: 'anomaly_scored only: the AI contract version of the request (1.2).',
  },
  {
    name: 'anomaly_reasons',
    type: 'string[] | null (CSV: joined with |)',
    description:
      'anomaly_scored only: the top contributing request field names (at most 5, approximate), never values.',
  },
  {
    name: 'anomaly_not_scored_reason',
    type: 'string | null',
    description:
      'anomaly_scored only: timeout, unavailable, unauthorized, invalid_request, invalid_response, server_error, circuit_open, disabled, queue_full or error; null when scored.',
  },
  {
    name: 'anomaly_latency_ms',
    type: 'integer | null',
    description:
      "anomaly_scored only: the backend's wall time of the scoring attempt (0 for circuit_open; null when nothing was attempted).",
  },
  {
    name: 'anomaly_scored_at',
    type: 'string | null (ISO 8601, UTC)',
    description: 'anomaly_scored only: when the scoring attempt ended.',
  },
  {
    name: 'schema_version',
    type: 'integer',
    description:
      'The event schema version (1; 2 from migration 0025; 3 from migration 0026; 4 from migration 0027; 5 from migration 0028).',
  },
  {
    name: 'review_decision',
    type: 'string | null',
    description:
      'Decision 089: on a flagged (suspicious) event, the decision of its LATEST staff review: legitimate | concern; null without a review (and on anomaly_scored rows). A label for real-world false positive estimation and retraining; never who reviewed, never free text. Not part of the event hash chain (reviews are a separate append-only table).',
  },
  {
    name: 'review_category',
    type: 'string | null',
    description:
      'Decision 089: the category of that review: known_busy_period, staff_testing, system_issue or other (legitimate); suspected_misuse, system_issue or other (concern); null without a review.',
  },
  {
    name: 'is_anomaly',
    type: 'boolean',
    description: 'Synthetic dataset only: the row belongs to an injected anomaly.',
  },
  {
    name: 'anomaly_type',
    type: 'string | null',
    description:
      'Synthetic only: burst_sessions, high_failure_rate, odd_hour_activity, replay_attempts, fetch_limit_abuse, stale_status_spike.',
  },
  { name: 'is_synthetic', type: 'boolean', description: 'Synthetic only: always true.' },
];

export const EXPORT_COLUMN_NAMES = DATASET_COLUMNS.slice(
  0,
  DATASET_COLUMNS.findIndex((c) => c.name === 'is_anomaly'),
).map((c) => c.name);
export const SYNTHETIC_COLUMN_NAMES = DATASET_COLUMNS.map((c) => c.name);

/** Stable pseudonyms within one export, unrelated across exports (the key is random and never kept). */
export function createPseudonymiser(key: Buffer = randomBytes(32)) {
  return (kind: 'org' | 'ses' | 'evt', id: string | null): string | null =>
    id === null
      ? null
      : `${kind}-${createHmac('sha256', key)
          .update(`${kind}|${id}`)
          .digest('hex')
          .slice(0, kind === 'org' ? 10 : kind === 'ses' ? 12 : 16)}`;
}

/** An event as a dataset row: pseudonymised unless keepIds. Nothing but the listed columns. */
export function datasetRow(
  event: VerificationEvent,
  pseudonym: ReturnType<typeof createPseudonymiser> | null,
  review: { decision: string; category: string } | null = null,
): DatasetRow {
  return {
    occurred_at: event.occurredAt.toISOString(),
    event_type: event.eventType,
    org: pseudonym ? pseudonym('org', event.orgId) : event.orgId,
    session: pseudonym ? pseudonym('ses', event.sessionId) : event.sessionId,
    template_id: event.templateId,
    template_version: event.templateVersion,
    credential_type: event.credentialType,
    issuer_org: pseudonym ? pseudonym('org', event.issuerOrgId) : event.issuerOrgId,
    outcome: event.outcome,
    reason_codes: event.reasonCodes,
    status_result: event.statusResult,
    status_age_seconds: event.statusAgeSeconds,
    fetch_after_create_ms: event.fetchAfterCreateMs,
    response_after_fetch_ms: event.responseAfterFetchMs,
    verification_duration_ms: event.verificationDurationMs,
    handling_ms: event.handlingMs,
    request_object_ms: event.requestObjectMs,
    request_fetch_count: event.requestFetchCount,
    device_platform: event.devicePlatform,
    wallet_version: event.walletVersion,
    network_hint: event.networkHint,
    credential_verifications_1h: event.credentialVerifications1h,
    credential_distinct_verifiers_1h: event.credentialDistinctVerifiers1h,
    device_unrecognised: event.deviceUnrecognised,
    org_distinct_credentials_1h: event.orgDistinctCredentials1h,
    org_seconds_since_last_session: event.orgSecondsSinceLastSession,
    event: pseudonym ? pseudonym('evt', event.id) : event.id,
    scored_event: pseudonym ? pseudonym('evt', event.scoredEventId) : event.scoredEventId,
    anomaly_status: event.anomalyStatus,
    anomaly_label: event.anomalyLabel,
    anomaly_score: event.anomalyScore,
    anomaly_threshold: event.anomalyThreshold,
    anomaly_model_version: event.anomalyModelVersion,
    anomaly_contract_version: event.anomalyContractVersion,
    anomaly_reasons: event.anomalyReasons,
    anomaly_not_scored_reason: event.anomalyNotScoredReason,
    anomaly_latency_ms: event.anomalyLatencyMs,
    anomaly_scored_at: event.anomalyScoredAt ? event.anomalyScoredAt.toISOString() : null,
    schema_version: event.schemaVersion,
    review_decision: review?.decision ?? null,
    review_category: review?.category ?? null,
  };
}

const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const text = Array.isArray(value) ? value.join('|') : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** CSV (header row first, RFC 4180 quoting, LF) or JSON Lines, of the given columns only. */
export function formatRows(
  rows: readonly object[],
  columns: readonly string[],
  format: 'csv' | 'jsonl',
): string {
  if (format === 'jsonl')
    return rows
      .map(
        (row) =>
          `${JSON.stringify(Object.fromEntries(columns.map((c) => [c, (row as Record<string, unknown>)[c] ?? null])))}\n`,
      )
      .join('');
  const lines = [columns.join(',')];
  for (const row of rows)
    lines.push(columns.map((c) => csvCell((row as Record<string, unknown>)[c])).join(','));
  return `${lines.join('\n')}\n`;
}

/** The sidecar data dictionary of a file (<out>.dictionary.json). */
export function dataDictionary(options: {
  columns: readonly string[];
  kind: 'export' | 'synthetic';
  pseudonymised: boolean;
  rows: number;
  generatedAt: Date;
  extra?: Record<string, unknown>;
}) {
  return {
    dataset:
      options.kind === 'export'
        ? 'univault-verification-events'
        : 'univault-verification-events-synthetic',
    schema_version: EVENT_SCHEMA_VERSION,
    generated_at: options.generatedAt.toISOString(),
    rows: options.rows,
    pseudonymised: options.pseudonymised,
    documentation: 'docs/analytics/verification-events.md',
    columns: DATASET_COLUMNS.filter((c) => options.columns.includes(c.name)),
    ...options.extra,
  };
}
