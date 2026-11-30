import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  AppText,
  Card,
  EmptyState,
  ErrorState,
  ListItem,
  LoadingState,
  Screen,
  StatusBadge,
} from '../../../src/components';
import { displayStatus } from '../../../src/credentials/status';
import { formatDate } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/use-now';
import { ROUTES } from '../../../src/navigation/routes';
import { useVaultRecord } from '../../../src/vault/use-vault';

/** Credential detail from the vault (claims and sharing come with later tasks). */
export default function CredentialDetailScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useVaultRecord(String(id));
  const now = useNow();
  const backToList = () => router.dismissTo(ROUTES.credentials);

  if (data.state === 'loading') {
    return (
      <Screen testID="credential-detail-screen">
        <LoadingState testID="credential-detail-loading" />
      </Screen>
    );
  }

  if (data.state !== 'ready') {
    return (
      <Screen testID="credential-detail-screen">
        <ErrorState
          title={t('credentials.unreadable.title')}
          message={t(
            data.state === 'unreadable'
              ? 'credentials.unreadable.message'
              : 'credentials.loadFailed',
          )}
          onRetry={backToList}
          retryLabel={t('credentials.backToList')}
          testID="credential-detail-unreadable"
        />
      </Screen>
    );
  }

  const record = data.value;
  if (!record) {
    return (
      <Screen testID="credential-detail-screen">
        <EmptyState
          icon="document-outline"
          title={t('credentials.notFoundTitle')}
          message={t('credentials.notFoundMessage')}
          action={{ label: t('credentials.backToList'), onPress: backToList }}
        />
      </Screen>
    );
  }

  return (
    <Screen testID="credential-detail-screen" title={t(`credentialTypes.${record.credentialType}`)}>
      <StatusBadge status={displayStatus(record, now)} />
      <Card>
        <ListItem label={t('credentials.fields.issuer')} title={record.issuer.name} />
        <ListItem label={t('credentials.fields.holder')} title={record.holderDisplayName} />
        <ListItem
          label={t('credentials.fields.expires')}
          title={formatDate(record.expiresAt, i18n.language)}
        />
      </Card>
      <AppText tone="muted">{t('credentials.detailPlaceholder')}</AppText>
    </Screen>
  );
}
