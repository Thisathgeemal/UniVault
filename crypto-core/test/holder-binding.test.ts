/**
 * Holder binding (cnf): the key check, what the issuer signs, and what the verifier accepts.
 * RFC 9901 §4.1.2, RFC 7800 §3, draft-ietf-oauth-sd-jwt-vc-27 §2.2.2.3.
 */
import { createSign, generateKeyPairSync } from 'node:crypto';
import { SdJwtInstance } from '@sd-jwt/core';
import { beforeAll, describe, expect, it } from 'vitest';
import * as universal from '../src/index.js';
import {
  computeEcJwkThumbprint,
  createSdJwt,
  decodeSdJwt,
  generateIssuerKeys,
  HolderJwkError,
  NON_DISCLOSABLE_CLAIMS,
  PRIVATE_JWK_MEMBERS,
  sha256Hasher,
  validateHolderPublicJwk,
  verifyEs256,
  verifySdJwt,
  type CredentialClaims,
  type IssuerKeyPair,
  type VerifySdJwtOptions,
} from '../src/node/index.js';
import { HOLDER, newHolder } from './holder.js';

const NOW = 1_796_000_000;
const CLAIMS: CredentialClaims = {
  iss: 'https://api.univault.local/issuers/employer-a',
  vct: 'urn:univault:vct:EmploymentCredential:1',
  iat: NOW,
  exp: NOW + 1000,
  full_name: 'ලහිරු Silva',
  designation: 'Coordinator',
};
const FIELDS = ['full_name', 'designation'];
const { jwk } = HOLDER;
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const dec = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>;

let issuer: IssuerKeyPair;
let token: string;
const key = () => ({ kid: issuer.kid, privateKey: issuer.privateKeyPem });
/** An SD-JWT over exactly this header and payload, signed by the issuer. */
const forged = (payload: object, header: object = {}) => {
  const input = `${b64({ alg: 'RS256', typ: 'dc+sd-jwt', kid: issuer.kid, ...header })}.${b64(payload)}`;
  return `${input}.${createSign('RSA-SHA256').update(input).sign(issuer.privateKeyPem, 'base64url')}~`;
};
const verify = async (text: string, options: VerifySdJwtOptions = {}) => {
  const all = { currentDate: NOW + 10, ...options };
  const [node, anywhere] = await Promise.all([
    verifySdJwt(text, issuer.publicJwk, all),
    universal.verifySdJwt(text, issuer.publicJwk, all),
  ]);
  expect(anywhere).toEqual(node); // Node.js and the universal verifier agree
  const check = (name: string) => node.checks.find((c) => c.name === name);
  return { ...node, binding: check('holder_binding'), match: check('holder_match') };
};

beforeAll(async () => {
  issuer = await generateIssuerKeys();
  token = await createSdJwt(CLAIMS, FIELDS, key(), { holderJwk: jwk });
});

