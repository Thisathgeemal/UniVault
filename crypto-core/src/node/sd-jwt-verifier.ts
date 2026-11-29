/**
 * verifySdJwt() on Node.js: the shared verifier (src/common/sd-jwt-verifier.ts, every check) with
 * OpenSSL for the RSA arithmetic. Also accepts a KeyObject (then the kid is not compared).
 */
import { createVerify, type KeyObject } from 'node:crypto';
import type { IssuerPublicJwk } from '../common/constants.js';
import {
  verifySdJwtWith,
  type SdJwtVerificationResult,
  type VerifySdJwtOptions,
} from '../common/sd-jwt-verifier.js';
import { issuerPublicKeyFromJwk } from './issuer-keys.js';

export async function verifySdJwt(
  token: string,
  publicKey: IssuerPublicJwk | KeyObject,
  options: VerifySdJwtOptions = {},
): Promise<SdJwtVerificationResult> {
  if (publicKey === null || typeof publicKey !== 'object') {
    throw new TypeError('publicKey must be an issuer public JWK or a Node.js KeyObject');
  }
  const jwk = 'kty' in publicKey ? publicKey : undefined;
  return verifySdJwtWith(
    token,
    {
      kid: jwk?.kid,
      verify: (data, signature) =>
        createVerify('RSA-SHA256')
          .update(data)
          .verify(jwk ? issuerPublicKeyFromJwk(jwk) : (publicKey as KeyObject), signature),
    },
    options,
  );
}
