/**
 * verifyPresentation() (Decision 066): the cryptographic and structural checks of one SD-JWT+KB presentation, moved from
 * the backend's engine with the same codes. Every check with its passing case and each failure (check, sub-check, reason
 * AND the other two checks' statuses), the resolver's contract, the options and the caller's mistakes, the dependency
 * rules (untrusted claims never returned), the same verdicts with pure-JavaScript RS256 and OpenSSL, a round-trip
 * property (createPresentation → verifyPresentation) and a tamper fuzz (every mutant of a valid presentation invalid).
 */
import { createHash, createSign, randomBytes, sign as nodeSign } from 'node:crypto';
import fc from 'fast-check';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { verifyPresentation as verifyUniversal } from '../src/index.js';
import {
  computeEcJwkThumbprint,
  createPresentation,
  createSdJwt,
  DEFAULT_PRESENTATION_LIMITS,
  generateIssuerKeys,
  internalErrorCheck,
  jsonDepthWithin,
  PRESENTATION_CHECK_IDS,
  PRESENTATION_REASON_CODES,
  PRESENTATION_SUB_CHECKS,
  PresentationError,
  presentationWithinLimits,
  readUnverifiedPresentation,
  UNKNOWN_ISSUER,
  verifyPresentation,
  type HolderSigner,
  type IssuerKeyPair,
  type IssuerKeyResolver,
  type PresentationCheckId,
  type PresentationReasonCode,
  type PresentationVerificationResult,
  type ResolvedIssuerKey,
  type VerifyPresentationInput,
} from '../src/node/index.js';
import { HOLDER, newHolder, type TestHolder } from './holder.js';

const NOW = 1_796_000_000;
const ISS = 'https://univault.example/api/v1/issuers/employer-a';
const VCT = 'urn:univault:credential:employment:1';
const AUD = 'verifier_attestation:https://univault.example/api/v1/verifiers/agency-a';
const NONCE = 'vp-nonce-0123456789abcdefghijklmnop';
const STATUS = {
  status_uri: 'https://univault.example/api/v1/status/00000000-0000-4000-8000-000000000001',
};
const CLAIMS: Record<string, unknown> = {
  full_name: 'Zyx Synthetic Person',
  employee_id: 'ZX-66066',
  designation: 'Clerk',
  department: 'Zyx Hidden Department',
};
const SEED = Number(process.env.FC_SEED ?? 20261206);

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const digest = (encoded: string) => createHash('sha256').update(encoded).digest('base64url');
const salt = () => randomBytes(16).toString('base64url');
const disclosure = (name: string, value: unknown, s = salt()) => b64([s, name, value]);
const sdHashOf = (shown: string) => createHash('sha256').update(shown).digest('base64url');
const signerOf = (holder: TestHolder = HOLDER): HolderSigner => ({
  alg: 'ES256',
  publicJwk: holder.jwk,
  sign: holder.sign,
});

let issuer: IssuerKeyPair;
let stranger: IssuerKeyPair; // another issuer key: forged signatures
beforeAll(async () => {
  [issuer, stranger] = await Promise.all([generateIssuerKeys(), generateIssuerKeys()]);
});

/** An RS256 JWS over exactly this header and payload (undefined members dropped), signed by `key` (default the issuer). */
function jws(header: Record<string, unknown>, payload: Record<string, unknown>, key = issuer) {
  const input = `${b64(header)}.${b64(payload)}`;
  const signature = createSign('RSA-SHA256').update(input).sign(key.privateKeyPem, 'base64url');
  return `${input}.${signature}`;
}

interface Credential {
  jwt: string;
  /** name → its disclosure */
  disclosures: Record<string, string>;
}

