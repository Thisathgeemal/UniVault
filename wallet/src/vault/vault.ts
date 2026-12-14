/**
 * THE CREDENTIAL VAULT (Decision 028, docs/security/credential-vault.md). Credential data goes
 * through this module only; credential plaintext is never written anywhere.
 *
 * - One AES-256-GCM file per credential and one encrypted index (src/vault/cipher.ts, files.ts).
 * - The vault key (32 random bytes) is a secure-store item, created by the first put(). It is read
 *   for one operation at a time and its bytes are overwritten afterwards (best effort, as in
 *   src/security/keys.ts).
 * - LOCKED unless openVault() was called. Only VaultLockBridge (src/vault/VaultLockBridge.tsx,
 *   inside the LockProvider) calls it. Locked: every operation throws VaultLockedError, and one
 *   that is still running when the lock comes never returns decrypted data. closeVault() also drops
 *   the in-memory cache.
 * - wipe() and inspectVault() work while locked: they decrypt nothing.
 * - The index holds each credential's summary (with its replaceable status), file hash, holder key
 *   and whether it is being deleted, and the history of status changes. A missing or damaged index is
 *   rebuilt by list() from the files (statuses then start again at "not checked"; the history is lost).
 * - ROLLBACK: every save writes version n + 1 inside the encrypted index and then the same number to
 *   a counter in the secure store. An index older than the counter is refused (VaultRolledBack).
 * - A holder key is deleted only for a credential the holder removed. A file that is simply missing
 *   is listed as missing, nothing more.
 */
import { isRecoveryRecord, recordOf, type RecoveryRecord } from '../recovery/record';
import { base64UrlToBytes, bytesToBase64Url, sha256Hasher } from '@univault/crypto-core';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { AESEncryptionKey } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { secureRandomBytes } from '../lib/crypto-setup';
import { deleteKey } from '../security/keys';
import { readSecureItem, SECURE_ITEMS, SECURE_STORE_OPTIONS } from '../security/secure-items';
import { importKey, open, seal } from './cipher';
import {
  VaultError,
  VaultKeyMissing,
  VaultLockedError,
  VaultRecordUnreadable,
  VaultRolledBack,
  VaultStoreError,
} from './errors';
import {
  deleteAllVaultFiles,
  deleteVaultFile,
  hasVaultFiles,
  INDEX_ID,
  isRecordId,
  listRecordIds,
  readVaultFile,
  settleTempFiles,
  writeVaultFile,
} from './files';
import {
  checkNewEntry,
  DEFAULT_RETENTION,
  entryOf as historyEntryOf,
  isKept,
  isRetention,
  MAX_ENTRIES,
  retentionCutoff,
  type HistoryEntry,
  type HistoryRetention,
  type NewHistoryEntry,
} from '../history/entry';
import {
  isComplete,
  MAX_HISTORY,
  nextStatus,
  parseIndex,
  parseRecord,
  serializeIndex,
  summaryOf,
  type IndexContent,
  type IndexEntry,
  type NewVaultRecord,
  type StatusCache,
  type StatusChange,
  type StoredSummary,
  type VaultCredential,
  type VaultIndex,
  type VaultRecord,
  type VaultSummary,
} from './record';

export type VaultListItem =
  | { id: string; state: 'readable'; summary: VaultSummary }
  | { id: string; state: 'unreadable' }
  /** The index knows it, its file is gone. */
  | { id: string; state: 'missing'; summary: StoredSummary };

// ---------------------------------------------------------------------------------------------
// Lock state and cache (memory only)

let unlocked = false;
/** Changes on every lock: work started before it must not deliver anything after it. */
let generation = 0;
const cache = new Map<string, VaultCredential>();

/** ONLY for VaultLockBridge: the wallet has been unlocked. */
export function openVault(): void {
  unlocked = true;
}

/** Locks the vault and drops everything decrypted. */
export function closeVault(): void {
  unlocked = false;
  generation += 1;
  cache.clear();
}

/** Drops one decrypted credential: its screen was left. */
export function forget(id: string): void {
  cache.delete(id);
}

/** Drops the cached credentials (Diagnostics, after changing a file behind the vault's back). */
export function dropVaultCache(): void {
  cache.clear();
}

