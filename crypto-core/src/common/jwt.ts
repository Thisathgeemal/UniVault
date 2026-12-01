/**
 * Verification of a compact JWT – Node.js and React Native:
 *   verifyJwt()       RS256, signed by an issuer (not a credential: see verifySdJwt); status responses (Decision 033)
 *   verifyEs256Jwt()  ES256, signed by the platform or a verifier; verifier identity (Decision 039)
 *
 * The expected `typ` is REQUIRED (RFC 8725 §3.11): an issuer signs credentials and other
 * statements with the same key, and one must never be accepted as the other. Claims (iss, exp, …)
 * are the caller's to check. Never throws.
 */
import { base64urlDecode } from '@sd-jwt/core';
import { base64UrlToBytes } from './base64url.js';
import {
  ISSUER_KEY_ALG,
  VERIFIER_KEY_ALG,
  type EcPublicJwk,
  type IssuerPublicJwk,
} from './constants.js';
import { validateHolderPublicJwk, verifyEs256 } from './holder-key.js';
import { computeEcJwkThumbprint } from './jwk-thumbprint.js';
import { verifyRs256 } from './rs256.js';

export type JwtErrorCode =
  | 'MALFORMED_TOKEN'
  | 'UNSUPPORTED_ALGORITHM'
  | 'WRONG_TYPE'
  | 'KEY_ID_MISMATCH'
  | 'INVALID_SIGNATURE';

export type JwtVerificationResult =
  | { valid: true; header: Record<string, unknown>; payload: Record<string, unknown> }
  | { valid: false; error: JwtErrorCode };

const B64URL = /^[A-Za-z0-9_-]+$/;

function parseObject(segment: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(base64urlDecode(segment));
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null; // the parser's message would quote the text
  }
}

function verifyCompact<K extends { kid: string }>(
  token: string,
  keys: readonly K[],
  typ: string,
  alg: string,
  verifySignature: (key: K, data: Uint8Array, signature: Uint8Array) => boolean,
): JwtVerificationResult {
  const refused = (error: JwtErrorCode): JwtVerificationResult => ({ valid: false, error });
  const segments = typeof token === 'string' ? token.split('.') : [];
  if (segments.length !== 3 || !segments.every((s) => B64URL.test(s))) {
    return refused('MALFORMED_TOKEN');
  }
  const [head, body, signature] = segments as [string, string, string];
  const header = parseObject(head);
  if (!header) return refused('MALFORMED_TOKEN');
  if (header.alg !== alg) return refused('UNSUPPORTED_ALGORITHM');
  // RFC 7515 §4.1.11: no critical extension is understood here
  if (header.typ !== typ || Object.hasOwn(header, 'crit')) return refused('WRONG_TYPE');
  const key = keys.find(({ kid }) => kid === header.kid);
  if (!key) return refused('KEY_ID_MISMATCH');

  let bytes: Uint8Array;
  try {
    bytes = base64UrlToBytes(signature);
  } catch {
    return refused('MALFORMED_TOKEN');
  }
  if (!verifySignature(key, new TextEncoder().encode(`${head}.${body}`), bytes)) {
    return refused('INVALID_SIGNATURE');
  }
  // read only now: nothing of an unsigned payload is parsed
  const payload = parseObject(body);
  return payload ? { valid: true, header, payload } : refused('MALFORMED_TOKEN');
}

/**
 * @param token compact JWS: `<header>.<payload>.<signature>`
 * @param keys  the issuer's published keys; the one of the header's kid is used, no other
 * @param typ   the exact `typ` the header must have
 */
export function verifyJwt(
  token: string,
  keys: readonly IssuerPublicJwk[],
  typ: string,
): JwtVerificationResult {
  return verifyCompact(token, keys, typ, ISSUER_KEY_ALG, verifyRs256);
}

/** The same for ES256 (P-256). A key whose kid is not its RFC 7638 thumbprint verifies nothing. */
export function verifyEs256Jwt(
  token: string,
  keys: readonly EcPublicJwk[],
  typ: string,
): JwtVerificationResult {
  return verifyCompact(token, keys, typ, VERIFIER_KEY_ALG, (key, data, signature) => {
    try {
      const jwk = validateHolderPublicJwk(key);
      return computeEcJwkThumbprint(jwk) === key.kid && verifyEs256(jwk, data, signature);
    } catch {
      return false;
    }
  });
}
