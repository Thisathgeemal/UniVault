/**
 * THE RECOVERY FLOW of a new phone (FR-WAL-04, holder side; Decision 091; mobile-wallet.md §33):
 *
 *   loadRecovery()            the request kept in the vault (or none); an ended one loses its key
 *   startRecoveryRequest()    a NEW request key (purpose 'recovery', secure store) → the platform → code, kept
 *   checkRecovery()           ONE signed poll (pull to refresh, opening the screen, the app coming back): the items,
 *                             offers in MEMORY only; on failures a growing pause (30 s … 15 min), never a timer
 *   restoreRecovered()        every item with an offer, one after the other, through the NORMAL receive path
 *                             (redeemOffer(): a new holder key per credential, verification, vault), after ONE
 *                             authenticate() by the caller; per item restored or failed; a History entry per credential
 *   closeRecoveryRequest()    Cancel / Finish: the platform closes it (fulfilled if something was restored), key deleted
 *   forgetRecoveryRequest()   removes an ended request from the vault
 *   dropRecoveryOffers()      on every lock: the offers and a running restore are dropped
 *
 * The offers' one-time codes are never stored, logged or put in a route; the request key never leaves keys.ts.
 */
import { privateHttpOffersAllowed } from '../config/app-info';
import { CREDENTIAL_TYPES, type CredentialTypeKey } from '../credentials/types';
import { parseOffer } from '../offers/parse-offer';
import { redeemOffer, type ReceiveProblem } from '../offers/receive-flow';
import { createKey, deleteKey } from '../security/keys';
import * as vault from '../vault/vault';
import { cancelRequest, createRequest, pollRequest, type MailboxProblem } from './mailbox';
import { isClosed, isDisplayName, mergeAnswer, type RecoveryRecord } from './record';

/** The first pause after a failed check; doubled up to MAX_BACKOFF_MS. */
export const FIRST_BACKOFF_MS = 30_000;
export const MAX_BACKOFF_MS = 15 * 60_000;

export type RestoreResult =
  { state: 'working' } | { state: 'restored' } | { state: 'failed'; reason: ReceiveProblem };

export interface RecoveryState {
  /** false until loadRecovery() finished. */
  loaded: boolean;
  record: RecoveryRecord | null;
  /** A poll is running. */
  checking: boolean;
  /** Why the last check failed; null after a successful one. */
  problem: MailboxProblem | 'locked' | null;
  /** Item ids with an offer in memory (ready to restore). */
  ready: string[];
  restoring: boolean;
  /** The last restore's outcome per item. */
  results: Record<string, RestoreResult>;
}

const INITIAL: RecoveryState = {
  loaded: false,
  record: null,
  checking: false,
  problem: null,
  ready: [],
  restoring: false,
  results: {},
};

let state: RecoveryState = INITIAL;
/** itemId → credential offer URI: memory only. */
let offers = new Map<string, string>();
let backoff = { until: 0, ms: 0 };
let restoreController: AbortController | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<RecoveryState>): void {
  state = { ...state, ...next };
  for (const listener of [...listeners]) listener();
}

