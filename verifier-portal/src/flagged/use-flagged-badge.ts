/**
 * The menu count of Flagged activity (Decision 089): new (unreviewed) flags in the staff member's scope, from
 * GET /verifier/flagged-events/summary. Refreshed every minute while the page is visible and after every review (the
 * review invalidates FLAGGED_QUERY_ROOT). Memory only. A failed request shows no count (the page itself says why).
 */
import type { SidebarBadge } from '@univault/portal-ui';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { fetchFlaggedSummary, FLAGGED_SUMMARY_KEY } from '../api/flagged.js';
import { useAuth } from '../portal.js';
import type { RouteId } from '../routes/app-routes.js';

export const FLAGGED_SUMMARY_INTERVAL_MS = 60_000;

export function useFlaggedBadge(): Partial<Record<RouteId, SidebarBadge>> {
  const { t } = useTranslation();
  const { api, user } = useAuth();
  const summary = useQuery({
    queryKey: [...FLAGGED_SUMMARY_KEY, user?.organisation.id, user?.id],
    queryFn: ({ signal }) => fetchFlaggedSummary(api, signal),
    enabled: Boolean(user),
    refetchInterval: FLAGGED_SUMMARY_INTERVAL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const count = summary.data?.newCount ?? 0;
  return count > 0 ? { flaggedActivity: { count, label: t('flagged.nav.badge', { count }) } } : {};
}
