/**
 * The verification request the holder is looking at, with its nonce: IN MEMORY ONLY. Never in route params,
 * AsyncStorage, the vault, logs or errors (test/verification-request.test.tsx searches for it). Forgotten on every lock
 * (PendingOfferLock), when the screen is left and when it is declined; whatever is still running is aborted.
 * Decline also tells the verifier (`access_denied`, OpenID4VP 1.0 §8.5) in the background: see declineRequest().
 */
import type { RequestLink } from './parse-request';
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

/** For useSyncExternalStore. */
export function subscribePendingRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
