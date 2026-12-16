/**
 * This portal (Decisions 037 and 038): everything that is not shared with the verifier portal about sign-in
 * and session. Build-time configuration: everything that starts with VITE_ is compiled into the browser
 * bundle and is PUBLIC: never put a secret in a VITE_ variable.
 */
import {
  apiBaseUrlFrom,
  createTokenStore,
  roleSchema,
  usePortalAuth,
  type PortalConfig,
} from '@univault/portal-core';
import { z } from 'zod';

export type { Role } from '@univault/portal-core';

const staffSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: roleSchema('issuer'),
  issuer: z.object({ id: z.string(), name: z.string(), type: z.enum(['employer', 'bank']) }),
  /** The language kept in the staff profile (Decision 094, migration 0033): applied at sign-in. */
  preferredLanguage: z.enum(['en', 'si']).nullable().optional(),
});
/** The signed-in staff member (organisation, name, role), from /auth/login or /auth/me. */
export type Staff = z.infer<typeof staffSchema>;

export const SESSION_TOKEN_KEY = 'univault.issuer-portal.token';
export const API_BASE_URL = apiBaseUrlFrom(import.meta.env.VITE_API_BASE_URL);

export const PORTAL: PortalConfig<Staff> = {
  portal: 'issuer',
  apiBaseUrl: API_BASE_URL,
  storageKey: SESSION_TOKEN_KEY,
  staffSchema,
  organisationName: (user) => user.issuer.name,
  // The staff profile keeps the language: applied at sign-in, a change saved (Decision 094)
  languagePreference: true,
};

/** The session of this portal. */
export const useAuth = () => usePortalAuth<Staff>();

/** The copy of the token in sessionStorage (the session itself is PortalProvider's). */
export const sessionTokenStore = createTokenStore(SESSION_TOKEN_KEY);
