/**
 * Presentations and key-binding JWTs (RFC 9901 §4.3 and §7) – Node.js and React Native.
 *
 * The holder shows an SD-JWT with the disclosures of their choice and proves with a key-binding JWT (KB-JWT)
 * that they have the private key of its `cnf`. No private key ever enters this library: the signer is a
 * callback (the wallet passes its key manager's sign()).
 *
 *   createPresentation()     presentation.ts (Decision 065): THE builder of presentations and KB-JWTs
 *   sdHash()                 sd_hash over `<JWT>~<disclosure>~…~`
 *   verifyKeyBinding()       the verifier's side. It does NOT check the issuer's signature:
 *                            call verifySdJwt() on the same text as well, always.
 */
import { base64urlDecode } from '@sd-jwt/core';
import { base64UrlToBytes, bytesToBase64Url } from './base64url.js';
import { HOLDER_KEY_ALG, KB_JWT_TYP, SD_HASH_ALG } from './constants.js';
import { sha256Hasher } from './hash.js';
import { holderKeyOf, verifyEs256, type HolderPublicJwk } from './holder-key.js';

export type KeyBindingErrorCode =
  /** Not `<JWT>~…~` / `<JWT>~…~<KB-JWT>`, or a part that cannot be read. */
  | 'MALFORMED_TOKEN'
  /** An SD-JWT without a KB-JWT (RFC 9901 §7.3 step 2). */
  | 'KEY_BINDING_MISSING'
  /** The credential has no usable holder key in cnf. */
  | 'INVALID_HOLDER_KEY'
  | 'WRONG_TYPE'
  | 'UNSUPPORTED_ALGORITHM'
  | 'INVALID_SIGNATURE'
  /** iat, aud, nonce or sd_hash missing or of another type. */
  | 'MALFORMED_CLAIMS'
  /** Made for other disclosures, or for another credential. */
  | 'SD_HASH_MISMATCH'
  | 'WRONG_AUDIENCE'
  | 'WRONG_NONCE'
  /** Too old (iat), or expired (exp). */
  | 'STALE'
  /** Made in the future (iat, nbf). */
  | 'FROM_FUTURE';

/** A mistake of the caller, never of a token that came from somewhere else. */
export class PresentationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PresentationError';
  }
}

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

const isJws = (text: string): boolean => {
  const segments = text.split('.');
  return segments.length === 3 && segments.every((s) => B64URL.test(s));
};

/** The signed payload of an SD-JWT's issuer JWT (not verified); null if it cannot be read. */
const payloadOf = (jwt: string): Record<string, unknown> | null =>
  isJws(jwt) ? parseObject(jwt.split('.')[1]!) : null;

/** RFC 9901 §4.1.1: absent means sha-256. Nothing else is supported. */
const usesSha256 = (payload: Record<string, unknown>): boolean =>
  payload._sd_alg === undefined || payload._sd_alg === SD_HASH_ALG;

/** sd_hash (RFC 9901 §4.3.1): over the US-ASCII bytes of `<JWT>~<disclosure>~…~`. */
export const sdHash = (presentation: string): string =>
  bytesToBase64Url(sha256Hasher(presentation, SD_HASH_ALG));

export interface VerifyKeyBindingOptions {
  expectedAud: string;
  /** The nonce the verifier gave out for this presentation (it must be used once). */
  expectedNonce: string;
  /** Seconds. */
  now: number;
  /** How old the KB-JWT may be. */
  maxAgeSeconds: number;
  /** How far the holder's clock may be ahead. Default 60. */
  clockSkewSeconds?: number;
}

export type KeyBindingResult =
  | {
      valid: true;
      /** The key that signed: the credential's cnf. */
      holderJwk: HolderPublicJwk;
      iat: number;
    }
  | { valid: false; error: KeyBindingErrorCode };

