/**
 * Issuer dashboard (landing page after sign-in): credential totals, a status breakdown and the
 * organisation's recent activity, from GET /dashboard/summary (docs/frontend/issuer-portal.md,
 * "Dashboard"). The backend scopes everything to the signed-in staff member's issuer.
 */
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  EmptyState,
  Skeleton,
  StackedBar,
  StatCard,
  type StackedBarSegment,
  type StatTone,
  type StatusSet,
} from '@univault/portal-ui';
import {
  apiErrorMessage,
  formatColomboDateTime,
  formatNumber,
  formatPercent,
  formatRelativeTime,
  PageHeader,
  RouterLink,
} from '@univault/portal-core';
import { useAuth } from '../portal.js';
import {
  CalendarClock,
  CalendarX,
  FileBadge,
  FilePlus2,
  Hourglass,
  Inbox,
  RefreshCw,
  Replace,
  ShieldCheck,
  ShieldX,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  DASHBOARD_SUMMARY_QUERY_KEY,
  fetchDashboardSummary,
  type DashboardSummary,
} from '../api/dashboard.js';
import { activityAction, credentialTypeLabel, shortId } from '../lib/activity.js';
import { STATUS_PRESENTATION } from '../credentials/status.js';

/** Counts are live: refetched after 30 s and whenever the window regains focus. */
export const DASHBOARD_STALE_TIME_MS = 30_000;

type CountKey = keyof DashboardSummary['counts'];
interface CardSpec {
  key: CountKey;
  href: string;
  icon: LucideIcon;
  /** A status set only for a count of that status (as in the breakdown); else a tint. */
  tone: StatTone;
}

const credentialsWith = (effectiveStatus: string) =>
  `/credentials?effectiveStatus=${effectiveStatus}`;

// Each card opens the credential list with the matching effectiveStatus filter. "Issued" has
// no single status (it is active + revoked + superseded + expired) and "expiring soon" no
// filter of its own, so they open the unfiltered list and the Active tab sorted by expiry.
const PRIMARY_CARDS: readonly CardSpec[] = [
  { key: 'issued', href: '/credentials', icon: FileBadge, tone: 'brand' },
  { key: 'active', href: credentialsWith('valid'), icon: ShieldCheck, tone: 'valid' },
  { key: 'revoked', href: credentialsWith('revoked'), icon: ShieldX, tone: 'revoked' },
];
const SECONDARY_CARDS: readonly CardSpec[] = [
  { key: 'awaitingWallet', href: credentialsWith('pending'), icon: Hourglass, tone: 'pending' },
  { key: 'superseded', href: credentialsWith('superseded'), icon: Replace, tone: 'violet' },
  { key: 'expired', href: credentialsWith('expired'), icon: CalendarX, tone: 'expired' },
  {
    key: 'expiringSoon',
    href: `${credentialsWith('valid')}&sort=expires`,
    icon: CalendarClock,
    tone: 'sky',
  },
  { key: 'holders', href: '/holders', icon: Users, tone: 'indigo' },
];

/** Icon tile of an activity row: the colours of the status the credential moved to. */
const ACTIVITY_TILE: Record<StatusSet, string> = {
  valid: 'bg-status-valid-bg text-status-valid',
  expired: 'bg-status-expired-bg text-status-expired',
  revoked: 'bg-status-revoked-bg text-status-revoked',
  pending: 'bg-status-pending-bg text-status-pending',
};

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const { user, api } = useAuth();
  const language = i18n.language;
  const query = useQuery({
    queryKey: [...DASHBOARD_SUMMARY_QUERY_KEY, user?.issuer.id ?? null],
    queryFn: ({ signal }) => fetchDashboardSummary(api, signal),
    staleTime: DASHBOARD_STALE_TIME_MS,
    refetchOnWindowFocus: true,
    enabled: user !== null,
  });
  if (!user) return null; // the protected layout only renders pages for a signed-in user

  const summary = query.data;
  const loading = query.isPending;
  const retry = () => void query.refetch();
  const lastUpdated = summary ? formatColomboDateTime(summary.generatedAt, language) : null;

  const renderCards = (specs: readonly CardSpec[], size: 'lg' | 'md') =>
    specs.map(({ key, href, icon: Icon, tone }) => (
      <li key={key}>
        <StatCard
          label={t(`dashboard.cards.${key}.label`, { days: summary?.expiringSoonDays ?? 30 })}
          value={summary ? formatNumber(summary.counts[key], language) : ''}
          description={t(`dashboard.cards.${key}.description`)}
          href={href}
          linkComponent={RouterLink}
          icon={<Icon className={size === 'lg' ? 'h-5 w-5' : 'h-4 w-4'} />}
          tone={tone}
          {...(size === 'lg' ? { actionLabel: t('dashboard.viewList') } : {})}
          size={size}
          loading={loading}
        />
      </li>
    ));

  const error = query.isError ? apiErrorMessage(query.error, t) : null;
  const errorAlert = error ? (
    <Alert
      variant="destructive"
      role="alert"
      className="mb-6 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium">{t('dashboard.loadFailed')}</p>
        <p>{error.message}</p>
        {error.reference ? <p className="font-mono text-caption">{error.reference}</p> : null}
      </div>
      <Button variant="secondary" onClick={retry} disabled={query.isFetching}>
        {t('common.tryAgain')}
      </Button>
    </Alert>
  ) : null;

  const refreshing = query.isFetching && !loading;
  const firstName = user.displayName.trim().split(/\s+/)[0] ?? user.displayName;
  return (
    <>
      <PageHeader
        eyebrow={t('dashboard.welcome', { name: firstName })}
        title={summary?.issuer.name ?? user.issuer.name}
        {...(lastUpdated ? { description: t('dashboard.lastUpdated', { time: lastUpdated }) } : {})}
        actions={
          <>
            <Button variant="secondary" onClick={retry} disabled={query.isFetching}>
              <RefreshCw
                aria-hidden="true"
                className={cn('h-4 w-4', refreshing && 'animate-spin')}
              />
              {refreshing ? t('dashboard.refreshing') : t('dashboard.refresh')}
            </Button>
            {/* the page's one primary action (the empty state's link is secondary) */}
            <Link to="/credentials/new" className={buttonVariants({ variant: 'primary' })}>
              <FilePlus2 aria-hidden="true" className="h-4 w-4" />
              {t('credentials.issueAction')}
            </Link>
          </>
        }
      />

      {errorAlert}

      {/* Without data and with an error, the alert above is the whole page */}
      {error && !summary ? null : (
        <div className="flex flex-col gap-6" aria-busy={loading}>
          {loading ? (
            <p role="status" className="sr-only">
              {t('dashboard.loading')}
            </p>
          ) : null}

          <ul aria-label={t('dashboard.primaryLabel')} className="grid gap-4 sm:grid-cols-3">
            {renderCards(PRIMARY_CARDS, 'lg')}
          </ul>
          <ul
            aria-label={t('dashboard.secondaryLabel')}
            className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5"
          >
            {renderCards(SECONDARY_CARDS, 'md')}
          </ul>

          {loading ? (
            <div className="flex flex-col gap-6" data-testid="dashboard-skeleton">
              <Skeleton className="h-32" />
              <Skeleton className="h-64" />
            </div>
          ) : summary ? (
            <DashboardDetails summary={summary} />
          ) : null}
        </div>
      )}
    </>
  );
}

