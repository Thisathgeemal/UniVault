/**
 * Verification history (/history, Decision 045): finished verifications, newest first. The backend applies the scope
 * (administrators: the organisation; officers: their own). Every filter lives in the URL query (Back and a reload keep
 * them); day bounds are sent as instants with the portal's offset. Pages come by "Load more" (the cursor of the page
 * before): the natural fit for a keyset cursor, without a stack of cursors for "Previous". The data is in the query cache
 * (memory) only, never in localStorage or sessionStorage. No claim is in any answer. The Activity column and filter show the
 * advisory activity check label (Decision 088; ?activity= in the URL, `anomaly` to the backend); the Score column and the
 * Sort control (Decision 089; ?sort=score in the URL, `sort=anomaly_score` to the backend: highest first, unscored last).
 */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  fetchStaff,
  formatColomboDateTime,
  PageHeader,
  QueryProblem,
  STAFF_QUERY_KEY,
} from '@univault/portal-core';
import {
  Button,
  Card,
  CardContent,
  DataTable,
  EmptyState,
  Input,
  Label,
  SearchInput,
  Select,
  Skeleton,
  type DataTableColumn,
} from '@univault/portal-ui';
import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  fetchHistory,
  filtersFrom,
  filtersToParams,
  hasFilters,
  HISTORY_ANOMALY_LABELS,
  HISTORY_QUERY_ROOT,
  HISTORY_RESULTS,
  HISTORY_SORTS,
  NO_FILTERS,
  zoneOffset,
  type HistoryFilters,
  type HistoryItem,
} from '../api/history.js';
import {
  credentialTypeNames,
  fetchTemplates,
  TEMPLATES_QUERY_KEY,
  type RequestTemplate,
} from '../api/templates.js';
import { ActivityBadge, ActivityScore } from '../anomaly/ActivityCheck.js';
import { ResultBadge } from '../history/ResultBadge.js';
import { useAuth } from '../portal.js';
import { historyPath } from '../verify/session-states.js';

const REFERENCE = /^[0-9a-f]{4,8}$/i;

