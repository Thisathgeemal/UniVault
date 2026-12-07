/**
 * EVIDENCE ONLY: crypto-core's createPresentation() (Decision 065), THE builder of presentations, on a synthetic KYC
 * credential, checked by the backend's verifyPresentationForSession() and by @meeco/sd-jwt (an independent implementation).
 *
 *   npm run evidence:create-presentation        (from the repository root; runs under the backend's tsx)
 *
 * Four presentations for the kyc-verification template (v2: five required claims, nationality optional):
 *   1  the required claims only                       → accepted
 *   2  required + the optional claim (nationality)    → accepted
 *   3  a nested / array claim                         → skipped: the KYC schema is flat (see the note it prints)
 *   4  a claim the credential does not have           → refused by createPresentation(): the typed error
 * For each: the disclosed claim NAMES (never a value), the KB-JWT header and payload (nonce and aud shortened), the
 * sd_hash recomputed with node:crypto, the backend's outcome and Meeco's verdict.
 *
 * Self-contained: throwaway keys made now (the holder's signer from signerFromPrivateJwkForTesting(): test keys only;
 * the wallet passes keys.ts keyBindingSigner()), synthetic claims, injected lookups, no network, never reads .env.
 * Screenshot: s3-cp-demo (docs/dev-log/evidence/s3-create-presentation-guide.md).
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  createPresentationWithDetails,
  createSdJwt,
  CreatePresentationError,
} from '../../crypto-core/dist/node/index.js';
import { findTemplate } from '../../claims-validation/dist/templates.js';
import { hashBase64Url } from '../../backend/src/services/dpop-proof.ts';
import {
  CLIENT_ID,
  deps,
  holderKey,
  ISS,
  verifyPresentationForSession,
  world,
} from './s3-engine-fixtures.mjs';

const { decodeSDJWT, verifySDJWT } = createRequire(
  new URL('../../wallet/package.json', import.meta.url),
)('@meeco/sd-jwt');

const TEMPLATE = findTemplate('kyc-verification');
const NONCE = `cp-demo-${createHash('sha256').update(String(Date.now())).digest('base64url').slice(0, 24)}`;
const now = new Date();
const nowS = Math.floor(now.getTime() / 1000);

/** Synthetic customer (no real data). */
const CLAIMS = {
  full_name: 'Evidence Synthetic Customer',
  id_document_type: 'nic',
  id_document_number: '200000000000',
  date_of_birth: '2000-01-01',
  nationality: 'LK',
  permanent_address: 'No. 1, Synthetic Road, Colombo 01',
  email: 'synthetic.customer@example.invalid',
  occupation: 'Synthetic Analyst',
};
const required = TEMPLATE.attributes.filter((a) => a.required).map((a) => a.path[0]);
const optional = TEMPLATE.attributes.filter((a) => !a.required).map((a) => a.path[0]);

const { issuer } = await world();
const holder = holderKey();
const credential = await createSdJwt(
  {
    iss: ISS,
    vct: TEMPLATE.credentialTypes[0],
    iat: nowS - 86_400,
    exp: nowS + 365 * 86_400,
    jti: '6f1c1c55-2c4a-4f57-9a43-0f0d9a4fcafe',
    ...CLAIMS,
  },
  Object.keys(CLAIMS),
  { kid: issuer.kid, privateKey: issuer.privateKeyPem },
  { holderJwk: holder.jwk },
);

const decodePart = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
const show = (label, value) => console.log(`    ${label.padEnd(22)} ${value}`);
const short = (value) => `${String(value).slice(0, 18)}… (${String(value).length} chars)`;
const issuerKeyObject = createPublicKey({ key: issuer.publicJwk, format: 'jwk' });
const jwsVerify = (compact, key, options = {}) => {
  const [h, p, s] = compact.split('.');
  return verify(
    'sha256',
    Buffer.from(`${h}.${p}`),
    { key, ...options },
    Buffer.from(s, 'base64url'),
  );
};

