/**
 * The verification request the holder is looking at, with its nonce: IN MEMORY ONLY. Never in route params,
 * AsyncStorage, the vault, logs or errors (test/verification-request.test.tsx searches for it). Forgotten on every lock
 * (PendingOfferLock), when the screen is left and when it is declined; whatever is still running is aborted.
 */
import type { RequestLink } from './parse-request';
import {
  loadVerificationRequest,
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

/** For useSyncExternalStore. */
export function subscribePendingRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
