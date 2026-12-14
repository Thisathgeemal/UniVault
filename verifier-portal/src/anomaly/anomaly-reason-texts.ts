/**
 * THE words for the reasons of an activity check (Decision 088, docs/ai/integration.md §10): the AI service names the
 * request FIELDS that were most unusual (docs/api/ai-service/README.md §3.2, model-iforest-v1.md §2.8), never their values.
 * Each has plain words in English and Sinhala (`activity.reasons.*` in the locales).
 *
 * - The verification and the verifier's own organisation (org_*, time, template, timings): specific words, still without a
 *   number ("Your organisation started unusually many verifications in the last hour").
 * - The HOLDER and their credential (how often the same credential was shown, to how many verifiers, the holder's network
 *   or wallet app): ONE generic sentence, "Unusual usage pattern for this credential". A verifier never learns what the
 *   holder did elsewhere, not even as a hint, and never a count or a value.
 * - A feature name of feature set v1 (docs/ai/features-v1.md) is read as its source field (the registry's sources[0]).
 * - Anything else (a new field, a typo): the generic words.
 *
 * test/anomaly-reason-texts.test.ts fails when a field of the score request or a feature of feature set v1 has no words.
 */
import type { TFunction } from 'i18next';

/** The fields of the verification and of the verifier's own organisation: each has its own words. */
export const VERIFIER_REASON_FIELDS = [
  'event_type',
  'template_id',
  'template_version',
  'credential_type',
  'hour_of_day',
  'day_of_week',
  'outcome',
  'reason_codes',
  'status_result',
  'status_age_seconds',
  'request_fetch_count',
  'fetch_after_create_ms',
  'response_after_fetch_ms',
  'verification_duration_ms',
  'org_sessions_1h',
  'org_failures_1h',
  'org_refusals_1h',
  'org_failure_rate_24h',
  'org_wrong_nonce_1h',
  'org_status_stale_1h',
  'org_fetch_limit_exceeded_1h',
  'org_distinct_network_hints_1h',
  'org_unrecognised_device_1h',
  'org_distinct_credentials_1h',
  'org_seconds_since_last_session',
] as const;
export type VerifierReasonField = (typeof VERIFIER_REASON_FIELDS)[number];

/**
 * The fields about the holder, their credential or their phone: the generic holder words only (Decision 088). A new
 * credential-level field (credential_*) is treated as one of these even before it is listed.
 */
export const HOLDER_REASON_FIELDS = [
  'credential_verifications_1h',
  'credential_distinct_verifiers_1h',
  'network_hint_sessions_1h',
  'device_unrecognised',
  'device_platform',
] as const;

/** Feature set v1 (ai-service/features/registry.py): each feature's source field, as the service reports it. */
export const FEATURE_SOURCES: Readonly<Record<string, string>> = {
  log_org_sessions_1h: 'org_sessions_1h',
  hour_sin: 'hour_of_day',
  hour_cos: 'hour_of_day',
  is_working_hours: 'hour_of_day',
  log_org_distinct_credentials_1h: 'org_distinct_credentials_1h',
  failure_ratio_1h: 'org_failures_1h',
  failure_ratio_24h: 'org_failure_rate_24h',
  log_seconds_since_last: 'org_seconds_since_last_session',
  is_first_session: 'org_seconds_since_last_session',
  device_unrecognised: 'device_unrecognised',
  cred_employment: 'credential_type',
  cred_kyc: 'credential_type',
  cred_other: 'credential_type',
  log_credential_distinct_verifiers_1h: 'credential_distinct_verifiers_1h',
  log_org_wrong_nonce_1h: 'org_wrong_nonce_1h',
  log_org_status_stale_1h: 'org_status_stale_1h',
  log_org_unrecognised_device_1h: 'org_unrecognised_device_1h',
  log_request_fetch_count: 'request_fetch_count',
  log_org_distinct_credentials_1h_missing: 'org_distinct_credentials_1h',
  log_seconds_since_last_missing: 'org_seconds_since_last_session',
  device_unrecognised_missing: 'device_unrecognised',
  log_credential_distinct_verifiers_1h_missing: 'credential_distinct_verifiers_1h',
  log_org_unrecognised_device_1h_missing: 'org_unrecognised_device_1h',
  log_request_fetch_count_missing: 'request_fetch_count',
};

const VERIFIER = new Set<string>(VERIFIER_REASON_FIELDS);
const HOLDER = new Set<string>(HOLDER_REASON_FIELDS);

/** Is this field (or feature) about the holder? Then only the generic holder words are shown. */
export function isHolderReason(name: string): boolean {
  const field = Object.hasOwn(FEATURE_SOURCES, name) ? FEATURE_SOURCES[name]! : name;
  return HOLDER.has(field) || (field.startsWith('credential_') && field !== 'credential_type');
}

/** The translation key of a reason: its own words, the holder's generic words, or the generic words. */
export function anomalyReasonKey(name: string): string {
  const field = Object.hasOwn(FEATURE_SOURCES, name) ? FEATURE_SOURCES[name]! : name;
  if (isHolderReason(field)) return 'activity.reasons.holder';
  if (VERIFIER.has(field)) return `activity.reasons.${field}`;
  return 'activity.reasons.generic';
}

/** The reasons in words (the current language), in the service's order, each sentence once. */
export function anomalyReasonTexts(t: TFunction, names: readonly string[]): string[] {
  return [...new Set(names.map((name) => anomalyReasonKey(name)))].map((key) => t(key as never));
}
