/**
 * Reads the text of a verification request's QR code (OpenID4VP 1.0, Decision 041): UNTRUSTED, like every scanned
 * text (docs/security/offer-scanning.md). Nothing here fetches, opens or logs it. Only the form that UniVault
 * understands passes: by reference, with the client identifier prefix `verifier_attestation`.
 */
import { MAX_INPUT_BYTES, readQuery, utf8Length } from '../offers/parse-offer';
import { checkUrl, MAX_URL_LENGTH } from '../offers/safe-fetch';
import { CLIENT_ID_PREFIX } from './verifier-identity';

export interface RequestLink {
  /** With its prefix, exactly as scanned. */
  clientId: string;
  requestUri: string;
}

export type RequestLinkProblem =
  | 'too-large'
  | 'request-malformed'
  /** The request itself is in the code (or `request` is): not signed, or not where it can be checked. */
  | 'request-by-value'
  /** Another scheme or another kind of client identifier. */
  | 'request-unsupported'
  | 'request-insecure';

export type RequestLinkResult =
  { ok: true; link: RequestLink } | { ok: false; reason: RequestLinkProblem };

const fail = (reason: RequestLinkProblem): RequestLinkResult => ({ ok: false, reason });

/** Never throws. Other parameters are ignored (OpenID4VP 1.0 §5): only the signed request counts (§5.10.1). */
export function parseRequestLink(
  raw: string,
  options: { allowPrivateHttp: boolean },
): RequestLinkResult {
  if (raw.length > MAX_INPUT_BYTES || utf8Length(raw) > MAX_INPUT_BYTES) return fail('too-large');
  const input = raw.trim();
  if (!/^openid4vp:\/\//i.test(input)) return fail('request-unsupported');
  const query = /^openid4vp:\/\/\/?\?(.+)$/is.exec(input)?.[1];
  const params = query === undefined ? null : readQuery(query);
  if (!params) return fail('request-malformed');

  const clientId = params.get('client_id');
  const requestUri = params.get('request_uri');
  if (params.has('request')) return fail('request-by-value');
  if (requestUri === undefined) {
    return fail(
      params.has('dcql_query') || params.has('response_type')
        ? 'request-by-value'
        : 'request-malformed',
    );
  }
  if (!clientId || clientId.length > MAX_URL_LENGTH) return fail('request-malformed');
  if (!clientId.startsWith(CLIENT_ID_PREFIX)) return fail('request-unsupported');
  const address = checkUrl(requestUri, options);
  if (!address.ok)
    return fail(address.reason === 'insecure-issuer' ? 'request-insecure' : 'request-malformed');
  return { ok: true, link: { clientId, requestUri } };
}
