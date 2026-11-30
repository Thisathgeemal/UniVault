/**
 * The optimisations of 30 Nov 2026 (docs/testing/mobile-crypto-performance.md section 6) change the time, nothing
 * else: every result and every error is compared with the code from before, written out here as the reference.
 */
import { createHash, createSign, randomBytes } from 'node:crypto';
import {
  base64urlDecode,
  base64UrlToUint8Array,
  decodeSdJwt as decodeWithLibrary,
  Disclosure,
  getClaims,
} from '@sd-jwt/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { EMPLOYMENT, fixtureCredential, ISSUER_JWK, KYC, FIXTURE_NOW } from '../src/bench/index.js';
import {
  base64UrlToBytes,
  decodeDisclosure,
  decodeSdJwt,
  disclosureDigest,
  sha256Hasher,
  verifySdJwt,
} from '../src/index.js';
import { generateIssuerKeys, type IssuerKeyPair } from '../src/node/index.js';
import { HOLDER } from './holder.js';

const b64 = (text: string | Uint8Array) => Buffer.from(text).toString('base64url');
const digest = (encoded: string) => createHash('sha256').update(encoded).digest('base64url');

let issuer: IssuerKeyPair;
beforeAll(async () => {
  issuer = await generateIssuerKeys();
});

/** A signed SD-JWT with exactly these encoded disclosures (all of them in _sd). */
function sdJwtOf(disclosures: string[], payload: object = {}, tail = ''): string {
  const header = { alg: 'RS256', typ: 'dc+sd-jwt', kid: issuer.kid };
  const body = {
    iss: 'https://issuer.example',
    cnf: { jwk: HOLDER.jwk },
    _sd: disclosures.map(digest),
    _sd_alg: 'sha-256',
    ...payload,
  };
  const input = `${b64(JSON.stringify(header))}.${b64(JSON.stringify(body))}`;
  const signature = createSign('RSA-SHA256').update(input).sign(issuer.privateKeyPem, 'base64url');
  return [`${input}.${signature}`, ...disclosures, tail].join('~');
}

type Outcome = { value: unknown } | { error: string };
async function outcome(run: () => unknown): Promise<Outcome> {
  try {
    return { value: await run() };
  } catch (error) {
    return { error: `${(error as Error).name}: ${(error as Error).message}` };
  }
}

describe('base64UrlToBytes = the library', () => {
  it('for random bytes of every length from 0 to 300', () => {
    for (let length = 0; length <= 300; length += 1) {
      const text = b64(randomBytes(length));
      expect(base64UrlToBytes(text)).toEqual(base64UrlToUint8Array(text));
    }
  });

  it('for random text of the alphabet, with bits left over (not canonical), and for 100 KB', () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (let i = 0; i < 500; i += 1) {
      let text = '';
      for (const byte of randomBytes(1 + (i % 40))) text += alphabet[byte & 63];
      if (text.length % 4 === 1) {
        expect(() => base64UrlToBytes(text)).toThrow('Not a Base64URL value');
        expect(() => base64UrlToUint8Array(text)).toThrow();
      } else {
        expect(base64UrlToBytes(text)).toEqual(base64UrlToUint8Array(text));
      }
    }
    const large = b64(randomBytes(100 * 1024));
    expect(base64UrlToBytes(large)).toEqual(base64UrlToUint8Array(large));
  });

  it('refuses each other character at each place', () => {
    for (const bad of ['+', '/', '=', ' ', '\n', '~', '.', '\u0000', 'é', 'Ā', '\u{1F600}']) {
      for (let place = 0; place < 8; place += 1) {
        const text = 'AAAAAAAA'.slice(0, place) + bad + 'AAAAAAAA'.slice(place);
        expect(() => base64UrlToBytes(text)).toThrow('Not a Base64URL value');
      }
    }
  });
});

/** decodeDisclosure() of 29 Nov 2026. */
function referenceDisclosure(encoded: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error('not a Base64URL string');
  let parsed: unknown;
  try {
    parsed = JSON.parse(base64urlDecode(encoded));
  } catch {
    throw new Error('not valid JSON after Base64URL decoding');
  }
  if (!Array.isArray(parsed) || parsed.length !== 3) {
    throw new Error('expected a 3-element array [salt, name, value]');
  }
  const [salt, name, value] = parsed as [unknown, unknown, unknown];
  if (typeof salt !== 'string' || salt.length === 0)
    throw new Error('salt must be a non-empty string');
  if (typeof name !== 'string' || name.length === 0)
    throw new Error('claim name must be a non-empty string');
  return { salt, name, value, digest: disclosureDigest(encoded), encoded };
}

