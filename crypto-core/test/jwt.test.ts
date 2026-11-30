/** createJwt() (Node) and verifyJwt() (universal): issuer statements that are not credentials. */
import { createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createJwt, createSdJwt, verifyJwt, type IssuerPublicJwk } from '../src/node/index.js';

const TYP = 'example+jwt';
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwkOf = (pair: typeof rsa, kid: string): IssuerPublicJwk => ({
  ...(pair.publicKey.export({ format: 'jwk' }) as { kty: 'RSA'; n: string; e: string }),
  kid,
  alg: 'RS256',
  use: 'sig',
});
const key = { kid: 'k1', privateKey: rsa.privateKey };
const keys = [jwkOf(other, 'k0'), jwkOf(rsa, 'k1')];
const b64 = (value: unknown) =>
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
/** A token with any header and payload, correctly signed over them. */
const forge = (header: unknown, payload: unknown = { a: 1 }) => {
  const input = `${b64(header)}.${b64(payload)}`;
  return `${input}.${sign('sha256', Buffer.from(input), rsa.privateKey).toString('base64url')}`;
};
const good = { alg: 'RS256', typ: TYP, kid: 'k1' };

describe('createJwt()', () => {
  it('signs RS256 with typ and kid; OpenSSL verifies it', () => {
    const token = createJwt({ iss: 'x', text: 'රැකියා' }, TYP, key);
    const [h, p, s] = token.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual(good);
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        createPublicKey(rsa.publicKey.export({ type: 'spki', format: 'pem' })),
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);
  });

  it('accepts a PEM key and refuses other keys', () => {
    const pem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    expect(verifyJwt(createJwt({}, TYP, { kid: 'k1', privateKey: pem }), keys, TYP).valid).toBe(
      true,
    );
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    for (const privateKey of [ec, rsa.publicKey]) {
      expect(() => createJwt({}, TYP, { kid: 'k1', privateKey })).toThrow('RSA private key');
    }
  });

  it.each(['', 'dc+sd-jwt'])('refuses the typ "%s"', (typ) => {
    expect(() => createJwt({}, typ, key)).toThrow('typ of its own');
  });
});

describe('verifyJwt()', () => {
  it('returns header and payload of a valid token', () => {
    const payload = { iss: 'x', text: 'රැකියා', list: [{ a: 'b' }] };
    expect(verifyJwt(createJwt(payload, TYP, key), keys, TYP)).toEqual({
      valid: true,
      header: good,
      payload,
    });
  });

  it.each<[string, string, string]>([
    ['not three parts', 'a.b', 'MALFORMED_TOKEN'],
    ['an empty part', 'a..b', 'MALFORMED_TOKEN'],
    ['not Base64URL', 'a.b=.c', 'MALFORMED_TOKEN'],
    ['a header that is not JSON', `${b64('{')}.${b64({})}.AAAA`, 'MALFORMED_TOKEN'],
    ['a header that is an array', forge([]), 'MALFORMED_TOKEN'],
    ['alg none', forge({ ...good, alg: 'none' }), 'UNSUPPORTED_ALGORITHM'],
    ['alg HS256', forge({ ...good, alg: 'HS256' }), 'UNSUPPORTED_ALGORITHM'],
    ['no typ', forge({ ...good, typ: undefined }), 'WRONG_TYPE'],
    ['another typ', forge({ ...good, typ: 'dc+sd-jwt' }), 'WRONG_TYPE'],
    ['crit', forge({ ...good, crit: ['b64'], b64: false }), 'WRONG_TYPE'],
    ['no kid', forge({ ...good, kid: undefined }), 'KEY_ID_MISMATCH'],
    ['an unknown kid', forge({ ...good, kid: 'k2' }), 'KEY_ID_MISMATCH'],
    ['the kid of another key', forge({ ...good, kid: 'k0' }), 'INVALID_SIGNATURE'],
    ['a signature of an impossible length', `${b64(good)}.${b64({})}.AAAAA`, 'MALFORMED_TOKEN'],
    ['an empty-ish signature', `${b64(good)}.${b64({})}.AAAA`, 'INVALID_SIGNATURE'],
    ['a signed payload that is not an object', forge(good, '"text"'), 'MALFORMED_TOKEN'],
  ])('%s → %s', (_name, token, error) => {
    expect(verifyJwt(token, keys, TYP)).toEqual({ valid: false, error });
  });

  it('a changed header, payload or signature', () => {
    const [h, p, s] = createJwt({ a: 1 }, TYP, key).split('.') as [string, string, string];
    const flipped = (s.startsWith('A') ? 'B' : 'A') + s.slice(1);
    for (const token of [
      `${b64({ ...good, extra: 1 })}.${p}.${s}`,
      `${h}.${b64({ a: 2 })}.${s}`,
      `${h}.${p}.${flipped}`,
    ]) {
      expect(verifyJwt(token, keys, TYP)).toEqual({ valid: false, error: 'INVALID_SIGNATURE' });
    }
  });

  it('a credential of the same issuer is not accepted as another statement', async () => {
    const sdJwt = await createSdJwt({ iss: 'x' }, [], key, { holderJwk: null });
    expect(verifyJwt(sdJwt.replace(/~.*$/, ''), keys, TYP)).toEqual({
      valid: false,
      error: 'WRONG_TYPE',
    });
  });

  it('no keys, or a token that is not text', () => {
    expect(verifyJwt(forge(good), [], TYP)).toEqual({ valid: false, error: 'KEY_ID_MISMATCH' });
    expect(verifyJwt(undefined as never, keys, TYP)).toEqual({
      valid: false,
      error: 'MALFORMED_TOKEN',
    });
  });
});