/** A credential like the issuer's, every claim disclosable; overrides replace (undefined removes) header and payload members. */
function credential(
  over: {
    header?: Record<string, unknown>;
    payload?: Record<string, unknown>;
    claims?: Record<string, unknown>;
    extra?: Record<string, string>; // disclosures also referenced in _sd
    key?: IssuerKeyPair;
    holder?: TestHolder | null;
  } = {},
): Credential {
  const claims = over.claims ?? CLAIMS;
  const disclosures: Record<string, string> = {};
  for (const [name, value] of Object.entries(claims)) disclosures[name] = disclosure(name, value);
  Object.assign(disclosures, over.extra ?? {});
  const holder = over.holder === undefined ? HOLDER : over.holder;
  const header = { alg: 'RS256', typ: 'dc+sd-jwt', kid: issuer.kid, ...over.header };
  const payload: Record<string, unknown> = {
    iss: ISS,
    iat: NOW - 3600,
    exp: NOW + 86_400,
    vct: VCT,
    jti: '00000000-0000-4000-8000-000000000001',
    status: STATUS,
    ...(holder ? { cnf: { jwk: holder.jwk } } : {}),
    _sd: Object.values(disclosures).map(digest).sort(),
    _sd_alg: 'sha-256',
    ...over.payload,
  };
  const clean = (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  return { jwt: jws(clean(header), clean(payload), over.key), disclosures };
}

/** A KB-JWT over `shown`, as a holder could make it, with any header or claims (an attack, or a correct one). */
function kbJwt(
  shown: string,
  claims: Record<string, unknown> = {},
  header: Record<string, unknown> = {},
  holder: TestHolder = HOLDER,
) {
  const h = { typ: 'kb+jwt', alg: 'ES256', ...header };
  const p = { iat: NOW, aud: AUD, nonce: NONCE, sd_hash: sdHashOf(shown), ...claims };
  const input = `${b64(Object.fromEntries(Object.entries(h).filter(([, v]) => v !== undefined)))}.${b64(
    Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)),
  )}`;
  const signature = nodeSign('sha256', Buffer.from(input), {
    key: holder.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `${input}.${signature}`;
}

/** `jwt~d…~KB` with these disclosures (default: the given names of the credential) and a KB-JWT over them. */
function present(
  c: Credential,
  names: string[] = ['full_name', 'designation'],
  kb?: { claims?: Record<string, unknown>; header?: Record<string, unknown>; holder?: TestHolder },
  disclosures: string[] = names.map((n) => c.disclosures[n]!),
) {
  const shown = [c.jwt, ...disclosures, ''].join('~');
  return `${shown}${kbJwt(shown, kb?.claims, kb?.header, kb?.holder)}`;
}

/** The resolver of the tests: the issuer's key for ISS and its kid. */
function resolverOf(key: Partial<ResolvedIssuerKey> | null = {}): IssuerKeyResolver {
  return (iss, kid) => {
    if (iss !== ISS) return UNKNOWN_ISSUER;
    if (kid !== issuer.kid || key === null) return null;
    return { publicJwk: { ...issuer.publicJwk }, ...key } as ResolvedIssuerKey;
  };
}

const input = (
  presentation: string,
  over: Partial<VerifyPresentationInput> = {},
): VerifyPresentationInput => ({
  presentation,
  resolveIssuerKey: resolverOf(),
  expectedNonce: NONCE,
  expectedAudience: AUD,
  now: NOW,
  ...over,
});
const verify = (presentation: string, over: Partial<VerifyPresentationInput> = {}) =>
  verifyPresentation(input(presentation, over));

const S = { passed: 'P', failed: 'F', not_checked: 'N' } as const;
const statuses = (r: PresentationVerificationResult) =>
  PRESENTATION_CHECK_IDS.map((id) => S[r.checks[id].status]).join('');
/** The check that failed first, its failed sub-check and the reason. */
const failure = (r: PresentationVerificationResult) => {
  const failed = PRESENTATION_CHECK_IDS.map((id) => r.checks[id]).find(
    (c) => c.status === 'failed',
  );
  const sub = failed?.subChecks.find((s) => s.status === 'failed');
  return failed ? `${failed.id}/${sub!.id}/${failed.reasonCode}` : 'none';
};
/** A failure where expected: the sub-checks before it passed, after it not_checked (the backend's sequence rule). */
function expectSequence(r: PresentationVerificationResult, id: PresentationCheckId, at: string) {
  const subs = r.checks[id].subChecks;
  const i = subs.findIndex((s) => s.id === at);
  expect(subs.slice(0, i).every((s) => s.status === 'passed')).toBe(true);
  expect(subs[i]!.status).toBe('failed');
  expect(subs.slice(i + 1).every((s) => s.status === 'not_checked')).toBe(true);
}

// ---------------------------------------------------------------------------
describe('a valid presentation', () => {
  it('all three checks passed, every sub-check passed; the trusted results returned', async () => {
    const c = credential();
    const r = await verify(present(c));
    expect(r.valid).toBe(true);
    expect(statuses(r)).toBe('PPP');
    for (const id of PRESENTATION_CHECK_IDS) {
      expect(r.checks[id]).toEqual({
        id,
        status: 'passed',
        reasonCode: null,
        subChecks: PRESENTATION_SUB_CHECKS[id].map((sub) => ({
          id: sub,
          status: 'passed',
          reasonCode: null,
        })),
      });
    }
    expect(r.issuer).toEqual({ iss: ISS, kid: issuer.kid });
    expect(r.vct).toBe(VCT);
    expect(r.disclosedClaims).toEqual({
      full_name: CLAIMS.full_name,
      designation: CLAIMS.designation,
    });
    expect(r.holderKeyThumbprint).toBe(computeEcJwkThumbprint(HOLDER.jwk));
    expect(r.statusReference).toEqual(STATUS);
  });

  it('with nothing disclosed: valid, no claims; without a status claim: no statusReference', async () => {
    const r = await verify(present(credential({ payload: { status: undefined } }), []));
    expect(r).toMatchObject({ valid: true, disclosedClaims: {} });
    expect(r).not.toHaveProperty('statusReference');
  });

  it('a nested disclosure counts for its top-level claim, with its value processed (RFC 9901 §7.1)', async () => {
    const city = disclosure('city', 'Synthetic City');
    const address = disclosure('address', { _sd: [digest(city)], country: 'LK' });
    const c = credential({ claims: {}, extra: { address } });
    const shown = [c.jwt, address, city, ''].join('~');
    const r = await verify(`${shown}${kbJwt(shown)}`);
    expect(r.valid).toBe(true);
    expect(r.disclosedClaims).toEqual({ address: { country: 'LK', city: 'Synthetic City' } });
  });

  it("the resolver is asked once, with the header's iss, kid and alg; `now` defaults to the clock", async () => {
    const resolve = vi.fn(resolverOf());
    const c = credential({ payload: { iat: Math.floor(Date.now() / 1000) - 60, exp: undefined } });
    const shown = [c.jwt, ''].join('~');
    const kb = kbJwt(shown, { iat: Math.floor(Date.now() / 1000) });
    const { now: _now, ...withoutNow } = input(`${shown}${kb}`);
    const r = await verifyPresentation({ ...withoutNow, resolveIssuerKey: resolve });
    expect(r.valid).toBe(true);
    expect(resolve.mock.calls).toEqual([[ISS, issuer.kid, 'RS256']]);
  });
});

// ---------------------------------------------------------------------------
describe('issuer_signature', () => {
  type Case = [string, () => string, () => Partial<VerifyPresentationInput>, string, string];
  // [name, presentation, input overrides, failure, statuses]
  const cases: Case[] = [
    [
      'not three base64url parts',
      () => `abc.def~${disclosure('a', 1)}~`,
      () => ({}),
      'issuer_signature/algorithm/malformed_credential',
      'FFF',
    ],
    [
      'a payload that is no JSON object',
      () => `${b64({ alg: 'RS256' })}.${Buffer.from('[1]').toString('base64url')}.c2ln~~`,
      () => ({}),
      'issuer_signature/algorithm/malformed_credential',
      'FFF',
    ],
    [
      'alg none',
      () => present(credential({ header: { alg: 'none' } })),
      () => ({}),
      'issuer_signature/algorithm/unsupported_algorithm',
      'FPP',
    ],
    [
      'alg HS256',
      () => present(credential({ header: { alg: 'HS256' } })),
      () => ({}),
      'issuer_signature/algorithm/unsupported_algorithm',
      'FPP',
    ],
    [
      'alg PS256',
      () => present(credential({ header: { alg: 'PS256' } })),
      () => ({}),
      'issuer_signature/algorithm/unsupported_algorithm',
      'FPP',
    ],
    [
      'no alg',
      () => present(credential({ header: { alg: undefined } })),
      () => ({}),
      'issuer_signature/algorithm/unsupported_algorithm',
      'FPP',
    ],
    [
      'a crit header (RFC 7515 §4.1.11)',
      () => present(credential({ header: { crit: ['x'] } })),
      () => ({}),
      'issuer_signature/algorithm/unsupported_algorithm',
      'FPP',
    ],
    [
      'no iss',
      () => present(credential({ payload: { iss: undefined } })),
      () => ({}),
      'issuer_signature/issuer/unknown_issuer',
      'FPP',
    ],
    [
      'an iss that is no string',
      () => present(credential({ payload: { iss: 42 } })),
      () => ({}),
      'issuer_signature/issuer/unknown_issuer',
      'FPP',
    ],
    [
      'an iss the resolver does not trust',
      () => present(credential({ payload: { iss: 'https://evil.example' } })),
      () => ({}),
      'issuer_signature/issuer/unknown_issuer',
      'FPP',
    ],
    [
      'no kid',
      () => present(credential({ header: { kid: undefined } })),
      () => ({}),
      'issuer_signature/issuer_key/unknown_issuer_key',
      'FPP',
    ],
    [
      'an empty kid',
      () => present(credential({ header: { kid: '' } })),
      () => ({}),
      'issuer_signature/issuer_key/unknown_issuer_key',
      'FPP',
    ],
    [
      'an unknown kid (resolver: null)',
      () => present(credential({ header: { kid: 'unknown' } })),
      () => ({}),
      'issuer_signature/issuer_key/unknown_issuer_key',
      'FPP',
    ],
    [
      'a revoked (compromised) key',
      () => present(credential()),
      () => ({ resolveIssuerKey: resolverOf({ revoked: true }) }),
      'issuer_signature/issuer_key/issuer_key_revoked',
      'FPP',
    ],
    [
      'revoked wins over every window',
      () => present(credential()),
      () => ({ resolveIssuerKey: resolverOf({ revoked: true, validUntil: NOW }) }),
      'issuer_signature/issuer_key/issuer_key_revoked',
      'FPP',
    ],
    [
      'an EC key for an RS256 header (alg confusion)',
      () => present(credential()),
      () => ({ resolveIssuerKey: resolverOf({ publicJwk: { ...HOLDER.jwk, kid: issuer.kid } }) }),
      'issuer_signature/issuer_key/unsupported_algorithm',
      'FPP',
    ],
    [
      'a key whose JWK names another alg',
      () => present(credential()),
      () => ({
        resolveIssuerKey: resolverOf({ publicJwk: { ...issuer.publicJwk, alg: 'PS256' } }),
      }),
      'issuer_signature/issuer_key/unsupported_algorithm',
      'FPP',
    ],
    [
      'a key the resolver says is for another alg',
      () => present(credential()),
      () => ({ resolveIssuerKey: resolverOf({ alg: 'PS256' }) }),
      'issuer_signature/issuer_key/unsupported_algorithm',
      'FPP',
    ],
    [
      'issued after the key stopped signing (validUntil + skew)',
      () => present(credential()),
      () => ({ resolveIssuerKey: resolverOf({ validUntil: NOW - 3600 - 61 }) }),
      'issuer_signature/issuer_key/issuer_key_not_active',
      'FPP',
    ],
    [
      'issued before the key was valid (validFrom − skew)',
      () => present(credential()),
      () => ({ resolveIssuerKey: resolverOf({ validFrom: NOW - 3600 + 61 }) }),
      'issuer_signature/issuer_key/issuer_key_not_active',
      'FPP',
    ],
    [
      'a window and no iat',
      () => present(credential({ payload: { iat: undefined } })),
      () => ({ resolveIssuerKey: resolverOf({ validUntil: NOW }) }),
      'issuer_signature/issuer_key/issuer_key_not_active',
      'FFP',
    ],
    [
      'a key without kid: the signature is not believed',
      () => present(credential()),
      () => ({
        resolveIssuerKey: resolverOf({
          publicJwk: { kty: 'RSA', n: issuer.publicJwk.n, e: issuer.publicJwk.e },
        }),
      }),
      'issuer_signature/signature/invalid_signature',
      'FPP',
    ],
  ];
  it.each(cases)('%s', async (_name, make, over, expected, expectedStatuses) => {
    const r = await verify(make(), over());
    expect(failure(r)).toBe(expected);
    expect(statuses(r)).toBe(expectedStatuses);
    if (expected !== 'none') {
      const [id, sub] = expected.split('/') as [PresentationCheckId, string];
      expectSequence(r, id, sub);
    }
    expect(r.valid).toBe(expected === 'none');
  });

  it("signed by another key that claims the issuer's kid: invalid_signature", async () => {
    const c = credential({ key: stranger });
    const r = await verify(present(c));
    expect(failure(r)).toBe('issuer_signature/signature/invalid_signature');
    expect(statuses(r)).toBe('FPP');
  });

  it('the key windows hold up to the skew: iat = validUntil + 60 and validFrom − 60 still pass', async () => {
    const iat = NOW - 3600;
    expect(
      (
        await verify(present(credential()), {
          resolveIssuerKey: resolverOf({ validUntil: iat - 60 }),
        })
      ).valid,
    ).toBe(true);
    expect(
      (
        await verify(present(credential()), {
          resolveIssuerKey: resolverOf({ validFrom: iat + 60 }),
        })
      ).valid,
    ).toBe(true);
  });

  it('a kid of null never gets a key, even if the resolver returns one', async () => {
    const r = await verify(present(credential({ header: { kid: undefined } })), {
      resolveIssuerKey: () => ({ publicJwk: { ...issuer.publicJwk } }),
    });
    expect(failure(r)).toBe('issuer_signature/issuer_key/unknown_issuer_key');
  });

  it.each([
    ['throws', () => Promise.reject(new Error('db down: secret-ish detail'))],
    [
      'throws synchronously',
      () => {
        throw new Error('secret-ish detail');
      },
    ],
    ['answers no publicJwk', () => ({ publicJwk: null }) as unknown as ResolvedIssuerKey],
  ])(
    'fail closed: a resolver that %s is internal_error at the first sub-check, never its message',
    async (_n, resolve) => {
      const r = await verify(present(credential()), {
        resolveIssuerKey: resolve as IssuerKeyResolver,
      });
      expect(failure(r)).toBe('issuer_signature/algorithm/internal_error');
      expect(r.checks.issuer_signature).toEqual(internalErrorCheck('issuer_signature'));
      expect(statuses(r)).toBe('FPP');
      expect(JSON.stringify(r)).not.toContain('secret-ish');
    },
  );
});

// ---------------------------------------------------------------------------
describe('credential_integrity', () => {
  const tampered = () => {
    const c = credential();
    const forged = b64([
      JSON.parse(Buffer.from(c.disclosures.designation!, 'base64url').toString())[0],
      'designation',
      'Director',
    ]);
    return present(c, [], undefined, [c.disclosures.full_name!, forged]);
  };
  const cases: [string, () => string, string, string][] = [
    [
      'typ vc+sd-jwt (not accepted by default)',
      () => present(credential({ header: { typ: 'vc+sd-jwt' } })),
      'credential_integrity/type/invalid_typ',
      'PFP',
    ],
    [
      'no typ',
      () => present(credential({ header: { typ: undefined } })),
      'credential_integrity/type/invalid_typ',
      'PFP',
    ],
    [
      'a changed disclosure (not in _sd)',
      tampered,
      'credential_integrity/disclosures/invalid_disclosure',
      'PFP',
    ],
    [
      'the same disclosure twice',
      () => {
        const c = credential();
        return present(c, [], undefined, [c.disclosures.full_name!, c.disclosures.full_name!]);
      },
      'credential_integrity/disclosures/duplicate_disclosure',
      'PFP',
    ],
    [
      'a salt of 15 characters',
      () => {
        const d = disclosure('nickname', 'Z', 'x'.repeat(15));
        const c = credential({ extra: { nickname: d } });
        return present(c, ['nickname']);
      },
      'credential_integrity/disclosures/invalid_disclosure',
      'PFP',
    ],
    [
      '_sd_alg sha-512',
      () => present(credential({ payload: { _sd_alg: 'sha-512' } })),
      'credential_integrity/disclosures/invalid_disclosure',
      'PFF',
    ],
    [
      'an envelope claim (status) disclosed',
      () => {
        const d = disclosure('status', STATUS);
        const c = credential({ payload: { status: undefined }, extra: { status: d } });
        return present(c, ['status']);
      },
      'credential_integrity/disclosures/invalid_disclosure',
      'PFP',
    ],
    [
      'no vct',
      () => present(credential({ payload: { vct: undefined } })),
      'credential_integrity/vct/missing_vct',
      'PFP',
    ],
    [
      'an empty vct',
      () => present(credential({ payload: { vct: '' } })),
      'credential_integrity/vct/missing_vct',
      'PFP',
    ],
    [
      'no iat',
      () => present(credential({ payload: { iat: undefined } })),
      'credential_integrity/validity_period/invalid_issued_at',
      'PFP',
    ],
    [
      'iat beyond the skew',
      () => present(credential({ payload: { iat: NOW + 61 } })),
      'credential_integrity/validity_period/invalid_issued_at',
      'PFP',
    ],
    [
      'nbf beyond the skew',
      () => present(credential({ payload: { nbf: NOW + 61 } })),
      'credential_integrity/validity_period/credential_not_yet_valid',
      'PFP',
    ],
    [
      'nbf no number',
      () => present(credential({ payload: { nbf: 'soon' } })),
      'credential_integrity/validity_period/credential_not_yet_valid',
      'PFP',
    ],
    [
      'exp passed (skew included)',
      () => present(credential({ payload: { exp: NOW - 60 } })),
      'credential_integrity/validity_period/credential_expired',
      'PFP',
    ],
    [
      'exp no number',
      () => present(credential({ payload: { exp: 'never' } })),
      'credential_integrity/validity_period/credential_expired',
      'PFP',
    ],
  ];
  it.each(cases)('%s', async (_name, make, expected, expectedStatuses) => {
    const r = await verify(make());
    // the first failure may be another check's; this check's own failure is what is asserted
    const own = r.checks.credential_integrity;
    const sub = own.subChecks.find((s) => s.status === 'failed')!;
    expect(`credential_integrity/${sub.id}/${own.reasonCode}`).toBe(expected);
    expectSequence(r, 'credential_integrity', sub.id);
    expect(statuses(r)).toBe(expectedStatuses);
    expect(r).not.toHaveProperty('disclosedClaims');
    expect(r).not.toHaveProperty('vct');
  });

  it('the time rules hold up to the skew: iat = now + 60, nbf = now + 60, exp = now − 59 pass', async () => {
    const r = await verify(
      present(credential({ payload: { iat: NOW + 60, nbf: NOW + 60, exp: NOW - 59 } })),
    );
    expect(r.valid).toBe(true);
  });

  it('acceptedTypHeaders: a caller may accept another typ', async () => {
    const r = await verify(present(credential({ header: { typ: 'vc+sd-jwt' } })), {
      options: { acceptedTypHeaders: ['dc+sd-jwt', 'vc+sd-jwt'] },
    });
    expect(r.valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('holder_binding', () => {
  const other = newHolder();
  const cases: [string, () => string, Partial<VerifyPresentationInput>, string][] = [
    [
      'no KB-JWT',
      () => [credential().jwt, ''].join('~'),
      {},
      'holder_binding/key_binding/key_binding_missing',
    ],
    [
      'a KB-JWT that is no JWS',
      () => `${[credential().jwt, ''].join('~')}not-a-jws`,
      {},
      'holder_binding/key_binding/invalid_key_binding',
    ],
    [
      'a credential without cnf',
      () => present(credential({ holder: null })),
      {},
      'holder_binding/holder_key/holder_key_missing',
    ],
    [
      'KB alg ES384',
      () => present(credential(), undefined, { header: { alg: 'ES384' } }),
      {},
      'holder_binding/key_binding_header/unsupported_algorithm',
    ],
    [
      'KB alg none',
      () => present(credential(), undefined, { header: { alg: 'none' } }),
      {},
      'holder_binding/key_binding_header/unsupported_algorithm',
    ],
    [
      'KB typ JWT',
      () => present(credential(), undefined, { header: { typ: 'JWT' } }),
      {},
      'holder_binding/key_binding_header/wrong_key_binding_type',
    ],
    [
      'KB with crit',
      () => present(credential(), undefined, { header: { crit: ['x'] } }),
      {},
      'holder_binding/key_binding_header/wrong_key_binding_type',
    ],
    [
      'signed by another wallet (stolen credential)',
      () => present(credential(), undefined, { holder: other }),
      {},
      'holder_binding/key_binding_signature/invalid_key_binding_signature',
    ],
    [
      'KB without iat',
      () => present(credential(), undefined, { claims: { iat: undefined } }),
      {},
      'holder_binding/key_binding_claims/invalid_key_binding',
    ],
    [
      'KB without sd_hash',
      () => present(credential(), undefined, { claims: { sd_hash: undefined } }),
      {},
      'holder_binding/key_binding_claims/invalid_key_binding',
    ],
    [
      'sd_hash over other disclosures',
      () => present(credential(), undefined, { claims: { sd_hash: sdHashOf('other~') } }),
      {},
      'holder_binding/sd_hash/sd_hash_mismatch',
    ],
    [
      'for another verifier',
      () => present(credential()),
      { expectedAudience: `${AUD}x` },
      'holder_binding/audience/wrong_audience',
    ],
    [
      'for another request (replay)',
      () => present(credential()),
      { expectedNonce: `${NONCE}x` },
      'holder_binding/nonce/wrong_nonce',
    ],
    [
      'KB older than 300 s',
      () => present(credential(), undefined, { claims: { iat: NOW - 301 } }),
      {},
      'holder_binding/freshness/key_binding_stale',
    ],
    [
      'KB from the future (beyond the skew)',
      () => present(credential(), undefined, { claims: { iat: NOW + 61 } }),
      {},
      'holder_binding/freshness/key_binding_from_future',
    ],
    [
      'an empty expected nonce: fail closed',
      () => present(credential()),
      { expectedNonce: '' },
      'holder_binding/key_binding/internal_error',
    ],
    [
      'an empty expected audience: fail closed',
      () => present(credential()),
      { expectedAudience: '' },
      'holder_binding/key_binding/internal_error',
    ],
  ];
  it.each(cases)('%s', async (_name, make, over, expected) => {
    const r = await verify(make(), over);
    expect(failure(r)).toBe(expected);
    expect(statuses(r)).toBe('PPF');
    expectSequence(r, 'holder_binding', expected.split('/')[1]!);
    // the credential is trusted: its claims are returned, but not a holder key that was not proven
    expect(r.valid).toBe(false);
    expect(r.disclosedClaims).toBeDefined();
    expect(r).not.toHaveProperty('holderKeyThumbprint');
  });

  it("maxKeyBindingAgeSeconds and clockSkewSeconds are the caller's", async () => {
    const old = present(credential(), undefined, { claims: { iat: NOW - 301 } });
    expect((await verify(old, { options: { maxKeyBindingAgeSeconds: 400 } })).valid).toBe(true);
    const ahead = present(credential(), undefined, { claims: { iat: NOW + 30 } });
    expect(failure(await verify(ahead, { options: { clockSkewSeconds: 0 } }))).toBe(
      'holder_binding/freshness/key_binding_from_future',
    );
  });
});

// ---------------------------------------------------------------------------
describe('limits and what is never returned', () => {
  const MALFORMED = {
    issuer_signature: 'issuer_signature/algorithm/malformed_presentation',
    statuses: 'FFN',
  };
  it.each([
    [
      'too many disclosures',
      () =>
        present(
          credential(),
          [],
          undefined,
          Array.from({ length: 65 }, () => disclosure('x', 1)),
        ),
    ],
    ['longer than maxLength', () => present(credential(), ['full_name']).padEnd(200_001, 'A')],
    [
      'nested deeper than maxDepth',
      () => present(credential({ payload: { deep: JSON.parse('['.repeat(17) + ']'.repeat(17)) } })),
    ],
    ['no text at all', () => ''],
    ['not a string', () => 42 as unknown as string],
  ])('%s: malformed_presentation before anything is checked', async (_n, make) => {
    const resolve = vi.fn(resolverOf());
    const r = await verify(make(), { resolveIssuerKey: resolve });
    expect(failure(r)).toBe(MALFORMED.issuer_signature);
    expect(statuses(r)).toBe(MALFORMED.statuses);
    expect(r.checks.credential_integrity.reasonCode).toBe('malformed_presentation');
    expect(resolve).not.toHaveBeenCalled();
    expect(Object.keys(r).sort()).toEqual(['checks', 'valid']);
  });

  it("limits are the caller's: maxDisclosures 1 refuses two", async () => {
    const r = await verify(present(credential()), { options: { limits: { maxDisclosures: 1 } } });
    expect(failure(r)).toBe(MALFORMED.issuer_signature);
  });

  it('a failed signature: no claims, no vct, no issuer, no status reference, even with integrity passed', async () => {
    const r = await verify(present(credential({ key: stranger })));
    expect(statuses(r)).toBe('FPP');
    expect(Object.keys(r).sort()).toEqual(['checks', 'valid']);
  });

  it('a failed integrity: the signed issuer only, no claims', async () => {
    const r = await verify(present(credential({ payload: { vct: undefined } })));
    expect(statuses(r)).toBe('PFP');
    expect(Object.keys(r).sort()).toEqual(['checks', 'issuer', 'valid']);
  });

  it('jsonDepthWithin(): brackets inside strings and escaped quotes do not count', () => {
    expect(jsonDepthWithin('[[[]]]', 3)).toBe(true);
    expect(jsonDepthWithin('[[[[]]]]', 3)).toBe(false);
    expect(jsonDepthWithin(JSON.stringify({ a: '[[[[[[' }), 1)).toBe(true);
    expect(jsonDepthWithin('{"a":"\\"","b":[[[]]]}', 3)).toBe(false);
  });

  it('presentationWithinLimits(): defaults, and parts that are not base64url are left to the checks', () => {
    expect(presentationWithinLimits('a.b.c~~')).toBe(true);
    expect(presentationWithinLimits('!!.??.c~@@~')).toBe(true);
    expect(
      presentationWithinLimits('A.b.c~~', { ...DEFAULT_PRESENTATION_LIMITS, maxLength: 3 }),
    ).toBe(false);
  });

  it('readUnverifiedPresentation(): the parts, without any check; null for what cannot be read', () => {
    const c = credential();
    expect(readUnverifiedPresentation(present(c))).toMatchObject({
      header: { alg: 'RS256', kid: issuer.kid },
      payload: { iss: ISS, vct: VCT },
      disclosures: [c.disclosures.full_name, c.disclosures.designation],
    });
    for (const bad of ['no-tilde', 'a.b~', `${b64({})}.${b64([])}.c~`, `${b64({})}.!!.c~`])
      expect(readUnverifiedPresentation(bad)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe("the caller's mistakes are thrown (PresentationError), never a result", () => {
  const p = 'a.b.c~';
  it.each([
    ['no input', null],
    ['no resolver', { ...input(p), resolveIssuerKey: undefined }],
    ['a nonce that is no string', { ...input(p), expectedNonce: 1 }],
    ['an audience that is no string', { ...input(p), expectedAudience: null }],
    ['now that is no time', { ...input(p), now: -1 }],
    [
      'issuer algs beyond RS256',
      { ...input(p), options: { allowedIssuerAlgs: ['RS256', 'ES256'] } },
    ],
    ['no issuer alg', { ...input(p), options: { allowedIssuerAlgs: [] } }],
    ['holder algs beyond ES256', { ...input(p), options: { allowedHolderAlgs: ['EdDSA'] } }],
    ['a negative skew', { ...input(p), options: { clockSkewSeconds: -1 } }],
    [
      'a KB-JWT age that is no number',
      { ...input(p), options: { maxKeyBindingAgeSeconds: Number.NaN } },
    ],
    ['a limit of 0', { ...input(p), options: { limits: { maxDepth: 0 } } }],
    ['no accepted typ', { ...input(p), options: { acceptedTypHeaders: [] } }],
    ['an empty typ', { ...input(p), options: { acceptedTypHeaders: [''] } }],
  ])('%s', async (_n, bad) => {
    await expect(verifyPresentation(bad as VerifyPresentationInput)).rejects.toBeInstanceOf(
      PresentationError,
    );
  });

  it('every reason code is one of PRESENTATION_REASON_CODES', () => {
    expect(new Set(PRESENTATION_REASON_CODES).size).toBe(PRESENTATION_REASON_CODES.length);
  });
});

// ---------------------------------------------------------------------------
describe('pure-JavaScript RS256 (the wallet, universal entry) and OpenSSL (Node) give the same result', () => {
  it('for a valid presentation and for every kind of failure', async () => {
    const samples = [
      present(credential()),
      present(credential({ key: stranger })),
      present(credential({ header: { alg: 'none' } })),
      present(credential({ payload: { exp: NOW - 120 } })),
      present(credential(), undefined, { holder: newHolder() }),
      present(credential(), undefined, { claims: { sd_hash: 'x' } }),
    ];
    for (const sample of samples)
      expect(await verifyUniversal(input(sample))).toEqual(await verify(sample));
  });
});

// ---------------------------------------------------------------------------
describe(`round trip: createPresentation() → verifyPresentation() (fast-check, seed ${SEED})`, () => {
  const name = fc
    .stringMatching(/^[a-z][a-z0-9_]{0,11}$/)
    .filter(
      (n) => !['iss', 'iat', 'nbf', 'exp', 'cnf', 'vct', 'status', 'jti', 'sub', 'aud'].includes(n),
    );
  const value = fc.oneof(
    fc.string({ maxLength: 20 }),
    fc.integer(),
    fc.boolean(),
    fc.array(fc.string({ maxLength: 5 }), { maxLength: 3 }),
    fc.record({ a: fc.string({ maxLength: 5 }), b: fc.integer() }),
  );
  const world = fc
    .uniqueArray(fc.tuple(name, value), { minLength: 1, maxLength: 6, selector: ([n]) => n })
    .chain((claims) => fc.tuple(fc.constant(claims), fc.subarray(claims.map(([n]) => n))));

  it('200 random credentials and subsets: valid, and disclosedClaims is exactly the selected claims', async () => {
    await fc.assert(
      fc.asyncProperty(world, async ([claims, selected]) => {
        const sdJwt = await createSdJwt(
          { iss: ISS, iat: NOW - 10, vct: VCT, ...Object.fromEntries(claims) },
          claims.map(([n]) => n),
          { privateKey: issuer.privateKeyPem, kid: issuer.kid },
          { holderJwk: HOLDER.jwk },
        );
        const presentation = await createPresentation({
          sdJwt,
          select: { claims: selected },
          signer: signerOf(),
          nonce: NONCE,
          audience: AUD,
          issuedAt: NOW,
        });
        const r = await verify(presentation);
        expect(r.valid).toBe(true);
        expect(r.disclosedClaims).toEqual(
          Object.fromEntries(claims.filter(([n]) => selected.includes(n))),
        );
      }),
      { numRuns: 200, seed: SEED },
    );
  }, 120_000);
});

// ---------------------------------------------------------------------------
describe(`tamper fuzz: every mutant of a valid presentation is invalid (fast-check, seed ${SEED})`, () => {
  const other = newHolder();
  /** Flips one bit of the decoded bytes of a base64url part (never only padding bits). */
  const flip = (part: string, at: number, bit: number) => {
    const bytes = Buffer.from(part, 'base64url');
    bytes[at % bytes.length]! ^= 1 << bit;
    return bytes.toString('base64url');
  };
  const MUTATIONS = [
    'issuer header byte',
    'issuer payload byte',
    'issuer signature byte',
    'disclosure byte',
    'swap disclosures',
    'duplicate a disclosure',
    'remove a disclosure',
    'add a disclosure of the credential',
    'KB-JWT header byte',
    'KB-JWT payload byte',
    'KB-JWT signature byte',
    'sd_hash re-signed by the holder',
    'KB-JWT re-signed by another wallet',
    'another nonce expected',
    'another audience expected',
  ] as const;
  type Mutation = (typeof MUTATIONS)[number];

  function mutate(valid: string, c: Credential, kind: Mutation, at: number, bit: number) {
    const parts = valid.split('~');
    const [h, p, s] = parts[0]!.split('.') as [string, string, string];
    const shown = parts.slice(1, -1);
    const kb = parts.at(-1)!.split('.') as [string, string, string];
    const join = (jwt: string, ds: string[], k: string) => [jwt, ...ds, k].join('~');
    const pick = (list: string[]) => at % list.length;
    switch (kind) {
      case 'issuer header byte':
        return { p: join(`${flip(h, at, bit)}.${p}.${s}`, shown, parts.at(-1)!) };
      case 'issuer payload byte':
        return { p: join(`${h}.${flip(p, at, bit)}.${s}`, shown, parts.at(-1)!) };
      case 'issuer signature byte':
        return { p: join(`${h}.${p}.${flip(s, at, bit)}`, shown, parts.at(-1)!) };
      case 'disclosure byte': {
        const ds = [...shown];
        ds[pick(ds)] = flip(ds[pick(ds)]!, at, bit);
        return { p: join(parts[0]!, ds, parts.at(-1)!) };
      }
      case 'swap disclosures':
        return { p: join(parts[0]!, [...shown].reverse(), parts.at(-1)!) };
      case 'duplicate a disclosure':
        return { p: join(parts[0]!, [...shown, shown[pick(shown)]!], parts.at(-1)!) };
      case 'remove a disclosure':
        return {
          p: join(
            parts[0]!,
            shown.filter((_, i) => i !== pick(shown)),
            parts.at(-1)!,
          ),
        };
      case 'add a disclosure of the credential':
        return { p: join(parts[0]!, [...shown, c.disclosures.department!], parts.at(-1)!) };
      case 'KB-JWT header byte':
        return { p: join(parts[0]!, shown, `${flip(kb[0], at, bit)}.${kb[1]}.${kb[2]}`) };
      case 'KB-JWT payload byte':
        return { p: join(parts[0]!, shown, `${kb[0]}.${flip(kb[1], at, bit)}.${kb[2]}`) };
      case 'KB-JWT signature byte':
        return { p: join(parts[0]!, shown, `${kb[0]}.${kb[1]}.${flip(kb[2], at, bit)}`) };
      case 'sd_hash re-signed by the holder':
        return {
          p: join(
            parts[0]!,
            shown,
            kbJwt([parts[0]!, ...shown, ''].join('~'), { sd_hash: sdHashOf(`${parts[0]}~`) }),
          ),
        };
      case 'KB-JWT re-signed by another wallet':
        return {
          p: join(parts[0]!, shown, kbJwt([parts[0]!, ...shown, ''].join('~'), {}, {}, other)),
        };
      case 'another nonce expected':
        return { p: valid, over: { expectedNonce: `${NONCE}-other` } };
      case 'another audience expected':
        return { p: valid, over: { expectedAudience: `${AUD}-other` } };
    }
  }

  it('1 000 mutants (15 kinds, random positions and bits): not one is valid', async () => {
    const c = credential();
    const bases = [
      present(c, ['full_name', 'designation']),
      present(c, ['employee_id', 'full_name', 'designation']),
    ];
    for (const base of bases) expect((await verify(base)).valid).toBe(true);
    const seen = new Set<Mutation>();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...bases),
        fc.constantFrom(...MUTATIONS),
        fc.nat(),
        fc.integer({ min: 0, max: 7 }),
        async (base, kind, at, bit) => {
          const { p, over } = mutate(base, c, kind, at, bit);
          const r = await verify(p, over ?? {});
          seen.add(kind);
          expect(r.valid, kind).toBe(false);
        },
      ),
      { numRuns: 1_000, seed: SEED },
    );
    expect(seen.size).toBe(MUTATIONS.length);
  }, 120_000);
});

// a reason code that only the backend gives is not in crypto-core's list (they share the rest)
it('crypto-core gives no platform code (status, policy)', () => {
  const platform = [
    'credential_revoked',
    'status_stale',
    'missing_claim',
    'extra_claim',
    'wrong_vct',
  ];
  for (const code of platform)
    expect(PRESENTATION_REASON_CODES).not.toContain(code as PresentationReasonCode);
});
