/**
 * What the vault stores (plaintext payloads, only ever inside the ciphertext) and their strict
 * parsers: anything unexpected makes the record unreadable instead of half-understood.
 */
import { isRecoveryRecord, recordOf, type RecoveryRecord } from '../recovery/record';
import { MAX_STORED_LABELS, type StoredClaimLabel } from '../credentials/claim-labels';
import { BACKEND_STATUSES, type BackendStatus } from '../credentials/status';
import { CREDENTIAL_TYPES, type CredentialTypeKey } from '../credentials/types';
import {
  DEFAULT_RETENTION,
  entryOf,
  isHistoryEntry,
  isRetention,
  isV1Entry,
  migrateV1,
  type HistoryEntry,
  type HistoryRetention,
} from '../history/entry';
import { VaultRecordUnreadable } from './errors';

/**
 * The last known status (GET /status/:credentialId). It lives in the index summary, which can be
 * replaced, never in the immutable credential file.
 */
export interface StatusCache {
  value: BackendStatus;
  /** ISO 8601 instant. */
  checkedAt: string;
  /**
   * Why it was revoked, when the issuer told THIS wallet (Decision 087): only `device_lost`, learnt from the live
   * channel's `deactivated` list (a recovery case deactivated the credential's holder key). Public status answers
   * never carry a reason. Absent in indexes written before 13 Dec 2026.
   */
  reason?: 'device_lost';
  /** A revoked credential's key was asked about once on the live channel (no need to subscribe it again). */
  keyChecked?: true;
}

export const STATUS_REASONS = ['device_lost'] as const;

/**
 * One credential. The disclosures are part of `sdJwt` (compact form, after each "~") and are not
 * stored a second time: decodeDisclosures() in crypto-core reads them.
 */
export interface VaultRecord {
  v: 1;
  sdJwt: string;
  /** The holder key the credential is bound to (src/security/keys.ts). */
  holderKid: string;
  /** The credential's id at the issuer (jti), for the status check. */
  credentialId: string;
  credentialType: CredentialTypeKey;
  issuer: { id: string; name: string };
  holderDisplayName: string;
  issuedAt: string;
  expiresAt: string;
  receivedAt: string;
  /** The issuer's names for the claims (not in credentials received before 30 Nov 2026). */
  claimLabels?: readonly StoredClaimLabel[];
}

export type NewVaultRecord = Omit<VaultRecord, 'v'>;

/** A stored credential with its last known status (null = never checked). */
export type VaultCredential = VaultRecord & { status: StatusCache | null };

/** What the list screen needs, kept in the encrypted index (so listing decrypts no credential). */
export interface VaultSummary {
  credentialType: CredentialTypeKey;
  /** The issuer identifier: credentials are grouped by it, not by the name. */
  issuerId: string;
  /** The credential's id at the issuer, for the status requests. */
  credentialId: string;
  issuerName: string;
  holderDisplayName: string;
  expiresAt: string;
  receivedAt: string;
  /** null = never checked. */
  status: StatusCache | null;
}

/**
 * A summary as stored by an older version of the app: without the credentialId, or (the first one)
 * without issuerId and receivedAt too.
 */
export type StoredSummary = Omit<VaultSummary, 'issuerId' | 'receivedAt' | 'credentialId'> &
  (
    | Pick<VaultSummary, 'issuerId' | 'receivedAt' | 'credentialId'>
    | (Pick<VaultSummary, 'issuerId' | 'receivedAt'> & { credentialId?: never })
    | { issuerId?: never; receivedAt?: never; credentialId?: never }
  );

/** False: list() reads the credential file once and completes the entry (its status stays). */
export const isComplete = (summary: StoredSummary): summary is VaultSummary =>
  summary.credentialId !== undefined;

export interface IndexEntry {
  id: string;
  /** SHA-256 of the credential file's content: a changed file is noticed without decrypting it. */
  sha256: string;
  holderKid: string;
  /** 'deleting' = the holder removed it; an interrupted deletion is finished by list(). */
  state: 'active' | 'deleting';
  summary: StoredSummary;
}

/**
 * A status change the wallet learned from the issuer: an entry of the History tab. Kept in the encrypted
 * index and written together with the status, so that neither exists without the other.
 */
