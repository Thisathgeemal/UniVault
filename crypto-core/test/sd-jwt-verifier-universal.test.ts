/**
 * The universal verifySdJwt (pure JavaScript RSA, the wallet) and the Node.js one (OpenSSL) must give
 * the same result, check by check, for good and bad tokens.
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as universal from '../src/index.js';
import {
  generateIssuerKeys,
  verifySdJwt as verifyOnNode,
  type IssuerKeyPair,
} from '../src/node/index.js';
import { createBoundSdJwt as createSdJwt, HOLDER } from './holder.js';

const NOW = 1_795_000_000;
let issuer: IssuerKeyPair;
let other: IssuerKeyPair;
let token: string;

beforeAll(async () => {
  issuer = await generateIssuerKeys();
  other = await generateIssuerKeys();
  token = await createSdJwt(
    {
      iss: 'https://api.example/issuers/a',
      vct: 'urn:univault:vct:EmploymentCredential:1',
      iat: NOW,
      nbf: NOW,
      exp: NOW + 1000,
      full_name: 'ලහිරු Silva',
      designation: 'Coordinator',
    },
    ['full_name', 'designation'],
    { kid: issuer.kid, privateKey: issuer.privateKeyPem },
  );
});

const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
/** A JWT over exactly this header and payload, signed by the issuer. */
const signed = (header: object, payload: object) => {
  const input = `${enc(header)}.${enc(payload)}`;
  return `${input}.${createSign('RSA-SHA256').update(input).sign(issuer.privateKeyPem, 'base64url')}`;
};

async function both(value: string, jwk = issuer.publicJwk, options = { currentDate: NOW + 10 }) {
  const [a, b] = await Promise.all([
    universal.verifySdJwt(value, jwk, options),
    verifyOnNode(value, jwk, options),
  ]);
  expect(a).toEqual(b);
  return a;
}

describe('universal verifySdJwt = Node.js verifySdJwt', () => {
  it('a valid credential, with non-ASCII claims', async () => {
    const result = await both(token);
    expect(result.valid).toBe(true);
    expect(result.claims).toMatchObject({ full_name: 'ලහිරු Silva', designation: 'Coordinator' });
  });

  it('another issuer, or the right kid with another key', async () => {
    expect((await both(token, other.publicJwk)).errors).toEqual([
      'KEY_ID_MISMATCH',
      'INVALID_SIGNATURE',
    ]);
    const renamed = { ...other.publicJwk, kid: issuer.kid };
    expect((await both(token, renamed)).errors).toEqual(['INVALID_SIGNATURE']);
  });

  it('tampered header, payload, signature or disclosure', async () => {
    const [jwt, ...disclosures] = token.split('~') as [string, ...string[]];
    const [h, p, s] = jwt.split('.') as [string, string, string];
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString()) as object;
    const rest = disclosures.join('~');
    const evil = enc({ ...payload, iss: 'https://evil.example' });
    const bad = [
      [`${h}.${evil}.${s}~${rest}`, 'INVALID_SIGNATURE'],
      [`${enc({ alg: 'none' })}.${p}.${s}~${rest}`, 'UNSUPPORTED_ALGORITHM'],
      [`${enc({ alg: 'HS256', kid: issuer.kid })}.${p}.${s}~${rest}`, 'UNSUPPORTED_ALGORITHM'],
      [`${h}.${p}.${s.slice(0, -4)}AAAA~${rest}`, 'INVALID_SIGNATURE'],
      [`${h}.${p}.${s.slice(0, -2)}~${rest}`, 'INVALID_SIGNATURE'],
      [`${jwt}~${enc(['salt', 'role', 'admin'])}~`, 'DISCLOSURE_NOT_IN_SD'],
      [`${jwt}~${disclosures[0]}~${disclosures[0]}~`, 'DUPLICATE_DISCLOSURE'],
      [jwt, 'MALFORMED_TOKEN'],
      [`${h}.${p}~`, 'MALFORMED_TOKEN'],
      [`${h}.!!.${s}~`, 'MALFORMED_TOKEN'],
      [`${h}.${enc([1])}.${s}~`, 'MALFORMED_TOKEN'],
      ['', 'MALFORMED_TOKEN'],
    ] as const;
    for (const [value, error] of bad) expect((await both(value)).errors).toContain(error);
  });

  it('expired and not yet valid', async () => {
    const late = await both(token, issuer.publicJwk, { currentDate: NOW + 5000 });
    expect(late.errors).toEqual(['EXPIRED']);
    const early = await both(token, issuer.publicJwk, { currentDate: NOW - 500 });
    expect(early.errors).toEqual(['NOT_YET_VALID']);
  });

  it('a token without exp, and one with another disclosure hash', async () => {
    const header = { alg: 'RS256', typ: 'dc+sd-jwt', kid: issuer.kid };
    const cnf = { jwk: HOLDER.jwk };
    expect((await both(`${signed(header, { iss: 'x', cnf })}~`)).valid).toBe(true);
    const sd = { cnf, _sd: ['a'], _sd_alg: 'sha-512' };
    const [, first] = token.split('~');
    expect((await both(`${signed(header, sd)}~${first}~`)).errors).toEqual([
      'UNSUPPORTED_HASH_ALGORITHM',
    ]);
  });

  it('a key without a usable modulus is an invalid signature, not an error', async () => {
    const result = await universal.verifySdJwt(token, { ...issuer.publicJwk, n: '' });
    expect(result.errors).toContain('INVALID_SIGNATURE');
  });
});

it('the universal verifier and what it imports use nothing from Node.js', () => {
  for (const file of [
    'rs256',
    'sd-jwt-verifier',
    'constants',
    'base64url',
    'hash',
    'holder-key',
    'key-binding',
    'jwk-thumbprint',
    'disclosures',
  ]) {
    const source = readFileSync(new URL(`../src/common/${file}.ts`, import.meta.url), 'utf8');
    expect(source).not.toMatch(/from 'node:|\bBuffer\./);
  }
});
