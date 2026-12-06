// Demo: a credential bound to the wallet's key (cnf), and the key-binding JWT that proves possession of it
// (RFC 9901). Synthetic data; the keys are generated here and their private halves are never printed.
// Run from crypto-core/:  npm run demo:binding   (builds first, then runs this file)
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createVerify, generateKeyPairSync, sign, verify } from 'node:crypto';
import process from 'node:process';
import { SdJwtInstance } from '@sd-jwt/core';
import {
  computeEcJwkThumbprint,
  createPresentation,
  createSdJwt,
  generateIssuerKeys,
  issuerPublicKeyFromJwk,
  sdHash,
  sha256Hasher,
  validateHolderPublicJwk,
  verifyKeyBinding,
  verifySdJwt,
} from '../dist/node/index.js';

let unexpected = 0;
const section = (title) => console.log(`\n${'='.repeat(78)}\n  ${title}\n${'='.repeat(78)}`);
const field = (name, value) => console.log(`  ${name.padEnd(34)} ${value}`);
const check = (ok, what) => {
  if (!ok) unexpected += 1;
  console.log(`  [${ok ? 'OK' : 'UNEXPECTED'}] ${what}`);
};
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const dec = (part) => JSON.parse(Buffer.from(part, 'base64url').toString());
const show = (value) =>
  console.log(
    JSON.stringify(value, null, 2)
      .split('\n')
      .map((line) => `    ${line}`)
      .join('\n'),
  );

// --- Keys: an issuer (RS256) and two wallets (ES256). A wallet gives out only its public key and a signer ---
const issuer = await generateIssuerKeys();
function wallet() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const signData = (data) =>
    new Uint8Array(sign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' }));
  // what createPresentation() gets: a signer, never the private key (Decision 065)
  const signer = {
    alg: 'ES256',
    publicJwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y },
    sign: signData,
  };
  return { jwk, sign: signData, signer };
}
const holder = wallet();
const stranger = wallet();
const now = Math.floor(Date.now() / 1000);
const key = { kid: issuer.kid, privateKey: issuer.privateKeyPem };
const claims = {
  iss: 'https://api.univault.local/issuers/bank-a',
  issuer_name: 'UniVault Demo Bank',
  vct: 'urn:univault:vct:KYCCredential:1',
  iat: now,
  exp: now + 365 * 24 * 3600,
  full_name: 'Lahiru Silva',
  age_over_18: true,
  date_of_birth: '1999-12-18',
};
const disclosable = ['full_name', 'age_over_18', 'date_of_birth'];
const errorOf = async (task) => {
  try {
    await task();
    return 'accepted';
  } catch (error) {
    return `${error.code ? `${error.code}: ` : ''}${error.message}`;
  }
};

section('ISSUE WITH CNF');
const credential = await createSdJwt(claims, disclosable, key, {
  holderJwk: { ...holder.jwk, kid: 'wallet-key', use: 'sig' },
});
const payload = dec(credential.split('.')[1]);
console.log('  signed payload:');
show({ ...payload, _sd: `(${payload._sd.length} digests)` });
field('wallet key thumbprint', computeEcJwkThumbprint(holder.jwk));
field('cnf.jwk thumbprint', computeEcJwkThumbprint(payload.cnf.jwk));
const issued = await verifySdJwt(credential, issuer.publicJwk);
for (const c of issued.checks) field(c.name, `${c.status}  ${c.detail}`);
check(issued.valid, 'signature valid, bound to a holder key');
check(
  Object.keys(payload.cnf.jwk).sort().join() === 'crv,kty,x,y',
  'cnf.jwk holds the four public members only (kid and use were dropped)',
);

section('CNF IS SIGNED');
const [jwt, ...rest] = credential.split('~');
const [h, , s] = jwt.split('.');
const swapped = [`${h}.${b64({ ...payload, cnf: { jwk: stranger.jwk } })}.${s}`, ...rest].join('~');
const tampered = await verifySdJwt(swapped, issuer.publicJwk);
field('errors', tampered.errors.join(', '));
check(
  tampered.errors.includes('INVALID_SIGNATURE'),
  "another key put into cnf: the issuer's signature fails",
);

section('INVALID HOLDER KEYS');
const y = Buffer.from(holder.jwk.y, 'base64url');
y[31] ^= 1;
const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ format: 'jwk' });
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'jwk' });
for (const [what, jwk] of [
  ['with a private part (d)', { ...holder.jwk, d: 'not-a-real-key' }],
  ['a point off the curve', { ...holder.jwk, y: y.toString('base64url') }],
  ['wrong curve (P-384)', p384],
  ['an RSA key', rsa],
  ['x of 31 bytes', { ...holder.jwk, x: Buffer.alloc(31, 1).toString('base64url') }],
]) {
  const error = await errorOf(() => createSdJwt(claims, disclosable, key, { holderJwk: jwk }));
  field(what, error);
  check(error !== 'accepted', 'not issued');
}
check(validateHolderPublicJwk(holder.jwk).kty === 'EC', 'the wallet key itself is valid');

section('CNF NOT DISCLOSABLE');
const hidden = await errorOf(() =>
  createSdJwt(claims, ['full_name', 'cnf'], key, { holderJwk: holder.jwk }),
);
field('cnf as a disclosure', hidden);
check(hidden !== 'accepted', 'refused');
const forgotten = await errorOf(() => createSdJwt(claims, disclosable, key, {}));
field('no holder key given', forgotten);
check(forgotten !== 'accepted', 'a credential is never unbound by accident');

