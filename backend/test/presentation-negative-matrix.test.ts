/**
 * The negative matrix of verifyPresentationForSession() (Task 10 Part 3.1, docs/verification/verification-test-matrix.md): every
 * attack and RFC 9901 / SD-JWT VC edge case asserts the check and sub-check that fail, the reason code, and the status
 * of the other four checks. The tokens are built BY HAND here (node:crypto, throwaway keys made at run time), because
 * the library never makes most of them: alg none / HS256 / ES256 / PS256, `crit`, short salts, nested and
 * array-element disclosures, a disclosed envelope claim, a bad cnf.jwk, a KB-JWT with another typ or alg.
 */
import {
  constants,
  createHash,
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  sign as nodeSign,
  type KeyObject,
} from 'node:crypto';
import { findTemplate } from '@univault/claims-validation/templates';
import {
  disclosureDigest,
  generateIssuerKeys,
  type IssuerKeyPair,
  type IssuerPublicJwk,
} from '@univault/crypto-core/node';
import { beforeAll, describe, expect, it } from 'vitest';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import {
  verifyPresentationForSession,
  type CheckStatus,
  type IssuerKeyRecord,
  type PresentationDeps,
  type PresentationVerification,
  type ReasonCode,
  type StatusLookup,
} from '../src/services/presentation-verification.js';

const BASE = 'https://univault.example';
const ISS = `${BASE}/api/v1/issuers/employer-a`;
const CLIENT_ID = `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`;
const NONCE = 'session-nonce-0123456789abcdefghijklmnop';
const NOW = new Date('2026-12-02T08:00:00.000Z');
const NOW_S = NOW.getTime() / 1000;
const DAY = 86_400;
const VCT = 'urn:univault:vct:EmploymentCredential:1';
const JTI = '6f1c1c55-2c4a-4f57-9a43-0f0d9a4f0002';
const SALT = 'Zx8Jf3cT0rQwYpL2aV9bKw';
const QUERY = 'employment-verification';
const TEMPLATE = () => findTemplate(QUERY)!;
const ASKED = { full_name: 'Synthetic Person', employee_id: 'EMP-0001', designation: 'Analyst' };

const P = 'passed' as const;
const F = 'failed' as const;
const N = 'not_checked' as const;

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const enc = (parts: unknown[]) => b64(parts);

interface EcKey {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  privateKey: KeyObject;
}
const ecKey = (): EcKey => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return { jwk: { kty: 'EC', crv: 'P-256', x, y }, privateKey };
};
const holder = ecKey();
const ecIssuer = ecKey(); // an EC key published under an issuer's kid: alg confusion

let active: IssuerKeyPair;
let retired: IssuerKeyPair;
let compromised: IssuerKeyPair;
beforeAll(async () => {
  [active, retired, compromised] = await Promise.all([
    generateIssuerKeys(),
    generateIssuerKeys(),
    generateIssuerKeys(),
  ]);
});
const RETIRED_AT = new Date(NOW.getTime() - 10 * DAY * 1000);

type IssuerAlg = 'RS256' | 'PS256' | 'ES256' | 'HS256' | 'none';
/** A compact JWS over header.payload; `alg` says how it is signed, whatever the header says. */
function jws(
  header: Record<string, unknown>,
  payload: unknown,
  how: IssuerAlg,
  key: IssuerKeyPair,
) {
  const input = `${b64(header)}.${b64(payload)}`;
  const data = Buffer.from(input, 'ascii');
  let signature: Buffer;
  if (how === 'RS256') signature = nodeSign('sha256', data, key.privateKeyPem);
  else if (how === 'PS256')
    signature = nodeSign('sha256', data, {
      key: key.privateKeyPem,
      padding: constants.RSA_PKCS1_PSS_PADDING,
      saltLength: 32,
    });
  else if (how === 'ES256')
    signature = nodeSign('sha256', data, { key: ecIssuer.privateKey, dsaEncoding: 'ieee-p1363' });
  else if (how === 'HS256')
    // the classic confusion: HMAC keyed with the issuer's PUBLIC key
    signature = createHmac(
      'sha256',
      createPublicKey(key.privateKeyPem).export({ type: 'spki', format: 'pem' }),
    )
      .update(data)
      .digest();
  else signature = Buffer.from([0]); // alg none with a (non-empty) signature part
  return `${input}.${signature.toString('base64url')}`;
}

