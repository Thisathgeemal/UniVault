/**
 * The verification request the holder is looking at, with its nonce: IN MEMORY ONLY. Never in route params,
 * AsyncStorage, the vault, logs or errors (test/verification-request.test.tsx searches for it). Forgotten on every lock
 * (PendingOfferLock), when the screen is left and when it is declined; whatever is still running is aborted.
 * Decline also tells the verifier (`access_denied`, OpenID4VP 1.0 §8.5) in the background: see declineRequest().
 * Share (sharePendingRequest(), with the AuthProof of authenticateForShare()) takes the request out of here at once,
 * builds the presentation in memory, sends it and drops it.
 */
import { decodeSdJwt } from '@univault/crypto-core';
import { displayStatus, USABLE_STATUSES } from '../credentials/status';
import { perfAbandon, perfFinish, perfMark, perfStart } from '../perf/perf-log';
import type { CredentialTypeKey } from '../credentials/types';
import { checkAuthProof, endAuthProof, type AuthProof } from '../security/auth-proof';
import * as vault from '../vault/vault';
import type { RequestLink } from './parse-request';
import {
  buildPresentation,
  claimsToShare,
  sendPresentation,
  vpTokenOf,
  type ShareOutcome,
} from './share';
import {
  loadVerificationRequest,
  sendDecline,
  type RequestCheck,
  type RequestProblem,
  type VerificationRequest,
} from './verification-request';

export type PendingRequest =
  | { phase: 'checking' }
  /** `check` is for the Details of development builds only. */
  | { phase: 'problem'; problem: RequestProblem; check: RequestCheck }
  | { phase: 'ready'; request: VerificationRequest };

/**
 * A request counts as expired this long before its end (counted from the fetch with its own lifetime): an answer sent
 * in the last seconds would reach the verifier after its session ended. Expired: Continue and Share are off and nothing
 * is sent, not even a Decline.
 */
export const REQUEST_EXPIRY_MARGIN_MS = 5_000;

let pending: PendingRequest | null = null;
let link: RequestLink | null = null;
let running: AbortController | null = null;
/** Counts every replacement or clearing of the request, so a share can tell whether it may put its request back. */
let epoch = 0;
const listeners = new Set<() => void>();

function set(next: PendingRequest | null): void {
  if (next === pending) return;
  pending = next;
  for (const listener of [...listeners]) listener();
}

/** Fetches and checks the request of a scanned code; a running one is dropped. */
export function startRequest(next: RequestLink): void {
  perfStart(); // NFR-07 P1 starts (dev builds, memory only; Decision 067)
  epoch += 1;
  running?.abort();
  const controller = new AbortController();
  running = controller;
  link = next;
  set({ phase: 'checking' });
  void loadVerificationRequest(next, { signal: controller.signal }).then((result) => {
    if (controller.signal.aborted) return; // left, declined or locked meanwhile
    set(
      result.ok
        ? { phase: 'ready', request: result.request }
        : { phase: 'problem', problem: result.problem, check: result.check },
    );
  });
}

/**
 * A request was scanned but the wallet has no platform to check it against (the classifier's wallet_not_configured):
 * the request screen says so, with the failed check for development builds. Nothing is fetched.
 */
export function showNotConfigured(): void {
  epoch += 1;
  running?.abort();
  running = null;
  link = null;
  set({ phase: 'problem', problem: 'not-configured', check: 'wallet-api-base-url' });
}

/** After a problem of the network. */
export function retryRequest(): void {
  if (link) startRequest(link);
}

export const getPendingRequest = (): PendingRequest | null => pending;

export function clearPendingRequest(): void {
  epoch += 1;
  running?.abort();
  running = null;
  link = null;
  set(null);
}

/**
 * Decline: the request is forgotten AT ONCE (the holder can leave), and the verifier is told `access_denied` with the
 * request's state in the background. A failure of the network changes nothing for the holder (the verifier's session
 * then expires). Without a request that was shown, nothing is sent. Resolves when the attempt is over (for tests).
 */
export function declineRequest(): Promise<boolean> {
  const declined = pending?.phase === 'ready' ? pending.request : null;
  perfAbandon();
  clearPendingRequest();
  if (!declined) return Promise.resolve(false);
  const { responseUri, state } = declined;
  return sendDecline({ responseUri, state });
}

/** The credential the holder chose for one query of the request, and the optional claims turned on (default none). */
export interface ShareChoice {
  queryId: string;
  credentialId: string;
  /** Names of optional claims the holder turned on (Decision 047); required ones are always shared. */
  optional?: readonly string[];
}

/**
 * `mismatch`: the chosen claims are not one of the query's claim sets (cannot happen with the sets dcql.ts accepts):
 * nothing was built, signed or sent.
 */
export type ShareResult = ShareOutcome | 'mismatch';

/**
 * A chosen credential is no longer usable (revoked, replaced, expired or deleted since the consent showed it): nothing
 * was built, signed or sent, no History entry; the request is back in memory (unless it was forgotten meanwhile) and
 * the consent asks for another choice. `gone` = the vault ids of those credentials.
 */
export interface CredentialsGone {
  gone: readonly string[];
}

export interface ShareSummary {
  outcome: ShareResult;
  /** The verifier's names, for "Shared with …". */
  verifierName: string;
  verifierNameSi: string | null;
}

