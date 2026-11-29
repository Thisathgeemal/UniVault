import { useEffect } from 'react';
import { clearPendingOffer } from './pending-offer';

/** In the LockProvider: forgets the pending offer on every lock and when the app is mounted anew. */
export function PendingOfferLock({ onLock }: { onLock: (listener: () => void) => () => void }) {
  useEffect(() => {
    const unsubscribe = onLock(clearPendingOffer);
    return () => {
      unsubscribe();
      clearPendingOffer();
    };
  }, [onLock]);
  return null;
}