/** One operation at a time (the index is read, changed and written). */
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch(() => undefined);
  return result;
}

/**
 * Runs an operation that needs the vault open, before and after, and lets only vault errors out
 * (any other error could quote data). `committed`: the result holds nothing decrypted and says that
 * something was written, so it is delivered even if the lock came in the last instant.
 */
async function whileOpen<T>(
  task: (assertOpen: () => void) => Promise<T>,
  { committed = false } = {},
): Promise<T> {
  const started = generation;
  const assertOpen = () => {
    if (!unlocked || generation !== started) throw new VaultLockedError();
  };
  assertOpen();
  return exclusive(async () => {
    assertOpen();
    try {
      const result = await task(assertOpen);
      if (!committed) assertOpen();
      return result;
    } catch (error) {
      throw error instanceof VaultError ? error : new VaultStoreError();
    }
  });
}

// ---------------------------------------------------------------------------------------------
// The vault key

const KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/; // 32 bytes

async function importStoredKey(stored: string): Promise<AESEncryptionKey> {
  const bytes = base64UrlToBytes(stored);
  try {
    return await importKey(bytes);
  } finally {
    bytes.fill(0);
  }
}

/** The stored key, or null if there is none. VaultKeyMissing if it is malformed. */
async function readKey(): Promise<AESEncryptionKey | null> {
  const stored = await SecureStore.getItemAsync(SECURE_ITEMS.vaultKey, SECURE_STORE_OPTIONS);
  if (stored === null) return null;
  if (!KEY_FORMAT.test(stored)) throw new VaultKeyMissing();
  return importStoredKey(stored);
}

/** The key for reading existing files. */
async function requireKey(): Promise<AESEncryptionKey> {
  const key = await readKey();
  if (!key) throw new VaultKeyMissing();
  return key;
}

/** The key for writing: created once, and never while files of an older key exist. */
async function requireOrCreateKey(): Promise<AESEncryptionKey> {
  const existing = await readKey();
  if (existing) return existing;
  if (await hasVaultFiles()) throw new VaultKeyMissing();
  const bytes = secureRandomBytes(32);
  const stored = bytesToBase64Url(bytes);
  bytes.fill(0);
  await SecureStore.setItemAsync(SECURE_ITEMS.vaultKey, stored, SECURE_STORE_OPTIONS);
  return importStoredKey(stored);
}

// ---------------------------------------------------------------------------------------------
// Index

const digest = (content: string): string => bytesToBase64Url(sha256Hasher(content));

const VERSION_FORMAT = /^[1-9]\d{0,14}$/;

/** The counter, 0 if there is none yet. */
async function readCounter(): Promise<number> {
  const stored = await SecureStore.getItemAsync(
    SECURE_ITEMS.vaultIndexVersion,
    SECURE_STORE_OPTIONS,
  );
  if (stored === null) return 0;
  if (!VERSION_FORMAT.test(stored)) throw new VaultRolledBack();
  return Number(stored);
}

const writeCounter = (version: number): Promise<void> =>
  SecureStore.setItemAsync(SECURE_ITEMS.vaultIndexVersion, String(version), SECURE_STORE_OPTIONS);

/**
 * The index, checked against the counter:
 *   equal             accepted
 *   ahead by one      accepted: the app was stopped between the two writes; the counter is repaired
 *   lower             VaultRolledBack: an older index was put back
 *   further ahead     VaultRolledBack: impossible unless the counter was lost or put back (a missing
 *                     counter counts as 0, so it is fine for the very first save only)
 * A missing or unreadable index is empty (list() rebuilds it) and continues from the counter.
 */
async function loadIndex(key: AESEncryptionKey): Promise<VaultIndex> {
  const counter = await readCounter();
  const content = await readVaultFile(INDEX_ID);
  let index: VaultIndex | null = null;
  try {
    if (content !== null) index = parseIndex(await open(key, INDEX_ID, content));
  } catch {
    // damaged: rebuilt
  }
  if (index === null) {
    return {
      indexVersion: counter,
      entries: [],
      history: [],
      activity: [],
      retention: DEFAULT_RETENTION,
      recovery: null,
    };
  }
  if (index.indexVersion < counter || index.indexVersion > counter + 1) throw new VaultRolledBack();
  if (index.indexVersion !== counter) await writeCounter(index.indexVersion);
  return index;
}

