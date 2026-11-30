import { componentTokens } from '@univault/portal-ui/tokens';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/use-theme';
import { AppText } from './AppText';
import { Icon } from './Icon';

export interface OfflineNoticeProps {
  /** Already translated, e.g. "You're offline. …" or "Status last checked 2 hours ago". */
  message: string;
  testID?: string;
}

/**
 * Offline / stale-status banner (design system: stale status uses the expired colours):
 * status-expired-bg with status-expired-text and an offline icon. Announced politely. Never in the way:
 * what works offline keeps working under it.
 */
export function OfflineNotice({ message, testID }: OfflineNoticeProps) {
  const theme = useTheme();
  const tokens = componentTokens.offlineNotice;
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="alert"
      accessibilityLabel={message}
      accessibilityLiveRegion="polite"
      style={[
        styles.root,
        {
          backgroundColor: theme.colors[tokens.bg],
          borderRadius: theme.radius.md,
          padding: theme.space(3),
          gap: theme.space(2),
        },
      ]}
    >
      <Icon name="cloud-offline" color={theme.colors[tokens.icon]} />
      <AppText style={[styles.text, { color: theme.colors[tokens.text] }]}>{message}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexDirection: 'row', alignItems: 'center' },
  text: { flex: 1, flexShrink: 1 },
});
