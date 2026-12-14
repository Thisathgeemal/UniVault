import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, TextInput, View } from 'react-native';
import {
  AppText,
  Button,
  Card,
  EmptyState,
  ErrorState,
  ListItem,
  LoadingState,
  Screen,
  Section,
} from '../../../src/components';
import { sampleDataEnabled } from '../../../src/config/app-info';
import { STATUS_PRESENTATION, walletStatusFromBackend } from '../../../src/credentials/status';
import { SAMPLE_HISTORY } from '../../../src/fixtures/sample-data';
import { FilterChips } from '../../../src/history/FilterChips';
import { HistoryRow } from '../../../src/history/HistoryRow';
import {
  BADGES,
  filterEntries,
  groupByDay,
  isFiltered,
  NO_FILTERS,
  typesIn,
  type DayLabel,
  type HistoryFilters,
} from '../../../src/history/presentation';
import { formatDate, formatDateTime } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/use-now';
import { ROUTES } from '../../../src/navigation/routes';
import { useTheme } from '../../../src/theme/use-theme';
import { useVaultActivity, useVaultHistory } from '../../../src/vault/use-vault';

/**
 * History tab root (Decision 090): the verification history (shared, declined, not sent) grouped by day in Sri Lanka
 * time, newest first, with a local search by verifier name and filters by result and credential type; below it the
 * status changes of the holder's credentials. Everything comes from the vault's encrypted index on this phone: no
 * network. Development builds also show samples.
 */
export default function HistoryScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const now = useNow();
  const { data, reload } = useVaultHistory();
  const { data: activityData, reload: reloadActivity } = useVaultActivity();
  const [filters, setFilters] = useState<HistoryFilters>(NO_FILTERS);

  if (data.state === 'loading' || activityData.state === 'loading') {
    return (
      <Screen testID="history-screen">
        <LoadingState testID="history-loading" />
      </Screen>
    );
  }
  if (data.state !== 'ready' || activityData.state !== 'ready') {
    return (
      <Screen testID="history-screen">
        <ErrorState
          message={t('history.loadFailed')}
          onRetry={() => void Promise.all([reload(), reloadActivity()])}
          testID="history-failed"
        />
      </Screen>
    );
  }
  const changes = data.value;
  const entries = activityData.value;
  if (changes.length === 0 && entries.length === 0 && !sampleDataEnabled()) {
    return (
      <Screen testID="history-screen">
        <EmptyState
          testID="history-empty"
          icon="time-outline"
          title={t('history.emptyTitle')}
          message={t('history.emptyMessage')}
        />
        <SettingsLink />
      </Screen>
    );
  }

  const filtered = isFiltered(filters);
  const shown = filterEntries(entries, filters);
  const types = typesIn(entries);
  const dayTitle = (label: DayLabel) =>
    label.kind === 'date' ? formatDate(label.iso, i18n.language) : t(`history.${label.kind}`);

  return (
    <Screen testID="history-screen">
      {entries.length > 0 ? (
        <View style={{ gap: theme.space(3) }} testID="history-filters">
          <TextInput
            testID="history-search"
            accessibilityLabel={t('history.search.label')}
            placeholder={t('history.search.placeholder')}
            placeholderTextColor={theme.colors.textMuted}
            value={filters.search}
            onChangeText={(search) => setFilters((now) => ({ ...now, search }))}
            maxLength={100}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            importantForAutofill="no"
            maxFontSizeMultiplier={2}
            style={[
              styles.search,
              theme.type('body'),
              {
                color: theme.colors.text,
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.borderStrong,
                borderRadius: theme.radius.md,
                paddingHorizontal: theme.space(3),
              },
            ]}
          />
          <FilterChips
            label={t('history.filters.result')}
            testID="history-filter-result"
            selected={filters.result}
            onSelect={(result) => setFilters((now) => ({ ...now, result }))}
            chips={[
              { value: 'all' as const, label: t('history.filters.all') },
              ...BADGES.map((value) => ({ value, label: t(`history.badges.${value}`) })),
            ]}
          />
          {types.length > 1 ? (
            <FilterChips
              label={t('history.filters.credential')}
              testID="history-filter-credential"
              selected={filters.credential}
              onSelect={(credential) => setFilters((now) => ({ ...now, credential }))}
              chips={[
                { value: 'all' as const, label: t('history.filters.all') },
                ...types.map((value) => ({ value, label: t(`credentialTypes.${value}`) })),
              ]}
            />
          ) : null}
        </View>
      ) : null}

      {entries.length > 0 && shown.length === 0 ? (
        <EmptyState
          testID="history-no-match"
          icon="search-outline"
          title={t('history.filters.noMatchTitle')}
          message={t('history.filters.noMatchMessage')}
          action={{ label: t('history.filters.clear'), onPress: () => setFilters(NO_FILTERS) }}
        />
      ) : null}

      {groupByDay(shown, now).map((group) => (
        <Section key={group.key} title={dayTitle(group.label)} testID={`history-day-${group.key}`}>
          <Card>
            {group.entries.map((entry) => (
              <HistoryRow
                key={entry.id}
                entry={entry}
                onPress={() => router.push(ROUTES.historyEntry(entry.id))}
              />
            ))}
          </Card>
        </Section>
      ))}

      {changes.length > 0 && !filtered ? (
        <Section title={t('history.statusChangesTitle')}>
          <Card testID="history-changes">
            {changes.map((change) => {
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
        </Section>
      ) : null}

      {sampleDataEnabled() && !filtered ? (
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

      <AppText tone="muted" testID="history-on-this-phone">
        {t('history.onThisPhone')}
      </AppText>
      <SettingsLink />
    </Screen>
  );
}

/** To Settings → History (retention, Clear all). */
function SettingsLink() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Button
      variant="text"
      label={t('history.settingsLink')}
      onPress={() => router.navigate(ROUTES.historySettings)}
      testID="history-settings-link"
    />
  );
}

const styles = StyleSheet.create({
  search: { borderWidth: 1, minHeight: 48 },
});
