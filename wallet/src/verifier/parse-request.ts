/**
 * A verification request's link in the shape the request flow and its tests use. The rules are THE classifier's
 * (src/scan/classify.ts): openid4vp:// by reference, client_id with `verifier_attestation:`, request_uri https (http only
 * to the wallet's own platform), request_uri_method absent or "get", no parameter twice, at most 4 KB. Nothing here
 * fetches, opens or logs.
 */
import { classifyScannedCode, type ScanInvalidReason } from '../scan/classify';
import { ownPlatform } from './verifier-identity';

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
  /** Another scheme, another kind of client identifier, or a request_uri_method other than GET. */
  | 'request-unsupported'
  | 'request-insecure';

export type RequestLinkResult =
  { ok: true; link: RequestLink } | { ok: false; reason: RequestLinkProblem };

const PROBLEMS: Partial<Record<ScanInvalidReason, RequestLinkProblem>> = {
  too_large: 'too-large',
  request_by_value_unsupported: 'request-by-value',
  request_uri_insecure: 'request-insecure',
  request_scheme_unsupported: 'request-unsupported',
  request_client_unsupported: 'request-unsupported',
  request_uri_method_unsupported: 'request-unsupported',
  wallet_not_configured: 'request-unsupported',
  not_univault_code: 'request-unsupported',
};

/** Never throws. `allowPrivateHttp` is kept for the callers; http is decided by the wallet's own platform alone. */
export function parseRequestLink(
  raw: string,
  options: { allowPrivateHttp: boolean },
): RequestLinkResult {
  const code = classifyScannedCode(raw, {
    allowPrivateHttp: options.allowPrivateHttp,
    platformOrigin: ownPlatform()?.origin ?? null,
  });
  if (code.kind === 'verification_request')
    return { ok: true, link: { clientId: code.clientId, requestUri: code.requestUri } };
  if (code.kind === 'credential_offer') return { ok: false, reason: 'request-unsupported' };
  return { ok: false, reason: PROBLEMS[code.reason] ?? 'request-malformed' };
}