export function HistoryPage() {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const filters = filtersFrom(params);
  const isAdmin = user?.role === 'admin';
  const organisation = user?.organisation.id;
  const language = i18n.language === 'si' ? 'si' : 'en';

  const setFilters = (next: HistoryFilters) => setParams(filtersToParams(next));
  const change = (changes: Partial<HistoryFilters>) => setFilters({ ...filters, ...changes });

  const templates = useQuery({
    queryKey: [...TEMPLATES_QUERY_KEY, organisation],
    queryFn: ({ signal }) => fetchTemplates(api, signal),
  });
  const staff = useQuery({
    queryKey: [...STAFF_QUERY_KEY, organisation],
    queryFn: ({ signal }) => fetchStaff(api, 'verifier', signal),
    enabled: isAdmin,
  });
  const history = useInfiniteQuery({
    queryKey: [...HISTORY_QUERY_ROOT, organisation, user?.id, filtersToParams(filters).toString()],
    queryFn: ({ pageParam, signal }) =>
      fetchHistory(api, filters, { isAdmin, cursor: pageParam, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  const typeNames = useMemo(() => credentialTypeNames(templates.data ?? []), [templates.data]);
  const items = history.data?.pages.flatMap((page) => page.items) ?? [];
  const typeOf = (item: HistoryItem) => {
    const name = item.credentialType
      ? (typeNames.get(item.credentialType)?.[language] ?? item.credentialType)
      : t('history.unknownType');
    return item.credentialTypeSource === 'requested'
      ? t('history.requested', { type: name })
      : name;
  };
  const templateOf = (item: HistoryItem) =>
    item.templateName
      ? t('history.templateVersion', {
          name: item.templateName[language],
          version: item.templateVersion,
        })
      : t('history.unknownTemplate');
  const dateOf = (item: HistoryItem) =>
    t('history.dateTime', {
      time: formatColomboDateTime(item.completedAt, i18n.language),
      offset: zoneOffset(new Date(item.completedAt)),
    });
  // the detail page's Back keeps the filters
  const linkState = { search: location.search };
  const open = (item: HistoryItem) => void navigate(historyPath(item.id), { state: linkState });

  const columns: DataTableColumn<HistoryItem>[] = [
    { id: 'date', header: t('history.columns.date'), cell: dateOf },
    {
      id: 'reference',
      header: t('history.columns.reference'),
      cell: (item) => (
        <Link
          to={historyPath(item.id)}
          state={linkState}
          className="font-mono font-semibold text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          onClick={(event) => event.stopPropagation()}
        >
          {item.reference.toUpperCase()}
        </Link>
      ),
    },
    { id: 'template', header: t('history.columns.template'), cell: templateOf },
    { id: 'credential', header: t('history.columns.credential'), cell: typeOf },
    {
      id: 'result',
      header: t('history.columns.result'),
      cell: (item) => <ResultBadge state={item.state} result={item.result} />,
    },
    {
      id: 'activity',
      header: t('activity.column'),
      cell: (item) => <ActivityBadge label={item.anomalyLabel} />,
    },
    {
      id: 'score',
      header: t('activity.scoreColumn'),
      cell: (item) => <ActivityScore score={item.anomalyScore} threshold={item.anomalyThreshold} />,
    },
    ...(isAdmin
      ? [
          {
            id: 'startedBy',
            header: t('history.columns.startedBy'),
            cell: (item: HistoryItem) => item.createdBy.displayName,
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader title={t('nav.verificationHistory')} description={t('history.description')} />
      <div className="flex max-w-6xl flex-col gap-6">
        <Filters
          filters={filters}
          onChange={change}
          onClear={() => setFilters({ ...NO_FILTERS, sort: filters.sort })}
          templates={templates.data ?? []}
          staff={isAdmin ? (staff.data ?? []) : null}
          language={language}
        />
        {history.isError ? (
          <QueryProblem
            title={t('history.loadFailed')}
            error={history.error}
            onRetry={() => void history.refetch()}
          />
        ) : !history.data ? (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              {t('history.loading')}
            </p>
            <div className="hidden sm:block">
              <DataTable
                caption={t('history.caption')}
                columns={columns}
                rows={[]}
                getRowId={(item) => item.id}
                loading
              />
            </div>
            <div className="flex flex-col gap-2 sm:hidden">
              {[0, 1, 2].map((n) => (
                <Skeleton key={n} className="h-24 w-full" />
              ))}
            </div>
          </div>
        ) : items.length === 0 ? (
          hasFilters(filters) ? (
            <EmptyState
              title={t('history.empty.title')}
              description={t('history.empty.description')}
              action={
                <Button
                  variant="secondary"
                  onClick={() => setFilters({ ...NO_FILTERS, sort: filters.sort })}
                >
                  {t('history.filters.clear')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              title={t('history.none.title')}
              description={t('history.none.description')}
            />
          )
        ) : (
          <section aria-label={t('history.caption')} className="flex flex-col gap-3">
            <p
              className="text-body-sm text-text-muted"
              aria-live="polite"
              data-testid="history-count"
            >
              {t('history.shown', { count: items.length })}
              {history.hasNextPage ? ` ${t('history.more')}` : ''}
            </p>
            <div className="hidden sm:block">
              <DataTable
                caption={t('history.caption')}
                columns={columns}
                rows={items}
                getRowId={(item) => item.id}
                onRowClick={open}
              />
            </div>
            <ul className="flex flex-col gap-2 sm:hidden" aria-label={t('history.caption')}>
              {items.map((item) => (
                <li key={item.id}>
                  <Link
                    to={historyPath(item.id)}
                    state={linkState}
                    className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-4 hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold">
                        {item.reference.toUpperCase()}
                      </span>
                      <ResultBadge state={item.state} result={item.result} />
                    </span>
                    <span className="text-body-sm">{templateOf(item)}</span>
                    <span className="flex items-center gap-2 text-body-sm">
                      <span className="text-text-muted">{t('activity.column')}:</span>
                      <ActivityBadge label={item.anomalyLabel} />
                      <span className="text-text-muted">{t('activity.scoreColumn')}:</span>
                      <ActivityScore score={item.anomalyScore} threshold={item.anomalyThreshold} />
                    </span>
                    <span className="text-body-sm text-text-muted">{typeOf(item)}</span>
                    <span className="text-body-sm text-text-muted">{dateOf(item)}</span>
                    {isAdmin ? (
                      <span className="text-body-sm text-text-muted">
                        {t('history.columns.startedBy')}: {item.createdBy.displayName}
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
            {history.hasNextPage ? (
              <Button
                variant="secondary"
                className="self-start"
                disabled={history.isFetchingNextPage}
                onClick={() => void history.fetchNextPage()}
              >
                {history.isFetchingNextPage ? t('history.loadingMore') : t('history.loadMore')}
              </Button>
            ) : (
              <p className="text-body-sm text-text-muted">{t('history.end')}</p>
            )}
          </section>
        )}
      </div>
    </>
  );
}

function Filters({
  filters,
  onChange,
  onClear,
  templates,
  staff,
  language,
}: {
  filters: HistoryFilters;
  onChange: (changes: Partial<HistoryFilters>) => void;
  onClear: () => void;
  templates: readonly RequestTemplate[];
  /** null: not an administrator (no Started by filter). */
  staff: readonly { id: string; displayName: string }[] | null;
  language: 'en' | 'si';
}) {
  const { t } = useTranslation();
  const id = useId();
  const toggle = (result: (typeof HISTORY_RESULTS)[number], on: boolean) =>
    onChange({
      results: on ? [...filters.results, result] : filters.results.filter((r) => r !== result),
    });
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6">
        <h2 className="text-h3 font-semibold">{t('history.filters.title')}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-from`}>{t('history.filters.from')}</Label>
            <Input
              id={`${id}-from`}
              type="date"
              value={filters.from}
              max={filters.to || undefined}
              onChange={(event) => onChange({ from: event.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-to`}>{t('history.filters.to')}</Label>
            <Input
              id={`${id}-to`}
              type="date"
              value={filters.to}
              min={filters.from || undefined}
              onChange={(event) => onChange({ to: event.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-template`}>{t('history.filters.template')}</Label>
            <Select
              id={`${id}-template`}
              value={filters.templateId}
              onChange={(event) => onChange({ templateId: event.target.value })}
            >
              <option value="">{t('history.filters.anyTemplate')}</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name[language]}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-activity`}>{t('activity.filter.label')}</Label>
            <Select
              id={`${id}-activity`}
              value={filters.activity}
              onChange={(event) =>
                onChange({ activity: event.target.value as HistoryFilters['activity'] })
              }
            >
              <option value="">{t('activity.filter.all')}</option>
              {HISTORY_ANOMALY_LABELS.map((label) => (
                <option key={label} value={label}>
                  {t(`activity.filter.${label}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-sort`}>{t('activity.sort.label')}</Label>
            <Select
              id={`${id}-sort`}
              value={filters.sort}
              onChange={(event) => onChange({ sort: event.target.value as HistoryFilters['sort'] })}
            >
              {HISTORY_SORTS.map((sort) => (
                <option key={sort} value={sort}>
                  {t(`activity.sort.${sort}`)}
                </option>
              ))}
            </Select>
          </div>
          {staff ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-staff`}>{t('history.filters.startedBy')}</Label>
              <Select
                id={`${id}-staff`}
                value={filters.createdBy}
                onChange={(event) => onChange({ createdBy: event.target.value })}
              >
                <option value="">{t('history.filters.anyone')}</option>
                {staff.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.displayName}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-body-sm font-medium">{t('history.filters.result')}</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {HISTORY_RESULTS.map((result) => (
              <label key={result} className="flex min-h-10 items-center gap-2 text-body">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={filters.results.includes(result)}
                  onChange={(event) => toggle(result, event.target.checked)}
                />
                {t(`history.results.${result}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-col gap-1 sm:max-w-sm">
          <SearchInput
            label={t('history.filters.reference')}
            value={filters.reference.toUpperCase()}
            clearLabel={t('history.filters.clearReference')}
            onSearch={(value) => {
              // fewer than 4 characters (or not of a reference): no search yet
              if (value === '' || REFERENCE.test(value))
                onChange({ reference: value.toLowerCase() });
            }}
          />
          <p className="text-caption text-text-muted">{t('history.filters.referenceHint')}</p>
        </div>
        {hasFilters(filters) ? (
          <Button variant="text" className="self-start" onClick={onClear}>
            {t('history.filters.clear')}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
