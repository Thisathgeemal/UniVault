import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  AppText,
  Button,
  Card,
  EmptyState,
  ListItem,
  LoadingState,
  Screen,
} from '../../../src/components';
import { sampleDataEnabled } from '../../../src/config/app-info';
import { claimLabel } from '../../../src/credentials/claim-labels';
import { walletStatusFromBackend } from '../../../src/credentials/status';
import { isLanguage } from '../../../src/i18n';
import { findSampleCredential, findSampleHistoryEntry } from '../../../src/fixtures/sample-data';
import { formatDate, formatDateTime } from '../../../src/lib/format';
import { ROUTES } from '../../../src/navigation/routes';
import type { ShareRecord, StatusChange } from '../../../src/vault/record';
import { useVaultHistory, useVaultShares } from '../../../src/vault/use-vault';

/** One history entry: a sharing or a status change (from the vault), or in development builds a sample. */
export default function HistoryEntryScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useVaultHistory();
  const { data: shareData } = useVaultShares();
  const sample =
    sampleDataEnabled() && typeof id === 'string' ? findSampleHistoryEntry(id) : undefined;

  const share =
    shareData.state === 'ready' ? shareData.value.find((entry) => entry.id === id) : undefined;
  if (share) return <ShareEntry share={share} />;
  if (!sample && (data.state === 'loading' || shareData.state === 'loading')) {
    return (
      <Screen testID="history-detail-screen">
        <LoadingState testID="history-detail-loading" />
      </Screen>
    );
  }
  const change = data.state === 'ready' ? data.value.find((entry) => entry.id === id) : undefined;
  if (change) return <ChangeEntry change={change} />;

  if (!sample) {
    return (
      <Screen testID="history-detail-screen">
        <EmptyState
          icon="document-outline"
          title={t('history.notFoundTitle')}
          message={t('history.notFoundMessage')}
          action={{
            label: t('history.backToList'),
            onPress: () => router.dismissTo(ROUTES.history),
          }}
        />
      </Screen>
    );
  }

  const credential = findSampleCredential(sample.credentialId);
  return (
    <Screen testID="history-detail-screen" title={t(`history.kinds.${sample.kind}`)}>
      <Card>
        <ListItem label={t('history.fields.with')} title={sample.party} />
        <ListItem label={t('history.fields.when')} title={formatDate(sample.at, i18n.language)} />
        {credential ? (
          <ListItem
            label={t('history.fields.credential')}
            title={t(`credentialTypes.${credential.type}`)}
          />
        ) : null}
      </Card>
      <AppText tone="muted">{t('history.detailPlaceholder')}</AppText>
    </Screen>
  );
}

function ChangeEntry({ change }: { change: StatusChange }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const status = walletStatusFromBackend(change.status);
  return (
    <Screen testID="history-detail-screen">
      <Card testID="history-change">
        <ListItem
          label={t('history.fields.credential')}
          title={t(`credentialTypes.${change.credentialType}`)}
        />
        <ListItem label={t('history.fields.organisation')} title={change.issuerName} />
        <ListItem label={t('history.fields.status')} title={t(`status.${status}`)} />
        <ListItem
          label={t('history.fields.noticed')}
          title={formatDateTime(change.at, i18n.language)}
        />
      </Card>
      <Button
        variant="secondary"
        label={t('history.viewCredential')}
        onPress={() => router.navigate(ROUTES.credential(change.credential))}
        testID="history-view-credential"
      />
    </Screen>
  );
}

/** A sharing: with whom, when, which credential, the NAMES of the details and how it ended. */
function ShareEntry({ share }: { share: ShareRecord }) {
  const { t, i18n } = useTranslation();
  const locale = isLanguage(i18n.language) ? i18n.language : 'en';
  const verifier =
    locale === 'si' && share.verifierNameSi ? share.verifierNameSi : share.verifierName;
  return (
    <Screen testID="history-detail-screen">
      <Card testID="history-share">
        <ListItem label={t('history.fields.with')} title={verifier} />
        <ListItem
          label={t('history.fields.when')}
          title={formatDateTime(share.at, i18n.language)}
        />
        <ListItem
          label={t('history.fields.credential')}
          title={share.credentialTypes.map((type) => t(`credentialTypes.${type}`)).join(', ')}
        />
        <ListItem
          label={t('history.shares.result')}
          title={t(`history.shares.results.${share.result}`)}
          testID="history-share-result"
        />
      </Card>
      {share.claimNames.length > 0 ? (
        <Card title={t('history.shares.claims')} testID="history-share-claims">
          {share.claimNames.map((name) => (
            <ListItem
              key={name}
              title={claimLabel(t, [], name, locale)}
              testID={`history-claim-${name}`}
            />
          ))}
        </Card>
      ) : null}
      <AppText tone="muted">{t('history.shares.namesOnly')}</AppText>
    </Screen>
  );
}