const INVALID_UTF8 = new Uint8Array([
  ...Buffer.from('["salt-salt-salt-salt-s","city","'),
  0xff,
  0xfe,
  ...Buffer.from('"]'),
]);
/** Usual and unusual encoded disclosures. */
const DISCLOSURES: readonly [string, string][] = [
  ['text', b64(JSON.stringify(['s1', 'city', 'Galle']))],
  ['Sinhala', b64(JSON.stringify(['s2', 'name', 'ලහිරු']))],
  ['an object', b64(JSON.stringify(['s3', 'address', { line1: 'x', tags: [1, null, true] }]))],
  ['a number', b64(JSON.stringify(['s4', 'age', 30]))],
  ['null', b64(JSON.stringify(['s5', 'none', null]))],
  ['white space in the JSON', b64('[ "s6" ,\n "city", "x" ]')],
  ['a U+FFFD of its own', b64(JSON.stringify(['s7', 'city', 'a�b']))],
  ['a BOM first', b64('﻿["s8","city","x"]')],
  ['invalid UTF-8', b64(INVALID_UTF8)],
  ['a nested _sd', b64(JSON.stringify(['s9', 'address', { _sd: ['x'], city: 'y' }]))],
  ['a nested _sd_alg', b64(JSON.stringify(['s10', 'address', { _sd_alg: 'sha-256' }]))],
  ['an array with "..."', b64(JSON.stringify(['s11', 'list', [{ '...': 'x' }, 1]]))],
  ['the name toString', b64(JSON.stringify(['s12', 'toString', 1]))],
  ['the name __proto__', b64('["s13","__proto__",{"x":1}]')],
  ['a reserved name', b64(JSON.stringify(['s14', '_sd', []]))],
  ['two members', b64(JSON.stringify(['s15', 'x']))],
  ['four members', b64(JSON.stringify(['s16', 'a', 'b', 'c']))],
  ['a name that is no text', b64(JSON.stringify(['s17', 1, 'b']))],
  ['an empty salt', b64(JSON.stringify(['', 'a', 'b']))],
  ['no array', b64('{"a":1}')],
  ['no JSON', b64('nonsense')],
  ['padding', `${b64('["s18","city","xy"]')}==`],
  ['not Base64URL', 'a+b/'],
  ['an impossible length', `${b64('["s19","city","xyz"]')}A`],
];

describe('decodeDisclosure = the code from before', () => {
  it.each(DISCLOSURES)('%s', async (_name, encoded) => {
    expect(await outcome(() => decodeDisclosure(encoded))).toEqual(
      await outcome(() => referenceDisclosure(encoded)),
    );
  });
});

/** decodeSdJwt() of 29 Nov 2026. */
async function referenceDecode(sdJwt: string) {
  const decoded = await decodeWithLibrary(sdJwt, sha256Hasher);
  const disclosures = decoded.disclosures.map((d) => {
    if (d.key === undefined) {
      throw new Error('Array-element disclosures are not used by UniVault credentials');
    }
    if (d._digest === undefined) throw new Error('Disclosure digest missing');
    return { digest: d._digest, salt: d.salt, name: d.key, value: d.value, encoded: d.encode() };
  });
  const { payload } = decoded.jwt;
  const claims = await getClaims<Record<string, unknown>>(
    payload,
    decoded.disclosures,
    sha256Hasher,
  );
  const used = new Set(disclosures.map((d) => d.digest));
  return {
    header: decoded.jwt.header,
    payload,
    signature: decoded.jwt.signature,
    disclosures,
    claims,
    undisclosedDigests: Array.isArray(payload._sd)
      ? payload._sd.filter((x): x is string => typeof x === 'string' && !used.has(x))
      : [],
    ...(decoded.kbJwt
      ? { keyBindingJwt: { header: decoded.kbJwt.header, payload: decoded.kbJwt.payload } }
      : {}),
  };
}

/** The claims of verifySdJwt() of 29 Nov 2026, for a token whose disclosures passed. */
const referenceClaims = (payload: Record<string, unknown>, encoded: string[]) =>
  getClaims<Record<string, unknown>>(
    payload,
    encoded.map((e) => Disclosure.fromEncodeSync(e, { hasher: sha256Hasher, alg: 'sha-256' })),
    sha256Hasher,
  );