/** The share record's result for an outcome. */
const RESULTS = {
  accepted: 'accepted',
  rejected: 'rejected',
  shared: 'shared',
  refused: 'failed',
  'not-sent': 'failed',
  mismatch: 'failed',
  unknown: 'unknown',
} as const;

class Mismatch extends Error {}

/** Thrown inside sharePendingRequest(): a chosen credential cannot be shared any more. */
class Gone extends Error {
  constructor(readonly ids: readonly string[]) {
    super('credential no longer usable');
  }
}

/**
 * Shares the shown request: ONLY with the AuthProof that authenticateForShare() made for THIS request (Decision 048):
 * a proof for another nonce, expired or used is refused before anything happens (null; the request stays, nothing is
 * read, built or sent), and the proof is ended when the share ends, however it ends. The request leaves this module at
 * once (a second tap, a lock or leaving cannot send it twice). For each query, the chosen credential's required claims and the optional ones
 * the holder turned on are disclosed (claimsToShare()), nothing else. Every query's claims are checked against its claim
 * sets BEFORE anything is signed (`mismatch`: nothing built or sent); then the presentations are built and sent, then
 * dropped. The outcome is recorded in the History (the names of the claims actually shared only). `offline`: the phone has no connection at all, so nothing is sent.
 * The status of every chosen credential is checked again right before anything is signed (the live channel may have
 * revoked one while the holder was confirming): one that is no longer usable gives `CredentialsGone`.
 * Never throws.
 */
export async function sharePendingRequest(
  proof: AuthProof,
  choices: readonly ShareChoice[],
  { offline = false, now = Date.now }: { offline?: boolean; now?: () => number } = {},
): Promise<ShareSummary | CredentialsGone | null> {
  const request = pending?.phase === 'ready' ? pending.request : null;
  if (!request || checkAuthProof(proof, request.nonce, now()) !== null) {
    endAuthProof(proof);
    return null;
  }
  clearPendingRequest();
  const cleared = epoch;
  const { identity } = request;
  const types: CredentialTypeKey[] = [];
  const names: string[] = [];
  let outcome: ShareResult;
  let gone: readonly string[] | null = null;
  try {
    // 1. what each query gets, all checked before anything is signed
    const planned = [];
    const missing: string[] = [];
    for (const query of request.queries) {
      const choice = choices.find((c) => c.queryId === query.id);
      if (!choice) throw new Error('no credential');
      const record = await vault.get(choice.credentialId);
      // deleted, or no longer valid: checked again here, just before signing
      if (!record || !USABLE_STATUSES.includes(displayStatus(record, now()))) {
        missing.push(choice.credentialId);
        continue;
      }
      const { payload, disclosures } = await decodeSdJwt(record.sdJwt);
      const claimNames = claimsToShare(
        query,
        {
          disclosed: new Set(disclosures.map(({ name }) => name)),
          visible: new Set(Object.keys(payload)),
        },
        new Set(choice.optional ?? []),
      );
      if (!claimNames) throw new Mismatch();
      planned.push({ query, record, claimNames });
    }
    if (missing.length > 0) throw new Gone(missing);
    // 2. built, then sent
    const presentations = new Map<string, string>();
    perfMark('buildStart'); // NFR-07 P3
    for (const { query, record, claimNames } of planned) {
      types.push(record.credentialType);
      names.push(...claimNames);
      presentations.set(
        query.id,
        await buildPresentation({
          sdJwt: record.sdJwt,
          holderKid: record.holderKid,
          claimNames,
          clientId: request.clientId,
          nonce: request.nonce,
          now: now(),
          proof,
        }),
      );
    }
    perfMark('buildEnd');
    if (offline) outcome = 'not-sent';
    else {
      perfMark('postStart'); // NFR-07 P4: the POST until the verifier's answer is read
      outcome = await sendPresentation(request, vpTokenOf(presentations));
      perfMark('postEnd');
    }
  } catch (error) {
    if (error instanceof Gone) {
      // nothing built or sent (the proof is ended below); back on the consent unless a lock or leaving forgot it
      if (epoch === cleared) set({ phase: 'ready', request });
      gone = error.ids;
    }
    // a key, the vault or crypto-core refused: nothing left the phone (no message: it could quote)
    outcome = error instanceof Mismatch ? 'mismatch' : 'not-sent';
    names.length = 0; // nothing was shared
  } finally {
    endAuthProof(proof); // single use: nothing left of it for another share
    for (const choice of choices) vault.forget(choice.credentialId);
  }
  if (gone) return { gone };
  // NFR-07 (dev builds, only if the log is on): durations, the template and the type, never anything of the request
  void perfFinish({
    outcome,
    templateId: request.purpose?.templateId ?? null,
    templateVersion: request.purpose?.version ?? null,
    credentialType: types[0] ?? null,
  });
  try {
    await vault.recordShare({
      verifierName: identity.displayName,
      verifierNameSi: identity.displayNameSi,
      at: new Date(now()).toISOString(),
      credentialTypes:
        types.length > 0 ? types : request.queries.flatMap((q) => q.types.slice(0, 1)),
      claimNames: [...new Set(names)],
      result: RESULTS[outcome],
    });
  } catch {
    // locked meanwhile: the entry is lost, the outcome is still shown
  }
  return { outcome, verifierName: identity.displayName, verifierNameSi: identity.displayNameSi };
}

/** For useSyncExternalStore. */
export function subscribePendingRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