/**
 * Checks the KB-JWT of an SD-JWT+KB (RFC 9901 §7.3 steps 2, 3 and 5). The key comes from the credential's cnf and
 * from nowhere else (a jwk in the KB-JWT's header is ignored). Never throws for a bad token.
 *
 * THE ISSUER'S SIGNATURE IS NOT CHECKED HERE. Without verifySdJwt() on the same text, cnf is whatever the sender
 * wrote.
 */
export function verifyKeyBinding(
  sdJwtWithKb: string,
  options: VerifyKeyBindingOptions,
): KeyBindingResult {
  const { expectedAud, expectedNonce, now, maxAgeSeconds } = options;
  const skew = options.clockSkewSeconds ?? 60;
  if (expectedAud === '' || expectedNonce === '') {
    throw new PresentationError('expectedAud and expectedNonce are required');
  }
  const refused = (error: KeyBindingErrorCode): KeyBindingResult => ({ valid: false, error });

  // 2., 3. Parse
  if (typeof sdJwtWithKb !== 'string') return refused('MALFORMED_TOKEN');
  const end = sdJwtWithKb.lastIndexOf('~');
  const presentation = sdJwtWithKb.slice(0, end + 1);
  const [jwt = '', ...disclosures] = presentation.split('~').slice(0, -1);
  const credential = end > 0 ? payloadOf(jwt) : null;
  if (!credential || !disclosures.every((d) => B64URL.test(d)) || !usesSha256(credential)) {
    return refused('MALFORMED_TOKEN');
  }
  const kbJwt = sdJwtWithKb.slice(end + 1);
  if (kbJwt === '') return refused('KEY_BINDING_MISSING');
  if (!isJws(kbJwt)) return refused('MALFORMED_TOKEN');
  const [head, body, signature] = kbJwt.split('.') as [string, string, string];

  // 5a. The holder's key
  const holder = holderKeyOf(credential);
  if (holder.state !== 'valid') return refused('INVALID_HOLDER_KEY');

  // 5b., 5d. Algorithm and type; no critical extension is understood here (RFC 7515 §4.1.11)
  const header = parseObject(head);
  if (!header) return refused('MALFORMED_TOKEN');
  if (header.alg !== HOLDER_KEY_ALG) return refused('UNSUPPORTED_ALGORITHM');
  if (header.typ !== KB_JWT_TYP || Object.hasOwn(header, 'crit')) return refused('WRONG_TYPE');

  // 5c. Signature
  let bytes: Uint8Array;
  try {
    bytes = base64UrlToBytes(signature);
  } catch {
    return refused('MALFORMED_TOKEN');
  }
  if (!verifyEs256(holder.jwk, new TextEncoder().encode(`${head}.${body}`), bytes)) {
    return refused('INVALID_SIGNATURE');
  }

  // Only now is anything in it believed to be the holder's
  const { iat, aud, nonce, sd_hash: hash, exp, nbf } = parseObject(body) ?? {};
  const isTime = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);
  if (
    !isTime(iat) ||
    typeof aud !== 'string' ||
    typeof nonce !== 'string' ||
    typeof hash !== 'string' ||
    (exp !== undefined && !isTime(exp)) ||
    (nbf !== undefined && !isTime(nbf))
  ) {
    return refused('MALFORMED_CLAIMS');
  }
  // 5g. Exactly the issuer JWT and the disclosures that were sent
  if (hash !== sdHash(presentation)) return refused('SD_HASH_MISMATCH');
  // 5f. For this verifier and this transaction
  if (aud !== expectedAud) return refused('WRONG_AUDIENCE');
  if (nonce !== expectedNonce) return refused('WRONG_NONCE');
  // 5e., 5h. Time
  if (iat > now + skew || (nbf !== undefined && nbf > now + skew)) return refused('FROM_FUTURE');
  if (now - iat > maxAgeSeconds || (exp !== undefined && exp <= now)) return refused('STALE');
  return { valid: true, holderJwk: holder.jwk, iat };
}
