/**
 * verifyPresentationForSession() (Decision 043, docs/verification/presentation-verification.md): the five checks, their sub-checks
 * and reason codes, the dependency and fail-closed rules, and computeOutcome(). Real fixtures from crypto-core (RS256
 * issuer keys, ES256 holder keys, SD-JWTs, presentations, key-binding JWTs); the lookups are injected. Every rejected
 * case asserts which check failed and the statuses of the other four.
 */
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  findTemplate,
  toDcqlQuery,
  type VerificationTemplate,
} from '@univault/claims-validation/templates';
import {
  bytesToBase64Url,
  computeEcJwkThumbprint,
  createSdJwt,
  generateIssuerKeys,
  type IssuerKeyPair,
} from '@univault/crypto-core/node';
import { beforeAll, describe, expect, it } from 'vitest';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import { forgeKeyBindingJwt, presentClaims, withoutKb } from './presentations.js';
import {
  CHECK_IDS,
  computeOutcome,
  REASON_CODES,
  STATUS_LOOKUP_TIMEOUT_MS,
  STATUS_MAX_AGE_SECONDS,
  SUB_CHECKS,
  verifyPresentationForSession,
  type CheckStatus,
  type LookedUpStatus,
  type PresentationContext,
  type PresentationDeps,
  type PresentationVerification,
  type StatusLookup,
  type StatusSource,
} from '../src/services/presentation-verification.js';

const BASE = 'https://univault.example';
const CLIENT_ID = `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`;
const NONCE = 'session-nonce-0123456789abcdefghijklmnop';
const NOW = new Date('2026-12-02T08:00:00.000Z');
const NOW_S = NOW.getTime() / 1000;
const DAY = 86_400;
const EMPLOYMENT_VCT = 'urn:univault:vct:EmploymentCredential:1';
const KYC_VCT = 'urn:univault:vct:KYCCredential:1';
const CREDENTIAL_ID = '6f1c1c55-2c4a-4f57-9a43-0f0d9a4f0001';

const employee = (
  JSON.parse(
    readFileSync(new URL('./fixtures/seed-data/employees.json', import.meta.url), 'utf8'),
  ) as { records: { claims: Record<string, unknown> }[] }
).records[0]!.claims;
const customer = (
  JSON.parse(
    readFileSync(new URL('./fixtures/seed-data/customers.json', import.meta.url), 'utf8'),
  ) as { records: { claims: Record<string, unknown> }[] }
).records[0]!.claims;

interface Holder {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  sign: (data: Uint8Array) => Uint8Array;
}
function newHolder(): Holder {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return {
    jwk: { kty: 'EC', crv: 'P-256', x, y },
    sign: (data) =>
      new Uint8Array(
        sign('sha256', data, { key: privateKey as KeyObject, dsaEncoding: 'ieee-p1363' }),
      ),
  };
}

let employer: IssuerKeyPair;
let bank: IssuerKeyPair;
let other: IssuerKeyPair;
const holder = newHolder();
const stranger = newHolder();
beforeAll(async () => {
  [employer, bank, other] = await Promise.all([
    generateIssuerKeys(),
    generateIssuerKeys(),
    generateIssuerKeys(),
  ]);
});

const template = (id: string) => findTemplate(id)!;
const EMPLOYMENT = () => template('employment-verification');
const KYC = () => template('kyc-verification');
const AGE = () => template('age-verification');

function deps(overrides: Partial<PresentationDeps> & { statuses?: LookedUpStatus } = {}) {
  const { statuses = 'valid', ...rest } = overrides;
  const calls: string[] = [];
  const value: PresentationDeps = {
    publicBaseUrl: BASE,
    findIssuer: async (id) => (['employer-a', 'bank-a'].includes(id) ? { id } : null),
    findIssuerKey: async (issuerId, kid) => {
      const key = issuerId === 'employer-a' ? employer : issuerId === 'bank-a' ? bank : null;
      return key && key.kid === kid
        ? { jwk: key.publicJwk, activeUntil: null, compromised: false }
        : null;
    },
    lookupStatus: async (issuerId, credentialId, at) => {
      calls.push(`${issuerId}/${credentialId}`);
      return { status: statuses, source: 'live', checkedAt: at };
    },
    ...rest,
  };
  return { value, calls };
}

const context = (t: VerificationTemplate, over: Partial<PresentationContext> = {}) => ({
  template: t,
  clientId: CLIENT_ID,
  nonceHash: hashBase64Url(NONCE),
  now: NOW,
  ...over,
});

interface CredentialOptions {
  issuer?: 'employer-a' | 'bank-a' | string;
  /** The key that signs (default: the issuer's). */
  signingKey?: IssuerKeyPair;
  /** The kid in the header (default: the signing key's). */
  kid?: string;
  claims?: Record<string, unknown>;
  envelope?: Record<string, unknown>;
  disclosable?: string[];
  typ?: string;
  holderJwk?: Holder['jwk'] | null;
}

async function credential(kind: 'employment' | 'kyc', options: CredentialOptions = {}) {
  const issuerId = options.issuer ?? (kind === 'employment' ? 'employer-a' : 'bank-a');
  const key = options.signingKey ?? (kind === 'employment' ? employer : bank);
  const claims = options.claims ?? (kind === 'employment' ? employee : customer);
  return createSdJwt(
    {
      iss: `${BASE}/api/v1/issuers/${issuerId}`,
      vct: kind === 'employment' ? EMPLOYMENT_VCT : KYC_VCT,
      iat: NOW_S - DAY,
      exp: NOW_S + 365 * DAY,
      jti: CREDENTIAL_ID,
      ...options.envelope,
      ...claims,
    },
    options.disclosable ?? Object.keys(claims),
    { kid: options.kid ?? key.kid, privateKey: key.privateKeyPem },
    {
      holderJwk: options.holderJwk === undefined ? holder.jwk : options.holderJwk,
      ...(options.typ ? { typ: options.typ } : {}),
    },
  );
}

interface PresentOptions {
  aud?: string;
  nonce?: string;
  iat?: number;
  /** ATTACK: the KB-JWT is signed by this key instead of cnf.jwk's (forged: createPresentation() refuses). */
  signer?: Holder;
  /** ATTACK: the KB-JWT is made over this presentation instead (sd_hash; forged). */
  kbOver?: string;
  noKb?: boolean;
}
/** createPresentation() (Decision 065), as the wallet makes it; the attacks of PresentOptions are forged. */
async function present(sdJwt: string, names: string[], options: PresentOptions = {}) {
  const to = {
    audience: options.aud ?? CLIENT_ID,
    nonce: options.nonce ?? NONCE,
    issuedAt: options.iat ?? NOW_S - 5,
  };
  const made = await presentClaims(sdJwt, names, holder, to);
  if (options.noKb) return withoutKb(made);
  if (!options.signer && options.kbOver === undefined) return made;
  const shown = withoutKb(made);
  return (
    shown +
    forgeKeyBindingJwt(options.kbOver ?? shown, (options.signer ?? holder).sign, {
      aud: to.audience,
      nonce: to.nonce,
      iat: to.issuedAt,
    })
  );
}
/** ATTACKS: a KB-JWT of the holder over any text (createPresentation() refuses such a presentation). */
const forgedKb = (presentation: string, iat = NOW_S) =>
  forgeKeyBindingJwt(presentation, holder.sign, { aud: CLIENT_ID, nonce: NONCE, iat });
