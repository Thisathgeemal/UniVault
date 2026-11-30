/**
 * Receiving a credential: loading → review → (authenticate) → adding → added, or an error. Everything
 * comes from the flow's state in memory (src/offers/receive-flow.ts), never from the route. Leaving the
 * screen ends the flow, except while the credential is being added: then Back is off and the flow goes on
 * (the code is used, so stopping would lose the credential).
 */
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, View } from 'react-native';
import {
  AppText,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  ListItem,
  OfflineNotice,
  ProcessingState,
  Screen,
  Section,
  SuccessState,
} from '../../../src/components';
import { claimText, groupClaims } from '../../../src/credentials/claims';
import { formatDate } from '../../../src/lib/format';
import { useNoNetwork } from '../../../src/lib/connectivity';
import { ROUTES } from '../../../src/navigation/routes';
import { localised, type IssuerPlan } from '../../../src/offers/issuer-metadata';
import { displayText } from '../../../src/offers/parse-offer';
import {
  acceptOffer,
  endReceiving,
  getReceiveState,
  retryReceiving,
  subscribeReceive,
  type ReceivedCredential,
  type ReceiveProblem,
} from '../../../src/offers/receive-flow';
import { useAuthenticate } from '../../../src/security/authenticate';
import { useTheme } from '../../../src/theme/use-theme';

/** The issuer's own name for a claim in the wallet's language, else the claim's technical name. */
function useClaimName(plan: IssuerPlan) {
  const { i18n } = useTranslation();
  return (name: string) =>
    localised(plan.claims.find((claim) => claim.name === name)?.display ?? [], i18n.language) ||
    displayText(name);
}

export default function ReceiveCredentialScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const state = useSyncExternalStore(subscribeReceive, getReceiveState);
  const working = state.step === 'working';
  const backToScanner = useCallback(() => router.dismissTo(ROUTES.scan), [router]);

  useFocusEffect(
    useCallback(
      () => () => {
        if (getReceiveState().step !== 'working') endReceiving();
      },
      [],
    ),
  );

  useEffect(() => {
    if (!working) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [working]);

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: !working, headerBackVisible: !working }} />
      {working || state.step === 'loading' ? (
        <Screen testID="receive-screen" scroll={false}>
          <ProcessingState
            fullScreen
            testID={working ? 'receive-working' : 'receive-loading'}
            message={t(working ? 'receive.working' : 'receive.loading')}
          />
        </Screen>
      ) : null}
      {state.step === 'review' ? <Review plan={state.plan} onDecline={backToScanner} /> : null}
      {state.step === 'success' ? <Added plan={state.plan} received={state.received} /> : null}
      {state.step === 'error' ? (
        <Problem reason={state.reason} canRetry={state.canRetry} onLeave={backToScanner} />
      ) : null}
      {state.step === 'none' ? (
        <Screen testID="receive-screen">
          <EmptyState
            testID="receive-none"
            icon="qr-code-outline"
            title={t('offer.noneTitle')}
            message={t('offer.noneMessage')}
            action={{ label: t('scan.again'), onPress: backToScanner }}
          />
        </Screen>
      ) : null}
    </>
  );
}