describe('validateHolderPublicJwk()', () => {
  it('returns the four public members of a P-256 key, and nothing else', () => {
    expect(validateHolderPublicJwk(jwk)).toEqual(jwk);
    expect(
      validateHolderPublicJwk({
        ...jwk,
        kid: 'k',
        alg: 'ES256',
        use: 'sig',
        key_ops: ['verify'],
        x5u: 'https://evil.example',
      }),
    ).toEqual(jwk);
    for (let i = 0; i < 20; i += 1) {
      const other = newHolder();
      expect(validateHolderPublicJwk(other.jwk)).toEqual(other.jwk);
    }
  });

  const bytes = (n: number) => Buffer.alloc(n, 7).toString('base64url');
  const flipped = () => {
    const y = Buffer.from(jwk.y, 'base64url');
    y[31]! ^= 1;
    return y.toString('base64url');
  };
  /** The same bytes, but with the two unused bits of the last character set. */
  const otherSpelling = (value: string) => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    return value.slice(0, -1) + alphabet[alphabet.indexOf(value.at(-1)!) + 1]!;
  };
  /** The field's prime p, as a coordinate: not reduced. */
  const P = Buffer.from(
    'ffffffff00000001000000000000000000000000ffffffffffffffffffffffff',
    'hex',
  ).toString('base64url');

  it.each<[string, unknown, string]>([
    ['undefined', undefined, 'NOT_A_JWK'],
    ['null', null, 'NOT_A_JWK'],
    ['text', 'jwk', 'NOT_A_JWK'],
    ['an array', [jwk], 'NOT_A_JWK'],
    ['an empty object', {}, 'WRONG_KEY_TYPE'],
    ...PRIVATE_JWK_MEMBERS.map(
      (name) => [`private member ${name}`, { ...jwk, [name]: 'AA' }, 'PRIVATE_MEMBER'] as never,
    ),
    ['a private key', { ...jwk, d: bytes(32) }, 'PRIVATE_MEMBER'],
    ['a symmetric key', { kty: 'oct', k: bytes(32) }, 'PRIVATE_MEMBER'],
    [
      'an RSA key',
      generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'jwk' }),
      'WRONG_KEY_TYPE',
    ],
    [
      'an Ed25519 key',
      generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }),
      'WRONG_KEY_TYPE',
    ],
    ['kty in lower case', { ...jwk, kty: 'ec' }, 'WRONG_KEY_TYPE'],
    ['no crv', { ...jwk, crv: undefined }, 'WRONG_CURVE'],
    [
      'P-384',
      generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ format: 'jwk' }),
      'WRONG_CURVE',
    ],
    ['secp256k1', { ...jwk, crv: 'secp256k1' }, 'WRONG_CURVE'],
    ['no x', { ...jwk, x: undefined }, 'INVALID_COORDINATE'],
    ['no y', { ...jwk, y: undefined }, 'INVALID_COORDINATE'],
    ['x as a number', { ...jwk, x: 1 }, 'INVALID_COORDINATE'],
    ['x of 31 bytes', { ...jwk, x: bytes(31) }, 'INVALID_COORDINATE'],
    ['x of 33 bytes', { ...jwk, x: bytes(33) }, 'INVALID_COORDINATE'],
    ['y of 31 bytes', { ...jwk, y: bytes(31) }, 'INVALID_COORDINATE'],
    ['y of 33 bytes', { ...jwk, y: bytes(33) }, 'INVALID_COORDINATE'],
    ['an empty y', { ...jwk, y: '' }, 'INVALID_COORDINATE'],
    ['padded x', { ...jwk, x: `${jwk.x}=` }, 'INVALID_COORDINATE'],
    ['standard base64', { ...jwk, x: `+${jwk.x.slice(1)}` }, 'INVALID_COORDINATE'],
    ['another spelling of x', { ...jwk, x: otherSpelling(jwk.x) }, 'INVALID_COORDINATE'],
    ['an off-curve point', { ...jwk, y: flipped() }, 'NOT_ON_CURVE'],
    ['x and y exchanged', { ...jwk, x: jwk.y, y: jwk.x }, 'NOT_ON_CURVE'],
    ['zeros', { ...jwk, x: bytes(32).replace(/./g, 'A'), y: 'A'.repeat(43) }, 'NOT_ON_CURVE'],
    ['x = p', { ...jwk, x: P }, 'NOT_ON_CURVE'],
    ['key_ops sign', { ...jwk, key_ops: ['sign'] }, 'UNEXPECTED_KEY_OPS'],
    ['key_ops verify and sign', { ...jwk, key_ops: ['verify', 'sign'] }, 'UNEXPECTED_KEY_OPS'],
    ['empty key_ops', { ...jwk, key_ops: [] }, 'UNEXPECTED_KEY_OPS'],
    ['key_ops as text', { ...jwk, key_ops: 'verify' }, 'UNEXPECTED_KEY_OPS'],
  ])('%s is refused', (_name, input, code) => {
    let error: unknown;
    try {
      validateHolderPublicJwk(input);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(HolderJwkError);
    expect(error).toMatchObject({ code, name: 'HolderJwkError' });
    // the message never quotes the key
    expect((error as Error).message).not.toContain(jwk.x);
  });
});

describe('verifyEs256()', () => {
  const data = new TextEncoder().encode('data');
  it('accepts what OpenSSL signs (high and low s), refuses everything else', () => {
    for (let i = 0; i < 20; i += 1) expect(verifyEs256(jwk, data, HOLDER.sign(data))).toBe(true);
    const signature = HOLDER.sign(data);
    expect(verifyEs256(newHolder().jwk, data, signature)).toBe(false);
    expect(verifyEs256(jwk, new Uint8Array([1]), signature)).toBe(false);
    expect(verifyEs256(jwk, data, signature.slice(1))).toBe(false);
    expect(verifyEs256(jwk, data, new Uint8Array(64))).toBe(false);
    expect(verifyEs256({ ...jwk, x: '!' }, data, signature)).toBe(false);
  });
});

