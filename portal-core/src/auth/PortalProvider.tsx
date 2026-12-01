/**
 * Staff session (Decision 016).
 *
 * - The token is kept in memory, with one copy in sessionStorage so a refresh keeps the
 *   session. Never localStorage.
 * - On load, a stored token is checked with GET /auth/me (organisation, name, role come from
 *   the server, not from the token).
 * - Any 401 TOKEN_EXPIRED / INVALID_TOKEN / UNAUTHENTICATED from any request ends the session:
 *   token, storage and the TanStack Query cache are cleared and the protected layout sends the
 *   user to /login with a safe returnTo and the "session expired" notice.
 * - A session of the OTHER portal ends in the same way (Decision 037).
 * - A timer also ends the session at the token's `exp` (read for UI timing only).
 * - The provider never navigates itself: the protected layout is the ONE place that redirects
 *   a signed-out user (with returnTo after an expiry, plain /login after a logout), so two
 *   navigations can never race.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createApiClient, type ApiClient } from '../api/client.js';
import { ApiError } from '../api/errors.js';
import { fetchMe, login, logout, WrongPortalError, type LoginInput } from '../api/session.js';
import type { PortalConfig, StaffUser } from '../portal.js';
import {
  AuthContext,
  ME_QUERY_KEY,
  type AuthContextValue,
  type AuthNotice,
  type AuthStatus,
} from './auth-context.js';
import { createTokenStore, tokenExpiresAt } from './session-store.js';

/** setTimeout overflows above 2^31-1 ms (~24.8 days) and would fire at once. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * The token the API client sends, outside React state so a request always uses the current
 * one, plus the handler the client calls when the server says the session is over.
 */
interface Session {
  api: ApiClient;
  token: () => string | null;
  setToken: (token: string | null) => void;
  onSessionEnded: (handler: () => void) => void;
}

function createSession(config: PortalConfig): Session {
  const store = createTokenStore(config.storageKey);
  let token = store.read();
  let sessionEnded = () => {};
  return {
    api: createApiClient({
      baseUrl: config.apiBaseUrl,
      getToken: () => token,
      onSessionEnded: () => sessionEnded(),
    }),
    token: () => token,
    setToken: (next) => {
      token = next;
      if (next === null) store.clear();
      else store.write(next);
    },
    onSessionEnded: (handler) => {
      sessionEnded = handler;
    },
  };
}

export function PortalProvider<S extends StaffUser>({
  config: portalConfig,
  children,
}: {
  /** One constant per portal: it never changes while the portal runs. */
  config: PortalConfig<S>;
  children: ReactNode;
}) {
  // The context is not generic; usePortalAuth<S>() gives the portal its own type back
  const config = portalConfig as unknown as PortalConfig;
  const queryClient = useQueryClient();
  const [session] = useState(() => createSession(config));
  const [token, setToken] = useState<string | null>(() => session.token());
  const [notice, setNotice] = useState<AuthNotice>(null);
  const [signingOut, setSigningOut] = useState(false);

  const clearSession = useCallback(() => {
    session.setToken(null);
    setToken(null);
    queryClient.clear();
  }, [queryClient, session]);

  /** Session ended by the server (401) or by the expiry timer. */
  const expireSession = useCallback(() => {
    if (session.token() === null) return; // already ended (parallel 401s)
    clearSession();
    setNotice('sessionExpired');
  }, [clearSession, session]);

  useEffect(() => session.onSessionEnded(expireSession), [session, expireSession]);

  const me = useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: async () => {
      try {
        return await fetchMe(session.api, config);
      } catch (error) {
        if (error instanceof WrongPortalError) expireSession();
        throw error;
      }
    },
    enabled: token !== null,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  // Sign out when the token expires (UI timing only; the backend enforces expiry)
  useEffect(() => {
    if (token === null) return undefined;
    const exp = tokenExpiresAt(token);
    if (exp === null) return undefined;
    const delay = Math.min(Math.max(exp * 1000 - Date.now(), 0), MAX_TIMER_MS);
    const timer = setTimeout(expireSession, delay);
    return () => clearTimeout(timer);
  }, [token, expireSession]);

  const signIn = useCallback(
    async (input: LoginInput) => {
      const { token: newToken, user } = await login(session.api, config, input);
      session.setToken(newToken);
      queryClient.setQueryData(ME_QUERY_KEY, user);
      setNotice(null);
      setToken(newToken);
    },
    [config, queryClient, session],
  );

  const signOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await logout(session.api);
    } catch {
      // The session ends locally whatever the server says (offline, already expired)
    } finally {
      setSigningOut(false);
    }
    clearSession();
    setNotice('signedOut');
  }, [clearSession, session]);

  const { refetch } = me;
  const retryRestore = useCallback(() => void refetch(), [refetch]);

  let status: AuthStatus;
  if (token === null) status = 'signedOut';
  else if (me.data) status = 'signedIn';
  else if (!me.isError) status = 'restoring';
  else if (me.error instanceof ApiError && me.error.status === 401) status = 'signedOut';
  else status = 'restoreFailed';

  const user = status === 'signedIn' ? (me.data ?? null) : null;
  const value = useMemo<AuthContextValue>(
    () => ({
      config,
      status,
      user,
      notice,
      api: session.api,
      signIn,
      signOut,
      signingOut,
      retryRestore,
    }),
    [config, status, user, notice, session, signIn, signOut, signingOut, retryRestore],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
