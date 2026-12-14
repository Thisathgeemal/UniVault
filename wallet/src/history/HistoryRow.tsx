import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from '../components/AppText';
import { Badge } from '../components/Badge';
import { Icon } from '../components/Icon';
import { formatTime } from '../lib/format';
import { LIST_ROW_MIN_HEIGHT } from '../theme';
import { useTheme } from '../theme/use-theme';
import type { HistoryEntry } from './entry';
import { BADGE_PRESENTATION, badgeOf, verifierName } from './presentation';

/** The result badge of an entry: word, icon and status colours. */
export function HistoryBadge({ entry, testID }: { entry: HistoryEntry; testID?: string }) {
  const { t } = useTranslation();
  const key = badgeOf(entry);
  const { set, icon } = BADGE_PRESENTATION[key];
  return (
    <Badge
      label={t(`history.badges.${key}`)}
      tone={set}
      icon={icon}
      {...(testID ? { testID } : {})}
    />
  );
}

/**
 * One row of the verification history: the verifier's name (with the verified mark as it was then), the credential
 * type, the time and the result badge. Read as one sentence by screen readers.
 */
export function HistoryRow({ entry, onPress }: { entry: HistoryEntry; onPress: () => void }) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const name = verifierName(entry, i18n.language);
  const verified = entry.verifier.verifiedStatus === 'verified';
  const subtitle = t('history.row.subtitle', {
    type: entry.credentials.map(({ type }) => t(`credentialTypes.${type}`)).join(', '),
    time: formatTime(entry.createdAt, i18n.language),
  });
  const result = t(`history.badges.${badgeOf(entry)}`);
  const label = [name, verified ? t('history.row.verified') : null, subtitle, result]
    .filter(Boolean)
    .join(', ');
  return (
    <Pressable
      testID={`history-${entry.id}`}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          paddingVertical: theme.space(2),
          gap: theme.space(1),
          backgroundColor: theme.colors.surface,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <View style={[styles.title, { gap: theme.space(1) }]}>
        <AppText style={styles.name}>{name}</AppText>
        {verified ? (
          <Icon
            name="shield-checkmark"
            size={18}
            color={theme.colors.accentText}
            testID={`history-${entry.id}-verified`}
          />
        ) : null}
        <Icon name="chevron-forward" size={20} color={theme.colors.textMuted} />
      </View>
      <AppText tone="muted">{subtitle}</AppText>
      <HistoryBadge entry={entry} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: LIST_ROW_MIN_HEIGHT, justifyContent: 'center' },
  title: { flexDirection: 'row', alignItems: 'center' },
  name: { flexShrink: 1, flexGrow: 1 },
});
