import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { EmptyState, Screen } from '../../../src/components';
import { ROUTES } from '../../../src/navigation/routes';

/** Placeholder for the receive flow (src/offers/receive-flow.ts). The offer is already forgotten. */
export default function ReceiveCredentialScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Screen testID="receive-screen">
      <EmptyState
        icon="hourglass-outline"
        title={t('scan.comingSoon')}
        message={t('offer.receiveLater')}
        action={{ label: t('offer.backToScanner'), onPress: () => router.dismissTo(ROUTES.scan) }}
      />
    </Screen>
  );
}
