/**
 * Keeps the statuses up to date while the wallet is unlocked, in the foreground and online
 * (src/status/StatusSync.tsx starts and stops it): a pull at the start, then one live channel per issuer that
 * holds credentials. Push triggers pull: what a channel says is only "ask".
 */
import { abortRefreshes, refreshStatuses } from '../credentials/refresh-statuses';
import type { StatusChange } from '../vault/record';
import * as vault from '../vault/vault';
import type { StatusTarget } from '../vault/vault';
import { announcing } from './announcing';
import { openLiveChannel, type LiveChannel } from './live-channel';
import { isCredentialId } from './status-client';

/** No notification can come for these any more: there is nothing to listen for. */
const isFinal = ({ status }: StatusTarget) =>
  status?.value === 'revoked' || status?.value === 'superseded';

/** `announce`: tells the holder now (a toast). Returns the function that stops everything at once. */
export function startStatusSync(announce: (changes: readonly StatusChange[]) => void): () => void {
  let stopped = false;
  const channels = new Map<string, { key: string; channel: LiveChannel }>();

  const opened = (issuerId: string, targets: readonly StatusTarget[]): LiveChannel =>
    openLiveChannel({
      issuerId,
      credentials: targets,
      // what happened before the subscription; the banner tells the holder
      onSubscribed: () => void refreshStatuses(targets.map(({ id }) => id)),
      onChanged: (credentialId) => {
        const ids = targets.flatMap((t) => (t.credentialId === credentialId ? [t.id] : []));
        void refreshStatuses(ids, { onChanges: announcing.add }).then(({ changes }) => {
          if (!stopped) announce(changes);
          else changes.forEach(({ id }) => announcing.remove(id)); // the banner's
        });
      },
    });

  /** Opens and closes channels until they are those of the vault's credentials. */
  const reconcile = async () => {
    const targets = await vault.statusTargets().catch(() => null);
    if (stopped || targets === null) return;
    const issuers = new Map<string, StatusTarget[]>();
    for (const target of targets) {
      if (isFinal(target) || !isCredentialId(target.credentialId)) continue;
      issuers.set(target.issuerId, [...(issuers.get(target.issuerId) ?? []), target]);
    }
    for (const [issuerId, { key, channel }] of channels) {
      if (keyOf(issuers.get(issuerId) ?? []) === key) continue;
      channel.close();
      channels.delete(issuerId);
    }
    for (const [issuerId, list] of issuers) {
      if (channels.has(issuerId)) continue;
      channels.set(issuerId, { key: keyOf(list), channel: opened(issuerId, list) });
    }
  };

  let turn = Promise.resolve();
  const next = () => {
    turn = turn.then(reconcile);
  };
  const unsubscribe = vault.onVaultChange((change) => {
    if (change === 'credentials') next(); // received or removed
  });
  void refreshStatuses();
  next();

  return () => {
    if (stopped) return;
    stopped = true;
    unsubscribe();
    for (const { channel } of channels.values()) channel.close();
    channels.clear();
    abortRefreshes();
  };
}

const keyOf = (targets: readonly StatusTarget[]): string =>
  targets
    .map(({ id }) => id)
    .sort()
    .join();
