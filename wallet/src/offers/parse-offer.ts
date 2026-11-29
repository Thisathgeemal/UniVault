/**
 * Scanned and pasted content is UNTRUSTED: this is the only place that reads it
 * (docs/security/offer-scanning.md). Nothing here opens, navigates to or logs it, and no result or
 * error contains the pre-authorised code or any part of the input.
 *
 * - classifyScan(): credential offer | verification request | anything else.
 * - parseOffer(): a credential offer by value (`credential_offer`) or by reference
 *   (`credential_offer_uri`), checked against OpenID4VCI 1.0 (Decision 011).
 *
 * URL rules and the fetch of an offer by reference: safe-fetch.ts.
 */
import { z } from 'zod';
import { checkUrl, MAX_URL_LENGTH, safeFetch } from './safe-fetch';

export { FETCH_TIMEOUT_MS, isPrivateHost, MAX_RESPONSE_BYTES } from './safe-fetch';

z.config({ jitless: true }); // no code generation on Hermes

/** A QR string (or pasted text) longer than this is refused unread. */
export const MAX_INPUT_BYTES = 4 * 1024;
export const MAX_CONFIGURATIONS = 10;

export const PRE_AUTHORIZED_GRANT = 'urn:ietf:params:oauth:grant-type:pre-authorized_code';

/** A valid offer UniVault can use. `preAuthorizedCode` is a SECRET: memory only (pending-offer.ts). */
export interface CredentialOffer {
  /** Exactly as offered (it must match the issuer's metadata later). */
  credentialIssuer: string;
  /** Host and port of the issuer, lower case ASCII, for display. */
  issuerHost: string;
  configurationIds: string[];
  preAuthorizedCode: string;
}

export type OfferProblem =
  | 'not-an-offer'
  | 'verification-request'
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

// ---------------------------------------------------------------------------------------------
// Classification

export type ScanKind = 'credential-offer' | 'verification-request' | 'other';

const OFFER_SCHEME = /^openid-credential-offer:\/\//i;
/** OpenID4VP and the profiles' own schemes for it. */
const REQUEST_SCHEME =
  /^(openid4vp|openid-vc|openid|haip|haip-vp|eudi-openid4vp|mdoc-openid4vp):\/\//i;

export function classifyScan(raw: string): ScanKind {
  const text = raw.trim();
  if (OFFER_SCHEME.test(text)) return 'credential-offer';
  return REQUEST_SCHEME.test(text) ? 'verification-request' : 'other';
}

// ---------------------------------------------------------------------------------------------
// The offer object (OpenID4VCI 1.0, section 4.1.1; unknown members are ignored)

const text = z.string().min(1);

const offerSchema = z.object({
  credential_issuer: text.max(MAX_URL_LENGTH),
  credential_configuration_ids: z.array(text.max(256)).min(1).max(MAX_CONFIGURATIONS),
  grants: z.record(z.string(), z.unknown()),
});

const grantSchema = z.object({
  'pre-authorized_code': text,
  tx_code: z.unknown(),
});

const fail = (reason: OfferProblem): OfferResult => ({ ok: false, reason });

function readOffer(value: unknown, options: ParseOptions): OfferResult {
  const parsed = offerSchema.safeParse(value);
  if (!parsed.success) return fail('malformed');
  const { credential_issuer, credential_configuration_ids, grants } = parsed.data;

  const issuer = checkUrl(credential_issuer, options);
  if (!issuer.ok) return issuer;
  // an issuer identifier has neither query nor fragment (section 12.2.1)
  if (credential_issuer.includes('?')) return fail('malformed');

  if (!Object.hasOwn(grants, PRE_AUTHORIZED_GRANT)) {
    return fail(Object.keys(grants).length > 0 ? 'unsupported-grant' : 'malformed');
  }
  const grant = grantSchema.partial({ tx_code: true }).safeParse(grants[PRE_AUTHORIZED_GRANT]);
  if (!grant.success) return fail('malformed');
  if (grant.data.tx_code !== undefined && grant.data.tx_code !== null)
    return fail('unsupported-tx-code');

  return {
    ok: true,
    offer: {
      credentialIssuer: credential_issuer,
      issuerHost: issuer.host,
      configurationIds: [...new Set(credential_configuration_ids)],
      preAuthorizedCode: grant.data['pre-authorized_code'],
    },
  };
}

function readJson(json: string, options: ParseOptions): OfferResult {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return fail('malformed'); // the parser's message would quote the text
  }
  return readOffer(value, options);
}

/** The query parameters (form encoding); null when malformed or a name comes twice. */
function readQuery(query: string): Map<string, string> | null {
  const found = new Map<string, string>();
  for (const pair of query.split('&')) {
    const at = pair.indexOf('=');
    if (at < 1) return null;
    try {
      const [name, value] = [pair.slice(0, at), pair.slice(at + 1)].map((part) =>
        decodeURIComponent(part.replaceAll('+', ' ')),
      );
      if (found.has(name!)) return null;
      found.set(name!, value!);
    } catch {
      return null;
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------
// By reference

/** Fetches an offer: https (or private http in development), 10 s, 16 KB, JSON, no redirects. */
async function fetchOffer(uri: string, options: ParseOptions): Promise<OfferResult> {
  const response = await safeFetch(uri, options);
  if (!response.ok) return fail(response.reason);
  return response.status === 200 ? readJson(response.text, options) : fail('fetch-failed');
}

// ---------------------------------------------------------------------------------------------

const utf8Length = (value: string): number => new TextEncoder().encode(value).length;

/** Reads a scanned or pasted string. Never throws. */
export async function parseOffer(raw: string, options: ParseOptions): Promise<OfferResult> {
  // the length in UTF-16 units first, so that huge input is not even encoded
  if (raw.length > MAX_INPUT_BYTES || utf8Length(raw) > MAX_INPUT_BYTES) return fail('too-large');
  const input = raw.trim();
  const kind = classifyScan(input);
  if (kind === 'other') return fail('not-an-offer');
  if (kind === 'verification-request') return fail('verification-request');

  const query = /^openid-credential-offer:\/\/\/?\?(.+)$/is.exec(input)?.[1];
  const params = query === undefined ? null : readQuery(query);
  if (!params) return fail('malformed');
  const byValue = params.get('credential_offer');
  const byReference = params.get('credential_offer_uri');
  if ((byValue === undefined) === (byReference === undefined)) return fail('malformed');
  return byValue !== undefined ? readJson(byValue, options) : fetchOffer(byReference!, options);
}

/**
 * Invisible characters: controls, soft hyphen, zero-width space, direction marks, separators, BOM. Not the
 * joiners U+200C / U+200D: Sinhala needs them.
 */
const isInvisible = (code: number): boolean =>
  code < 0x20 ||
  (code >= 0x7f && code <= 0x9f) ||
  code === 0xad ||
  code === 0x61c ||
  code === 0x200b ||
  code === 0x200e ||
  code === 0x200f ||
  (code >= 0x2028 && code <= 0x202e) ||
  (code >= 0x2060 && code <= 0x206f) ||
  code === 0xfeff;

/** Text from an offer for display: without characters that could hide or reorder it. */
export const displayText = (value: string): string =>
  [...value].filter((char) => !isInvisible(char.codePointAt(0)!)).join('');