export interface StatusChange {
  /** 16 random bytes in hex. */
  id: string;
  /** The credential in the vault (it may have been removed since). */
  credential: string;
  credentialType: CredentialTypeKey;
  issuerName: string;
  status: BackendStatus;
  /** When the issuer gave the answer, by its clock. ISO 8601. */
  at: string;
  /** The holder was told: the toast was shown, or the banner dismissed or followed. */
  seen: boolean;
}

/** The oldest are dropped. */
export const MAX_HISTORY = 200;

export interface VaultIndex {
  /** Grows by one with every save; compared with the counter in the secure store. */
  indexVersion: number;
  entries: IndexEntry[];
  /** Oldest first. */
  history: StatusChange[];
  /** The verification history (Decision 090, src/history/entry.ts), oldest first. */
  activity: HistoryEntry[];
  /** How long the History keeps entries (absent in the index = the default, 12 months). */
  retention: HistoryRetention;
  /** The recovery request of this phone (Decision 091, src/recovery/record.ts); null if none. Never an offer. */
  recovery: RecoveryRecord | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isInstant = (value: unknown): value is string =>
  isText(value) && !Number.isNaN(Date.parse(value));
const isType = (value: unknown): value is CredentialTypeKey =>
  (CREDENTIAL_TYPES as readonly unknown[]).includes(value);

function isStatus(value: unknown): value is StatusCache | null {
  if (value === null) return true;
  return (
    isObject(value) &&
    (BACKEND_STATUSES as readonly unknown[]).includes(value.value) &&
    isInstant(value.checkedAt) &&
    (value.reason === undefined || (STATUS_REASONS as readonly unknown[]).includes(value.reason)) &&
    (value.keyChecked === undefined || value.keyChecked === true)
  );
}

const isLabel = (value: unknown): value is StoredClaimLabel =>
  isObject(value) &&
  isText(value.name) &&
  (value.en === undefined || isText(value.en)) &&
  (value.si === undefined || isText(value.si));

function isLabels(value: unknown): boolean {
  if (value === undefined) return true;
  return Array.isArray(value) && value.length <= MAX_STORED_LABELS && value.every(isLabel);
}

function isRecord(value: unknown): value is VaultRecord {
  return (
    isObject(value) &&
    value.v === 1 &&
    isText(value.sdJwt) &&
    isText(value.holderKid) &&
    isText(value.credentialId) &&
    isType(value.credentialType) &&
    isObject(value.issuer) &&
    isText(value.issuer.id) &&
    isText(value.issuer.name) &&
    isText(value.holderDisplayName) &&
    isInstant(value.issuedAt) &&
    isInstant(value.expiresAt) &&
    isInstant(value.receivedAt) &&
    isLabels(value.claimLabels)
  );
}

/** Parses a decrypted credential payload. */
export function parseRecord(text: string): VaultRecord {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new VaultRecordUnreadable(); // the parser's own message could quote the text
  }
  if (!isRecord(value)) throw new VaultRecordUnreadable();
  const { sdJwt, holderKid, credentialId, credentialType, issuer, holderDisplayName } = value;
  const { issuedAt, expiresAt, receivedAt, claimLabels } = value;
  // the known members only: nothing else is ever stored or returned
  return {
    v: 1,
    sdJwt,
    holderKid,
    credentialId,
    credentialType,
    issuer: { id: issuer.id, name: issuer.name },
    holderDisplayName,
    issuedAt,
    expiresAt,
    receivedAt,
    ...(claimLabels
      ? {
          claimLabels: claimLabels.map(({ name, en, si }) => ({
            name,
            ...(en ? { en } : {}),
            ...(si ? { si } : {}),
          })),
        }
      : {}),
  };
}

/** Both or neither, and the credentialId only with them: anything else is damage. */
const isGrouping = ({ issuerId, receivedAt, credentialId }: Record<string, unknown>): boolean =>
  (issuerId === undefined && receivedAt === undefined && credentialId === undefined) ||
  (isText(issuerId) &&
    isInstant(receivedAt) &&
    (credentialId === undefined || isText(credentialId)));

const isChange = (value: unknown): value is StatusChange =>
  isObject(value) &&
  isText(value.id) &&
  isText(value.credential) &&
  isType(value.credentialType) &&
  isText(value.issuerName) &&
  (BACKEND_STATUSES as readonly unknown[]).includes(value.status) &&
  isInstant(value.at) &&
  typeof value.seen === 'boolean';

