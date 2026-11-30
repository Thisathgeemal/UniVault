/**
 * Presentations and key-binding JWTs (RFC 9901 §4.3, §7): made and checked by crypto-core, and cross-checked with
 * @sd-jwt/core (Decision 006) and with the example of the RFC.
 */
import { createHash, createSign, createVerify, randomBytes, sign, verify } from 'node:crypto';
import { SdJwtInstance } from '@sd-jwt/core';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createKeyBindingJwt,
  createPresentation,
  createSdJwt,
  generateIssuerKeys,
  issuerPublicKeyFromJwk,
  PresentationError,
  sdHash,
  sha256Hasher,
  verifyKeyBinding,
  verifySdJwt,
  type CredentialClaims,
  type IssuerKeyPair,
  type KeyBindingInput,
  type VerifyKeyBindingOptions,
} from '../src/node/index.js';
import { HOLDER, newHolder, type TestHolder } from './holder.js';

const NOW = 1_796_000_000;
const AUD = 'https://verifier.example/univault';
const NONCE = 'n-0S6_WzA2Mj-synthetic';
const CLAIMS: CredentialClaims = {
  iss: 'https://api.univault.local/issuers/bank-a',
  vct: 'urn:univault:vct:KYCCredential:1',
  iat: NOW - 100,
  exp: NOW + 100_000,
  full_name: 'ලහිරු Silva',
  age_over_18: true,
  date_of_birth: '1999-12-18',
};
const FIELDS = ['full_name', 'age_over_18', 'date_of_birth'];
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const dec = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>;

let issuer: IssuerKeyPair;
let credential: string;
let presentation: string;

const kbFor = (input: Partial<KeyBindingInput> = {}) =>
  createKeyBindingJwt({
    presentation,
    aud: AUD,
    nonce: NONCE,
    iat: NOW,
    sign: HOLDER.sign,
    ...input,
  });
