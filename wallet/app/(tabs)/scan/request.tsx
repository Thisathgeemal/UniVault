/**
 * Verification request: who asks, what for, for which claims, and which credentials could answer; then the holder's
 * consent and the sharing (docs/frontend/mobile-wallet.md §30–§31). The request comes from memory
 * (src/verifier/pending-request.ts), never from the route. Leaving it, Decline and every lock forget it; opened without
 * one (a deep link, or after a lock) it says so. Nothing is shown of a request that was not verified.
 *
 * Steps on this one route (a route change would forget the request): review (who asks, the purpose, the credential type
 * and the names of the claims asked for) → consent (exactly the claims that will be shared, with their values, and the
 * credential used) → Share = authenticateForShare() (a biometric or PIN check for THIS share, every time; Decision 048)
 * → sending with its AuthProof → outcome. A cancelled, failed or late authorisation stays on the consent with a
 * message: nothing is built or sent. Decline tells the verifier `access_denied` (in the
 * background). Back, another tab or a lock without a choice send NOTHING: the request is forgotten and the verifier's
 * session expires (mobile-wallet.md §30.1). Once the request has expired, nothing is sent at all, Decline included. Development builds add "Details" under a refusal: the code of the check
 * that failed (never an address, key or value); release builds show the generic message only.
 */
import { useFocusEffect, useRouter } from 'expo-router';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import {
  AppText,
  Button,
  Card,
  ChoiceList,
  Collapsible,
  CredentialCard,
  EmptyState,
  ErrorBoundary,
  ErrorState,
  Icon,
  ListItem,
  LoadingState,
  ProcessingState,
  Screen,
  Section,
  SuccessState,
  Toggle,
  useToast,
  VerifierIdentityCard,
} from '../../../src/components';
import { requestDetailsEnabled } from '../../../src/config/app-info';
import { claimLabel } from '../../../src/credentials/claim-labels';
import { buildClaimView, type ClaimField } from '../../../src/credentials/claim-view';
import { displayStatus, isPastExpiry, USABLE_STATUSES } from '../../../src/credentials/status';
import { isLanguage } from '../../../src/i18n';
import { useNoNetwork } from '../../../src/lib/connectivity';
import { useNow } from '../../../src/lib/use-now';
import type { CredentialSnapshot, NotSentReason } from '../../../src/history/entry';
import { ROUTES } from '../../../src/navigation/routes';
import { endAuthProof, type AuthProof } from '../../../src/security/auth-proof';
import { useAuthenticateForShare, type ShareAuthFailure } from '../../../src/security/share-auth';
import { useTheme } from '../../../src/theme/use-theme';
import { perfMark } from '../../../src/perf/perf-log';
import { useVaultMatches, useVaultRecord, type VaultMatch } from '../../../src/vault/use-vault';
import { requiredClaims, type CredentialQuery } from '../../../src/verifier/dcql';
import {
  clearPendingRequest,
  declineRequest,
  REQUEST_EXPIRY_MARGIN_MS,
  getPendingRequest,
  noteShareStarted,
  noteShareStopped,
  retryRequest,
  sharePendingRequest,
  subscribePendingRequest,
  type ShareChoice,
  type ShareSummary,
} from '../../../src/verifier/pending-request';
import { purposeKey } from '../../../src/verifier/purpose';
import type {
  RequestCheck,
  RequestProblem,
  VerificationRequest,
} from '../../../src/verifier/verification-request';

/** After Share: the request has left memory, so these steps do not depend on it. */
type Sharing =
  { step: 'sending' } | { step: 'done'; summary: ShareSummary; biometricsInvalidated: boolean };

type OnShare = (
  choices: readonly ShareChoice[],
  offline: boolean,
  proof: AuthProof,
  biometricsInvalidated: boolean,
) => Promise<void>;

