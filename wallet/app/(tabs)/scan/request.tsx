/**
 * Verification request: who asks, what for, for which claims, and which credentials could answer. The request comes from
 * memory (src/verifier/pending-request.ts), never from the route. Leaving it, Decline and every lock forget it; opened
 * without one (a deep link, or after a lock) it says so. Nothing is shown of a request that was not verified.
 * Continue is a placeholder: nothing can be shared yet. Decline tells the verifier `access_denied` (in the background). Development builds add "Details" under a refusal: the code of the
 * check that failed (never an address, key or value); release builds show the generic message only.
 */
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import {
  AppText,
  Button,
  Card,
  Collapsible,
  CredentialCard,
  EmptyState,
  ErrorState,
  ListItem,
  LoadingState,
  Screen,
  Section,
  useToast,
  VerifierIdentityCard,
} from '../../../src/components';
import { requestDetailsEnabled } from '../../../src/config/app-info';
import { claimLabel } from '../../../src/credentials/claim-labels';
import { displayStatus, isPastExpiry, type WalletStatus } from '../../../src/credentials/status';
import { isLanguage } from '../../../src/i18n';
import { useNow } from '../../../src/lib/use-now';
import { ROUTES } from '../../../src/navigation/routes';
import { useTheme } from '../../../src/theme/use-theme';
import { useVaultMatches, type VaultMatch } from '../../../src/vault/use-vault';
import type { CredentialQuery } from '../../../src/verifier/dcql';
import {
  clearPendingRequest,
  declineRequest,
  getPendingRequest,
  retryRequest,
  subscribePendingRequest,
} from '../../../src/verifier/pending-request';
import type {
  RequestCheck,
  RequestProblem,
  VerificationRequest,
} from '../../../src/verifier/verification-request';

export default function VerificationRequestScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const pending = useSyncExternalStore(subscribePendingRequest, getPendingRequest);
  const backToScanner = () => router.dismissTo(ROUTES.scan);

  useFocusEffect(useCallback(() => clearPendingRequest, [])); // left

  return (
    <Screen testID="request-screen">
      {!pending ? (
        <EmptyState
          testID="request-none"
          icon="qr-code-outline"
          title={t('request.noneTitle')}
          message={t('request.noneMessage')}
          action={{ label: t('scan.again'), onPress: backToScanner }}
        />
      ) : pending.phase === 'checking' ? (
        <LoadingState testID="request-checking" message={t('request.checking')} />
      ) : pending.phase === 'problem' ? (
        <Problem problem={pending.problem} check={pending.check} onScanAgain={backToScanner} />
      ) : (
        <Ready request={pending.request} onLeave={backToScanner} />
      )}
    </Screen>
  );
}

function Problem({
  problem,
  check,
  onScanAgain,
}: {
  problem: RequestProblem;
  check: RequestCheck;
  onScanAgain: () => void;
}) {
  const { t } = useTranslation();
  // inline __DEV__: Metro drops the Details from release bundles
  const details = __DEV__ && requestDetailsEnabled() ? <ProblemDetails check={check} /> : null;
  if (problem === 'ended' || problem === 'unsupported' || problem === 'not-configured') {
    const key = problem === 'not-configured' ? 'notConfigured' : problem;
    return (
      <>
        <ErrorState
          testID={`request-${problem}`}
          title={t(`request.${key}.title`)}
          message={t(`request.${key}.message`)}
          onRetry={onScanAgain}
          retryLabel={t('scan.again')}
        />
        {details}
      </>
    );
  }
  const network = problem === 'network';
  return (
    <>
      <VerifierIdentityCard
        testID={`request-${problem}`}
        result={{ ok: false, problem: network ? 'network' : 'invalid' }}
        onRetry={retryRequest}
      />
      {network ? null : <Button label={t('scan.again')} onPress={onScanAgain} />}
      {details}
    </>
  );
}

/** Development builds only: which check failed, as a fixed code. */
function ProblemDetails({ check }: { check: RequestCheck }) {
  const { t } = useTranslation();
  return (
    <Collapsible title={t('request.details.title')} testID="request-details">
      <AppText tone="muted">{t('request.details.devOnly')}</AppText>
      <AppText testID="request-details-check" selectable={false}>
        {t('request.details.check', { check })}
      </AppText>
    </Collapsible>
  );
}

const USABLE: readonly WalletStatus[] = ['valid', 'notChecked'];