/** Breakdown and activity (or the empty state) once the summary has loaded. */
function DashboardDetails({ summary }: { summary: DashboardSummary }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const { counts } = summary;
  const empty = counts.issued === 0 && counts.awaitingWallet === 0;

  const segments: StackedBarSegment[] = (
    [
      ['active', STATUS_PRESENTATION.valid.set],
      ['revoked', STATUS_PRESENTATION.revoked.set],
      ['superseded', STATUS_PRESENTATION.superseded.set],
      ['expired', STATUS_PRESENTATION.expired.set],
    ] as const
  ).map(([key, tone]) => ({
    id: key,
    label: t(`dashboard.cards.${key}.label`),
    value: counts[key],
    valueText: t('dashboard.breakdown.value', {
      count: formatNumber(counts[key], language),
      percent: formatPercent(counts.issued > 0 ? counts[key] / counts.issued : 0, language),
    }),
    tone,
  }));

  const activity =
    summary.recentActivity.length > 0 ? (
      <Card>
        <CardHeader>
          <CardTitle>{t('dashboard.activity.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="divide-y divide-border" data-testid="recent-activity">
            {summary.recentActivity.map((event, index) => {
              const absolute = formatColomboDateTime(event.at, language) ?? event.at;
              const relative = formatRelativeTime(event.at, summary.generatedAt, language);
              const { set, icon: StatusIcon } = STATUS_PRESENTATION[event.toStatus];
              return (
                <li
                  key={`${event.credentialId}-${event.at}-${event.toStatus}-${index}`}
                  className="flex gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-pill',
                      ACTIVITY_TILE[set],
                    )}
                  >
                    <StatusIcon className="h-4 w-4" />
                  </span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="font-medium">{activityAction(event, t)}</p>
                    <p className="text-body-sm text-text-muted">
                      {credentialTypeLabel(event.credentialType, t)}
                      {' · '}
                      <span title={event.credentialId}>
                        {t('dashboard.activity.credential', { id: shortId(event.credentialId) })}
                      </span>
                      {' · '}
                      {event.staffName ?? t('dashboard.activity.byWallet')}
                    </p>
                    <p className="text-body-sm text-text-muted">
                      <time dateTime={event.at}>
                        {relative ? `${relative} · ${absolute}` : absolute}
                      </time>
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </CardContent>
      </Card>
    ) : (
      <Card>
        <CardHeader>
          <CardTitle>{t('dashboard.activity.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-body-sm text-text-muted">{t('dashboard.activity.empty')}</p>
        </CardContent>
      </Card>
    );

  if (empty) {
    return (
      <>
        <EmptyState
          title={t('dashboard.empty.title')}
          description={t('dashboard.empty.description')}
          icon={<Inbox className="h-10 w-10" />}
          action={
            <Link to="/holders" className={buttonVariants({ variant: 'secondary' })}>
              {t('dashboard.empty.action')}
            </Link>
          }
        />
        {/* e.g. a credential revoked before it was ever signed */}
        {summary.recentActivity.length > 0 ? activity : null}
      </>
    );
  }

  return (
    // full width, one above the other: the status bar, then the recent activity
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('dashboard.breakdown.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          {counts.issued > 0 ? (
            <StackedBar label={t('dashboard.breakdown.title')} segments={segments} />
          ) : (
            <p className="text-body-sm text-text-muted">{t('dashboard.breakdown.noneIssued')}</p>
          )}
        </CardContent>
      </Card>
      {activity}
    </div>
  );
}
