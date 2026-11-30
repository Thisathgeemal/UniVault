/**
 * The holder's public key of a key-bound credential (`cnf.jwk`) – Node.js and React Native.
 *
 * THE ONE CHECK of a holder key: the issuer (before it signs `cnf`), the wallet (what it received)
 * and the verifier (before it trusts a key-binding JWT) all use it.
 * RFC 9901 §4.1.2 (cnf in an SD-JWT), RFC 7800 §3.1 and §3.2 (cnf, jwk), RFC 7517 §4.3 (key_ops),
 * RFC 7518 §6.2.1 (EC members), draft-ietf-oauth-sd-jwt-vc-27 §2.2.2.3 (cnf).
 */
import { p256 } from '@noble/curves/nist.js';
import { base64UrlToBytes, bytesToBase64Url } from './base64url.js';

/** The minimal public JWK: exactly these members. */
export interface HolderPublicJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}

export type HolderJwkErrorCode =
  | 'NOT_A_JWK'
  | 'PRIVATE_MEMBER'
  | 'WRONG_KEY_TYPE'
  | 'WRONG_CURVE'
  | 'INVALID_COORDINATE'
  | 'NOT_ON_CURVE'
  | 'UNEXPECTED_KEY_OPS';

const MESSAGES: Record<HolderJwkErrorCode, string> = {
  NOT_A_JWK: 'The holder key must be a JWK object',
  PRIVATE_MEMBER:
    'The holder key must be the public key only (a private or symmetric member was found)',
  WRONG_KEY_TYPE: 'The holder key must have kty "EC"',
  WRONG_CURVE: 'The holder key must have crv "P-256"',
  INVALID_COORDINATE: 'x and y of the holder key must be 32 bytes in Base64URL',
  NOT_ON_CURVE: 'The holder key is not a point on the P-256 curve',
  UNEXPECTED_KEY_OPS: 'key_ops of the holder key may only be ["verify"]',
};

/** Fixed message per code: never a value of the key. */
export class HolderJwkError extends Error {
  constructor(public readonly code: HolderJwkErrorCode) {
    super(MESSAGES[code]);
    this.name = 'HolderJwkError';
  }
}

/** RFC 7518 §6.2.2, §6.3.2 and §6.4: any of these means a private or symmetric key. */
export const PRIVATE_JWK_MEMBERS = ['d', 'k', 'p', 'q', 'dp', 'dq', 'qi', 'oth'] as const;

const COORDINATE_BYTES = 32;

/** A coordinate: exactly 32 bytes, and the one spelling of them (a thumbprint is over the text). */
function coordinate(value: unknown): Uint8Array {
  if (typeof value !== 'string') throw new HolderJwkError('INVALID_COORDINATE');
  let bytes: Uint8Array;
  try {
    bytes = base64UrlToBytes(value);
  } catch {
    throw new HolderJwkError('INVALID_COORDINATE');
  }
  if (bytes.length !== COORDINATE_BYTES || bytesToBase64Url(bytes) !== value) {
    throw new HolderJwkError('INVALID_COORDINATE');
  }
  return bytes;
}

/**
 * Checks that this is a public EC P-256 JWK and returns its four members; other public members (kid, alg,
 * use, …) are dropped. Throws HolderJwkError.
 */
export function validateHolderPublicJwk(jwk: unknown): HolderPublicJwk {
  if (typeof jwk !== 'object' || jwk === null || Array.isArray(jwk)) {
    throw new HolderJwkError('NOT_A_JWK');
  }
  const { kty, crv, x, y, key_ops: keyOps } = jwk as Record<string, unknown>;
  if (PRIVATE_JWK_MEMBERS.some((name) => name in jwk)) throw new HolderJwkError('PRIVATE_MEMBER');
  if (kty !== 'EC') throw new HolderJwkError('WRONG_KEY_TYPE');
  if (crv !== 'P-256') throw new HolderJwkError('WRONG_CURVE');
  if (keyOps !== undefined) {
    const ops: unknown[] = Array.isArray(keyOps) ? keyOps : [];
    if (ops.length !== 1 || ops[0] !== 'verify') throw new HolderJwkError('UNEXPECTED_KEY_OPS');
  }
  const point = new Uint8Array(1 + 2 * COORDINATE_BYTES);
  point[0] = 0x04; // uncompressed (SEC 1 §2.3.3)
  point.set(coordinate(x), 1);
  point.set(coordinate(y), 1 + COORDINATE_BYTES);
  try {
    p256.Point.fromBytes(point).assertValidity();
  } catch {
    throw new HolderJwkError('NOT_ON_CURVE');
  }
  return { kty: 'EC', crv: 'P-256', x: x as string, y: y as string };
}

/** The same key? Both must be valid (minimal). */
export const sameHolderJwk = (a: HolderPublicJwk, b: HolderPublicJwk): boolean =>
  a.x === b.x && a.y === b.y;

/**
 * ES256 (ECDSA P-256 with SHA-256, RFC 7518 §3.4): `signature` is the raw 64 bytes r || s. True only for a
 * valid one. Never throws.
 */
export function verifyEs256(
  key: HolderPublicJwk,
  data: Uint8Array,
  signature: Uint8Array,
): boolean {
  try {
    const point = new Uint8Array([0x04, ...base64UrlToBytes(key.x), ...base64UrlToBytes(key.y)]);
    // lowS: JOSE does not ask for it, and OpenSSL makes both
    return p256.verify(signature, data, point, { prehash: true, format: 'compact', lowS: false });
  } catch {
    return false;
  }
}

export type HolderKeyResult =
  | { state: 'none' }
  | { state: 'invalid'; reason: string }
  | { state: 'valid'; jwk: HolderPublicJwk };

/**
 * The holder key of a signed payload: `cnf` with a `jwk`, by value. Only one key (RFC 7800 §3.1: at most one
 * of jwk, jwe and jku), and never one that would have to be fetched.
 */
export function holderKeyOf(payload: Record<string, unknown>): HolderKeyResult {
  if (!Object.hasOwn(payload, 'cnf')) return { state: 'none' };
  const { cnf } = payload;
  if (typeof cnf !== 'object' || cnf === null || Array.isArray(cnf)) {
    return { state: 'invalid', reason: 'cnf is not an object' };
  }
  if ('jwe' in cnf || 'jku' in cnf) {
    return { state: 'invalid', reason: 'cnf must hold its key as jwk only' };
  }
  try {
    return { state: 'valid', jwk: validateHolderPublicJwk((cnf as { jwk?: unknown }).jwk) };
  } catch (e) {
    return { state: 'invalid', reason: (e as Error).message };
  }
}
