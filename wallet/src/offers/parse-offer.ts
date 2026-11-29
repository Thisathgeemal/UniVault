/**
 * Scanned and pasted content is UNTRUSTED: this is the only place that reads it
 * (docs/security/offer-scanning.md). Nothing here opens, navigates to or logs it, and no result or
 * error contains the pre-authorised code or any part of the input.
 *
 * - classifyScan(): credential offer | verification request | anything else.
 * - parseOffer(): a credential offer by value (`credential_offer`) or by reference
 *   (`credential_offer_uri`), checked against OpenID4VCI 1.0 (Decision 011).
 *
 * URL rules (issuer and offer address): the authority must be a plain ASCII host with an optional port
 * (so no user name or password, no look-alike characters, no "@" tricks), no fragment, no white space.
 * https only, except http to a private-network address in development builds.
 */
import { z } from 'zod';

z.config({ jitless: true }); // no code generation on Hermes

/** A QR string (or pasted text) longer than this is refused unread. */
export const MAX_INPUT_BYTES = 4 * 1024;
/** A fetched offer larger than this is refused. */
export const MAX_RESPONSE_BYTES = 16 * 1024;
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_CONFIGURATIONS = 10;
const MAX_URL_LENGTH = 2048;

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
// URLs

const AUTHORITY =
  /^(https?):\/\/((?:[a-z0-9-]+\.)*[a-z0-9-]+|\[[0-9a-f:]+\])(:\d{1,5})?(?=[/?]|$)/i;

/** localhost, loopback, RFC 1918, link-local; IPv6 loopback, unique-local and link-local. */
export function isPrivateHost(host: string): boolean {
  const name = host.toLowerCase();
  if (name === 'localhost') return true;
  if (name.startsWith('[')) return /^\[(::1|f[cd][0-9a-f]{2}:.*|fe80:.*)\]$/.test(name);
  const parts = name.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) < 256))
    return false;
  const [a, b] = [Number(parts[0]), Number(parts[1])];
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

type UrlCheck = { ok: true; origin: string; host: string } | { ok: false; reason: OfferProblem };

function checkUrl(url: string, { allowPrivateHttp }: ParseOptions): UrlCheck {
  const match = AUTHORITY.exec(url);
  const readable = /^[\x21-\x7e]+$/.test(url) && !/[#\\]/.test(url);
  if (!match || !readable || url.length > MAX_URL_LENGTH) return { ok: false, reason: 'malformed' };
  const scheme = match[1]!.toLowerCase();
  const name = match[2]!.toLowerCase();
  const host = name + (match[3] ?? '');
  if (scheme === 'http' && !(allowPrivateHttp && isPrivateHost(name)))
    return { ok: false, reason: 'insecure-issuer' };
  return { ok: true, origin: `${scheme}://${host}`, host };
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

/** The text of a response, at most MAX_RESPONSE_BYTES; null when it is larger. */
async function readLimited(response: Response): Promise<string | null> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > MAX_RESPONSE_BYTES) return null;
  const reader = response.body?.getReader();
  if (!reader) throw new Error('no body');
  const bytes = new Uint8Array(MAX_RESPONSE_BYTES);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(bytes.subarray(0, length));
    if (length + value.length > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    bytes.set(value, length);
    length += value.length;
  }
}

/** Fetches an offer: https (or private http in development), 10 s, 16 KB, JSON, no redirects. */
async function fetchOffer(uri: string, options: ParseOptions): Promise<OfferResult> {
  const address = checkUrl(uri, options);
  if (!address.ok) return address;
  if (options.signal?.aborted) return fail('fetch-failed');

  const controller = new AbortController();
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // a hanging body must not outlive the limit, whatever the fetch implementation does with the signal
  const stopped = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error('stopped')));
    timer = setTimeout(abort, FETCH_TIMEOUT_MS);
  });
  const load = async (): Promise<OfferResult> => {
    const response = await (options.fetchImpl ?? fetch)(uri, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    });
    // a second line of defence, should a fetch implementation ignore `redirect`
    const landed = response.url ? AUTHORITY.exec(response.url) : null;
    const origin = landed && `${landed[1]}://${landed[2]}${landed[3] ?? ''}`.toLowerCase();
    if (response.redirected || (response.url && origin !== address.origin))
      return fail('fetch-failed');
    const type = response.headers.get('content-type') ?? '';
    if (response.status !== 200 || !/^application\/([\w.-]+\+)?json\s*(;|$)/i.test(type))
      return fail('fetch-failed');
    const body = await readLimited(response);
    return body === null ? fail('too-large') : readJson(body, options);
  };
  try {
    return await Promise.race([load(), stopped]);
  } catch {
    return fail('fetch-failed');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
    controller.abort();
  }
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