/** createPresentation() without its KB-JWT. */
const shownOf = async (sdJwt: string, names: string[]) => withoutKb(await present(sdJwt, names));

const vp = (queryId: string, ...presentations: string[]) =>
  JSON.stringify({ [queryId]: presentations });
const statuses = (result: PresentationVerification): CheckStatus[] =>
  result.checks.map((c) => c.status);
const reasonOf = (result: PresentationVerification, id: string) =>
  result.checks.find((c) => c.id === id)!.reasonCode;

/** A happy employment presentation: names asked for by the template. */
const employmentNames = ['full_name', 'employee_id', 'designation'];
const kycNames = [
  'full_name',
  'id_document_type',
  'id_document_number',
  'date_of_birth',
  'nationality',
  'permanent_address',
];

const P = 'passed' as const;
const F = 'failed' as const;
const N = 'not_checked' as const;

// ---------------------------------------------------------------------------
describe('accepted: every check passed, per template', () => {
  it('employment: the template’s claims, the type and the issuer', async () => {
    const token = await present(await credential('employment'), employmentNames);
    const { value, calls } = deps();
    const result = await verifyPresentationForSession(
      vp('employment-verification', token),
      context(EMPLOYMENT()),
      value,
    );
    expect(result).toEqual({
      outcome: 'accepted',
      checks: expect.any(Array),
      disclosedClaims: {
        full_name: employee.full_name,
        employee_id: employee.employee_id,
        designation: employee.designation,
      },
      credentialType: EMPLOYMENT_VCT,
      issuerOrgId: 'employer-a',
      firstFailureCode: null,
      status: {
        result: 'active',
        source: 'live',
        checkedAt: NOW,
        ageSeconds: 0,
        maxAgeSeconds: STATUS_MAX_AGE_SECONDS,
      },
    });
    expect(statuses(result)).toEqual([P, P, P, P, P]);
    for (const check of result.checks) {
      expect(check.reasonCode).toBeNull();
      expect(check.subChecks.map((s) => s.id)).toEqual([...SUB_CHECKS[check.id]]);
      expect(check.subChecks.every((s) => s.status === 'passed')).toBe(true);
    }
    expect(calls).toEqual([`employer-a/${CREDENTIAL_ID}`]);
  });

  it('KYC: all six claims', async () => {
    const token = await present(await credential('kyc'), kycNames);
    const result = await verifyPresentationForSession(
      vp('kyc-verification', token),
      context(KYC()),
      deps().value,
    );
    expect(result.outcome).toBe('accepted');
    expect(Object.keys(result.disclosedClaims!).sort()).toEqual([...kycNames].sort());
    expect(result.disclosedClaims!.date_of_birth).toBe(customer.date_of_birth);
  });

  it('age: age_over_18 = true, and nothing else', async () => {
    const token = await present(await credential('kyc'), ['age_over_18']);
    const result = await verifyPresentationForSession(
      vp('age-verification', token),
      context(AGE()),
      deps().value,
    );
    expect(result.outcome).toBe('accepted');
    expect(result.disclosedClaims).toEqual({ age_over_18: true });
    expect(result.credentialType).toBe(KYC_VCT);
  });
});

// ---------------------------------------------------------------------------
describe('issuer_signature', () => {
  it('signed by another key under the issuer’s kid: invalid_signature; the claims are not trusted', async () => {
    const forged = await credential('employment', { signingKey: other, kid: employer.kid });
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(forged, employmentNames)),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([F, P, P, P, N]);
    expect(result).toMatchObject({
      outcome: 'rejected',
      firstFailureCode: 'invalid_signature',
      disclosedClaims: null,
      credentialType: null,
      issuerOrgId: 'employer-a',
    });
    expect(result.checks[0]!.subChecks.map((s) => s.status)).toEqual([P, P, P, F]);
  });

  it('a kid the issuer never published: unknown_issuer_key', async () => {
    const result = await verifyPresentationForSession(
      vp(
        'employment-verification',
        await present(await credential('employment', { signingKey: other }), employmentNames),
      ),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([F, P, P, P, N]);
    expect(reasonOf(result, 'issuer_signature')).toBe('unknown_issuer_key');
  });

  it.each([
    ['an issuer UniVault does not know', `${BASE}/api/v1/issuers/stranger`],
    [
      'an organisation that may not issue (not in the issuers view)',
      `${BASE}/api/v1/issuers/agency-a`,
    ],
    ['another platform', 'https://elsewhere.example/api/v1/issuers/employer-a'],
    ['an iss with a path below the issuer', `${BASE}/api/v1/issuers/employer-a/x`],
  ])('%s: unknown_issuer; status not checked (nobody to ask)', async (_label, iss) => {
    const sdJwt = await credential('employment', { envelope: { iss } });
    const { value, calls } = deps();
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(sdJwt, employmentNames)),
      context(EMPLOYMENT()),
      value,
    );
    expect(statuses(result)).toEqual([F, P, P, N, N]);
    expect(result).toMatchObject({ firstFailureCode: 'unknown_issuer', issuerOrgId: null });
    expect(calls).toEqual([]);
  });

  it.each(['HS256', 'none', 'ES256', undefined])(
    'alg %s is not on the allow-list: unsupported_algorithm',
    async (alg) => {
      const sdJwt = await credential('employment');
      const [jwt, ...rest] = sdJwt.split('~');
      const [, payload, signature] = jwt!.split('.');
      const header = bytesToBase64Url(
        new TextEncoder().encode(JSON.stringify({ alg, typ: 'dc+sd-jwt', kid: employer.kid })),
      );
      const tampered = [`${header}.${payload}.${signature}`, ...rest].join('~');
      const result = await verifyPresentationForSession(
        vp('employment-verification', await present(tampered, employmentNames)),
        context(EMPLOYMENT()),
        deps().value,
      );
      expect(statuses(result)).toEqual([F, P, P, P, N]);
      expect(reasonOf(result, 'issuer_signature')).toBe('unsupported_algorithm');
    },
  );
});