describe('createSdJwt(): cnf', () => {
  it('signs the minimal public key as cnf.jwk', async () => {
    const full = { ...jwk, kid: 'wallet', alg: 'ES256', use: 'sig', key_ops: ['verify'] };
    const sdJwt = await createSdJwt(CLAIMS, FIELDS, key(), { holderJwk: full });
    expect(dec(sdJwt.split('.')[1]!).cnf).toEqual({ jwk });
    const result = await verify(sdJwt);
    expect(result.valid).toBe(true);
    expect(result.holderJwk).toEqual(jwk);
    expect(result.claims?.cnf).toEqual({ jwk });
  });

  it('cnf is never inside a disclosure', async () => {
    const { disclosures, payload } = await decodeSdJwt(token);
    expect(disclosures.map((d) => d.name).sort()).toEqual([...FIELDS].sort());
    expect(payload.cnf).toEqual({ jwk });
    for (const encoded of token.split('~').slice(1)) {
      const text = Buffer.from(encoded, 'base64url').toString();
      expect(text).not.toContain('cnf');
      expect(text).not.toContain(jwk.x);
    }
  });

  it.each(NON_DISCLOSABLE_CLAIMS.map((name) => [name]))(
    'refuses to make %s selectively disclosable, whether it is there or not',
    async (name) => {
      const options = { holderJwk: jwk };
      await expect(createSdJwt(CLAIMS, [name], key(), options)).rejects.toThrow(/envelope claim/);
      if (name === 'cnf') return;
      const claims = { ...CLAIMS, [name]: 'x' };
      await expect(createSdJwt(claims, [name], key(), options)).rejects.toThrow(/envelope claim/);
    },
  );

  it('SD-JWT VC’s own list is part of it', () => {
    // draft-ietf-oauth-sd-jwt-vc-27 §2.2.2.3
    for (const name of ['iss', 'nbf', 'exp', 'cnf', 'vct', 'vct#integrity', 'aka_vcts', 'status']) {
      expect(NON_DISCLOSABLE_CLAIMS).toContain(name);
    }
  });

  it('cnf comes from the key, never from the claims', async () => {
    const claims = { ...CLAIMS, cnf: { jwk: newHolder().jwk } };
    await expect(createSdJwt(claims, [], key(), { holderJwk: jwk })).rejects.toThrow(/holderJwk/);
  });

  it('refuses an invalid key, and a forgotten one; null means unbound, on purpose', async () => {
    await expect(
      createSdJwt(CLAIMS, FIELDS, key(), { holderJwk: { ...jwk, d: 'AA' } }),
    ).rejects.toMatchObject({ code: 'PRIVATE_MEMBER' });
    for (const options of [{}, undefined]) {
      await expect(createSdJwt(CLAIMS, FIELDS, key(), options as never)).rejects.toThrow(
        /holderJwk is required/,
      );
    }
    const unbound = await createSdJwt(CLAIMS, FIELDS, key(), { holderJwk: null });
    expect(dec(unbound.split('.')[1]!)).not.toHaveProperty('cnf');
  });
});