interface Build {
  header?: Record<string, unknown>;
  /** Replaces members of the default payload; `undefined` removes one. */
  payload?: Record<string, unknown>;
  /** The disclosures sent (default: one per ASKED claim, all referenced from the top-level _sd). */
  disclosures?: string[];
  /** The top-level _sd (default: the digests of `disclosures`). */
  sd?: string[];
  how?: IssuerAlg;
  key?: () => IssuerKeyPair;
  kb?: KbOptions | null;
  /** Something appended after the KB-JWT. */
  trailer?: string;
}
interface KbOptions {
  header?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  /** Signed by another key than cnf.jwk. */
  signer?: EcKey;
}

const asked = () => Object.entries(ASKED).map(([name, value]) => enc([SALT, name, value]));

function build(options: Build = {}): string {
  const key = (options.key ?? (() => active))();
  const disclosures = options.disclosures ?? asked();
  const payload: Record<string, unknown> = {
    iss: ISS,
    vct: VCT,
    iat: NOW_S - DAY,
    exp: NOW_S + 365 * DAY,
    jti: JTI,
    cnf: { jwk: holder.jwk },
    _sd_alg: 'sha-256',
    _sd: options.sd ?? disclosures.map(disclosureDigest),
  };
  for (const [name, value] of Object.entries(options.payload ?? {}))
    if (value === undefined) delete payload[name];
    else payload[name] = value;
  const header = { alg: 'RS256', typ: 'dc+sd-jwt', kid: key.kid, ...options.header };
  const presentation = `${jws(header, payload, options.how ?? 'RS256', key)}~${disclosures.map((d) => `${d}~`).join('')}`;
  if (options.kb === null) return presentation + (options.trailer ?? '');
  return presentation + kbJwt(presentation, options.kb ?? {}) + (options.trailer ?? '');
}

