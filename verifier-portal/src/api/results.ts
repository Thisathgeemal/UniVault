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
});
export type VerificationResult = z.infer<typeof resultSchema>;
export type ResultCheck = z.infer<typeof check>;
export type CheckStatus = z.infer<typeof status>;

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
