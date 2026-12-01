/** The organisation's profile, its history and its signing keys (backend, docs/api/verifier-api.md). */
import type { ApiClient } from '@univault/portal-core';
import { z } from 'zod';

/** The editable fields, in the order of the form. */
export const PROFILE_FIELDS = [
  'displayName',
  'displayNameSi',
  'legalName',
  'businessRegistrationNo',
  'website',
  'privacyPolicyUrl',
  'purpose',
  'contactEmail',
] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

/** A change of one of these takes the verification away (Decision 039; the backend decides). */
export const IDENTITY_FIELDS: readonly ProfileField[] = [
  'displayName',
  'displayNameSi',
  'legalName',
  'website',
];

// They become links: nothing but https
const httpsUrl = z.url({ protocol: /^https$/ }).nullable();

const profileSchema = z.object({
  organisation: z.object({ id: z.string(), name: z.string() }),
  displayName: z.string(),
  displayNameSi: z.string().nullable(),
  legalName: z.string(),
  businessRegistrationNo: z.string().nullable(),
  website: httpsUrl,
  host: z.string().nullable(),
  privacyPolicyUrl: httpsUrl,
  purpose: z.string().nullable(),
  contactEmail: z.string().nullable(),
  verificationStatus: z.enum(['verified', 'unverified']),
  verifiedAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type VerifierProfile = z.infer<typeof profileSchema>;
export type ProfileChanges = Partial<Record<ProfileField, string | null>>;

export const PROFILE_QUERY_KEY = ['verifier', 'profile'] as const;
export const HISTORY_QUERY_KEY = ['verifier', 'history'] as const;
export const KEYS_QUERY_KEY = ['verifier', 'keys'] as const;

const profileBody = z.object({ profile: profileSchema });

export async function fetchProfile(api: ApiClient, signal?: AbortSignal): Promise<VerifierProfile> {
  const body = await api.request<unknown>('/verifier/profile', signal ? { signal } : {});
  return profileBody.parse(body).profile;
}

export async function saveProfile(
  api: ApiClient,
  changes: ProfileChanges,
): Promise<VerifierProfile> {
  const body = await api.request<unknown>('/verifier/profile', { method: 'PATCH', body: changes });
  return profileBody.parse(body).profile;
}

const historySchema = z.object({
  history: z.array(
    z.discriminatedUnion('type', [
      z.object({
        type: z.literal('changed'),
        fields: z.array(z.enum(PROFILE_FIELDS)),
        staffName: z.string(),
        at: z.string(),
      }),
      z.object({ type: z.literal('verified'), at: z.string() }),
      z.object({ type: z.literal('unverified'), at: z.string() }),
    ]),
  ),
});
export type HistoryEntry = z.infer<typeof historySchema>['history'][number];

export async function fetchHistory(api: ApiClient, signal: AbortSignal): Promise<HistoryEntry[]> {
  const body = await api.request<unknown>('/verifier/profile/history', { signal });
  return historySchema.parse(body).history;
}

const keysSchema = z.object({
  verifierId: z.string(),
  keys: z.array(
    z.object({
      kid: z.string(),
      alg: z.string(),
      status: z.enum(['active', 'retired']),
      createdAt: z.string(),
      retiredAt: z.string().nullable(),
    }),
  ),
});
export type VerifierKeys = z.infer<typeof keysSchema>;

export async function fetchKeys(api: ApiClient, signal: AbortSignal): Promise<VerifierKeys> {
  return keysSchema.parse(await api.request<unknown>('/verifier/keys', { signal }));
}

/** A new key signs from now on; requests signed with the old one are refused by wallets. */
export async function rotateKey(api: ApiClient): Promise<void> {
  await api.request<unknown>('/verifier/keys', { method: 'POST' });
}