function kbJwt(presentation: string, options: KbOptions): string {
  const header = { alg: 'ES256', typ: 'kb+jwt', ...options.header };
  const payload = {
    iat: NOW_S - 5,
    aud: CLIENT_ID,
    nonce: NONCE,
    sd_hash: createHash('sha256').update(presentation, 'ascii').digest('base64url'),
    ...options.payload,
  };
  const input = `${b64(header)}.${b64(payload)}`;
  const signature = nodeSign('sha256', Buffer.from(input, 'ascii'), {
    key: (options.signer ?? holder).privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${input}.${signature.toString('base64url')}`;
}

function deps(status: Partial<StatusLookup> = {}): PresentationDeps {
  const record = (key: IssuerKeyPair, over: Partial<IssuerKeyRecord> = {}): IssuerKeyRecord => ({
    jwk: key.publicJwk,
    activeUntil: null,
    compromised: false,
    ...over,
  });
  return {
    publicBaseUrl: BASE,
    findIssuer: async (id) => (id === 'employer-a' ? { id } : null),
    findIssuerKey: async (_issuer, kid) => {
      if (kid === active.kid) return record(active);
      if (kid === retired.kid) return record(retired, { activeUntil: RETIRED_AT });
      if (kid === compromised.kid)
        return record(compromised, { activeUntil: RETIRED_AT, compromised: true });
      if (kid === 'ec-key')
        return {
          jwk: ecIssuer.jwk as unknown as IssuerPublicJwk,
          activeUntil: null,
          compromised: false,
        };
      if (kid === 'es-alg-key')
        return record(active, {
          jwk: { ...active.publicJwk, alg: 'PS256' } as unknown as IssuerPublicJwk,
        });
      return null;
    },
    lookupStatus: async (_i, _c, at) => ({
      status: 'valid',
      source: 'live',
      checkedAt: at,
      ...status,
    }),
  };
}

const run = (token: string, d: PresentationDeps = deps()) =>
  verifyPresentationForSession(
    JSON.stringify({ [QUERY]: [token] }),
    {
      template: TEMPLATE(),
      clientId: CLIENT_ID,
      nonceHash: hashBase64Url(NONCE),
      now: NOW,
    },
    d,
  );

const statuses = (r: PresentationVerification) => r.checks.map((c) => c.status);
const failedSub = (r: PresentationVerification) => {
  const failed = r.checks.find((c) => c.status === 'failed');
  return failed
    ? [failed.id, failed.subChecks.find((s) => s.status === 'failed')!.id, failed.reasonCode]
    : null;
};

type Row = [
  label: string,
  token: () => string,
  failed: [check: string, sub: string, reason: ReasonCode],
  statuses: CheckStatus[],
  deps?: () => PresentationDeps,
];
const SIG: CheckStatus[] = [F, P, P, P, N];
const INTEGRITY: CheckStatus[] = [P, F, P, P, N];
const BINDING: CheckStatus[] = [P, P, F, P, P];
const STATUS: CheckStatus[] = [P, P, P, F, P];
const POLICY: CheckStatus[] = [P, P, P, P, F];
/** Disclosures that cannot be read: crypto-core's verifyKeyBinding() refuses the presentation too (invalid_key_binding). */
const UNREADABLE: CheckStatus[] = [P, F, F, P, N];

describe('the baseline the rows change one thing of', () => {
  it('is accepted, with the asked claims', async () => {
    const result = await run(build());
    expect(statuses(result)).toEqual([P, P, P, P, P]);
    expect(result.disclosedClaims).toEqual(ASKED);
  });

  it('decoy digests are allowed (RFC 9901 §4.2.5)', async () => {
    const disclosures = asked();
    const decoys = [b64('decoy-1'), b64('decoy-2')].map((d) =>
      createHash('sha256').update(d).digest('base64url'),
    );
    const result = await run(
      build({ disclosures, sd: [...disclosures.map(disclosureDigest), ...decoys] }),
    );
    expect(result.outcome).toBe('accepted');
  });

  it('_sd_alg absent means sha-256', async () => {
    expect((await run(build({ payload: { _sd_alg: undefined } }))).outcome).toBe('accepted');
  });

  it('a credential signed by a retired key while it was active (iat before retiring) verifies', async () => {
    const token = build({ key: () => retired, payload: { iat: NOW_S - 30 * DAY } });
    expect((await run(token)).outcome).toBe('accepted');
  });

  it('a status cached 299 s ago is fresh enough', async () => {
    const result = await run(
      build(),
      deps({ source: 'cached', checkedAt: new Date(NOW.getTime() - 299_000) }),
    );
    expect(result.outcome).toBe('accepted');
  });

  it('a nested disclosure inside an asked claim is part of that claim', async () => {
    const inner = enc([SALT, 'grade', 'B2']);
    const designation = enc([
      SALT,
      'designation',
      { title: 'Analyst', _sd: [disclosureDigest(inner)] },
    ]);
    const disclosures = [
      enc([SALT, 'full_name', ASKED.full_name]),
      enc([SALT, 'employee_id', ASKED.employee_id]),
      designation,
      inner,
    ];
    const result = await run(
      build({ disclosures, sd: disclosures.slice(0, 3).map(disclosureDigest) }),
    );
    expect(result.outcome).toBe('accepted');
    expect(result.disclosedClaims!.designation).toEqual({ title: 'Analyst', grade: 'B2' });
  });
});

describe('the negative matrix', () => {
  const rows: Row[] = [
    // --- issuer_signature: algorithms (Decision 056) and keys (Decision 058)
    [
      'alg none',
      () => build({ header: { alg: 'none' }, how: 'none' }),
      ['issuer_signature', 'algorithm', 'unsupported_algorithm'],
      SIG,
    ],
    [
      'HS256 keyed with the issuer’s public key',
      () => build({ header: { alg: 'HS256' }, how: 'HS256' }),
      ['issuer_signature', 'algorithm', 'unsupported_algorithm'],
      SIG,
    ],
    [
      'ES256 issuer signature',
      () => build({ header: { alg: 'ES256', kid: 'ec-key' }, how: 'ES256' }),
      ['issuer_signature', 'algorithm', 'unsupported_algorithm'],
      SIG,
    ],
    [
      'PS256 issuer signature',
      () => build({ header: { alg: 'PS256' }, how: 'PS256' }),
      ['issuer_signature', 'algorithm', 'unsupported_algorithm'],
      SIG,
    ],
    [
      'RS256 header, an EC key under the kid (alg confusion)',
      () => build({ header: { kid: 'ec-key' }, how: 'ES256' }),
      ['issuer_signature', 'issuer_key', 'unsupported_algorithm'],
      SIG,
    ],
    [
      'RS256 header, a key that names PS256',
      () => build({ header: { kid: 'es-alg-key' } }),
      ['issuer_signature', 'issuer_key', 'unsupported_algorithm'],
      SIG,
    ],
    [
      'a crit header',
      () => build({ header: { crit: ['exp'] } }),
      ['issuer_signature', 'algorithm', 'unsupported_algorithm'],
      SIG,
    ],
    [
      'no kid',
      () => build({ header: { kid: undefined } }),
      ['issuer_signature', 'issuer_key', 'unknown_issuer_key'],
      SIG,
    ],
    [
      'an empty kid',
      () => build({ header: { kid: '' } }),
      ['issuer_signature', 'issuer_key', 'unknown_issuer_key'],
      SIG,
    ],
    [
      'a kid nobody published',
      () => build({ header: { kid: 'nobody' } }),
      ['issuer_signature', 'issuer_key', 'unknown_issuer_key'],
      SIG,
    ],
    [
      'a compromised key, iat inside its active period',
      () => build({ key: () => compromised, payload: { iat: NOW_S - 30 * DAY } }),
      ['issuer_signature', 'issuer_key', 'issuer_key_revoked'],
      SIG,
    ],
    [
      'a retired key, iat after it was retired',
      () => build({ key: () => retired }),
      ['issuer_signature', 'issuer_key', 'issuer_key_not_active'],
      SIG,
    ],
    [
      'an issuer UniVault does not know',
      () => build({ payload: { iss: `${BASE}/api/v1/issuers/nobody` } }),
      ['issuer_signature', 'issuer', 'unknown_issuer'],
      [F, P, P, N, N],
    ],
    [
      'a payload changed after signing',
      () => {
        const [jwt, ...rest] = build().split('~');
        const [h, , s] = jwt!.split('.');
        const forgedPayload = b64({
          iss: ISS,
          vct: VCT,
          iat: NOW_S - DAY,
          exp: NOW_S + 365 * DAY,
          jti: JTI,
          cnf: { jwk: holder.jwk },
          _sd_alg: 'sha-256',
          _sd: asked().map(disclosureDigest),
          admin: true,
        });
        const presentation = `${h}.${forgedPayload}.${s}~${rest
          .slice(0, -1)
          .map((d) => `${d}~`)
          .join('')}`;
        return presentation + kbJwt(presentation, {});
      },
      ['issuer_signature', 'signature', 'invalid_signature'],
      SIG,
    ],

    // --- credential_integrity: typ and disclosures (Decision 059)
    [
      'typ JWT',
      () => build({ header: { typ: 'JWT' } }),
      ['credential_integrity', 'type', 'invalid_typ'],
      INTEGRITY,
    ],
    [
      'typ vc+sd-jwt (the old name)',
      () => build({ header: { typ: 'vc+sd-jwt' } }),
      ['credential_integrity', 'type', 'invalid_typ'],
      INTEGRITY,
    ],
    [
      '_sd_alg sha-512',
      () => build({ payload: { _sd_alg: 'sha-512' } }),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      UNREADABLE,
    ],
    [
      'a disclosure that is not base64url',
      () => {
        const disclosures = [...asked(), 'not*base64'];
        return build({ disclosures, sd: asked().map(disclosureDigest) });
      },
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      UNREADABLE,
    ],
    [
      'a disclosure of 4 elements',
      () => {
        const bad = enc([SALT, 'full_name', 'X', 'extra']);
        return build({ disclosures: [bad], sd: [disclosureDigest(bad)] });
      },
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'a salt of 8 characters',
      () => {
        const disclosures = Object.entries(ASKED).map(([n, v]) => enc(['abcdefgh', n, v]));
        return build({ disclosures });
      },
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'a disclosure named _sd',
      () => build({ disclosures: [...asked(), enc([SALT, '_sd', ['x']])] }),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'a disclosure named ...',
      () => build({ disclosures: [...asked(), enc([SALT, '...', 'x'])] }),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'a claim both plain and disclosed',
      () => build({ payload: { full_name: 'Someone Else' } }),
      ['credential_integrity', 'disclosures', 'duplicate_disclosure'],
      INTEGRITY,
    ],
    [
      'the same disclosure twice',
      () => {
        const disclosures = asked();
        return build({
          disclosures: [...disclosures, disclosures[0]!],
          sd: disclosures.map(disclosureDigest),
        });
      },
      ['credential_integrity', 'disclosures', 'duplicate_disclosure'],
      INTEGRITY,
    ],
    [
      'a digest twice in _sd',
      () => {
        const disclosures = asked();
        const sd = disclosures.map(disclosureDigest);
        return build({ disclosures, sd: [...sd, sd[0]!] });
      },
      ['credential_integrity', 'disclosures', 'duplicate_disclosure'],
      INTEGRITY,
    ],
    [
      'a disclosure no digest references (a changed value)',
      () => {
        const disclosures = asked();
        return build({
          disclosures: [...disclosures.slice(0, 2), enc([SALT, 'designation', 'Director'])],
          sd: disclosures.map(disclosureDigest),
        });
      },
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'an array-element disclosure referenced from _sd',
      () => {
        const element = enc([SALT, 'LK']);
        return build({ disclosures: [...asked(), element] });
      },
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'a tampered array element',
      () => {
        const element = enc([SALT, 'LK']);
        return build({
          payload: { langs: [{ '...': disclosureDigest(element) }] },
          disclosures: [...asked(), enc([SALT, 'US'])],
          sd: asked().map(disclosureDigest),
        });
      },
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'vct disclosed selectively (SD-JWT VC forbids it)',
      () => {
        const vct = enc([SALT, 'vct', VCT]);
        return build({ payload: { vct: undefined }, disclosures: [...asked(), vct] });
      },
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'cnf disclosed selectively',
      () => {
        const cnf = enc([SALT, 'cnf', { jwk: holder.jwk }]);
        return build({ payload: { cnf: undefined }, disclosures: [...asked(), cnf] });
      },
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      [P, F, F, P, N],
    ],
    [
      'no vct',
      () => build({ payload: { vct: undefined } }),
      ['credential_integrity', 'vct', 'missing_vct'],
      INTEGRITY,
    ],
    [
      'expired more than 60 s ago',
      () => build({ payload: { exp: NOW_S - 61 } }),
      ['credential_integrity', 'validity_period', 'credential_expired'],
      INTEGRITY,
    ],
    [
      'iat more than 60 s in the future',
      () => build({ payload: { iat: NOW_S + 61 } }),
      ['credential_integrity', 'validity_period', 'invalid_issued_at'],
      INTEGRITY,
    ],
    [
      'nbf more than 60 s in the future',
      () => build({ payload: { nbf: NOW_S + 61 } }),
      ['credential_integrity', 'validity_period', 'credential_not_yet_valid'],
      INTEGRITY,
    ],

    // --- holder_binding: cnf.jwk and the KB-JWT
    [
      'cnf.jwk with a private member d',
      () => build({ payload: { cnf: { jwk: { ...holder.jwk, d: 'AAAA' } } } }),
      ['holder_binding', 'holder_key', 'holder_key_missing'],
      BINDING,
    ],
    [
      'cnf.jwk of kty RSA',
      () => build({ payload: { cnf: { jwk: active.publicJwk } } }),
      ['holder_binding', 'holder_key', 'holder_key_missing'],
      BINDING,
    ],
    [
      'cnf.jwk on P-384',
      () => build({ payload: { cnf: { jwk: { ...holder.jwk, crv: 'P-384' } } } }),
      ['holder_binding', 'holder_key', 'holder_key_missing'],
      BINDING,
    ],
    [
      'no KB-JWT',
      () => build({ kb: null }),
      ['holder_binding', 'key_binding', 'key_binding_missing'],
      BINDING,
    ],
    [
      'the KB-JWT not last (something after it)',
      // the KB-JWT is then read as a disclosure, and the (empty) last part is no KB-JWT
      () => build({ trailer: '~' }),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      UNREADABLE,
    ],
    [
      'KB-JWT typ JWT',
      () => build({ kb: { header: { typ: 'JWT' } } }),
      ['holder_binding', 'key_binding_header', 'wrong_key_binding_type'],
      BINDING,
    ],
    [
      'KB-JWT alg HS256',
      () => build({ kb: { header: { alg: 'HS256' } } }),
      ['holder_binding', 'key_binding_header', 'unsupported_algorithm'],
      BINDING,
    ],
    [
      'KB-JWT alg none',
      () => build({ kb: { header: { alg: 'none' } } }),
      ['holder_binding', 'key_binding_header', 'unsupported_algorithm'],
      BINDING,
    ],
    [
      'KB-JWT signed by another key',
      () => build({ kb: { signer: ecKey() } }),
      ['holder_binding', 'key_binding_signature', 'invalid_key_binding_signature'],
      BINDING,
    ],
    [
      'KB-JWT for another audience',
      () => build({ kb: { payload: { aud: 'verifier_attestation:https://evil.example' } } }),
      ['holder_binding', 'audience', 'wrong_audience'],
      BINDING,
    ],
    [
      'KB-JWT with an older nonce (replay)',
      () => build({ kb: { payload: { nonce: 'an-older-nonce-0123456789abcdefghijk' } } }),
      ['holder_binding', 'nonce', 'wrong_nonce'],
      BINDING,
    ],
    [
      'KB-JWT 301 s old (+60 s skew)',
      () => build({ kb: { payload: { iat: NOW_S - 361 } } }),
      ['holder_binding', 'freshness', 'key_binding_stale'],
      BINDING,
    ],
    [
      'KB-JWT 61 s in the future',
      () => build({ kb: { payload: { iat: NOW_S + 61 } } }),
      ['holder_binding', 'freshness', 'key_binding_from_future'],
      BINDING,
    ],
    [
      'KB-JWT sd_hash over other disclosures',
      () =>
        build({
          kb: { payload: { sd_hash: createHash('sha256').update('other').digest('base64url') } },
        }),
      ['holder_binding', 'sd_hash', 'sd_hash_mismatch'],
      BINDING,
    ],

    // --- revocation_status: freshness (Decision 057)
    [
      'a cached status 301 s old',
      () => build(),
      ['revocation_status', 'status_fresh', 'status_stale'],
      STATUS,
      () => deps({ source: 'cached', checkedAt: new Date(NOW.getTime() - 301_000) }),
    ],
    [
      'a signed-list status dated 2 min in the future (a clock problem, Decision 061)',
      () => build(),
      ['revocation_status', 'status', 'status_unavailable'],
      STATUS,
      () => deps({ source: 'signed_list', checkedAt: new Date(NOW.getTime() + 120_000) }),
    ],
    [
      'a revoked credential (even with a stale status: revoked is final)',
      () => build(),
      ['revocation_status', 'status', 'credential_revoked'],
      [P, P, N, F, P], // revoked: the holder key is not asked about (Decision 087)
      () => deps({ status: 'revoked', source: 'cached', checkedAt: new Date(0) }),
    ],

    // --- policy (unchanged)
    [
      'a disclosure nested under a claim not asked for',
      () => {
        const inner = enc([SALT, 'street', 'Main Road']);
        const address = enc([SALT, 'home', { _sd: [disclosureDigest(inner)] }]);
        return build({
          disclosures: [...asked(), address, inner],
          sd: [...asked(), address].map(disclosureDigest),
        });
      },
      ['policy', 'no_extra_claims', 'extra_claim'],
      POLICY,
    ],
    [
      'an array element disclosed under a claim not asked for',
      () => {
        const element = enc([SALT, 'LK']);
        return build({
          payload: { langs: [{ '...': disclosureDigest(element) }] },
          disclosures: [...asked(), element],
          sd: asked().map(disclosureDigest),
        });
      },
      ['policy', 'no_extra_claims', 'extra_claim'],
      POLICY,
    ],
    [
      'a required claim not disclosed',
      () => {
        const disclosures = asked().slice(1);
        return build({ disclosures });
      },
      ['policy', 'required_claims', 'missing_claim'],
      POLICY,
    ],
  ];

  it.each(rows)('%s', async (_label, token, failed, expected, d) => {
    const result = await run(token(), d?.());
    expect(result.outcome).toBe('rejected');
    expect(statuses(result)).toEqual(expected);
    expect(failedSub(result)).toEqual(failed);
    expect(result.firstFailureCode).toBe(failed[2]);
    expect(result.disclosedClaims).toBeNull();
  });

  it('covers at least 50 cases', () => expect(rows.length).toBeGreaterThanOrEqual(50));
});

describe('boundaries (found by mutation testing): exactly at each limit, and one step beyond', () => {
  const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);
  const accepted: [string, () => string, (() => PresentationDeps)?][] = [
    [
      'a cached status exactly STATUS_MAX_AGE_SECONDS (300 s) old',
      () => build(),
      () => deps({ source: 'cached', checkedAt: at(-300) }),
    ],
    [
      'a signed-list status exactly 60 s ahead (the skew)',
      () => build(),
      () => deps({ source: 'signed_list', checkedAt: at(60) }),
    ],
    [
      'a live status exactly STATUS_MAX_AGE_SECONDS old (live is held to the same age, Decision 061)',
      () => build(),
      () => deps({ source: 'live', checkedAt: at(-300) }),
    ],
    ['iat exactly 60 s ahead', () => build({ payload: { iat: NOW_S + 60 } })],
    ['nbf exactly 60 s ahead', () => build({ payload: { nbf: NOW_S + 60 } })],
    ['exp 59 s past (inside the skew)', () => build({ payload: { exp: NOW_S - 59 } })],
    [
      'a nested claim named exp (only top-level envelope claims are protected)',
      () => {
        const inner = enc([SALT, 'exp', '2030']);
        const designation = enc([
          SALT,
          'designation',
          { title: 'Analyst', _sd: [disclosureDigest(inner)] },
        ]);
        const disclosures = [
          enc([SALT, 'full_name', ASKED.full_name]),
          enc([SALT, 'employee_id', ASKED.employee_id]),
          designation,
          inner,
        ];
        return build({ disclosures, sd: disclosures.slice(0, 3).map(disclosureDigest) });
      },
    ],
    [
      'a retired key, iat exactly retired_at + 60 s',
      () => build({ key: () => retired, payload: { iat: RETIRED_AT.getTime() / 1000 + 60 } }),
    ],
  ];
  it.each(accepted)('accepted: %s', async (_label, token, d) => {
    expect((await run(token(), d?.())).outcome).toBe('accepted');
  });

  const disclosedEnvelope = (name: string, value: unknown) => () =>
    build({ payload: { [name]: undefined }, disclosures: [...asked(), enc([SALT, name, value])] });
  const refused: Row[] = [
    [
      'exp exactly 60 s past',
      () => build({ payload: { exp: NOW_S - 60 } }),
      ['credential_integrity', 'validity_period', 'credential_expired'],
      INTEGRITY,
    ],
    [
      'iat a string',
      () => build({ payload: { iat: String(NOW_S) } }),
      ['credential_integrity', 'validity_period', 'invalid_issued_at'],
      INTEGRITY,
    ],
    [
      'exp a string',
      () => build({ payload: { exp: 'never' } }),
      ['credential_integrity', 'validity_period', 'credential_expired'],
      INTEGRITY,
    ],
    [
      'a retired key, iat retired_at + 61 s',
      () => build({ key: () => retired, payload: { iat: RETIRED_AT.getTime() / 1000 + 61 } }),
      ['issuer_signature', 'issuer_key', 'issuer_key_not_active'],
      SIG,
    ],
    [
      'a retired key, iat missing',
      () => build({ key: () => retired, payload: { iat: undefined } }),
      ['issuer_signature', 'issuer_key', 'issuer_key_not_active'],
      [F, F, P, P, N],
    ],
    [
      'a signed-list status 61 s ahead (clock problem)',
      () => build(),
      ['revocation_status', 'status', 'status_unavailable'],
      STATUS,
      () => deps({ source: 'signed_list', checkedAt: at(61) }),
    ],
    [
      'a cached status with no valid time',
      () => build(),
      ['revocation_status', 'status', 'status_unavailable'],
      STATUS,
      () => deps({ source: 'cached', checkedAt: new Date(Number.NaN) }),
    ],
    [
      'a live status 301 s old (no source is exempt from the age, Decision 061)',
      () => build(),
      ['revocation_status', 'status_fresh', 'status_stale'],
      STATUS,
      () => deps({ source: 'live', checkedAt: at(-301) }),
    ],
    [
      'iss disclosed selectively',
      disclosedEnvelope('iss', ISS),
      ['issuer_signature', 'issuer', 'unknown_issuer'],
      [F, F, P, N, N],
    ],
    [
      'exp disclosed selectively',
      disclosedEnvelope('exp', NOW_S + DAY),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'nbf disclosed selectively',
      disclosedEnvelope('nbf', NOW_S - DAY),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'status disclosed selectively',
      disclosedEnvelope('status', { idx: 1 }),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'vct#integrity disclosed selectively',
      disclosedEnvelope('vct#integrity', 'sha256-x'),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      INTEGRITY,
    ],
    [
      'an empty vct',
      () => build({ payload: { vct: '' } }),
      ['credential_integrity', 'vct', 'missing_vct'],
      INTEGRITY,
    ],
    [
      'a vct that is a number',
      () => build({ payload: { vct: 7 } }),
      ['credential_integrity', 'vct', 'missing_vct'],
      INTEGRITY,
    ],
    [
      'iss a number',
      () => build({ payload: { iss: 42 } }),
      ['issuer_signature', 'issuer', 'unknown_issuer'],
      [F, P, P, N, N],
    ],
    [
      'iss with a path after the issuer id',
      () => build({ payload: { iss: `${ISS}/extra` } }),
      ['issuer_signature', 'issuer', 'unknown_issuer'],
      [F, P, P, N, N],
    ],
    [
      'iss of another host with the same path',
      () => build({ payload: { iss: 'https://evil.example/api/v1/issuers/employer-a' } }),
      ['issuer_signature', 'issuer', 'unknown_issuer'],
      [F, P, P, N, N],
    ],
    [
      'alg a number',
      () => build({ header: { alg: 256 } }),
      ['issuer_signature', 'algorithm', 'unsupported_algorithm'],
      SIG,
    ],
    [
      'KB-JWT nonce a number',
      () => build({ kb: { payload: { nonce: 12345 } } }),
      ['holder_binding', 'key_binding_claims', 'invalid_key_binding'],
      BINDING,
    ],
  ];
  it.each(refused)('refused: %s', async (_label, token, failed, expected, d) => {
    const result = await run(token(), d?.());
    expect(statuses(result)).toEqual(expected);
    expect(failedSub(result)).toEqual(failed);
  });
});
