/**
 * Cross-implementation vectors (Task 10 Part 3.2): UniVault's verifier (verifyPresentation(), crypto-core) against an
 * independent SD-JWT implementation, @meeco/sd-jwt 1.3.2 (Apache-2.0; a backend DEV dependency only, never imported
 * from src/; the wallet uses it the same way, Decision 049).
 *
 *   A  Meeco ISSUES (flat, decoys, nested, array elements) → UniVault verifies.
 *   B  UniVault issues (crypto-core createSdJwt) → Meeco verifies, and both read the same claims.
 *   C  Tampered presentations: both verifiers judge each one; the verdicts are compared.
 *
 * Meeco leaves aud and nonce to its caller (its options have no such fields) and does not know UniVault's policy, issuer
 * list, key windows or status; those are UniVault's alone and not compared. Disagreements are listed in
 * docs/verification/verification-test-matrix.md §4, and asserted as they ARE (a change in either library shows here).
 */
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as nodeSign,
  verify,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';
import { combineSDJWT, decodeSDJWT, issueSDJWT, verifySDJWT } from '@meeco/sd-jwt';
import { findTemplate } from '@univault/claims-validation/templates';
import {
  createPresentation,
  createSdJwt,
  generateIssuerKeys,
  type IssuerKeyPair,
} from '@univault/crypto-core/node';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import {
  verifyPresentation,
  type PresentationDeps,
  type PresentationVerification,
} from '../src/services/presentation-verification.js';

const BASE = 'https://univault.example';
const ISS = `${BASE}/api/v1/issuers/employer-a`;
const CLIENT_ID = `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`;
const NONCE = 'interop-nonce-0123456789abcdefghijklmnop';
const NOW = new Date('2026-12-02T08:00:00.000Z');
const NOW_S = NOW.getTime() / 1000;
const VCT = 'urn:univault:vct:EmploymentCredential:1';
const JTI = '6f1c1c55-2c4a-4f57-9a43-0f0d9a4f0003';
const QUERY = 'employment-verification';
const ASKED = { full_name: 'Zyx Interop Person', employee_id: 'ZX-27182', designation: 'Clerk' };

const holderPair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const holderJwk = (() => {
  const { x, y } = holderPair.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return { kty: 'EC' as const, crv: 'P-256' as const, x, y };
})();
const strangerKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;

let issuer: IssuerKeyPair;
let issuerPublic: KeyObject;
// Meeco reads the real clock (KB-JWT iat, exp): every clock of this file is NOW (Sprint 1 Issue 20)
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});
beforeAll(async () => {
  issuer = await generateIssuerKeys();
  issuerPublic = createPublicKey(issuer.privateKeyPem);
});

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
const sha256 = (data: string) => createHash('sha256').update(data).digest('base64url');

