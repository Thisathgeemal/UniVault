import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useToast } from '../components/Toast';
import { statusSyncEnabled } from '../config/app-info';
import { useConnectivity } from '../lib/connectivity';
import { useLock } from '../security/app-lock';
import { announcing } from './announcing';
import { startStatusSync } from './sync';
import { useAnnounceChanges } from './use-announce';

/** Not while the notification shade or a system sheet is open ('inactive'): that is still the foreground. */
function useInForeground(): boolean {
  const [inForeground, setInForeground] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) =>
      setInForeground(next !== 'background'),
    );
    return () => subscription.remove();
  }, []);
  return inForeground;
}

/**
 * Runs the status sync while the wallet is unlocked, in the foreground and not offline: every time that becomes
 * true (app start and unlock, coming back, reconnecting) it starts with a pull. Rendered once, by the tabs.
 */
export function StatusSync() {
  const { locked, onLock } = useLock();
  const inForeground = useInForeground();
  const online = useConnectivity() !== 'offline';
  const toast = useToast();
  const announce = useAnnounceChanges();
  const run = statusSyncEnabled() && !locked && inForeground && online;

  useEffect(() => {
    if (!run) return undefined;
    const stop = startStatusSync(announce);
    const unsubscribe = onLock(stop); // at once, before anything is drawn
    return () => {
      unsubscribe();
      stop();
    };
  }, [run, announce, onLock]);

  // a toast names an organisation and a credential: not over the lock screen
  useEffect(
    () =>
      onLock(() => {
        toast.dismissSensitive();
        announcing.clear();
      }),
    [onLock, toast],
  );

  return null;
}
