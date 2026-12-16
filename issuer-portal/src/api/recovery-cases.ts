/**
 * Lost-device recovery cases (backend /recovery-cases, docs/api/recovery-cases-api.md; Decisions 085–087, 091, 093).
 *
 * SECRET HANDLING (as offers.ts, Decision 021): approve() and refreshOffer() return the replacements' one-time offers
 * (qrContent holds the pre-authorised code) ONCE. They are called directly (never through TanStack Query: no cache
 * ever holds them) and the caller keeps them in component state only. Every other call carries no code.
 *
 * CLAIMS: fetchCorrectionClaims() returns a credential's claims for the "Update details" form: never put in a query
 * cache (called directly), kept in the form's state while it is open.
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

/** The queues of the Recovery page (backend RECOVERY_QUEUES, Decision 093), in the order shown. */
export const RECOVERY_QUEUES = [
  'awaiting_approval',
  'waiting_for_holder',
  'completed',
  'closed',
] as const;
export type RecoveryQueue = (typeof RECOVERY_QUEUES)[number];

/** A replacement's offer as tracked per credential. */
export const OFFER_STATES = ['pending', 'redeemed', 'expired'] as const;
export type OfferState = (typeof OFFER_STATES)[number];

const staffRef = z.object({ id: z.string(), displayName: z.string() }).nullable();
const method = z.enum(IDENTITY_CHECK_METHODS_LIST);
const status = z.enum(RECOVERY_CASE_STATUSES);

const holderSummarySchema = z.object({
  id: z.string(),
  fullName: z.string(),
  externalRef: z.string(),
  recordType: z.string(),
  /** Masked by the server: the last 4 characters only. */
  idNumberLast4: z.string().nullable(),
});
export type RecoveryHolderSummary = z.infer<typeof holderSummarySchema>;

const caseCredentialSchema = z.object({
  credentialId: z.string(),
  credentialType: z.string(),
  oldStatus: z.string(),
  revokedAt: z.string().nullable(),
  revocationReason: z.string().nullable(),
  replacementCredentialId: z.string().nullable(),
  offer: z.object({ offerId: z.string(), status: z.string(), expiresAt: z.string() }).nullable(),
  offerState: z.enum(OFFER_STATES).nullable(),
  redeemedAt: z.string().nullable(),
  replacement: z
    .object({
      credentialId: z.string(),
      status: z.string(),
      issuedAt: z.string().nullable(),
      /** The first 8 characters of the NEW key's thumbprint. */
      keyFingerprint: z.string().nullable(),
    })
    .nullable(),
  /** Supersession: set once the replacement was collected. */
  replacedBy: z.string().nullable(),
});
export type RecoveryCaseCredential = z.infer<typeof caseCredentialSchema>;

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
  credentials: z.array(caseCredentialSchema),
  holders: z.array(holderSummarySchema),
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
  holders: z.array(z.object({ fullName: z.string(), externalRef: z.string() })),
});
export type RecoveryCaseSummary = z.infer<typeof summarySchema>;

const listSchema = z.object({
  cases: z.array(summarySchema),
  nextCursor: z.string().nullable(),
  counts: z.object({
    awaiting_approval: z.number(),
    waiting_for_holder: z.number(),
    completed: z.number(),
    closed: z.number(),
  }),
});
export type RecoveryCaseList = z.infer<typeof listSchema>;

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

export const RECOVERY_EVENT_TYPES = [
  'case_opened',
  'case_approved',
  'keys_deactivated',
  'credentials_revoked',
  'offers_created',
  'offer_refreshed',
  'replacement_redeemed',
  'case_completed',
  'case_cancelled',
  'case_expired',
  'approval_refused',
  'details_corrected',
] as const;
export type RecoveryEventType = (typeof RECOVERY_EVENT_TYPES)[number];

const eventSchema = z.object({
  eventType: z.enum(RECOVERY_EVENT_TYPES),
  staff: staffRef,
  credentialIds: z.array(z.string()),
  itemCount: z.number().nullable(),
  changedFields: z.array(z.string()),
  createdAt: z.string(),
});
export type RecoveryEvent = z.infer<typeof eventSchema>;

