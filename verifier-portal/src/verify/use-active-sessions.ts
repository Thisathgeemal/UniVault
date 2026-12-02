/**
 * The organisation's verifications for the Active verifications page: active (not final) and recent (final in the last
 * 24 hours, at most 50), each asked for every LIST_REFRESH_MS while the tab is visible (TanStack Query pauses intervals
 * in a hidden tab and asks again when it is shown). Nothing secret is in them (docs/security/verifier-identity.md §6).
 */
import { useQuery } from '@tanstack/react-query';
import {
  fetchSessions,
  LIST_REFRESH_MS,
  SESSION_LIST_QUERY_ROOT,
  type SessionListFilter,
} from '../api/sessions.js';
import { useAuth } from '../portal.js';

function useSessionList(filter: SessionListFilter) {
  const { api, user } = useAuth();
  return useQuery({
    queryKey: [...SESSION_LIST_QUERY_ROOT, user?.organisation.id, filter],
    queryFn: ({ signal }) => fetchSessions(api, filter, signal),
    enabled: user !== null,
    refetchInterval: LIST_REFRESH_MS,
    refetchIntervalInBackground: false,
  });
}

export function useActiveVerificationSessions() {
  return { active: useSessionList('active'), recent: useSessionList('recent') };
}
