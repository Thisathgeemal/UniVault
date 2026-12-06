/**
 * FOR TESTS AND EVIDENCE SCRIPTS ONLY (Decision 065): a HolderSigner from a raw private JWK – Node.js only.
 *
 * A wallet never has its private key as a JWK outside its key manager: it passes a signer built there
 * (wallet/src/security/keys.ts keyBindingSigner(), which requires an AuthProof). This helper lives in the Node.js
 * entry (`@univault/crypto-core/node`), which Metro refuses to bundle, so it can never reach the wallet.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { HOLDER_KEY_ALG } from '../common/constants.js';
import { validateHolderPublicJwk } from '../common/holder-key.js';
import type { HolderSigner } from '../common/presentation.js';

/** A P-256 private key as a JWK (`d` and the public x, y). */
export interface PrivateEcJwkForTesting {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
  d: string;
}

/** ES256 signer of the key in `privateJwk`; publicJwk = its public members. Throws for anything else. */
export function signerFromPrivateJwkForTesting(privateJwk: PrivateEcJwkForTesting): HolderSigner {
  if (typeof privateJwk?.d !== 'string' || privateJwk.d === '') {
    throw new Error('A private P-256 JWK (with d) is required');
  }
  const publicJwk = validateHolderPublicJwk({
    kty: privateJwk.kty,
    crv: privateJwk.crv,
    x: privateJwk.x,
    y: privateJwk.y,
  });
  const key = createPrivateKey({ key: { ...privateJwk }, format: 'jwk' });
  return {
    alg: HOLDER_KEY_ALG,
    publicJwk,
    sign: (data) =>
      Promise.resolve(new Uint8Array(sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' }))),
  };
}
