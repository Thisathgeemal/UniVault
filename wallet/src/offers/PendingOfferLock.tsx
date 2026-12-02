import { useEffect } from 'react';
import { clearPendingRequest } from '../verifier/pending-request';
import { clearPendingOffer } from './pending-offer';
import { abortReceiving, endReceiving } from './receive-flow';

/**
 * In the LockProvider: forgets the pending offer and the verification request, and stops receiving a credential on every lock and when
 * the app is mounted anew.
 */
export function PendingOfferLock({ onLock }: { onLock: (listener: () => void) => () => void }) {
  useEffect(() => {
    const unsubscribe = onLock(() => {
      clearPendingOffer();
      clearPendingRequest();
      abortReceiving();
    });
    return () => {
      unsubscribe();
      clearPendingOffer();
      clearPendingRequest();
      endReceiving();
    };
  }, [onLock]);
  return null;
}
