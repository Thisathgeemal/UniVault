/**
 * Vault data for screens. Decrypted data lives in a screen's state only while the wallet is
 * unlocked: it is dropped on every lock (the screens stay mounted behind the lock screen) and read
 * again after the unlock and whenever the screen gets focus. A single credential is also dropped, here
 * and in the vault's cache, when its screen is left.
 */
import { decodeSdJwt, type DecodedSdJwt } from '@univault/crypto-core';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useSetup } from '../onboarding/SetupProvider';
import { useLock } from '../security/app-lock';
import { answers, type CredentialQuery } from '../verifier/dcql';
import type { VaultCredential, VaultSummary } from './record';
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

/** Whether the screen is shown, and how often its data was dropped (what is read across a drop is not shown). */
function createVisit() {
  let drops = 0;
  let shown = false;
  return {
    drops: () => drops,
    drop: () => void (drops += 1),
    isShown: () => shown,
    setShown: (value: boolean) => void (shown = value),
  };
}

type EffectHook = (effect: () => undefined | (() => void)) => void;

const useWhileMounted: EffectHook = (effect) => useEffect(effect, [effect]);

/**
 * Runs `load` while the wallet is unlocked, again whenever the screen gets focus (or, with
 * useWhileMounted, once while it is mounted). `load` must be stable.
 */
function useUnlocked<T>(
  load: () => Promise<T>,
  useWhileShown: EffectHook = useFocusEffect,
  /** Drop the data when the screen is left; must be stable. */
  onLeave?: () => void,
): { data: Loaded<T>; reload: () => Promise<void> } {
  const { locked, onLock } = useLock();
  const { reload: reloadApp } = useSetup();
  const [data, setData] = useState<Loaded<T>>(LOADING);
  const [visit] = useState(createVisit);

  const drop = useCallback(() => {
    visit.drop();
    setData(LOADING);
  }, [visit]);

  const read = useCallback(
    async (isCurrent: () => boolean) => {
      const started = visit.drops();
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
      if (isCurrent() && visit.drops() === started) setData(next);
      else onLeave?.(); // read for nobody
    },
    [load, reloadApp, visit, onLeave],
  );

  useWhileShown(
    useCallback(() => {
      if (locked) return undefined;
      let current = true;
      visit.setShown(true);
      void read(() => current);
      return () => {
        current = false;
        visit.setShown(false);
        if (!onLeave) return;
        drop();
        onLeave();
      };
    }, [locked, read, drop, onLeave, visit]),
  );

  useEffect(() => onLock(drop), [onLock, drop]);

  // a status changed (checked in the background, or told by the issuer): read again what is shown
  useEffect(
    () =>
      vault.onVaultChange((change) => {
        if (change === 'statuses' && visit.isShown()) void read(visit.isShown);
      }),
    [read, visit],
  );

  const reload = useCallback(() => read(visit.isShown), [read, visit]);
  return { data, reload };
}

export const useVaultList = () => useUnlocked(vault.list);

/** The History tab's entries: the status changes, newest first. */
export const useVaultHistory = () => useUnlocked(vault.history);

/** The verification history (Decision 090: shared, declined, not sent; claim names only), newest first. */
export const useVaultActivity = () => useUnlocked(vault.activity);

/** Settings → History: how long entries are kept. */
export const useHistoryRetention = () => useUnlocked(vault.historyRetention);

/** For a card that also works outside a navigator (Diagnostics). */
export const useVaultListWhileMounted = () => useUnlocked(vault.list, useWhileMounted);

export interface DecodedCredential {
  record: VaultCredential;
  decoded: Pick<DecodedSdJwt, 'header' | 'payload' | 'disclosures'>;
}

/** Decodes only: the signature was verified before the credential was stored. */
async function loadCredential(id: string): Promise<DecodedCredential | null> {
  const record = await vault.get(id);
  if (!record) return null;
  try {
    const { header, payload, disclosures } = await decodeSdJwt(record.sdJwt);
    return { record, decoded: { header, payload, disclosures } };
  } catch {
    throw new VaultRecordUnreadable(); // the decoder's message could quote the credential
  }
}

/** One credential, only while its screen is shown. */
export function useVaultRecord(id: string) {
  const load = useCallback(() => loadCredential(id), [id]);
  const onLeave = useCallback(() => vault.forget(id), [id]);
  return useUnlocked(load, useFocusEffect, onLeave);
}

/** A credential that answers one query of a verification request. */
export interface VaultMatch {
  id: string;
  queryId: string;
  summary: VaultSummary;
}

/**
 * Decrypts the credentials of the types asked for, one after the other, looks at the NAMES of their claims and forgets
 * them: no value is kept. One that cannot be read is left out (the Credentials tab says so).
 */
async function loadMatches(queries: readonly CredentialQuery[]): Promise<VaultMatch[]> {
  const matches: VaultMatch[] = [];
  for (const item of await vault.list()) {
    if (item.state !== 'readable') continue;
    const { id, summary } = item;
    const asked = queries.filter((query) => query.types.includes(summary.credentialType));
    if (asked.length === 0) continue;
    try {
      const credential = await loadCredential(id);
      if (!credential) continue;
      const { payload, disclosures } = credential.decoded;
      const claims = new Set([...disclosures.map(({ name }) => name), ...Object.keys(payload)]);
      for (const query of asked) {
        if (answers(query, { vct: payload.vct, claims }))
          matches.push({ id, queryId: query.id, summary });
      }
    } catch (error) {
      if (!(error instanceof VaultRecordUnreadable)) throw error;
    } finally {
      vault.forget(id);
    }
  }
  return matches;
}

/** Which credentials could answer a request, while its screen is shown. `queries` must be stable. */
export function useVaultMatches(queries: readonly CredentialQuery[]) {
  const load = useCallback(() => loadMatches(queries), [queries]);
  return useUnlocked(load);
}
