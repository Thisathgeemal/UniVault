/**
 * What the vault stores (plaintext payloads, only ever inside the ciphertext) and their strict
 * parsers: anything unexpected makes the record unreadable instead of half-understood.
 */
import { BACKEND_STATUSES, type BackendStatus } from '../credentials/status';
import { CREDENTIAL_TYPES, type CredentialTypeKey } from '../credentials/types';
import { VaultRecordUnreadable } from './errors';

/**
 * The last known status (GET /status/:credentialId). It lives in the index summary, which can be
 * replaced, never in the immutable credential file.
 */
export interface StatusCache {
  value: BackendStatus;
  /** ISO 8601 instant. */
  checkedAt: string;
}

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
}

export type NewVaultRecord = Omit<VaultRecord, 'v'>;

/** A stored credential with its last known status (null = never checked). */
export type VaultCredential = VaultRecord & { status: StatusCache | null };

/** What the list screen needs, kept in the encrypted index. */
export interface VaultSummary {
  credentialType: CredentialTypeKey;
  issuerName: string;
  holderDisplayName: string;
  expiresAt: string;
  /** null = never checked. */
  status: StatusCache | null;
}

export interface IndexEntry {
  id: string;
  /** SHA-256 of the credential file's content: a changed file is noticed without decrypting it. */
  sha256: string;
  holderKid: string;
  /** 'deleting' = the holder removed it; an interrupted deletion is finished by list(). */
  state: 'active' | 'deleting';
  summary: VaultSummary;
}

export interface VaultIndex {
  /** Grows by one with every save; compared with the counter in the secure store. */
  indexVersion: number;
  entries: IndexEntry[];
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
    isInstant(value.checkedAt)
  );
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
    isInstant(value.receivedAt)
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
  const { issuedAt, expiresAt, receivedAt } = value;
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
  };
}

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
  return { indexVersion: value.indexVersion, entries: value.entries };
}

export const serializeIndex = (indexVersion: number, entries: readonly IndexEntry[]): string =>
  JSON.stringify({ v: 1, indexVersion, entries });

export const summaryOf = (record: VaultRecord, status: StatusCache | null): VaultSummary => ({
  credentialType: record.credentialType,
  issuerName: record.issuer.name,
  holderDisplayName: record.holderDisplayName,
  expiresAt: record.expiresAt,
  status,
});
