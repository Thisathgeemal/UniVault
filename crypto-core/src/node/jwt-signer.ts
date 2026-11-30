/**
 * RS256 signing of a JWT with an issuer key – Node.js only. For statements of an issuer that are
 * not credentials (signed status responses, Decision 033); verifyJwt() is its counterpart.
 */
import { createSign } from 'node:crypto';
import { ISSUER_KEY_ALG, SD_JWT_VC_TYP } from '../common/constants.js';
import { toPrivateKeyObject } from './private-key.js';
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
