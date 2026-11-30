import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ROUTES } from '../navigation/routes';
import { useTheme } from '../theme/use-theme';
import type { StatusChange } from '../vault/record';
import { useVaultHistory } from '../vault/use-vault';
import * as vault from '../vault/vault';
import { announcing, isNews } from './announcing';

const seen = (changes: readonly StatusChange[]) =>
  void vault.markSeen(changes.map(({ id }) => id)).catch(() => undefined); // locked: shown again

/**
 * "Since your last visit: 1 credential was revoked": what a pull found while the holder was away and no toast
 * told. Stays until it is dismissed or followed; then it never comes back. Neutral colours: it is no badge.
 */
export function ChangesBanner() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const { data } = useVaultHistory();
  if (data.state !== 'ready') return null;

  const news = data.value.filter((c) => !c.seen && isNews(c) && !announcing.has(c.id));
  const [newest] = news;
  if (!newest) return null;

  const count = (status: StatusChange['status']) =>
    news.filter((change) => change.status === status).length;
  const parts = [
    ...(count('revoked') > 0 ? [t('sync.banner.revoked', { count: count('revoked') })] : []),
    ...(count('superseded') > 0 ? [t('sync.banner.replaced', { count: count('superseded') })] : []),
  ];
  const message = t('sync.banner.text', { changes: parts.join(', ') });
  const credentials = new Set(news.map(({ credential }) => credential));
  const open = () => {
    seen(news);
    router.navigate(credentials.size === 1 ? ROUTES.credential(newest.credential) : ROUTES.history);
  };

  return (
    <Card testID="status-changes">
      <AppText
        testID="status-changes-text"
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
      >
        {message}
      </AppText>
      <View style={[styles.actions, { gap: theme.space(2) }]}>
        <Button
          variant="text"
          label={t(credentials.size === 1 ? 'sync.view' : 'sync.viewHistory')}
          onPress={open}
          testID="status-changes-view"
        />
        <Button
          variant="text"
          label={t('sync.dismiss')}
          onPress={() => seen(news)}
          testID="status-changes-dismiss"
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
});