/**
 * Saves the next version: the entries, and of the history, activity and retention what `changes` gives (else the
 * previous ones). The file first, then the counter.
 */
async function saveIndex(
  key: AESEncryptionKey,
  previous: VaultIndex,
  entries: readonly IndexEntry[],
  changes: IndexContent = {},
): Promise<VaultIndex> {
  const indexVersion = previous.indexVersion + 1;
  const history = changes.history ?? previous.history;
  const activity = changes.activity ?? previous.activity;
  const retention = changes.retention ?? previous.retention;
  const recovery = changes.recovery === undefined ? previous.recovery : changes.recovery;
  const content = await seal(
    key,
    INDEX_ID,
    serializeIndex(indexVersion, entries, { history, activity, retention, recovery }),
  );
  await writeVaultFile(INDEX_ID, content, { replace: true });
  await writeCounter(indexVersion);
  return {
    indexVersion,
    entries: [...entries],
    history: [...history],
    activity: [...activity],
    retention,
    recovery,
  };
}

const entryOf = (
  id: string,
  content: string,
  record: VaultRecord,
  status: StatusCache | null,
): IndexEntry & { summary: VaultSummary } => ({
  id,
  sha256: digest(content),
  holderKid: record.holderKid,
  state: 'active',
  summary: summaryOf(record, status),
});

// ---------------------------------------------------------------------------------------------
// API

/**
 * Stores a credential, with its status if one is known, and returns its new random id. A lock before
 * the file is written stops it (VaultLockedError, nothing stored); after that it is stored and says so.
 */
export async function put(
  input: NewVaultRecord,
  status: StatusCache | null = null,
): Promise<string> {
  const stored = await whileOpen(
    async (assertOpen) => {
      // serialise and parse: exactly what get() would accept, and a copy of its own
      const record = parseRecord(JSON.stringify({ ...input, v: 1 }));
      const key = await requireOrCreateKey();
      const index = await loadIndex(key); // a rolled-back vault takes nothing new
      const id = bytesToHex(secureRandomBytes(16));
      const content = await seal(key, id, JSON.stringify(record));
      assertOpen();
      await writeVaultFile(id, content);
      try {
        await saveIndex(key, index, [...index.entries, entryOf(id, content, record, status)]);
      } catch {
        // the credential is stored; list() adds it to the index (with status "not checked")
      }
      return id;
    },
    { committed: true },
  );
  changed('credentials');
  return stored;
}

/** A credential, or null if there is no file with this id. Throws VaultRecordUnreadable. */
export function get(id: string): Promise<VaultCredential | null> {
  return whileOpen(async (assertOpen) => {
    const cached = cache.get(id);
    if (cached) return cached;
    if (!isRecordId(id)) return null;
    const content = await readVaultFile(id);
    if (content === null) return null;
    const key = await requireKey();
    const { entries } = await loadIndex(key);
    const record = parseRecord(await open(key, id, content));
    const status = entries.find((entry) => entry.id === id)?.summary.status ?? null;
    assertOpen();
    const credential = { ...record, status };
    cache.set(id, credential);
    return credential;
  });
}

/**
 * Every credential, for the list screen, in the order they were stored. Only new or changed files
 * are decrypted, and once those whose summary an older version of the app wrote. One that cannot be read, or whose file is missing, is listed as such and does not
 * affect the others. Finishes deletions the holder started ('deleting'); deletes nothing else.
 */
