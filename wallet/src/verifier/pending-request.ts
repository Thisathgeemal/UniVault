/**
 * The verification request the holder is looking at, with its nonce: IN MEMORY ONLY. Never in route params,
 * AsyncStorage, the vault, logs or errors (test/verification-request.test.tsx searches for it). Forgotten on every lock
 * (PendingOfferLock), when the screen is left and when it is declined; whatever is still running is aborted.
 * Decline also tells the verifier (`access_denied`, OpenID4VP 1.0 §8.5) in the background: see declineRequest().
 * Share (sharePendingRequest(), after authenticate()) takes the request out of here at once, builds the presentation in
 * memory, sends it and drops it.
 */
import { decodeSdJwt } from '@univault/crypto-core';
import type { CredentialTypeKey } from '../credentials/types';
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
const listeners = new Set<() => void>();

function set(next: PendingRequest | null): void {
  if (next === pending) return;
  pending = next;
  for (const listener of [...listeners]) listener();
}

/** Fetches and checks the request of a scanned code; a running one is dropped. */
export function startRequest(next: RequestLink): void {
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
  clearPendingRequest();
  if (!declined) return Promise.resolve(false);
  const { responseUri, state } = declined;
  return sendDecline({ responseUri, state });
}

/** The credential the holder chose for one query of the request. */
export interface ShareChoice {
  queryId: string;
  credentialId: string;
}

export interface ShareSummary {
  outcome: ShareOutcome;
  /** The verifier's names, for "Shared with …". */
  verifierName: string;
  verifierNameSi: string | null;
}

/** The share record's result for an outcome. */
const RESULTS = {
  shared: 'shared',
  refused: 'failed',
  'not-sent': 'failed',
  unknown: 'unknown',
} as const;

/**
 * Shares the shown request: ONLY after authenticate() succeeded. The request leaves this module at once (a second tap,
 * a lock or leaving cannot send it twice). For each query, the chosen credential's claims of the verifier's preferred
 * set are disclosed (claimsToShare()), nothing else; the presentations are built and sent, then dropped. The outcome is
 * recorded in the History (claim names only). `offline`: the phone has no connection at all, so nothing is sent.
 * Never throws.
 */
export async function sharePendingRequest(
  choices: readonly ShareChoice[],
  { offline = false, now = Date.now }: { offline?: boolean; now?: () => number } = {},
): Promise<ShareSummary | null> {
  const request = pending?.phase === 'ready' ? pending.request : null;
  if (!request) return null;
  clearPendingRequest();
  const { identity } = request;
  const types: CredentialTypeKey[] = [];
  const names: string[] = [];
  let outcome: ShareOutcome;
  try {
    const presentations = new Map<string, string>();
    for (const query of request.queries) {
      const choice = choices.find((c) => c.queryId === query.id);
      const record = choice ? await vault.get(choice.credentialId) : null;
      if (!record) throw new Error('no credential');
      const { payload, disclosures } = await decodeSdJwt(record.sdJwt);
      const claimNames = claimsToShare(query, {
        disclosed: new Set(disclosures.map(({ name }) => name)),
        visible: new Set(Object.keys(payload)),
      });
      if (!claimNames) throw new Error('does not answer');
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
        }),
      );
    }
    outcome = offline ? 'not-sent' : await sendPresentation(request, vpTokenOf(presentations));
  } catch {
    outcome = 'not-sent'; // a key, the vault or crypto-core refused: nothing left the phone (no message: it could quote)
  } finally {
    for (const choice of choices) vault.forget(choice.credentialId);
  }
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
