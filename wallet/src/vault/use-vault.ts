/**
 * Vault data for screens. Decrypted data lives in a screen's state only while the wallet is
 * unlocked: it is dropped on every lock (the screens stay mounted behind the lock screen) and read
 * again after the unlock and whenever the screen gets focus.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useSetup } from '../onboarding/SetupProvider';
import { useLock } from '../security/app-lock';
import type { VaultCredential } from './record';
import {
  VaultKeyMissing,
  VaultLockedError,
  VaultRecordUnreadable,
  VaultRolledBack,
} from './errors';
import * as vault from './vault';

export type Loaded<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T }
  | { state: 'unreadable' }
  | { state: 'failed' };

const LOADING = { state: 'loading' } as const;

type EffectHook = (effect: () => undefined | (() => void)) => void;

const useWhileMounted: EffectHook = (effect) => useEffect(effect, [effect]);

/**
 * Runs `load` while the wallet is unlocked, again whenever the screen gets focus (or, with
 * useWhileMounted, once while it is mounted). `load` must be stable.
 */
function useUnlocked<T>(
  load: () => Promise<T>,
  useWhileShown: EffectHook = useFocusEffect,
): { data: Loaded<T>; reload: () => Promise<void> } {
  const { locked, onLock } = useLock();
  const { reload: reloadApp } = useSetup();
  const [data, setData] = useState<Loaded<T>>(LOADING);

  const read = useCallback(
    async (isCurrent: () => boolean) => {
      let next: Loaded<T>;
      try {
        next = { state: 'ready', value: await load() };
      } catch (error) {
        if (error instanceof VaultLockedError) return; // read again after the unlock
        if (error instanceof VaultKeyMissing) {
          reloadApp(); // the start-up check finds the same: Recovery
          return;
        }
        if (error instanceof VaultRolledBack) {
          reloadApp('damaged'); // only visible once decrypted, so the start-up check cannot find it
          return;
        }
        next = { state: error instanceof VaultRecordUnreadable ? 'unreadable' : 'failed' };
      }
      if (isCurrent()) setData(next);
    },
    [load, reloadApp],
  );

  useWhileShown(
    useCallback(() => {
      if (locked) return undefined;
      let current = true;
      void read(() => current);
      return () => {
        current = false;
      };
    }, [locked, read]),
  );

  useEffect(() => onLock(() => setData(LOADING)), [onLock]);

  const reload = useCallback(() => read(() => true), [read]);
  return { data, reload };
}

export const useVaultList = () => useUnlocked(vault.list);

/** For a card that also works outside a navigator (Diagnostics). */
export const useVaultListWhileMounted = () => useUnlocked(vault.list, useWhileMounted);

export function useVaultRecord(id: string) {
  const load = useCallback((): Promise<VaultCredential | null> => vault.get(id), [id]);
  return useUnlocked(load).data;
}
