/**
 * Credential offers from scanned or pasted text: UNTRUSTED (docs/security/offer-scanning.md). Nothing here opens,
 * navigates to or logs it, and no result or error contains the pre-authorised code or any part of the input.
 *
 * - What a code is, and the offer by value: THE classifier, src/scan/classify.ts (moved there unchanged).
 * - parseOffer(): an offer, fetching it first when it is by reference (`credential_offer_uri`; safe-fetch.ts: https or
 *   private http in development, 10 s, 16 KB, JSON, no redirects), checked against OpenID4VCI 1.0 (Decision 011).
 */
import { ownPlatform } from '../verifier/verifier-identity';
import {
  classifyScannedCode,
  readOfferJson,
  type CredentialOffer,
  type OfferReading,
} from '../scan/classify';
import { safeFetch } from './safe-fetch';

export { displayText } from '../lib/display-text';
export {
  MAX_CONFIGURATIONS,
  MAX_INPUT_BYTES,
  PRE_AUTHORIZED_GRANT,
  utf8Length,
  type CredentialOffer,
} from '../scan/classify';
export { FETCH_TIMEOUT_MS, isPrivateHost, MAX_RESPONSE_BYTES } from './safe-fetch';

export type OfferProblem =
  | 'not-an-offer'
  | 'malformed'
  | 'unsupported-tx-code'
  | 'unsupported-grant'
  | 'insecure-issuer'
  | 'too-large'
  | 'fetch-failed';

export type OfferResult =
  { ok: true; offer: CredentialOffer } | { ok: false; reason: OfferProblem };

export interface ParseOptions {
  /** http to private-network addresses (development builds only). */
  allowPrivateHttp: boolean;
  fetchImpl?: typeof fetch;
  /** Aborts a running fetch (the holder left the screen, or the wallet was locked). */
  signal?: AbortSignal;
}

const fail = (reason: OfferProblem): OfferResult => ({ ok: false, reason });

/** The classifier's words for an offer's problem, in this module's. */
const OFFER_PROBLEMS = {
  offer_malformed: 'malformed',
  offer_insecure_issuer: 'insecure-issuer',
  offer_unsupported_grant: 'unsupported-grant',
  offer_unsupported_tx_code: 'unsupported-tx-code',
} as const satisfies Record<Extract<OfferReading, { ok: false }>['reason'], OfferProblem>;

const fromReading = (reading: OfferReading): OfferResult =>
  reading.ok ? reading : fail(OFFER_PROBLEMS[reading.reason]);

/** Fetches an offer by reference (its address was checked by the classifier, and is again by safeFetch). */
async function fetchOffer(uri: string, options: ParseOptions): Promise<OfferResult> {
  const response = await safeFetch(uri, options);
  if (!response.ok) return fail(response.reason);
  return response.status === 200
    ? fromReading(readOfferJson(response.text, options))
    : fail('fetch-failed');
}

/** Reads a scanned or pasted string as a credential offer. Never throws. */
export async function parseOffer(raw: string, options: ParseOptions): Promise<OfferResult> {
  const code = classifyScannedCode(raw, {
    allowPrivateHttp: options.allowPrivateHttp,
    platformOrigin: ownPlatform()?.origin ?? null,
  });
  if (code.kind === 'credential_offer')
    return 'offer' in code ? { ok: true, offer: code.offer } : fetchOffer(code.offerUri, options);
  if (code.kind === 'invalid') {
    if (code.reason === 'too_large') return fail('too-large');
    if (code.reason === 'duplicate_parameter' && /^\s*openid-credential-offer:/i.test(raw))
      return fail('malformed');
    if (code.reason in OFFER_PROBLEMS)
      return fail(OFFER_PROBLEMS[code.reason as keyof typeof OFFER_PROBLEMS]);
  }
  // a verification request (read by the request screen), or not a UniVault code at all
  return fail('not-an-offer');
}
