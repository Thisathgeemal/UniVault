import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useAppActive } from './use-app-active';

const MINUTE = 60_000;

/**
 * The phone's time (ms) for "Checked 5 minutes ago" and the offline expiry rule: read when the screen
 * gets focus or the app comes back, and every minute while it is shown. Stops otherwise.
 */
export function useNow(): number {
  const active = useAppActive();
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(
    useCallback(() => {
      if (!active) return undefined;
      const tick = () => setNow(Date.now());
      tick();
      const timer = setInterval(tick, MINUTE);
      return () => clearInterval(timer);
    }, [active]),
  );
  return now;
}
