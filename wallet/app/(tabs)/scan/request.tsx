/**
 * Verification request: who asks, what for, for which claims, and which credentials could answer; then the holder's
 * consent and the sharing (docs/frontend/mobile-wallet.md §30–§31). The request comes from memory
 * (src/verifier/pending-request.ts), never from the route. Leaving it, Decline and every lock forget it; opened without
 * one (a deep link, or after a lock) it says so. Nothing is shown of a request that was not verified.
 *
 * Steps on this one route (a route change would forget the request): review (who asks, the purpose, the credential type
 * and the names of the claims asked for) → consent (exactly the claims that will be shared, with their values, and the
 * credential used) → Share = authenticate() → sending → outcome. Decline tells the verifier `access_denied` (in the
 * background). Back, another tab or a lock without a choice send NOTHING: the request is forgotten and the verifier's
 * session expires (mobile-wallet.md §30.1). Once the request has expired, nothing is sent at all, Decline included. Development builds add "Details" under a refusal: the code of the check
 * that failed (never an address, key or value); release builds show the generic message only.
 */
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import {
  AppText,
  Button,
  Card,
  ChoiceList,
  Collapsible,
  CredentialCard,
  EmptyState,
  ErrorState,
  ListItem,
  LoadingState,
  ProcessingState,
  Screen,
  Section,
  SuccessState,
  useToast,
  VerifierIdentityCard,
} from '../../../src/components';
import { requestDetailsEnabled } from '../../../src/config/app-info';
import { claimLabel } from '../../../src/credentials/claim-labels';
import { buildClaimView, type ClaimField } from '../../../src/credentials/claim-view';
import { displayStatus, isPastExpiry, type WalletStatus } from '../../../src/credentials/status';
import { isLanguage } from '../../../src/i18n';
import { useNoNetwork } from '../../../src/lib/connectivity';
import { useNow } from '../../../src/lib/use-now';
import { ROUTES } from '../../../src/navigation/routes';
import { useAuthenticate } from '../../../src/security/authenticate';
import { useTheme } from '../../../src/theme/use-theme';
import { useVaultMatches, useVaultRecord, type VaultMatch } from '../../../src/vault/use-vault';
import type { CredentialQuery } from '../../../src/verifier/dcql';
import {
  clearPendingRequest,
  declineRequest,
  REQUEST_EXPIRY_MARGIN_MS,
  getPendingRequest,
  retryRequest,
  sharePendingRequest,
  subscribePendingRequest,
  type ShareChoice,
  type ShareSummary,
} from '../../../src/verifier/pending-request';
import { purposeKey } from '../../../src/verifier/purpose';
import { claimsToShare } from '../../../src/verifier/share';
import type {
  RequestCheck,
  RequestProblem,
  VerificationRequest,
} from '../../../src/verifier/verification-request';

/** After Share: the request has left memory, so these steps do not depend on it. */
type Sharing = { step: 'sending' } | { step: 'done'; summary: ShareSummary };

