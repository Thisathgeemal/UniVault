/**
 * Decision 065: the wallet's share flow builds its presentation ONLY with crypto-core's createPresentation(), and the
 * signer it passes is keys.ts keyBindingSigner(): the credential key's public JWK and a sign() backed by the AuthProof
 * of this share (Decision 048). No private key reaches crypto-core, and no other file of the app builds a presentation
 * or a key-binding JWT.
 */
import * as cryptoCore from '@univault/crypto-core';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { mintAuthProof } from '../src/security/auth-proof';
import { getPublicJwk } from '../src/security/keys';
import * as vault from '../src/vault/vault';
import { buildPresentation } from '../src/verifier/share';
import { issueSdJwt } from './receive-helpers';
import { CLIENT_ID, NONCE } from './request-helpers';
import { secureStore } from './setup-state';
import { newRecord } from './vault-helpers';

jest.mock('@univault/crypto-core', () => {
  const actual =
    jest.requireActual<typeof import('@univault/crypto-core')>('@univault/crypto-core');
  return {
    ...actual,
    createPresentation: jest.fn((input: Parameters<typeof actual.createPresentation>[0]) =>
      actual.createPresentation(input),
    ),
  };
});
const createPresentation = cryptoCore.createPresentation as jest.MockedFunction<
  typeof cryptoCore.createPresentation
>;

const NOW = 1_796_000_000_000;
const CLAIMS = {
  full_name: 'Zyx Signer Person',
  employee_id: 'ZX-65065',
  designation: 'Clerk',
  department: 'Zyx Hidden Department',
};
const privateValues = () =>
  [...secureStore.keys()]
    .filter((k) => k.startsWith('univault.holderKey.'))
    .map((k) => secureStore.get(k)!);

afterEach(() => vault.closeVault());

async function credential() {
  const record = await newRecord({ credentialType: 'EmploymentCredential' });
  return { ...record, sdJwt: issueSdJwt(await getPublicJwk(record.holderKid), { claims: CLAIMS }) };
}

it('buildPresentation() calls createPresentation() once, with a signer backed by the AuthProof; no key in its input', async () => {
  vault.openVault();
  const { sdJwt, holderKid } = await credential();
  const proof = mintAuthProof({ nonce: NONCE, signatures: 1, now: NOW });
  const names = ['full_name', 'designation'];
  const presentation = await buildPresentation({
    sdJwt,
    holderKid,
    claimNames: names,
    clientId: CLIENT_ID,
    nonce: NONCE,
    now: NOW,
    proof,
  });
  expect(createPresentation).toHaveBeenCalledTimes(1);
  const [input] = createPresentation.mock.calls[0]!;
  expect(Object.keys(input).sort()).toEqual([
    'audience',
    'issuedAt',
    'nonce',
    'sdJwt',
    'select',
    'signer',
  ]);
  expect(input).toMatchObject({
    sdJwt,
    select: { claims: names },
    nonce: NONCE,
    audience: CLIENT_ID,
    issuedAt: NOW / 1000,
  });
  expect(await createPresentation.mock.results[0]!.value).toBe(presentation);

  // the signer: the public key and a function, nothing else; no private value anywhere in what crypto-core got
  const { signer } = input;
  expect(Object.keys(signer).sort()).toEqual(['alg', 'publicJwk', 'sign']);
  expect(signer.alg).toBe('ES256');
  expect(signer.publicJwk).toEqual(await getPublicJwk(holderKid));
  expect(signer.publicJwk).not.toHaveProperty('d');
  const secrets = privateValues();
  expect(secrets.length).toBeGreaterThan(0);
  for (const secret of secrets) expect(JSON.stringify(input)).not.toContain(secret);

  // backed by the AuthProof: its one signature is spent, so the same signer cannot sign again
  expect(proof.used).toBe(true);
  const kb = presentation.slice(presentation.lastIndexOf('~') + 1);
  const signingInput = new TextEncoder().encode(kb.slice(0, kb.lastIndexOf('.')));
  await expect(Promise.resolve(signer.sign(signingInput))).rejects.toMatchObject({
    code: 'AUTH_REQUIRED',
  });
});

it('a proof for another request: crypto-core is called, but its signer refuses (AUTH_REQUIRED); nothing is built', async () => {
  vault.openVault();
  const { sdJwt, holderKid } = await credential();
  const other = mintAuthProof({ nonce: 'another-request-nonce', signatures: 1, now: NOW });
  await expect(
    buildPresentation({
      sdJwt,
      holderKid,
      claimNames: ['full_name'],
      clientId: CLIENT_ID,
      nonce: NONCE,
      now: NOW,
      proof: other,
    }),
  ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  expect(other.used).toBe(false);
});

it('a claim the credential cannot disclose: refused by crypto-core before the signer, the proof is not spent', async () => {
  vault.openVault();
  const { sdJwt, holderKid } = await credential();
  const proof = mintAuthProof({ nonce: NONCE, signatures: 1, now: NOW });
  await expect(
    buildPresentation({
      sdJwt,
      holderKid,
      claimNames: ['email'],
      clientId: CLIENT_ID,
      nonce: NONCE,
      now: NOW,
      proof,
    }),
  ).rejects.toMatchObject({ code: 'PRESENTATION_UNKNOWN_CLAIM' });
  expect(proof.used).toBe(false);
});

it('the app has ONE presentation builder: only share.ts calls createPresentation(), only keys.ts makes the signer', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  for (const dir of ['src', 'app']) walk(join(__dirname, '..', dir));
  const relative = (path: string) =>
    path.slice(join(__dirname, '..').length + 1).replace(/\\/g, '/');
  const using = (pattern: RegExp) =>
    files.filter((f) => pattern.test(readFileSync(f, 'utf8'))).map(relative);
  // who imports it (keys.ts names it in a comment only)
  expect(
    using(/import \{[^}]*\bcreatePresentation\b[^}]*\} from '@univault\/crypto-core'/),
  ).toEqual(['src/verifier/share.ts']);
  expect(using(/\bkeyBindingSigner\b/).sort()).toEqual([
    'src/security/keys.ts',
    'src/verifier/share.ts',
  ]);
  // share.ts never signs by itself: from the key manager it imports the signer factory only
  const share = readFileSync(join(__dirname, '..', 'src/verifier/share.ts'), 'utf8');
  expect(share.match(/^import .* from '\.\.\/security\/keys';$/gm)).toEqual([
    "import { keyBindingSigner } from '../security/keys';",
  ]);
  // nobody builds a KB-JWT by hand: no file writes typ kb+jwt except keys.ts, which REFUSES it
  expect(using(/['"]kb\+jwt['"]/)).toEqual(['src/security/keys.ts']);
});
