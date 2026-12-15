/**
 * One finished verification (/history/:sessionId, Decision 045): reference, template, result and times (the status
 * endpoint), and what happened, step by step (the events endpoint), with the reason in plain words. "View result" for a
 * checked presentation (verified or rejected) opens /sessions/:id/result; its Back returns here with the history's
 * filters. No claim is shown or loaded here. A session the user may not see (another
 * organisation's, or a colleague's for an officer) is "not found", as an unknown one.
 * For a checked presentation, the activity check (Decision 088) as a compact card: its LABEL only, from the history list
 * (fetchHistoryItem); the score and the reasons are on the result page. Advisory: nothing waits for it, and if it cannot be
 * loaded the card is simply not shown.
 */
import { useQuery } from '@tanstack/react-query';
import { ApiError, formatColomboDateTime, PageHeader, QueryProblem } from '@univault/portal-core';
import {
  buttonVariants,
  Card,
  CardContent,
  EmptyState,
  FullPageSpinner,
} from '@univault/portal-ui';
import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useParams } from 'react-router';
import { ActivityCheckCompact } from '../anomaly/ActivityCheck.js';
import {
  fetchHistoryItem,
  fetchSessionEvents,
  zoneOffset,
  type SessionEvent,
} from '../api/history.js';
import {
  fetchSessionStatus,
  isTerminal,
  shortReference,
  type SessionStatus,
} from '../api/sessions.js';
import { ResultBadge } from '../history/ResultBadge.js';
import { useAuth } from '../portal.js';
import { reasonText } from '../verify/reason-texts.js';
import { statusAtOutcome } from '../verify/result-checks.js';
import { HISTORY_PATH } from '../verify/session-states.js';
import { StateBadge } from '../verify/StateBadge.js';
import { ViewResultButton } from '../verify/ViewResultButton.js';

const RESULT_OF = {
  verified: 'accepted',
  rejected: 'rejected',
  declined: 'declined',
  expired: 'expired',
  cancelled: 'cancelled',
} as const;

const notFound = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 400);

export function HistoryDetailPage() {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const { sessionId = '' } = useParams();
  const location = useLocation();
  const search = (location.state as { search?: string } | null)?.search ?? '';
  const back = (
    <Link
      to={{ pathname: HISTORY_PATH, search }}
      className={buttonVariants({ variant: 'secondary' })}
    >
      {t('history.detail.back')}
    </Link>
  );
  const status = useQuery({
    queryKey: ['verifier', 'sessions', 'history', 'detail', sessionId],
    queryFn: async ({ signal }) => {
      const answer = await fetchSessionStatus(api, sessionId, null, signal);
      // without sinceVersion the backend always answers with the status
      return (answer as Exclude<typeof answer, 'unchanged'>).value;
    },
    retry: (count, error) => !notFound(error) && count < 2,
  });
  const events = useQuery({
    queryKey: ['verifier', 'sessions', 'history', 'events', sessionId],
    queryFn: ({ signal }) => fetchSessionEvents(api, sessionId, signal),
    retry: (count, error) => !notFound(error) && count < 2,
  });

  if (notFound(status.error) || notFound(events.error)) {
    return (
      <>
        <PageHeader title={t('history.detail.notFound.title')} />
        <EmptyState
          title={t('history.detail.notFound.title')}
          description={t('history.detail.notFound.description')}
          action={back}
        />
      </>
    );
  }
  if (status.isError || events.isError) {
    return (
      <>
        <PageHeader title={t('nav.verificationHistory')} />
        <QueryProblem
          title={t('history.detail.loadFailed')}
          error={status.error ?? events.error}
          onRetry={() => {
            void status.refetch();
            void events.refetch();
          }}
        />
        <div className="mt-4">{back}</div>
      </>
    );
  }
  if (!status.data || !events.data) return <FullPageSpinner label={t('history.loading')} />;

  return <Detail status={status.data} events={events.data} back={back} language={i18n.language} />;
}

