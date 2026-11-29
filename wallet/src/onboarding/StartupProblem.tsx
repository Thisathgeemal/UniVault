/**
 * Shown by the root layout INSTEAD of the whole app (no navigator, no routes, no lock screen) when
 * the wallet's security data is not usable (src/onboarding/security-setup.ts):
 *
 * - damaged: Recovery. The only action is "Reset wallet" (destructive, confirmed): everything is
 *   deleted and onboarding starts. There is no way to keep the keys and set a new PIN.
 * - unavailable: "Unlock your phone and try again". Nothing is deleted.
 *
 * Because it replaces the app, no deep link or typed URL gets past it, and afterwards the app is
 * mounted anew, locked if a PIN exists.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText, BottomActions, Button, ConfirmDialog } from '../components';
import { StateIcon } from '../components/StateIcon';
import { resetWallet } from '../security/wallet-reset';
import { MAX_READABLE_WIDTH } from '../theme';
import { useTheme } from '../theme/use-theme';

export interface StartupProblemProps {
  status: 'damaged' | 'unavailable';
  /** Reads the saved state again (and leaves this screen when it is usable). */
  onRetry: () => Promise<void>;
}

export function StartupProblem({ status, onRetry }: StartupProblemProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const damaged = status === 'damaged';

  const retry = async () => {
    setBusy(true);
    await onRetry();
    setBusy(false);
  };

  const reset = async () => {
    setBusy(true);
    const done = await resetWallet();
    setConfirming(false);
    setFailed(!done);
    if (done) await onRetry();
    setBusy(false);
  };

  return (
    <View
      testID={damaged ? 'recovery-screen' : 'unavailable-screen'}
      style={[styles.root, { backgroundColor: theme.colors.bg, paddingTop: insets.top }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { padding: theme.space(4), paddingTop: theme.space(6), gap: theme.space(4) },
        ]}
      >
        <StateIcon
          name={damaged ? 'alert-circle-outline' : 'lock-closed-outline'}
          danger={damaged}
        />
        <View accessible accessibilityRole="alert" style={{ gap: theme.space(2) }}>
          <AppText variant="h2">
            {t(damaged ? 'startup.damaged.title' : 'startup.unavailable.title')}
          </AppText>
          <AppText>{t(damaged ? 'startup.damaged.body' : 'startup.unavailable.body')}</AppText>
        </View>
        {failed ? (
          <AppText tone="error" accessibilityRole="alert" testID="recovery-failed">
            {t('startup.damaged.failed')}
          </AppText>
        ) : null}
      </ScrollView>
      <BottomActions testID="startup-actions">
        {damaged ? (
          <Button
            variant="destructive"
            label={t('startup.damaged.reset')}
            loading={busy}
            onPress={() => setConfirming(true)}
            testID="recovery-reset"
          />
        ) : (
          <Button
            label={t('common.tryAgain')}
            loading={busy}
            onPress={() => void retry()}
            testID="unavailable-retry"
          />
        )}
      </BottomActions>
      {damaged ? (
        <ConfirmDialog
          visible={confirming}
          title={t('startup.damaged.confirmTitle')}
          message={t('startup.damaged.confirmMessage')}
          confirmLabel={t('startup.damaged.reset')}
          destructive
          loading={busy}
          onConfirm={() => void reset()}
          onCancel={() => setConfirming(false)}
          testID="recovery-dialog"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_READABLE_WIDTH,
    alignSelf: 'center',
  },
});