export default function VerificationRequestScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const pending = useSyncExternalStore(subscribePendingRequest, getPendingRequest);
  const [sharing, setSharing] = useState<Sharing | null>(null);
  // the proof was refused when the share began (too late): back on the consent with the message
  const [late, setLate] = useState(false);
  // a chosen credential became unusable after Share (checked again before signing): back on the consent with the
  // holder's choices, the unusable ones left out
  const [returned, setReturned] = useState<Returned | null>(null);
  const backToScanner = () => router.dismissTo(ROUTES.scan);

  useFocusEffect(useCallback(() => () => clearPendingRequest('left'), [])); // left

  const share: OnShare = async (choices, offline, proof, biometricsInvalidated) => {
    setSharing({ step: 'sending' });
    const summary = await sharePendingRequest(proof, choices, { offline });
    if (summary && 'gone' in summary) {
      // nothing was built or sent
      setReturned((before) => ({
        choices,
        gone: [...(before?.gone ?? []), ...summary.gone],
      }));
      setLate(false);
      setSharing(null);
      return;
    }
    // null: the request was forgotten in the meantime (a lock), or the proof was refused: nothing was sent
    setLate(!summary);
    setSharing(summary ? { step: 'done', summary, biometricsInvalidated } : null);
  };

  return (
    <Screen testID="request-screen">
      {sharing?.step === 'sending' ? (
        <ProcessingState testID="share-sending" message={t('share.sending')} fullScreen />
      ) : sharing?.step === 'done' ? (
        <Outcome
          summary={sharing.summary}
          biometricsInvalidated={sharing.biometricsInvalidated}
          onDone={backToScanner}
          onSecurity={() => router.push(ROUTES.security)}
        />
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
        <ErrorBoundary fallback={() => <RequestCrashed onBack={backToScanner} />}>
          <Ready
            request={pending.request}
            late={late}
            returned={returned}
            onLeave={backToScanner}
            onShare={share}
          />
        </ErrorBoundary>
      )}
    </Screen>
  );
}

/**
 * The request flow failed to render: nothing was shared (sending happens outside this boundary, and the consent sends
 * nothing once it is gone), with the way back to the scanner. Nothing of the error is shown or logged.
 */
