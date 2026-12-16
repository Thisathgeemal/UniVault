/**
 * Recovery cases (/recovery-cases; Decisions 085–087, 091, 093; docs/frontend/issuer-portal.md §14): the organisation's
 * lost-device recovery cases, newest first, in four queues with their counts (Awaiting approval, Waiting for holder,
 * Completed, Cancelled or expired) and a search by holder name or reference. Queue and search are in the URL
 * (?queue=…&q=…). Officers and administrators see them; opening a case is the page's one primary action;
 * administrators can export the cases of a period as CSV (no claims, references or holder data).
 */
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  buttonVariants,
  DataTable,
  EmptyState,
  FilterTabs,
  SearchInput,
  type DataTableColumn,
} from '@univault/portal-ui';
import { apiErrorMessage, formatColomboDateTime, PageHeader } from '@univault/portal-core';
import { Download, LifeBuoy, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  listRecoveryCases,
  RECOVERY_CASES_QUERY_KEY,
  RECOVERY_QUEUES,
  type RecoveryCaseSummary,
  type RecoveryQueue,
} from '../../api/recovery-cases.js';
import { useAuth } from '../../portal.js';
import { ExportDialog } from '../../recovery/ExportDialog.js';

const isQueue = (value: string | null): value is RecoveryQueue =>
  (RECOVERY_QUEUES as readonly (string | null)[]).includes(value);

export function RecoveryCasesPage() {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [exporting, setExporting] = useState(false);
  const raw = params.get('queue');
  const queue = isQueue(raw) ? raw : undefined;
  const q = (params.get('q') ?? '').trim().slice(0, 100);

  const query = useInfiniteQuery({
    queryKey: [...RECOVERY_CASES_QUERY_KEY, 'list', user?.issuer.id ?? null, queue ?? 'all', q],
    queryFn: ({ signal, pageParam }) =>
      listRecoveryCases(api, { queue, q: q || undefined, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: user !== null,
    placeholderData: keepPreviousData,
  });
  const cases = query.data?.pages.flatMap((page) => page.cases) ?? [];

  const setFilter = (next: { queue?: string | undefined; q?: string | undefined }) => {
    const nextQueue = 'queue' in next ? next.queue : queue;
    const nextQ = 'q' in next ? next.q : q;
    const search: Record<string, string> = {};
    if (nextQueue) search.queue = nextQueue;
    if (nextQ) search.q = nextQ;
    setParams(search);
  };

  const columns: DataTableColumn<RecoveryCaseSummary>[] = [
    {
      id: 'opened',
      header: t('recovery.list.columns.opened'),
      cell: (c) => (
        <Link
          to={`/recovery-cases/${c.id}`}
          className="font-medium text-accent-text underline-offset-2 hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {formatColomboDateTime(c.openedAt, i18n.language) ?? c.openedAt}
        </Link>
      ),
    },
    {
      id: 'holder',
      header: t('recovery.list.columns.holder'),
      cell: (c) =>
        c.holders.length === 0 ? (
          '—'
        ) : (
          <span className="flex flex-col">
            {c.holders.map((h) => (
              <span key={h.externalRef}>
                {h.fullName}{' '}
                <span className="font-mono text-body-sm text-text-muted">{h.externalRef}</span>
              </span>
            ))}
          </span>
        ),
    },
    {
      id: 'status',
      header: t('recovery.list.columns.status'),
      cell: (c) => <Badge variant="outline">{t(`recovery.statuses.${c.status}`)}</Badge>,
    },
    {
      id: 'method',
      header: t('recovery.list.columns.method'),
      cell: (c) => t(`recovery.methods.${c.identityCheckMethod}`),
    },
    {
      id: 'credentials',
      header: t('recovery.list.columns.credentials'),
      cell: (c) => String(c.credentialCount),
    },
    {
      id: 'openedBy',
      header: t('recovery.list.columns.openedBy'),
      cell: (c) => c.openedBy?.displayName ?? t('recovery.unknownStaff'),
    },
    {
      id: 'expires',
      header: t('recovery.list.columns.expires'),
      cell: (c) =>
        c.status === 'opened'
          ? (formatColomboDateTime(c.expiresAt, i18n.language) ?? c.expiresAt)
          : '—',
    },
  ];

  const counts = query.data?.pages[0]?.counts;
  const total = counts ? Object.values(counts).reduce((sum, n) => sum + n, 0) : undefined;
  const count = (n: number | undefined) => (n === undefined ? {} : { count: String(n) });
  const tabs = [
    { id: 'all', label: t('recovery.list.all'), ...count(total) },
    ...RECOVERY_QUEUES.map((id) => ({
      id,
      label: t(`recovery.queues.${id}`),
      ...count(counts?.[id]),
    })),
  ];

  const empty = !query.isPending && !query.isError && cases.length === 0;

  return (
    <>
      <PageHeader
        title={t('recovery.title')}
        description={t('recovery.description')}
        actions={
          <div className="flex flex-wrap gap-2">
            {user?.role === 'admin' ? (
              <Button variant="secondary" onClick={() => setExporting(true)}>
                <Download aria-hidden="true" className="h-4 w-4" />
                {t('recovery.export.action')}
              </Button>
            ) : null}
            <Link to="/recovery-cases/new" className={buttonVariants({ variant: 'primary' })}>
              <Plus aria-hidden="true" className="h-4 w-4" />
              {t('recovery.openAction')}
            </Link>
          </div>
        }
      />
      <div className="flex flex-col gap-4">
        <FilterTabs
          label={t('recovery.list.queueLabel')}
          tabs={tabs}
          selected={queue ?? 'all'}
          onSelect={(id) => setFilter({ queue: id === 'all' ? undefined : id })}
        />
        <div className="max-w-md">
          <SearchInput
            id="recovery-list-search"
            label={t('recovery.list.searchLabel')}
            placeholder={t('recovery.list.searchPlaceholder')}
            clearLabel={t('recovery.list.searchClear')}
            value={q}
            onSearch={(value) => setFilter({ q: value || undefined })}
          />
        </div>
        {query.isError ? (
          <Alert variant="destructive">{apiErrorMessage(query.error, t).message}</Alert>
        ) : empty ? (
          <EmptyState
            icon={<LifeBuoy aria-hidden="true" className="h-8 w-8" />}
            title={t(
              q
                ? 'recovery.list.noneSearch'
                : queue
                  ? 'recovery.list.noneInQueue'
                  : 'recovery.list.none',
            )}
            description={t('recovery.list.noneHint')}
          />
        ) : (
          <DataTable
            caption={t('recovery.list.caption')}
            columns={columns}
            rows={cases}
            getRowId={(c) => c.id}
            onRowClick={(c) => void navigate(`/recovery-cases/${c.id}`)}
            loading={query.isPending}
          />
        )}
        {query.hasNextPage ? (
          <div>
            <Button
              variant="secondary"
              onClick={() => void query.fetchNextPage()}
              disabled={query.isFetchingNextPage}
              aria-busy={query.isFetchingNextPage || undefined}
            >
              {t('recovery.list.loadMore')}
            </Button>
          </div>
        ) : null}
      </div>
      {exporting ? <ExportDialog open onClose={() => setExporting(false)} /> : null}
    </>
  );
}
