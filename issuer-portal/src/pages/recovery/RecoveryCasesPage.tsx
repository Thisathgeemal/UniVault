/**
 * Recovery cases (/recovery-cases; Decisions 085–087, 091; docs/frontend/issuer-portal.md §14): the organisation's
 * lost-device recovery cases, newest first, filtered by status (in the URL). Officers and administrators see them;
 * opening a case is the page's one primary action.
 */
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  buttonVariants,
  DataTable,
  EmptyState,
  FilterTabs,
  type DataTableColumn,
} from '@univault/portal-ui';
import { apiErrorMessage, formatColomboDateTime, PageHeader } from '@univault/portal-core';
import { LifeBuoy, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  listRecoveryCases,
  RECOVERY_CASE_STATUSES,
  RECOVERY_CASES_QUERY_KEY,
  type RecoveryCaseStatus,
  type RecoveryCaseSummary,
} from '../../api/recovery-cases.js';
import { useAuth } from '../../portal.js';

const isStatus = (value: string | null): value is RecoveryCaseStatus =>
  (RECOVERY_CASE_STATUSES as readonly (string | null)[]).includes(value);

export function RecoveryCasesPage() {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const raw = params.get('status');
  const status = isStatus(raw) ? raw : undefined;

  const query = useQuery({
    queryKey: [...RECOVERY_CASES_QUERY_KEY, 'list', user?.issuer.id ?? null, status ?? 'all'],
    queryFn: ({ signal }) => listRecoveryCases(api, { status }, signal),
    enabled: user !== null,
  });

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
      cell: (c) => formatColomboDateTime(c.expiresAt, i18n.language) ?? c.expiresAt,
    },
  ];

  const tabs = [
    { id: 'all', label: t('recovery.list.all') },
    ...RECOVERY_CASE_STATUSES.map((s) => ({ id: s, label: t(`recovery.statuses.${s}`) })),
  ];

  return (
    <>
      <PageHeader
        title={t('recovery.title')}
        description={t('recovery.description')}
        actions={
          <Link to="/recovery-cases/new" className={buttonVariants({ variant: 'primary' })}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            {t('recovery.openAction')}
          </Link>
        }
      />
      <div className="flex flex-col gap-4">
        <FilterTabs
          label={t('recovery.list.filterLabel')}
          tabs={tabs}
          selected={status ?? 'all'}
          onSelect={(id) => setParams(id === 'all' ? {} : { status: id })}
        />
        {query.isError ? (
          <Alert variant="destructive">{apiErrorMessage(query.error, t).message}</Alert>
        ) : !query.isPending && query.data.cases.length === 0 ? (
          <EmptyState
            icon={<LifeBuoy aria-hidden="true" className="h-8 w-8" />}
            title={t(status ? 'recovery.list.noneWithStatus' : 'recovery.list.none')}
            description={t('recovery.list.noneHint')}
          />
        ) : (
          <DataTable
            caption={t('recovery.list.caption')}
            columns={columns}
            rows={query.data?.cases ?? []}
            getRowId={(c) => c.id}
            onRowClick={(c) => void navigate(`/recovery-cases/${c.id}`)}
            loading={query.isPending}
          />
        )}
      </div>
    </>
  );
}
