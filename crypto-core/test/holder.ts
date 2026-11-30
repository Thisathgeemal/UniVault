/** A holder key for tests, and createSdJwt() bound to it. */
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { createSdJwt, type CredentialClaims, type HolderPublicJwk } from '../src/node/index.js';

export interface TestHolder {
  jwk: HolderPublicJwk;
  privateKey: KeyObject;
  /** ES256, raw r || s, as the wallet's key manager signs. */
  sign: (data: Uint8Array) => Uint8Array;
}

export function newHolder(): TestHolder {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return {
    jwk: { kty: 'EC', crv: 'P-256', x, y },
    privateKey,
    sign: (data) =>
      new Uint8Array(sign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' })),
  };
}

/** The key the credentials of most tests are bound to. */
export const HOLDER = newHolder();

/** createSdJwt(), bound to HOLDER; a `cnf` in the claims (what a test expects back) is left to it. */
export const createBoundSdJwt = (
  claims: CredentialClaims,
  fields: readonly string[],
  key: Parameters<typeof createSdJwt>[2],
): Promise<string> => {
  const { cnf: _cnf, ...rest } = claims ?? {};
  const input = claims === null || Array.isArray(claims) ? claims : (rest as CredentialClaims);
  return createSdJwt(input, fields, key, { holderJwk: HOLDER.jwk });
};
