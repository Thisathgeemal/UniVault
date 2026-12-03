/**
 * THE classifier of scanned and pasted text (docs/frontend/mobile-wallet.md §23, docs/security/offer-scanning.md). Every
 * string from the camera or the Paste screen goes through classifyScannedCode() first, and only its result decides
 * where the holder goes. UNTRUSTED input: nothing here fetches, opens, navigates or logs, and no result holds the text
 * (a credential offer's pre-authorised code is the one secret it returns, for pending-offer.ts only).
 *
 *   credential_offer       openid-credential-offer:// with credential_offer (by value: checked here) or
 *                          credential_offer_uri (by reference: its address is checked here, it is fetched after routing)
 *   verification_request   openid4vp:// with client_id (verifier_attestation:…) and request_uri, by reference only
 *   invalid                anything else, with ONE reason of SCAN_INVALID_REASONS
 *
 * Pure: the caller passes what depends on the build (private http for offers in development; the wallet's own platform
 * origin, the only place an http request_uri may point to).
 */
import { z } from 'zod';
import { checkUrl, MAX_URL_LENGTH } from '../offers/safe-fetch';
import { CLIENT_ID_PREFIX } from '../verifier/verifier-identity';

z.config({ jitless: true }); // no code generation on Hermes

/** A QR string (or pasted text) longer than this (UTF-8 bytes) is refused unread. */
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

/** THE reasons a scanned code is not used (fixed; the screen words each one). */
export const SCAN_INVALID_REASONS = [
  'too_large',
  'not_univault_code',
  'duplicate_parameter',
  'offer_malformed',
  'offer_insecure_issuer',
  'offer_unsupported_grant',
  'offer_unsupported_tx_code',
  'request_scheme_unsupported',
  'request_malformed',
  'request_by_value_unsupported',
  'request_client_unsupported',
  'request_uri_insecure',
  'request_uri_method_unsupported',
  /** A request, but this wallet has no platform (EXPO_PUBLIC_API_BASE_URL) to check any request against. */
  'wallet_not_configured',
] as const;
export type ScanInvalidReason = (typeof SCAN_INVALID_REASONS)[number];

export type ScannedCode =
  | { kind: 'credential_offer'; offer: CredentialOffer }
  | { kind: 'credential_offer'; offerUri: string }
  | { kind: 'verification_request'; clientId: string; requestUri: string }
  | { kind: 'invalid'; reason: ScanInvalidReason };

export interface ClassifyOptions {
  /** http to private-network addresses for offers (development builds only). */
  allowPrivateHttp: boolean;
  /** The origin of EXPO_PUBLIC_API_BASE_URL: the only origin an http request_uri may have; null = none. */
  platformOrigin: string | null;
}

const invalid = (reason: ScanInvalidReason): ScannedCode => ({ kind: 'invalid', reason });

export const utf8Length = (value: string): number => new TextEncoder().encode(value).length;

const OFFER_SCHEME = /^openid-credential-offer:\/\//i;
const REQUEST_SCHEME = /^openid4vp:\/\//i;
/** Other schemes of OpenID4VP profiles: requests, but not in a form UniVault answers. */
const OTHER_REQUEST_SCHEME = /^(openid-vc|openid|haip|haip-vp|eudi-openid4vp|mdoc-openid4vp):\/\//i;

// ---------------------------------------------------------------------------------------------
// The query (form encoding)

/** The parameters; a name twice is refused (it could mean two things), and so is a malformed pair. */
export function readParams(
  query: string,
): { ok: true; params: Map<string, string> } | { ok: false; reason: 'duplicate' | 'malformed' } {
  const found = new Map<string, string>();
  for (const pair of query.split('&')) {
    const at = pair.indexOf('=');
    if (at < 1) return { ok: false, reason: 'malformed' };
    try {
      const [name, value] = [pair.slice(0, at), pair.slice(at + 1)].map((part) =>
        decodeURIComponent(part.replaceAll('+', ' ')),
      );
      if (found.has(name!)) return { ok: false, reason: 'duplicate' };
      found.set(name!, value!);
    } catch {
      return { ok: false, reason: 'malformed' };
    }
  }
  return { ok: true, params: found };
}

/** The query after `<scheme>://?` (or `:///?`); null when there is none. */
const queryOf = (input: string, scheme: string): string | null =>
  new RegExp(`^${scheme}:\\/\\/\\/?\\?(.+)$`, 'is').exec(input)?.[1] ?? null;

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

export type OfferReading =
  | { ok: true; offer: CredentialOffer }
  | {
      ok: false;
      reason: Extract<
        ScanInvalidReason,
        | 'offer_malformed'
        | 'offer_insecure_issuer'
        | 'offer_unsupported_grant'
        | 'offer_unsupported_tx_code'
      >;
    };