// ---------------------------------------------------------------------------
describe('credential_integrity', () => {
  /** Re-encodes one disclosure with another value: its digest is no longer in _sd. */
  const modify = (token: string, name: string, value: unknown) =>
    token
      .split('~')
      .map((part, index) => {
        if (index === 0) return part;
        try {
          const decoded = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown[];
          if (Array.isArray(decoded) && decoded[1] === name)
            return Buffer.from(JSON.stringify([decoded[0], name, value])).toString('base64url');
        } catch {
          /* the KB-JWT */
        }
        return part;
      })
      .join('~');

  it('a modified disclosure: invalid_disclosure, and the KB-JWT no longer covers the presentation', async () => {
    const token = await present(await credential('employment'), employmentNames);
    const result = await verifyPresentationForSession(
      vp('employment-verification', modify(token, 'designation', 'Chief Executive')),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, F, F, P, N]);
    expect(reasonOf(result, 'credential_integrity')).toBe('invalid_disclosure');
    expect(reasonOf(result, 'holder_binding')).toBe('sd_hash_mismatch');
    expect(result.firstFailureCode).toBe('invalid_disclosure');
  });

  it('a disclosure of another credential added (and signed over by the holder): invalid_disclosure', async () => {
    const mine = await shownOf(await credential('employment'), employmentNames);
    const foreign = (await shownOf(await credential('employment'), ['nic_number'])).split('~')[1]!;
    const presentation = `${mine}${foreign}~`;
    const kb = forgedKb(presentation);
    const result = await verifyPresentationForSession(
      vp('employment-verification', presentation + kb),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, F, P, P, N]);
    expect(reasonOf(result, 'credential_integrity')).toBe('invalid_disclosure');
  });

  it('the same disclosure twice: duplicate_disclosure', async () => {
    const presentation = await shownOf(await credential('employment'), employmentNames);
    const parts = presentation.split('~');
    const doubled = [...parts.slice(0, -1), parts[1]!, ''].join('~');
    const kb = forgedKb(doubled);
    const result = await verifyPresentationForSession(
      vp('employment-verification', doubled + kb),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, F, P, P, N]);
    expect(reasonOf(result, 'credential_integrity')).toBe('duplicate_disclosure');
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['expired more than 60 s ago', { exp: NOW_S - 61 }, 'credential_expired'],
    ['an exp that is no number', { exp: 'soon' }, 'credential_expired'],
    [
      'not valid before a time more than 60 s ahead',
      { nbf: NOW_S + 61 },
      'credential_not_yet_valid',
    ],
    ['an nbf that is no number', { nbf: 'now' }, 'credential_not_yet_valid'],
    ['issued more than 60 s in the future', { iat: NOW_S + 61 }, 'invalid_issued_at'],
    ['without iat', { iat: undefined }, 'invalid_issued_at'],
    ['without vct', { vct: undefined }, 'missing_vct'],
  ])('%s: %s', async (_label, envelope, reason) => {
    const sdJwt = await credential('employment', { envelope });
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(sdJwt, employmentNames)),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, F, P, P, N]);
    expect(reasonOf(result, 'credential_integrity')).toBe(reason);
  });

  it('within the 60 s of clock skew: still valid', async () => {
    const sdJwt = await credential('employment', {
      envelope: { exp: NOW_S - 59, nbf: NOW_S + 59, iat: NOW_S + 59 },
    });
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(sdJwt, employmentNames)),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(result.outcome).toBe('accepted');
  });

  it('another typ than dc+sd-jwt (e.g. a status JWT’s key): invalid_typ', async () => {
    const sdJwt = await credential('employment', { typ: 'univault-status+jwt' });
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(sdJwt, employmentNames)),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, F, P, P, N]);
    expect(reasonOf(result, 'credential_integrity')).toBe('invalid_typ');
  });

  it('a presentation that is no SD-JWT: malformed_credential, nothing else can be read', async () => {
    const result = await verifyPresentationForSession(
      vp('employment-verification', 'eyJhbGciOiJSUzI1NiJ9.e30.c2ln'),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([F, F, F, N, N]);
    expect(result.firstFailureCode).toBe('malformed_credential');
    expect(reasonOf(result, 'credential_integrity')).toBe('malformed_credential');
    expect(reasonOf(result, 'holder_binding')).toBe('invalid_key_binding');
  });

  it('an issuer JWT whose header is no JSON: malformed_credential', async () => {
    const sdJwt = await credential('employment');
    const notJson = Buffer.from('not json').toString('base64url');
    const broken = `${notJson}.${sdJwt.slice(sdJwt.indexOf('.') + 1)}`;
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(broken, employmentNames)),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([F, F, P, N, N]);
    expect(result.firstFailureCode).toBe('malformed_credential');
  });

  it('a digest twice in _sd (so one disclosure could count twice): duplicate_disclosure', async () => {
    // crypto-core's createPresentation() refuses such a credential (a wallet never presents one): doubled afterwards
    const presentation = await shownOf(await credential('employment'), employmentNames);
    const [jwt, ...rest] = presentation.split('~');
    const [head, body, signature] = jwt!.split('.');
    const payload = JSON.parse(Buffer.from(body!, 'base64url').toString('utf8')) as {
      _sd: string[];
    };
    payload._sd.push(payload._sd[0]!);
    const doubled = [
      `${head}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${signature}`,
      ...rest,
    ].join('~');
    const kb = forgedKb(doubled, NOW_S - 5);
    const result = await verifyPresentationForSession(
      vp('employment-verification', doubled + kb),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([F, F, P, P, N]);
    expect(reasonOf(result, 'issuer_signature')).toBe('invalid_signature');
    expect(reasonOf(result, 'credential_integrity')).toBe('duplicate_disclosure');
  });

  it.each([
    ['no JSON', 'eyJ.x.y~'],
    ['a list', '["a"]'],
    ['no queries', '{}'],
    ['a query without presentations', '{"employment-verification":[]}'],
    ['a query id that is not one', '{"a b":["x"]}'],
    ['a presentation that is no string', '{"employment-verification":[1]}'],
    ['more than ten presentations', JSON.stringify({ q: Array(11).fill('x~') })],
    ['null', 'null'],
  ])('vp_token: %s → malformed_presentation', async (_label, vpToken) => {
    const result = await verifyPresentationForSession(vpToken, context(EMPLOYMENT()), deps().value);
    expect(statuses(result)).toEqual([F, F, N, N, N]);
    expect(result).toMatchObject({
      outcome: 'rejected',
      firstFailureCode: 'malformed_presentation',
      disclosedClaims: null,
      credentialType: null,
      issuerOrgId: null,
    });
  });
});

