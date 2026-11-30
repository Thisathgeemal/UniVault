/**
 * THE way to remove a credential (a sensitive action, CLAUDE.md): after the holder confirmed the dialog,
 * authenticate(), then the vault record and its holder key. The only caller of vault.remove() outside
 * the developer tools (a test checks it).
 */
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../components/Toast';
import { delay } from '../lib/timing';
import { useLock } from '../security/app-lock';
import { useAuthenticate } from '../security/authenticate';
import * as vault from '../vault/vault';

/** The confirmation dialog (a Modal) fades out first: iOS shows no second Modal, the PIN prompt, over it. */
export const DIALOG_CLOSE_MS = 400;

/** cancelled: not authenticated, or the wallet was locked meanwhile; nothing was deleted. */
export type RemoveResult = 'removed' | 'cancelled' | 'failed';

/** Call with the dialog already closed. A failed deletion is said in a toast. */
export function useRemoveCredential(): (id: string) => Promise<RemoveResult> {
  const { t } = useTranslation();
  const toast = useToast();
  const authenticate = useAuthenticate();
  const { onLock } = useLock();

  return useCallback(
    async (id: string) => {
      let locked = false;
      const unsubscribe = onLock(() => {
        locked = true;
      });
      try {
        await delay(DIALOG_CLOSE_MS);
        if (locked) return 'cancelled';
        const result = await authenticate({ reason: t('detail.remove') });
        if (!result.ok || locked) return 'cancelled';
        await vault.remove(id);
        return 'removed';
      } catch {
        toast.show({ message: t('credentials.unreadable.removeFailed'), tone: 'danger' });
        return 'failed';
      } finally {
        unsubscribe();
      }
    },
    [authenticate, onLock, t, toast],
  );
}
