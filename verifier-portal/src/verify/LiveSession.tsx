/**
 * The live screen of one verification session (Decision 042, docs/frontend/verifier-portal.md §6): who asks for what,
 * the progress, and the state as the server says it, polled with useVerificationSessionStatus().
 *
 * - pending / request_retrieved: the QR code (only where the session was started: the QR content is never asked for
 *   again) with a countdown on the SERVER's clock and Cancel; the code stays while the holder's phone has the request.
 * - response_received: "Checking response…". Final states: a panel in the state's status colours, no QR code; focus
 *   moves to its heading. A polite live region names every change; the countdown is read out only with one minute left
 *   and at the end.
 * - Nothing of the holder is shown: the status answer has no claims, token or nonce.
 */
import {
  ApiError,
  apiErrorMessage,
  formatColomboTime,
  useNow,
  type Timed,
} from '@univault/portal-core';
import {
  Alert,
  Button,
  buttonVariants,
  Card,
  CardContent,
  cn,
  ConfirmDialog,
  Countdown,
  EmptyState,
  FullPageSpinner,
  FullscreenOverlay,
  QrCode,
  STATUS_SET_CLASSES,
  Stepper,
} from '@univault/portal-ui';
import { Clock, LoaderCircle, Maximize2, QrCode as QrIcon, RefreshCw, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { reasonText } from './reason-texts.js';
import { ViewResultButton } from './ViewResultButton.js';
import { CopyTimingsButton } from './CopyTimingsButton.js';
import { recordDisplayTiming } from './perf-log.js';
import {
  cancelSession,
  isTerminal,
  LAST_MINUTE_SECONDS,
  shortReference,
  showsQr,
  type SessionState,
  type SessionStatus,
} from '../api/sessions.js';
import { useAuth } from '../portal.js';
import {
  progressStep,
  PROGRESS_STEPS,
  SESSIONS_PATH,
  STATE_PRESENTATION,
} from './session-states.js';
import { StateBadge } from './StateBadge.js';
import { useVerificationSessionStatus } from './use-session-status.js';

export interface LiveSessionProps {
  sessionId: string;
  /** Known from the creation: the first poll asks with its version. */
  initial?: Timed<SessionStatus>;
  /** Only on the screen where it was started. */
  qrContent?: string;
  /** A new session is being made. */
  starting?: boolean;
  /** "New QR code": the old session is cancelled first. Only with a QR code. */
  onNew?: () => void;
  /** "Start new verification" (back to the choice of a template). */
  onStartNew: () => void;
  /** Opened from the list: a way back to it. */
  backToList?: boolean;
}

export function LiveSession({
  sessionId,
  initial,
  qrContent,
  starting = false,
  onNew,
  onStartNew,
  backToList = false,
}: LiveSessionProps) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const { status, reconnecting, problem, refresh } = useVerificationSessionStatus(
    sessionId,
    initial,
  );
  const now = useNow(1000);
  const [confirming, setConfirming] = useState<'new' | 'cancel' | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [ending, setEnding] = useState(false);
  const [cancelProblem, setCancelProblem] = useState<unknown>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const previous = useRef<SessionState | null>(null);

  const state = status?.value.state ?? null;
  // Rounded DOWN: never more time than the server allows
  const secondsLeft = status
    ? Math.floor((Date.parse(status.value.expiresAt) - (now + status.offsetMs)) / 1000)
    : 0;
  const qrStage = state !== null && showsQr(state);
  const timeUp = qrStage && secondsLeft <= 0;

  // Only the server's word ends it: at zero, ask at once
  useEffect(() => {
    if (timeUp) refresh();
  }, [timeUp, refresh]);
  // the status drawn in this commit, for the effect below (it runs only when the state changes)
  const latestStatus = useRef(status);
  useEffect(() => {
    latestStatus.current = status;
  }, [status]);
  // From a running session to a final state: to the result
  useEffect(() => {
    if (state && isTerminal(state) && previous.current && !isTerminal(previous.current)) {
      resultHeading.current?.focus();
      // NFR-07 P6 (dev only, memory + console; Decision 067): drawn now, on the server's clock
      const shown = latestStatus.current;
      if (import.meta.env.DEV && shown)
        recordDisplayTiming({
          sessionId: shown.value.id,
          state,
          completedAt: shown.value.completedAt,
          offsetMs: shown.offsetMs,
        });
    }
    previous.current = state;
  }, [state]);

  if (problem === 'not-found') {
    return (
      <EmptyState
        title={t('verify.notFound.title')}
        description={t('verify.notFound.message')}
        action={
          <Link to={SESSIONS_PATH} className={buttonVariants({ variant: 'secondary' })}>
            {t('verify.actions.backToList')}
          </Link>
        }
      />
    );
  }
  // session-ended: the portal signs out and shows the login page
  if (!status || problem === 'session-ended')
    return <FullPageSpinner label={t('verify.loading')} />;

  const { value } = status;
  const language = i18n.language === 'si' ? 'si' : 'en';
  const name = value.templateName?.[language] ?? t('verify.unknownTemplate');
  const busy = ending || starting;
  // Read out only with a minute left and at the end; never the ticking digits
  const announcement =
    secondsLeft <= 0
      ? t('verify.announceExpired')
      : secondsLeft <= LAST_MINUTE_SECONDS
        ? t('verify.announceLastMinute')
        : '';

  /** True when it is cancelled now; otherwise the next status says what happened. */
  const end = async (): Promise<boolean> => {
    setConfirming(null);
    setCancelProblem(null);
    setEnding(true);
    try {
      await cancelSession(api, sessionId);
      return true;
    } catch (error) {
      // answered or ended meanwhile: not a failure, the status says it
      if (!(error instanceof ApiError && error.status === 409)) setCancelProblem(error);
      return false;
    } finally {
      setEnding(false);
      refresh();
    }
  };
  const renew = async () => {
    if (await end()) onNew?.();
  };

  const backLink = backToList ? (
    <Link to={SESSIONS_PATH} className={buttonVariants({ variant: 'secondary' })}>
      {t('verify.actions.backToList')}
    </Link>
  ) : null;

  return (
    <section aria-label={name} className="flex max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-h2 font-semibold">{name}</h2>
          <p className="text-body-sm text-text-muted">
            <time dateTime={value.createdAt}>
              {t('verify.startedAt', { time: formatColomboTime(value.createdAt, i18n.language) })}
            </time>
            {' · '}
            {t('verify.reference')}{' '}
            <span className="font-mono" data-testid="session-reference">
              {shortReference(value.id)}
            </span>
          </p>
        </div>
        <StateBadge state={value.state} />
      </div>

      <Stepper
        label={t('verify.steps.label')}
        steps={PROGRESS_STEPS.map((id) => ({ id, label: t(`verify.steps.${id}`) }))}
        current={progressStep(value)}
        statusLabels={{
          complete: t('verify.steps.complete'),
          current: t('verify.steps.current'),
          upcoming: t('verify.steps.upcoming'),
        }}
      />

      {/* Every change of state, read out once */}
      <p className="sr-only" aria-live="polite" aria-atomic="true" data-testid="state-announcer">
        {t(`verify.states.${value.state}.title`)}
      </p>

      {reconnecting ? (
        <Alert className="flex items-center gap-2" data-testid="reconnecting">
          <RefreshCw aria-hidden="true" className="h-4 w-4 shrink-0" />
          {t('verify.reconnecting')}
        </Alert>
      ) : null}

      {qrStage ? (
        <div className="grid items-start gap-6 lg:grid-cols-[auto_1fr]">
          <Card>
            <CardContent className="flex min-h-72 items-center justify-center p-4 sm:p-6">
              {timeUp ? (
                <Placeholder icon={Clock} title={t('verify.timeUp')} />
              ) : qrContent ? (
                <QrCode value={qrContent} label={t('verify.qrAlt')} size={320} />
              ) : (
                <Placeholder
                  icon={QrIcon}
                  title={t('verify.qrNotShown.title')}
                  message={t('verify.qrNotShown.message')}
                />
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
              <StateMessage state={value.state} />
              <p className="text-body-sm">
                <time dateTime={value.expiresAt}>
                  {t('verify.expiresAt', {
                    time: formatColomboTime(value.expiresAt, i18n.language),
                  })}
                </time>
              </p>
              <Countdown
                seconds={secondsLeft}
                label={t('verify.timeLeft')}
                warning={secondsLeft <= LAST_MINUTE_SECONDS}
                {...(fullScreen ? {} : { announcement })}
              />
              {cancelProblem ? (
                <Alert variant="destructive" role="alert">
                  {t('verify.errors.cancel')} {apiErrorMessage(cancelProblem, t).message}
                </Alert>
              ) : null}
              <div className="flex flex-wrap gap-3">
                {qrContent && !timeUp ? (
                  <Button onClick={() => setFullScreen(true)}>
                    <Maximize2 aria-hidden="true" className="h-4 w-4" />
                    {t('verify.actions.fullScreen')}
                  </Button>
                ) : null}
                {qrContent && onNew ? (
                  <Button variant="secondary" disabled={busy} onClick={() => setConfirming('new')}>
                    <RefreshCw aria-hidden="true" className="h-4 w-4" />
                    {t('verify.actions.new')}
                  </Button>
                ) : null}
                <Button
                  variant="destructive"
                  disabled={busy}
                  onClick={() => setConfirming('cancel')}
                >
                  <XCircle aria-hidden="true" className="h-4 w-4" />
                  {t('verify.actions.cancel')}
                </Button>
                {backLink}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : value.state === 'response_received' ? (
        <Card>
          <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
            <div className="flex items-start gap-3" data-panel="response_received">
              <LoaderCircle
                aria-hidden="true"
                className="mt-0.5 h-6 w-6 shrink-0 animate-spin text-accent motion-reduce:animate-none"
              />
              <div>
                <p className="font-semibold">{t('verify.states.response_received.title')}</p>
                <p className="text-body-sm">{t('verify.states.response_received.message')}</p>
              </div>
            </div>
            {backLink ? <div>{backLink}</div> : null}
          </CardContent>
        </Card>
      ) : (
        <Result
          status={value}
          headingRef={resultHeading}
          starting={starting}
          onStartNew={onStartNew}
          backLink={backLink}
        />
      )}

      <FullscreenOverlay
        open={fullScreen && qrStage && !timeUp && Boolean(qrContent)}
        title={t('verify.fullScreenTitle')}
        closeLabel={t('verify.actions.closeFullScreen')}
        onClose={() => setFullScreen(false)}
      >
        {qrContent ? (
          <QrCode
            value={qrContent}
            label={t('verify.qrAlt')}
            size={560}
            className="max-h-[70vh] w-auto"
          />
        ) : null}
        <Countdown
          seconds={secondsLeft}
          label={t('verify.timeLeft')}
          warning={secondsLeft <= LAST_MINUTE_SECONDS}
          size="large"
          announcement={announcement}
        />
      </FullscreenOverlay>

      <ConfirmDialog
        open={confirming === 'new' && qrStage}
        title={t('verify.confirmNew.title')}
        message={t('verify.confirmNew.message')}
        confirmLabel={t('verify.actions.new')}
        cancelLabel={t('verify.keep')}
        onConfirm={() => void renew()}
        onCancel={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === 'cancel' && qrStage}
        title={t('verify.confirmCancel.title')}
        message={t('verify.confirmCancel.message')}
        confirmLabel={t('verify.actions.cancel')}
        cancelLabel={t('verify.keep')}
        onConfirm={() => void end()}
        onCancel={() => setConfirming(null)}
        tone="destructive"
      />
    </section>
  );
}

function Placeholder({
  icon: Icon,
  title,
  message,
}: {
  icon: typeof Clock;
  title: string;
  message?: string;
}) {
  return (
    <div className="flex max-w-72 flex-col items-center gap-2 text-center">
      <Icon aria-hidden="true" className="h-10 w-10 text-text-muted" />
      <p className="font-semibold">{title}</p>
      {message ? <p className="text-body-sm text-text-muted">{message}</p> : null}
    </div>
  );
}

/** The state of a running session in words (neutral colours: the badge carries the status colour). */
function StateMessage({ state }: { state: SessionState }) {
  const { t } = useTranslation();
  const Icon = STATE_PRESENTATION[state].icon;
  return (
    <div
      data-panel={state}
      className="flex items-start gap-3 rounded-md border border-border bg-surface-sunken p-3"
    >
      <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
      <div>
        <p className="font-medium">{t(`verify.states.${state}.title`)}</p>
        <p className="text-body-sm">{t(`verify.states.${state}.message`)}</p>
      </div>
    </div>
  );
}

/** A final state: its status colours, icon, heading (focused on arrival) and what to do next. */
function Result({
  status,
  headingRef,
  starting,
  onStartNew,
  backLink,
}: {
  status: SessionStatus;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  starting: boolean;
  onStartNew: () => void;
  backLink: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { set, icon: Icon } = STATE_PRESENTATION[status.state];
  const message =
    status.state === 'rejected'
      ? reasonText(t, status.outcome?.reasonCode)
      : t(`verify.states.${status.state}.message`);
  return (
    <div
      data-panel={status.state}
      className={cn('flex flex-col gap-4 rounded-lg p-4 sm:p-6', STATUS_SET_CLASSES[set])}
    >
      <div className="flex items-start gap-3">
        <Icon aria-hidden="true" className="h-8 w-8 shrink-0" />
        <div className="flex flex-col gap-1">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="text-h3 font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {t(`verify.states.${status.state}.title`)}
          </h3>
          <p>{message}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button disabled={starting} onClick={onStartNew}>
          {t('verify.actions.startNew')}
        </Button>
        {status.state === 'verified' || status.state === 'rejected' ? (
          <ViewResultButton sessionId={status.id} />
        ) : null}
        {backLink}
      </div>
      {import.meta.env.DEV ? <CopyTimingsButton /> : null}
    </div>
  );
}
