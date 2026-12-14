import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Button } from '../../src/components';
import { ROUTES } from '../../src/navigation/routes';
import { WelcomeIllustration } from '../../src/onboarding/illustrations';
import { OnboardingStep } from '../../src/onboarding/OnboardingStep';

/**
 * Step 2: what UniVault is, in two short centred sentences; and "Restoring after losing a phone?" (Decision 091): what
 * recovery means, before the usual setup.
 */
export default function OnboardingWelcomeScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <OnboardingStep
      step="welcome"
      title={t('onboarding.welcome.title')}
      lead={[t('onboarding.welcome.body'), t('onboarding.welcome.body2')]}
      illustration={<WelcomeIllustration />}
    >
      <Button
        variant="text"
        label={t('onboarding.welcome.restoring')}
        onPress={() => router.push(ROUTES.onboardingRecovery)}
        testID="onboarding-restoring"
      />
    </OnboardingStep>
  );
}