/** For useSyncExternalStore. */
export const getRecoveryState = (): RecoveryState => state;
export function subscribeRecovery(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** TESTS ONLY: back to the start (test/setup.ts). */
export function resetRecoveryForTests(): void {
  restoreController?.abort();
  restoreController = null;
  offers = new Map();
  backoff = { until: 0, ms: 0 };
  state = INITIAL;
}

const readyIds = () => [...offers.keys()];

async function save(record: RecoveryRecord | null): Promise<void> {
  await vault.saveRecoveryRequest(record);
  set({ record });
}

/** An ended request: its key is deleted, it stays (without key) for the screen until forgotten. */
async function ended(record: RecoveryRecord, status: RecoveryRecord['status']): Promise<void> {
  if (record.kid) await deleteKey(record.kid).catch(() => undefined);
  offers = new Map();
  await save({ ...record, status, kid: null });
  set({ ready: [] });
}

/** Reads the kept request. A request past its time is expired here, and its key deleted. */
export async function loadRecovery(now: number = Date.now()): Promise<void> {
  try {
    const record = await vault.recoveryRequest();
    set({
      loaded: true,
      record,
      ready: readyIds(),
      problem: state.problem === 'locked' ? null : state.problem,
    });
    if (record && record.kid && isClosed(record, now))
      await ended(record, record.status === 'open' ? 'expired' : record.status);
  } catch {
    // NOT loaded: the screen must not offer a new request while the kept one could not be read
    set({ loaded: false, record: null, problem: 'locked' });
  }
}

/** A new request: key, platform, vault. Returns a problem, or null when it worked. */
export async function startRecoveryRequest(): Promise<MailboxProblem | null> {
  const { kid } = await createKey('recovery');
  const created = await createRequest(kid);
  if (!created.ok) {
    await deleteKey(kid).catch(() => undefined);
    return created.reason;
  }
  offers = new Map();
  backoff = { until: 0, ms: 0 };
  await save({
    v: 1,
    requestId: created.requestId,
    publicCode: created.publicCode,
    createdAt: new Date().toISOString(),
    expiresAt: created.expiresAt,
    kid,
    status: 'open',
    checkedAt: null,
    items: [],
  });
  set({ problem: null, ready: [], results: {} });
  return null;
}

/**
 * ONE signed poll. `force` (pull to refresh) ignores the pause after failures; otherwise a check during the pause does
 * nothing. Offline the last known state stays on screen with the problem.
 */
export async function checkRecovery({
  force = false,
  now = Date.now,
}: { force?: boolean; now?: () => number } = {}): Promise<void> {
  const record = state.record;
  if (!record?.kid || state.checking || state.restoring) return;
  if (isClosed(record, now())) {
    await ended(record, record.status === 'open' ? 'expired' : record.status);
    return;
  }
  if (!force && now() < backoff.until) return;
  set({ checking: true });
  const result = await pollRequest({ requestId: record.requestId, kid: record.kid });
  try {
    if (!result.ok) {
      backoff = {
        ms: Math.min(MAX_BACKOFF_MS, backoff.ms ? backoff.ms * 2 : FIRST_BACKOFF_MS),
        until: 0,
      };
      backoff.until = now() + backoff.ms;
      if (result.reason === 'not-found') {
        // the platform no longer knows it: it expired (or was removed)
        await ended(record, 'expired');
        set({ problem: null });
        return;
      }
      set({ problem: result.reason });
      return;
    }
    backoff = { until: 0, ms: 0 };
    offers = new Map(
      result.answer.items
        .filter(({ offer, item }) => offer !== null && !item.restored)
        .map(({ item, offer }) => [item.itemId, offer!]),
    );
    const merged = mergeAnswer(record, result.answer, new Date(now()).toISOString());
    if (merged.status !== 'open') await ended(merged, merged.status);
    else await save(merged);
    set({ problem: null, ready: readyIds() });
  } catch {
    // the vault was locked meanwhile: the answer is dropped, the next check repeats it
    offers = new Map();
    set({ problem: 'locked', ready: [] });
  } finally {
    set({ checking: false });
  }
}

const isCredentialType = (value: string): value is CredentialTypeKey =>
  (CREDENTIAL_TYPES as readonly string[]).includes(value);

/** A History entry for one restored credential (names only; a failure to write loses the entry, never the restore). */
async function recordRestored(
  item: RecoveryRecord['items'][number],
  vaultId: string,
  host: string | null,
): Promise<void> {
  if (!isCredentialType(item.credentialType)) return;
  try {
    await vault.recordActivity({
      kind: 'recovery',
      outcome: null,
      notSentReason: null,
      verifier: {
        displayName: isDisplayName(item.issuerName) ? item.issuerName : '—',
        displayNameSi: null,
        legalName: null,
        domain: host,
        verifiedStatus: 'unknown',
      },
      template: null,
      credentials: [{ type: item.credentialType, issuerName: item.issuerName, vaultId }],
      sharedClaimNames: [],
      withheldOptionalClaimNames: [],
      sessionReference: null,
    });
  } catch {
    // refused (a name on the deny-list) or not writable: no entry
  }
}

/**
 * Restores every item with an offer in memory, one after the other (the caller has authenticated the holder ONCE for
 * the batch). Each goes through the normal receive path with its own NEW key. Per item restored or failed; a failed
 * one keeps its place: the next check fetches a fresh offer for a retry.
 */
export async function restoreRecovered(): Promise<void> {
  const record = state.record;
  if (!record || state.restoring || offers.size === 0) return;
  const controller = new AbortController();
  restoreController = controller;
  const batch = [...offers.entries()];
  set({
    restoring: true,
    results: Object.fromEntries(batch.map(([id]) => [id, { state: 'working' } as RestoreResult])),
  });
  let current = record;
  try {
    for (const [itemId, uri] of batch) {
      if (controller.signal.aborted) break;
      offers.delete(itemId); // a code is tried once; a retry gets a fresh one from the platform
      const parsed = await parseOffer(uri, { allowPrivateHttp: privateHttpOffersAllowed() });
      const result = parsed.ok
        ? await redeemOffer(parsed.offer, controller.signal)
        : ({ ok: false, reason: 'unsupported' } as const);
      if (!result.ok) {
        set({
          results: { ...state.results, [itemId]: { state: 'failed', reason: result.reason } },
          ready: readyIds(),
        });
        continue;
      }
      const item = current.items.find((i) => i.itemId === itemId);
      if (item) {
        current = {
          ...current,
          items: current.items.map((i) =>
            i.itemId === itemId
              ? { ...i, restored: true, caseStatus: 'completed', vaultId: result.received.vaultId }
              : i,
          ),
        };
        await save(current).catch(() => undefined);
        await recordRestored(item, result.received.vaultId, result.plan.issuerHost);
      }
      set({
        results: { ...state.results, [itemId]: { state: 'restored' } },
        ready: readyIds(),
      });
    }
  } finally {
    if (restoreController === controller) restoreController = null;
    const interrupted = controller.signal.aborted;
    set({
      restoring: false,
      results: Object.fromEntries(
        Object.entries(state.results).map(([id, r]) => [
          id,
          r.state === 'working'
            ? ({ state: 'failed', reason: interrupted ? 'interrupted' : 'failed' } as const)
            : r,
        ]),
      ),
    });
  }
}

/** Cancel (nothing restored) or Finish: closed on the platform, the key deleted. Returns a problem or null. */
export async function closeRecoveryRequest(): Promise<MailboxProblem | null> {
  const record = state.record;
  if (!record) return null;
  // an ended request has no key any more (ended() is the one way a request closes): nothing to close
  if (!record.kid || record.status !== 'open') return null;
  const result = await cancelRequest({ requestId: record.requestId, kid: record.kid });
  if (!result.ok && result.reason !== 'not-found') return result.reason;
  const status = result.ok ? (result.status === 'open' ? 'cancelled' : result.status) : 'expired';
  await ended(record, status);
  return null;
}

/** Removes an ended request (Done, or before starting a new one). */
export async function forgetRecoveryRequest(): Promise<void> {
  const record = state.record;
  if (record?.kid) await deleteKey(record.kid).catch(() => undefined);
  offers = new Map();
  await save(null);
  set({ ready: [], results: {}, problem: null });
}

/** On every lock: offers and a running restore are dropped (the record stays in the vault). */
export function dropRecoveryOffers(): void {
  restoreController?.abort();
  offers = new Map();
  if (state.ready.length > 0 || state.record) set({ ready: [], record: null, loaded: false });
}
