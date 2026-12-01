/**
 * One verification on screen: the QR code with a countdown on the SERVER's clock, and the status, asked for every
 * 3 s until it ends. The server's status always wins over the countdown. The QR code stays while the holder's phone
 * has the request (it may have to fetch it again).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiErrorMessage, formatColomboTime, useNow } from '@univault/portal-core';
import type { Timed } from '@univault/portal-core';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Countdown,
  FullscreenOverlay,
  QrCode,
} from '@univault/portal-ui';
import {
  CircleCheck,
  Clock,
  Maximize2,
  QrCode as QrIcon,
  RefreshCw,
  Smartphone,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  cancelSession,
  fetchSession,
  isOpenStatus,
  LAST_MINUTE_SECONDS,
  SESSION_POLL_INTERVAL_MS,
  SESSION_QUERY_ROOT,
  sessionQueryKey,
  sessionView,
  type CreatedSession,
  type SessionView,
} from '../api/sessions.js';
import type { RequestTemplate, TemplateText } from '../api/templates.js';
import { useAuth } from '../portal.js';

const ICONS: Record<SessionView, LucideIcon> = {
  waiting: QrIcon,
  opened: Smartphone,
  received: CircleCheck,
  expired: Clock,
  cancelled: XCircle,
};

export function SessionPanel({
  session,
  template,
  starting,
  onNew,
  onBack,
}: {
  session: Timed<CreatedSession>;
  template: RequestTemplate;
  /** A new session is being made. */
  starting: boolean;
  onNew: () => void;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const { sessionId: id, qrContent } = session.value;
  const [confirming, setConfirming] = useState<'new' | 'cancel' | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [ending, setEnding] = useState(false);
  const [problem, setProblem] = useState<unknown>(null);
  const now = useNow(1000);

  const query = useQuery({
    queryKey: sessionQueryKey(id),
    queryFn: ({ signal }) => fetchSession(api, id, signal),
    enabled: ({ state }) => isOpenStatus(state.data?.value.status ?? 'pending'),
    refetchInterval: SESSION_POLL_INTERVAL_MS,
    refetchOnWindowFocus: 'always',
    gcTime: 0,
  });
  useEffect(() => () => queryClient.removeQueries({ queryKey: SESSION_QUERY_ROOT }), [queryClient]);

  // The newest measured offset; rounded DOWN, so that never more time is shown than the server allows
  const { value, offsetMs } = query.data ?? session;
  const secondsLeft = Math.floor((Date.parse(value.expiresAt) - (now + offsetMs)) / 1000);
  const view = sessionView(value.status, secondsLeft);
  const active = view === 'waiting' || view === 'opened';

  // At zero, ask: only the server's answer is final
  const endedHere = view === 'expired' && value.status !== 'expired';
  useEffect(() => {
    if (endedHere) void queryClient.refetchQueries({ queryKey: sessionQueryKey(id) });
  }, [endedHere, id, queryClient]);

  /** True when it is over now; otherwise the screen shows what really happened. */
  const end = async (): Promise<boolean> => {
    setConfirming(null);
    setProblem(null);
    setEnding(true);
    try {
      queryClient.setQueryData(sessionQueryKey(id), await cancelSession(api, id));
      return true;
    } catch (error) {
      // answered or ended meanwhile: not a failure, the status says it
      if (!(error instanceof ApiError && error.status === 409)) setProblem(error);
      await query.refetch();
      return false;
    } finally {
      setEnding(false);
    }
  };
  const renew = async () => {
    if (!active || (await end())) onNew();
  };

  const text = (texts: TemplateText) => (i18n.language === 'si' ? texts.si : texts.en);
  const Icon = ICONS[view];
  const busy = ending || starting;
  const lastMinute = active && secondsLeft <= LAST_MINUTE_SECONDS;
  const announcement = lastMinute
    ? t('verify.announceLastMinute')
    : t('verify.announceMinutes', { minutes: Math.ceil(secondsLeft / 60) });
  const countdown = (size: 'default' | 'large', spoken: boolean) => (
    <Countdown
      seconds={secondsLeft}
      label={t('verify.timeLeft')}
      warning={lastMinute}
      size={size}
      {...(spoken ? { announcement } : {})}
    />
  );

  return (
    <>
      <div className="grid max-w-5xl items-start gap-6 lg:grid-cols-[auto_1fr]">
        <Card>
          <CardContent className="flex min-h-80 min-w-80 items-center justify-center p-6">
            {active ? (
              <QrCode value={qrContent} label={t('verify.qrAlt')} size={320} />
            ) : (
              <div className="flex max-w-72 flex-col items-center gap-2 text-center">
                <Icon aria-hidden="true" className="h-10 w-10 text-text-muted" />
                <p className="font-semibold">{t(`verify.states.${view}.title`)}</p>
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{text(template.name)}</CardTitle>
            <p className="text-body-sm text-text-muted">{text(template.purpose)}</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div
              role="status"
              data-view={view}
              className="flex items-start gap-3 rounded-md border border-border bg-surface-sunken p-3"
            >
              <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
              <div>
                <p className="font-medium">{t(`verify.states.${view}.title`)}</p>
                <p className="text-body-sm">{t(`verify.states.${view}.message`)}</p>
              </div>
            </div>
            {active ? (
              <>
                <p className="text-body-sm">
                  <time dateTime={value.expiresAt}>
                    {t('verify.expiresAt', {
                      time: formatColomboTime(value.expiresAt, i18n.language),
                    })}
                  </time>
                </p>
                {countdown('default', !fullScreen)}
              </>
            ) : null}
            {problem ? (
              <Alert variant="destructive" role="alert">
                {t('verify.errors.cancel')} {apiErrorMessage(problem, t).message}
              </Alert>
            ) : null}
            <div className="flex flex-wrap gap-3">
              {active ? (
                <Button onClick={() => setFullScreen(true)}>
                  <Maximize2 aria-hidden="true" className="h-4 w-4" />
                  {t('verify.actions.fullScreen')}
                </Button>
              ) : null}
              <Button
                variant={active || view === 'received' ? 'secondary' : 'primary'}
                disabled={busy}
                onClick={() => (active ? setConfirming('new') : void renew())}
              >
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
                {t('verify.actions.new')}
              </Button>
              {active ? (
                <Button
                  variant="destructive"
                  disabled={busy}
                  onClick={() => setConfirming('cancel')}
                >
                  <XCircle aria-hidden="true" className="h-4 w-4" />
                  {t('verify.actions.cancel')}
                </Button>
              ) : (
                <Button variant="secondary" disabled={busy} onClick={onBack}>
                  {t('verify.actions.back')}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <FullscreenOverlay
        open={fullScreen && active}
        title={t('verify.fullScreenTitle')}
        closeLabel={t('verify.actions.closeFullScreen')}
        onClose={() => setFullScreen(false)}
      >
        <QrCode
          value={qrContent}
          label={t('verify.qrAlt')}
          size={560}
          className="max-h-[70vh] w-auto"
        />
        {countdown('large', true)}
      </FullscreenOverlay>

      <ConfirmDialog
        open={confirming === 'new' && active}
        title={t('verify.confirmNew.title')}
        message={t('verify.confirmNew.message')}
        confirmLabel={t('verify.actions.new')}
        cancelLabel={t('verify.keep')}
        onConfirm={() => void renew()}
        onCancel={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === 'cancel' && active}
        title={t('verify.confirmCancel.title')}
        message={t('verify.confirmCancel.message')}
        confirmLabel={t('verify.actions.cancel')}
        cancelLabel={t('verify.keep')}
        onConfirm={() => void end()}
        onCancel={() => setConfirming(null)}
        tone="destructive"
      />
    </>
  );
}
