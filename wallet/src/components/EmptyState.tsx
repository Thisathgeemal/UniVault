import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/use-theme';
import { AppText } from './AppText';
import { Button } from './Button';
import type { IconName } from './Icon';
import { StateIcon } from './StateIcon';

export interface EmptyStateProps {
  /** The decorative icon, when there is no illustration. */
  icon?: IconName;
  /** A drawing (src/onboarding/illustrations.tsx) on the brand-soft panel instead of the icon. */
  illustration?: ReactNode;
  title: string;
  message: string;
  action?: { label: string; onPress: () => void; testID?: string };
  testID?: string;
}

/**
 * "Nothing here yet" panel: decorative icon or drawing (hidden from screen readers), title (h3), explanation
 * (14, muted). Left-aligned like the rest of the screen (only hero headings are centred).
 */
export function EmptyState({
  icon,
  illustration,
  title,
  message,
  action,
  testID,
}: EmptyStateProps) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      style={[styles.root, { gap: theme.space(3), paddingVertical: theme.space(6) }]}
    >
      {illustration ? (
        <View
          testID="empty-illustration"
          style={[
            styles.panel,
            {
              backgroundColor: theme.colors.brandSoft,
              borderRadius: theme.radius.lg,
              padding: theme.space(4),
            },
          ]}
        >
          {illustration}
        </View>
      ) : icon ? (
        <StateIcon name={icon} />
      ) : null}
      <AppText variant="h3" accessibilityRole="header">
        {title}
      </AppText>
      <AppText tone="muted">{message}</AppText>
      {action ? (
        <Button label={action.label} onPress={action.onPress} testID={action.testID} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'flex-start' },
  panel: { alignSelf: 'stretch' },
});