export function list(): Promise<VaultListItem[]> {
  return whileOpen(async (assertOpen) => {
    const ids = await listRecordIds();
    if (ids.length === 0 && !(await hasVaultFiles())) return [];
    const key = await requireKey();
    const index = await loadIndex(key);
    const entries: IndexEntry[] = [];
    const items: VaultListItem[] = [];

    /** One credential file: unchanged (from the index), or decrypted. */
    const visit = async (id: string, entry: IndexEntry | null) => {
      const content = (await readVaultFile(id)) ?? '';
      if (entry?.sha256 === digest(content) && isComplete(entry.summary)) {
        entries.push(entry);
        items.push({ id, state: 'readable', summary: entry.summary });
        return;
      }
      try {
        const record = parseRecord(await open(key, id, content));
        const current = entryOf(id, content, record, entry?.summary.status ?? null);
        entries.push(current);
        items.push({ id, state: 'readable', summary: current.summary });
      } catch {
        items.push({ id, state: 'unreadable' });
        if (entry) entries.push(entry); // keeps its holder key for remove()
      }
    };

    for (const entry of index.entries) {
      if (entry.state === 'deleting') {
        if (!(await finishDeletion(entry))) entries.push(entry); // next time
      } else if (ids.includes(entry.id)) {
        await visit(entry.id, entry);
      } else {
        entries.push(entry);
        items.push({ id: entry.id, state: 'missing', summary: entry.summary });
      }
    }
    const known = new Set(index.entries.map((entry) => entry.id));
    for (const id of ids) if (!known.has(id)) await visit(id, null);

    assertOpen();
    if (JSON.stringify(entries) !== JSON.stringify(index.entries)) {
      await saveIndex(key, index, entries).catch(() => undefined); // next time
    }
    return items;
  });
}

/** Deletes the file and the holder key of a credential the holder removed; false if it failed. */
async function finishDeletion(entry: IndexEntry): Promise<boolean> {
  try {
    await deleteVaultFile(entry.id);
    await deleteKey(entry.holderKid);
    return true;
  } catch {
    return false;
  }
}

/**
 * Deletes a credential the holder removed (readable, unreadable or missing) with its holder key. The
 * index entry is marked 'deleting' first, so that an interruption is finished by list().
 */
export async function remove(id: string): Promise<void> {
  await whileOpen(async () => {
    if (!isRecordId(id)) return;
    const key = await readKey();
    if (!key) {
      await deleteVaultFile(id); // nothing can be known about it
      return;
    }
    const index = await loadIndex(key);
    const entry = index.entries.find((known) => known.id === id) ?? (await entryFromFile(key, id));
    cache.delete(id);
    if (!entry) {
      await deleteVaultFile(id); // unreadable, and unknown to the index: its holder key is unknown
      return;
    }
    const others = index.entries.filter((known) => known.id !== id);
    // its history stays, but nothing about it is news any more
    const history = index.history.map((c) => (c.credential === id ? { ...c, seen: true } : c));
    const deleting: IndexEntry = { ...entry, state: 'deleting' };
    const marked = await saveIndex(key, index, [...others, deleting], { history });
    if (!(await finishDeletion(entry))) throw new VaultStoreError();
    await saveIndex(key, marked, others);
  });
  changed('credentials');
}

/** The entry of a file the index does not know; null if it cannot be read. */
async function entryFromFile(key: AESEncryptionKey, id: string): Promise<IndexEntry | null> {
  const content = await readVaultFile(id);
  if (content === null) return null;
  try {
    return entryOf(id, content, parseRecord(await open(key, id, content)), null);
  } catch {
    return null;
  }
}

export { remove as delete };

// ---------------------------------------------------------------------------------------------
// Statuses and history (src/credentials/refresh-statuses.ts)

/** What a status request and a subscription need of a credential; from the index, nothing is decrypted. */
export interface StatusTarget {
  id: string;
  credentialId: string;
  issuerId: string;
  holderKid: string;
  status: StatusCache | null;
}

/** Every readable credential. */
export async function statusTargets(): Promise<StatusTarget[]> {
  const readable = new Set((await list()).flatMap((i) => (i.state === 'readable' ? [i.id] : [])));
  if (readable.size === 0) return [];
  return whileOpen(async () => {
    const { entries } = await loadIndex(await requireKey());
    return entries.flatMap(({ id, holderKid, state, summary }) =>
      state === 'active' && readable.has(id) && isComplete(summary)
        ? [
            {
              id,
              holderKid,
              credentialId: summary.credentialId,
              issuerId: summary.issuerId,
              status: summary.status,
            },
          ]
        : [],
    );
  });
}

