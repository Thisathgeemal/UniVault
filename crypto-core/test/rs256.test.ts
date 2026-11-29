/**
 * verifyRs256() against the Wycheproof RSASSA-PKCS1-v1_5 vectors (C2SP/wycheproof, Apache-2.0,
 * testvectors_v1/rsa_signature_2048_sha256_test.json, 259 tests) and against OpenSSL.
 */
import { createSign, createVerify, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyRs256, type RsaPublicKeyInput } from '../src/index.js';

interface Vector {
  tcId: number;
  comment: string;
  msg: string;
  sig: string;
  result: 'valid' | 'invalid' | 'acceptable';
}
interface Group {
  publicKey: { modulus: string; publicExponent: string };
  tests: Vector[];
}
const { testGroups, numberOfTests } = JSON.parse(
  readFileSync(new URL('./vectors/rsa_signature_2048_sha256_test.json', import.meta.url), 'utf8'),
) as { testGroups: Group[]; numberOfTests: number };

const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, 'hex'));
const base64url = (hex: string) =>
  Buffer.from(hex.replace(/^(00)+/, ''), 'hex').toString('base64url');
const keyOf = ({ publicKey }: Group): RsaPublicKeyInput => ({
  kty: 'RSA',
  n: base64url(publicKey.modulus),
  e: base64url(publicKey.publicExponent),
});

describe('Wycheproof vectors', () => {
  it('are all there', () => {
    expect(testGroups.flatMap((g) => g.tests)).toHaveLength(numberOfTests);
    expect(numberOfTests).toBe(259);
  });

  it.each(testGroups.flatMap((g) => g.tests.map((t) => [t.tcId, t.comment, g, t] as const)))(
    '%i %s',
    (_id, _comment, group, test) => {
      const key = keyOf(group);
      // 'acceptable' (DigestInfo without NULL) is refused: only one encoding is accepted
      expect(verifyRs256(key, bytes(test.msg), bytes(test.sig))).toBe(
        test.result === 'valid' && key.e === 'AQAB',
      );
    },
  );

  it('include valid signatures with our exponent', () => {
    const valid = testGroups
      .filter((g) => keyOf(g).e === 'AQAB')
      .flatMap((g) => g.tests.filter((t) => t.result === 'valid'));
    expect(valid.length).toBeGreaterThan(0);
  });
});

const data = new TextEncoder().encode('data');
function signed(options: { modulusLength: number; publicExponent?: number }) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', options);
  return {
    publicKey,
    privateKey,
    jwk: publicKey.export({ format: 'jwk' }) as unknown as RsaPublicKeyInput,
    signature: new Uint8Array(createSign('RSA-SHA256').update(data).sign(privateKey)),
  };
}
const normal = signed({ modulusLength: 2048 });

describe('cross-check with OpenSSL', () => {
  it.each([2048, 3072, 4096])('%i-bit key: the same answer, also when one bit changes', (size) => {
    const { publicKey, privateKey, jwk } = signed({ modulusLength: size });
    for (let i = 0; i < 10; i += 1) {
      const message = new TextEncoder().encode(`message ${i} ${'x'.repeat(i * 50)}`);
      const signature = new Uint8Array(createSign('RSA-SHA256').update(message).sign(privateKey));
      expect(verifyRs256(jwk, message, signature)).toBe(true);
      const flipped = signature.slice();
      flipped[(i * 13) % flipped.length]! ^= 1 << (i % 8);
      const openssl = createVerify('RSA-SHA256').update(message).verify(publicKey, flipped);
      expect(openssl).toBe(false);
      expect(verifyRs256(jwk, message, flipped)).toBe(openssl);
      expect(verifyRs256(jwk, message.subarray(1), signature)).toBe(false);
    }
  });

  it.each(['RSA-SHA1', 'RSA-SHA384', 'RSA-SHA512'])('refuses %s', (hash) => {
    const signature = createSign(hash).update(data).sign(normal.privateKey);
    expect(verifyRs256(normal.jwk, data, new Uint8Array(signature))).toBe(false);
  });

  it('refuses a truncated, extended, empty or zero signature', () => {
    const { jwk, signature } = normal;
    expect(verifyRs256(jwk, data, signature)).toBe(true);
    expect(verifyRs256(jwk, data, signature.subarray(1))).toBe(false);
    expect(verifyRs256(jwk, data, new Uint8Array([0, ...signature]))).toBe(false);
    expect(verifyRs256(jwk, data, new Uint8Array(256))).toBe(false);
    expect(verifyRs256(jwk, data, new Uint8Array())).toBe(false);
  });
});

describe('keys that are refused', () => {
  it.each([
    ['1024 bits', { modulusLength: 1024 }],
    ['2040 bits', { modulusLength: 2040 }],
    ['4104 bits', { modulusLength: 4104 }],
    ['exponent 3', { modulusLength: 2048, publicExponent: 3 }],
  ])('%s, although OpenSSL verifies it', (_name, options) => {
    const { jwk, signature, publicKey } = signed(options);
    expect(createVerify('RSA-SHA256').update(data).verify(publicKey, signature)).toBe(true);
    expect(verifyRs256(jwk, data, signature)).toBe(false);
  });

  it.each<[string, unknown]>([
    ['another key type', { ...normal.jwk, kty: 'EC' }],
    ['exponent 1', { ...normal.jwk, e: 'AQ' }],
    ['exponent with a leading zero', { ...normal.jwk, e: 'AAEAAQ' }],
    ['modulus with a leading zero', { ...normal.jwk, n: `AAAA${normal.jwk.n}` }],
    ['modulus that is not Base64URL', { ...normal.jwk, n: `${normal.jwk.n.slice(0, -1)}+` }],
    ['a padded modulus', { ...normal.jwk, n: `${normal.jwk.n}==` }],
    ['an even modulus', { ...normal.jwk, n: `${normal.jwk.n.slice(0, -3)}AAA` }],
    ['no modulus', { kty: 'RSA', e: 'AQAB' }],
    ['a huge modulus', { ...normal.jwk, n: 'A'.repeat(100_000) }],
    ['null', null],
  ])('%s', (_name, jwk) => {
    expect(verifyRs256(jwk as RsaPublicKeyInput, data, normal.signature)).toBe(false);
  });
});
