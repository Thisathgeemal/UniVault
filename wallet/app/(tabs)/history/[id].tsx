import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import {
  AppText,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ListItem,
  LoadingState,
  Screen,
  useToast,
} from '../../../src/components';
import { sampleDataEnabled } from '../../../src/config/app-info';
import { claimLabel } from '../../../src/credentials/claim-labels';
import { walletStatusFromBackend } from '../../../src/credentials/status';
import { findSampleCredential, findSampleHistoryEntry } from '../../../src/fixtures/sample-data';
import type { HistoryEntry } from '../../../src/history/entry';
import { HistoryBadge } from '../../../src/history/HistoryRow';
import { badgeOf, verifierName } from '../../../src/history/presentation';
import { isLanguage } from '../../../src/i18n';
import { formatDate, formatDateTime } from '../../../src/lib/format';
import { ROUTES } from '../../../src/navigation/routes';
import { useTheme } from '../../../src/theme/use-theme';
import type { StatusChange } from '../../../src/vault/record';
import { useVaultActivity, useVaultHistory, useVaultList } from '../../../src/vault/use-vault';
import * as vault from '../../../src/vault/vault';
import { purposeKey } from '../../../src/verifier/purpose';

/** One history entry: a verification (from the vault), a status change, or in development builds a sample. */
export default function HistoryEntryScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useVaultHistory();
  const { data: activityData } = useVaultActivity();
  const sample =
    sampleDataEnabled() && typeof id === 'string' ? findSampleHistoryEntry(id) : undefined;

  const entry =
    activityData.state === 'ready'
      ? activityData.value.find((candidate) => candidate.id === id)
      : undefined;
  if (entry) return <ActivityEntry entry={entry} />;
  if (!sample && (data.state === 'loading' || activityData.state === 'loading')) {
    return (
      <Screen testID="history-detail-screen">
        <LoadingState testID="history-detail-loading" />
      </Screen>
    );
  }
  const change = data.state === 'ready' ? data.value.find((c) => c.id === id) : undefined;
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

/**
 * A verification (Decision 090): the verifier AS IT WAS (snapshot), the purpose in the wallet's own words, the
 * credential and its issuer, the time (+05:30), the NAMES of the details shared and of the optional ones withheld, the
 * result with a plain explanation (and why it was not sent), the session reference when known, a link to the
 * credential's CURRENT contents (only while it is still in the vault) and Delete entry. What a version 1 entry never
 * recorded says "Not recorded".
 */