// ---------------------------------------------------------------------------
describe('holder_binding', () => {
  const run = async (options: PresentOptions, ctx: Partial<PresentationContext> = {}) =>
    verifyPresentationForSession(
      vp(
        'employment-verification',
        await present(await credential('employment'), employmentNames, options),
      ),
      context(EMPLOYMENT(), ctx),
      deps().value,
    );

  it.each<[string, PresentOptions, Partial<PresentationContext>, string, string]>([
    ['no KB-JWT', { noKb: true }, {}, 'key_binding_missing', 'key_binding'],
    [
      'signed by another key',
      { signer: stranger },
      {},
      'invalid_key_binding_signature',
      'key_binding_signature',
    ],
    [
      'for another verifier',
      { aud: `verifier_attestation:${BASE}/api/v1/verifiers/phone-shop-a` },
      {},
      'wrong_audience',
      'audience',
    ],
    [
      'aud without the client identifier prefix',
      { aud: `${BASE}/api/v1/verifiers/agency-a` },
      {},
      'wrong_audience',
      'audience',
    ],
    ['another nonce', { nonce: 'another-nonce-0123456789abcdefghijk' }, {}, 'wrong_nonce', 'nonce'],
    [
      'a session whose request was never fetched (no nonce)',
      {},
      { nonceHash: null },
      'wrong_nonce',
      'nonce',
    ],
    ['made more than 5 minutes ago', { iat: NOW_S - 301 }, {}, 'key_binding_stale', 'freshness'],
    [
      'made more than 60 s in the future',
      { iat: NOW_S + 61 },
      {},
      'key_binding_from_future',
      'freshness',
    ],
  ])('%s: %s', async (_label, options, ctx, reason, sub) => {
    const result = await run(options, ctx);
    expect(statuses(result)).toEqual([P, P, F, P, P]);
    expect(reasonOf(result, 'holder_binding')).toBe(reason);
    const subs = result.checks[2]!.subChecks;
    const at = subs.findIndex((s) => s.id === sub);
    expect(subs[at]).toEqual({ id: sub, status: 'failed', reasonCode: reason });
    expect(subs.slice(0, at).every((s) => s.status === 'passed')).toBe(true);
    expect(subs.slice(at + 1).every((s) => s.status === 'not_checked')).toBe(true);
    expect(result.firstFailureCode).toBe(reason);
  });

  it('within the limits (5 min old, 60 s ahead): bound', async () => {
    expect((await run({ iat: NOW_S - 300 })).outcome).toBe('accepted');
    expect((await run({ iat: NOW_S + 60 })).outcome).toBe('accepted');
  });

  it('sd_hash over other disclosures than were sent: sd_hash_mismatch', async () => {
    const sdJwt = await credential('employment');
    const other = await shownOf(sdJwt, ['full_name']);
    const result = await run({ kbOver: other });
    expect(statuses(result)).toEqual([P, P, F, P, P]);
    expect(reasonOf(result, 'holder_binding')).toBe('sd_hash_mismatch');
  });

  it('a credential without cnf: holder_key_missing', async () => {
    const sdJwt = await credential('employment', { holderJwk: null });
    // createPresentation() refuses an unbound credential (HOLDER_KEY_MISSING): the disclosures are cut by hand
    const [jwt, ...disclosures] = sdJwt.split('~').slice(0, -1);
    const wanted = new Set(employmentNames);
    const presentation = [
      jwt,
      ...disclosures.filter((d) =>
        wanted.has((JSON.parse(Buffer.from(d, 'base64url').toString()) as string[])[1]!),
      ),
      '',
    ].join('~');
    const result = await verifyPresentationForSession(
      vp('employment-verification', `${presentation}eyJhbGciOiJFUzI1NiJ9.e30.c2ln`),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, F, P, P]);
    expect(reasonOf(result, 'holder_binding')).toBe('holder_key_missing');
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['typ jwt', { typ: 'JWT', alg: 'ES256' }, 'wrong_key_binding_type'],
    ['alg RS256', { typ: 'kb+jwt', alg: 'RS256' }, 'unsupported_algorithm'],
  ])('a KB-JWT with %s: %s', async (_label, header, reason) => {
    const made = await present(await credential('employment'), employmentNames, { iat: NOW_S });
    const presentation = withoutKb(made);
    const kb = made.slice(presentation.length);
    const [, body, signature] = kb.split('.');
    const head = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(header)));
    const result = await verifyPresentationForSession(
      vp('employment-verification', `${presentation}${head}.${body}.${signature}`),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, F, P, P]);
    expect(reasonOf(result, 'holder_binding')).toBe(reason);
  });
});

// ---------------------------------------------------------------------------
describe('holder_binding: holder_key_active (Decision 086)', () => {
  const run = async (d: ReturnType<typeof deps>) =>
    verifyPresentationForSession(
      vp('employment-verification', await present(await credential('employment'), employmentNames)),
      context(EMPLOYMENT()),
      d.value,
    );
  const keyActive = (result: Awaited<ReturnType<typeof run>>) => result.checks[2]!.subChecks.at(-1);

  it('a key the issuer deactivated: failed with holder_key_deactivated, asked with cnf.jwk’s thumbprint', async () => {
    const asked: string[] = [];
    const result = await run(
      deps({
        isHolderKeyDeactivated: async (issuerId, thumbprint) => {
          asked.push(`${issuerId}/${thumbprint}`);
          return true;
        },
      }),
    );
    expect(asked).toEqual([`employer-a/${computeEcJwkThumbprint(holder.jwk)}`]);
    expect(statuses(result)).toEqual([P, P, F, P, P]);
    expect(keyActive(result)).toEqual({
      id: 'holder_key_active',
      status: 'failed',
      reasonCode: 'holder_key_deactivated',
    });
    expect(result).toMatchObject({
      outcome: 'rejected',
      firstFailureCode: 'holder_key_deactivated',
    });
  });

  it('an active key passes; without the lookup no key is deactivated', async () => {
    const active = await run(deps({ isHolderKeyDeactivated: async () => false }));
    expect(active.outcome).toBe('accepted');
    expect(keyActive(active)).toMatchObject({ status: 'passed' });
    const without = await run(deps());
    expect(keyActive(without)).toMatchObject({ status: 'passed' });
  });

  it('a lookup that throws: internal_error (fail closed)', async () => {
    const result = await run(
      deps({
        isHolderKeyDeactivated: async () => {
          throw new Error('database gone');
        },
      }),
    );
    expect(keyActive(result)).toEqual({
      id: 'holder_key_active',
      status: 'failed',
      reasonCode: 'internal_error',
    });
    expect(result.outcome).toBe('rejected');
  });

  it('revoked: not asked at all, so the verifier sees credential_revoked only (Decision 087)', async () => {
    let asked = 0;
    const result = await run(
      deps({
        statuses: 'revoked',
        isHolderKeyDeactivated: async () => {
          asked += 1;
          return true;
        },
      }),
    );
    expect(asked).toBe(0);
    expect(result.firstFailureCode).toBe('credential_revoked');
    expect(JSON.stringify(result)).not.toContain('holder_key_deactivated');
  });

  it('a wrong key binding: crypto-core’s verdict stays, the key is not asked about', async () => {
    let asked = 0;
    const d = deps({
      isHolderKeyDeactivated: async () => {
        asked += 1;
        return true;
      },
    });
    const result = await verifyPresentationForSession(
      vp(
        'employment-verification',
        await present(await credential('employment'), employmentNames, { nonce: 'x'.repeat(40) }),
      ),
      context(EMPLOYMENT()),
      d.value,
    );
    expect(asked).toBe(0);
    expect(result.checks[2]!.reasonCode).toBe('wrong_nonce');
    expect(keyActive(result)).toMatchObject({ status: 'not_checked' });
  });
});

