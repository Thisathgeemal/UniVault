import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  AppText,
  Card,
  EmptyState,
  ErrorState,
  ListItem,
  LoadingState,
  Screen,
} from '../../../src/components';
import { sampleDataEnabled } from '../../../src/config/app-info';
import { STATUS_PRESENTATION, walletStatusFromBackend } from '../../../src/credentials/status';
import { SAMPLE_HISTORY } from '../../../src/fixtures/sample-data';
import { formatDate, formatDateTime } from '../../../src/lib/format';
import { ROUTES } from '../../../src/navigation/routes';
import type { ShareRecord } from '../../../src/vault/record';
import { useVaultHistory, useVaultShares } from '../../../src/vault/use-vault';

/**
 * History tab root: what the holder shared with verifiers (claim NAMES only) and the status changes of their credentials
 * (the encrypted index of the vault; only on this phone), newest first. Development builds also show samples.
 */
export default function HistoryScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { data, reload } = useVaultHistory();
  const { data: shareData } = useVaultShares();
  const shares = shareData.state === 'ready' ? shareData.value : [];

  if (data.state === 'loading') {
    return (
      <Screen testID="history-screen">
        <LoadingState testID="history-loading" />
      </Screen>
    );
  }
  if (data.state !== 'ready') {
    return (
      <Screen testID="history-screen">
        <ErrorState
          message={t('history.loadFailed')}
          onRetry={() => void reload()}
          testID="history-failed"
        />
      </Screen>
    );
  }
  if (data.value.length === 0 && shares.length === 0 && !sampleDataEnabled()) {
    return (
      <Screen testID="history-screen">
        <EmptyState
          icon="time-outline"
          title={t('history.emptyTitle')}
          message={t('history.emptyMessage')}
        />
      </Screen>
    );
  }

  return (
    <Screen testID="history-screen">
      {shares.length > 0 ? (
        <Card testID="history-shares">
          {shares.map((share) => (
            <ShareItem
              key={share.id}
              share={share}
              onPress={() => router.push(ROUTES.historyEntry(share.id))}
            />
          ))}
        </Card>
      ) : null}
      {data.value.length > 0 ? (
        <Card testID="history-changes">
          {data.value.map((change) => {
            const status = walletStatusFromBackend(change.status);
            return (
              <ListItem
                key={change.id}
                testID={`history-${change.id}`}
                icon={STATUS_PRESENTATION[status].icon}
                title={t('history.statusChange', { status: t(`status.${status}`) })}
                subtitle={t('history.changeSubtitle', {
                  type: t(`credentialTypes.${change.credentialType}`),
                  organisation: change.issuerName,
                  time: formatDateTime(change.at, i18n.language),
                })}
                onPress={() => router.push(ROUTES.historyEntry(change.id))}
              />
            );
          })}
        </Card>
      ) : null}
      {sampleDataEnabled() ? (
        <>
          <AppText tone="muted">{t('sampleData.notice')}</AppText>
          <Card>
            {SAMPLE_HISTORY.map((entry) => (
              <ListItem
                key={entry.id}
                testID={`history-${entry.id}`}
                icon={entry.kind === 'shared' ? 'share-outline' : 'download-outline'}
                title={t(`history.kinds.${entry.kind}`)}
                subtitle={t('history.entrySubtitle', {
                  party: entry.party,
                  date: formatDate(entry.at, i18n.language),
                })}
                onPress={() => router.push(ROUTES.historyEntry(entry.id))}
              />
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

const SHARE_ICONS = {
  accepted: 'checkmark-circle-outline',
  rejected: 'alert-circle-outline',
  shared: 'share-outline',
  failed: 'close-circle-outline',
  unknown: 'help-circle-outline',
} as const;

/** A sharing: with whom, which credential, when. Never a value (there is none to show). */
function ShareItem({ share, onPress }: { share: ShareRecord; onPress: () => void }) {
  const { t, i18n } = useTranslation();
  const verifier =
    i18n.language === 'si' && share.verifierNameSi ? share.verifierNameSi : share.verifierName;
  return (
    <ListItem
      testID={`history-${share.id}`}
      icon={SHARE_ICONS[share.result]}
      title={t(`history.shares.${share.result}`, { verifier })}
      subtitle={t('history.shares.subtitle', {
        type: share.credentialTypes.map((type) => t(`credentialTypes.${type}`)).join(', '),
        time: formatDateTime(share.at, i18n.language),
      })}
      onPress={onPress}
    />
  );
}
