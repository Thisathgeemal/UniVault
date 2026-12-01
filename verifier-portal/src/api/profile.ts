/** How the organisation presents itself to holders (backend GET /verifier/profile, docs/api/verifier-api.md). */
import type { ApiClient } from '@univault/portal-core';
import { z } from 'zod';

const profileSchema = z.object({
  organisation: z.object({ id: z.string(), name: z.string() }),
  displayName: z.string(),
  // It becomes a link: nothing but https
  website: z.url({ protocol: /^https$/ }).nullable(),
  host: z.string().nullable(),
  description: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type VerifierProfile = z.infer<typeof profileSchema>;

export const PROFILE_QUERY_KEY = ['verifier', 'profile'] as const;

export async function fetchProfile(api: ApiClient, signal?: AbortSignal): Promise<VerifierProfile> {
  const body = await api.request<unknown>('/verifier/profile', signal ? { signal } : {});
  return z.object({ profile: profileSchema }).parse(body).profile;
}
