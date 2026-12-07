/**
 * verifyPresentation() on Node.js: the shared checks (src/common/presentation-verifier.ts, every rule) with OpenSSL for
 * the RSA arithmetic, as verifySdJwt() on Node.js. test/presentation-verifier.test.ts checks both give the same result.
 */
import { createVerify } from 'node:crypto';
import type { IssuerPublicJwk } from '../common/constants.js';
import {
  verifyPresentationWith,
  type PresentationVerificationResult,
  type VerifyPresentationInput,
} from '../common/presentation-verifier.js';
import { issuerPublicKeyFromJwk } from './issuer-keys.js';

export function verifyPresentation(
  input: VerifyPresentationInput,
): Promise<PresentationVerificationResult> {
  return verifyPresentationWith(input, (jwk, data, signature) =>
    createVerify('RSA-SHA256')
      .update(data)
      .verify(issuerPublicKeyFromJwk(jwk as unknown as IssuerPublicJwk), signature),
  );
}
