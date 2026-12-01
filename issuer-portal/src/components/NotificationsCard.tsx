/**
 * Notifications in numbers, for administrators: only what is independent of any wallet being connected (Decision 036).
 * Read once per visit.
 */
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import {
  fetchNotificationStats,
  NOTIFICATION_COUNTS,
  NOTIFICATION_STATS_QUERY_KEY,
} from '../api/notifications.js';
import { useAuth } from '../auth/auth-context.js';
import { formatNumber } from '../lib/format.js';
import { QueryProblem } from './QueryProblem.js';

export function NotificationsCard() {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const issuerId = user?.issuer.id ?? '';
  const query = useQuery({
    queryKey: [...NOTIFICATION_STATS_QUERY_KEY, issuerId],
    queryFn: ({ signal }) => fetchNotificationStats(api, issuerId, signal),
    enabled: user !== null,
    refetchOnWindowFocus: false,
  });
  const stats = query.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('notifications.title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {query.isError ? (
          <QueryProblem
            title={t('notifications.loadFailed')}
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : !stats ? (
          <Skeleton className="h-20" />
        ) : (
          <dl className="grid gap-3 sm:grid-cols-2">
            {NOTIFICATION_COUNTS.map((name) => (
              <div key={name}>
                <dt className="text-body-sm text-text-muted">
                  {t(`notifications.counts.${name}`)}
                </dt>
                <dd className="font-medium">{formatNumber(stats[name], i18n.language)}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="text-body-sm text-text-muted">{t('notifications.note')}</p>
      </CardContent>
    </Card>
  );
}
