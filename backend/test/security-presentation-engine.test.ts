/**
 * Presentation security suite, LAYER 2 (docs/testing/security-test-plan.md): the backend's engine without HTTP.
 *
 * - Every cryptographic scenario through verifyPresentationForSession() (the session's template, client_id, nonce hash
 *   and clock; crypto-core verifyPresentation() inside, Decision 066), with in-memory issuer and status lookups: the
 *   exact first failure, ALL FIVE check statuses, no claim to store, and the codes the `rejected` event carries.
 * - The session-dependent scenarios (SEC-REPLAY-01, SEC-REPLAY-04, SEC-EXP-04) through THE lifecycle
 *   (verification-session-lifecycle.ts) on a real database: what refuses a second, a simultaneous or a late answer.
 *
 * Test names start with the scenario id (scripts/evidence/s3-security-report.mjs). The attacks are crypto-core's
 * test/security-mutations.ts (via security-scenarios.ts); presentations are made by createPresentation()
 * (presentations.ts).
 */
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { findTemplate } from '@univault/claims-validation/templates';
import {
  computeEcJwkThumbprint,
  createSdJwt,
  generateIssuerKeys,
  type IssuerKeyPair,
} from '@univault/crypto-core/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import {
  verifyPresentationForSession,
  type PresentationDeps,
} from '../src/services/presentation-verification.js';
import { createSessionLifecycle } from '../src/services/verification-session-lifecycle.js';
import { presentClaims, type TestHolderKey } from './presentations.js';
import {
  expectEngineRejected,
  F,
  hs256With,
  N,
  NONE_SIGNATURE,
  P,
  partsOf,
  resignedKb,
  withDisclosureValue,
  withExtraDisclosure,
  withIssuerPayload,
  withKbPayload,
  withKbSignatureFlipped,
  withoutDisclosure,
  withoutKbJwt,
} from './security-scenarios.js';
import {
  createVerificationWorld,
  EMPLOYMENT_NAMES,
  vpToken,
  type VerificationWorld,
} from './verification-world.js';

const BASE = 'https://univault.example';
const ISS = `${BASE}/api/v1/issuers/employer-a`;
const CLIENT_ID = `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`;
const OTHER_CLIENT_ID = `verifier_attestation:${BASE}/api/v1/verifiers/shop-a`;
const NONCE_A = 'session-a-nonce-0123456789abcdefghijklmnop';
const NONCE_B = 'session-b-nonce-0123456789abcdefghijklmnop';
const NOW = new Date('2026-12-07T08:00:00.000Z');
const NOW_S = NOW.getTime() / 1000;
const QUERY = 'employment-verification';
const CLAIMS = { full_name: 'Synthetic Person', employee_id: 'EMP-0001', designation: 'Analyst' };

const holderKey = (): TestHolderKey => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return {
    jwk: { kty: 'EC', crv: 'P-256', x, y },
    sign: (data) =>
      new Uint8Array(
        sign('sha256', data, { key: privateKey as KeyObject, dsaEncoding: 'ieee-p1363' }),
      ),
  };
};
const HOLDER = holderKey();
const THIEF = holderKey();

let issuer: IssuerKeyPair;
beforeAll(async () => {
  issuer = await generateIssuerKeys();
});

const issue = (over: Record<string, unknown> = {}, claims: Record<string, unknown> = CLAIMS) =>
  createSdJwt(
    {
      iss: ISS,
      vct: 'urn:univault:vct:EmploymentCredential:1',
      iat: NOW_S - 86_400,
      exp: NOW_S + 365 * 86_400,
      jti: '6f1c1c55-2c4a-4f57-9a43-0f0d9a4f00a1',
      ...claims,
      ...over,
    },
    Object.keys(claims),
    { privateKey: issuer.privateKeyPem, kid: issuer.kid },
    { holderJwk: HOLDER.jwk },
  );

/** The wallet's presentation (createPresentation()) of the template's claims. */
const present = async (
  to: { nonce?: string; audience?: string; issuedAt?: number } = {},
  sdJwt?: string,
) =>
  presentClaims(sdJwt ?? (await issue()), EMPLOYMENT_NAMES, HOLDER, {
    audience: to.audience ?? CLIENT_ID,
    nonce: to.nonce ?? NONCE_A,
    issuedAt: to.issuedAt ?? NOW_S,
  });

