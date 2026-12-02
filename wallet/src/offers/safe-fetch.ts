/**
 * Requests to addresses that came from a scanned code or from an issuer's metadata: UNTRUSTED
 * (docs/security/offer-scanning.md). The only fetch of the offer and receive flows and of the status client.
 *
 * URL rules: the authority must be a plain ASCII host with an optional port (so no user name or
 * password, no look-alike characters, no "@" tricks), no fragment, no white space. https only, except
 * http to a private-network address in development builds. 10 s, a size limit, JSON (or a JWT, if asked
 * for), no redirects.
 * Nothing here logs, and no result or error quotes an address, a request or a response.
 */

/** A response larger than this is refused (an offer, metadata, a token). */
export const MAX_RESPONSE_BYTES = 16 * 1024;
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_URL_LENGTH = 2048;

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

export type UrlProblem = 'malformed' | 'insecure-issuer';
export type UrlCheck =
  { ok: true; origin: string; host: string; path: string } | { ok: false; reason: UrlProblem };

export function checkUrl(url: string, options: { allowPrivateHttp: boolean }): UrlCheck {
  const match = AUTHORITY.exec(url);
  const readable = /^[\x21-\x7e]+$/.test(url) && !/[#\\]/.test(url);
  if (!match || !readable || url.length > MAX_URL_LENGTH) return { ok: false, reason: 'malformed' };
  const scheme = match[1]!.toLowerCase();
  const name = match[2]!.toLowerCase();
  const host = name + (match[3] ?? '');
  if (scheme === 'http' && !(options.allowPrivateHttp && isPrivateHost(name)))
    return { ok: false, reason: 'insecure-issuer' };
  return { ok: true, origin: `${scheme}://${host}`, host, path: url.slice(match[0].length) };
}

export interface SafeRequest {
  /** http to private-network addresses (development builds only). */
  allowPrivateHttp: boolean;
  /** Aborts the request (the holder left the screen, or the wallet was locked). */
  signal?: AbortSignal | undefined;
  fetchImpl?: typeof fetch | undefined;
  /** Default GET. */
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /** Default json. Otherwise a 200 must be application/<that>; an error is JSON all the same. */
  accept?: 'json' | 'jwt' | 'oauth-authz-req+jwt';
  /** Default MAX_RESPONSE_BYTES. */
  maxBytes?: number;
  /**
   * Called as soon as the server's response arrives, whatever is then made of it: the caller knows the request got an
   * answer (sharing never repeats one that did). Not called when no response came (no connection, the time limit).
   */
  onAnswer?: () => void;
}

export type SafeResponse =
  | {
      ok: true;
      status: number;
      text: string;
      /** The DPoP-Nonce header, if it is a well-formed nonce (RFC 9449 section 8.1). */
      dpopNonce: string | null;
      /** The WWW-Authenticate header. */
      challenge: string | null;
    }
  | { ok: false; reason: UrlProblem | 'fetch-failed' | 'too-large' };

/** The text of a response, at most `limit` bytes; null when it is larger. */
async function readLimited(response: Response, limit: number): Promise<string | null> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > limit) return null;
  const reader = response.body?.getReader();
  if (!reader) throw new Error('no body');
  const bytes = new Uint8Array(limit);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(bytes.subarray(0, length));
    if (length + value.length > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    bytes.set(value, length);
    length += value.length;
  }
}

/** RFC 9449 section 8.1: NQCHAR (so also one header only: a joined one has a comma and a space). */
const wellFormedNonce = (value: string | null): string | null =>
  value !== null && value.length <= 512 && /^[\x21\x23-\x5b\x5d-\x7e]+$/.test(value) ? value : null;

const JSON_TYPE = /^application\/([\w.-]+\+)?json\s*(;|$)/i;
const JWT_TYPE = /^application\/jwt\s*(;|$)/i;
const REQUEST_TYPE = /^application\/oauth-authz-req\+jwt\s*(;|$)/i;
const SUCCESS_TYPES = { json: JSON_TYPE, jwt: JWT_TYPE, 'oauth-authz-req+jwt': REQUEST_TYPE };

/** A JSON response (as text; or a JWT, if asked for) with its status. Anything else is 'fetch-failed'. Never throws. */
export async function safeFetch(url: string, request: SafeRequest): Promise<SafeResponse> {
  const address = checkUrl(url, request);
  if (!address.ok) return address;
  if (request.signal?.aborted) return { ok: false, reason: 'fetch-failed' };

  const controller = new AbortController();
  const abort = () => controller.abort();
  request.signal?.addEventListener('abort', abort);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // a hanging body must not outlive the limit, whatever the fetch implementation does with the signal
  const stopped = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error('stopped')));
    timer = setTimeout(abort, FETCH_TIMEOUT_MS);
  });
  const load = async (): Promise<SafeResponse> => {
    const response = await (request.fetchImpl ?? fetch)(url, {
      method: request.method ?? 'GET',
      headers: { Accept: `application/${request.accept ?? 'json'}`, ...request.headers },
      ...(request.body === undefined ? {} : { body: request.body }),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    });
    request.onAnswer?.();
    // a second line of defence, should a fetch implementation ignore `redirect`
    const landed = response.url ? AUTHORITY.exec(response.url) : null;
    const origin = landed && `${landed[1]}://${landed[2]}${landed[3] ?? ''}`.toLowerCase();
    if (response.redirected || (response.url && origin !== address.origin))
      return { ok: false, reason: 'fetch-failed' };
    const type = response.headers.get('content-type') ?? '';
    const expected = response.status === 200 ? SUCCESS_TYPES[request.accept ?? 'json'] : JSON_TYPE;
    if (!expected.test(type)) return { ok: false, reason: 'fetch-failed' };
    const text = await readLimited(response, request.maxBytes ?? MAX_RESPONSE_BYTES);
    return text === null
      ? { ok: false, reason: 'too-large' }
      : {
          ok: true,
          status: response.status,
          text,
          dpopNonce: wellFormedNonce(response.headers.get('dpop-nonce')),
          challenge: response.headers.get('www-authenticate'),
        };
  };
  try {
    return await Promise.race([load(), stopped]);
  } catch {
    return { ok: false, reason: 'fetch-failed' };
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener('abort', abort);
    controller.abort();
  }
}
