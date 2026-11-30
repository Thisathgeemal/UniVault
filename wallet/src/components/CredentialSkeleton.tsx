import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useTheme } from '../theme/use-theme';

/**
 * The detail screen's shape while a credential is decrypted: grey blocks without any data, announced
 * once as "Loading…". No animation, so reduce motion needs nothing.
 */
export function CredentialSkeleton({ testID }: { testID: string }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const block = (key: string, steps: number, radius: number) => (
    <View
      key={key}
      style={{
        minHeight: theme.space(steps),
        borderRadius: radius,
        backgroundColor: theme.colors.surfaceSunken,
      }}
    />
  );
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t('common.loading')}
      accessibilityState={{ busy: true }}
      style={{ gap: theme.space(6) }}
    >
      {block('header', 32, theme.radius.lg)}
      {block('status', 18, theme.radius.md)}
      {block('always', 56, theme.radius.md)}
      {block('choose', 56, theme.radius.md)}
    </View>
  );
}
