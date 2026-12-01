/** The organisation's signing keys (backend, docs/api/issuer-keys-api.md). Administrators only; never key material. */
import { z } from 'zod';
import type { ApiClient } from '@univault/portal-core';

export const signingKeySchema = z.object({
  kid: z.string(),
  alg: z.string(),
  status: z.enum(['active', 'retired']),
  createdAt: z.string(),
  retiredAt: z.string().nullable(),
});
export type SigningKey = z.infer<typeof signingKeySchema>;

const listSchema = z.object({
  issuerId: z.string(),
  jwksUri: z.string(),
  metadataUri: z.string(),
  keys: z.array(signingKeySchema),
});
export type SigningKeyList = z.infer<typeof listSchema>;

const generatedSchema = z.object({ kid: z.string(), retiredKid: z.string().nullable() });

export const SIGNING_KEYS_QUERY_KEY = ['signing-keys'] as const;
const path = (issuerId: string) => `/issuers/${encodeURIComponent(issuerId)}`;

export async function fetchSigningKeys(
  api: ApiClient,
  issuerId: string,
  signal?: AbortSignal,
): Promise<SigningKeyList> {
  const body = await api.request<unknown>(
    `${path(issuerId)}/signing-keys`,
    signal ? { signal } : {},
  );
  return listSchema.parse(body);
}

/** Rotation: the new key signs from now on, the old one is retired but stays published. */
export async function generateSigningKey(api: ApiClient, issuerId: string) {
  const body = await api.request<unknown>(`${path(issuerId)}/keys`, { method: 'POST' });
  return generatedSchema.parse(body);
}
