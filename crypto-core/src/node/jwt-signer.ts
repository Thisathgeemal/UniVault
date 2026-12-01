/**
 * Signing of JWTs that are not credentials – Node.js only:
 *   createJwt()       RS256 with an issuer key (status responses, Decision 033) → verifyJwt()
 *   createEs256Jwt()  ES256 with the platform's or a verifier's key (Decision 039) → verifyEs256Jwt()
 */
import { createSign, sign, type KeyObject } from 'node:crypto';
import {
  ISSUER_KEY_ALG,
  KB_JWT_TYP,
  SD_JWT_VC_TYP,
  VERIFIER_KEY_ALG,
} from '../common/constants.js';
import { toEcPrivateKeyObject, toPrivateKeyObject } from './private-key.js';
import type { IssuerSigningKey } from './sd-jwt-issuer.js';

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A compact JWS over `payload`. `typ` is required, and never a credential's (RFC 8725 §3.11). */
export function createJwt(
  payload: Record<string, unknown>,
  typ: string,
  issuerKey: IssuerSigningKey,
): string {
  if (typ.length === 0 || typ === SD_JWT_VC_TYP) {
    throw new Error('A typ of its own is required (not a credential type)');
  }
  const privateKey = toPrivateKeyObject(issuerKey.privateKey);
  const input = `${encode({ alg: ISSUER_KEY_ALG, typ, kid: issuerKey.kid })}.${encode(payload)}`;
  return `${input}.${createSign('RSA-SHA256').update(input).sign(privateKey).toString('base64url')}`;
}

/**
 * A compact JWS over `payload`, ES256 (raw r || s, RFC 7518 §3.4). `typ` as in createJwt(). `header.jwt`: a JWT that
 * is sent along in the header, e.g. a verifier attestation (OpenID4VP 1.0 §12).
 */
export function createEs256Jwt(
  payload: Record<string, unknown>,
  typ: string,
  key: { kid: string; privateKey: KeyObject | string },
  header: { jwt?: string } = {},
): string {
  if (typ.length === 0 || typ === SD_JWT_VC_TYP || typ === KB_JWT_TYP) {
    throw new Error('A typ of its own is required (not a credential or key-binding type)');
  }
  const privateKey = toEcPrivateKeyObject(key.privateKey);
  const head = {
    alg: VERIFIER_KEY_ALG,
    typ,
    kid: key.kid,
    ...(header.jwt === undefined ? {} : { jwt: header.jwt }),
  };
  const input = `${encode(head)}.${encode(payload)}`;
  const signature = sign('sha256', Buffer.from(input), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${input}.${signature.toString('base64url')}`;
}