const KB = `${b64('{"alg":"ES256","typ":"kb+jwt"}')}.${b64('{"iat":1}')}.AAAA`;
/** Whole tokens: from each disclosure, and malformed ones. */
const tokens = (): [string, string][] => [
  ...DISCLOSURES.map(([name, d]): [string, string] => [name, sdJwtOf([d])]),
  ['two', sdJwtOf([DISCLOSURES[0]![1], DISCLOSURES[1]![1]])],
  ['the same one twice', sdJwtOf([DISCLOSURES[0]![1], DISCLOSURES[0]![1]])],
  ['one that is not signed', `${sdJwtOf([])}${DISCLOSURES[0]![1]}~`],
  ['a claim that is visible too', sdJwtOf([DISCLOSURES[0]![1]], { city: 'x' })],
  ['with a KB-JWT', sdJwtOf([DISCLOSURES[0]![1]], {}, KB)],
  ['with a KB-JWT that is none', sdJwtOf([DISCLOSURES[0]![1]], {}, 'x')],
  ['sha-512', sdJwtOf([DISCLOSURES[0]![1]], { _sd_alg: 'sha-512' })],
  ['no _sd_alg', sdJwtOf([DISCLOSURES[0]![1]], { _sd_alg: undefined })],
  ['an _sd that is no list', sdJwtOf([DISCLOSURES[0]![1]], { _sd: 'x' })],
  ['an empty disclosure', sdJwtOf([DISCLOSURES[0]![1], ''])],
  ['no disclosures', sdJwtOf([])],
  ['no separator', sdJwtOf([]).slice(0, -1)],
  ['a JWT that is none', `a.b.c~${DISCLOSURES[0]![1]}~`],
  ['nothing', ''],
  ['an Employment credential', fixtureCredential(EMPLOYMENT)],
  ['a KYC credential', fixtureCredential(KYC)],
];
const NAMES = [
  ...DISCLOSURES.map(([name]) => name),
  'two',
  'the same one twice',
  'one that is not signed',
  'a claim that is visible too',
  'with a KB-JWT',
  'with a KB-JWT that is none',
  'sha-512',
  'no _sd_alg',
  'an _sd that is no list',
  'an empty disclosure',
  'no disclosures',
  'no separator',
  'a JWT that is none',
  'nothing',
  'an Employment credential',
  'a KYC credential',
];
const tokenOf = (name: string) => tokens().find(([n]) => n === name)![1];

describe('decodeSdJwt = the code from before', () => {
  it.each(NAMES)('%s', async (name) => {
    const token = tokenOf(name);
    expect(await outcome(() => decodeSdJwt(token))).toEqual(
      await outcome(() => referenceDecode(token)),
    );
  });

  it('a value that is no string', async () => {
    for (const value of [null, undefined, 5]) {
      const token = value as unknown as string;
      const [now, before] = [
        await outcome(() => decodeSdJwt(token)),
        await outcome(() => referenceDecode(token)),
      ];
      expect('error' in now && 'error' in before).toBe(true);
    }
  });
});

describe('verifySdJwt: the claims = the code from before', () => {
  it.each(NAMES)('%s', async (name) => {
    const token = tokenOf(name);
    const fixture = token.startsWith(EMPLOYMENT.jwt) || token.startsWith(KYC.jwt);
    const key = fixture ? ISSUER_JWK : issuer.publicJwk;
    const verified = await outcome(() => verifySdJwt(token, key, { currentDate: FIXTURE_NOW }));
    const result = 'value' in verified ? (verified.value as { valid: boolean }) : null;
    if (result && !result.valid) return; // no claims: nothing here changed
    const payload = JSON.parse(base64urlDecode(token.split('~')[0]!.split('.')[1]!)) as Record<
      string,
      unknown
    >;
    const encoded = token.split('~').slice(1, -1).filter(Boolean);
    const before = await outcome(() => referenceClaims(payload, encoded));
    if ('error' in before) expect(verified).toEqual(before);
    else expect((result as { claims?: unknown }).claims).toEqual(before.value);
  });

  it('text that is not UTF-8 is refused as before, although a lenient decoder would read it', async () => {
    const token = tokenOf('invalid UTF-8');
    await expect(verifySdJwt(token, issuer.publicJwk)).rejects.toThrow('Invalid disclosure data');
    expect(decodeDisclosure(token.split('~')[1]!).value).toBe('��');
  });

  it('the result of one call cannot change what another call returns', async () => {
    const token = tokenOf('an object');
    const first = await verifySdJwt(token, issuer.publicJwk);
    (first.claims!.address as { line1: string }).line1 = 'changed';
    const second = await verifySdJwt(token, issuer.publicJwk);
    expect(second.claims!.address).toEqual({ line1: 'x', tags: [1, null, true] });
  });
});
