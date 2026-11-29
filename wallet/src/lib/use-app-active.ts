import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** True while the app is in the foreground and active (false: background, or iOS inactive). */
export function useAppActive(): boolean {
  const [active, setActive] = useState(true);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) =>
      setActive(next === 'active'),
    );
    return () => subscription.remove();
  }, []);
  return active;
}