describe('revocation_status (looked up internally)', () => {
  it.each<[LookedUpStatus, string]>([
    ['revoked', 'credential_revoked'],
    ['superseded', 'credential_superseded'],
    ['expired', 'credential_expired'],
    ['unknown', 'credential_status_unknown'],
  ])('%s: failed with %s', async (status, reason) => {
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(await credential('employment'), employmentNames)),
      context(EMPLOYMENT()),
      deps({ statuses: status }).value,
    );
    // revoked or replaced: the holder key is not asked about (Decision 087), so holder_binding is not_checked
    const final = status === 'revoked' || status === 'superseded';
    expect(statuses(result)).toEqual([P, P, final ? N : P, F, P]);
    if (final)
      expect(result.checks[2]!.subChecks.at(-1)).toEqual({
        id: 'holder_key_active',
        status: 'not_checked',
        reasonCode: null,
      });
    expect(result).toMatchObject({
      outcome: 'rejected',
      firstFailureCode: reason,
      disclosedClaims: null,
    });
  });

  it('the lookup fails: status_unavailable (fail closed)', async () => {
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(await credential('employment'), employmentNames)),
      context(EMPLOYMENT()),
      deps({
        lookupStatus: () => Promise.reject(new Error('database is down')),
      }).value,
    );
    expect(statuses(result)).toEqual([P, P, P, F, P]);
    expect(result.firstFailureCode).toBe('status_unavailable');
  });

  it('an answer that is no status at all: status_unavailable, so never accepted (Decision 061)', async () => {
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(await credential('employment'), employmentNames)),
      context(EMPLOYMENT()),
      deps({
        lookupStatus: async (_i, _c, at) => ({
          status: 'maybe' as LookedUpStatus,
          source: 'live',
          checkedAt: at,
        }),
      }).value,
    );
    expect(statuses(result)).toEqual([P, P, P, F, P]);
    expect(result.firstFailureCode).toBe('status_unavailable');
    expect(result.status?.result).toBe('unavailable');
    expect(result.outcome).toBe('rejected');
  });

  it('a jti that is no credential id: credential_status_unknown, nothing looked up', async () => {
    const { value, calls } = deps();
    const result = await verifyPresentationForSession(
      vp(
        'employment-verification',
        await present(
          await credential('employment', { envelope: { jti: "1' or 1=1" } }),
          employmentNames,
        ),
      ),
      context(EMPLOYMENT()),
      value,
    );
    expect(statuses(result)).toEqual([P, P, P, F, P]);
    expect(reasonOf(result, 'revocation_status')).toBe('credential_status_unknown');
    expect(calls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
describe('policy (the session’s template)', () => {
  it('another credential type: wrong_vct', async () => {
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(await credential('kyc'), ['full_name'])),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, P, P, F]);
    expect(reasonOf(result, 'policy')).toBe('wrong_vct');
  });

  it('a required claim left out: missing_claim', async () => {
    const result = await verifyPresentationForSession(
      vp(
        'employment-verification',
        await present(await credential('employment'), ['full_name', 'employee_id']),
      ),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, P, P, F]);
    expect(reasonOf(result, 'policy')).toBe('missing_claim');
  });

  it('a claim beyond the template (over-disclosure): extra_claim; nothing of it is returned', async () => {
    const result = await verifyPresentationForSession(
      vp(
        'employment-verification',
        await present(await credential('employment'), [...employmentNames, 'nic_number']),
      ),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, P, P, F]);
    expect(reasonOf(result, 'policy')).toBe('extra_claim');
    expect(result.disclosedClaims).toBeNull();
    expect(JSON.stringify(result)).not.toContain(String(employee.nic_number));
  });

  it('age_over_18 = false: claim_value_not_accepted', async () => {
    const minor = { ...customer, age_over_18: false };
    const result = await verifyPresentationForSession(
      vp(
        'age-verification',
        await present(await credential('kyc', { claims: minor }), ['age_over_18']),
      ),
      context(AGE()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, P, P, F]);
    expect(reasonOf(result, 'policy')).toBe('claim_value_not_accepted');
  });

  it('an issuer the template does not accept: issuer_not_accepted', async () => {
    const onlyBank = { ...EMPLOYMENT(), acceptedIssuers: ['bank-a'] };
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(await credential('employment'), employmentNames)),
      context(onlyBank),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, P, P, F]);
    expect(reasonOf(result, 'policy')).toBe('issuer_not_accepted');
  });

  it('two presentations for the one query: too_many_presentations (each one still checked)', async () => {
    const sdJwt = await credential('employment');
    const token = await present(sdJwt, employmentNames);
    const { value, calls } = deps();
    const result = await verifyPresentationForSession(
      vp('employment-verification', token, token),
      context(EMPLOYMENT()),
      value,
    );
    expect(statuses(result)).toEqual([P, P, P, P, F]);
    expect(reasonOf(result, 'policy')).toBe('too_many_presentations');
    expect(calls).toHaveLength(2);
  });

  it('several presentations: one bad one fails the check for all', async () => {
    const good = await present(await credential('employment'), employmentNames);
    const bad = await present(await credential('employment'), employmentNames, {
      signer: stranger,
    });
    const result = await verifyPresentationForSession(
      vp('employment-verification', good, bad),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, F, P, F]);
    expect(reasonOf(result, 'holder_binding')).toBe('invalid_key_binding_signature');
  });

  it('an answer to another query as well, or to another query only: unexpected_query', async () => {
    const token = await present(await credential('employment'), employmentNames);
    const unexpected = await verifyPresentationForSession(
      JSON.stringify({ 'employment-verification': [token], extra: [token] }),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(reasonOf(unexpected, 'policy')).toBe('unexpected_query');
    const elsewhere = await verifyPresentationForSession(
      vp('other', token),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(reasonOf(elsewhere, 'policy')).toBe('unexpected_query');
  });

  it('policy is not checked when the signature or the integrity failed (the claims are not trusted)', async () => {
    const result = await verifyPresentationForSession(
      vp(
        'employment-verification',
        await present(await credential('kyc', { signingKey: other, kid: bank.kid }), ['full_name']),
      ),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(statuses(result)).toEqual([F, P, P, P, N]);
    expect(result.checks[4]!.subChecks.every((s) => s.status === 'not_checked')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('optional claims: any listed claim set, nothing else (Decision 047)', () => {
  const KYC_V2 = () => findTemplate('kyc-verification', 2)!;
  const required = kycNames.filter((name) => name !== 'nationality');
  const check = async (t: VerificationTemplate, names: string[]) =>
    verifyPresentationForSession(
      vp(t.id, await present(await credential('kyc'), names)),
      context(t),
      deps().value,
    );

  it('KYC v2 with the nationality (the first claim set): accepted, all six kept', async () => {
    const result = await check(KYC_V2(), kycNames);
    expect(result.outcome).toBe('accepted');
    expect(Object.keys(result.disclosedClaims!).sort()).toEqual([...kycNames].sort());
  });

  it('KYC v2 without the nationality (the required claims only): accepted, five kept', async () => {
    const result = await check(KYC_V2(), required);
    expect(result.outcome).toBe('accepted');
    expect(Object.keys(result.disclosedClaims!).sort()).toEqual([...required].sort());
    expect(result.checks[4]!.subChecks.every((s) => s.status === 'passed')).toBe(true);
  });

  it('KYC v1 still requires the nationality: missing_claim without it', async () => {
    const result = await check(findTemplate('kyc-verification', 1)!, required);
    expect(statuses(result)).toEqual([P, P, P, P, F]);
    expect(reasonOf(result, 'policy')).toBe('missing_claim');
  });

  it('KYC v2: a required claim left out is missing_claim, even with the optional one', async () => {
    const result = await check(
      KYC_V2(),
      kycNames.filter((name) => name !== 'date_of_birth'),
    );
    expect(reasonOf(result, 'policy')).toBe('missing_claim');
  });

  it('KYC v2: a claim beyond the template is extra_claim, with or without the optional one', async () => {
    for (const names of [
      [...kycNames, 'email'],
      [...required, 'email'],
    ]) {
      const result = await check(KYC_V2(), names);
      expect(reasonOf(result, 'policy')).toBe('extra_claim');
      expect(result.disclosedClaims).toBeNull();
    }
  });

  /**
   * Why there is no claim_set_not_matched: toDcqlQuery() lists EVERY combination of optional claims with all required
   * ones, so a presentation that has every required claim (else missing_claim) and only template claims (else
   * extra_claim) IS one listed set, and only one (the sets differ). This proves it for two optional claims over every
   * subset of the template's claims plus one claim beyond it.
   */
  it('every combination: accepted exactly when it is a listed claim set; else missing_claim or extra_claim', async () => {
    const two: VerificationTemplate = {
      ...KYC_V2(),
      attributes: KYC_V2()
        .attributes.filter((a) =>
          ['full_name', 'date_of_birth', 'nationality', 'permanent_address'].includes(a.path[0]),
        )
        .map((a) => ({ ...a, required: ['full_name', 'date_of_birth'].includes(a.path[0]) })),
    };
    const sets = toDcqlQuery(two).credentials[0]!.claim_sets!.map((set) => [...set].sort().join());
    expect(sets).toHaveLength(4);
    const pool = ['full_name', 'date_of_birth', 'nationality', 'permanent_address', 'email'];
    const seen = { accepted: 0, missing_claim: 0, extra_claim: 0 };
    for (let mask = 1; mask < 2 ** pool.length; mask++) {
      const names = pool.filter((_, i) => mask & (1 << i));
      const result = await check(two, names);
      const listed = sets.includes([...names].sort().join());
      if (listed) {
        expect(result.outcome, names.join()).toBe('accepted');
        seen.accepted++;
      } else {
        const code = reasonOf(result, 'policy') as 'missing_claim' | 'extra_claim';
        expect(['missing_claim', 'extra_claim'], names.join()).toContain(code);
        seen[code]++;
      }
    }
    expect(seen).toEqual({ accepted: 4, missing_claim: 23, extra_claim: 4 });
  });
});

// ---------------------------------------------------------------------------
describe('fail closed: an exception inside a check fails it with internal_error', () => {
  it('the issuer key lookup throws', async () => {
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(await credential('employment'), employmentNames)),
      context(EMPLOYMENT()),
      deps({ findIssuerKey: () => Promise.reject(new Error('boom: secret-ish text')) }).value,
    );
    expect(statuses(result)).toEqual([F, P, P, P, N]);
    expect(result.firstFailureCode).toBe('internal_error');
    expect(JSON.stringify(result)).not.toContain('boom');
  });

  it('the issuer lookup throws: no issuer, so the status is not checked either', async () => {
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(await credential('employment'), employmentNames)),
      context(EMPLOYMENT()),
      deps({ findIssuer: () => Promise.reject(new Error('down')) }).value,
    );
    expect(statuses(result)).toEqual([F, P, P, N, N]);
    expect(reasonOf(result, 'issuer_signature')).toBe('internal_error');
  });

  it('the key-binding check throws (no client_id to compare with)', async () => {
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(await credential('employment'), employmentNames)),
      context(EMPLOYMENT(), { clientId: '' }),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, F, P, P]);
    expect(reasonOf(result, 'holder_binding')).toBe('internal_error');
  });

  it('the policy check throws (a broken template)', async () => {
    const broken = { ...EMPLOYMENT(), attributes: undefined } as unknown as VerificationTemplate;
    const result = await verifyPresentationForSession(
      vp('employment-verification', await present(await credential('employment'), employmentNames)),
      context(broken),
      deps().value,
    );
    expect(statuses(result)).toEqual([P, P, P, P, F]);
    expect(reasonOf(result, 'policy')).toBe('internal_error');
  });
});