describe('verifySdJwt(): holder_binding and holder_match', () => {
  it('a tampered cnf fails the signature check', async () => {
    const [h, p, s] = token.split('~')[0]!.split('.') as [string, string, string];
    const stolen = newHolder();
    const payload = b64({ ...dec(p), cnf: { jwk: stolen.jwk } });
    const result = await verify([`${h}.${payload}.${s}`, ...token.split('~').slice(1)].join('~'), {
      expectedHolderJwk: stolen.jwk,
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(['INVALID_SIGNATURE']);
    expect(result.claims).toBeUndefined();
  });

  it('the expected key, as a JWK or a thumbprint', async () => {
    for (const options of [
      { expectedHolderJwk: jwk },
      { expectedHolderJwk: { ...jwk, kid: 'x' } },
      { expectedHolderThumbprint: computeEcJwkThumbprint(jwk) },
      { expectedHolderJwk: jwk, expectedHolderThumbprint: computeEcJwkThumbprint(jwk) },
    ]) {
      const result = await verify(token, options);
      expect(result.valid).toBe(true);
      expect(result.match).toMatchObject({ status: 'pass' });
    }
  });

  it('another key fails holder_match, and only that', async () => {
    const other = newHolder().jwk;
    for (const options of [
      { expectedHolderJwk: other },
      { expectedHolderThumbprint: computeEcJwkThumbprint(other) },
      { expectedHolderThumbprint: '' },
      { expectedHolderJwk: jwk, expectedHolderThumbprint: computeEcJwkThumbprint(other) },
    ]) {
      const result = await verify(token, options);
      expect(result.errors).toEqual(['HOLDER_MISMATCH']);
      expect(result.binding).toMatchObject({ status: 'pass' });
      expect(result.match).toMatchObject({ status: 'fail' });
    }
  });

  it('an expected key that is no key is a mistake of the caller', async () => {
    await expect(
      verifySdJwt(token, issuer.publicJwk, { expectedHolderJwk: { ...jwk, crv: 'P-384' } }),
    ).rejects.toMatchObject({ code: 'WRONG_CURVE' });
  });

  it('no expected key: holder_match is skipped', async () => {
    expect((await verify(token)).match).toMatchObject({ status: 'skipped' });
  });

  it('required by default for dc+sd-jwt; otherwise only if asked for', async () => {
    const { cnf: _cnf, ...payload } = dec(token.split('.')[1]!);
    const missing = await verify(forged(payload));
    expect(missing.errors).toEqual(['HOLDER_BINDING_MISSING']);
    expect((await verify(forged(payload), { requireHolderBinding: false })).valid).toBe(true);
    expect((await verify(forged(payload, { typ: 'example+sd-jwt' }))).valid).toBe(true);
    const asked = await verify(forged(payload, { typ: 'example+sd-jwt' }), {
      requireHolderBinding: true,
    });
    expect(asked.errors).toEqual(['HOLDER_BINDING_MISSING']);
    // expecting a key of an unbound credential never passes
    const expected = await verify(forged(payload), {
      requireHolderBinding: false,
      expectedHolderJwk: jwk,
    });
    expect(expected.errors).toEqual(['HOLDER_MISMATCH']);
  });

  it.each<[string, unknown, RegExp]>([
    ['null', null, /not an object/],
    ['text', 'cnf', /not an object/],
    ['an array', [], /not an object/],
    ['without a jwk', {}, /must be a JWK/],
    ['a kid only', { kid: 'x' }, /must be a JWK/],
    ['private members', { jwk: { ...jwk, d: 'AA' } }, /public key only/],
    ['a symmetric key', { jwk: { kty: 'oct', k: 'AA' } }, /public key only/],
    ['an off-curve point', { jwk: { ...jwk, x: jwk.y } }, /not a point/],
    ['another curve', { jwk: { ...jwk, crv: 'P-521' } }, /P-256/],
    ['a key to fetch as well', { jwk, jku: 'https://evil.example/jwks' }, /jwk only/],
    ['an encrypted key as well', { jwk, jwe: 'a.b.c.d.e' }, /jwk only/],
  ])('signed cnf with %s: fails with the reason, required or not', async (_name, cnf, reason) => {
    const text = forged({ iss: 'x', exp: NOW + 100, cnf });
    for (const requireHolderBinding of [true, false]) {
      const result = await verify(text, { requireHolderBinding });
      expect(result.errors).toEqual(['INVALID_HOLDER_KEY']);
      expect(result.binding!.detail).toMatch(reason);
      expect(result.holderJwk).toBeUndefined();
    }
  });

  it('a cnf inside a disclosure binds nothing: only the signed payload counts', async () => {
    const disclosure = b64(['salt-salt-salt-salt-12', 'cnf', { jwk }]);
    const digest = Buffer.from(sha256Hasher(disclosure)).toString('base64url');
    const text = forged({ iss: 'x', _sd: [digest], _sd_alg: 'sha-256' });
    const result = await verify(`${text}${disclosure}~`, { expectedHolderJwk: jwk });
    expect(result.errors).toEqual(['HOLDER_BINDING_MISSING', 'HOLDER_MISMATCH']);
  });
});

describe('cross-check with @sd-jwt/core (Decision 006)', () => {
  it('its verifier accepts our credential and reads the same cnf', async () => {
    const library = new SdJwtInstance({
      hasher: sha256Hasher,
      hashAlg: 'sha-256',
      verifier: (data: string, signature: string) =>
        universal.verifyRs256(
          issuer.publicJwk,
          new TextEncoder().encode(data),
          universal.base64UrlToBytes(signature),
        ),
    });
    const { payload } = await library.verify(token, {
      allowedIssuerAlgorithms: ['RS256'],
      currentDate: NOW + 10,
    });
    expect(payload).toMatchObject({ cnf: { jwk }, full_name: CLAIMS.full_name });
  });
});
