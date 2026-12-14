import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppText,
  Button,
  Card,
  ChoiceList,
  ConfirmDialog,
  ErrorState,
  LoadingState,
  Screen,
  Section,
  useToast,
} from '../../../src/components';
import { RETENTIONS, type HistoryRetention } from '../../../src/history/entry';
import { useHistoryRetention } from '../../../src/vault/use-vault';
import * as vault from '../../../src/vault/vault';

/**
 * Settings → History (Decision 090): how long the History keeps entries (3, 6 or 12 months, the default; or Keep
 * forever) and Clear all, behind the app's own confirmation dialog. Both act on the vault's encrypted index on this
 * phone only. A shorter period deletes what is now too old at once; the purge also runs after every unlock.
 */
export default function HistorySettingsScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data, reload } = useHistoryRetention();
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);

  if (data.state === 'loading') {
    return (
      <Screen testID="history-settings-screen">
        <LoadingState testID="history-settings-loading" />
      </Screen>
    );
  }
  if (data.state !== 'ready') {
    return (
      <Screen testID="history-settings-screen">
        <ErrorState
          message={t('historySettings.loadFailed')}
          onRetry={() => void reload()}
          testID="history-settings-failed"
        />
      </Screen>
    );
  }

  const choose = async (value: HistoryRetention) => {
    if (value === data.value) return;
    try {
      await vault.setHistoryRetention(value);
      toast.show({ message: t('historySettings.saved'), tone: 'success' });
    } catch {
      toast.show({ message: t('historySettings.notSaved'), tone: 'danger' });
    }
    await reload();
  };

  const clear = async () => {
    setClearing(true);
    try {
      await vault.clearHistory();
      toast.show({ message: t('historySettings.cleared'), tone: 'success' });
    } catch {
      toast.show({ message: t('historySettings.clearFailed'), tone: 'danger' });
    }
    setClearing(false);
    setConfirming(false);
  };

  return (
    <Screen testID="history-settings-screen">
      <AppText tone="muted">{t('historySettings.hint')}</AppText>
      <Section title={t('historySettings.retentionTitle')}>
        <Card>
          <ChoiceList
            testID="history-retention"
            choices={RETENTIONS.map((value) => ({
              value,
              label: t(`historySettings.options.${value}`),
              testID: `history-retention-${value}`,
            }))}
            selected={data.value}
            onSelect={(value) => void choose(value)}
          />
        </Card>
        <AppText tone="muted">{t('historySettings.retentionHint')}</AppText>
      </Section>
      <Button
        variant="destructive"
        label={t('historySettings.clearAll')}
        onPress={() => setConfirming(true)}
        testID="history-clear-all"
      />
      <ConfirmDialog
        visible={confirming}
        title={t('historySettings.clearTitle')}
        message={t('historySettings.clearMessage')}
        confirmLabel={t('historySettings.clearConfirm')}
        destructive
        loading={clearing}
        onConfirm={() => void clear()}
        onCancel={() => setConfirming(false)}
        testID="history-clear-dialog"
      />
    </Screen>
  );
}
