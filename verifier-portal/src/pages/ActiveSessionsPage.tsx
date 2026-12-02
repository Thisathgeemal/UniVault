/**
 * Active verifications (/sessions, Decision 042): the organisation's verifications in progress and those that ended in
 * the last 24 hours, refreshed every 5 s while the tab is visible. A row opens the live screen (/sessions/:id).
 */
import {
  formatColomboTime,
  PageHeader,
  QueryProblem,
  useNow,
  type Timed,
} from '@univault/portal-core';
import { buttonVariants, EmptyState, formatCountdown, FullPageSpinner } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { SessionList, SessionListItem } from '../api/sessions.js';
import { HISTORY_PATH, sessionPath } from '../verify/session-states.js';
import { StateBadge } from '../verify/StateBadge.js';
import { useActiveVerificationSessions } from '../verify/use-active-sessions.js';

export function ActiveSessionsPage() {
  const { t } = useTranslation();
  const { active, recent } = useActiveVerificationSessions();
  const now = useNow(1000);

  return (
    <>
      <PageHeader title={t('nav.activeVerifications')} description={t('sessions.description')} />
      <div className="flex max-w-4xl flex-col gap-8">
        <section aria-labelledby="sessions-active" className="flex flex-col gap-3">
          <h2 id="sessions-active" className="text-h3 font-semibold">
            {t('sessions.active')}
          </h2>
          {active.isError ? (
            <QueryProblem
              title={t('sessions.loadFailed')}
              error={active.error}
              onRetry={() => void active.refetch()}
            />
          ) : !active.data ? (
            <FullPageSpinner label={t('sessions.loading')} />
          ) : active.data.value.sessions.length === 0 ? (
            <EmptyState
              title={t('sessions.empty.title')}
              description={t('sessions.empty.description')}
              action={
                <Link to="/verify" className={buttonVariants({ variant: 'primary' })}>
                  {t('verify.start')}
                </Link>
              }
            />
          ) : (
            <Rows list={active.data} now={now} kind="active" />
          )}
        </section>
        <section aria-labelledby="sessions-recent" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="sessions-recent" className="text-h3 font-semibold">
              {t('sessions.recent')}
            </h2>
            <Link
              to={HISTORY_PATH}
              className="text-body-sm font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {t('history.viewAll')}
            </Link>
          </div>
          {recent.isError ? (
            <QueryProblem
              title={t('sessions.loadFailed')}
              error={recent.error}
              onRetry={() => void recent.refetch()}
            />
          ) : !recent.data ? (
            <FullPageSpinner label={t('sessions.loading')} />
          ) : recent.data.value.sessions.length === 0 ? (
            <p className="text-body-sm text-text-muted">{t('sessions.recentEmpty')}</p>
          ) : (
            <Rows list={recent.data} now={now} kind="recent" />
          )}
        </section>
      </div>
    </>
  );
}

function Rows({
  list,
  now,
  kind,
}: {
  list: Timed<SessionList>;
  now: number;
  kind: 'active' | 'recent';
}) {
  return (
    <ul className="flex flex-col gap-2">
      {list.value.sessions.map((item) => (
        <li key={item.id}>
          <Row item={item} secondsLeft={secondsLeft(item, now + list.offsetMs)} kind={kind} />
        </li>
      ))}
    </ul>
  );
}

const secondsLeft = (item: SessionListItem, serverNow: number) =>
  Math.max(0, Math.floor((Date.parse(item.expiresAt) - serverNow) / 1000));

function Row({
  item,
  secondsLeft: left,
  kind,
}: {
  item: SessionListItem;
  secondsLeft: number;
  kind: 'active' | 'recent';
}) {
  const { t, i18n } = useTranslation();
  const name =
    item.templateName?.[i18n.language === 'si' ? 'si' : 'en'] ?? t('verify.unknownTemplate');
  return (
    <Link
      to={sessionPath(item.id)}
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4 hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:flex-row sm:items-center sm:justify-between"
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className="font-semibold">{name}</span>
        <span className="text-body-sm text-text-muted">
          {t('sessions.createdBy', { name: item.createdBy })}
          {' · '}
          <time dateTime={item.createdAt}>
            {t('sessions.started', { time: formatColomboTime(item.createdAt, i18n.language) })}
          </time>
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-3">
        <StateBadge state={item.state} />
        {kind === 'active' ? (
          <span className="text-body-sm">
            {t('sessions.remaining')}{' '}
            <span className="font-mono font-semibold tabular-nums">{formatCountdown(left)}</span>
          </span>
        ) : (
          // recent = final: completedAt is always set (a CHECK of migration 0018)
          <time className="text-body-sm" dateTime={item.completedAt!}>
            {t('sessions.completed', {
              time: formatColomboTime(item.completedAt!, i18n.language),
            })}
          </time>
        )}
      </span>
    </Link>
  );
}
