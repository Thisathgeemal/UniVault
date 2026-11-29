/**
 * The offer between scanning and receiving, with its one-time pre-authorised code: IN MEMORY ONLY.
 * Never in route params, AsyncStorage, the vault, logs or errors (docs/security/offer-scanning.md;
 * test/offer-screens.test.tsx searches for it). Cleared on every lock (PendingOfferLock), when the
 * summary is left without continuing, and when the receive flow takes it.
 */
import type { CredentialOffer } from './parse-offer';

let pending: CredentialOffer | null = null;
const listeners = new Set<() => void>();

function set(next: CredentialOffer | null): void {
  if (next === pending) return;
  pending = next;
  for (const listener of [...listeners]) listener();
}

export const setPendingOffer = (offer: CredentialOffer): void => set(offer);
export const getPendingOffer = (): CredentialOffer | null => pending;
export const clearPendingOffer = (): void => set(null);

/** Hands the offer over (to the receive flow) and forgets it. */
export function takePendingOffer(): CredentialOffer | null {
  const offer = pending;
  set(null);
  return offer;
}

/** For useSyncExternalStore. */
export function subscribePendingOffer(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
