// Node.js-only entry point of @univault/crypto-core (uses node:crypto and node:fs).
// Also re-exports the universal helpers for convenience.
export * from '../index.js';
export * from './issuer-keys.js';
export * from './sd-jwt-issuer.js';
export * from './jwt-signer.js';
export * from './testing-signer.js';
// replaces the universal verifySdJwt here: the same checks with OpenSSL
export { verifySdJwt } from './sd-jwt-verifier.js';
// and verifyPresentation(), likewise
export { verifyPresentation } from './presentation-verifier.js';
