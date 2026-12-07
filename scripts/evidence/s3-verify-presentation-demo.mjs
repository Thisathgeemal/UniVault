/**
 * EVIDENCE ONLY: crypto-core's verifyPresentation() (Decision 066), the cryptographic check of one presentation, and its
 * structured result, on a synthetic Employment credential.
 *
 *   npm run evidence:verify-presentation        (from the repository root; runs under the backend's tsx)
 *
 * Six cases, each printed as the result JSON (sub-checks one per line, claim VALUES never printed, only their names):
 *   1  valid                                   → valid: true, the disclosed claims, vct, issuer, holder key thumbprint
 *   2  a disclosure changed after issuance     → credential_integrity / disclosures / invalid_disclosure
 *   3  the issuer signature by another key     → issuer_signature / signature / invalid_signature, NO disclosedClaims
 *   4  the KB-JWT signed by another key        → holder_binding / key_binding_signature / invalid_key_binding_signature
 *   5  checked against another nonce           → holder_binding / nonce / wrong_nonce
 *   6  checked against another audience        → holder_binding / audience / wrong_audience
 *
 * Self-contained: throwaway keys made now, synthetic claims, a resolver in this file (the backend's comes from its
 * database), no network, never reads .env. Screenshot: s3-vp-demo (docs/dev-log/evidence/s3-verify-presentation-guide.md).
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  createPresentation,
  createSdJwt,
  generateIssuerKeys,
  signerFromPrivateJwkForTesting,
  UNKNOWN_ISSUER,
  verifyPresentation,
} from '../../crypto-core/dist/node/index.js';

const ISS = 'https://univault.example/api/v1/issuers/employer-a';
const VCT = 'urn:univault:vct:EmploymentCredential:1';
const AUD = 'verifier_attestation:https://univault.example/api/v1/verifiers/agency-a';
const NONCE = randomBytes(32).toString('base64url');
const NOW = Math.floor(Date.now() / 1000);
/** Synthetic employee (no real data). */
const CLAIMS = {
  full_name: 'Evidence Synthetic Employee',
  employee_id: 'EV-66066',
  designation: 'Clerk',
  department: 'Synthetic Department',
};
const SHOWN = ['full_name', 'employee_id', 'designation'];

const [issuer, stranger] = await Promise.all([generateIssuerKeys(), generateIssuerKeys()]);
const holderOf = () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return signerFromPrivateJwkForTesting(privateKey.export({ format: 'jwk' }));
};
const holder = holderOf();
const other = holderOf();

const issue = (key) =>
  createSdJwt(
    {
      iss: ISS,
      vct: VCT,
      iat: NOW - 3600,
      exp: NOW + 86_400 * 365,
      jti: crypto.randomUUID(),
      ...CLAIMS,
    },
    Object.keys(CLAIMS),
    { kid: issuer.kid, privateKey: key.privateKeyPem }, // always the issuer's kid: a forger claims it
    { holderJwk: holder.publicJwk },
  );
const present = (sdJwt, signer = holder) =>
  createPresentation({
    sdJwt,
    select: { claims: SHOWN },
    signer,
    nonce: NONCE,
    audience: AUD,
    issuedAt: NOW,
  });

/** The verifier's trust: this issuer's key for its iss and kid. */
const resolveIssuerKey = (iss, kid) =>
  iss !== ISS ? UNKNOWN_ISSUER : kid === issuer.kid ? { publicJwk: issuer.publicJwk } : null;
const check = (presentation, over = {}) =>
  verifyPresentation({
    presentation,
    resolveIssuerKey,
    expectedNonce: NONCE,
    expectedAudience: AUD,
    now: NOW,
    ...over,
  });

const short = (text) => (text.length > 18 ? `${text.slice(0, 18)}… (${text.length} chars)` : text);
/** The result as JSON, readable: sub-checks one line each, claim names with the type of their value only. */
function show(result) {
  const view = {
    ...result,
    checks: Object.fromEntries(
      Object.entries(result.checks).map(([id, c]) => [
        id,
        {
          status: c.status,
          reasonCode: c.reasonCode,
          subChecks: c.subChecks.map(
            (s) => `${s.id}: ${s.status}${s.reasonCode ? ` (${s.reasonCode})` : ''}`,
          ),
        },
      ]),
    ),
    ...(result.disclosedClaims
      ? {
          disclosedClaims: Object.fromEntries(
            Object.entries(result.disclosedClaims).map(([name, v]) => [
              name,
              `<${typeof v}, not printed>`,
            ]),
          ),
        }
      : {}),
    ...(result.statusReference ? { statusReference: '<the credential’s status claim>' } : {}),
  };
  return JSON.stringify(view, null, 2)
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');
}

const valid = await present(await issue(issuer));
const [jwt, ...rest] = valid.split('~');
const disclosures = rest.slice(0, -1);
const changed = (() => {
  // the first disclosure's value replaced: same salt and name, another value, so another digest
  const [salt, name] = JSON.parse(Buffer.from(disclosures[0], 'base64url').toString());
  return Buffer.from(JSON.stringify([salt, name, 'Someone Else'])).toString('base64url');
})();
const tampered = [jwt, changed, ...disclosures.slice(1), rest.at(-1)].join('~');
// the KB-JWT signed by another key: a signer that shows the holder's public key but signs with another one
const stolen = await present(await issue(issuer), { ...holder, sign: other.sign });

const cases = [
  ['1. valid', valid, {}, 'valid'],
  [
    '2. a disclosure changed after issuance',
    tampered,
    {},
    'credential_integrity/invalid_disclosure',
  ],
  [
    '3. the issuer signature by another key (same kid)',
    await present(await issue(stranger)),
    {},
    'issuer_signature/invalid_signature',
  ],
  [
    '4. the KB-JWT signed by another key (stolen credential)',
    stolen,
    {},
    'holder_binding/invalid_key_binding_signature',
  ],
  [
    '5. checked against another nonce (replay)',
    valid,
    { expectedNonce: randomBytes(32).toString('base64url') },
    'holder_binding/wrong_nonce',
  ],
  [
    '6. checked against another audience',
    valid,
    { expectedAudience: `${AUD}-other` },
    'holder_binding/wrong_audience',
  ],
];

console.log(
  'crypto-core verifyPresentation() – structured results (Decision 066; throwaway keys, synthetic claims)\n',
);
console.log(`  expected nonce     ${short(NONCE)}`);
console.log(`  expected audience  ${short(AUD)}`);
console.log(`  now                ${NOW} (seconds)\n`);
let ok = true;
for (const [label, presentation, over, expected] of cases) {
  const result = await check(presentation, over);
  const failed = Object.values(result.checks).find((c) => c.status === 'failed');
  const got = result.valid ? 'valid' : `${failed.id}/${failed.reasonCode}`;
  const as = got === expected;
  ok &&= as;
  console.log(`${label}  →  ${got}${as ? '' : `   (EXPECTED ${expected})`}`);
  if (over.expectedNonce) console.log(`    (expected nonce ${short(over.expectedNonce)})`);
  if (over.expectedAudience) console.log(`    (expected audience ${short(over.expectedAudience)})`);
  console.log(show(result));
  if (label.startsWith('3.'))
    console.log(
      `    disclosedClaims ${'disclosedClaims' in result ? 'PRESENT (wrong!)' : 'absent: a credential whose signature failed gives no claims'}`,
    );
  console.log('');
}
console.log(ok ? 'Result: every case as expected' : 'Result: NOT as expected');
process.exitCode = ok ? 0 : 1;