async function byMeeco(presentation) {
  try {
    const claims = await verifySDJWT(
      presentation,
      async (compact) => jwsVerify(compact, issuerKeyObject),
      async () => (data) => createHash('sha256').update(data).digest('base64url'),
      {
        kb: {
          verifier: async (compact, jwk) =>
            jwsVerify(compact, createPublicKey({ key: jwk, format: 'jwk' }), {
              dsaEncoding: 'ieee-p1363',
            }),
        },
      },
    );
    // Meeco leaves aud and nonce to its caller
    const kb = decodePart(decodeSDJWT(presentation).keyBindingJWT.split('.')[1]);
    if (kb.aud !== CLIENT_ID || kb.nonce !== NONCE) return { ok: false, why: 'aud / nonce' };
    return { ok: true, names: Object.keys(CLAIMS).filter((n) => n in claims) };
  } catch (error) {
    return { ok: false, why: error.constructor.name };
  }
}

const lookups = deps(issuer);
const context = { template: TEMPLATE, clientId: CLIENT_ID, nonceHash: hashBase64Url(NONCE), now };
let unexpected = 0;

async function demo(number, title, claims, expected) {
  console.log(`\n${number}. ${title}`);
  console.log(`    selected               ${claims.join(', ')}`);
  let details;
  try {
    details = await createPresentationWithDetails({
      sdJwt: credential,
      select: { claims },
      signer: holder.signer,
      nonce: NONCE,
      audience: CLIENT_ID,
      issuedAt: nowS - 5,
    });
  } catch (error) {
    if (!(error instanceof CreatePresentationError)) throw error;
    show('createPresentation', `REFUSED ${error.code}: ${error.message}`);
    show('signed / sent', 'nothing (refused before the signer was called)');
    if (expected !== error.code) unexpected += 1;
    return;
  }
  const { presentation, disclosures, addedParents } = details;
  const kb = presentation.slice(presentation.lastIndexOf('~') + 1);
  const shown = presentation.slice(0, presentation.length - kb.length);
  show('disclosed (names)', disclosures.map((d) => decodePart(d)[1]).join(', '));
  show('added parents', addedParents.length ? addedParents.join(', ') : 'none');
  show('KB-JWT header', JSON.stringify(decodePart(kb.split('.')[0])));
  const payload = decodePart(kb.split('.')[1]);
  show(
    'KB-JWT payload',
    JSON.stringify({ ...payload, nonce: short(payload.nonce), aud: short(payload.aud) }),
  );
  show('payload members', Object.keys(payload).sort().join(', '));
  const recomputed = createHash('sha256').update(shown, 'ascii').digest('base64url');
  show('sd_hash (node:crypto)', recomputed === payload.sd_hash ? 'matches' : 'DIFFERENT');
  const result = await verifyPresentationForSession(
    JSON.stringify({ [TEMPLATE.id]: [presentation] }),
    context,
    lookups,
  );
  show(
    'backend verdict',
    result.outcome === 'accepted' ? 'accepted' : `rejected (${result.firstFailureCode})`,
  );
  const meeco = await byMeeco(presentation);
  show(
    '@meeco/sd-jwt verdict',
    meeco.ok ? `valid, reads ${meeco.names.join(', ')}` : `invalid (${meeco.why})`,
  );
  if (result.outcome !== expected || !meeco.ok || recomputed !== payload.sd_hash) unexpected += 1;
}

console.log('createPresentation() demo – synthetic KYC credential, throwaway test keys');
console.log(
  `  template   ${TEMPLATE.id} v${TEMPLATE.version}: required ${required.join(', ')}; optional ${optional.join(', ') || 'none'}`,
);
console.log(
  `  credential ${Object.keys(CLAIMS).length} selectively disclosable claims (values never printed)`,
);

await demo(1, 'All required claims only', required, 'accepted');
await demo(2, 'Required + optional claims', [...required, ...optional], 'accepted');
console.log('\n3. Nested / array claim');
console.log(
  '    SKIPPED: the KYC and Employment schemas (docs/schemas) have no nested objects or arrays of disclosures.\n' +
    '    Nested ("address.city") and array ("nationalities[1]") selection with automatic parents is shown by\n' +
    '    crypto-core test/presentation.test.ts and backend test/presentation-interop.test.ts (section D, Meeco-issued).',
);
await demo(
  4,
  'A claim the credential does not have',
  [...required, 'nic_number'],
  'PRESENTATION_UNKNOWN_CLAIM',
);

console.log(
  `\nResult: ${unexpected === 0 ? 'every presentation behaved as expected' : `${unexpected} UNEXPECTED result(s)`}\n`,
);
process.exit(unexpected === 0 ? 0 : 1);
