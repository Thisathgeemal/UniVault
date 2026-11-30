import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/use-theme';
import { AppText } from './AppText';

export interface CredentialSectionHeaderProps {
  /** The organisation, or "Needs attention". */
  title: string;
  /** The organisation's web address. */
  host?: string;
  /** "2 credentials", already translated. */
  count: string;
  testID?: string;
}

/**
 * Heading of a group in the credential list: name (h3), web address and count (captions, text-muted).
 * One heading for screen readers, with the full name: a name longer than two lines is cut off on
 * screen; nothing else is.
 */
export function CredentialSectionHeader({
  title,
  host,
  count,
  testID,
}: CredentialSectionHeaderProps) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="header"
      accessibilityLabel={[title, ...(host ? [host] : []), count].join(', ')}
      style={{ gap: theme.space(1) }}
    >
      <AppText variant="h3" numberOfLines={2}>
        {title}
      </AppText>
      <View style={[styles.row, { columnGap: theme.space(3) }]}>
        {host ? (
          <AppText variant="caption" tone="muted" style={styles.host}>
            {host}
          </AppText>
        ) : null}
        <AppText variant="caption" tone="muted">
          {count}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // wraps: at large text sizes the count goes to the next line
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  host: { flexShrink: 1 },
});
