/**
 * Decision 066: the backend's verifyPresentationForSession() checks a presentation's cryptography ONLY through crypto-core's
 * verifyPresentation(), and adds the platform's part. This file spies on crypto-core: one call per presentation, with
 * the session's audience, the KB-JWT's nonce only when its hash is the session's, the backend's limits and clock skew,
 * a resolver that is the platform's trust (the issuers view, key windows, compromise); and a result crypto-core returns
 * surfaces unchanged in the backend's checks, while status and policy stay the backend's.
 */
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { findTemplate } from '@univault/claims-validation/templates';
import * as cryptoCore from '@univault/crypto-core/node';
import {
  createSdJwt,
  generateIssuerKeys,
  UNKNOWN_ISSUER,
  type IssuerKeyPair,
  type PresentationVerificationResult,
} from '@univault/crypto-core/node';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import {
  CLOCK_SKEW_SECONDS,
  ISSUER_ALG_ALLOW_LIST,
  KEY_BINDING_MAX_AGE_SECONDS,
  MAX_DISCLOSURES,
  MAX_JSON_DEPTH,
  MAX_VP_TOKEN_LENGTH,
  verifyPresentationForSession,
  type PresentationDeps,
} from '../src/services/presentation-verification.js';
import { presentClaims } from './presentations.js';

vi.mock('@univault/crypto-core/node', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@univault/crypto-core/node')>();
  return { ...actual, verifyPresentation: vi.fn(actual.verifyPresentation) };
});
const spy = vi.mocked(cryptoCore.verifyPresentation);

const BASE = 'https://univault.example';
const ISS = `${BASE}/api/v1/issuers/employer-a`;
const CLIENT_ID = `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`;
const NONCE = 'layering-nonce-0123456789abcdefghijklmnop';
const NOW = new Date('2026-12-06T08:00:00.000Z');
const NOW_S = NOW.getTime() / 1000;
const QUERY = 'employment-verification';
const CLAIMS = { full_name: 'Zyx Layer Person', employee_id: 'ZX-66001', designation: 'Clerk' };

const holderPair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const holder = {
  jwk: (() => {
    const { x, y } = holderPair.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
    return { kty: 'EC' as const, crv: 'P-256' as const, x, y };
  })(),
  sign: (data: Uint8Array) =>
    new Uint8Array(
      sign('sha256', data, { key: holderPair.privateKey as KeyObject, dsaEncoding: 'ieee-p1363' }),
    ),
};

let issuer: IssuerKeyPair;
let presentation: string;
beforeAll(async () => {
  issuer = await generateIssuerKeys();
  const sdJwt = await createSdJwt(
    {
      iss: ISS,
      vct: 'urn:univault:vct:EmploymentCredential:1',
      iat: NOW_S - 3600,
      exp: NOW_S + 86_400,
      jti: '6f1c1c55-2c4a-4f57-9a43-0f0d9a4f0066',
      ...CLAIMS,
    },
    Object.keys(CLAIMS),
    { kid: issuer.kid, privateKey: issuer.privateKeyPem },
    { holderJwk: holder.jwk },
  );
  presentation = await presentClaims(sdJwt, Object.keys(CLAIMS), holder, {
    audience: CLIENT_ID,
    nonce: NONCE,
    issuedAt: NOW_S - 5,
  });
});

const deps = (over: Partial<PresentationDeps> = {}): PresentationDeps => ({
  publicBaseUrl: BASE,
  findIssuer: async (id) => (id === 'employer-a' ? { id } : null),
  findIssuerKey: async (_issuer, kid) =>
    kid === issuer.kid ? { jwk: issuer.publicJwk, activeUntil: null, compromised: false } : null,
  lookupStatus: async (_i, _c, at) => ({ status: 'valid', source: 'live', checkedAt: at }),
  ...over,
});
const check = (vpToken: string, nonce = NONCE, d = deps()) =>
  verifyPresentationForSession(
    vpToken,
    {
      template: findTemplate(QUERY)!,
      clientId: CLIENT_ID,
      nonceHash: hashBase64Url(nonce),
      now: NOW,
    },
    d,
  );
const vp = (...presentations: string[]) => JSON.stringify({ [QUERY]: presentations });