const deps = (over: Partial<PresentationDeps> = {}): PresentationDeps => ({
  publicBaseUrl: BASE,
  findIssuer: async (id) => (id === 'employer-a' ? { id } : null),
  findIssuerKey: async (_issuer, kid) =>
    kid === issuer.kid ? { jwk: issuer.publicJwk, activeUntil: null, compromised: false } : null,
  lookupStatus: async (_issuer, _credential, at) => ({
    status: 'valid',
    source: 'live',
    checkedAt: at,
  }),
  ...over,
});

/** The engine for the session that handed out `nonce` (only its hash is stored). */
const check = (token: string, nonce = NONCE_A, over: Partial<PresentationDeps> = {}) =>
  verifyPresentationForSession(
    JSON.stringify({ [QUERY]: [token] }),
    {
      template: findTemplate(QUERY)!,
      clientId: CLIENT_ID,
      nonceHash: hashBase64Url(nonce),
      now: NOW,
    },
    deps(over),
  );

describe('layer 2: verifyPresentationForSession()', () => {
  it('SEC-BASELINE the wallet’s presentation is accepted with the template’s claims', async () => {
    const result = await check(await present());
    expect(result.outcome).toBe('accepted');
    expect(result.disclosedClaims).toEqual(CLAIMS);
  });

  it('SEC-REPLAY-02 a presentation captured from session A, answered to session B: holder_binding / wrong_nonce', async () => {
    expectEngineRejected(
      await check(await present({ nonce: NONCE_A }), NONCE_B),
      ['holder_binding', 'nonce', 'wrong_nonce'],
      [P, P, F, P, P],
    );
  });

  it('SEC-REPLAY-03 answered with the OLD nonce after the request was fetched again (only the newest counts): wrong_nonce', async () => {
    const old = await present({ nonce: NONCE_A });
    expectEngineRejected(
      await check(old, NONCE_B),
      ['holder_binding', 'nonce', 'wrong_nonce'],
      [P, P, F, P, P],
    );
  });

  it('SEC-TAMPER-01 a disclosed value changed (same salt and name): credential_integrity / invalid_disclosure', async () => {
    expectEngineRejected(
      await check(withDisclosureValue(await present(), 'designation', 'Director')),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      [P, F, F, P, N],
    );
  });

  it('SEC-TAMPER-02 a disclosure from another credential inserted: credential_integrity / invalid_disclosure', async () => {
    const other = await issue(
      { jti: '6f1c1c55-2c4a-4f57-9a43-0f0d9a4f00b2' },
      { ...CLAIMS, department: 'Other Department' },
    );
    const foreign = partsOf(other).disclosures.find((d) =>
      Buffer.from(d, 'base64url').toString('utf8').includes('"department"'),
    )!;
    const inserted = withExtraDisclosure(await present(), foreign);
    expectEngineRejected(
      await check(resignedKb(inserted, HOLDER.sign)),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      [P, F, P, P, N],
    );
    expectEngineRejected(
      await check(inserted),
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      [P, F, F, P, N],
    );
  });

  it('SEC-TAMPER-03 a disclosure removed after the KB-JWT was signed: holder_binding / sd_hash_mismatch', async () => {
    // the credential is trusted, so the policy runs too and misses the claim
    const result = await check(withoutDisclosure(await present(), 'employee_id'));
    expectEngineRejected(
      result,
      ['holder_binding', 'sd_hash', 'sd_hash_mismatch'],
      [P, P, F, P, F],
    );
    expect(result.checks[4]!.reasonCode).toBe('missing_claim');
  });

  it('SEC-TAMPER-04 the issuer JWT payload altered: issuer_signature / invalid_signature', async () => {
    expectEngineRejected(
      await check(withIssuerPayload(await present(), { exp: NOW_S + 50 * 365 * 86_400 })),
      ['issuer_signature', 'signature', 'invalid_signature'],
      [F, P, F, P, N],
    );
  });

  it("SEC-AUD-01 aud = another verifier's client_id: holder_binding / wrong_audience", async () => {
    expectEngineRejected(
      await check(await present({ audience: OTHER_CLIENT_ID })),
      ['holder_binding', 'audience', 'wrong_audience'],
      [P, P, F, P, P],
    );
  });

  it('SEC-AUD-02 aud missing: invalid_key_binding (key_binding_claims); aud empty: wrong_audience', async () => {
    const valid = await present();
    expectEngineRejected(
      await check(resignedKb(valid, HOLDER.sign, { aud: undefined })),
      ['holder_binding', 'key_binding_claims', 'invalid_key_binding'],
      [P, P, F, P, P],
    );
    expectEngineRejected(
      await check(resignedKb(valid, HOLDER.sign, { aud: '' })),
      ['holder_binding', 'audience', 'wrong_audience'],
      [P, P, F, P, P],
    );
  });

  it('SEC-SIG-01 the KB-JWT signed by a different key: invalid_key_binding_signature', async () => {
    expectEngineRejected(
      await check(resignedKb(await present(), THIEF.sign)),
      ['holder_binding', 'key_binding_signature', 'invalid_key_binding_signature'],
      [P, P, F, P, P],
    );
  });

  it('SEC-SIG-02 the KB-JWT signature bytes altered: invalid_key_binding_signature', async () => {
    expectEngineRejected(
      await check(withKbSignatureFlipped(await present())),
      ['holder_binding', 'key_binding_signature', 'invalid_key_binding_signature'],
      [P, P, F, P, P],
    );
  });

  it('SEC-SIG-03 the KB-JWT payload changed after signing: invalid_key_binding_signature', async () => {
    expectEngineRejected(
      await check(withKbPayload(await present(), { iat: NOW_S + 1 })),
      ['holder_binding', 'key_binding_signature', 'invalid_key_binding_signature'],
      [P, P, F, P, P],
    );
  });

  it('SEC-SIG-04 a KB-JWT with alg none or HS256: holder_binding / key_binding_header / unsupported_algorithm', async () => {
    const valid = await present();
    for (const [alg, signer] of [
      ['none', NONE_SIGNATURE],
      ['HS256', hs256With('a shared secret an attacker knows')],
    ] as const)
      expectEngineRejected(
        await check(resignedKb(valid, signer, {}, { typ: 'kb+jwt', alg })),
        ['holder_binding', 'key_binding_header', 'unsupported_algorithm'],
        [P, P, F, P, P],
      );
  });

  it('SEC-SIG-05 the KB-JWT missing: holder_binding / key_binding_missing', async () => {
    expectEngineRejected(
      await check(withoutKbJwt(await present())),
      ['holder_binding', 'key_binding', 'key_binding_missing'],
      [P, P, F, P, P],
    );
  });

  it('SEC-EXP-01 a KB-JWT older than 300 s: key_binding_stale (exactly 300 s passes, 301 s fails)', async () => {
    const sdJwt = await issue();
    expect((await check(await present({ issuedAt: NOW_S - 300 }, sdJwt))).outcome).toBe('accepted');
    expectEngineRejected(
      await check(await present({ issuedAt: NOW_S - 301 }, sdJwt)),
      ['holder_binding', 'freshness', 'key_binding_stale'],
      [P, P, F, P, P],
    );
  });

  it('SEC-EXP-02 a KB-JWT iat beyond the 60 s skew in the future: key_binding_from_future', async () => {
    const sdJwt = await issue();
    expect((await check(await present({ issuedAt: NOW_S + 60 }, sdJwt))).outcome).toBe('accepted');
    expectEngineRejected(
      await check(await present({ issuedAt: NOW_S + 61 }, sdJwt)),
      ['holder_binding', 'freshness', 'key_binding_from_future'],
      [P, P, F, P, P],
    );
  });

  it('SEC-RECOVERY-01 the lost phone’s key, deactivated by a recovery case: holder_binding / holder_key_deactivated while the status looks active; credential_revoked once it is revoked', async () => {
    // the thief holds the lost phone: the credential AND its holder key; the issuer deactivated that key
    const deactivated = async (_issuer: string, thumbprint: string) =>
      thumbprint === computeEcJwkThumbprint(HOLDER.jwk);
    const token = await present();
    expectEngineRejected(
      await check(token, NONCE_A, { isHolderKeyDeactivated: deactivated }),
      ['holder_binding', 'holder_key_active', 'holder_key_deactivated'],
      [P, P, F, P, P],
    );
    // revoked by the same approval: the verifier sees credential_revoked, never why (Decision 087)
    const revoked = await check(token, NONCE_A, {
      isHolderKeyDeactivated: deactivated,
      lookupStatus: async (_issuer, _credential, at) => ({
        status: 'revoked',
        source: 'live',
        checkedAt: at,
      }),
    });
    expectEngineRejected(
      revoked,
      ['revocation_status', 'status', 'credential_revoked'],
      [P, P, N, F, P],
    );
    expect(JSON.stringify(revoked)).not.toContain('holder_key_deactivated');
    // another phone's key of the same holder is not affected
    expect(
      (await check(token, NONCE_A, { isHolderKeyDeactivated: async () => false })).outcome,
    ).toBe('accepted');
  });

  it('SEC-EXP-03 the credential’s exp passed: credential_integrity / credential_expired', async () => {
    expectEngineRejected(
      await check(await present({}, await issue({ exp: NOW_S - 60 }))),
      ['credential_integrity', 'validity_period', 'credential_expired'],
      [P, F, P, P, N],
    );
  });
});