/** An issuer's answer about a stored credential. */
export interface StatusAnswer extends StatusCache {
  id: string;
  credentialId: string;
  issuerId: string;
}

/**
 * Stores an issuer's answers in ONE save, with a history entry for each status that changed, and returns
 * those. `onChanges` is called with them before the screens are told. An answer for a credential that is
 * not (or no longer) this one is ignored.
 */
export async function applyStatuses(
  answers: readonly StatusAnswer[],
  onChanges: (changes: readonly StatusChange[]) => void = () => undefined,
): Promise<StatusChange[]> {
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  const changes = await whileOpen(async (assertOpen) => {
    const key = await requireKey();
    const index = await loadIndex(key);
    const found: StatusChange[] = [];
    let saved = false;
    const entries = index.entries.map((entry) => {
      const answer = byId.get(entry.id);
      const { summary } = entry;
      if (!answer || entry.state !== 'active' || !isComplete(summary)) return entry;
      const { credentialId, issuerId } = answer;
      if (summary.credentialId !== credentialId || summary.issuerId !== issuerId) return entry;
      const status = nextStatus(summary.status, answer);
      if (status === summary.status) return entry;
      saved = true;
      // a first "valid" is no change: it is what the credential was received as
      if (status.value !== (summary.status?.value ?? 'valid')) {
        found.push({
          id: bytesToHex(secureRandomBytes(16)),
          credential: entry.id,
          credentialType: summary.credentialType,
          issuerName: summary.issuerName,
          status: status.value,
          at: status.checkedAt,
          seen: false,
        });
      }
      return { ...entry, summary: { ...summary, status } };
    });
    if (!saved) return found;
    assertOpen();
    await saveIndex(key, index, entries, {
      history: [...index.history, ...found].slice(-MAX_HISTORY),
    });
    for (const { id, summary } of entries) {
      const cached = cache.get(id);
      if (cached) cache.set(id, { ...cached, status: summary.status });
    }
    return found;
  });
  onChanges(changes);
  changed('statuses');
  return changes;
}

/** The status changes, newest first. */
export function history(): Promise<StatusChange[]> {
  return whileOpen(async () => {
    const key = await readKey();
    return key ? [...(await loadIndex(key)).history].reverse() : [];
  });
}

// ---------------------------------------------------------------------------------------------
// The verification history (Decision 090, src/history/entry.ts)

/**
 * Entries written while the vault was locked (a lock in the middle of an attempt): kept IN MEMORY ONLY, never on disk
 * unencrypted, and written by onUnlocked() (VaultLockBridge, after the next unlock). They hold what an entry holds
 * (names, never a value). Lost if the app is stopped before the next unlock; dropped by wipe().
 */
let deferred: HistoryEntry[] = [];

/** The verification history, newest first. */
export function activity(): Promise<HistoryEntry[]> {
  return whileOpen(async () => {
    const key = await readKey();
    return key ? [...(await loadIndex(key)).activity].reverse().map(historyEntryOf) : [];
  });
}

/** Adds entries (and those deferred) in ONE save, oldest dropped beyond MAX_ENTRIES. */
async function appendActivity(entries: readonly HistoryEntry[]): Promise<void> {
  await whileOpen(
    async () => {
      const key = await requireOrCreateKey();
      const index = await loadIndex(key);
      const cutoff = retentionCutoff(index.retention, Date.now());
      const kept = entries.filter((entry) => isKept(entry.createdAt, cutoff));
      if (kept.length === 0) return;
      const all = [...index.activity, ...kept]
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .slice(-MAX_ENTRIES);
      await saveIndex(key, index, index.entries, { activity: all });
    },
    { committed: true },
  );
  changed('statuses');
}

/**
 * Adds one entry to the verification history. The vault refuses (TypeError, nothing written) a member that is not on
 * the allow-list and any text on the deny-list (src/history/entry.ts checkNewEntry()): claim NAMES only, never a value,
 * token, nonce, key, e-mail address, NIC or phone number. While the vault is locked the entry waits in memory and is
 * written after the next unlock (onUnlocked()); `deferred: true` says so.
 */
