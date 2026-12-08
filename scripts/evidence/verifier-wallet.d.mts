/** Types of verifier-wallet.mjs for verifier-portal/e2e/employment-verification.spec.ts and kyc-age-verification.spec.ts. */
import type { HeldCredential } from './wallet-client.mjs';

/** The checked payload of a request object (only the members the programmatic wallet uses). */
export interface CheckedRequest {
  client_id: string;
  response_uri: string;
  nonce: string;
  state: string;
  iat: number;
  exp: number;
  dcql_query: {
    credentials: {
      id: string;
      claims?: { id?: string; path: string[] }[];
      /** Only for a template with optional claims (Decision 047): claim ids, every combination, largest first. */
      claim_sets?: string[][];
    }[];
  };
  univault_purpose?: { template_id: string; version: number };
}
export class RequestCheckError extends Error {
  readonly check: string;
}
export function checkRequestObject(
  jws: string,
  platform: { platform: string; jwks: { keys: object[] } },
  now?: number,
): CheckedRequest;
export function loadRequest(
  requestUri: string,
  origin: string,
): Promise<{ status: number; request?: CheckedRequest }>;
export function disclosedNames(presentation: string): string[];
export function present(
  request: CheckedRequest,
  held: HeldCredential,
  claims: string[],
): Promise<{ status: number; body: unknown; disclosed: string[] }>;
export function decline(request: CheckedRequest): Promise<{ status: number; body: unknown }>;
