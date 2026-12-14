/**
 * The result of a checked presentation (GET /verifier/sessions/:id/result, Decision 043): outcome, the five checks
 * (codes only), issuer, template with its claims, and, for an accepted result within its retention period only, the
 * disclosed claims. Claims stay in the page's memory: the query is not kept after the page (gcTime 0), never written
 * to localStorage, sessionStorage or the console.
 */
import type { ApiClient } from '@univault/portal-core';
import { z } from 'zod';

const text = z.object({ en: z.string(), si: z.string() });
const status = z.enum(['passed', 'failed', 'not_checked']);
/** What the revocation check concluded (the backend's StatusResult; migration 0023). */
export const STATUS_RESULTS = [
  'active',
  'revoked',
  'superseded',
  'expired',
  'unknown',
  'unavailable',
  'stale',
] as const;
const statusResult = z.enum(STATUS_RESULTS);
export type StatusResult = (typeof STATUS_RESULTS)[number];
const subCheck = z.object({ id: z.string(), status, reasonCode: z.string().nullable() });
const check = z.object({
  id: z.string(),
  status,
  reasonCode: z.string().nullable(),
  subChecks: z.array(subCheck),
});

const resultSchema = z.object({
  sessionId: z.string(),
  outcome: z.enum(['accepted', 'rejected']),
  reasonCode: z.string().nullable(),
  checks: z.array(check),
  credentialType: z.string().nullable(),
  issuer: z.object({
    id: z.string().nullable(),
    name: z.string().nullable(),
    verified: z.boolean(),
  }),
  template: z.object({
    id: z.string(),
    version: z.number(),
    name: text,
    claims: z.array(z.object({ name: z.string(), label: text, required: z.boolean() })),
  }),
  disclosedClaims: z.record(z.string(), z.unknown()).nullable(),
  disclosuresExpired: z.boolean(),
  disclosuresUnavailable: z.boolean().default(false),
  verifiedAt: z.string(),
  retentionExpiresAt: z.string().nullable(),
  /**
   * The status evidence AT THE TIME OF VERIFICATION (Decision 061): what the revocation check saw, where from, when, how
   * old and the limit applied. null when the status was not checked (or the result is older than this field).
   */
  status: z
    .object({
      result: statusResult,
      source: z.enum(['live', 'cached', 'signed_list']).nullable(),
      checkedAt: z.string().nullable(),
      ageSeconds: z.number().int().nonnegative().nullable(),
      maxAgeSeconds: z.number().int().positive(),
    })
    .nullable()
    .default(null),
  /**
   * The advisory activity check (Decision 088, docs/ai/integration.md §7): read by src/anomaly/activity-check.ts ONLY, in
   * any shape (a malformed one is shown as unavailable), and never by the outcome, the checks or the shared details. null
   * or absent: a result from before scoring.
   */
  anomaly: z.unknown().default(null),
});
export type VerificationResult = z.infer<typeof resultSchema>;
export type ResultCheck = z.infer<typeof check>;
export type CheckStatus = z.infer<typeof status>;
export type StatusEvidence = NonNullable<VerificationResult['status']>;

export const resultQueryKey = (id: string) => ['verifier', 'sessions', 'result', id] as const;

export async function fetchResult(
  api: ApiClient,
  id: string,
  signal: AbortSignal,
): Promise<VerificationResult> {
  const body = await api.request<unknown>(`/verifier/sessions/${encodeURIComponent(id)}/result`, {
    signal,
  });
  return resultSchema.parse(body);
}
