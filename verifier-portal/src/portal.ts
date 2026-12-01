/**
 * This portal (Decisions 037 and 038): everything that is not shared with the issuer portal about sign-in
 * and session. Build-time configuration: everything that starts with VITE_ is compiled into the browser
 * bundle and is PUBLIC: never put a secret in a VITE_ variable.
 */
import {
  apiBaseUrlFrom,
  roleSchema,
  usePortalAuth,
  type PortalConfig,
} from '@univault/portal-core';
import { z } from 'zod';

const staffSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: roleSchema('verifier'),
  organisation: z.object({ id: z.string(), name: z.string() }),
});
/** The signed-in staff member (organisation, name, role), from /auth/login or /auth/me. */
export type Staff = z.infer<typeof staffSchema>;

export const SESSION_TOKEN_KEY = 'univault.verifier-portal.token';

export const PORTAL: PortalConfig<Staff> = {
  portal: 'verifier',
  apiBaseUrl: apiBaseUrlFrom(import.meta.env.VITE_API_BASE_URL),
  storageKey: SESSION_TOKEN_KEY,
  staffSchema,
  organisationName: (user) => user.organisation.name,
};

/** The session of this portal. */
export const useAuth = () => usePortalAuth<Staff>();