function isEntry(value: unknown): value is IndexEntry {
  return (
    isObject(value) &&
    isText(value.id) &&
    isText(value.sha256) &&
    isText(value.holderKid) &&
    (value.state === 'active' || value.state === 'deleting') &&
    isObject(value.summary) &&
    isType(value.summary.credentialType) &&
    isText(value.summary.issuerName) &&
    isText(value.summary.holderDisplayName) &&
    isInstant(value.summary.expiresAt) &&
    isGrouping(value.summary) &&
    isStatus(value.summary.status)
  );
}

/** 1, 2, 3, … */
export const isIndexVersion = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 1;

/** Parses the decrypted index. */
export function parseIndex(text: string): VaultIndex {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new VaultRecordUnreadable();
  }
  if (
    !isObject(value) ||
    value.v !== 1 ||
    !isIndexVersion(value.indexVersion) ||
    !Array.isArray(value.entries)
  ) {
    throw new VaultRecordUnreadable();
  }
  if (!value.entries.every(isEntry)) throw new VaultRecordUnreadable();
  const history = value.history ?? []; // none before 30 Nov 2026
  if (!Array.isArray(history) || !history.every(isChange)) throw new VaultRecordUnreadable();
  // version 1 of the verification history (2 Dec – 14 Dec 2026): migrated here, written back as `activity` only
  const shares = value.shares ?? [];
  if (!Array.isArray(shares) || !shares.every(isV1Entry)) throw new VaultRecordUnreadable();
  const activity = value.activity ?? [];
  if (!Array.isArray(activity) || !activity.every(isHistoryEntry))
    throw new VaultRecordUnreadable();
  const retention = value.retention ?? DEFAULT_RETENTION;
  if (!isRetention(retention)) throw new VaultRecordUnreadable();
  const recovery = value.recovery ?? null; // none before 14 Dec 2026
  if (recovery !== null && !isRecoveryRecord(recovery)) throw new VaultRecordUnreadable();
  return {
    indexVersion: value.indexVersion,
    entries: value.entries,
    history,
    activity: [...shares.map(migrateV1), ...activity.map(entryOf)],
    retention,
    recovery: recovery === null ? null : recordOf(recovery),
  };
}

export interface IndexContent {
  history?: readonly StatusChange[];
  activity?: readonly HistoryEntry[];
  retention?: HistoryRetention;
  /** null removes it. */
  recovery?: RecoveryRecord | null;
}

export const serializeIndex = (
  indexVersion: number,
  entries: readonly IndexEntry[],
  {
    history = [],
    activity = [],
    retention = DEFAULT_RETENTION,
    recovery = null,
  }: IndexContent = {},
): string =>
  JSON.stringify({
    v: 1,
    indexVersion,
    entries,
    ...(history.length > 0 ? { history } : {}),
    ...(activity.length > 0 ? { activity } : {}),
    ...(retention !== DEFAULT_RETENTION ? { retention } : {}),
    ...(recovery !== null ? { recovery } : {}),
  });

/**
 * The status to keep after an answer. FINAL STATES STAY: revoked is never changed again, replaced only to
 * revoked. Whatever an answer says, a credential cannot become usable again (Decision 012).
 */
export function nextStatus(known: StatusCache | null, answer: StatusCache): StatusCache {
  if (known?.value === 'revoked' && answer.value !== 'revoked') return known;
  if (known?.value === 'superseded' && !['superseded', 'revoked'].includes(answer.value)) {
    return known;
  }
  // what the wallet learnt about a revocation (reason, key asked about) stays while it stays revoked
  const same = known?.value === answer.value ? known : null;
  const reason = answer.reason ?? same?.reason;
  const keyChecked = answer.keyChecked ?? same?.keyChecked;
  return {
    value: answer.value,
    checkedAt: answer.checkedAt,
    ...(reason ? { reason } : {}),
    ...(keyChecked ? { keyChecked } : {}),
  };
}

export const summaryOf = (record: VaultRecord, status: StatusCache | null): VaultSummary => ({
  credentialType: record.credentialType,
  issuerId: record.issuer.id,
  credentialId: record.credentialId,
  issuerName: record.issuer.name,
  holderDisplayName: record.holderDisplayName,
  expiresAt: record.expiresAt,
  receivedAt: record.receivedAt,
  status,
});