function ActivityEntry({ entry }: { entry: HistoryEntry }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const toast = useToast();
  const { data: list } = useVaultList();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const locale = isLanguage(i18n.language) ? i18n.language : 'en';
  const { verifier } = entry;
  const migrated = entry.migratedFrom !== null;
  const notRecorded = t('history.detail.notRecorded');
  const badge = badgeOf(entry);
  const purpose = purposeKey(
    entry.template ? { templateId: entry.template.id, version: entry.template.version } : null,
  );
  const stored = new Set(
    list.state === 'ready'
      ? list.value.flatMap((item) => (item.state === 'readable' ? [item.id] : []))
      : [],
  );
  const viewable = entry.credentials.flatMap(({ vaultId }) =>
    vaultId !== null && stored.has(vaultId) ? [vaultId] : [],
  );
  const label = (name: string) => claimLabel(t, [], name, locale);

  const remove = async () => {
    setDeleting(true);
    try {
      await vault.deleteActivity(entry.id);
      toast.show({ message: t('history.detail.deleted'), tone: 'success' });
      router.dismissTo(ROUTES.history);
    } catch {
      setDeleting(false);
      setConfirming(false);
      toast.show({ message: t('history.detail.deleteFailed'), tone: 'danger' });
    }
  };

  return (
    <Screen testID="history-detail-screen">
      <View style={{ gap: theme.space(2) }}>
        <AppText variant="h2" accessibilityRole="header" testID="history-entry-title">
          {verifierName(entry, i18n.language)}
        </AppText>
        <HistoryBadge entry={entry} testID="history-entry-badge" />
      </View>

      <Card
        title={t(
          entry.kind === 'recovery'
            ? 'history.detail.organisationTitle'
            : 'history.detail.verifierTitle',
        )}
        testID="history-entry-verifier"
      >
        <AppText tone="muted">{t('history.detail.snapshotHint')}</AppText>
        <ListItem label={t('history.detail.name')} title={verifierName(entry, i18n.language)} />
        <ListItem
          label={t('history.detail.legalName')}
          title={verifier.legalName ?? notRecorded}
          testID="history-entry-legal-name"
        />
        <ListItem
          label={t('history.detail.domain')}
          title={verifier.domain ?? notRecorded}
          testID="history-entry-domain"
        />
        <ListItem
          label={t('history.detail.verifiedStatus')}
          title={t(`history.detail.verified.${verifier.verifiedStatus}`)}
          testID="history-entry-verified"
        />
      </Card>

      {entry.kind === 'recovery' ? null : (
        <Card title={t('history.detail.purposeTitle')} testID="history-entry-purpose">
          <AppText>
            {purpose ? t(purpose) : migrated ? notRecorded : t('history.detail.purposeUnknown')}
          </AppText>
        </Card>
      )}

      <Card testID="history-entry-when">
        {entry.credentials.map(({ type, issuerName }, index) => (
          <ListItem
            key={`${type}-${index}`}
            label={t('history.detail.credential')}
            title={t(`credentialTypes.${type}`)}
            subtitle={`${t('history.detail.issuer')}: ${issuerName ?? notRecorded}`}
            testID={`history-entry-credential-${index}`}
          />
        ))}
        <ListItem
          label={t('history.detail.when')}
          title={t('history.detail.time', { time: formatDateTime(entry.createdAt, i18n.language) })}
          testID="history-entry-time"
        />
      </Card>

      {entry.kind === 'shared' ? (
        <>
          <Card title={t('history.detail.sharedTitle')} testID="history-entry-shared">
            {entry.sharedClaimNames.length === 0 ? (
              <AppText>{t('history.detail.sharedNone')}</AppText>
            ) : (
              entry.sharedClaimNames.map((name) => (
                <ListItem key={name} title={label(name)} testID={`history-shared-${name}`} />
              ))
            )}
          </Card>
          <Card title={t('history.detail.withheldTitle')} testID="history-entry-withheld">
            {migrated ? (
              <AppText>{notRecorded}</AppText>
            ) : entry.withheldOptionalClaimNames.length === 0 ? (
              <AppText>{t('history.detail.withheldNone')}</AppText>
            ) : (
              entry.withheldOptionalClaimNames.map((name) => (
                <ListItem key={name} title={label(name)} testID={`history-withheld-${name}`} />
              ))
            )}
          </Card>
        </>
      ) : null}

      <Card title={t('history.detail.resultTitle')} testID="history-entry-result">
        <AppText testID="history-entry-explain">{t(`history.detail.explain.${badge}`)}</AppText>
        {entry.kind === 'not_sent' ? (
          <ListItem
            label={t('history.detail.reasonLabel')}
            title={
              entry.notSentReason ? t(`history.detail.reasons.${entry.notSentReason}`) : notRecorded
            }
            testID="history-entry-reason"
          />
        ) : null}
      </Card>

      {entry.sessionReference ? (
        <Card testID="history-entry-reference">
          <ListItem
            label={t('history.detail.referenceLabel')}
            title={entry.sessionReference.toUpperCase()}
            subtitle={t('history.detail.referenceHint')}
          />
        </Card>
      ) : null}

      <AppText tone="muted">{t('history.detail.namesOnly')}</AppText>

      <View style={{ gap: theme.space(2) }}>
        {viewable.map((vaultId) => (
          <Button
            key={vaultId}
            variant="secondary"
            label={t('history.detail.viewCredential')}
            accessibilityHint={t('history.detail.viewCredentialHint')}
            onPress={() => router.navigate(ROUTES.credential(vaultId))}
            testID={`history-entry-view-${vaultId}`}
          />
        ))}
        {viewable.length > 0 ? (
          <AppText tone="muted">{t('history.detail.viewCredentialHint')}</AppText>
        ) : null}
        <Button
          variant="destructive"
          label={t('history.detail.delete')}
          onPress={() => setConfirming(true)}
          testID="history-entry-delete"
        />
      </View>

      <ConfirmDialog
        visible={confirming}
        title={t('history.detail.deleteTitle')}
        message={t('history.detail.deleteMessage')}
        confirmLabel={t('history.detail.delete')}
        destructive
        loading={deleting}
        onConfirm={() => void remove()}
        onCancel={() => setConfirming(false)}
        testID="history-entry-delete-dialog"
      />
    </Screen>
  );
}
