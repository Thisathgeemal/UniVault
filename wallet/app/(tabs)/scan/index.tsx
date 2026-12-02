/**
 * Scan tab: QR codes of credential offers and verification requests (docs/security/offer-scanning.md).
 *
 *   permission explanation → system prompt → scanner → one code → summary (/scan/offer)
 *                                                     → or who asks for what (/scan/request)
 *                                                     → or why it cannot be used, "Scan again"
 *
 * The camera runs only while this tab is focused, the app is active and the wallet is unlocked, and
 * stops after the first code until the holder comes back or taps "Scan again". The system prompt runs as
 * one of our own activities (withAuthActivity): on Android it puts the app in the background for a
 * moment, which must not lock the wallet.
 */
import { useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking } from 'react-native';
import {
  AppText,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  OfflineNotice,
  Screen,
} from '../../../src/components';
import { useNoNetwork } from '../../../src/lib/connectivity';
import { useAppActive } from '../../../src/lib/use-app-active';
import { ROUTES } from '../../../src/navigation/routes';
import { permissionStep } from '../../../src/offers/camera-permission';
import { OfferProblemState } from '../../../src/offers/OfferProblemState';
import { useOfferReader } from '../../../src/offers/use-offer-reader';
import { Viewfinder } from '../../../src/offers/Viewfinder';
import { useLock } from '../../../src/security/app-lock';
import { withAuthActivity } from '../../../src/security/auth-activity';

export default function ScanScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const focused = useIsFocused();
  const active = useAppActive();
  const noNetwork = useNoNetwork();
  const { locked } = useLock();
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [cameraFailed, setCameraFailed] = useState(false);
  const openSummary = useCallback(() => router.push(ROUTES.offerSummary), [router]);
  const openRequest = useCallback(() => router.push(ROUTES.verificationRequest), [router]);
  const { state, read, reset } = useOfferReader(openSummary, openRequest);

  const step = permissionStep(permission);
  const usable = focused && active && !locked;

  // the holder may have changed the permission in the phone's settings
  useEffect(() => {
    if (usable) void getPermission().catch(() => undefined);
  }, [usable, getPermission]);

  const ask = () => {
    void withAuthActivity(requestPermission).catch(() => undefined);
  };

  const onCode = (text: string) => {
    if (!read(text)) return; // only the first code counts
    setTorch(false);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  };

  const pasteButton = (
    <Button
      variant="text"
      label={t('scan.paste')}
      onPress={() => router.push(ROUTES.pasteOffer)}
      testID="scan-paste"
    />
  );

  if (state.kind === 'problem') {
    return (
      <Screen testID="scan-screen">
        <OfferProblemState reason={state.reason} onScanAgain={reset} />
        {pasteButton}
      </Screen>
    );
  }

  if (step === 'loading' || state.kind === 'reading') {
    return (
      <Screen testID="scan-screen">
        <LoadingState testID="scan-loading" />
      </Screen>
    );
  }

  if (step !== 'granted') {
    const action = {
      explain: { label: t('scan.permission.continue'), onPress: ask },
      denied: { label: t('common.tryAgain'), onPress: ask },
      blocked: {
        label: t('scan.permission.openSettings'),
        onPress: () => void Linking.openSettings().catch(() => undefined),
      },
    }[step];
    return (
      <Screen testID="scan-screen">
        <EmptyState
          testID={`scan-permission-${step}`}
          icon="camera-outline"
          title={t(`scan.permission.${step}Title`)}
          message={
            step === 'blocked'
              ? t('scan.permission.blocked')
              : `${t('scan.permission.why')}${step === 'denied' ? ` ${t('scan.permission.denied')}` : ''}`
          }
          action={action}
        />
        {pasteButton}
      </Screen>
    );
  }

  if (cameraFailed) {
    return (
      <Screen testID="scan-screen">
        <ErrorState
          testID="scan-camera-failed"
          message={t('scan.cameraFailed')}
          onRetry={() => setCameraFailed(false)}
        />
        {pasteButton}
      </Screen>
    );
  }

  return (
    <Screen testID="scan-screen">
      {noNetwork ? <OfflineNotice testID="scan-offline" message={t('offline.needed')} /> : null}
      <AppText>{t('scan.instruction')}</AppText>
      {usable ? (
        <Viewfinder torch={torch} onCode={onCode} onCameraError={() => setCameraFailed(true)} />
      ) : null}
      <Button
        variant="secondary"
        icon={torch ? 'flash' : 'flash-outline'}
        label={t(torch ? 'scan.torchOff' : 'scan.torchOn')}
        onPress={() => setTorch((on) => !on)}
        testID="scan-torch"
      />
      {pasteButton}
    </Screen>
  );
}
