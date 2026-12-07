/**
 * EVIDENCE ONLY: the shared, self-contained fixtures of s3-verify-benchmark.mjs and s3-attack-demo.mjs.
 *
 * Throwaway keys made at run time (RS256 issuer, ES256 holder), synthetic claims, a fixed clock, injected lookups: no
 * network, no database, no real data, never reads .env or backend/keys. Runs under the backend's tsx (it imports the
 * engine's TypeScript source; plain node fails with ERR_MODULE_NOT_FOUND for backend/src/lib/issuer-identifier.js):
 *
 *   npm run evidence:benchmark | evidence:attacks | evidence:status-demo     (from the repository root)
 */
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import {
  createPresentation,
  createSdJwt,
  generateIssuerKeys,
  signerFromPrivateJwkForTesting,
} from '../../crypto-core/dist/node/index.js';
import { findTemplate } from '../../claims-validation/dist/templates.js';
import { hashBase64Url } from '../../backend/src/services/dpop-proof.ts';
import {
  verifyPresentationForSession,
  CHECK_IDS,
} from '../../backend/src/services/presentation-verification.ts';

export { verifyPresentationForSession, CHECK_IDS };

export const BASE = 'https://univault.example';
export const ISS = `${BASE}/api/v1/issuers/employer-a`;
export const CLIENT_ID = `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`;
export const NONCE = 'evidence-nonce-0123456789abcdefghijklmn';
export const NOW = new Date('2026-12-02T08:00:00.000Z');
export const NOW_S = NOW.getTime() / 1000;
export const QUERY = 'employment-verification';
export const VCT = 'urn:univault:vct:EmploymentCredential:1';
export const JTI = '6f1c1c55-2c4a-4f57-9a43-0f0d9a4fe001';
/** Synthetic person (no real data). */
export const CLAIMS = {
  full_name: 'Evidence Synthetic Person',
  employee_id: 'EVD-0001',
  designation: 'Analyst',
  department: 'Synthetic Department',
};
export const ASKED = ['full_name', 'employee_id', 'designation'];

export function holderKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  return {
    jwk: { kty: 'EC', crv: 'P-256', x, y },
    privateKey,
    /** What createPresentation() gets (Decision 065): a signer, never the key. Test keys only. */
    signer: signerFromPrivateJwkForTesting(privateKey.export({ format: 'jwk' })),
    sign: (data) =>
      new Uint8Array(sign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' })),
  };
}

/** Issuer keys and a holder, made now; nothing is written anywhere. */
export async function world() {
  const [issuer, impostor] = await Promise.all([generateIssuerKeys(), generateIssuerKeys()]);
  const holder = holderKey();
  const credential = await createSdJwt(
    { iss: ISS, vct: VCT, iat: NOW_S - 86_400, exp: NOW_S + 365 * 86_400, jti: JTI, ...CLAIMS },
    Object.keys(CLAIMS),
    { kid: issuer.kid, privateKey: issuer.privateKeyPem },
    { holderJwk: holder.jwk },
  );
  return { issuer, impostor, holder, credential };
}

/**
 * The presentation, as the wallet makes it: crypto-core createPresentation() (Decision 065). `over.aud`, `over.nonce`
 * and `over.iat` are passed to it; `over.signer` (another key) and `over.kbOver` (sd_hash over other text) are ATTACKS
 * that createPresentation() refuses to make, so their KB-JWT is forged by hand (forgeKeyBindingJwt).
 */
export async function present(credential, names, holder, over = {}) {
  const to = {
    audience: over.aud ?? CLIENT_ID,
    nonce: over.nonce ?? NONCE,
    issuedAt: over.iat ?? NOW_S - 5,
  };
  const made = await createPresentation({
    sdJwt: credential,
    select: { claims: names },
    signer: holder.signer,
    ...to,
  });
  if (!over.signer && over.kbOver === undefined) return made;
  const shown = made.slice(0, made.lastIndexOf('~') + 1);
  return shown + forgeKeyBindingJwt(over.kbOver ?? shown, (over.signer ?? holder).sign, to);
}

/** ATTACKS ONLY: a KB-JWT over any text, signed with any key, checked by nothing. Never what a wallet sends. */
export function forgeKeyBindingJwt(presentation, signWith, { audience, nonce, issuedAt }) {
  const input = `${b64({ typ: 'kb+jwt', alg: 'ES256' })}.${b64({
    iat: issuedAt,
    aud: audience,
    nonce,
    sd_hash: sha256(presentation),
  })}`;
  return `${input}.${Buffer.from(signWith(new TextEncoder().encode(input))).toString('base64url')}`;
}

/** The lookups verifyPresentationForSession() is given (in the backend: the database). */
export function deps(issuer, over = {}) {
  return {
    publicBaseUrl: BASE,
    findIssuer: async (id) => (id === 'employer-a' ? { id } : null),
    findIssuerKey: async (_issuerId, kid) =>
      kid === issuer.kid
        ? { jwk: issuer.publicJwk, activeUntil: null, compromised: over.compromised ?? false }
        : null,
    lookupStatus: async (_issuerId, _credentialId, at) => ({
      status: over.status ?? 'valid',
      source: over.source ?? 'live',
      checkedAt: over.checkedAt ?? at,
    }),
  };
}

export const context = () => ({
  template: findTemplate(QUERY),
  clientId: CLIENT_ID,
  nonceHash: hashBase64Url(NONCE),
  now: NOW,
});

export const vpToken = (presentation) => JSON.stringify({ [QUERY]: [presentation] });
export const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
export const sha256 = (text) => createHash('sha256').update(text).digest('base64url');
