/**
 * The automatic recovery check (Decision 091; mobile-wallet.md §33): whenever the wallet becomes unlocked, in the
 * foreground and online (app start, unlock, coming back), the kept request is read and checked ONCE, respecting the
 * pause after failures. No timer, no background loop. Rendered once, by the tabs layout, next to StatusSync.
 *
 * It also opens the recovery screen once after setup when the holder chose "Restoring after losing a phone?" in
 * onboarding (the preference `univault.recoveryIntent`, removed when read).
 */
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useConnectivity } from '../lib/connectivity';
import { takeRecoveryIntent } from '../lib/preferences';
import { ROUTES } from '../navigation/routes';
import { useLock } from '../security/app-lock';
import { checkRecovery, loadRecovery } from './recovery';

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

export function RecoveryCheck() {
  const { locked } = useLock();
  const inForeground = useInForeground();
  const online = useConnectivity() !== 'offline';
  const router = useRouter();
  const run = !locked && inForeground;

  useEffect(() => {
    if (!run) return;
    let cancelled = false;
    void (async () => {
      if (await takeRecoveryIntent()) {
        if (!cancelled) router.push(ROUTES.recovery);
        return;
      }
      await loadRecovery();
      if (!cancelled && online) await checkRecovery();
    })();
    return () => {
      cancelled = true;
    };
  }, [run, online, router]);

  return null;
}