function Detail({
  status,
  events,
  back,
  language,
}: {
  status: SessionStatus;
  events: SessionEvent[];
  back: ReactNode;
  language: string;
}) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const checked = status.state === 'verified' || status.state === 'rejected';
  // the activity check label (advisory): only for a checked presentation; an error or no item = no card
  const activity = useQuery({
    queryKey: ['verifier', 'sessions', 'history', 'activity', status.id],
    queryFn: ({ signal }) => fetchHistoryItem(api, status.id, signal),
    enabled: checked,
    retry: false,
  });
  const when = (iso: string) =>
    t('history.dateTime', {
      time: formatColomboDateTime(iso, language),
      offset: zoneOffset(new Date(iso)),
    });
  const reference = shortReference(status.id);
  const templateName = status.templateName?.[language === 'si' ? 'si' : 'en'];
  return (
    <>
      <PageHeader
        title={t('history.detail.reference', { reference })}
        description={templateName ?? t('history.unknownTemplate')}
      />
      <div className="flex max-w-3xl flex-col gap-6">
        <Card>
          <CardContent className="flex flex-col gap-3 pt-6">
            <div>
              {isTerminal(status.state) ? (
                <ResultBadge
                  state={status.state as keyof typeof RESULT_OF}
                  result={RESULT_OF[status.state as keyof typeof RESULT_OF]}
                />
              ) : (
                <StateBadge state={status.state} />
              )}
            </div>
            <dl className="grid gap-2 text-body-sm sm:grid-cols-[auto_1fr] sm:gap-x-6">
              <dt className="text-text-muted">{t('history.detail.started')}</dt>
              <dd>
                <time dateTime={status.createdAt}>{when(status.createdAt)}</time>
              </dd>
              {status.completedAt ? (
                <>
                  <dt className="text-text-muted">{t('history.detail.ended')}</dt>
                  <dd>
                    <time dateTime={status.completedAt}>{when(status.completedAt)}</time>
                  </dd>
                </>
              ) : null}
            </dl>
          </CardContent>
        </Card>
        {checked && activity.data ? (
          <ActivityCheckCompact label={activity.data.anomalyLabel} />
        ) : null}
        <section aria-labelledby="history-timeline" className="flex flex-col gap-3">
          <h2 id="history-timeline" className="text-h3 font-semibold">
            {t('history.detail.timeline')}
          </h2>
          <ol
            aria-labelledby="history-timeline"
            className="flex flex-col gap-3 border-l-2 border-border pl-4"
          >
            {events.map((event, index) => (
              <li key={`${event.toState}-${index}`} className="flex flex-col gap-0.5">
                <span className="font-medium">{t(`history.timeline.${event.toState}`)}</span>
                {stepReason(event, t) ? (
                  <span className="text-body-sm">{stepReason(event, t)}</span>
                ) : null}
                {statusAtOutcome(event.toState, event.reasonCode) ? (
                  <span
                    className="text-body-sm"
                    data-status-at-outcome={statusAtOutcome(event.toState, event.reasonCode)!}
                  >
                    {t('history.detail.statusAtVerification', {
                      result: t(
                        `result.statusEvidence.results.${statusAtOutcome(event.toState, event.reasonCode)!}`,
                      ),
                    })}
                  </span>
                ) : null}
                <time dateTime={event.at} className="text-body-sm text-text-muted">
                  {when(event.at)}
                </time>
              </li>
            ))}
          </ol>
        </section>
        <div className="flex flex-wrap gap-3">
          {checked ? <ViewResultButton sessionId={status.id} /> : null}
          {back}
        </div>
      </div>
    </>
  );
}

/** The reason of a step in plain words: a failed check's (reason-texts.ts, as everywhere), or how the wallet declined. */
function stepReason(event: SessionEvent, t: TFunction): string | null {
  if (event.toState === 'rejected') return reasonText(t, event.reasonCode);
  if (event.toState !== 'declined') return null;
  // TFunction and the key as never, as reasonText() does: i18next's key types are too deep here
  const key =
    event.reasonCode === 'access_denied'
      ? 'history.declinedReasons.access_denied'
      : 'history.declinedReasons.other';
  return t(key as never);
}