export async function recordActivity(
  input: NewHistoryEntry,
  { now = Date.now }: { now?: () => number } = {},
): Promise<{ entry: HistoryEntry; deferred: boolean }> {
  const problem = checkNewEntry(input);
  if (problem) throw new TypeError(`history entry refused: ${problem}`); // a fixed word, never the value
  const entry = historyEntryOf({
    ...input,
    v: 2,
    id: bytesToHex(secureRandomBytes(16)),
    createdAt: input.createdAt ?? new Date(now()).toISOString(),
    migratedFrom: null,
  });
  if (!unlocked) {
    deferred.push(entry);
    return { entry, deferred: true };
  }
  const waiting = deferred;
  deferred = [];
  try {
    await appendActivity([...waiting, entry]);
  } catch (error) {
    if (!(error instanceof VaultLockedError)) {
      deferred = [...waiting, ...deferred];
      throw error;
    }
    deferred = [...waiting, entry, ...deferred]; // locked meanwhile: after the next unlock
    return { entry, deferred: true };
  }
  return { entry, deferred: false };
}

/** How many entries wait for the next unlock (tests). */
export const deferredActivityCount = (): number => deferred.length;

/** TESTS ONLY (test/setup.ts): no entry of an earlier test waits for an unlock. */
export function dropDeferredActivityForTests(): void {
  deferred = [];
}

/** Deletes one entry of the verification history; false if there is none with this id. */
export async function deleteActivity(id: string): Promise<boolean> {
  const removed = await whileOpen(async () => {
    const key = await readKey();
    if (!key) return false;
    const index = await loadIndex(key);
    const activity = index.activity.filter((entry) => entry.id !== id);
    if (activity.length === index.activity.length) return false;
    await saveIndex(key, index, index.entries, { activity });
    return true;
  });
  if (removed) changed('statuses');
  return removed;
}

/** Clear all (Settings → History): every verification entry and every status change of the History tab. */
export async function clearHistory(): Promise<void> {
  deferred = [];
  await whileOpen(async () => {
    const key = await readKey();
    if (!key) return;
    const index = await loadIndex(key);
    if (index.activity.length === 0 && index.history.length === 0) return;
    await saveIndex(key, index, index.entries, { activity: [], history: [] });
  });
  changed('statuses');
}

/** The recovery request of this phone (Decision 091); null if none. Never an offer. */
export function recoveryRequest(): Promise<RecoveryRecord | null> {
  return whileOpen(async () => {
    const key = await readKey();
    return key ? (await loadIndex(key)).recovery : null;
  });
}

/** Saves (or with null removes) the recovery request; refuses (TypeError) anything but a valid record. */
export async function saveRecoveryRequest(record: RecoveryRecord | null): Promise<void> {
  if (record !== null && !isRecoveryRecord(record)) throw new TypeError('recovery record refused');
  await whileOpen(async () => {
    const key = await requireOrCreateKey();
    const index = await loadIndex(key);
    await saveIndex(key, index, index.entries, {
      recovery: record === null ? null : recordOf(record),
    });
  });
  changed('statuses');
}

/** How long the History keeps entries (default 12 months). */
export function historyRetention(): Promise<HistoryRetention> {
  return whileOpen(async () => {
    const key = await readKey();
    return key ? (await loadIndex(key)).retention : DEFAULT_RETENTION;
  });
}

/** Changes how long the History keeps entries, and deletes at once what is now too old. */
export async function setHistoryRetention(
  retention: HistoryRetention,
  now: number = Date.now(),
): Promise<void> {
  if (!isRetention(retention)) throw new TypeError('unknown retention');
  await whileOpen(async () => {
    const key = await requireOrCreateKey();
    const index = await loadIndex(key);
    await saveIndex(key, index, index.entries, { retention, ...expired(index, retention, now) });
  });
  changed('statuses');
}

/** The history and activity without what is older than the retention allows (both lists, always). */
function expired(index: VaultIndex, retention: HistoryRetention, now: number) {
  const cutoff = retentionCutoff(retention, now);
  return {
    activity: index.activity.filter((entry) => isKept(entry.createdAt, cutoff)),
    history: index.history.filter((change) => isKept(change.at, cutoff)),
  };
}