function Ready({ request, onLeave }: { request: VerificationRequest; onLeave: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const toast = useToast();
  const now = useNow(1000);
  const { identity, queries } = request;
  const { data } = useVaultMatches(queries);
  const left = Math.ceil((request.endsAt - now) / 1000);
  const expired = left <= 0;

  const matches = data.state === 'ready' ? data.value : null;
  const usable = (query: CredentialQuery) =>
    matches?.some(
      ({ queryId, summary }) =>
        queryId === query.id && USABLE.includes(displayStatus(summary, now)),
    ) ?? false;
  const answerable = queries.every(usable);

  const decline = () => {
    void declineRequest(); // forgets it now; the verifier is told in the background
    toast.show({ message: t('request.declined') });
    onLeave();
  };

  return (
    <>
      <VerifierIdentityCard testID="request-verifier" result={{ ok: true, identity }} />
      {queries.map((query) => (
        <Requested key={query.id} query={query} />
      ))}
      <AppText tone="muted">{t('request.issuerShown')}</AppText>
      <Section title={t('request.yours')} testID="request-credentials">
        {data.state === 'failed' || data.state === 'unreadable' ? (
          <AppText tone="error" accessibilityRole="alert" testID="request-vault-failed">
            {t('request.vaultFailed')}
          </AppText>
        ) : !matches ? (
          <LoadingState testID="request-matching" />
        ) : (
          queries.map((query) => (
            <Matches
              key={query.id}
              query={query}
              matches={matches.filter(({ queryId }) => queryId === query.id)}
              usable={usable(query)}
              now={now}
            />
          ))
        )}
      </Section>
      {expired ? (
        <AppText tone="error" accessibilityRole="alert" testID="request-expired">
          {t('request.expired')}
        </AppText>
      ) : (
        <AppText
          testID="request-countdown"
          // read as whole minutes: the ticking seconds are for the eye
          accessibilityLabel={t('request.minutesLeft', { count: Math.ceil(left / 60) })}
        >
          {t('request.timeLeft', {
            time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`,
          })}
        </AppText>
      )}
      <View style={{ gap: theme.space(2) }}>
        <Button
          label={t('request.continue')}
          disabled={expired || !answerable}
          onPress={() => toast.show({ message: t('request.notYet') })}
          testID="request-continue"
        />
        <Button
          variant="secondary"
          label={t('request.decline')}
          onPress={decline}
          testID="request-decline"
        />
      </View>
    </>
  );
}

/** What is asked for, in the holder's words. */
function Requested({ query }: { query: CredentialQuery }) {
  const { t, i18n } = useTranslation();
  const locale = isLanguage(i18n.language) ? i18n.language : 'en';
  const types = query.types.map((type) => t(`credentialTypes.${type}`)).join(' / ');
  return (
    <Card title={t('request.asksFor', { type: types })} testID={`request-claims-${query.id}`}>
      {query.claims.length === 0 ? <AppText>{t('request.noClaims')}</AppText> : null}
      {query.claims.map(({ name, required }) => {
        return (
          <ListItem
            key={name}
            title={claimLabel(t, [], name, locale)}
            value={t(required ? 'request.required' : 'request.optional')}
            testID={`request-claim-${name}`}
          />
        );
      })}
    </Card>
  );
}

/** The holder's credentials for one query. Without values: choosing what to share comes later. */
function Matches({
  query,
  matches,
  usable,
  now,
}: {
  query: CredentialQuery;
  matches: VaultMatch[];
  usable: boolean;
  now: number;
}) {
  const { t } = useTranslation();
  if (matches.length === 0) {
    return (
      <AppText accessibilityRole="alert" testID={`request-no-match-${query.id}`}>
        {t('request.noMatch')}
      </AppText>
    );
  }
  return (
    <>
      {matches.map(({ id, summary }) => (
        <CredentialCard
          key={id}
          testID={`request-match-${id}`}
          issuerName={summary.issuerName}
          typeLabel={t(`credentialTypes.${summary.credentialType}`)}
          holderName={summary.holderDisplayName}
          expiresAt={summary.expiresAt}
          status={displayStatus(summary, now)}
          pastExpiry={isPastExpiry(summary.expiresAt, now)}
        />
      ))}
      {usable ? null : (
        <AppText accessibilityRole="alert" testID={`request-unusable-${query.id}`}>
          {t('request.unusable')}
        </AppText>
      )}
    </>
  );
}