// ---------------------------------------------------------------------------
describe('computeOutcome()', () => {
  const all: CheckStatus[] = ['passed', 'failed', 'not_checked'];
  const combinations = (n: number): CheckStatus[][] =>
    n === 0 ? [[]] : combinations(n - 1).flatMap((rest) => all.map((s) => [s, ...rest]));

  it('every one of the 3^5 combinations: accepted only when all five passed', () => {
    const combos = combinations(5);
    expect(combos).toHaveLength(243);
    for (const combo of combos) {
      const checks = CHECK_IDS.map((id, i) => ({ id, status: combo[i]! }));
      expect(computeOutcome(checks)).toBe(
        combo.every((s) => s === 'passed') ? 'accepted' : 'rejected',
      );
    }
  });

  it('a check missing, twice, or an unknown one: rejected even if every status passed', () => {
    const passed = (id: string) => ({ id, status: 'passed' as const });
    expect(computeOutcome([])).toBe('rejected');
    expect(computeOutcome(CHECK_IDS.slice(0, 4).map(passed) as never)).toBe('rejected');
    expect(
      computeOutcome([...CHECK_IDS.slice(0, 4), 'issuer_signature'].map(passed) as never),
    ).toBe('rejected');
    expect(computeOutcome([...CHECK_IDS, 'extra'].map(passed) as never)).toBe('rejected');
    expect(computeOutcome([...CHECK_IDS.slice(0, 4), 'other'].map(passed) as never)).toBe(
      'rejected',
    );
    expect(computeOutcome(CHECK_IDS.map(passed) as never)).toBe('accepted');
  });
});

