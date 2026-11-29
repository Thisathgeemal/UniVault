/**
 * Opens the credential vault exactly while the wallet is unlocked, and closes it on every lock
 * (onLock runs inside lock(), before anything is drawn), when setup is undone and when the app is
 * mounted anew. The only caller of openVault(). Rendered by the LockProvider BEFORE its children, so
 * the vault is open when their effects run.
 */
import { useEffect, useLayoutEffect } from 'react';
import { requiredArea } from '../onboarding/gate';
import { useSetup } from '../onboarding/SetupProvider';
import { closeVault, openVault } from './vault';

export function VaultLockBridge({
  locked,
  onLock,
}: {
  locked: boolean;
  onLock: (listener: () => void) => () => void;
}) {
  const { state } = useSetup();
  const open = !locked && requiredArea(state) === 'app';

  useLayoutEffect(() => {
    if (!open) return undefined;
    openVault();
    return closeVault;
  }, [open]);

  useEffect(() => onLock(closeVault), [onLock]);

  return null;
}