section('BINDING MATCH / MISMATCH');
for (const [what, expected, ok] of [
  ["the wallet's own key", holder.jwk, true],
  ["a stranger's key", stranger.jwk, false],
]) {
  const r = await verifySdJwt(credential, issuer.publicJwk, { expectedHolderJwk: expected });
  const match = r.checks.find((c) => c.name === 'holder_match');
  field(what, `${match.status}  ${match.detail}`);
  check(r.valid === ok, ok ? 'accepted' : 'rejected (HOLDER_MISMATCH)');
}

// --- Presentation ------------------------------------------------------------------------------------------
const aud = 'https://verifier.example/univault';
const nonce = 'synthetic-nonce-1';
const present = (claimPaths, signer = holder.signer) =>
  createPresentation({
    sdJwt: credential,
    select: { claims: claimPaths },
    signer,
    nonce,
    audience: aud,
  });
const withKb = await present(['age_over_18']);
const presentation = withKb.slice(0, withKb.lastIndexOf('~') + 1);
const kbJwt = withKb.slice(presentation.length);
const policy = { expectedAud: aud, expectedNonce: nonce, now, maxAgeSeconds: 60 };
const result = (text, options = {}) => verifyKeyBinding(text, { ...policy, ...options });

section('KB-JWT OK');
field('disclosed', createPresentationNames(presentation));
console.log('  KB-JWT header:');
show(dec(kbJwt.split('.')[0]));
console.log('  KB-JWT claims:');
show(dec(kbJwt.split('.')[1]));
field('SHA-256 of the presentation', sdHash(presentation));
const good = result(presentation + kbJwt);
const signed = await verifySdJwt(presentation + kbJwt, issuer.publicJwk);
field('verifyKeyBinding', JSON.stringify({ valid: good.valid, error: good.error }));
field('verifySdJwt', JSON.stringify({ valid: signed.valid, claims: signed.disclosedClaimNames }));
check(
  good.valid && signed.valid,
  'the holder has the key of cnf, and the issuer signed the credential',
);
check(
  computeEcJwkThumbprint(good.holderJwk) === computeEcJwkThumbprint(holder.jwk),
  'the key is the one of the credential',
);

function createPresentationNames(text) {
  return text
    .split('~')
    .slice(1, -1)
    .map((d) => dec(d)[1])
    .join(', ');
}
async function rejected(title, text, error, options) {
  section(title);
  const r = result(text, options);
  field('result', JSON.stringify(r));
  check(!r.valid && r.error === error, 'rejected');
}
section('STRANGER CANNOT PRESENT (refused by createPresentation)');
field(
  'createPresentation, stranger signer',
  await errorOf(() => present(['age_over_18'], stranger.signer)),
);
// an attacker who builds the KB-JWT by hand: the same signing input, signed with the stranger's key
const kbInput = kbJwt.slice(0, kbJwt.lastIndexOf('.'));
const strangersKb = `${kbInput}.${Buffer.from(stranger.sign(Buffer.from(kbInput))).toString('base64url')}`;
await rejected('KB-JWT WRONG KEY (rejected)', presentation + strangersKb, 'INVALID_SIGNATURE');
await rejected('KB-JWT WRONG NONCE (rejected)', presentation + kbJwt, 'WRONG_NONCE', {
  expectedNonce: 'synthetic-nonce-2',
});
await rejected('KB-JWT WRONG AUD (rejected)', presentation + kbJwt, 'WRONG_AUDIENCE', {
  expectedAud: 'https://another-verifier.example',
});
const moreWithKb = await present(['age_over_18', 'date_of_birth']);
const more = moreWithKb.slice(0, moreWithKb.lastIndexOf('~') + 1);
await rejected('KB-JWT CHANGED DISCLOSURES (rejected)', more + kbJwt, 'SD_HASH_MISMATCH');
await rejected('KB-JWT STALE (rejected)', presentation + kbJwt, 'STALE', { now: now + 120 });
await rejected('NO KB-JWT (rejected)', presentation, 'KEY_BINDING_MISSING');

section('LIBRARY CROSS-CHECK');
const es256 = (jwk, data, signature) =>
  verify(
    'sha256',
    Buffer.from(data),
    { key: jwk, format: 'jwk', dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature, 'base64url'),
  );
const library = new SdJwtInstance({
  hasher: sha256Hasher,
  hashAlg: 'sha-256',
  verifier: (data, signature) =>
    createVerify('RSA-SHA256')
      .update(data)
      .verify(issuerPublicKeyFromJwk(issuer.publicJwk), Buffer.from(signature, 'base64url')),
  kbSigner: (data) => Buffer.from(holder.sign(Buffer.from(data))).toString('base64url'),
  kbSignAlg: 'ES256',
  kbVerifier: (data, signature, p) => es256(p.cnf.jwk, data, signature),
});
const theirs = await library.verify(presentation + kbJwt, {
  allowedIssuerAlgorithms: ['RS256'],
  allowedKeyBindingAlgorithms: ['ES256'],
  keyBindingNonce: nonce,
  expectedKeyBindingAudience: aud,
});
field('@sd-jwt/core verified ours', `sd_hash ${theirs.kb.payload.sd_hash}`);
check(
  theirs.kb.payload.sd_hash === sdHash(presentation),
  'made by crypto-core, verified by the library',
);
const libraryPresentation = await library.present(
  credential,
  { age_over_18: true },
  { kb: { payload: { iat: now, aud, nonce } } },
);
const ours = result(libraryPresentation);
field('crypto-core verified theirs', JSON.stringify({ valid: ours.valid, error: ours.error }));
check(ours.valid, 'made by the library, verified by crypto-core');
check(
  libraryPresentation.startsWith(presentation),
  'both select the same disclosures, character by character',
);

console.log(
  unexpected === 0
    ? '\n  All sections returned the expected results.'
    : `\n  ${unexpected} unexpected result(s).`,
);
process.exitCode = unexpected === 0 ? 0 : 1;
