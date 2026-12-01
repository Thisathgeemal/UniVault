/** ES256 JWTs of verifiers and of the platform (Decision 039): keys, signing, verification. */
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  computeEcJwkThumbprint,
  createEs256Jwt,
  createJwt,
  generateEs256Keys,
  generateIssuerKeys,
  issuerKeyFileNames,
  saveIssuerKeyPair,
  validateHolderPublicJwk,
  verifyEs256Jwt,
  type EcPublicJwk,
  type Es256KeyPair,
} from '../src/node/index.js';

const PASSPHRASE = 'test-passphrase-123';
const TYP = 'univault-verifier+jwt';
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
let pair: Es256KeyPair;
let other: Es256KeyPair;
const signer = (p: Es256KeyPair) => ({
  kid: p.kid,
  privateKey: createPrivateKey({ key: p.privateKeyPem, passphrase: PASSPHRASE }),
});
const forge = (header: object, payload = b64({ a: 1 }), by = pair) => {
  const input = `${b64(header)}.${payload}`;
  const signature = sign('sha256', Buffer.from(input), {
    key: signer(by).privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${input}.${signature.toString('base64url')}`;
};
beforeAll(async () => {
  pair = await generateEs256Keys({ passphrase: PASSPHRASE });
  other = await generateEs256Keys({ passphrase: PASSPHRASE });
});

describe('generateEs256Keys', () => {
  it('a public P-256 JWK with its thumbprint as kid, and an encrypted private key', () => {
    expect(pair.kid).toBe(computeEcJwkThumbprint(validateHolderPublicJwk(pair.publicJwk)));
    expect(Object.keys(pair.publicJwk).sort()).toEqual(
      ['alg', 'crv', 'kid', 'kty', 'use', 'x', 'y'].sort(),
    );
    expect(pair.publicJwk).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' });
    expect(pair.privateKeyPem).toMatch(/^-----BEGIN ENCRYPTED PRIVATE KEY-----/);
    expect(pair.kid).not.toBe(other.kid);
    expect(() => createPrivateKey({ key: pair.privateKeyPem, passphrase: 'wrong' })).toThrow();
  });

  it('refuses a short passphrase', async () => {
    await expect(generateEs256Keys({ passphrase: 'short' })).rejects.toThrow(/12 characters/);
  });

  describe('files', () => {
    let dir: string;
    afterAll(() => rm(dir, { recursive: true, force: true }));
    it('are saved like an issuer key', async () => {
      dir = await mkdtemp(join(tmpdir(), 'univault-es256-'));
      await saveIssuerKeyPair(dir, pair);
      const names = issuerKeyFileNames(pair.kid);
      expect(await readFile(join(dir, names.privateKey), 'utf8')).toBe(pair.privateKeyPem);
      expect(JSON.parse(await readFile(join(dir, names.publicJwk), 'utf8'))).toEqual(
        pair.publicJwk,
      );
      await expect(saveIssuerKeyPair(dir, pair)).rejects.toThrow(/EEXIST/);
    });
  });
});

describe('createEs256Jwt and verifyEs256Jwt', () => {
  it('signs and verifies, with kid and typ in the header', () => {
    const token = createEs256Jwt({ hello: 'ලෝකය' }, TYP, signer(pair));
    const result = verifyEs256Jwt(token, [other.publicJwk, pair.publicJwk], TYP);
    expect(result).toEqual({
      valid: true,
      header: { alg: 'ES256', typ: TYP, kid: pair.kid },
      payload: { hello: 'ලෝකය' },
    });
    expect(Buffer.from(token.split('.')[2]!, 'base64url')).toHaveLength(64);
  });

  it.each(['', 'dc+sd-jwt', 'kb+jwt'])('refuses to sign with typ "%s"', (typ) => {
    expect(() => createEs256Jwt({}, typ, signer(pair))).toThrow(/typ of its own/);
  });

  it('signs with a P-256 private key only (KeyObject or PEM)', async () => {
    const rsa = await generateIssuerKeys();
    const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
    for (const privateKey of [rsa.privateKeyPem, p384.privateKey, p384.publicKey]) {
      expect(() => createEs256Jwt({}, TYP, { kid: 'k', privateKey })).toThrow(/P-256 private key/);
    }
    const pem = signer(pair).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const token = createEs256Jwt({ a: 1 }, TYP, { kid: pair.kid, privateKey: pem });
    expect(verifyEs256Jwt(token, [pair.publicJwk], TYP).valid).toBe(true);
  });

  const error = (token: string, keys: readonly EcPublicJwk[] = [pair.publicJwk], typ = TYP) => {
    const result = verifyEs256Jwt(token, keys, typ);
    return result.valid ? null : result.error;
  };
  const good = () => ({ alg: 'ES256', typ: TYP, kid: pair.kid });

  it('refuses another typ, algorithm, key id, crit and signer', async () => {
    expect(error(forge(good()))).toBeNull();
    expect(error(forge({ ...good(), typ: 'oauth-authz-req+jwt' }))).toBe('WRONG_TYPE');
    expect(error(forge({ ...good(), typ: undefined }))).toBe('WRONG_TYPE');
    expect(error(forge({ ...good(), crit: [] }))).toBe('WRONG_TYPE');
    for (const alg of ['none', 'RS256', 'HS256', 'ES384', undefined])
      expect(error(forge({ ...good(), alg }))).toBe('UNSUPPORTED_ALGORITHM');
    expect(error(forge({ ...good(), kid: undefined }))).toBe('KEY_ID_MISMATCH');
    expect(error(forge(good()), [other.publicJwk])).toBe('KEY_ID_MISMATCH');
    expect(error(forge(good()), [])).toBe('KEY_ID_MISMATCH');
    expect(error(forge(good(), undefined, other))).toBe('INVALID_SIGNATURE');
    const rsa = await generateIssuerKeys();
    const rs256 = createJwt({ a: 1 }, TYP, { kid: rsa.kid, privateKey: rsa.privateKeyPem });
    expect(error(rs256)).toBe('UNSUPPORTED_ALGORITHM');
  });

  it('refuses a changed part, a signature of another length, and what is no JWT', () => {
    const [h, p, s] = forge(good()).split('.') as [string, string, string];
    expect(error(`${h}.${b64({ a: 2 })}.${s}`)).toBe('INVALID_SIGNATURE');
    expect(error(`${b64({ ...good(), x: 1 })}.${p}.${s}`)).toBe('INVALID_SIGNATURE');
    expect(error(`${h}.${p}.${(s.startsWith('A') ? 'B' : 'A') + s.slice(1)}`)).toBe(
      'INVALID_SIGNATURE',
    );
    expect(error(`${h}.${p}.AAAA`)).toBe('INVALID_SIGNATURE');
    expect(error(forge(good(), b64('text')))).toBe('MALFORMED_TOKEN');
    for (const token of ['', 'a.b', 'a.b.c.d', `${h}.${p}.`, '*.*.*', undefined as never])
      expect(error(token)).toBe('MALFORMED_TOKEN');
  });

  it('a published key whose kid is not its thumbprint, or that is no public P-256 key, verifies nothing', () => {
    const token = forge({ ...good(), kid: other.kid });
    expect(error(token, [{ ...pair.publicJwk, kid: other.kid }])).toBe('INVALID_SIGNATURE');
    expect(error(forge(good()), [{ ...pair.publicJwk, crv: 'P-384' as never }])).toBe(
      'INVALID_SIGNATURE',
    );
    expect(error(forge(good()), [{ ...pair.publicJwk, d: 'x' } as never])).toBe(
      'INVALID_SIGNATURE',
    );
  });
});

describe('a JWT in the header (createEs256Jwt)', () => {
  it('is part of what is signed, and only there when it was given', () => {
    const token = createEs256Jwt({ a: 1 }, TYP, signer(pair), { jwt: 'x.y.z' });
    expect(verifyEs256Jwt(token, [pair.publicJwk], TYP)).toEqual({
      valid: true,
      header: { alg: 'ES256', typ: TYP, kid: pair.kid, jwt: 'x.y.z' },
      payload: { a: 1 },
    });
    const [, body, signature] = token.split('.');
    const swapped = `${b64({ alg: 'ES256', typ: TYP, kid: pair.kid, jwt: 'q.q.q' })}.${body}.${signature}`;
    expect(verifyEs256Jwt(swapped, [pair.publicJwk], TYP).valid).toBe(false);
    const plain = verifyEs256Jwt(createEs256Jwt({}, TYP, signer(pair)), [pair.publicJwk], TYP);
    expect(plain.valid && Object.keys(plain.header)).toEqual(['alg', 'typ', 'kid']);
  });
});