function kbJwt(
  presentation: string,
  over: Record<string, unknown> = {},
  key = holderPair.privateKey,
) {
  const input = `${b64({ alg: 'ES256', typ: 'kb+jwt' })}.${b64({
    iat: NOW_S - 5,
    aud: CLIENT_ID,
    nonce: NONCE,
    sd_hash: sha256(presentation),
    ...over,
  })}`;
  const signature = nodeSign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${signature.toString('base64url')}`;
}

// ---------------------------------------------------------------------------
// Meeco, with node:crypto callbacks

const meecoHasher = async (alg: string) => {
  if (alg !== 'sha-256') throw new Error(`unsupported ${alg}`);
  return (data: string) => sha256(data);
};

/** Meeco as an RS256 issuer (UniVault's key); salts of 16 random bytes, as UniVault's issuer makes them. */
async function meecoIssue(
  claims: Record<string, unknown>,
  frame: Record<string, unknown>,
  defaultSalt = false,
) {
  return issueSDJWT(
    { alg: 'RS256', typ: 'dc+sd-jwt', kid: issuer.kid },
    { iss: ISS, vct: VCT, iat: NOW_S - 86_400, exp: NOW_S + 86_400 * 365, jti: JTI, ...claims },
    frame,
    {
      signer: async (header, payload) =>
        nodeSign(
          'sha256',
          Buffer.from(`${b64(header)}.${b64(payload)}`),
          issuer.privateKeyPem,
        ).toString('base64url'),
      hash: { alg: 'sha-256', callback: (data: string) => sha256(data) },
      cnf: { jwk: holderJwk },
      ...(defaultSalt ? {} : { generateSalt: () => randomBytes(16).toString('base64url') }),
    },
  );
}

interface Verdict {
  ok: boolean;
  claims?: Record<string, unknown>;
}
async function byMeeco(presentation: string): Promise<Verdict> {
  try {
    const claims = (await verifySDJWT(
      presentation,
      async (jwt: string) => {
        const [h, p, s] = jwt.split('.');
        const header = JSON.parse(Buffer.from(h!, 'base64url').toString()) as { alg?: string };
        if (header.alg !== 'RS256') return false; // Meeco calls the caller's verifier for any alg
        return verify(
          'sha256',
          Buffer.from(`${h}.${p}`),
          issuerPublic,
          Buffer.from(s!, 'base64url'),
        );
      },
      meecoHasher,
      {
        kb: {
          verifier: async (kb: string, jwk: object) => {
            const [h, p, s] = kb.split('.');
            return verify(
              'sha256',
              Buffer.from(`${h}.${p}`),
              {
                key: createPublicKey({ key: jwk as JsonWebKey, format: 'jwk' }),
                dsaEncoding: 'ieee-p1363',
              },
              Buffer.from(s!, 'base64url'),
            );
          },
        },
        time: { skewSeconds: 60 },
      },
    )) as Record<string, unknown>;
    // aud and nonce: the caller's job with Meeco
    const kb = decodeSDJWT(presentation).keyBindingJWT;
    const payload = JSON.parse(Buffer.from(kb!.split('.')[1]!, 'base64url').toString()) as Record<
      string,
      unknown
    >;
    return payload.aud === CLIENT_ID && payload.nonce === NONCE
      ? { ok: true, claims }
      : { ok: false };
  } catch {
    return { ok: false };
  }
}

// ---------------------------------------------------------------------------
// UniVault

const deps: PresentationDeps = {
  publicBaseUrl: BASE,
  findIssuer: async (id) => (id === 'employer-a' ? { id } : null),
  findIssuerKey: async (_i, kid) =>
    kid === issuer.kid ? { jwk: issuer.publicJwk, activeUntil: null, compromised: false } : null,
  lookupStatus: async (_i, _c, at) => ({ status: 'valid', source: 'live', checkedAt: at }),
};
const byUniVault = (presentation: string): Promise<PresentationVerification> =>
  verifyPresentation(
    JSON.stringify({ [QUERY]: [presentation] }),
    {
      template: findTemplate(QUERY)!,
      clientId: CLIENT_ID,
      nonceHash: hashBase64Url(NONCE),
      now: NOW,
    },
    deps,
  );

/** A holder's choice from an issued SD-JWT: the disclosures whose claim name (or array value) is chosen. */
function choose(sdJwt: string, keep: (decoded: unknown[]) => boolean) {
  const [jwt, ...rest] = sdJwt.split('~');
  const disclosures = rest
    .filter(Boolean)
    .filter((d) => keep(JSON.parse(Buffer.from(d, 'base64url').toString()) as unknown[]));
  const presentation = combineSDJWT(jwt!, disclosures);
  return presentation + kbJwt(presentation);
}
const named =
  (...names: string[]) =>
  (d: unknown[]) =>
    d.length === 3 && names.includes(d[1] as string);

// ---------------------------------------------------------------------------
describe('A. Meeco issues, UniVault verifies', () => {
  it('flat disclosures + decoys: accepted, the same claims as Meeco reads', async () => {
    const sdJwt = await meecoIssue(
      { ...ASKED, department: 'Hidden' },
      {
        _sd: ['full_name', 'employee_id', 'designation', 'department'],
        _sd_decoy: 3,
      },
    );
    const presentation = choose(sdJwt, named(...Object.keys(ASKED)));
    const ours = await byUniVault(presentation);
    const theirs = await byMeeco(presentation);
    expect(ours.outcome).toBe('accepted');
    expect(theirs.ok).toBe(true);
    expect(ours.disclosedClaims).toEqual(ASKED);
    expect(theirs.claims).toMatchObject(ASKED);
  });

  it('a nested disclosure inside an asked claim: accepted, and both build the same object', async () => {
    const designation = { title: 'Clerk', grade: 'B2' };
    const sdJwt = await meecoIssue(
      { ...ASKED, designation },
      {
        _sd: ['full_name', 'employee_id', 'designation'],
        designation: { _sd: ['grade'] },
      },
    );
    const presentation = choose(sdJwt, (d) => d.length === 3);
    const ours = await byUniVault(presentation);
    const theirs = await byMeeco(presentation);
    expect(theirs.ok).toBe(true);
    expect(ours.outcome).toBe('accepted');
    expect(ours.disclosedClaims!.designation).toEqual(designation);
    expect(theirs.claims!.designation).toEqual(designation);
  });

  it('array-element disclosures under a claim the template did not ask for: both parse them; UniVault refuses extra_claim', async () => {
    const sdJwt = await meecoIssue(
      { ...ASKED, languages: ['si', 'en', 'ta'] },
      {
        _sd: ['full_name', 'employee_id', 'designation'],
        languages: { _sd: [0, 2] },
      },
    );
    const presentation = choose(sdJwt, (d) => d.length === 2 || named(...Object.keys(ASKED))(d));
    const ours = await byUniVault(presentation);
    const theirs = await byMeeco(presentation);
    expect(theirs.ok).toBe(true);
    expect(theirs.claims!.languages).toEqual(['si', 'en', 'ta']);
    expect(ours.checks.slice(0, 4).map((c) => c.status)).toEqual([
      'passed',
      'passed',
      'passed',
      'passed',
    ]);
    expect(ours.firstFailureCode).toBe('extra_claim');
  });

  it('undisclosed array elements are left out by both (only the plain element stays)', async () => {
    const sdJwt = await meecoIssue(
      { ...ASKED, languages: ['si', 'en', 'ta'] },
      {
        _sd: ['full_name', 'employee_id', 'designation'],
        languages: { _sd: [0, 2] },
      },
    );
    const presentation = choose(sdJwt, named(...Object.keys(ASKED)));
    const theirs = await byMeeco(presentation);
    expect(theirs.claims!.languages).toEqual(['en']);
    expect((await byUniVault(presentation)).outcome).toBe('accepted');
  });
  it('Meeco’s own salts (16 characters, exactly MIN_SALT_LENGTH) are accepted', async () => {
    const sdJwt = await meecoIssue(ASKED, { _sd: Object.keys(ASKED) }, true);
    const salts = sdJwt
      .split('~')
      .slice(1)
      .filter(Boolean)
      .map((d) => (JSON.parse(Buffer.from(d, 'base64url').toString()) as string[])[0]!);
    expect(salts.every((salt) => salt.length === 16)).toBe(true);
    expect((await byUniVault(choose(sdJwt, () => true))).outcome).toBe('accepted');
  });
});

describe('B. UniVault issues, Meeco verifies', () => {
  it('both accept, and read the same claims', async () => {
    const sdJwt = await createSdJwt(
      {
        iss: ISS,
        vct: VCT,
        iat: NOW_S - 86_400,
        exp: NOW_S + 86_400,
        jti: JTI,
        ...ASKED,
        department: 'Hidden',
      },
      ['full_name', 'employee_id', 'designation', 'department'],
      { kid: issuer.kid, privateKey: issuer.privateKeyPem },
      { holderJwk },
    );
    const shown = createPresentation(sdJwt, Object.keys(ASKED));
    const presentation = shown + kbJwt(shown);
    const ours = await byUniVault(presentation);
    const theirs = await byMeeco(presentation);
    expect(ours.outcome).toBe('accepted');
    expect(theirs.ok).toBe(true);
    for (const [name, value] of Object.entries(ASKED)) expect(theirs.claims![name]).toEqual(value);
    expect(theirs.claims!.department).toBeUndefined();
  });
});

describe('C. tampered presentations: the verdict of each', () => {
  let valid: string;
  let jwt: string;
  let disclosures: string[];
  beforeAll(async () => {
    const sdJwt = await createSdJwt(
      { iss: ISS, vct: VCT, iat: NOW_S - 86_400, exp: NOW_S + 86_400, jti: JTI, ...ASKED },
      Object.keys(ASKED),
      { kid: issuer.kid, privateKey: issuer.privateKeyPem },
      { holderJwk },
    );
    valid = createPresentation(sdJwt, Object.keys(ASKED));
    [jwt, ...disclosures] = valid.split('~').slice(0, -1) as [string, ...string[]];
  });
  const withKb = (presentation: string, over?: Record<string, unknown>, key?: KeyObject) =>
    presentation + kbJwt(presentation, over, key);
  const join = (j: string, ds: string[]) => `${j}~${ds.map((d) => `${d}~`).join('')}`;

  /** [label, presentation, UniVault's first failure, Meeco accepts?] */
  const cases: [string, () => string, string, boolean][] = [
    ['valid (control)', () => withKb(valid), 'accepted', true],
    [
      'a disclosure value changed',
      () => {
        const changed = b64([
          JSON.parse(Buffer.from(disclosures[0]!, 'base64url').toString())[0],
          'full_name',
          'Someone Else',
        ]);
        return withKb(join(jwt, [changed, ...disclosures.slice(1)]));
      },
      'invalid_disclosure',
      false,
    ],
    [
      'the same disclosure twice',
      () => withKb(join(jwt, [...disclosures, disclosures[0]!])),
      'duplicate_disclosure',
      false,
    ],
    [
      'the payload changed after signing',
      () => {
        const [h, p, s] = jwt.split('.');
        const payload = JSON.parse(Buffer.from(p!, 'base64url').toString()) as Record<
          string,
          unknown
        >;
        return withKb(
          join(
            `${h}.${b64({ ...payload, iss: `${BASE}/api/v1/issuers/employer-a`, extra: 1 })}.${s}`,
            disclosures,
          ),
        );
      },
      'invalid_signature',
      false,
    ],
    [
      'alg none in the issuer header',
      () => {
        const [, p] = jwt.split('.');
        return withKb(
          join(`${b64({ alg: 'none', typ: 'dc+sd-jwt', kid: issuer.kid })}.${p}.AA`, disclosures),
        );
      },
      'unsupported_algorithm',
      false,
    ],
    [
      'KB-JWT signed by another key',
      () => withKb(valid, {}, strangerKey),
      'invalid_key_binding_signature',
      false,
    ],
    [
      'KB-JWT sd_hash over other disclosures',
      () => withKb(valid, { sd_hash: sha256('other') }),
      'sd_hash_mismatch',
      false,
    ],
    [
      'KB-JWT for another audience',
      () => withKb(valid, { aud: 'someone-else' }),
      'wrong_audience',
      false,
    ],
    [
      'KB-JWT with another nonce',
      () => withKb(valid, { nonce: 'other-nonce-0123456789abcdefghijklm' }),
      'wrong_nonce',
      false,
    ],
    ['no KB-JWT', () => valid, 'key_binding_missing', false],
    [
      'a disclosure referenced by no digest',
      () => {
        const stray = b64(['salt-0123456789abcdefgh', 'designation', 'Director']);
        return withKb(join(jwt, [...disclosures, stray]));
      },
      'invalid_disclosure',
      false,
    ],
  ];

  it.each(cases)('%s', async (_label, make, ourFailure, meecoAccepts) => {
    const presentation = make();
    const ours = await byUniVault(presentation);
    const theirs = await byMeeco(presentation);
    expect(ours.outcome === 'accepted' ? 'accepted' : ours.firstFailureCode).toBe(ourFailure);
    expect(theirs.ok).toBe(meecoAccepts);
  });
});