export default function VerificationRequestScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const pending = useSyncExternalStore(subscribePendingRequest, getPendingRequest);
  const [sharing, setSharing] = useState<Sharing | null>(null);
  const backToScanner = () => router.dismissTo(ROUTES.scan);

  useFocusEffect(useCallback(() => clearPendingRequest, [])); // left

  const share = async (choices: readonly ShareChoice[], offline: boolean) => {
    setSharing({ step: 'sending' });
    const summary = await sharePendingRequest(choices, { offline });
    // null: the request was forgotten in the meantime (a lock): nothing was sent
    setSharing(summary ? { step: 'done', summary } : null);
  };

  return (
    <Screen testID="request-screen">
      {sharing?.step === 'sending' ? (
        <ProcessingState testID="share-sending" message={t('share.sending')} fullScreen />
      ) : sharing?.step === 'done' ? (
        <Outcome summary={sharing.summary} onDone={backToScanner} />
      ) : !pending ? (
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
        <Ready request={pending.request} onLeave={backToScanner} onShare={share} />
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

function Ready({
  request,
  onLeave,
  onShare,
}: {
  request: VerificationRequest;
  onLeave: () => void;
  onShare: (choices: readonly ShareChoice[], offline: boolean) => Promise<void>;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const toast = useToast();
  const now = useNow(1000);
  const { identity, queries } = request;
  const { data } = useVaultMatches(queries);
  const [consent, setConsent] = useState(false);
  // ends a little before the verifier's clock says so: an answer sent in the last seconds would arrive too late
  const left = Math.ceil((request.endsAt - REQUEST_EXPIRY_MARGIN_MS - now) / 1000);
  const expired = left <= 0;

  const matches = data.state === 'ready' ? data.value : null;
  const usableFor = (query: CredentialQuery) =>
    // only called once the matches are there (answerable, Consent and Matches all wait for them)
    (matches ?? /* istanbul ignore next -- unreachable, see above */ []).filter(
      ({ queryId, summary }) =>
        queryId === query.id && USABLE.includes(displayStatus(summary, now)),
    );
  const answerable = matches !== null && queries.every((query) => usableFor(query).length > 0);

  const decline = () => {
    // expired: the verifier's session is over, so nothing is sent (it is only forgotten)
    if (expired) clearPendingRequest();
    else void declineRequest(); // forgets it now; the verifier is told in the background
    toast.show({ message: t('request.declined') });
    onLeave();
  };
  const countdown = expired ? (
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
  );

  if (consent && matches) {
    return (
      <Consent
        request={request}
        usable={Object.fromEntries(queries.map((query) => [query.id, usableFor(query)]))}
        expired={expired}
        countdown={countdown}
        onBack={() => setConsent(false)}
        onDecline={decline}
        onShare={onShare}
      />
    );
  }

  return (
    <>
      <VerifierIdentityCard testID="request-verifier" result={{ ok: true, identity }} />
      <Purpose request={request} testID="request-purpose" />
      <Section title={t('request.fieldsTitle')} testID="request-fields">
        {queries.map((query) => (
          <Requested key={query.id} query={query} />
        ))}
      </Section>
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
              usable={usableFor(query).length > 0}
              now={now}
            />
          ))
        )}
      </Section>
      {countdown}
      <View style={{ gap: theme.space(2) }}>
        <Button
          label={t('request.continue')}
          disabled={expired || !answerable}
          onPress={() => setConsent(true)}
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

/**
 * Why the verifier asks: the wallet's own words for the template the signed request names (src/verifier/purpose.ts),
 * never a text of the request. Unknown or missing: "Purpose not provided" (Continue and Decline stay as they are).
 */
function Purpose({ request, testID }: { request: VerificationRequest; testID: string }) {
  const { t } = useTranslation();
  const key = purposeKey(request.purpose);
  return (
    <Section title={t('request.purposeTitle')} testID={testID}>
      {key ? (
        <>
          <AppText testID={`${testID}-text`}>{t(key)}</AppText>
          <AppText tone="muted">{t('request.purposeHint')}</AppText>
        </>
      ) : (
        <>
          <AppText testID={`${testID}-unknown`}>{t('request.purposeUnknown')}</AppText>
          <AppText tone="muted">{t('request.purposeUnknownHint')}</AppText>
        </>
      )}
    </Section>
  );
}

/** What is asked for: the credential type and the names of the claims, in the holder's words (no values). */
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

/** The holder's credentials for one query, without values. */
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

/**
 * Consent: who asks (with the platform's verified badge or the unverified warning) and the request's purpose, the credential used
 * for each query (a choice when there are several), and EXACTLY the claims that will be shared, with their values. Share
 * asks the holder to authenticate first; a cancelled or failed authentication sends nothing.
 */
function Consent({
  request,
  usable,
  expired,
  countdown,
  onBack,
  onDecline,
  onShare,
}: {
  request: VerificationRequest;
  usable: Record<string, VaultMatch[]>;
  expired: boolean;
  countdown: ReactNode;
  onBack: () => void;
  onDecline: () => void;
  onShare: (choices: readonly ShareChoice[], offline: boolean) => Promise<void>;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const authenticate = useAuthenticate();
  const offline = useNoNetwork();
  const [chosen, setChosen] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      request.queries.map((query) => [query.id, usable[query.id]![0]!.id] as const),
    ),
  );
  const [busy, setBusy] = useState(false);

  const share = async () => {
    setBusy(true);
    const result = await authenticate({ reason: t('share.authReason') });
    setBusy(false);
    if (!result.ok) return; // cancelled or failed: nothing is built or sent
    await onShare(
      request.queries.map((query) => ({ queryId: query.id, credentialId: chosen[query.id]! })),
      offline,
    );
  };

  return (
    <>
      <AppText variant="h2" accessibilityRole="header" testID="share-consent">
        {t('share.consentTitle')}
      </AppText>
      <VerifierIdentityCard
        testID="share-verifier"
        result={{ ok: true, identity: request.identity }}
      />
      <Purpose request={request} testID="share-purpose" />
      {request.queries.map((query) => {
        const options = usable[query.id]!;
        return (
          <View key={query.id} style={{ gap: theme.space(2) }}>
            {options.length > 1 ? (
              <Section title={t('share.choose')} testID={`share-choose-${query.id}`}>
                <ChoiceList
                  choices={options.map(({ id, summary }) => ({
                    value: id,
                    label: t('share.chooseOption', {
                      type: t(`credentialTypes.${summary.credentialType}`),
                      issuer: summary.issuerName,
                    }),
                    testID: `share-option-${id}`,
                  }))}
                  selected={chosen[query.id]!}
                  onSelect={(id) => setChosen((now) => ({ ...now, [query.id]: id }))}
                />
              </Section>
            ) : null}
            <SharedClaims
              key={chosen[query.id]}
              query={query}
              match={options.find(({ id }) => id === chosen[query.id])!}
            />
          </View>
        );
      })}
      <AppText testID="share-only-these">{t('share.onlyThese')}</AppText>
      <AppText tone="muted">{t('request.issuerShown')}</AppText>
      {countdown}
      <View style={{ gap: theme.space(2) }}>
        <Button
          label={t('share.share')}
          disabled={expired || busy}
          loading={busy}
          onPress={() => void share()}
          testID="share-confirm"
        />
        <Button
          variant="secondary"
          label={t('request.decline')}
          onPress={onDecline}
          testID="share-decline"
        />
        <Button variant="text" label={t('share.back')} onPress={onBack} testID="share-back" />
      </View>
    </>
  );
}

/** The claims of one credential that would be shared, with their values (decrypted only while shown). */
function SharedClaims({ query, match }: { query: CredentialQuery; match: VaultMatch }) {
  const { t, i18n } = useTranslation();
  const locale = isLanguage(i18n.language) ? i18n.language : 'en';
  const now = useNow(60_000);
  const { data } = useVaultRecord(match.id);
  const title = t('share.from', {
    type: t(`credentialTypes.${match.summary.credentialType}`),
    issuer: match.summary.issuerName,
  });
  if (data.state === 'loading')
    return <LoadingState testID={`share-loading-${match.id}`} message={t('share.loading')} />;
  if (data.state !== 'ready' || !data.value) {
    return (
      <AppText tone="error" accessibilityRole="alert" testID={`share-unreadable-${match.id}`}>
        {t('share.unreadable')}
      </AppText>
    );
  }
  const { record, decoded } = data.value;
  const names =
    claimsToShare(query, {
      disclosed: new Set(decoded.disclosures.map(({ name }) => name)),
      visible: new Set(Object.keys(decoded.payload)),
    }) ??
    // a match answers the query by the same rule (answers() in dcql.ts), so a claim set always fits
    /* istanbul ignore next -- unreachable: the credential was matched to this query */ [];
  const view = buildClaimView(
    { ...decoded, holderKid: record.holderKid, receivedAt: record.receivedAt },
    record.claimLabels ?? [],
    locale,
    now,
  );
  const fields = new Map<string, ClaimField>(
    view.choose.flatMap((group) => group.fields).map((field) => [field.name, field]),
  );
  return (
    <Card title={title} testID={`share-claims-${query.id}`}>
      {names.map((name) => {
        const field = fields.get(name);
        // ID numbers stay masked, as everywhere in the wallet
        // groupClaims() places every disclosure (the rest in "other") and only disclosures are shared: a field always exists
        const lines =
          field?.masked ?? field?.lines ?? /* istanbul ignore next -- unreachable, see above */ [];
        return (
          <ListItem
            key={name}
            testID={`share-claim-${name}`}
            label={
              field?.label ??
              /* istanbul ignore next -- unreachable: every shared claim has a field (above) */
              claimLabel(t, record.claimLabels ?? [], name, locale)
            }
            title={lines.map((line) => line.text).join('\n')}
          />
        );
      })}
    </Card>
  );
}

/** How the sharing ended. Nothing technical: no status code, no reason. */
function Outcome({ summary, onDone }: { summary: ShareSummary; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const verifier =
    i18n.language === 'si' && summary.verifierNameSi
      ? summary.verifierNameSi
      : summary.verifierName;
  if (summary.outcome === 'shared') {
    return (
      <>
        <SuccessState
          testID="share-shared"
          title={t('share.sharedTitle', { verifier })}
          body={t('share.sharedBody')}
        />
        <Button label={t('share.done')} onPress={onDone} testID="share-done" />
      </>
    );
  }
  const key =
    summary.outcome === 'refused'
      ? 'refused'
      : summary.outcome === 'not-sent'
        ? 'notSent'
        : 'unknown';
  return (
    <ErrorState
      testID={`share-${summary.outcome}`}
      title={t(`share.${key}Title`)}
      message={t(`share.${key}Message`, { verifier })}
      onRetry={onDone}
      retryLabel={t('share.done')}
    />
  );
}
