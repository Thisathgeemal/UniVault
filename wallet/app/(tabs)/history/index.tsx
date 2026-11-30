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
import { useVaultHistory } from '../../../src/vault/use-vault';

/**
 * History tab root: the status changes of the holder's credentials (the encrypted index of the vault; only on
 * this phone), newest first. Development builds also show samples of what comes later (received, shared).
 */
export default function HistoryScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { data, reload } = useVaultHistory();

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
  if (data.value.length === 0 && !sampleDataEnabled()) {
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
