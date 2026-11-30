import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshControl, SectionList, View } from 'react-native';
import {
  AppText,
  CredentialCard,
  CredentialSectionHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  OfflineNotice,
  Screen,
  SCREEN_CONTENT,
  UnreadableCredentialCard,
} from '../../../src/components';
import { lastCheckedText, offlineText } from '../../../src/credentials/last-checked';
import { refreshStatuses } from '../../../src/credentials/refresh-statuses';
import {
  buildCredentialSections,
  type CredentialItem,
  type NeedsAttentionItem,
} from '../../../src/credentials/sections';
import { isStale, mostRecentCheck } from '../../../src/credentials/stale';
import { announcing } from '../../../src/status/announcing';
import { ChangesBanner } from '../../../src/status/ChangesBanner';
import { useReportRefresh } from '../../../src/status/use-announce';
import { isPastExpiry } from '../../../src/credentials/status';
import { useRemoveCredential } from '../../../src/credentials/use-remove-credential';
import { useConnectivity } from '../../../src/lib/connectivity';
import { useNow } from '../../../src/lib/use-now';
import { ROUTES } from '../../../src/navigation/routes';
import { EmptyWalletIllustration } from '../../../src/onboarding/illustrations';
import { SECTION_GAP } from '../../../src/theme';
import { useTheme } from '../../../src/theme/use-theme';
import { useVaultList } from '../../../src/vault/use-vault';

type Row = CredentialItem | NeedsAttentionItem;

/** One group of the list; `host` only for an organisation. */
interface ListSection {
  key: string;
  title: string;
  host?: string;
  data: readonly Row[];
}

/**
 * Credentials tab root: the vault's index summaries (src/vault) grouped by organisation
 * (src/credentials/sections.ts). What cannot be read, or whose file is missing, comes first, each an
 * error card of its own; the others work as usual. Pull to refresh asks the issuers for the statuses and re-reads
 * the vault.
 */
export default function CredentialsScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const removeCredential = useRemoveCredential();
  const theme = useTheme();
  const now = useNow();
  const offline = useConnectivity() === 'offline';
  const { data, reload } = useVaultList();
  const report = useReportRefresh();
  const [refreshing, setRefreshing] = useState(false);

  const remove = async (id: string) => {
    await removeCredential(id);
    await reload();
  };

  const refresh = async () => {
    setRefreshing(true);
    const result = await refreshStatuses(undefined, { onChanges: announcing.add });
    await reload();
    setRefreshing(false);
    report(result);
  };
  const onRefresh = () => void refresh();

  if (data.state === 'loading') {
    return (
      <Screen testID="credentials-screen">
        <LoadingState testID="credentials-loading" />
      </Screen>
    );
  }

  if (data.state !== 'ready') {
    return (
      <Screen testID="credentials-screen">
        <ErrorState
          message={t('credentials.loadFailed')}
          onRetry={() => void reload()}
          testID="credentials-failed"
        />
      </Screen>
    );
  }

  const { needsAttention, sections, totals } = buildCredentialSections(
    data.value,
    now,
    i18n.language,
  );
  const listed: ListSection[] = sections.map((section) => ({
    key: section.issuerId,
    title: section.issuerName,
    host: section.issuerHost,
    data: section.items,
  }));
  if (needsAttention.length > 0) {
    listed.unshift({
      key: 'needs-attention',
      title: t('credentials.needsAttention'),
      data: needsAttention,
    });
  }

  const readable = sections.flatMap(({ items }) => items.map(({ summary }) => summary));
  const offlineMessage =
    data.value.length > 0
      ? offlineText(t, mostRecentCheck(readable), now, i18n.language)
      : t('offline.needed');

  const renderRow = (row: Row) => {
    if ('state' in row) {
      return (
        <UnreadableCredentialCard
          testID={`${row.state}-${row.id}`}
          problem={row.state}
          {...(row.state === 'missing'
            ? {
                details: `${t(`credentialTypes.${row.summary.credentialType}`)} · ${row.summary.issuerName}`,
              }
            : {})}
          onRemove={() => remove(row.id)}
        />
      );
    }
    const { id, summary, status } = row;
    return (
      <CredentialCard
        testID={`credential-${id}`}
        issuerName={summary.issuerName}
        typeLabel={t(`credentialTypes.${summary.credentialType}`)}
        holderName={summary.holderDisplayName}
        expiresAt={summary.expiresAt}
        status={status}
        pastExpiry={isPastExpiry(summary.expiresAt, now)}
        lastChecked={lastCheckedText(t, summary.status?.checkedAt, now, i18n.language)}
        stale={isStale(summary, now)}
        onPress={() => router.push(ROUTES.credential(id))}
      />
    );
  };

  return (
    <Screen testID="credentials-screen" list>
      <SectionList<Row, ListSection>
        testID="credentials-list"
        sections={listed}
        keyExtractor={(row) => row.id}
        contentContainerStyle={SCREEN_CONTENT}
        stickySectionHeadersEnabled={false}
        initialNumToRender={20}
        onRefresh={onRefresh}
        refreshing={refreshing}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.accent}
            colors={[theme.colors.accent]}
            progressBackgroundColor={theme.colors.surface}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: theme.space(4) }}>
            {offline ? (
              <OfflineNotice testID="credentials-offline" message={offlineMessage} />
            ) : null}
            <ChangesBanner />
            {totals.credentials > 0 ? (
              <AppText tone="muted" testID="credentials-summary">
                {t('credentials.summary', {
                  credentials: t('credentials.credentialCount', { count: totals.credentials }),
                  organisations: t('credentials.organisationCount', {
                    count: totals.organisations,
                  }),
                })}
              </AppText>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            testID="credentials-empty"
            illustration={<EmptyWalletIllustration />}
            title={t('credentials.emptyTitle')}
            message={t('credentials.emptyMessage')}
            action={{
              label: t('credentials.scanQr'),
              onPress: () => router.navigate(ROUTES.scan),
              testID: 'credentials-scan',
            }}
          />
        }
        renderSectionHeader={({ section }) => (
          <View style={{ paddingTop: SECTION_GAP }}>
            <CredentialSectionHeader
              testID={`section-${section.key}`}
              title={section.title}
              {...(section.host ? { host: section.host } : {})}
              count={t('credentials.credentialCount', { count: section.data.length })}
            />
          </View>
        )}
        renderItem={({ item }) => (
          <View style={{ paddingTop: theme.space(3) }}>{renderRow(item)}</View>
        )}
      />
    </Screen>
  );
}