/** A KB-JWT with any header and payload, signed by any holder. */
const forgedKb = (
  change: { header?: object; payload?: object; holder?: TestHolder; over?: string } = {},
) => {
  const header = { typ: 'kb+jwt', alg: 'ES256', ...change.header };
  const payload = {
    iat: NOW,
    aud: AUD,
    nonce: NONCE,
    sd_hash: sdHash(change.over ?? presentation),
    ...change.payload,
  };
  const input = `${b64(header)}.${b64(payload)}`;
  const signature = sign('sha256', Buffer.from(input), {
    key: (change.holder ?? HOLDER).privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${input}.${signature.toString('base64url')}`;
};
const check = (text: string, options: Partial<VerifyKeyBindingOptions> = {}) =>
  verifyKeyBinding(text, {
    expectedAud: AUD,
    expectedNonce: NONCE,
    now: NOW + 5,
    maxAgeSeconds: 60,
    ...options,
  });
const refused = (error: string) => ({ valid: false, error });

beforeAll(async () => {
  issuer = await generateIssuerKeys();
  credential = await createSdJwt(
    CLAIMS,
    FIELDS,
    { kid: issuer.kid, privateKey: issuer.privateKeyPem },
    { holderJwk: HOLDER.jwk },
  );
  presentation = createPresentation(credential, ['age_over_18']);
});

describe('createPresentation()', () => {
  it('the issuer JWT with the chosen disclosures only, in the credential’s order', async () => {
    const [jwt, ...all] = credential.split('~');
    expect(presentation).toBe(`${jwt}~${presentation.split('~')[1]}~`);
    expect(dec(presentation.split('~')[1]!)).toMatchObject({ 1: 'age_over_18', 2: true });
    const result = await verifySdJwt(presentation, issuer.publicJwk, { currentDate: NOW });
    expect(result.valid).toBe(true);
    expect(result.disclosedClaimNames).toEqual(['age_over_18']);
    expect(result.undisclosedCount).toBe(2);
    // all of them, named in another order
    expect(createPresentation(credential, [...FIELDS].reverse())).toBe(credential);
    expect(createPresentation(credential, [])).toBe(`${jwt}~`);
    expect(all).toHaveLength(FIELDS.length + 1);
  });

  it.each<[string, () => [string, string[]]]>([
    ['a claim that cannot be disclosed', () => [credential, ['iss']]],
    ['a claim that is not there', () => [credential, ['full_name', 'nic_number']]],
    ['a claim twice', () => [credential, ['full_name', 'full_name']]],
    ['an SD-JWT with a KB-JWT', () => [`${presentation}${forgedKb()}`, []]],
    ['only a JWT', () => [credential.split('~')[0]!, []]],
    ['a tampered disclosure', () => [`${presentation}${b64(['s', 'role', 'admin'])}~`, []]],
    ['a payload that is no object', () => [`${b64({})}.${b64([])}.AA~`, []]],
    ['not text', () => [undefined as never, []]],
    ['empty', () => ['~', []]],
  ])('refuses %s', (_name, input) => {
    expect(() => createPresentation(...input())).toThrow(PresentationError);
  });
});

describe('createKeyBindingJwt()', () => {
  it('typ kb+jwt, ES256, exactly iat, aud, nonce and sd_hash; signed by the holder', async () => {
    const kb = await kbFor();
    const [h, p, s] = kb.split('.') as [string, string, string];
    expect(dec(h)).toEqual({ typ: 'kb+jwt', alg: 'ES256' });
    expect(dec(p)).toEqual({
      iat: NOW,
      aud: AUD,
      nonce: NONCE,
      // RFC 9901 §4.3.1, with Node's SHA-256
      sd_hash: createHash('sha256').update(presentation, 'ascii').digest('base64url'),
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: { ...HOLDER.jwk }, format: 'jwk', dsaEncoding: 'ieee-p1363' } as never,
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);
  });

  it('gives the signer exactly the bytes to sign; it may be asynchronous', async () => {
    const seen: Uint8Array[] = [];
    const kb = await kbFor({
      sign: async (data) => {
        seen.push(data);
        return HOLDER.sign(data);
      },
    });
    expect(seen).toHaveLength(1);
    expect(Buffer.from(seen[0]!).toString('ascii')).toBe(kb.slice(0, kb.lastIndexOf('.')));
  });

  it('iat is now by default', async () => {
    const before = Math.floor(Date.now() / 1000);
    const { iat: _iat, ...rest } = {
      presentation,
      aud: AUD,
      nonce: NONCE,
      sign: HOLDER.sign,
      iat: 0,
    };
    const iat = Number(dec((await createKeyBindingJwt(rest)).split('.')[1]!).iat);
    expect(iat).toBeGreaterThanOrEqual(before);
    expect(iat).toBeLessThanOrEqual(before + 5);
  });

  const unbound = () => `${b64({ alg: 'RS256' })}.${b64({ iss: 'x' })}.AAAA~`;
  it.each<[string, () => Partial<KeyBindingInput>]>([
    [
      'a presentation that does not end with ~',
      () => ({ presentation: presentation.slice(0, -1) }),
    ],
    ['one that has a KB-JWT already', () => ({ presentation: presentation + forgedKb() })],
    ['only a JWT', () => ({ presentation: credential.split('~')[0]! })],
    ['a part that is not Base64URL', () => ({ presentation: `${presentation}a=b~` })],
    ['an empty disclosure', () => ({ presentation: `${presentation}~` })],
    ['not text', () => ({ presentation: null as never })],
    ['a credential without cnf', () => ({ presentation: unbound() })],
    [
      'another hash algorithm',
      () => ({
        presentation: `${b64({})}.${b64({ _sd_alg: 'sha-512', cnf: { jwk: HOLDER.jwk } })}.AA~`,
      }),
    ],
    ['no aud', () => ({ aud: '' })],
    ['aud as a list', () => ({ aud: [AUD] as never })],
    ['no nonce', () => ({ nonce: '' })],
    ['a nonce that is a number', () => ({ nonce: 1 as never })],
    ['iat in milliseconds with a fraction', () => ({ iat: 1.5 })],
    ['iat 0', () => ({ iat: 0 })],
    ['a DER signature', () => ({ sign: () => new Uint8Array(70) })],
    ['no signature', () => ({ sign: () => undefined as never })],
  ])('refuses %s', async (_name, change) => {
    await expect(kbFor(change())).rejects.toThrow(PresentationError);
  });

  it('an error of the signer goes to the caller unchanged', async () => {
    const error = new Error('the key does not exist');
    await expect(
      kbFor({
        sign: () => {
          throw error;
        },
      }),
    ).rejects.toBe(error);
  });
});

describe('verifyKeyBinding()', () => {
  it('accepts a fresh KB-JWT of the holder, and names the key', async () => {
    const text = presentation + (await kbFor());
    expect(check(text)).toEqual({ valid: true, holderJwk: HOLDER.jwk, iat: NOW });
    // the credential itself is checked by verifySdJwt, on the same text
    const result = await verifySdJwt(text, issuer.publicJwk, { currentDate: NOW });
    expect(result).toMatchObject({ valid: true, hasKeyBinding: true, holderJwk: HOLDER.jwk });
  });

  it('works for every subset of the disclosures', async () => {
    for (const names of [[], ['full_name'], FIELDS]) {
      const chosen = createPresentation(credential, names);
      const text = chosen + (await kbFor({ presentation: chosen }));
      expect(check(text)).toMatchObject({ valid: true });
    }
  });

  it('no KB-JWT: refused, whatever else is right', () => {
    expect(check(presentation)).toEqual(refused('KEY_BINDING_MISSING'));
    expect(check(credential)).toEqual(refused('KEY_BINDING_MISSING'));
  });

  it('signed by another key', () => {
    const thief = newHolder();
    expect(check(presentation + forgedKb({ holder: thief }))).toEqual(refused('INVALID_SIGNATURE'));
    // a key in the header is not the holder's key
    const header = { jwk: thief.jwk };
    expect(check(presentation + forgedKb({ holder: thief, header }))).toEqual(
      refused('INVALID_SIGNATURE'),
    );
  });

  it.each<[string, Parameters<typeof forgedKb>[0], string]>([
    ['another verifier', { payload: { aud: 'https://other.example' } }, 'WRONG_AUDIENCE'],
    ['aud with a slash', { payload: { aud: `${AUD}/` } }, 'WRONG_AUDIENCE'],
    ['aud as a list', { payload: { aud: [AUD] } }, 'MALFORMED_CLAIMS'],
    ['no aud', { payload: { aud: undefined } }, 'MALFORMED_CLAIMS'],
    ['another nonce', { payload: { nonce: 'old' } }, 'WRONG_NONCE'],
    ['no nonce', { payload: { nonce: undefined } }, 'MALFORMED_CLAIMS'],
    ['a nonce that is a number', { payload: { nonce: 1 } }, 'MALFORMED_CLAIMS'],
    ['iat 66 s ago', { payload: { iat: NOW + 5 - 61 } }, 'STALE'],
    ['iat 61 s ahead', { payload: { iat: NOW + 5 + 61 } }, 'FROM_FUTURE'],
    ['iat as text', { payload: { iat: String(NOW) } }, 'MALFORMED_CLAIMS'],
    ['no iat', { payload: { iat: undefined } }, 'MALFORMED_CLAIMS'],
    ['expired', { payload: { exp: NOW + 5 } }, 'STALE'],
    ['exp as text', { payload: { exp: 'x' } }, 'MALFORMED_CLAIMS'],
    ['not valid yet', { payload: { nbf: NOW + 5 + 61 } }, 'FROM_FUTURE'],
    ['nbf as text', { payload: { nbf: 'x' } }, 'MALFORMED_CLAIMS'],
    ['no sd_hash', { payload: { sd_hash: undefined } }, 'MALFORMED_CLAIMS'],
    ['another sd_hash', { payload: { sd_hash: 'x'.repeat(43) } }, 'SD_HASH_MISMATCH'],
    ['typ JWT', { header: { typ: 'JWT' } }, 'WRONG_TYPE'],
    ['no typ', { header: { typ: undefined } }, 'WRONG_TYPE'],
    ['the typ of a key proof', { header: { typ: 'openid4vci-proof+jwt' } }, 'WRONG_TYPE'],
    ['crit', { header: { crit: ['exp'] } }, 'WRONG_TYPE'],
    ['alg none', { header: { alg: 'none' } }, 'UNSUPPORTED_ALGORITHM'],
    ['alg RS256', { header: { alg: 'RS256' } }, 'UNSUPPORTED_ALGORITHM'],
  ])('%s → refused', (_name, change, error) => {
    expect(check(presentation + forgedKb(change))).toEqual(refused(error));
  });

  it('the limits of the time window', () => {
    for (const iat of [NOW + 5 - 60, NOW + 5 + 60]) {
      expect(check(presentation + forgedKb({ payload: { iat } }))).toMatchObject({ valid: true });
    }
    expect(
      check(presentation + forgedKb({ payload: { iat: NOW + 6, exp: NOW + 6, nbf: NOW } }), {
        clockSkewSeconds: 1,
      }),
    ).toMatchObject({ valid: true });
    expect(
      check(presentation + forgedKb({ payload: { iat: NOW + 7 } }), { clockSkewSeconds: 1 }),
    ).toEqual(refused('FROM_FUTURE'));
  });

  it('made for other disclosures: more, fewer, another order, another credential', async () => {
    const kb = await kbFor();
    const more = createPresentation(credential, ['age_over_18', 'full_name']);
    const [jwt, d1, d2] = more.split('~');
    for (const other of [more, createPresentation(credential, []), credential]) {
      expect(check(other + kb)).toEqual(refused('SD_HASH_MISMATCH'));
    }
    const reordered = `${jwt}~${d2}~${d1}~`;
    expect(check(reordered + (await kbFor({ presentation: more })))).toEqual(
      refused('SD_HASH_MISMATCH'),
    );
    const again = await createSdJwt(
      CLAIMS,
      FIELDS,
      { kid: issuer.kid, privateKey: issuer.privateKeyPem },
      { holderJwk: HOLDER.jwk }, // the same key, other salts
    );
    expect(check(createPresentation(again, ['age_over_18']) + kb)).toEqual(
      refused('SD_HASH_MISMATCH'),
    );
  });

  it('a holder key that was exchanged in the payload does not help: the issuer’s signature fails', async () => {
    const thief = newHolder();
    const [h, p, s] = presentation.split('~')[0]!.split('.') as [string, string, string];
    const payload = b64({ ...dec(p), cnf: { jwk: thief.jwk } });
    const changed = [`${h}.${payload}.${s}`, ...presentation.split('~').slice(1)].join('~');
    const text = changed + forgedKb({ holder: thief, over: changed });
    // alone, verifyKeyBinding() believes cnf: this is why verifySdJwt() is never optional
    expect(check(text)).toMatchObject({ valid: true, holderJwk: thief.jwk });
    const result = await verifySdJwt(text, issuer.publicJwk, { currentDate: NOW });
    expect(result.errors).toEqual(['INVALID_SIGNATURE']);
  });

  const withPayload = (payload: object) => `${b64({ alg: 'RS256' })}.${b64(payload)}.AAAA~`;
  it.each<[string, () => string, string]>([
    ['not text', () => undefined as never, 'MALFORMED_TOKEN'],
    ['empty', () => '', 'MALFORMED_TOKEN'],
    ['only a tilde', () => '~', 'MALFORMED_TOKEN'],
    ['no tilde', () => credential.split('~')[0]!, 'MALFORMED_TOKEN'],
    ['an issuer JWT of two parts', () => `a.b~${forgedKb()}`, 'MALFORMED_TOKEN'],
    ['a payload that is no object', () => `${b64({})}.${b64([])}.AA~x.y.z`, 'MALFORMED_TOKEN'],
    ['a payload that is not JSON', () => `${b64({})}.AAAA.AA~x.y.z`, 'MALFORMED_TOKEN'],
    [
      'a disclosure that is not Base64URL',
      () => `${presentation}a b~${forgedKb()}`,
      'MALFORMED_TOKEN',
    ],
    [
      'another hash algorithm',
      () => `${withPayload({ _sd_alg: 'sha-512' })}x.y.z`,
      'MALFORMED_TOKEN',
    ],
    ['a KB-JWT of two parts', () => `${presentation}a.b`, 'MALFORMED_TOKEN'],
    ['a KB-JWT header that is no object', () => `${presentation}AAAA.AAAA.AAAA`, 'MALFORMED_TOKEN'],
    [
      'a signature of an impossible length',
      () => `${presentation}${b64({ typ: 'kb+jwt', alg: 'ES256' })}.e30.AAAAA`,
      'MALFORMED_TOKEN',
    ],
    ['no cnf', () => `${withPayload({ iss: 'x' })}x.y.z`, 'INVALID_HOLDER_KEY'],
    [
      'an off-curve cnf',
      () => `${withPayload({ cnf: { jwk: { ...HOLDER.jwk, x: HOLDER.jwk.y } } })}x.y.z`,
      'INVALID_HOLDER_KEY',
    ],
  ])('%s → %s', (_name, text, error) => {
    expect(check(text())).toEqual(refused(error));
  });

  it('a signed body that is not an object', () => {
    const input = `${b64({ typ: 'kb+jwt', alg: 'ES256' })}.${b64([1])}`;
    const signature = Buffer.from(HOLDER.sign(new TextEncoder().encode(input)));
    expect(check(`${presentation}${input}.${signature.toString('base64url')}`)).toEqual(
      refused('MALFORMED_CLAIMS'),
    );
  });

  it('without an expectation there is nothing to check against: a mistake of the caller', async () => {
    const text = presentation + (await kbFor());
    for (const options of [{ expectedAud: '' }, { expectedNonce: '' }]) {
      expect(() => check(text, options)).toThrow(PresentationError);
    }
  });
});

/** The SD-JWT+KB of RFC 9901 section 5.2 (a published, synthetic example). */
const RFC_EXAMPLE = [
  'eyJhbGciOiAiRVMyNTYiLCAidHlwIjogImV4YW1wbGUrc2Qtand0In0.eyJfc2QiOiBbIkNyUWU3UzVrcUJBSHQtbk',
  '1ZWGdjNmJkdDJTSDVhVFkxc1VfTS1QZ2tqUEkiLCAiSnpZakg0c3ZsaUgwUjNQeUVNZmVadTZKdDY5dTVxZWhabzdG',
  'N0VQWWxTRSIsICJQb3JGYnBLdVZ1Nnh5bUphZ3ZrRnNGWEFiUm9jMkpHbEFVQTJCQTRvN2NJIiwgIlRHZjRvTGJnd2',
  'Q1SlFhSHlLVlFaVTlVZEdFMHc1cnREc3JaemZVYW9tTG8iLCAiWFFfM2tQS3QxWHlYN0tBTmtxVlI2eVoyVmE1TnJQ',
  'SXZQWWJ5TXZSS0JNTSIsICJYekZyendzY002R242Q0pEYzZ2Vks4QmtNbmZHOHZPU0tmcFBJWmRBZmRFIiwgImdiT3',
  'NJNEVkcTJ4Mkt3LXc1d1BFemFrb2I5aFYxY1JEMEFUTjNvUUw5Sk0iLCAianN1OXlWdWx3UVFsaEZsTV8zSmx6TWFT',
  'RnpnbGhRRzBEcGZheVF3TFVLNCJdLCAiaXNzIjogImh0dHBzOi8vaXNzdWVyLmV4YW1wbGUuY29tIiwgImlhdCI6ID',
  'E2ODMwMDAwMDAsICJleHAiOiAxODgzMDAwMDAwLCAic3ViIjogInVzZXJfNDIiLCAibmF0aW9uYWxpdGllcyI6IFt7',
  'Ii4uLiI6ICJwRm5kamtaX1ZDem15VGE2VWpsWm8zZGgta284YUlLUWM5RGxHemhhVllvIn0sIHsiLi4uIjogIjdDZj',
  'ZKa1B1ZHJ5M2xjYndIZ2VaOGtoQXYxVTFPU2xlclAwVmtCSnJXWjAifV0sICJfc2RfYWxnIjogInNoYS0yNTYiLCAi',
  'Y25mIjogeyJqd2siOiB7Imt0eSI6ICJFQyIsICJjcnYiOiAiUC0yNTYiLCAieCI6ICJUQ0FFUjE5WnZ1M09IRjRqNF',
  'c0dmZTVm9ISVAxSUxpbERsczd2Q2VHZW1jIiwgInkiOiAiWnhqaVdXYlpNUUdIVldLVlE0aGJTSWlyc1ZmdWVjQ0U2',
  'dDRqVDlGMkhaUSJ9fX0.MczwjBFGtzf-6WMT-hIvYbkb11NrV1WMO-jTijpMPNbswNzZ87wY2uHz-CXo6R04b7jYrp',
  'j9mNRAvVssXou1iw~WyJlbHVWNU9nM2dTTklJOEVZbnN4QV9BIiwgImZhbWlseV9uYW1lIiwgIkRvZSJd~WyJBSngt',
  'MDk1VlBycFR0TjRRTU9xUk9BIiwgImFkZHJlc3MiLCB7InN0cmVldF9hZGRyZXNzIjogIjEyMyBNYWluIFN0IiwgIm',
  'xvY2FsaXR5IjogIkFueXRvd24iLCAicmVnaW9uIjogIkFueXN0YXRlIiwgImNvdW50cnkiOiAiVVMifV0~WyIyR0xD',
  'NDJzS1F2ZUNmR2ZyeU5STjl3IiwgImdpdmVuX25hbWUiLCAiSm9obiJd~WyJsa2x4RjVqTVlsR1RQVW92TU5JdkNBI',
  'iwgIlVTIl0~eyJhbGciOiAiRVMyNTYiLCAidHlwIjogImtiK2p3dCJ9.eyJub25jZSI6ICIxMjM0NTY3ODkwIiwgIm',
  'F1ZCI6ICJodHRwczovL3ZlcmlmaWVyLmV4YW1wbGUub3JnIiwgImlhdCI6IDE3NDg1MzcyNDQsICJzZF9oYXNoIjog',
  'IjBfQWYtMkItRWhMV1g1eWRoX3cyeHp3bU82aU02NkJfMlFDRWFuSTRmVVkifQ.T3SIus2OidNl41nmVkTZVCKKhOA',
  'X97aOldMyHFiYjHm261eLiJ1YiuONFiMN8QlCmYzDlBLAdPvrXh52KaLgUQ',
].join('');

describe('the example of RFC 9901 section 5.2', () => {
  const policy = {
    expectedAud: 'https://verifier.example.org',
    expectedNonce: '1234567890',
    now: 1748537244 + 10,
    maxAgeSeconds: 60,
  };
  it('verifies, with the key of its cnf and the sd_hash the RFC prints', () => {
    expect(verifyKeyBinding(RFC_EXAMPLE, policy)).toEqual({
      valid: true,
      holderJwk: {
        kty: 'EC',
        crv: 'P-256',
        x: 'TCAER19Zvu3OHF4j4W4vfSVoHIP1ILilDls7vCeGemc',
        y: 'ZxjiWWbZMQGHVWKVQ4hbSIirsVfuecCE6t4jT9F2HZQ',
      },
      iat: 1748537244,
    });
    const presented = RFC_EXAMPLE.slice(0, RFC_EXAMPLE.lastIndexOf('~') + 1);
    expect(sdHash(presented)).toBe('0_Af-2B-EhLWX5ydh_w2xzwmO6iM66B_2QCEanI4fUY');
  });
  it('without one of its disclosures it does not', () => {
    const parts = RFC_EXAMPLE.split('~');
    parts.splice(1, 1);
    expect(verifyKeyBinding(parts.join('~'), policy)).toEqual(refused('SD_HASH_MISMATCH'));
  });
});

describe('cross-check with @sd-jwt/core (Decision 006)', () => {
  const es256 = (jwk: object, data: string, signature: string) =>
    verify(
      'sha256',
      Buffer.from(data),
      { key: jwk, format: 'jwk', dsaEncoding: 'ieee-p1363' } as never,
      Buffer.from(signature, 'base64url'),
    );
  const library = () =>
    new SdJwtInstance({
      hasher: sha256Hasher,
      hashAlg: 'sha-256',
      signer: (data: string) =>
        createSign('RSA-SHA256').update(data).sign(issuer.privateKeyPem, 'base64url'),
      signAlg: 'RS256',
      verifier: (data: string, signature: string) =>
        createVerify('RSA-SHA256')
          .update(data)
          .verify(issuerPublicKeyFromJwk(issuer.publicJwk), Buffer.from(signature, 'base64url')),
      kbSigner: (data: string) =>
        Buffer.from(HOLDER.sign(new TextEncoder().encode(data))).toString('base64url'),
      kbSignAlg: 'ES256',
      kbVerifier: (data: string, signature: string, payload) =>
        es256((payload.cnf as { jwk: object }).jwk, data, signature),
      saltGenerator: () => randomBytes(16).toString('base64url'),
    });
  const policy = () => ({
    allowedIssuerAlgorithms: ['RS256'],
    allowedKeyBindingAlgorithms: ['ES256'],
    keyBindingNonce: NONCE,
    expectedKeyBindingAudience: AUD,
    currentDate: NOW + 5,
  });

  it('the library accepts our credential, presentation and KB-JWT, and refuses the wrong nonce', async () => {
    const text = presentation + (await kbFor());
    const { payload, kb } = await library().verify(text, policy());
    expect(payload).toMatchObject({ age_over_18: true, cnf: { jwk: HOLDER.jwk } });
    expect(payload).not.toHaveProperty('full_name');
    expect(kb?.payload).toMatchObject({ aud: AUD, nonce: NONCE, sd_hash: sdHash(presentation) });
    await expect(
      library().verify(text, { ...policy(), keyBindingNonce: 'other' }),
    ).rejects.toThrow();
    const [jwt] = presentation.split('~');
    await expect(library().verify(`${jwt}~${text.split('~').at(-1)}`, policy())).rejects.toThrow();
  });

  it('we accept the library’s credential, presentation and KB-JWT', async () => {
    const issued = await library().issue(
      { ...CLAIMS, cnf: { jwk: { ...HOLDER.jwk } } },
      { _sd: FIELDS } as never,
      { header: { typ: 'dc+sd-jwt', kid: issuer.kid } },
    );
    const presented = await library().present(issued, { age_over_18: true } as never, {
      kb: { payload: { iat: NOW, aud: AUD, nonce: NONCE } },
    });
    expect(check(presented)).toEqual({ valid: true, holderJwk: HOLDER.jwk, iat: NOW });
    const result = await verifySdJwt(presented, issuer.publicJwk, {
      currentDate: NOW,
      expectedHolderJwk: HOLDER.jwk,
    });
    expect(result).toMatchObject({ valid: true, disclosedClaimNames: ['age_over_18'] });
    // the same selection by us is the same text
    const end = presented.lastIndexOf('~') + 1;
    expect(createPresentation(issued, ['age_over_18'])).toBe(presented.slice(0, end));
  });
});
