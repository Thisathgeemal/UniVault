/**
 * THE VERIFICATION HISTORY ENTRY, version 2 (Decision 090, docs/frontend/mobile-wallet.md §31.4). One entry per
 * verification request the holder acted on: shared, declined, or an attempt that was not sent. Kept in the vault's
 * encrypted index only (src/vault/vault.ts), on this phone only, never sent anywhere.
 *
 * WHAT IT HOLDS: a snapshot of the verifier as the platform vouched for it AT THAT TIME (a later change of its name or
 * verified status does not rewrite the past), the purpose's template id and version (the words are the wallet's own),
 * the credential type and issuer name, the NAMES of the claims shared and of the optional claims withheld, how it
 * ended, and when. NEVER a claim value, a presentation, a KB-JWT, a nonce, a state, a key or an address.
 *
 * TWO GUARDS, both enforced by the vault (recordActivity() throws TypeError, nothing is written):
 *   allow-list   exactly the members below, at every level: anything else is refused, never silently dropped
 *   deny-list    every free text is refused if it LOOKS like something that must never be kept: a JWT or other
 *                dotted token, a nonce / key-like run of letters AND digits (16+), a PEM or JWK key, an e-mail address,
 *                a Sri Lankan NIC number or a phone number (9+ digits). Claim names must be snake-case names.
 * Ids (32 hex), the vault id of the credential (32 hex), the session reference (8 hex) and the template id have exact
 * formats of their own.
 *
 * Pure: no I/O, no clock (callers pass `now`).
 */
import { CREDENTIAL_TYPES, type CredentialTypeKey } from '../credentials/types';

export const HISTORY_ENTRY_VERSION = 2;

