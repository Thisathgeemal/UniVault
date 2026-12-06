/**
 * EVIDENCE ONLY: builds a SYNTHETIC presentation and shows what is inside it, then verifies it twice: with UniVault
 * (crypto-core verifySdJwt() + verifyKeyBinding(), as the backend does) and with an independent library,
 * @meeco/sd-jwt (a wallet DEV dependency; docs/dev-log/evidence/s3-presentation-guide.md, Decision 049).
 *
 *   npm run evidence:decode-presentation     (from the repository root; builds crypto-core first)
 *
 * Everything is made here: a throw-away RSA issuer key, a throw-away EC P-256 holder key and invented claims. It never
 * reads .env, a key file, the database or a phone; nothing leaves the process. The presentation is built with the same
 * crypto-core function the wallet's share.ts buildPresentation() calls (createPresentation(), Decision 065).
 * Prints headers, claim NAMES and the key-binding JWT's payload (nonce shortened); never a disclosure, a claim value
 * or a signature.
 */
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  computeRsaJwkThumbprint,
  createPresentation,
  createSdJwt,
  signerFromPrivateJwkForTesting,
  verifyKeyBinding,
  verifySdJwt,
} from '../../crypto-core/dist/node/index.js';

const { decodeSDJWT, verifySDJWT } = createRequire(
  new URL('../../wallet/package.json', import.meta.url),
)('@meeco/sd-jwt');

const CLIENT_ID = 'verifier_attestation:verifier.synthetic.example';
const NONCE = randomBytes(24).toString('base64url');
const SHARED = ['full_name', 'designation'];

const decodePart = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
const show = (label, value) => console.log(`  ${label.padEnd(22)} ${value}`);
const short = (value) => `${String(value).slice(0, 6)}… (${String(value).length} chars)`;

// 1. Synthetic issuer, holder and credential
const issuer = generateKeyPairSync('rsa', { modulusLength: 2048 });
const issuerPublic = issuer.publicKey.export({ format: 'jwk' });
const kid = computeRsaJwkThumbprint(issuerPublic);
const issuerJwk = { ...issuerPublic, kid, alg: 'RS256', use: 'sig' };
const holder = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const holderJwk = holder.publicKey.export({ format: 'jwk' });
const now = Math.floor(Date.now() / 1000);
const sdJwt = await createSdJwt(
  {
    iss: 'https://issuer.synthetic.example',
    vct: 'urn:univault:vct:EmploymentCredential:1',
    iat: now,
    exp: now + 3600,
    full_name: 'Synthetic Person',
    employee_id: 'SYN-0001',
    designation: 'Synthetic Role',
    department: 'Synthetic Department',
  },
  ['full_name', 'employee_id', 'designation', 'department'],
  { kid, privateKey: issuer.privateKey },
  { holderJwk },
);

// 2. The presentation, as the wallet builds it
const presentation = await createPresentation({
  sdJwt,
  select: { claims: SHARED },
  // the wallet passes keys.ts keyBindingSigner(); test keys here
  signer: signerFromPrivateJwkForTesting(holder.privateKey.export({ format: 'jwk' })),
  nonce: NONCE,
  audience: CLIENT_ID,
});
const shown = presentation.slice(0, presentation.lastIndexOf('~') + 1);
const kbJwt = presentation.slice(shown.length);

// 3. What is inside it
const [issuerJwt, ...rest] = presentation.split('~');
const disclosures = rest.slice(0, -1);
console.log('\nSynthetic SD-JWT+KB presentation (throw-away keys, invented claims)\n');
console.log('Issuer-signed JWT header');
for (const [k, v] of Object.entries(decodePart(issuerJwt.split('.')[0])))
  show(k, k === 'kid' ? short(v) : v);
console.log('\nDisclosed claim names (values not printed)');
show('shared', disclosures.map((d) => decodePart(d)[1]).join(', '));
show('in the credential', `${decodePart(issuerJwt.split('.')[1])._sd.length} digests (_sd)`);
show(
  '"~" before KB-JWT',
  presentation.charAt(presentation.lastIndexOf('~')) === '~' ? 'yes' : 'no',
);
console.log('\nKey-binding JWT header');
const kbHeader = decodePart(kbJwt.split('.')[0]);
for (const [k, v] of Object.entries(kbHeader)) show(k, v);
console.log('\nKey-binding JWT payload');
const kb = decodePart(kbJwt.split('.')[1]);
show('aud', kb.aud);
show('nonce', short(kb.nonce));
show('iat', `${kb.iat} (${new Date(kb.iat * 1000).toISOString()})`);
show('sd_hash', kb.sd_hash);
const recomputed = createHash('sha256').update(shown).digest('base64url');
show('sd_hash recomputed', recomputed === kb.sd_hash ? 'matches' : 'DIFFERENT');

// 4. UniVault's verification
const ok = (value) => (value ? 'pass' : 'FAIL');
console.log('\nUniVault (crypto-core, as the backend verifies)');
const univaultSdJwt = await verifySdJwt(presentation, issuerJwk);
for (const check of univaultSdJwt.checks) show(check.name, check.status);
const univaultKb = verifyKeyBinding(presentation, {
  expectedAud: CLIENT_ID,
  expectedNonce: NONCE,
  now: Math.floor(Date.now() / 1000),
  maxAgeSeconds: 300,
});
show(
  'key binding',
  univaultKb.valid ? 'pass (signature, typ, aud, nonce, iat, sd_hash)' : `FAIL ${univaultKb.error}`,
);
show('disclosed', univaultSdJwt.disclosedClaimNames.join(', '));

// 5. The independent library
console.log('\n@meeco/sd-jwt (independent; wallet dev dependency only)');
const issuerKeyObject = createPublicKey({ key: issuerJwk, format: 'jwk' });
const jwsVerify = (compact, key, options = {}) => {
  const [h, p, s] = compact.split('.');
  return verify(
    'sha256',
    Buffer.from(`${h}.${p}`),
    { key, ...options },
    Buffer.from(s, 'base64url'),
  );
};
let meeco;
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
  meeco = { ok: true, claims };
} catch (error) {
  meeco = { ok: false, error: error.message };
}
show('issuer signature', meeco.ok ? 'pass' : `FAIL ${meeco.error}`);
show('KB-JWT signature', meeco.ok ? 'pass (with cnf.jwk)' : '-');
show('KB typ, iat, sd_hash', meeco.ok ? 'pass' : '-');
const meecoKb = decodePart(decodeSDJWT(presentation).keyBindingJWT.split('.')[1]);
show('aud (by the caller)', ok(meecoKb.aud === CLIENT_ID));
show('nonce (by the caller)', ok(meecoKb.nonce === NONCE));
show('disclosed', meeco.ok ? SHARED.filter((name) => name in meeco.claims).join(', ') : '-');
show(
  'not disclosed',
  meeco.ok
    ? ['employee_id', 'department'].filter((name) => !(name in meeco.claims)).join(', ')
    : '-',
);

const agree =
  univaultSdJwt.valid &&
  univaultKb.valid &&
  meeco.ok &&
  meecoKb.aud === CLIENT_ID &&
  meecoKb.nonce === NONCE;
console.log(
  `\nResult: ${agree ? 'both verifiers accept the presentation' : 'THE VERIFIERS DISAGREE OR REJECT'}\n`,
);
process.exit(agree ? 0 : 1);