function RequestCrashed({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  return (
    <EmptyState
      testID="request-crashed"
      icon="alert-circle-outline"
      title={t('request.crashTitle')}
      message={t('request.crashMessage')}
      action={{ label: t('scan.again'), onPress: onBack }}
    />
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

/** What the consent gets back after a share found a chosen credential no longer usable. */
interface Returned {
  choices: readonly ShareChoice[];
  /** Vault ids of the credentials that cannot be shared any more. */
  gone: readonly string[];
}

function Ready({
  request,
  late,
  returned,
  onLeave,
  onShare,
}: {
  request: VerificationRequest;
  late: boolean;
  returned: Returned | null;
  onLeave: () => void;
  onShare: OnShare;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const toast = useToast();
  const now = useNow(1000);
  const { identity, queries } = request;
  const { data } = useVaultMatches(queries);
  const [consent, setConsent] = useState(late || returned !== null);
  // ends a little before the verifier's clock says so: an answer sent in the last seconds would arrive too late
  const left = Math.ceil((request.endsAt - REQUEST_EXPIRY_MARGIN_MS - now) / 1000);
  const expired = left <= 0;

  const matches = data.state === 'ready' ? data.value : null;
  const drawn = matches !== null;
  useEffect(() => {
    // NFR-07 P1 ends: the review is on screen with the vault's matches (dev builds, memory only; Decision 067)
    if (drawn) perfMark('ready');
  }, [drawn]);
  const usableFor = (query: CredentialQuery) =>
    // only called once the matches are there (answerable, Consent and Matches all wait for them)
    (matches ?? /* istanbul ignore next -- unreachable, see above */ []).filter(
      ({ id, queryId, summary }) =>
        queryId === query.id &&
        USABLE_STATUSES.includes(displayStatus(summary, now)) &&
        !returned?.gone.includes(id),
    );
  const answerable = matches !== null && queries.every((query) => usableFor(query).length > 0);

  const decline = () => {
    // forgets it now and records it in the History (Decision 090); the verifier is told in the background, unless it
    // expired: the verifier's session is over, so nothing is sent
    void declineRequest({ tellVerifier: !expired });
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

  // no usable credential left for a query (e.g. revoked while the consent was open): the review's no-match state
  if (consent && matches && answerable) {
    return (
      <Consent
        request={request}
        initial={returned?.choices ?? null}
        usable={Object.fromEntries(queries.map((query) => [query.id, usableFor(query)]))}
        expired={expired}
        late={late}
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
 * for each query (a choice when there are several), and ONLY the claims asked for (mobile-wallet.md §31.1, Decision 047):
 * required ones with their values and a lock, optional ones behind a switch that is OFF until the holder turns it on
 * (privacy by default; the value is shown only when on), "Not in your credential" for an optional claim it lacks. A live
 * summary counts what will be shared. Choosing another credential turns every optional claim off again. Share asks the
 * holder to authorise THIS share (authenticateForShare(): "Share N details with <verifier>"); cancelled, locked out or
 * expired meanwhile → a message here, nothing built or sent.
 */
function Consent({
  request,
  initial,
  usable,
  expired,
  late,
  countdown,
  onBack,
  onDecline,
  onShare,
}: {
  request: VerificationRequest;
  /** The choices of a share that came back (a chosen credential became unusable); null: the first usable ones. */
  initial: readonly ShareChoice[] | null;
  usable: Record<string, VaultMatch[]>;
  expired: boolean;
  late: boolean;
  countdown: ReactNode;
  onBack: () => void;
  onDecline: () => void;
  onShare: OnShare;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const authenticateForShare = useAuthenticateForShare();
  const offline = useNoNetwork();
  const [chosen, setChosen] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(
      request.queries.map((query) => {
        const before = initial?.find(({ queryId }) => queryId === query.id);
        return [query.id, before?.credentialId ?? usable[query.id]?.[0]?.id ?? null] as const;
      }),
    ),
  );
  // the optional claims turned on, per query: none at first, and none again after another credential is chosen
  const [optional, setOptional] = useState<Record<string, readonly string[]>>(() =>
    Object.fromEntries((initial ?? []).map(({ queryId, optional: on }) => [queryId, on ?? []])),
  );
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<ShareAuthFailure | null>(null);
  // a proof refused when the share began (the screen's `late`) reads like a request that ended meanwhile
  const shownRefusal = refused ?? (late && !busy ? 'expired' : null);
  /**
   * The chosen credential if it is STILL one of the query's usable options. The options are live (the status channel,
   * expiry, deletion): one that left them (revoked, replaced, expired, deleted) is no choice any more, so the holder
   * must choose again ("no longer valid"), its optional claims count as off, and nothing can be shared until then.
   */
  const matchFor = (query: CredentialQuery): VaultMatch | null =>
    (usable[query.id] ?? []).find(({ id }) => id === chosen[query.id]) ?? null;
  const turnedOn = (query: CredentialQuery) => (matchFor(query) ? (optional[query.id] ?? []) : []);
  const choices: ShareChoice[] | null = request.queries.every((query) => matchFor(query))
    ? request.queries.map((query) => ({
        queryId: query.id,
        credentialId: chosen[query.id] as string,
        optional: turnedOn(query),
      }))
    : null;
  // what Share uses once the authorisation is back: the choices as they are THEN, and whether the consent is still here
  const latest = useRef({ choices, mounted: true });
  useEffect(() => {
    latest.current.choices = choices;
  });
  useEffect(() => {
    const state = latest.current;
    state.mounted = true;
    return () => {
      state.mounted = false;
    };
  }, []);
  const requested = request.queries.reduce((sum, query) => sum + query.claims.length, 0);
  const sharing = request.queries.reduce(
    (sum, query) => sum + requiredClaims(query).length + turnedOn(query).length,
    0,
  );

  /** The chosen credentials as the History records them if this Share does not go through (Decision 090). */
  const snapshot = (): CredentialSnapshot[] | undefined =>
    choices?.map(({ queryId, credentialId }) => {
      // every choice is one of the usable matches (`choices` is null otherwise)
      const { summary } = (usable[queryId] ?? []).find(
        ({ id }) => id === credentialId,
      ) as VaultMatch;
      return {
        type: summary.credentialType,
        issuerName: summary.issuerName,
        vaultId: credentialId,
      };
    });

  const share = async () => {
    setBusy(true);
    setRefused(null);
    const chosenThen = snapshot();
    noteShareStarted(chosenThen);
    perfMark('shareTapped'); // NFR-07 P2: the holder's authorisation (human time)
    const result = await authenticateForShare(request, { details: sharing });
    if (result.ok) perfMark('authorised');
    setBusy(false);
    if (!result.ok) {
      setRefused(result.reason); // nothing is built or sent
      noteShareStopped(NOT_SENT[result.reason], chosenThen);
      return;
    }
    const { choices: now, mounted } = latest.current;
    if (!mounted || !now) {
      // a chosen credential became unusable while the holder was confirming (the notice says so), or the consent
      // is gone: nothing is built or sent
      endAuthProof(result.proof);
      noteShareStopped('credential_invalid', chosenThen);
      return;
    }
    await onShare(now, offline, result.proof, result.biometricsInvalidated);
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
        const options = usable[query.id] ?? [];
        const match = matchFor(query);
        const noLonger = chosen[query.id] !== null && !match;
        return (
          <View key={query.id} style={{ gap: theme.space(2) }}>
            {noLonger ? (
              <AppText
                tone="error"
                accessibilityRole="alert"
                testID={`share-no-longer-${query.id}`}
              >
                {t('share.noLongerValid')}
              </AppText>
            ) : null}
            {options.length > 1 || !match ? (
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
                  selected={match?.id ?? ''}
                  onSelect={(id) => {
                    setChosen((now) => ({ ...now, [query.id]: id }));
                    setOptional((now) => ({ ...now, [query.id]: [] }));
                  }}
                />
              </Section>
            ) : null}
            {match ? (
              <SharedClaims
                key={match.id}
                query={query}
                match={match}
                turnedOn={turnedOn(query)}
                onToggle={(name, on) =>
                  setOptional((now) => {
                    const others = (now[query.id] ?? []).filter((other) => other !== name);
                    return { ...now, [query.id]: on ? [...others, name] : others };
                  })
                }
              />
            ) : null}
          </View>
        );
      })}
      <AppText testID="share-only-these">{t('share.onlyThese')}</AppText>
      <AppText variant="label" accessibilityLiveRegion="polite" testID="share-summary">
        {t('share.summary', { shared: sharing, requested })}
      </AppText>
      <AppText tone="muted">{t('request.issuerShown')}</AppText>
      {countdown}
      {shownRefusal ? (
        <AppText tone="error" accessibilityRole="alert" testID={`share-auth-${shownRefusal}`}>
          {t(REFUSED[shownRefusal])}
        </AppText>
      ) : null}
      <View style={{ gap: theme.space(2) }}>
        <Button
          label={t('share.share')}
          disabled={expired || busy || !choices}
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

/** The History's reason when the authorisation did not give a proof (Decision 090). */
const NOT_SENT = {
  cancelled: 'auth_cancelled',
  'locked-out': 'auth_failed',
  expired: 'request_expired',
  'no-pin': 'auth_failed',
} as const satisfies Record<ShareAuthFailure, NotSentReason>;

/** What the consent says when the authorisation did not give a proof. */
const REFUSED = {
  cancelled: 'share.authCancelled',
  'locked-out': 'share.authLockedOut',
  expired: 'share.authExpired',
  'no-pin': 'share.authNoPin',
} as const;

/**
 * The claims one credential is asked for: required ones with their values (decrypted only while shown; ID numbers
 * masked as everywhere) and a lock; optional ones with a switch, off by default, the value shown only when on; an
 * optional claim the credential lacks: "Not in your credential", switch disabled. Nothing else of the credential.
 */
function SharedClaims({
  query,
  match,
  turnedOn,
  onToggle,
}: {
  query: CredentialQuery;
  match: VaultMatch;
  turnedOn: readonly string[];
  onToggle: (name: string, on: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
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
  const disclosed = new Set(decoded.disclosures.map(({ name }) => name));
  const view = buildClaimView(
    { ...decoded, holderKid: record.holderKid, receivedAt: record.receivedAt },
    record.claimLabels ?? [],
    locale,
    now,
  );
  const fields = new Map<string, ClaimField>(
    view.choose.flatMap((group) => group.fields).map((field) => [field.name, field]),
  );
  const row = { gap: theme.space(1), paddingVertical: theme.space(2) };
  return (
    <Card title={title} testID={`share-claims-${query.id}`}>
      {query.claims.map(({ name, required }) => {
        const field = fields.get(name);
        const label = field?.label ?? claimLabel(t, record.claimLabels ?? [], name, locale);
        // ID numbers stay masked, as everywhere in the wallet; only disclosures can be shared
        const value = (field?.masked ?? field?.lines ?? []).map((line) => line.text).join('\n');
        if (required) {
          return (
            <View
              key={name}
              accessible
              accessibilityLabel={t('share.requiredSpoken', { label, value })}
              testID={`share-claim-${name}`}
              style={row}
            >
              <AppText tone="muted">{label}</AppText>
              <AppText>{value}</AppText>
              <View style={[styles.tag, { gap: theme.space(1) }]}>
                <Icon name="lock-closed" size={16} color={theme.colors.textMuted} />
                <AppText tone="muted" testID={`share-required-${name}`}>
                  {t('share.required')}
                </AppText>
              </View>
            </View>
          );
        }
        const present = disclosed.has(name);
        const on = present && turnedOn.includes(name);
        return (
          <View key={name} testID={`share-claim-${name}`} style={[styles.optional, row]}>
            <View style={styles.text}>
              <AppText tone="muted">{label}</AppText>
              {on ? (
                <AppText testID={`share-value-${name}`}>{value}</AppText>
              ) : (
                <AppText tone="muted" testID={`share-off-${name}`}>
                  {t(present ? 'share.optionalOff' : 'share.notInCredential')}
                </AppText>
              )}
              <AppText tone="muted">{t('share.optional')}</AppText>
            </View>
            <Toggle
              label={t('share.optionalSpoken', { label })}
              hint={t(present ? 'share.optionalHint' : 'share.notInCredential')}
              value={on}
              disabled={!present}
              onValueChange={(next) => onToggle(name, next)}
              testID={`share-toggle-${name}`}
            />
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  tag: { flexDirection: 'row', alignItems: 'center' },
  optional: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  text: { flexShrink: 1 },
});

/**
 * How the sharing ended. Nothing technical: no status code, no reason. When the phone's biometrics changed during the
 * authorisation (biometric unlock turned off, the PIN used), an offer to turn it on again in Security settings, which
 * asks for its own authentication there.
 */
function Outcome({
  summary,
  biometricsInvalidated,
  onDone,
  onSecurity,
}: {
  summary: ShareSummary;
  biometricsInvalidated: boolean;
  onDone: () => void;
  onSecurity: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <OutcomeState summary={summary} onDone={onDone} />
      {biometricsInvalidated ? (
        <Card testID="share-reenable">
          <AppText variant="h3" accessibilityRole="header">
            {t('share.reenableTitle')}
          </AppText>
          <AppText tone="muted">{t('share.reenableBody')}</AppText>
          <Button
            variant="secondary"
            label={t('share.reenableAction')}
            onPress={onSecurity}
            testID="share-reenable-open"
          />
        </Card>
      ) : null}
    </>
  );
}

function OutcomeState({ summary, onDone }: { summary: ShareSummary; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const verifier =
    i18n.language === 'si' && summary.verifierNameSi
      ? summary.verifierNameSi
      : summary.verifierName;
  if (summary.outcome === 'accepted') {
    return (
      <>
        <SuccessState
          testID="share-accepted"
          title={t('share.acceptedTitle', { verifier })}
          body={t('share.acceptedBody', { verifier })}
        />
        <Button label={t('share.done')} onPress={onDone} testID="share-done" />
      </>
    );
  }
  if (summary.outcome === 'shared') {
    // delivered, but the verifier said nothing readable about its check: as before Decision 049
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
  const KEYS = {
    rejected: 'rejected',
    refused: 'refused',
    'not-sent': 'notSent',
    mismatch: 'mismatch',
    unknown: 'unknown',
  } as const;
  const key = KEYS[summary.outcome];
  return (
    <ErrorState
      testID={`share-${summary.outcome}`}
      title={t(`share.${key}Title`, { verifier })}
      message={t(`share.${key}Message`, { verifier })}
      onRetry={onDone}
      retryLabel={t('share.done')}
    />
  );
}