/** recovery: credentials restored after a lost phone (Decision 091); `verifier` is then the issuer. */
export const ENTRY_KINDS = ['shared', 'declined', 'not_sent', 'recovery'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/**
 * For `shared` only. `null` on a shared entry = it was sent but no answer came: it may or may not have arrived.
 *   accepted            the verifier answered and said its check accepted it (Decision 049)
 *   not_accepted        the verifier answered and said its check did not accept it (never why)
 *   delivered_unknown   the verifier received it; the result was not reported
 */
export const ENTRY_OUTCOMES = ['accepted', 'not_accepted', 'delivered_unknown'] as const;
export type EntryOutcome = (typeof ENTRY_OUTCOMES)[number];

/** For `not_sent` only (`null` there = not recorded: an entry migrated from version 1). */
export const NOT_SENT_REASONS = [
  'auth_cancelled',
  'auth_failed',
  'network',
  'request_expired',
  'credential_invalid',
  'app_locked',
  'other',
] as const;
export type NotSentReason = (typeof NOT_SENT_REASONS)[number];

export const VERIFIED_STATUSES = ['verified', 'unverified', 'unknown'] as const;
export type VerifiedStatus = (typeof VERIFIED_STATUSES)[number];

/** The verifier as the platform vouched for it when this happened. */
export interface VerifierSnapshot {
  displayName: string;
  displayNameSi: string | null;
  legalName: string | null;
  /** Host of its website. */
  domain: string | null;
  verifiedStatus: VerifiedStatus;
}

/** A credential used (or asked for): its type and, when one was chosen, its issuer and vault id. */
export interface CredentialSnapshot {
  type: CredentialTypeKey;
  issuerName: string | null;
  /** The credential in the vault (it may have been removed since): for "View this credential". */
  vaultId: string | null;
}

/** The verification template the signed request named (`univault_purpose`, Decision 046): also the purpose. */
export interface TemplateRef {
  id: string;
  version: number;
}

export interface HistoryEntry {
  v: 2;
  /** 16 random bytes in hex. */
  id: string;
  /** ISO 8601, the phone's clock. */
  createdAt: string;
  kind: EntryKind;
  outcome: EntryOutcome | null;
  notSentReason: NotSentReason | null;
  verifier: VerifierSnapshot;
  /** null: the request named none (or the entry was migrated: see `migratedFrom`). */
  template: TemplateRef | null;
  /** At least one. */
  credentials: CredentialSnapshot[];
  sharedClaimNames: string[];
  withheldOptionalClaimNames: string[];
  /** The verifier portal's 8-character reference of the session, when the wallet knows it. */
  sessionReference: string | null;
  /** 1: converted from a version 1 entry; what version 1 did not record is shown as "Not recorded". */
  migratedFrom: 1 | null;
}

/** What a caller gives the vault: the vault adds `v`, `id` and (unless given) `createdAt`. */
export type NewHistoryEntry = Omit<HistoryEntry, 'v' | 'id' | 'createdAt' | 'migratedFrom'> & {
  createdAt?: string;
};

/** The oldest are dropped. */
export const MAX_ENTRIES = 500;
const MAX_CLAIMS = 50;
const MAX_CREDENTIALS = 10;
const MAX_TEXT = 200;

// ---------------------------------------------------------------------------------------------
// The deny-list

/** A run that could be a token, a nonce, a salt or key material: 16+ of these, with letters AND digits. */
const TOKEN_RUN = /[A-Za-z0-9_\-+/=]{16,}/g;
const JWT_LIKE = /eyJ[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]*\.?/;
const DOTTED_TOKEN = /[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
const KEY_LIKE = /-----BEGIN|PRIVATE KEY|"kty"\s*:|"d"\s*:\s*"/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
/** NIC: old (9 digits + V/X) or new (12 digits); after spaces, dashes and brackets are removed. */
const NIC = /\d{9}[VvXx]/;
/** A phone number or a NIC: 9 or more digits in a row (spaces, dashes, brackets and a leading + removed). */
const LONG_DIGITS = /\d{9,}/;

const looksLikeToken = (text: string): boolean =>
  (text.match(TOKEN_RUN) ?? []).some((run) => /\d/.test(run) && /[A-Za-z]/.test(run));

/**
 * Why a text must not be kept, or null when it may. `digits: false` for a website host (an IP address is many digits).
 * Exported for the tests and the builder (pending-request.ts), which drops an optional text that fails.
 */
export function deniedPattern(
  text: string,
  { digits = true }: { digits?: boolean } = {},
): 'jwt' | 'token' | 'key' | 'email' | 'nic' | 'phone' | null {
  if (JWT_LIKE.test(text) || DOTTED_TOKEN.test(text)) return 'jwt';
  if (KEY_LIKE.test(text)) return 'key';
  if (EMAIL.test(text)) return 'email';
  if (looksLikeToken(text)) return 'token';
  if (!digits) return null;
  const compact = text.replace(/[\s()+-]/g, '');
  if (NIC.test(compact)) return 'nic';
  if (LONG_DIGITS.test(compact)) return 'phone';
  return null;
}

/** A text that may be kept: a non-empty string, at most 200 characters, that matches nothing of the deny-list. */
export const isSafeText = (value: unknown, options?: { digits?: boolean }): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= MAX_TEXT &&
  deniedPattern(value, options) === null;

/** A claim's NAME: snake case of letters and digits, no part of it token-like. Never a value. */
const CLAIM_NAME = /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$/;
export const isClaimName = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= 64 &&
  CLAIM_NAME.test(value) &&
  value
    .split('_')
    .every((part) => !(part.length >= 16 && /\d/.test(part) && /[A-Za-z]/.test(part)));

const HEX_ID = /^[0-9a-f]{32}$/;
const SESSION_REFERENCE = /^[0-9a-f]{8}$/;
const TEMPLATE_ID = /^[a-z][a-z0-9-]{2,59}$/;
const HOST = /^[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/;

// ---------------------------------------------------------------------------------------------
// The allow-list and the checks

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Exactly these members (some may be optional), nothing else. */
const onlyKeys = (value: Record<string, unknown>, allowed: readonly string[]): boolean =>
  Object.keys(value).every((key) => allowed.includes(key));

const ENTRY_KEYS = [
  'v',
  'id',
  'createdAt',
  'kind',
  'outcome',
  'notSentReason',
  'verifier',
  'template',
  'credentials',
  'sharedClaimNames',
  'withheldOptionalClaimNames',
  'sessionReference',
  'migratedFrom',
] as const;
const NEW_ENTRY_KEYS: readonly string[] = ENTRY_KEYS.filter(
  (key) => key !== 'v' && key !== 'id' && key !== 'migratedFrom',
);
const VERIFIER_KEYS = ['displayName', 'displayNameSi', 'legalName', 'domain', 'verifiedStatus'];
const CREDENTIAL_KEYS = ['type', 'issuerName', 'vaultId'];
const TEMPLATE_KEYS = ['id', 'version'];

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value);
const isNullOr = <T>(value: unknown, check: (value: unknown) => value is T): boolean =>
  value === null || check(value);
const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
const isHost = (value: unknown): value is string =>
  typeof value === 'string' && HOST.test(value) && isSafeText(value, { digits: false });

const isVerifier = (value: unknown): value is VerifierSnapshot =>
  isObject(value) &&
  onlyKeys(value, VERIFIER_KEYS) &&
  isSafeText(value.displayName) &&
  isNullOr(value.displayNameSi, isSafeText) &&
  isNullOr(value.legalName, isSafeText) &&
  isNullOr(value.domain, isHost) &&
  isOneOf(VERIFIED_STATUSES, value.verifiedStatus);

const isCredential = (value: unknown): value is CredentialSnapshot =>
  isObject(value) &&
  onlyKeys(value, CREDENTIAL_KEYS) &&
  isOneOf(CREDENTIAL_TYPES, value.type) &&
  isNullOr(value.issuerName, isSafeText) &&
  isNullOr(value.vaultId, (id): id is string => typeof id === 'string' && HEX_ID.test(id));

const isTemplate = (value: unknown): value is TemplateRef =>
  isObject(value) &&
  onlyKeys(value, TEMPLATE_KEYS) &&
  typeof value.id === 'string' &&
  TEMPLATE_ID.test(value.id) &&
  isSafeText(value.id) &&
  Number.isSafeInteger(value.version) &&
  (value.version as number) >= 1 &&
  (value.version as number) <= 10_000;

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= MAX_CLAIMS &&
  value.every(isClaimName) &&
  new Set(value).size === value.length;

/** kind, outcome and reason fit together: an outcome only when shared, a reason only when not sent. */
function isConsistent(value: Record<string, unknown>): boolean {
  if (value.kind === 'shared') return value.notSentReason === null;
  if (value.kind === 'recovery') {
    // nothing was disclosed to anyone: no outcome, no reason, no claim names, no purpose
    return (
      value.outcome === null &&
      value.notSentReason === null &&
      value.template === null &&
      (value.sharedClaimNames as unknown[]).length === 0 &&
      (value.withheldOptionalClaimNames as unknown[]).length === 0
    );
  }
  if (value.kind === 'declined') {
    return (
      value.outcome === null &&
      value.notSentReason === null &&
      (value.sharedClaimNames as unknown[]).length === 0
    );
  }
  return value.outcome === null && (value.sharedClaimNames as unknown[]).length === 0;
}

/** The members every entry has, checked (allow-list, deny-list, formats, consistency). */
function hasValidBody(value: Record<string, unknown>): boolean {
  return (
    isInstant(value.createdAt) &&
    isOneOf(ENTRY_KINDS, value.kind) &&
    isNullOr(value.outcome, (o): o is EntryOutcome => isOneOf(ENTRY_OUTCOMES, o)) &&
    isNullOr(value.notSentReason, (r): r is NotSentReason => isOneOf(NOT_SENT_REASONS, r)) &&
    isVerifier(value.verifier) &&
    isNullOr(value.template, isTemplate) &&
    Array.isArray(value.credentials) &&
    value.credentials.length >= 1 &&
    value.credentials.length <= MAX_CREDENTIALS &&
    value.credentials.every(isCredential) &&
    isNames(value.sharedClaimNames) &&
    isNames(value.withheldOptionalClaimNames) &&
    isNullOr(
      value.sessionReference,
      (r): r is string => typeof r === 'string' && SESSION_REFERENCE.test(r),
    ) &&
    isConsistent(value)
  );
}

/** A stored entry (strict: an entry with an unknown member is damage, never half understood). */
export const isHistoryEntry = (value: unknown): value is HistoryEntry =>
  isObject(value) &&
  onlyKeys(value, ENTRY_KEYS) &&
  value.v === HISTORY_ENTRY_VERSION &&
  typeof value.id === 'string' &&
  HEX_ID.test(value.id) &&
  (value.migratedFrom === null || value.migratedFrom === 1) &&
  hasValidBody(value);

/**
 * What the vault will accept from a caller, or the first problem as a fixed word (never quoting the value):
 * `field` = a member that is not on the allow-list, `value` = a member that is malformed or on the deny-list.
 */
export function checkNewEntry(value: unknown): 'field' | 'value' | null {
  if (!isObject(value)) return 'value';
  const nested = [
    [value, NEW_ENTRY_KEYS],
    [value.verifier, VERIFIER_KEYS],
    [value.template, TEMPLATE_KEYS],
    ...(Array.isArray(value.credentials)
      ? value.credentials.map((credential) => [credential, CREDENTIAL_KEYS] as const)
      : []),
  ] as const;
  for (const [part, keys] of nested) {
    if (isObject(part) && !onlyKeys(part, keys)) return 'field';
  }
  const withTime = { ...value, createdAt: value.createdAt ?? new Date(0).toISOString() };
  // a new attempt that was not sent always says why (only a migrated one may not)
  if (value.kind === 'not_sent' && value.notSentReason === null) return 'value';
  return hasValidBody(withTime) ? null : 'value';
}

/** A copy with exactly the known members (what is stored and what is returned). */
export const entryOf = (value: HistoryEntry): HistoryEntry => ({
  v: 2,
  id: value.id,
  createdAt: value.createdAt,
  kind: value.kind,
  outcome: value.outcome,
  notSentReason: value.notSentReason,
  verifier: {
    displayName: value.verifier.displayName,
    displayNameSi: value.verifier.displayNameSi,
    legalName: value.verifier.legalName,
    domain: value.verifier.domain,
    verifiedStatus: value.verifier.verifiedStatus,
  },
  template: value.template ? { id: value.template.id, version: value.template.version } : null,
  credentials: value.credentials.map(({ type, issuerName, vaultId }) => ({
    type,
    issuerName,
    vaultId,
  })),
  sharedClaimNames: [...value.sharedClaimNames],
  withheldOptionalClaimNames: [...value.withheldOptionalClaimNames],
  sessionReference: value.sessionReference,
  migratedFrom: value.migratedFrom,
});

// ---------------------------------------------------------------------------------------------
// Version 1 (the `shares` of the index, 2 Dec – 14 Dec 2026)

/** How a version 1 entry ended. */
export const V1_RESULTS = ['accepted', 'rejected', 'shared', 'failed', 'unknown'] as const;
export type V1Result = (typeof V1_RESULTS)[number];

export interface V1Entry {
  id: string;
  verifierName: string;
  verifierNameSi: string | null;
  at: string;
  credentialTypes: CredentialTypeKey[];
  claimNames: string[];
  result: V1Result;
}

const V1_CLAIM_NAME = /^[A-Za-z0-9_]{1,100}$/;

export const isV1Entry = (value: unknown): value is V1Entry =>
  isObject(value) &&
  typeof value.id === 'string' &&
  value.id.length > 0 &&
  typeof value.verifierName === 'string' &&
  value.verifierName.length > 0 &&
  (value.verifierNameSi === null ||
    (typeof value.verifierNameSi === 'string' && value.verifierNameSi.length > 0)) &&
  isInstant(value.at) &&
  Array.isArray(value.credentialTypes) &&
  value.credentialTypes.length > 0 &&
  value.credentialTypes.every((type) => isOneOf(CREDENTIAL_TYPES, type)) &&
  Array.isArray(value.claimNames) &&
  value.claimNames.length <= MAX_CLAIMS &&
  value.claimNames.every((name) => typeof name === 'string' && V1_CLAIM_NAME.test(name)) &&
  isOneOf(V1_RESULTS, value.result);

const V1_MAPPING: Record<V1Result, Pick<HistoryEntry, 'kind' | 'outcome' | 'notSentReason'>> = {
  accepted: { kind: 'shared', outcome: 'accepted', notSentReason: null },
  rejected: { kind: 'shared', outcome: 'not_accepted', notSentReason: null },
  shared: { kind: 'shared', outcome: 'delivered_unknown', notSentReason: null },
  unknown: { kind: 'shared', outcome: null, notSentReason: null },
  failed: { kind: 'not_sent', outcome: null, notSentReason: null },
};

/**
 * A version 1 entry as version 2: what it had is kept (names, time, types, claim names, result); what it never recorded
 * (legal name, website, verified status, purpose, issuer, withheld claims, reason) is null / "unknown" and the screen
 * says "Not recorded". The id stays (a link to it keeps working). A v1 id that is not 32 hex gets a stable one derived
 * from nothing secret: its own text, hex-encoded and cut (v1 always wrote 32 hex).
 */
export function migrateV1(entry: V1Entry): HistoryEntry {
  const { kind, outcome, notSentReason } = V1_MAPPING[entry.result];
  const id = HEX_ID.test(entry.id)
    ? entry.id
    : Array.from(entry.id, (c) => c.charCodeAt(0).toString(16).padStart(2, '0'))
        .join('')
        .padEnd(32, '0')
        .slice(0, 32);
  const safe = (text: string | null) => (text !== null && isSafeText(text) ? text : null);
  return {
    v: 2,
    id,
    createdAt: entry.at,
    kind,
    outcome,
    notSentReason,
    verifier: {
      // version 1 kept the platform's name; one the deny-list would refuse now is not shown as-is
      displayName: safe(entry.verifierName) ?? '—',
      displayNameSi: safe(entry.verifierNameSi),
      legalName: null,
      domain: null,
      verifiedStatus: 'unknown',
    },
    template: null,
    credentials: entry.credentialTypes.map((type) => ({ type, issuerName: null, vaultId: null })),
    sharedClaimNames: kind === 'shared' ? [...new Set(entry.claimNames.filter(isClaimName))] : [],
    withheldOptionalClaimNames: [],
    sessionReference: null,
    migratedFrom: 1,
  };
}

// ---------------------------------------------------------------------------------------------
// Retention

export const RETENTIONS = ['3m', '6m', '12m', 'forever'] as const;
export type HistoryRetention = (typeof RETENTIONS)[number];
export const DEFAULT_RETENTION: HistoryRetention = '12m';
const RETENTION_MONTHS: Record<Exclude<HistoryRetention, 'forever'>, number> = {
  '3m': 3,
  '6m': 6,
  '12m': 12,
};

export const isRetention = (value: unknown): value is HistoryRetention =>
  isOneOf(RETENTIONS, value);

/** The oldest instant still kept (ms), or null to keep everything. Calendar months, UTC. */
export function retentionCutoff(retention: HistoryRetention, now: number): number | null {
  if (retention === 'forever') return null;
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS[retention]);
  return cutoff.getTime();
}

/** Whether an entry made at `iso` is kept under the cutoff. */
export const isKept = (iso: string, cutoff: number | null): boolean =>
  cutoff === null || Date.parse(iso) >= cutoff;
