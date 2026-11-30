/**
 * Offer summary: who offers what. The offer comes from memory (src/offers/pending-offer.ts), never from
 * the route. Leaving without Continue forgets it; opened without one (a deep link, or after a lock) it
 * says so. Reading a code needs no network; going on does, so Continue is off without any connection. Continue hands it to the receive flow (src/offers/receive-flow.ts).
 */
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import {
  AppText,
  Button,
  Card,
  EmptyState,
  ListItem,
  OfflineNotice,
  Screen,
} from '../../../src/components';
import { CREDENTIAL_TYPES, type CredentialTypeKey } from '../../../src/credentials/types';
import { useNoNetwork } from '../../../src/lib/connectivity';
import { ROUTES } from '../../../src/navigation/routes';
import { displayText } from '../../../src/offers/parse-offer';
import {
  clearPendingOffer,
  getPendingOffer,
  subscribePendingOffer,
  takePendingOffer,
} from '../../../src/offers/pending-offer';
import { startReceiving } from '../../../src/offers/receive-flow';
import { useTheme } from '../../../src/theme/use-theme';

const isKnownType = (id: string): id is CredentialTypeKey =>
  (CREDENTIAL_TYPES as readonly string[]).includes(id);

export default function OfferSummaryScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const offer = useSyncExternalStore(subscribePendingOffer, getPendingOffer);
  const noNetwork = useNoNetwork();
  const backToScanner = () => router.dismissTo(ROUTES.scan);

  useFocusEffect(useCallback(() => clearPendingOffer, [])); // left without continuing

  const proceed = () => {
    const taken = takePendingOffer();
    if (taken) startReceiving(taken);
    router.replace(ROUTES.receiveCredential);
  };

  if (!offer) {
    return (
      <Screen testID="offer-screen">
        <EmptyState
          testID="offer-none"
          icon="qr-code-outline"
          title={t('offer.noneTitle')}
          message={t('offer.noneMessage')}
          action={{ label: t('scan.again'), onPress: backToScanner }}
        />
      </Screen>
    );
  }

  return (
    <Screen testID="offer-screen">
      <View style={{ gap: theme.space(1) }}>
        <AppText tone="muted">{t('offer.from')}</AppText>
        <AppText variant="h2" accessibilityRole="header" testID="offer-host">
          {offer.issuerHost}
        </AppText>
        <AppText tone="muted" testID="offer-url">
          {offer.credentialIssuer}
        </AppText>
      </View>
      <Card title={t('offer.types')}>
        {offer.configurationIds.map((id) => (
          <ListItem
            key={id}
            title={isKnownType(id) ? t(`credentialTypes.${id}`) : displayText(id)}
          />
        ))}
      </Card>
      <AppText testID="offer-trust">{t('offer.trust')}</AppText>
      {noNetwork ? <OfflineNotice testID="offer-offline" message={t('offline.needed')} /> : null}
      <View style={{ gap: theme.space(2) }}>
        <Button
          label={t('offer.continue')}
          disabled={noNetwork}
          onPress={proceed}
          testID="offer-continue"
        />
        <Button
          variant="secondary"
          label={t('common.cancel')}
          onPress={backToScanner}
          testID="offer-cancel"
        />
      </View>
    </Screen>
  );
}
