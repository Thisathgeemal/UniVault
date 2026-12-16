import { createContext, useContext } from 'react';
import type { ApiClient } from '../api/client.js';
import type { LoginInput } from '../api/session.js';
import type { PortalConfig, StaffUser } from '../portal.js';

export type AuthStatus = 'signedOut' | 'restoring' | 'signedIn' | 'restoreFailed';

/**
 * Why the last session ended. 'sessionExpired' (401 or token expiry) shows a message on the
 * login page and keeps a returnTo; 'signedOut' (the user's logout) goes to plain /login.
 */
export type AuthNotice = 'sessionExpired' | 'signedOut' | null;

export interface AuthContextValue<S extends StaffUser = StaffUser> {
  /** Which portal this is. */
  config: PortalConfig<S>;
  status: AuthStatus;
  /** The signed-in staff member (organisation, name, role), from /auth/login or /auth/me. */
  user: S | null;
  notice: AuthNotice;
  /** The API client bound to this session's token. */
  api: ApiClient;
  /** Signs in to this portal and starts the session; throws ApiError. */
  signIn: (input: LoginInput) => Promise<void>;
  /** Logout: tells the backend, clears token, storage and cache, goes to /login. */
  signOut: () => Promise<void>;
  signingOut: boolean;
  /** /auth/me failed for a reason other than an ended session (e.g. offline): try again. */
  retryRestore: () => void;
  /** Saving the language to the staff profile (Decision 094; only with config.languagePreference). */
  languageSave: LanguageSaveState;
}

export type LanguageSaveState = 'idle' | 'saving' | 'saved' | 'failed';

export const AuthContext = createContext<AuthContextValue | null>(null);

export const ME_QUERY_KEY = ['auth', 'me'] as const;

/**
 * The session. A portal declares its own type ONCE (`useAuth = () => usePortalAuth<Staff>()`, next to its
 * PortalConfig): the provider it renders has that config, so the user has that type.
 */
export function usePortalAuth<S extends StaffUser = StaffUser>(): AuthContextValue<S> {
  const value = useContext(AuthContext);
  if (!value) throw new Error('usePortalAuth must be used inside <PortalProvider>');
  return value as unknown as AuthContextValue<S>;
}