const candidatesSchema = z.object({
  holder: holderSummarySchema,
  credentials: z.array(
    z.object({
      credentialId: z.string(),
      credentialType: z.string(),
      issuedAt: z.string().nullable(),
      expiresAt: z.string(),
      inRecoveryCase: z.boolean(),
    }),
  ),
});
export type RecoveryCandidates = z.infer<typeof candidatesSchema>;

const claimsSchema = z.object({
  credentialId: z.string(),
  credentialType: z.string(),
  claims: z.record(z.string(), z.unknown()),
});

export const RECOVERY_CASES_QUERY_KEY = ['recovery-cases'] as const;
export const recoveryCaseQueryKey = (id: string) =>
  [...RECOVERY_CASES_QUERY_KEY, 'detail', id] as const;
export const recoveryEventsQueryKey = (id: string) =>
  [...RECOVERY_CASES_QUERY_KEY, 'events', id] as const;

const path = (id: string) => `/recovery-cases/${encodeURIComponent(id)}`;
const options = (signal?: AbortSignal) => (signal ? { signal } : {});

export async function listRecoveryCases(
  api: ApiClient,
  filter: {
    queue?: RecoveryQueue | undefined;
    q?: string | undefined;
    cursor?: string | undefined;
  },
  signal?: AbortSignal,
) {
  const search = new URLSearchParams({ limit: '50' });
  if (filter.queue) search.set('queue', filter.queue);
  if (filter.q) search.set('q', filter.q);
  if (filter.cursor) search.set('cursor', filter.cursor);
  return listSchema.parse(await api.request<unknown>(`/recovery-cases?${search}`, options(signal)));
}

export async function fetchRecoveryCase(api: ApiClient, id: string, signal?: AbortSignal) {
  return recoveryCaseSchema.parse(await api.request<unknown>(path(id), options(signal)));
}

export async function fetchRecoveryEvents(api: ApiClient, id: string, signal?: AbortSignal) {
  return z
    .object({ events: z.array(eventSchema) })
    .parse(await api.request<unknown>(`${path(id)}/events`, options(signal))).events;
}

/** The holder's active credentials of this issuer (to open a case from the holder). */
export async function fetchRecoveryCandidates(
  api: ApiClient,
  holderId: string,
  signal?: AbortSignal,
) {
  return candidatesSchema.parse(
    await api.request<unknown>(
      `/recovery-cases/holders/${encodeURIComponent(holderId)}/credentials`,
      options(signal),
    ),
  );
}

/** A credential's claims for the corrections form (admin, case opened). Not cached: the caller keeps them in state. */
export async function fetchCorrectionClaims(
  api: ApiClient,
  caseId: string,
  credentialId: string,
  signal?: AbortSignal,
) {
  return claimsSchema.parse(
    await api.request<unknown>(
      `${path(caseId)}/credentials/${encodeURIComponent(credentialId)}/claims`,
      options(signal),
    ),
  );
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

/** Per credential of the case: claim name → corrected value, null removes (Decision 093). */
export type Corrections = Record<string, Record<string, unknown>>;

/**
 * POST /recovery-cases/:id/approve (admin; never the opener), with optional detail corrections. Holds the one-time
 * codes: memory only.
 */
export async function approveRecoveryCase(
  api: ApiClient,
  id: string,
  corrections: Corrections = {},
): Promise<{ recoveryCase: RecoveryCase; offers: RecoveryOffer[] }> {
  const list = Object.entries(corrections).map(([credentialId, claims]) => ({
    credentialId,
    claims,
  }));
  return z.object({ recoveryCase: recoveryCaseSchema, offers: z.array(offerSchema) }).parse(
    await api.request<unknown>(`${path(id)}/approve`, {
      method: 'POST',
      ...(list.length > 0 ? { body: { corrections: list } } : {}),
    }),
  );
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

/** GET /recovery-cases/export (admin): the CSV text of the cases opened from `from` to `to` (YYYY-MM-DD, both kept). */
export async function exportRecoveryCases(api: ApiClient, from: string, to: string) {
  const search = new URLSearchParams({ from, to });
  return api.request<string>(`/recovery-cases/export?${search}`, { responseType: 'text' });
}
