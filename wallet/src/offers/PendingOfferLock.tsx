import { useEffect } from 'react';
import { clearPendingOffer } from './pending-offer';
import { abortReceiving, endReceiving } from './receive-flow';

/**
 * In the LockProvider: forgets the pending offer and stops receiving a credential on every lock and when
 * the app is mounted anew.
 */
export function PendingOfferLock({ onLock }: { onLock: (listener: () => void) => () => void }) {
  useEffect(() => {
    const unsubscribe = onLock(() => {
      clearPendingOffer();
      abortReceiving();
    });
    return () => {
      unsubscribe();
      clearPendingOffer();
      endReceiving();
    };
  }, [onLock]);
  return null;
}
