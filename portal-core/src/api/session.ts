/** Staff authentication endpoints (backend /api/v1/auth, Decisions 009 and 037). */
import { z } from 'zod';
import type { Language } from '../i18n/index.js';
import type { PortalConfig, StaffUser } from '../portal.js';
import type { ApiClient } from './client.js';
import { ApiError } from './errors.js';

/**
 * Same rules as the backend's loginBody (backend/src/routes/auth.routes.ts): the email is
 * trimmed (pasted spaces are tolerated) and must be a valid address of at most 254 characters;
 * the password has 1–200 characters. Messages are i18n keys under login.fieldErrors.
 */
export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'emailRequired')
    .pipe(z.email('emailInvalid').max(254, 'emailInvalid')),
  password: z.string().min(1, 'passwordRequired').max(200, 'passwordTooLong'),
});
export type LoginInput = z.infer<typeof loginSchema>;

const loginResponseSchema = z.object({
  accessToken: z.string().min(1),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number(),
  staff: z.unknown(),
});
const meSchema = z.object({ staff: z.unknown() });

/**
 * The session is of another portal: GET /auth/me accepts a token of either one, so a portal must look.
 * The backend refuses such a token on every other route; here the session just ends.
 */
export class WrongPortalError extends ApiError {
  constructor() {
    super({ status: 401, code: 'INVALID_TOKEN', message: 'The session is of another portal' });
  }
}

function staffOf<S extends StaffUser>(config: PortalConfig<S>, staff: unknown): S {
  const { portal } = z.object({ portal: z.enum(['issuer', 'verifier']) }).parse(staff);
  if (portal !== config.portal) throw new WrongPortalError();
  return config.staffSchema.parse(staff);
}

export async function login<S extends StaffUser>(
  api: ApiClient,
  config: PortalConfig<S>,
  input: LoginInput,
): Promise<{ token: string; user: S }> {
  const body = await api.request<unknown>('/auth/login', {
    method: 'POST',
    body: { ...input, portal: config.portal },
    auth: false,
  });
  const { accessToken, staff } = loginResponseSchema.parse(body);
  return { token: accessToken, user: staffOf(config, staff) };
}

export async function fetchMe<S extends StaffUser>(
  api: ApiClient,
  config: PortalConfig<S>,
): Promise<S> {
  return staffOf(config, meSchema.parse(await api.request<unknown>('/auth/me')).staff);
}

/** Saves the staff member's portal language in their profile (Decision 094) and returns the session with it. */
export async function saveLanguagePreference<S extends StaffUser>(
  api: ApiClient,
  config: PortalConfig<S>,
  language: Language,
): Promise<S> {
  const body = await api.request<unknown>('/auth/me', {
    method: 'PATCH',
    body: { preferredLanguage: language },
  });
  return staffOf(config, meSchema.parse(body).staff);
}

/** Tells the backend (it logs the logout). The token itself is discarded by the portal. */
export async function logout(api: ApiClient): Promise<void> {
  await api.request<void>('/auth/logout', { method: 'POST', ignoreSessionEnd: true });
}
