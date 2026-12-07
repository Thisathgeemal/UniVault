/**
 * Cross-implementation vectors (Task 10 Part 3.2): UniVault's verifier (verifyPresentationForSession(), crypto-core) against an
 * independent SD-JWT implementation, @meeco/sd-jwt 1.3.2 (Apache-2.0; a backend DEV dependency only, never imported
 * from src/; the wallet uses it the same way, Decision 049).
 *
 *   A  Meeco ISSUES (flat, decoys, nested, array elements) → UniVault verifies.
 *   B  UniVault issues (crypto-core createSdJwt) → Meeco verifies, and both read the same claims.
 *   C  Tampered presentations: both verifiers judge each one; the verdicts are compared.
 *   D  crypto-core createPresentation() (Decision 065, what the wallet sends) → Meeco verifies it; and
 *      createPresentation() presents an SD-JWT that MEECO issued (flat, nested, array elements).
 *   E  crypto-core verifyPresentation() (Decision 066) on its own: Meeco-issued credentials presented with
 *      createPresentation() are valid; on valid and tampered samples its verdict and Meeco's are compared.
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
  UNKNOWN_ISSUER,
  verifyPresentation,
  type IssuerKeyPair,
  type PresentationVerificationResult,
} from '@univault/crypto-core/node';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import { withoutKb } from './presentations.js';
import {
  verifyPresentationForSession,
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
/** The holder's signer for createPresentation(): the key stays in this file's KeyObject. */
const holderSigner = {
  alg: 'ES256' as const,
  publicJwk: holderJwk,
  sign: (data: Uint8Array) =>
    new Uint8Array(
      nodeSign('sha256', data, { key: holderPair.privateKey, dsaEncoding: 'ieee-p1363' }),
    ),
};
/** createPresentation() of claim paths, for this file's verifier and nonce. */
const present = (sdJwt: string, claims: string[]) =>
  createPresentation({
    sdJwt,
    select: { claims },
    signer: holderSigner,
    nonce: NONCE,
    audience: CLIENT_ID,
    issuedAt: NOW_S - 5,
  });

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
  verifyPresentationForSession(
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
    const presentation = await present(sdJwt, Object.keys(ASKED));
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
    valid = withoutKb(await present(sdJwt, Object.keys(ASKED)));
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

// ---------------------------------------------------------------------------
describe('D. createPresentation() (Decision 065) and Meeco', () => {
  const issueFlat = (claims: Record<string, unknown>) =>
    createSdJwt(
      { iss: ISS, vct: VCT, iat: NOW_S - 86_400, exp: NOW_S + 86_400, jti: JTI, ...claims },
      Object.keys(claims),
      { kid: issuer.kid, privateKey: issuer.privateKeyPem },
      { holderJwk },
    );

  it.each([
    ['the template’s claims', Object.keys(ASKED), 'accepted'],
    ['one claim fewer', ['full_name', 'employee_id'], 'rejected'],
    ['one claim more', [...Object.keys(ASKED), 'department'], 'rejected'],
    ['nothing', [], 'rejected'],
  ])('Meeco verifies what createPresentation() makes: %s', async (_label, chosen, outcome) => {
    const sdJwt = await issueFlat({ ...ASKED, department: 'Hidden' });
    const presentation = await present(sdJwt, chosen);
    const theirs = await byMeeco(presentation);
    expect(theirs.ok).toBe(true); // a well-formed SD-JWT+KB whatever the policy says
    for (const name of [...Object.keys(ASKED), 'department'])
      expect(Object.hasOwn(theirs.claims!, name)).toBe(chosen.includes(name));
    expect((await byUniVault(presentation)).outcome).toBe(outcome);
  });

  it('createPresentation() presents a Meeco-issued SD-JWT (flat + decoys): accepted by both', async () => {
    const sdJwt = await meecoIssue(
      { ...ASKED, department: 'Hidden' },
      { _sd: ['full_name', 'employee_id', 'designation', 'department'], _sd_decoy: 3 },
    );
    const presentation = await present(sdJwt, Object.keys(ASKED));
    const ours = await byUniVault(presentation);
    const theirs = await byMeeco(presentation);
    expect(ours.outcome).toBe('accepted');
    expect(ours.disclosedClaims).toEqual(ASKED);
    expect(theirs.ok).toBe(true);
    expect(theirs.claims).toMatchObject(ASKED);
    expect(theirs.claims!.department).toBeUndefined();
  });

  it('a nested claim of a Meeco-issued SD-JWT: the parent comes along, both read the same object', async () => {
    const designation = { title: 'Clerk', grade: 'B2' };
    const sdJwt = await meecoIssue(
      { ...ASKED, designation },
      { _sd: ['full_name', 'employee_id', 'designation'], designation: { _sd: ['grade'] } },
    );
    // designation.grade selected: designation (its parent) is included automatically
    const presentation = await present(sdJwt, ['full_name', 'employee_id', 'designation.grade']);
    const ours = await byUniVault(presentation);
    const theirs = await byMeeco(presentation);
    expect(theirs.ok).toBe(true);
    expect(ours.outcome).toBe('accepted');
    expect(ours.disclosedClaims!.designation).toEqual(designation);
    expect(theirs.claims!.designation).toEqual(designation);
    // the parent alone: the nested member stays hidden from both
    const parentOnly = await present(sdJwt, ['full_name', 'employee_id', 'designation']);
    expect((await byMeeco(parentOnly)).claims!.designation).toEqual({ title: 'Clerk' });
    expect((await byUniVault(parentOnly)).disclosedClaims!.designation).toEqual({ title: 'Clerk' });
  });

  it('an array element of a Meeco-issued SD-JWT: only that element; both agree, the policy refuses extra_claim', async () => {
    const sdJwt = await meecoIssue(
      { ...ASKED, languages: ['si', 'en', 'ta'] },
      { _sd: ['full_name', 'employee_id', 'designation'], languages: { _sd: [0, 2] } },
    );
    const presentation = await present(sdJwt, [...Object.keys(ASKED), 'languages[2]']);
    const theirs = await byMeeco(presentation);
    expect(theirs.ok).toBe(true);
    expect(theirs.claims!.languages).toEqual(['en', 'ta']);
    const ours = await byUniVault(presentation);
    expect(ours.checks.slice(0, 4).every((c) => c.status === 'passed')).toBe(true);
    expect(ours.firstFailureCode).toBe('extra_claim');
  });
});

// ---------------------------------------------------------------------------
describe('E. crypto-core verifyPresentation() (Decision 066) and Meeco', () => {
  /** crypto-core alone: the cryptographic checks, this file's issuer key, aud and nonce. */
  const byCryptoCore = (presentation: string): Promise<PresentationVerificationResult> =>
    verifyPresentation({
      presentation,
      resolveIssuerKey: (iss, kid) =>
        iss !== ISS
          ? UNKNOWN_ISSUER
          : kid === issuer.kid
            ? { publicJwk: { ...issuer.publicJwk } }
            : null,
      expectedNonce: NONCE,
      expectedAudience: CLIENT_ID,
      now: NOW_S,
    });

  it.each([
    [
      'flat + decoys',
      { ...ASKED, department: 'Hidden' },
      { _sd: [...Object.keys(ASKED), 'department'], _sd_decoy: 3 },
      Object.keys(ASKED),
    ],
    [
      'a nested member (its parent comes along)',
      { ...ASKED, designation: { title: 'Clerk', grade: 'B2' } },
      { _sd: Object.keys(ASKED), designation: { _sd: ['grade'] } },
      ['full_name', 'designation.grade'],
    ],
    [
      'an array element',
      { ...ASKED, languages: ['si', 'en', 'ta'] },
      { _sd: Object.keys(ASKED), languages: { _sd: [0, 2] } },
      ['full_name', 'languages[0]'],
    ],
  ])(
    'a Meeco-issued SD-JWT presented with createPresentation(), %s: valid, the claims Meeco reads',
    async (_label, claims, frame, chosen) => {
      const sdJwt = await meecoIssue(claims, frame);
      const presentation = await present(sdJwt, chosen);
      const ours = await byCryptoCore(presentation);
      const theirs = await byMeeco(presentation);
      expect(ours.valid).toBe(true);
      expect(theirs.ok).toBe(true);
      // every claim crypto-core reports as disclosed, Meeco reads with the same value
      expect(Object.keys(ours.disclosedClaims!).length).toBeGreaterThan(0);
      for (const [name, value] of Object.entries(ours.disclosedClaims!))
        expect(theirs.claims![name]).toEqual(value);
    },
  );

  describe('valid and tampered samples: crypto-core and Meeco give the same verdict', () => {
    let valid: string;
    beforeAll(async () => {
      const sdJwt = await meecoIssue(
        { ...ASKED, department: 'Hidden' },
        { _sd: [...Object.keys(ASKED), 'department'] },
      );
      valid = await present(sdJwt, Object.keys(ASKED));
    });
    const parts = () => {
      const all = valid.split('~');
      return { jwt: all[0]!, ds: all.slice(1, -1), kb: all.at(-1)! };
    };
    const rebuild = (jwt: string, ds: string[]) => {
      const shown = [jwt, ...ds, ''].join('~');
      return shown + kbJwt(shown);
    };
    const flip = (part: string) => {
      const bytes = Buffer.from(part, 'base64url');
      bytes[bytes.length >> 1]! ^= 1;
      return bytes.toString('base64url');
    };
    /**
     * [label, presentation, crypto-core's verdict (valid, or the first failed check's reason), Meeco accepts?]. Where the
     * last column differs from crypto-core's validity it is a DISAGREEMENT, listed in verification-test-matrix.md §4.
     */
    const samples: [string, () => string, string, boolean][] = [
      ['valid', () => valid, 'valid', true],
      [
        'a disclosure changed',
        () => {
          const { jwt, ds } = parts();
          return rebuild(jwt, [flip(ds[0]!), ...ds.slice(1)]);
        },
        'invalid_disclosure',
        false,
      ],
      [
        'a disclosure removed (KB-JWT over the old ones)',
        () => {
          const { jwt, ds, kb } = parts();
          return [jwt, ...ds.slice(1), kb].join('~');
        },
        'sd_hash_mismatch',
        false,
      ],
      [
        'a disclosure doubled',
        () => {
          const { jwt, ds } = parts();
          return rebuild(jwt, [...ds, ds[0]!]);
        },
        'duplicate_disclosure',
        false,
      ],
      [
        'the issuer signature changed',
        () => {
          const { jwt, ds } = parts();
          const [h, p, s] = jwt.split('.');
          return rebuild(`${h}.${p}.${flip(s!)}`, ds);
        },
        'invalid_signature',
        false,
      ],
      [
        'the issuer payload changed',
        () => {
          const { jwt, ds } = parts();
          const [h, p, s] = jwt.split('.');
          return rebuild(`${h}.${flip(p!)}.${s}`, ds);
        },
        'invalid_signature',
        false,
      ],
      [
        'the KB-JWT signature changed',
        () => {
          const { jwt, ds, kb } = parts();
          const [h, p, s] = kb.split('.');
          return [jwt, ...ds, `${h}.${p}.${flip(s!)}`].join('~');
        },
        'invalid_key_binding_signature',
        false,
      ],
      [
        'the KB-JWT signed by another key',
        () => {
          const { jwt, ds } = parts();
          const shown = [jwt, ...ds, ''].join('~');
          return shown + kbJwt(shown, {}, strangerKey);
        },
        'invalid_key_binding_signature',
        false,
      ],
      [
        'sd_hash over other disclosures',
        () => {
          const { jwt, ds } = parts();
          const shown = [jwt, ...ds, ''].join('~');
          return shown + kbJwt(shown, { sd_hash: sha256('other') });
        },
        'sd_hash_mismatch',
        false,
      ],
      [
        'another audience',
        () => {
          const { jwt, ds } = parts();
          const shown = [jwt, ...ds, ''].join('~');
          return shown + kbJwt(shown, { aud: 'someone-else' });
        },
        'wrong_audience',
        false,
      ],
      [
        'another nonce',
        () => {
          const { jwt, ds } = parts();
          const shown = [jwt, ...ds, ''].join('~');
          return shown + kbJwt(shown, { nonce: 'other-nonce-0123456789abcdefghijklm' });
        },
        'wrong_nonce',
        false,
      ],
      [
        "a KB-JWT 10 min old (inside Meeco's default ±600 s, beyond UniVault's 300 s)",
        () => {
          const { jwt, ds } = parts();
          const shown = [jwt, ...ds, ''].join('~');
          return shown + kbJwt(shown, { iat: NOW_S - 600 });
        },
        'key_binding_stale',
        true,
      ], // DISAGREEMENT: Meeco's default KB-JWT iat window is ±600 s (DEFAULT_KB_IAT_SKEW_SECONDS), UniVault's age limit 300 s
      [
        'a KB-JWT 11 min old (beyond both windows)',
        () => {
          const { jwt, ds } = parts();
          const shown = [jwt, ...ds, ''].join('~');
          return shown + kbJwt(shown, { iat: NOW_S - 660 });
        },
        'key_binding_stale',
        false,
      ],
      [
        'no KB-JWT',
        () => {
          const { jwt, ds } = parts();
          return [jwt, ...ds, ''].join('~');
        },
        'key_binding_missing',
        false,
      ],
    ];
    it.each(samples)('%s', async (_label, make, verdict, meecoAccepts) => {
      const presentation = make();
      const ours = await byCryptoCore(presentation);
      const theirs = await byMeeco(presentation);
      const first = Object.values(ours.checks).find((c) => c.status === 'failed');
      expect(ours.valid ? 'valid' : first!.reasonCode).toBe(verdict);
      expect(theirs.ok).toBe(meecoAccepts);
    });

    it("they agree on every sample but one: a KB-JWT inside Meeco's default ±600 s window, older than UniVault's 300 s", async () => {
      const disagreements: string[] = [];
      for (const [label, make] of samples) {
        const presentation = make();
        if ((await byCryptoCore(presentation)).valid !== (await byMeeco(presentation)).ok)
          disagreements.push(label);
      }
      expect(disagreements).toEqual([
        "a KB-JWT 10 min old (inside Meeco's default ±600 s, beyond UniVault's 300 s)",
      ]);
    });
  });
});