// ---------------------------------------------------------------------------
describe('layer 2: the session lifecycle refuses what the engine cannot know', () => {
  let world: VerificationWorld;
  const lifecycle = () => createSessionLifecycle(world.t.database.db, { now: () => world.now });
  const received = () => ({ set: { responseReceivedAt: world.now } });
  beforeAll(async () => {
    world = await createVerificationWorld();
  });
  afterAll(async () => {
    await world.close();
  });

  it('SEC-REPLAY-01 an answer to a session that already completed: refused (not-allowed), the session unchanged', async () => {
    const session = await world.fetched();
    const token = await world.presentation(EMPLOYMENT_NAMES, session);
    const first = await world.answer(session, { vp_token: vpToken(token), state: session.state });
    expect(first.body).toEqual({ univault_outcome: 'accepted' });
    const before = await world.sessionRow(session.sessionId);
    const result = await lifecycle().transition(
      { sessionId: session.sessionId },
      'response_received',
      received(),
    );
    expect(result).toMatchObject({
      ok: false,
      reason: 'not-allowed',
      session: { status: 'verified' },
    });
    expect(await world.sessionRow(session.sessionId)).toEqual(before);
  });

  it('SEC-REPLAY-04 two identical answers at the same moment: exactly one is taken, the other refused', async () => {
    const session = await world.fetched();
    const both = await Promise.all([
      lifecycle().transition({ sessionId: session.sessionId }, 'response_received', received()),
      lifecycle().transition({ sessionId: session.sessionId }, 'response_received', received()),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toMatchObject({ reason: 'not-allowed' });
    const row = await world.sessionRow(session.sessionId);
    expect(row.status).toBe('response_received');
    expect(row.version).toBe(3); // pending → request_retrieved → response_received: one change, not two
  });

  it('SEC-EXP-04 an answer after the session expired: refused, the session expired (lazily), no result', async () => {
    const session = await world.fetched();
    const start = world.now;
    try {
      const row = await world.sessionRow(session.sessionId);
      world.now = row.expiresAt; // the end is inclusive
      const result = await lifecycle().transition(
        { sessionId: session.sessionId },
        'response_received',
        received(),
      );
      expect(result).toMatchObject({
        ok: false,
        reason: 'not-allowed',
        session: { status: 'expired' },
      });
      expect(await world.sessionRow(session.sessionId)).toMatchObject({
        status: 'expired',
        responseReceivedAt: null,
      });
      expect(await world.resultRow(session.sessionId)).toBeUndefined();
    } finally {
      world.now = start;
    }
  });
});
