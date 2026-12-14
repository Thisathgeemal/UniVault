import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppText, Button, Card, Screen } from '../../src/components';
import { saveRecoveryIntent } from '../../src/lib/preferences';

/**
 * "Restoring after losing a phone?" (Decision 091), opened from the Welcome step. A NEW wallet is set up first (its
 * own PIN: the owner check of the recovery); then the recovery screen opens by itself once (the preference
 * `univault.recoveryIntent`). Nothing is asked of or sent to anyone here.
 */
export default function OnboardingRecoveryScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const continueSetup = async () => {
    setSaving(true);
    await saveRecoveryIntent();
    setSaving(false);
    router.back();
  };
  return (
    <Screen testID="onboarding-recovery-screen">
      <Card title={t('onboarding.recovery.firstTitle')}>
        <AppText>{t('onboarding.recovery.first')}</AppText>
      </Card>
      <Card title={t('onboarding.recovery.thenTitle')}>
        <AppText>{t('onboarding.recovery.then')}</AppText>
      </Card>
      <AppText tone="muted">{t('onboarding.recovery.oldPhone')}</AppText>
      <Button
        label={t('onboarding.recovery.continue')}
        onPress={() => void continueSetup()}
        loading={saving}
        testID="onboarding-recovery-continue"
      />
    </Screen>
  );
}