describe('the backend checks cryptography only through crypto-core verifyPresentation()', () => {
  it('one call per presentation, with the session’s audience and nonce, the backend’s limits, skew and algorithms', async () => {
    spy.mockClear();
    const result = await check(vp(presentation));
    expect(result.outcome).toBe('accepted');
    expect(spy).toHaveBeenCalledTimes(1);
    const [input] = spy.mock.calls[0]!;
    expect(input).toMatchObject({
      presentation,
      expectedAudience: CLIENT_ID,
      expectedNonce: NONCE,
      now: NOW_S,
      options: {
        allowedIssuerAlgs: ISSUER_ALG_ALLOW_LIST,
        clockSkewSeconds: CLOCK_SKEW_SECONDS,
        maxKeyBindingAgeSeconds: KEY_BINDING_MAX_AGE_SECONDS,
        limits: {
          maxLength: MAX_VP_TOKEN_LENGTH,
          maxDisclosures: MAX_DISCLOSURES,
          maxDepth: MAX_JSON_DEPTH,
        },
      },
    });
    // the three checks ARE crypto-core's result
    const crypto = (await spy.mock.results[0]!.value) as PresentationVerificationResult;
    expect(result.checks.slice(0, 2)).toEqual([
      crypto.checks.issuer_signature,
      crypto.checks.credential_integrity,
    ]);
    // holder_binding: crypto-core's sub-checks, then the platform's holder_key_active (Decision 086)
    expect(result.checks[2]).toEqual({
      ...crypto.checks.holder_binding,
      subChecks: [
        ...crypto.checks.holder_binding.subChecks,
        { id: 'holder_key_active', status: 'passed', reasonCode: null },
      ],
    });
    expect(result.disclosedClaims).toEqual(crypto.disclosedClaims);
    expect(result.credentialType).toBe(crypto.vct);
  });

  it('two presentations: two calls; a nonce whose hash is not the session’s is never handed on as expected', async () => {
    spy.mockClear();
    await check(vp(presentation, presentation), 'another-session-nonce-0123456789abcdef');
    expect(spy).toHaveBeenCalledTimes(2);
    const expected = spy.mock.calls.map(([input]) => input.expectedNonce);
    expect(expected[0]).not.toBe(NONCE);
    expect(expected[0]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set(expected).size).toBe(2); // a fresh random one each time
  });

  it('the resolver is the platform’s trust: unknown issuer, no kid, an unknown key, compromise and the retired window', async () => {
    spy.mockClear();
    const retired = new Date(NOW.getTime() - 60_000);
    await check(
      vp(presentation),
      NONCE,
      deps({
        findIssuerKey: async (_i, kid) =>
          kid === issuer.kid
            ? { jwk: issuer.publicJwk, activeUntil: retired, compromised: true }
            : null,
      }),
    );
    const resolve = spy.mock.calls[0]![0].resolveIssuerKey;
    expect(await resolve(ISS, issuer.kid, 'RS256')).toEqual({
      publicJwk: issuer.publicJwk,
      revoked: true,
      validUntil: Math.floor(retired.getTime() / 1000),
    });
    expect(await resolve(ISS, null, 'RS256')).toBeNull();
    expect(await resolve(ISS, 'another-kid', 'RS256')).toBeNull();

    spy.mockClear();
    await check(vp(presentation), NONCE, deps({ findIssuer: async () => null }));
    expect(await spy.mock.calls[0]![0].resolveIssuerKey(ISS, issuer.kid, 'RS256')).toBe(
      UNKNOWN_ISSUER,
    );
  });

  it('a failure crypto-core reports surfaces unchanged (check, sub-check, reason); status and policy stay the backend’s', async () => {
    const actual = (
      await vi.importActual<typeof import('@univault/crypto-core/node')>(
        '@univault/crypto-core/node',
      )
    ).verifyPresentation;
    // crypto-core's own verdict on a presentation for another verifier: holder_binding failed at audience
    spy.mockImplementationOnce((input) =>
      actual({ ...input, expectedAudience: `${CLIENT_ID}-other` }),
    );
    const result = await check(vp(presentation));
    const holderBinding = result.checks[2]!;
    expect(holderBinding).toMatchObject({
      id: 'holder_binding',
      status: 'failed',
      reasonCode: 'wrong_audience',
    });
    expect(holderBinding.subChecks.find((s) => s.status === 'failed')!.id).toBe('audience');
    expect(result.checks.map((c) => c.status)).toEqual([
      'passed',
      'passed',
      'failed',
      'passed',
      'passed',
    ]);
    expect(result).toMatchObject({
      outcome: 'rejected',
      firstFailureCode: 'wrong_audience',
      disclosedClaims: null,
    });
  });

  it('a call that throws (a caller’s mistake in crypto-core) fails its three checks closed, never accepted', async () => {
    spy.mockRejectedValueOnce(new Error('caller mistake: secret-ish'));
    const result = await check(vp(presentation));
    expect(result.checks.slice(0, 3).map((c) => [c.status, c.reasonCode])).toEqual([
      ['failed', 'internal_error'],
      ['failed', 'internal_error'],
      ['failed', 'internal_error'],
    ]);
    expect(result.outcome).toBe('rejected');
    expect(JSON.stringify(result)).not.toContain('secret-ish');
  });
});
