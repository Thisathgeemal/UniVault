import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../components/Toast';
import type { RefreshResult } from '../credentials/refresh-statuses';
import { ROUTES } from '../navigation/routes';
import type { StatusChange } from '../vault/record';
import * as vault from '../vault/vault';
import { announcing, isNews } from './announcing';

/**
 * Tells the holder at once, by toast, about changes that were just found: the issuer's live message, or a check
 * the holder asked for. The words come from the refreshed status. A toast that was shown is no news any more.
 */
export function useAnnounceChanges(): (changes: readonly StatusChange[]) => void {
  const { t } = useTranslation();
  const toast = useToast();
  const router = useRouter();
  return useCallback(
    (changes) => {
      for (const change of changes) {
        if (!isNews(change)) {
          announcing.remove(change.id);
          continue;
        }
        toast.show({
          message: t(`sync.toast.${change.status === 'revoked' ? 'revoked' : 'replaced'}`, {
            type: t(`credentialTypes.${change.credentialType}`),
            organisation: change.issuerName,
          }),
          sensitive: true,
          action: {
            label: t('sync.view'),
            onPress: () => router.navigate(ROUTES.credential(change.credential)),
          },
          onShown: () => {
            void vault
              .markSeen([change.id])
              .catch(() => undefined) // locked: the banner tells it next time
              .then(() => announcing.remove(change.id));
          },
        });
      }
    },
    [router, t, toast],
  );
}

/** After a check the holder asked for: the changes, or that it did not work. */
export function useReportRefresh(): (result: RefreshResult) => void {
  const { t } = useTranslation();
  const toast = useToast();
  const announce = useAnnounceChanges();
  return useCallback(
    ({ changes, problems }) => {
      announce(changes);
      // stopped: the wallet was locked, there is nobody to tell
      if (problems.some((problem) => problem !== 'stopped')) {
        toast.show({ message: t('sync.failed'), tone: 'danger' });
      }
    },
    [announce, t, toast],
  );
}
