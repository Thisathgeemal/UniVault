/**
 * Lost-device recovery cases (backend /recovery-cases, docs/api/recovery-cases-api.md; Decisions 085–087, 091).
 *
 * SECRET HANDLING (as offers.ts, Decision 021): approve() and refreshOffer() return the replacements' one-time offers
 * (qrContent holds the pre-authorised code) ONCE. They are called directly (never through TanStack Query: no cache
 * ever holds them) and the caller keeps them in component state only. Every other call carries no code.
 */
import { z } from 'zod';
import type { ApiClient } from '@univault/portal-core';

/** The fixed list of identity check methods (backend IDENTITY_CHECK_METHODS, migration 0029). */
export const IDENTITY_CHECK_METHODS_LIST = [
  'in_person_id_document',
  'existing_hr_record',
  'bank_kyc_callback',
  'other',
] as const;
export type IdentityCheckMethod = (typeof IDENTITY_CHECK_METHODS_LIST)[number];

export const RECOVERY_CASE_STATUSES = [
  'opened',
  'approved',
  'completed',
  'cancelled',
  'expired',
] as const;
export type RecoveryCaseStatus = (typeof RECOVERY_CASE_STATUSES)[number];

const staffRef = z.object({ id: z.string(), displayName: z.string() }).nullable();
const method = z.enum(IDENTITY_CHECK_METHODS_LIST);
const status = z.enum(RECOVERY_CASE_STATUSES);

export const recoveryCaseSchema = z.object({
  id: z.string(),
  status,
  identityCheckMethod: method,
  identityCheckReference: z.string(),
  openedBy: staffRef,
  openedAt: z.string(),
  expiresAt: z.string(),
  approvedBy: staffRef,
  approvedAt: z.string().nullable(),
  cancelledBy: staffRef,
  cancelledAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  expiredAt: z.string().nullable(),
  version: z.number(),
  credentials: z.array(
    z.object({
      credentialId: z.string(),
      credentialType: z.string(),
      replacementCredentialId: z.string().nullable(),
      offer: z
        .object({ offerId: z.string(), status: z.string(), expiresAt: z.string() })
        .nullable(),
      redeemedAt: z.string().nullable(),
    }),
  ),
  recoveryRequest: z.object({ codeHint: z.string(), status: z.string() }).nullable().default(null),
});
export type RecoveryCase = z.infer<typeof recoveryCaseSchema>;

const summarySchema = z.object({
  id: z.string(),
  status,
  identityCheckMethod: method,
  openedBy: staffRef,
  openedAt: z.string(),
  expiresAt: z.string(),
  credentialCount: z.number(),
});
export type RecoveryCaseSummary = z.infer<typeof summarySchema>;

const listSchema = z.object({ cases: z.array(summarySchema), nextCursor: z.string().nullable() });

const offerSchema = z.object({
  credentialId: z.string(),
  replacementCredentialId: z.string(),
  offerId: z.string(),
  expiresAt: z.string(),
  expiresInSeconds: z.number(),
  /** openid-credential-offer://… – exactly what the QR code encodes (holds the code). */
  qrContent: z.string(),
});
export type RecoveryOffer = z.infer<typeof offerSchema>;

export const RECOVERY_CASES_QUERY_KEY = ['recovery-cases'] as const;
export const recoveryCaseQueryKey = (id: string) =>
  [...RECOVERY_CASES_QUERY_KEY, 'detail', id] as const;

const path = (id: string) => `/recovery-cases/${encodeURIComponent(id)}`;

export async function listRecoveryCases(
  api: ApiClient,
  filter: { status?: RecoveryCaseStatus | undefined; cursor?: string | undefined },
  signal?: AbortSignal,
) {
  const search = new URLSearchParams({ limit: '50' });
  if (filter.status) search.set('status', filter.status);
  if (filter.cursor) search.set('cursor', filter.cursor);
  return listSchema.parse(
    await api.request<unknown>(`/recovery-cases?${search}`, signal ? { signal } : {}),
  );
}

export async function fetchRecoveryCase(api: ApiClient, id: string, signal?: AbortSignal) {
  return recoveryCaseSchema.parse(await api.request<unknown>(path(id), signal ? { signal } : {}));
}

export interface OpenCaseInput {
  credentialIds: string[];
  identityCheckMethod: IdentityCheckMethod;
  identityCheckReference: string;
  /** Already read by readRecoveryCode() (canonical RQ-XXXX-XXXX). */
  recoveryRequestCode?: string | undefined;
}

export async function openRecoveryCase(api: ApiClient, input: OpenCaseInput) {
  return recoveryCaseSchema.parse(
    await api.request<unknown>('/recovery-cases', {
      method: 'POST',
      body: {
        credentialIds: input.credentialIds,
        identityCheckMethod: input.identityCheckMethod,
        identityCheckReference: input.identityCheckReference,
        ...(input.recoveryRequestCode ? { recoveryRequestCode: input.recoveryRequestCode } : {}),
      },
    }),
  );
}

/** POST /recovery-cases/:id/approve (admin; never the opener). Holds the one-time codes: memory only. */
export async function approveRecoveryCase(
  api: ApiClient,
  id: string,
): Promise<{ recoveryCase: RecoveryCase; offers: RecoveryOffer[] }> {
  return z
    .object({ recoveryCase: recoveryCaseSchema, offers: z.array(offerSchema) })
    .parse(await api.request<unknown>(`${path(id)}/approve`, { method: 'POST' }));
}

/** POST /recovery-cases/:id/offers/:credentialId/refresh (admin, after the offer ended). Memory only. */
export async function refreshRecoveryOffer(
  api: ApiClient,
  id: string,
  credentialId: string,
): Promise<{ recoveryCase: RecoveryCase; offer: RecoveryOffer }> {
  return z.object({ recoveryCase: recoveryCaseSchema, offer: offerSchema }).parse(
    await api.request<unknown>(`${path(id)}/offers/${encodeURIComponent(credentialId)}/refresh`, {
      method: 'POST',
    }),
  );
}

export async function cancelRecoveryCase(api: ApiClient, id: string) {
  return recoveryCaseSchema.parse(
    await api.request<unknown>(`${path(id)}/cancel`, { method: 'POST' }),
  );
}