function Review({ plan, onDecline }: { plan: IssuerPlan; onDecline: () => void }) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const authenticate = useAuthenticate();
  const claimName = useClaimName(plan);
  const [busy, setBusy] = useState(false);
  const noNetwork = useNoNetwork();
  const name = localised(plan.issuerDisplay, i18n.language);

  const accept = async () => {
    setBusy(true);
    const result = await authenticate({ reason: t('receive.authReason') });
    setBusy(false);
    if (result.ok) acceptOffer(); // nothing to do if the wallet was locked meanwhile
  };

  return (
    <Screen testID="receive-screen">
      <View style={{ gap: theme.space(1) }}>
        <AppText tone="muted">{t('offer.from')}</AppText>
        <AppText variant="h2" accessibilityRole="header" testID="receive-issuer">
          {name || plan.issuerHost}
        </AppText>
        {name ? (
          <AppText tone="muted" testID="receive-host">
            {plan.issuerHost}
          </AppText>
        ) : null}
      </View>
      <Section title={t(`credentialTypes.${plan.type}`)} testID="receive-type">
        <AppText>{t('receive.contains')}</AppText>
        <Card testID="receive-claims">
          {plan.claims.map((claim) => (
            <ListItem key={claim.name} title={claimName(claim.name)} />
          ))}
        </Card>
      </Section>
      <View style={{ gap: theme.space(2) }}>
        <AppText testID="receive-choice">{t('receive.choice')}</AppText>
        <AppText>{t('offer.trust')}</AppText>
      </View>
      {noNetwork ? <OfflineNotice testID="receive-offline" message={t('offline.needed')} /> : null}
      <View style={{ gap: theme.space(2) }}>
        <Button
          label={t('receive.accept')}
          disabled={busy || noNetwork}
          onPress={() => void accept()}
          testID="receive-accept"
        />
        <Button
          variant="secondary"
          label={t('receive.decline')}
          disabled={busy}
          onPress={() => {
            endReceiving();
            onDecline();
          }}
          testID="receive-decline"
        />
      </View>
    </Screen>
  );
}

function Added({ plan, received }: { plan: IssuerPlan; received: ReceivedCredential }) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const claimName = useClaimName(plan);
  const issuer =
    received.issuerName ?? (localised(plan.issuerDisplay, i18n.language) || plan.issuerHost);
  const type = t(`credentialTypes.${received.type}`);

  const leaveTo = (path: string) => {
    router.dismissTo(ROUTES.scan); // the Scan tab starts over
    router.navigate(path, { withAnchor: true });
  };

  return (
    <Screen testID="receive-screen">
      <SuccessState
        testID="receive-success"
        titleTestID="receive-success-title"
        title={t('receive.added')}
        body={t('receive.addedBody', { issuer, type })}
      />
      <Section title={t('claims.always')}>
        <Card>
          <ListItem label={t('credentials.fields.issuer')} title={issuer} />
          <ListItem label={t('credentials.fields.type')} title={type} />
          <ListItem
            label={t('claims.issued')}
            title={formatDate(received.issuedAt, i18n.language)}
          />
          <ListItem
            label={t('credentials.fields.expires')}
            title={formatDate(received.expiresAt, i18n.language)}
          />
        </Card>
      </Section>
      {groupClaims(received.type, received.disclosed).map((group) => (
        <Section key={group.id} title={t(`claims.groups.${group.id}`)}>
          <Card testID={`receive-group-${group.id}`}>
            {group.claims.map((claim) => (
              <View key={claim.name} style={{ gap: theme.space(1) }}>
                <ListItem
                  label={claimName(claim.name)}
                  title={claimText(t, claim, i18n.language)}
                />
                <Badge
                  tone="neutral"
                  icon="options-outline"
                  label={t('claims.youChoose')}
                  testID={`receive-badge-${claim.name}`}
                />
              </View>
            ))}
          </Card>
        </Section>
      ))}
      <View style={{ gap: theme.space(2) }}>
        <Button
          label={t('receive.view')}
          onPress={() => leaveTo(ROUTES.credential(received.vaultId))}
          testID="receive-view"
        />
        <Button
          variant="secondary"
          label={t('receive.done')}
          onPress={() => leaveTo(ROUTES.credentials)}
          testID="receive-done"
        />
      </View>
    </Screen>
  );
}

function Problem({
  reason,
  canRetry,
  onLeave,
}: {
  reason: ReceiveProblem;
  canRetry: boolean;
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Screen testID="receive-screen">
      <ErrorState
        testID={`receive-error-${reason}`}
        title={t('receive.errorTitle')}
        message={t(`receive.problem.${reason}`)}
        onRetry={canRetry ? retryReceiving : onLeave}
        retryLabel={t(canRetry ? 'common.tryAgain' : 'offer.backToScanner')}
      />
      {canRetry ? (
        <Button
          variant="secondary"
          label={t('common.cancel')}
          onPress={onLeave}
          testID="receive-cancel"
        />
      ) : null}
    </Screen>
  );
}
