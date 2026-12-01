/** Staff (/staff, administrators only): who may sign in to this portal for the organisation. Read-only. */
import { useQuery } from '@tanstack/react-query';
import { DataTable } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { fetchStaff, STAFF_QUERY_KEY, type StaffMember } from '../api/staff.js';
import { usePortalAuth } from '../auth/auth-context.js';
import { PageHeader } from '../components/PageHeader.js';
import { QueryProblem } from '../components/QueryProblem.js';
import { formatColomboDateTime } from '../lib/format.js';

export function StaffPage() {
  const { t, i18n } = useTranslation();
  const { api, user, config } = usePortalAuth();
  const query = useQuery({
    queryKey: [...STAFF_QUERY_KEY, user?.id],
    queryFn: ({ signal }) => fetchStaff(api, config.portal, signal),
    enabled: user !== null,
  });
  const time = (iso: string) => formatColomboDateTime(iso, i18n.language) ?? iso;

  /** Disabled comes first: that account cannot sign in whatever happens to the lock. */
  const status = (member: StaffMember): string => {
    if (!member.isActive) return t('staff.statuses.disabled');
    if (member.lockedUntil)
      return t('staff.statuses.lockedUntil', { time: time(member.lockedUntil) });
    return t('staff.statuses.active');
  };

  return (
    <>
      <PageHeader title={t('nav.staff')} description={t('staff.description')} />
      {query.isError ? (
        <QueryProblem
          title={t('staff.loadFailed')}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <DataTable<StaffMember>
          caption={t('staff.tableCaption')}
          rows={query.data ?? []}
          getRowId={(member) => member.id}
          loading={!query.data}
          loadingRows={2}
          columns={[
            {
              id: 'name',
              header: t('staff.columns.name'),
              cell: (member) => (
                <span className="font-medium">
                  {member.displayName}
                  {member.id === user?.id ? (
                    <span className="ml-2 text-caption font-normal text-text-muted">
                      {t('staff.you')}
                    </span>
                  ) : null}
                </span>
              ),
            },
            { id: 'email', header: t('staff.columns.email'), cell: (member) => member.email },
            {
              id: 'role',
              header: t('staff.columns.role'),
              cell: (member) => t(`roles.${member.role}`),
            },
            { id: 'status', header: t('staff.columns.status'), cell: status },
            {
              id: 'lastLogin',
              header: t('staff.columns.lastLogin'),
              cell: (member) =>
                member.lastLoginAt ? (
                  <time dateTime={member.lastLoginAt}>{time(member.lastLoginAt)}</time>
                ) : (
                  <span className="text-text-muted">{t('staff.neverSignedIn')}</span>
                ),
            },
          ]}
        />
      )}
    </>
  );
}
