/**
 * The wallet's recovery request (FR-WAL-04, holder side; Decision 091; mobile-wallet.md §33): what is KEPT, in the
 * encrypted vault index, so the waiting screen works offline and after a restart.
 *
 * Kept: the request id, its public code, times, the request key's kid (the key itself is in the secure store,
 * src/security/keys.ts) and, per item, the issuer's name, the credential type, the case status, whether it was restored
 * and when the old key was switched off. NEVER kept: an offer (its one-time code lives in memory only,
 * src/recovery/recovery.ts), a proof, or anything of the holder. Pure: no storage, no network.
 */

export const REQUEST_STATUSES = ['open', 'fulfilled', 'cancelled', 'expired'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const CASE_STATUSES = ['opened', 'approved', 'completed', 'cancelled', 'expired'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];
export const MAX_ITEMS = 50;

export interface RecoveryItem {
  itemId: string;
  issuerName: string;
  credentialType: string;
  caseStatus: CaseStatus;
  /** The replacement was collected (by this wallet or by scanning the staff's code). */
  restored: boolean;
  /** When the old phone's key was switched off (the case's approval); null before. */
  deactivatedAt: string | null;
  /** The restored credential in THIS wallet's vault; null if not restored here. */
  vaultId: string | null;
}

export interface RecoveryRecord {
  v: 1;
  requestId: string;
  publicCode: string;
  createdAt: string;
  expiresAt: string;
  /** The request key (purpose 'recovery'); null once it was deleted (the request ended). */
  kid: string | null;
  status: RequestStatus;
  /** The last answer of the platform; null before the first. */
  checkedAt: string | null;
  items: RecoveryItem[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const REQUEST_CODE = /^RQ-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const ITEM_ID = /^[A-Za-z0-9_-]{22}$/;
const KID = /^[A-Za-z0-9_-]{43}$/;
const VAULT_ID = /^[0-9a-f]{32}$/;
const CREDENTIAL_TYPE = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
/** A name for the screen: one line, no control characters, at most 200 characters. */
export const isDisplayName = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= 200 &&
  // eslint-disable-next-line no-control-regex
  !/[\u0000-\u001f\u007f]/.test(value);
const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every((key) => keys.includes(key));

const ITEM_KEYS = [
  'itemId',
  'issuerName',
  'credentialType',
  'caseStatus',
  'restored',
  'deactivatedAt',
  'vaultId',
] as const;
const RECORD_KEYS = [
  'v',
  'requestId',
  'publicCode',
  'createdAt',
  'expiresAt',
  'kid',
  'status',
  'checkedAt',
  'items',
] as const;

export function isRecoveryItem(value: unknown): value is RecoveryItem {
  return (
    isObject(value) &&
    onlyKeys(value, ITEM_KEYS) &&
    typeof value.itemId === 'string' &&
    ITEM_ID.test(value.itemId) &&
    isDisplayName(value.issuerName) &&
    typeof value.credentialType === 'string' &&
    CREDENTIAL_TYPE.test(value.credentialType) &&
    (CASE_STATUSES as readonly unknown[]).includes(value.caseStatus) &&
    typeof value.restored === 'boolean' &&
    (value.deactivatedAt === null || isInstant(value.deactivatedAt)) &&
    (value.vaultId === null || (typeof value.vaultId === 'string' && VAULT_ID.test(value.vaultId)))
  );
}

/** The strict check of a stored record (the vault index parser uses it). */
export function isRecoveryRecord(value: unknown): value is RecoveryRecord {
  return (
    isObject(value) &&
    onlyKeys(value, RECORD_KEYS) &&
    value.v === 1 &&
    typeof value.requestId === 'string' &&
    UUID.test(value.requestId) &&
    typeof value.publicCode === 'string' &&
    REQUEST_CODE.test(value.publicCode) &&
    isInstant(value.createdAt) &&
    isInstant(value.expiresAt) &&
    (value.kid === null || (typeof value.kid === 'string' && KID.test(value.kid))) &&
    (REQUEST_STATUSES as readonly unknown[]).includes(value.status) &&
    (value.checkedAt === null || isInstant(value.checkedAt)) &&
    Array.isArray(value.items) &&
    value.items.length <= MAX_ITEMS &&
    value.items.every(isRecoveryItem)
  );
}

/** A copy with the known members only. */
export function recordOf(record: RecoveryRecord): RecoveryRecord {
  return {
    v: 1,
    requestId: record.requestId,
    publicCode: record.publicCode,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    kid: record.kid,
    status: record.status,
    checkedAt: record.checkedAt,
    items: record.items.map((item) => ({
      itemId: item.itemId,
      issuerName: item.issuerName,
      credentialType: item.credentialType,
      caseStatus: item.caseStatus,
      restored: item.restored,
      deactivatedAt: item.deactivatedAt,
      vaultId: item.vaultId,
    })),
  };
}

/** One item of a poll answer, with the offer that came with it (memory only). */
export interface PolledItem {
  item: Omit<RecoveryItem, 'vaultId'>;
  offer: string | null;
}

export interface PollAnswer {
  status: RequestStatus;
  expiresAt: string;
  items: PolledItem[];
}

const MAX_OFFER_LENGTH = 4096;

/**
 * Reads the platform's answer to a poll (UNTRUSTED JSON): null when it is not what the API promises. Offers are kept
 * only when they look like a credential offer; anything else about an item makes the whole answer unreadable.
 */
export function readPollAnswer(json: string): PollAnswer | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isObject(value) || !Array.isArray(value.items) || value.items.length > MAX_ITEMS)
    return null;
  if (!(REQUEST_STATUSES as readonly unknown[]).includes(value.status)) return null;
  if (!isInstant(value.expires_at)) return null;
  const items: PolledItem[] = [];
  for (const raw of value.items as unknown[]) {
    if (!isObject(raw)) return null;
    const replaced = raw.replaced;
    const item = {
      itemId: raw.item_id,
      issuerName: raw.issuer_name,
      credentialType: raw.credential_type,
      caseStatus: raw.case_status,
      restored: raw.restored,
      deactivatedAt: isObject(replaced) ? replaced.deactivated_at : null,
      vaultId: null,
    };
    if (!isRecoveryItem(item)) return null;
    const offer =
      typeof raw.offer === 'string' &&
      raw.offer.length <= MAX_OFFER_LENGTH &&
      /^openid-credential-offer:\/\//.test(raw.offer)
        ? raw.offer
        : null;
    const { vaultId: _none, ...kept } = item;
    items.push({ item: kept, offer });
  }
  return { status: value.status as RequestStatus, expiresAt: value.expires_at, items };
}

/** The record after an answer: the platform's facts, this wallet's restored vault ids kept. */
export function mergeAnswer(
  record: RecoveryRecord,
  answer: PollAnswer,
  at: string,
): RecoveryRecord {
  const before = new Map(record.items.map((item) => [item.itemId, item]));
  return {
    ...record,
    status: answer.status,
    expiresAt: answer.expiresAt,
    checkedAt: at,
    items: answer.items.map(({ item }) => ({
      ...item,
      vaultId: before.get(item.itemId)?.vaultId ?? null,
    })),
  };
}

/** Is the request over (its key can go)? An open one past its time counts as expired. */
export const isClosed = (record: RecoveryRecord, now: number): boolean =>
  record.status !== 'open' || Date.parse(record.expiresAt) <= now;