/**
 * The retention purge: deletes verification entries and status changes older than the retention allows. Runs after
 * every unlock (onUnlocked(), so also at app start). Returns how many were deleted; nothing is written if none.
 */
export async function purgeHistory(now: number = Date.now()): Promise<number> {
  const removed = await whileOpen(async () => {
    const key = await readKey();
    if (!key) return 0;
    const index = await loadIndex(key);
    const kept = expired(index, index.retention, now);
    const count =
      index.activity.length - kept.activity.length + index.history.length - kept.history.length;
    if (count > 0) await saveIndex(key, index, index.entries, kept);
    return count;
  });
  if (removed > 0) changed('statuses');
  return removed;
}

/**
 * After every unlock (VaultLockBridge): writes the entries deferred by a lock, then the retention purge. Never rejects
 * (a failure is tried again at the next unlock; deferred entries stay in memory).
 */
export async function onUnlocked(now: () => number = Date.now): Promise<void> {
  try {
    if (deferred.length > 0) {
      const waiting = deferred;
      deferred = [];
      try {
        await appendActivity(waiting);
      } catch {
        deferred = [...waiting, ...deferred];
      }
    }
    await purgeHistory(now());
  } catch {
    // locked again, or the vault cannot be read: next time
  }
}

/** The holder was told about these changes: they are no news any more. */
export async function markSeen(ids: readonly string[]): Promise<void> {
  const news = await whileOpen(async () => {
    const key = await readKey();
    if (!key) return false;
    const index = await loadIndex(key);
    const unseen = index.history.some((change) => ids.includes(change.id) && !change.seen);
    if (!unseen) return false;
    await saveIndex(key, index, index.entries, {
      history: index.history.map((c) => (ids.includes(c.id) ? { ...c, seen: true } : c)),
    });
    return true;
  });
  if (news) changed('statuses');
}

/** credentials: one was added or removed. statuses: a status, or the history, changed. */
export type VaultChange = 'credentials' | 'statuses';

const changeListeners = new Set<(change: VaultChange) => void>();

export function onVaultChange(listener: (change: VaultChange) => void): () => void {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
}

function changed(change: VaultChange): void {
  for (const listener of [...changeListeners]) listener(change);
}

/** Deletes every vault file, the vault key, the version counter and the cache. Works while locked. */
export function wipe(): Promise<void> {
  cache.clear();
  deferred = [];
  return exclusive(async () => {
    try {
      await deleteAllVaultFiles();
      await SecureStore.deleteItemAsync(SECURE_ITEMS.vaultKey, SECURE_STORE_OPTIONS);
      await SecureStore.deleteItemAsync(SECURE_ITEMS.vaultIndexVersion, SECURE_STORE_OPTIONS);
    } catch {
      throw new VaultStoreError();
    }
  });
}

/**
 * The start-up check (src/onboarding/security-setup.ts): settles left-over temporary files and says
 * whether vault data exists and whether its key and version counter can be used. Decrypts nothing (so
 * the index version itself is checked after the unlock); never rejects.
 */
export type VaultInspection =
  { state: 'ok'; hasData: boolean } | { state: 'damaged' } | { state: 'unavailable' };

export function inspectVault(): Promise<VaultInspection> {
  return exclusive(async () => {
    try {
      await settleTempFiles();
      const files = await hasVaultFiles();
      const read = await readSecureItem(SECURE_ITEMS.vaultKey);
      if (read.state !== 'ok') return { state: read.state };
      const counter = await readSecureItem(SECURE_ITEMS.vaultIndexVersion);
      if (counter.state !== 'ok') return { state: counter.state };
      if (counter.value !== null && !VERSION_FORMAT.test(counter.value))
        return { state: 'damaged' };
      if (read.value === null)
        return files ? { state: 'damaged' } : { state: 'ok', hasData: false };
      return KEY_FORMAT.test(read.value) ? { state: 'ok', hasData: true } : { state: 'damaged' };
    } catch {
      return { state: 'unavailable' };
    }
  });
}

export {
  VaultKeyMissing,
  VaultLockedError,
  VaultRecordUnreadable,
  VaultRolledBack,
  VaultStoreError,
};