function readOffer(
  value: unknown,
  options: Pick<ClassifyOptions, 'allowPrivateHttp'>,
): OfferReading {
  const parsed = offerSchema.safeParse(value);
  if (!parsed.success) return { ok: false, reason: 'offer_malformed' };
  const { credential_issuer, credential_configuration_ids, grants } = parsed.data;

  const issuer = checkUrl(credential_issuer, options);
  if (!issuer.ok)
    return {
      ok: false,
      reason: issuer.reason === 'insecure-issuer' ? 'offer_insecure_issuer' : 'offer_malformed',
    };
  // an issuer identifier has neither query nor fragment (section 12.2.1)
  if (credential_issuer.includes('?')) return { ok: false, reason: 'offer_malformed' };

  if (!Object.hasOwn(grants, PRE_AUTHORIZED_GRANT)) {
    return {
      ok: false,
      reason: Object.keys(grants).length > 0 ? 'offer_unsupported_grant' : 'offer_malformed',
    };
  }
  const grant = grantSchema.partial({ tx_code: true }).safeParse(grants[PRE_AUTHORIZED_GRANT]);
  if (!grant.success) return { ok: false, reason: 'offer_malformed' };
  if (grant.data.tx_code !== undefined && grant.data.tx_code !== null)
    return { ok: false, reason: 'offer_unsupported_tx_code' };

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

/** An offer object as JSON text: from a code (by value), or fetched (by reference, parse-offer.ts). */
export function readOfferJson(
  json: string,
  options: Pick<ClassifyOptions, 'allowPrivateHttp'>,
): OfferReading {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, reason: 'offer_malformed' }; // the parser's message would quote the text
  }
  return readOffer(value, options);
}

function classifyOffer(input: string, options: ClassifyOptions): ScannedCode {
  const query = queryOf(input, 'openid-credential-offer');
  const read = query === null ? null : readParams(query);
  if (!read) return invalid('offer_malformed');
  if (!read.ok)
    return invalid(read.reason === 'duplicate' ? 'duplicate_parameter' : 'offer_malformed');
  const byValue = read.params.get('credential_offer');
  const byReference = read.params.get('credential_offer_uri');
  if ((byValue === undefined) === (byReference === undefined)) return invalid('offer_malformed');
  if (byValue !== undefined) {
    const offer = readOfferJson(byValue, options);
    return offer.ok ? { kind: 'credential_offer', offer: offer.offer } : invalid(offer.reason);
  }
  // the same rules as the fetch will apply (safe-fetch.ts); nothing is fetched here
  const address = checkUrl(byReference!, options);
  if (!address.ok)
    return invalid(
      address.reason === 'insecure-issuer' ? 'offer_insecure_issuer' : 'offer_malformed',
    );
  return { kind: 'credential_offer', offerUri: byReference! };
}

// ---------------------------------------------------------------------------------------------
// Verification requests (OpenID4VP 1.0, Decision 041)

function classifyRequest(input: string, options: ClassifyOptions): ScannedCode {
  const query = queryOf(input, 'openid4vp');
  const read = query === null ? null : readParams(query);
  if (!read) return invalid('request_malformed');
  if (!read.ok)
    return invalid(read.reason === 'duplicate' ? 'duplicate_parameter' : 'request_malformed');
  const { params } = read;
  // the request itself in the code: not signed, or not where it can be checked
  if (params.has('request')) return invalid('request_by_value_unsupported');
  const clientId = params.get('client_id');
  const requestUri = params.get('request_uri');
  if (requestUri === undefined)
    return invalid(
      params.has('dcql_query') || params.has('response_type')
        ? 'request_by_value_unsupported'
        : 'request_malformed',
    );
  if (!clientId || clientId.length > MAX_URL_LENGTH) return invalid('request_malformed');
  if (!clientId.startsWith(CLIENT_ID_PREFIX)) return invalid('request_client_unsupported');
  // §5.10: GET, the default, is what the platform answers; POST (with a wallet_nonce) is not supported
  const method = params.get('request_uri_method');
  if (method !== undefined && method !== 'get') return invalid('request_uri_method_unsupported');

  // a well-formed link, but without its own platform the wallet can check no request at all: say that, not that the
  // request is wrong (Sprint 3, Issue 4)
  if (options.platformOrigin === null) return invalid('wallet_not_configured');

  // https anywhere (the request screen then accepts only the wallet's platform); http only to that platform itself
  const secure = checkUrl(requestUri, { allowPrivateHttp: false });
  if (secure.ok) return { kind: 'verification_request', clientId, requestUri };
  if (secure.reason === 'malformed') return invalid('request_malformed');
  const plain = checkUrl(requestUri, { allowPrivateHttp: true });
  const ownPlatform = plain.ok && plain.origin === options.platformOrigin.toLowerCase();
  return ownPlatform
    ? { kind: 'verification_request', clientId, requestUri }
    : invalid('request_uri_insecure');
}

// ---------------------------------------------------------------------------------------------

/** What a scanned or pasted string is. Never throws, never fetches. */
export function classifyScannedCode(raw: string, options: ClassifyOptions): ScannedCode {
  // the length in UTF-16 units first, so that huge input is not even encoded
  if (raw.length > MAX_INPUT_BYTES || utf8Length(raw) > MAX_INPUT_BYTES)
    return invalid('too_large');
  const input = raw.trim();
  if (OFFER_SCHEME.test(input)) return classifyOffer(input, options);
  if (REQUEST_SCHEME.test(input)) return classifyRequest(input, options);
  if (OTHER_REQUEST_SCHEME.test(input)) return invalid('request_scheme_unsupported');
  // plain links, text, Wi-Fi codes, other apps' schemes: never opened
  return invalid('not_univault_code');
}