describe('reason codes', () => {
  it('are a fixed list of short codes (they fit the database CHECKs), each used once', () => {
    expect(new Set(REASON_CODES).size).toBe(REASON_CODES.length);
    for (const code of REASON_CODES) expect(code).toMatch(/^[a-z][a-z0-9_]{1,39}$/);
    for (const subs of Object.values(SUB_CHECKS))
      for (const sub of subs) expect(sub).toMatch(/^[a-z][a-z0-9_]{1,39}$/);
  });
});

// ---------------------------------------------------------------------------
// Status evidence and freshness (Decisions 057, 060, 061; presentation-verification.md §3.4)

describe('status rules and evidence (Decisions 060, 061)', () => {
  /** A lookup answering `status` from `source`, checked `ageS` seconds before NOW (negative = after NOW). */
  const answering = (
    status: LookedUpStatus,
    ageS: number,
    source: StatusSource = 'cached',
    extra: Partial<StatusLookup> = {},
  ) =>
    deps({
      lookupStatus: async () => ({
        status,
        source,
        checkedAt: new Date(NOW.getTime() - ageS * 1000),
        ...extra,
      }),
    }).value;
  const employmentAnswer = async (lookups: PresentationDeps, t = EMPLOYMENT()) =>
    verifyPresentationForSession(
      vp(t.id, await present(await credential('employment'), employmentNames)),
      context(t),
      lookups,
    );
  const kycAnswer = async (lookups: PresentationDeps) =>
    verifyPresentationForSession(
      vp('kyc-verification', await present(await credential('kyc'), kycNames)),
      context(KYC()),
      lookups,
    );
  const revocation = (result: PresentationVerification) =>
    result.checks.find((c) => c.id === 'revocation_status')!;
  const failedSub = (result: PresentationVerification) =>
    revocation(result).subChecks.find((s) => s.status === 'failed')?.id ?? null;

  it.each<
    [string, LookedUpStatus, number, string | null, string, 'status' | 'status_fresh' | null]
  >([
    ['active and fresh', 'valid', 10, null, 'active', null],
    ['revoked', 'revoked', 10, 'credential_revoked', 'revoked', 'status'],
    ['superseded', 'superseded', 10, 'credential_superseded', 'superseded', 'status'],
    ['expired by the status record', 'expired', 10, 'credential_expired', 'expired', 'status'],
    ['no status record', 'unknown', 10, 'credential_status_unknown', 'unknown', 'status'],
    ['valid but older than the limit', 'valid', 301, 'status_stale', 'stale', 'status_fresh'],
    [
      'revoked and old: revoked is final',
      'revoked',
      3600,
      'credential_revoked',
      'revoked',
      'status',
    ],
  ])('%s', async (_label, status, ageS, reason, result, sub) => {
    const verification = await employmentAnswer(answering(status, ageS));
    expect(revocation(verification).reasonCode).toBe(reason);
    expect(failedSub(verification)).toBe(sub);
    expect(verification.outcome).toBe(reason === null ? 'accepted' : 'rejected');
    expect(verification.status).toEqual({
      result,
      source: 'cached',
      checkedAt: new Date(NOW.getTime() - ageS * 1000),
      ageSeconds: ageS,
      maxAgeSeconds: STATUS_MAX_AGE_SECONDS,
    });
  });

  it('a jti that is no id: unknown, without a lookup, so no source or time', async () => {
    const { value, calls } = deps();
    const result = await verifyPresentationForSession(
      vp(
        'employment-verification',
        await present(
          await credential('employment', { envelope: { jti: 'not-an-id' } }),
          employmentNames,
        ),
      ),
      context(EMPLOYMENT()),
      value,
    );
    expect(calls).toEqual([]);
    expect(result.firstFailureCode).toBe('credential_status_unknown');
    expect(result.status).toEqual({
      result: 'unknown',
      source: null,
      checkedAt: null,
      ageSeconds: null,
      maxAgeSeconds: 300,
    });
  });

  it('a lookup error: status_unavailable, nothing seen', async () => {
    const result = await employmentAnswer(
      deps({
        lookupStatus: async () => {
          throw new Error('connection refused');
        },
      }).value,
    );
    expect(result.firstFailureCode).toBe('status_unavailable');
    expect(result.status).toEqual({
      result: 'unavailable',
      source: null,
      checkedAt: null,
      ageSeconds: null,
      maxAgeSeconds: 300,
    });
  });

  it('a lookup that does not answer in time: status_unavailable (not internal_error)', async () => {
    let resolveLate: ((value: StatusLookup) => void) | undefined;
    const started = Date.now();
    const result = await employmentAnswer({
      ...deps({ lookupStatus: () => new Promise((resolve) => (resolveLate = resolve)) }).value,
      statusLookupTimeoutMs: 50,
    });
    expect(Date.now() - started).toBeLessThan(STATUS_LOOKUP_TIMEOUT_MS);
    expect(result.firstFailureCode).toBe('status_unavailable');
    expect(failedSub(result)).toBe('status');
    expect(result.status?.result).toBe('unavailable');
    resolveLate?.({ status: 'valid', source: 'live', checkedAt: NOW }); // too late: changes nothing
    expect(result.outcome).toBe('rejected');
  });

  it('the lookup time limit is 2 s by default, inside the 5 s limit of the whole check', () => {
    expect(STATUS_LOOKUP_TIMEOUT_MS).toBe(2_000);
  });

  it.each<[string, number, string | null, string]>([
    ['60 s ahead (the skew): accepted', -60, null, 'active'],
    ['61 s ahead: a clock problem, status_unavailable', -61, 'status_unavailable', 'unavailable'],
  ])('checkedAt %s', async (_label, ageS, reason, result) => {
    const verification = await employmentAnswer(answering('valid', ageS));
    expect(verification.firstFailureCode).toBe(reason);
    expect(verification.status).toMatchObject({ result, ageSeconds: 0 });
  });

  it('a revoked status dated in the future: the clock problem comes first', async () => {
    const result = await employmentAnswer(answering('revoked', -120, 'signed_list'));
    expect(result.firstFailureCode).toBe('status_unavailable');
    expect(result.status?.result).toBe('unavailable');
  });

  describe('boundaries (injected clock)', () => {
    it.each<[StatusSource, number, string | null]>([
      ['live', 300, null],
      ['live', 301, 'status_stale'],
      ['cached', 300, null],
      ['cached', 301, 'status_stale'],
      ['signed_list', 300, null],
      ['signed_list', 301, 'status_stale'],
    ])('platform limit, %s status %s s old', async (source, ageS, reason) => {
      const result = await employmentAnswer(answering('valid', ageS, source));
      expect(result.firstFailureCode).toBe(reason);
      expect(result.status).toMatchObject({ source, ageSeconds: ageS, maxAgeSeconds: 300 });
    });

    it('300.001 s is stale, and is stored as 301 s (rounded up)', async () => {
      const result = await employmentAnswer(answering('valid', 300.001));
      expect(result.firstFailureCode).toBe('status_stale');
      expect(result.status?.ageSeconds).toBe(301);
    });

    it.each<[number, string | null]>([
      [60, null],
      [61, 'status_stale'],
    ])('template limit (kyc-verification, 60 s): %s s old', async (ageS, reason) => {
      expect(KYC().maxStatusAgeSeconds).toBe(60);
      const result = await kycAnswer(answering('valid', ageS, 'live'));
      expect(result.firstFailureCode).toBe(reason);
      expect(result.status).toMatchObject({ ageSeconds: ageS, maxAgeSeconds: 60 });
    });
  });

  it('a template limit stricter than the platform wins: 120 s passes employment, not KYC', async () => {
    const employment = await employmentAnswer(answering('valid', 120));
    const kyc = await kycAnswer(answering('valid', 120));
    expect(employment.outcome).toBe('accepted');
    expect(employment.status?.maxAgeSeconds).toBe(300);
    expect(kyc.firstFailureCode).toBe('status_stale');
    expect(kyc.status?.maxAgeSeconds).toBe(60);
  });

  it('a platform limit lower than the template wins too (the smaller one applies)', async () => {
    const result = await kycAnswer({ ...answering('valid', 45), statusMaxAgeSeconds: 30 });
    expect(result.firstFailureCode).toBe('status_stale');
    expect(result.status?.maxAgeSeconds).toBe(30);
  });

  it('a template cannot loosen the platform limit (applied as the platform limit)', async () => {
    const loose = { ...EMPLOYMENT(), maxStatusAgeSeconds: 3600 };
    const result = await employmentAnswer(answering('valid', 301), loose);
    expect(result.firstFailureCode).toBe('status_stale');
    expect(result.status?.maxAgeSeconds).toBe(300);
  });

  it('statusUpdatedAt is read but never part of the evidence (no linkable issuer time)', async () => {
    const result = await employmentAnswer(
      answering('valid', 5, 'live', { statusUpdatedAt: new Date('2026-11-20T10:11:12.345Z') }),
    );
    expect(result.outcome).toBe('accepted');
    expect(Object.keys(result.status!).sort()).toEqual(
      ['ageSeconds', 'checkedAt', 'maxAgeSeconds', 'result', 'source'].sort(),
    );
    expect(JSON.stringify(result)).not.toContain('2026-11-20T10:11:12');
    expect(JSON.stringify(result)).not.toContain(CREDENTIAL_ID);
  });

  it('the credential reference is readable in memory but never serialised (Decision 071)', async () => {
    const result = await employmentAnswer(answering('valid', 5));
    expect(result.outcome).toBe('accepted');
    expect(result.credentialRef).toBe(`employer-a|${CREDENTIAL_ID}`);
    expect(Object.keys(result)).not.toContain('credentialRef');
    expect({ ...result }).not.toHaveProperty('credentialRef');
    expect(JSON.stringify(result)).not.toContain(CREDENTIAL_ID);
  });

  it('not checked (unknown issuer): no evidence', async () => {
    const result = await verifyPresentationForSession(
      vp(
        'employment-verification',
        await present(await credential('employment', { issuer: 'nobody' }), employmentNames),
      ),
      context(EMPLOYMENT()),
      deps().value,
    );
    expect(revocation(result).status).toBe('not_checked');
    expect(result.status).toBeNull();
  });

  /**
   * Property-style: every way a status can go wrong, from every source, for both a platform and a template limit: never
   * accepted, the status check failed with status_unavailable, the evidence says unavailable. No soft-fail mode exists.
   */
  describe('a status error never yields a pass', () => {
    type Lookup = PresentationDeps['lookupStatus'];
    const never: Lookup = () => new Promise(() => undefined);
    const ERRORS: [string, (source: StatusSource) => Lookup][] = [
      ['throws an Error', () => async () => Promise.reject(new Error('down'))],
      ['throws a non-Error', () => async () => Promise.reject('down' as unknown as Error)],
      [
        'throws synchronously',
        () => () => {
          throw new TypeError('bad');
        },
      ],
      ['never answers (timeout)', () => never],
      ['answers null', () => async () => null as unknown as StatusLookup],
      ['answers undefined', () => async () => undefined as unknown as StatusLookup],
      [
        'answers an unknown status',
        (source) => async () => ({ status: 'active' as LookedUpStatus, source, checkedAt: NOW }),
      ],
      [
        'answers status "" ',
        (source) => async () => ({ status: '' as LookedUpStatus, source, checkedAt: NOW }),
      ],
      [
        'answers status "toString"',
        (source) => async () => ({ status: 'toString' as LookedUpStatus, source, checkedAt: NOW }),
      ],
      [
        'answers an unknown source',
        () => async () => ({ status: 'valid', source: 'rumour' as StatusSource, checkedAt: NOW }),
      ],
      [
        'answers no checkedAt',
        (source) => async () => ({ status: 'valid', source }) as StatusLookup,
      ],
      [
        'answers checkedAt as a string',
        (source) => async () => ({
          status: 'valid',
          source,
          checkedAt: NOW.toISOString() as unknown as Date,
        }),
      ],
      [
        'answers an invalid date',
        (source) => async () => ({ status: 'valid', source, checkedAt: new Date(Number.NaN) }),
      ],
      [
        'answers a date 1 h ahead',
        (source) => async () => ({
          status: 'valid',
          source,
          checkedAt: new Date(NOW.getTime() + 3_600_000),
        }),
      ],
      [
        'answers a date far ahead',
        (source) => async () => ({ status: 'valid', source, checkedAt: new Date(8.64e15) }),
      ],
    ];
    const SOURCES: StatusSource[] = ['live', 'cached', 'signed_list'];
    const cases = ERRORS.flatMap(([label, make]) =>
      SOURCES.flatMap((source) =>
        (['employment', 'kyc'] as const).map((kind) => [label, source, kind, make] as const),
      ),
    );

    it.each(cases)('%s (%s, %s)', async (_label, source, kind, make) => {
      const lookups = { ...deps({ lookupStatus: make(source) }).value, statusLookupTimeoutMs: 20 };
      const result =
        kind === 'employment' ? await employmentAnswer(lookups) : await kycAnswer(lookups);
      expect(result.outcome).toBe('rejected');
      expect(revocation(result).status).toBe('failed');
      expect(revocation(result).reasonCode).toBe('status_unavailable');
      expect(result.status?.result).toBe('unavailable');
      expect(result.disclosedClaims).toBeNull();
    });
  });
});
