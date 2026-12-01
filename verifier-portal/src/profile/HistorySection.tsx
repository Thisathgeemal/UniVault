/** Who changed which fields, and when UniVault verified the organisation. Names of fields only, no values. */
import { useQuery } from '@tanstack/react-query';
import { formatColomboDateTime, formatList, QueryProblem } from '@univault/portal-core';
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { fetchHistory, HISTORY_QUERY_KEY, type HistoryEntry } from '../api/profile.js';
import { useAuth } from '../portal.js';

export function HistorySection() {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const query = useQuery({
    queryKey: [...HISTORY_QUERY_KEY, user?.organisation.id],
    queryFn: ({ signal }) => fetchHistory(api, signal),
    enabled: user !== null,
  });
  const text = (entry: HistoryEntry) =>
    entry.type === 'changed'
      ? t('profile.history.changed', {
          fields: formatList(
            entry.fields.map((field) => t(`profile.fields.${field}`)),
            i18n.language,
          ),
        })
      : t(`profile.history.${entry.type}`);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('profile.history.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {query.isError ? (
          <QueryProblem
            title={t('profile.history.loadFailed')}
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : !query.data ? (
          <Skeleton className="h-10 w-full" />
        ) : query.data.length === 0 ? (
          <p className="text-body-sm text-text-muted">{t('profile.history.none')}</p>
        ) : (
          <ol className="flex flex-col gap-3" aria-label={t('profile.history.title')}>
            {query.data.map((entry, index) => (
              <li key={`${entry.at}-${index}`} className="border-l-2 border-border pl-3">
                <p>{text(entry)}</p>
                <p className="text-body-sm text-text-muted">
                  <time dateTime={entry.at}>
                    {formatColomboDateTime(entry.at, i18n.language) ?? entry.at}
                  </time>
                  {entry.type === 'changed'
                    ? ` · ${t('profile.history.by', { name: entry.staffName })}`
                    : null}
                </p>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
