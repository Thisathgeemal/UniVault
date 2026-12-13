/**
 * Presentation security suite, LAYER 3 (docs/testing/security-test-plan.md): end to end through the real OpenID4VP
 * response endpoint (POST /api/v1/verifications/:handle/response, supertest), with a real database, real issuance
 * (the backend signs the Employment credential), the wallet's side of verification-world.ts (fetch the signed
 * request, createPresentation(), answer) and an injectable clock.
 *
 * Each scenario asserts the HTTP status and body (`univault_outcome` only, never why: Decision 049), the session's
 * state, the stored result (first failure with its sub-check, five statuses), that NO disclosure was stored, and the
 * verification event (type + reason code, Decision 062). Test names start with the scenario id
 * (scripts/evidence/s3-security-report.mjs). The attacks are crypto-core's test/security-mutations.ts.
 */
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { createSdJwt, generateIssuerKeys } from '@univault/crypto-core/node';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifierClientId } from '../src/lib/issuer-identifier.js';
import {
  eventsOf,
  expectHttpRefused,
  expectHttpRejected,
  F,
  hs256With,
  N,
  NONE_SIGNATURE,
  NOT_AVAILABLE,
  P,
  partsOf,
  resignedKb,
  snapshotOf,
  withDisclosureValue,
  withExtraDisclosure,
  withIssuerPayload,
  withKbPayload,
  withKbSignatureFlipped,
  withoutDisclosure,
  withoutKbJwt,
} from './security-scenarios.js';
import { STAFF } from './auth-helpers.js';
import {
  BASE,
  createVerificationWorld,
  EMPLOYMENT_NAMES,
  vpToken,
  type Fetched,
  type VerificationWorld,
} from './verification-world.js';

let w: VerificationWorld;
beforeAll(async () => {
  w = await createVerificationWorld();
});
afterAll(async () => {
  await w.close();
});

/** The wallet's valid presentation for this session (createPresentation(), the session's nonce and client_id). */
const present = (session: Fetched) => w.presentation(EMPLOYMENT_NAMES, session);
/** The wallet's POST of `token` with the session's state. */
const answer = (session: Fetched, token: string) =>
  w.answer(session, { vp_token: vpToken(token), state: session.state });
/** The presentation made while the clock reads `offsetSeconds` from now (the KB-JWT's iat), the clock put back. */
async function presentAt(session: Fetched, offsetSeconds: number) {
  const now = w.now;
  w.now = new Date(now.getTime() + offsetSeconds * 1000);
  try {
    return await present(session);
  } finally {
    w.now = now;
  }
}
/** A fresh session whose request the wallet fetched, and an attack on its valid presentation. */
async function attacked(attack: (valid: string) => string | Promise<string>) {
  const session = await w.fetched();
  return { session, res: await answer(session, await attack(await present(session))) };
}

describe('REPLAY', () => {
  it('SEC-REPLAY-01 the same presentation resubmitted after the session completed: 400, refused (session_closed), nothing changes', async () => {
    const session = await w.fetched();
    const token = await present(session);
    expect((await answer(session, token)).body).toEqual({ univault_outcome: 'accepted' });
    const before = await snapshotOf(w, session.sessionId);
    expect(before.session.status).toBe('verified');
    await expectHttpRefused(
      w,
      session.sessionId,
      await answer(session, token),
      before,
      'session_closed',
    );
  });

  it('SEC-REPLAY-02 a presentation captured from session A, submitted to session B: rejected, holder_binding / wrong_nonce', async () => {
    const a = await w.fetched();
    const b = await w.fetched();
    const capturedFromA = await present(a);
    const res = await answer(b, capturedFromA);
    await expectHttpRejected(
      w,
      b.sessionId,
      res,
      ['holder_binding', 'nonce', 'wrong_nonce'],
      [P, P, F, P, P],
    );
    // session A is untouched and still takes its own answer
    expect((await answer(a, capturedFromA)).body).toEqual({ univault_outcome: 'accepted' });
  });

  it('SEC-REPLAY-03 request_uri fetched again (nonce rotated), the answer signed with the OLD nonce: rejected, wrong_nonce', async () => {
    const session = await w.fetched();
    const signedWithOld = await present(session);
    const refetched = { ...session, ...(await w.fetchRequest(session.path)) };
    expect(refetched.nonce).not.toBe(session.nonce);
    const res = await answer(refetched, signedWithOld);
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['holder_binding', 'nonce', 'wrong_nonce'],
      [P, P, F, P, P],
    );
  });

  it('SEC-REPLAY-04 two identical submissions at the same time: exactly one processed, the other refused (session_closed)', async () => {
    const session = await w.fetched();
    const token = await present(session);
    const both = await Promise.all([answer(session, token), answer(session, token)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(both.find((r) => r.status === 200)!.body).toEqual({ univault_outcome: 'accepted' });
    expect(both.find((r) => r.status === 400)!.body).toEqual(NOT_AVAILABLE);
    expect(await w.sessionRow(session.sessionId)).toMatchObject({ status: 'verified' });
    expect(await w.resultRow(session.sessionId)).toMatchObject({ outcome: 'accepted' });
    const events = (await eventsOf(w, session.sessionId)).map((e) => [
      e.eventType,
      e.reasonCodes.join(','),
    ]);
    expect(events.filter(([type]) => type === 'verified')).toHaveLength(1);
    expect(events.filter(([type]) => type === 'response_received')).toHaveLength(1);
    expect(events.filter(([type]) => type === 'submission_refused')).toEqual([
      ['submission_refused', 'session_closed'],
    ]);
  });
});

describe('TAMPERING', () => {
  it('SEC-TAMPER-01 a disclosure value changed (same salt and name): rejected, credential_integrity / invalid_disclosure', async () => {
    const { session, res } = await attacked((valid) =>
      withDisclosureValue(valid, 'designation', 'Director'),
    );
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      [P, F, F, P, N],
    );
  });

  it('SEC-TAMPER-02 a disclosure from another credential inserted: rejected, credential_integrity / invalid_disclosure', async () => {
    // another credential of the same holder, from another issuer key: its `department` disclosure is well formed
    const otherKey = await generateIssuerKeys();
    const other = await createSdJwt(
      {
        iss: 'https://univault.example/api/v1/issuers/employer-b',
        vct: 'urn:univault:vct:EmploymentCredential:1',
        department: 'Other Department',
      },
      ['department'],
      { privateKey: otherKey.privateKeyPem, kid: otherKey.kid },
      { holderJwk: w.holder.jwk },
    );
    const foreign = partsOf(other).disclosures[0]!;
    const { session, res } = await attacked((valid) =>
      resignedKb(withExtraDisclosure(valid, foreign), w.holder.sign),
    );
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['credential_integrity', 'disclosures', 'invalid_disclosure'],
      [P, F, P, P, N],
    );
  });

  it('SEC-TAMPER-03 a disclosure removed after the KB-JWT was signed: rejected, holder_binding / sd_hash_mismatch', async () => {
    const { session, res } = await attacked((valid) => withoutDisclosure(valid, 'employee_id'));
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['holder_binding', 'sd_hash', 'sd_hash_mismatch'],
      [P, P, F, P, F],
    );
  });

  it('SEC-TAMPER-04 the issuer JWT payload altered: rejected, issuer_signature / invalid_signature', async () => {
    const { session, res } = await attacked((valid) =>
      withIssuerPayload(valid, { exp: Math.floor(w.now.getTime() / 1000) + 50 * 365 * 86_400 }),
    );
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['issuer_signature', 'signature', 'invalid_signature'],
      [F, P, F, P, N],
    );
  });
});

describe('AUDIENCE', () => {
  it("SEC-AUD-01 aud = another verifier's client_id: rejected, holder_binding / wrong_audience", async () => {
    const session = await w.fetched();
    // another real verifier of the platform (seeded), as the attacker's own request would name it
    const otherClientId = verifierClientId(BASE, 'phone-shop-a');
    expect(session.clientId).toBe(verifierClientId(BASE, 'agency-a'));
    const token = await w.presentation(EMPLOYMENT_NAMES, { ...session, clientId: otherClientId });
    await expectHttpRejected(
      w,
      session.sessionId,
      await answer(session, token),
      ['holder_binding', 'audience', 'wrong_audience'],
      [P, P, F, P, P],
    );
  });

  it('SEC-AUD-02 aud missing: rejected, invalid_key_binding; aud empty: rejected, wrong_audience', async () => {
    const missing = await attacked((valid) => resignedKb(valid, w.holder.sign, { aud: undefined }));
    await expectHttpRejected(
      w,
      missing.session.sessionId,
      missing.res,
      ['holder_binding', 'key_binding_claims', 'invalid_key_binding'],
      [P, P, F, P, P],
    );
    const empty = await attacked((valid) => resignedKb(valid, w.holder.sign, { aud: '' }));
    await expectHttpRejected(
      w,
      empty.session.sessionId,
      empty.res,
      ['holder_binding', 'audience', 'wrong_audience'],
      [P, P, F, P, P],
    );
  });
});

describe('HOLDER SIGNATURE', () => {
  const thief = (() => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    return (data: Uint8Array) =>
      new Uint8Array(
        sign('sha256', data, { key: privateKey as KeyObject, dsaEncoding: 'ieee-p1363' }),
      );
  })();
  const BINDING = [P, P, F, P, P] as const;

  it('SEC-SIG-01 the KB-JWT signed by a different key (stolen credential): rejected, invalid_key_binding_signature', async () => {
    const { session, res } = await attacked((valid) => resignedKb(valid, thief));
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['holder_binding', 'key_binding_signature', 'invalid_key_binding_signature'],
      [...BINDING],
    );
  });

  it('SEC-SIG-02 the KB-JWT signature bytes altered: rejected, invalid_key_binding_signature', async () => {
    const { session, res } = await attacked((valid) => withKbSignatureFlipped(valid));
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['holder_binding', 'key_binding_signature', 'invalid_key_binding_signature'],
      [...BINDING],
    );
  });

  it('SEC-SIG-03 the KB-JWT payload changed after signing: rejected, invalid_key_binding_signature', async () => {
    const { session, res } = await attacked((valid) =>
      withKbPayload(valid, { iat: Math.floor(w.now.getTime() / 1000) + 1 }),
    );
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['holder_binding', 'key_binding_signature', 'invalid_key_binding_signature'],
      [...BINDING],
    );
  });

  it('SEC-SIG-04 a KB-JWT with alg none or HS256: rejected, key_binding_header / unsupported_algorithm', async () => {
    for (const [alg, signer] of [
      ['none', NONE_SIGNATURE],
      ['HS256', hs256With('a shared secret an attacker knows')],
    ] as const) {
      const { session, res } = await attacked((valid) =>
        resignedKb(valid, signer, {}, { typ: 'kb+jwt', alg }),
      );
      await expectHttpRejected(
        w,
        session.sessionId,
        res,
        ['holder_binding', 'key_binding_header', 'unsupported_algorithm'],
        [...BINDING],
      );
    }
  });

  it('SEC-SIG-05 the KB-JWT missing: rejected, holder_binding / key_binding_missing', async () => {
    const { session, res } = await attacked((valid) => withoutKbJwt(valid));
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['holder_binding', 'key_binding', 'key_binding_missing'],
      [...BINDING],
    );
  });
});

describe('EXPIRY', () => {
  it('SEC-EXP-01 a KB-JWT older than 300 s: rejected, key_binding_stale (exactly 300 s is accepted, 301 s is not)', async () => {
    const boundary = await w.fetched();
    expect((await answer(boundary, await presentAt(boundary, -300))).body).toEqual({
      univault_outcome: 'accepted',
    });
    const session = await w.fetched();
    const res = await answer(session, await presentAt(session, -301));
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['holder_binding', 'freshness', 'key_binding_stale'],
      [P, P, F, P, P],
    );
  });

  it('SEC-EXP-02 a KB-JWT iat beyond the 60 s skew in the future: rejected, key_binding_from_future', async () => {
    const boundary = await w.fetched();
    expect((await answer(boundary, await presentAt(boundary, 60))).body).toEqual({
      univault_outcome: 'accepted',
    });
    const session = await w.fetched();
    const res = await answer(session, await presentAt(session, 61));
    await expectHttpRejected(
      w,
      session.sessionId,
      res,
      ['holder_binding', 'freshness', 'key_binding_from_future'],
      [P, P, F, P, P],
    );
  });

  it('SEC-EXP-03 the credential’s exp passed: rejected, credential_integrity / credential_expired (the status says expired too)', async () => {
    const exp = Number(
      JSON.parse(
        Buffer.from(partsOf(w.employment.sdJwt).jwt.split('.')[1]!, 'base64url').toString(),
      ).exp,
    );
    const start = w.now;
    try {
      w.now = new Date((exp + 120) * 1000);
      const session = await w.fetched();
      const res = await answer(session, await present(session));
      await expectHttpRejected(
        w,
        session.sessionId,
        res,
        ['credential_integrity', 'validity_period', 'credential_expired'],
        [P, F, P, F, N],
      );
      expect((await w.resultRow(session.sessionId))!.checks[3]!.reasonCode).toBe(
        'credential_expired',
      );
    } finally {
      w.now = start;
    }
  });

  it('SEC-EXP-04 a submission after the session expired: 400, refused (session_closed), no response taken, no result', async () => {
    const session = await w.fetched();
    const token = await present(session);
    const start = w.now;
    try {
      w.now = (await w.sessionRow(session.sessionId)).expiresAt; // the end is inclusive
      const res = await answer(session, token);
      expect([res.status, res.body]).toEqual([400, NOT_AVAILABLE]);
      expect(await w.sessionRow(session.sessionId)).toMatchObject({
        status: 'expired',
        responseReceivedAt: null,
      });
      expect(await w.resultRow(session.sessionId)).toBeUndefined();
      expect(await w.disclosureRow(session.sessionId)).toBeUndefined();
      const events = (await eventsOf(w, session.sessionId)).map((e) => [
        e.eventType,
        e.reasonCodes.join(','),
      ]);
      expect(events.slice(-2)).toEqual([
        ['expired', ''],
        ['submission_refused', 'session_closed'],
      ]);
      // and nothing else changes on another try
      const before = await snapshotOf(w, session.sessionId);
      await expectHttpRefused(
        w,
        session.sessionId,
        await answer(session, token),
        before,
        'session_closed',
      );
    } finally {
      w.now = start;
    }
  });
});

describe('RECOVERY', () => {
  it('SEC-RECOVERY-01 the lost phone after recovery: credential_revoked; with its status mocked active, holder_binding / holder_key_deactivated', async () => {
    // its own world: the recovery revokes the world's credential
    const r = await createVerificationWorld();
    try {
      const officer = await r.bearer(STAFF.employerOfficer, 'issuer');
      const admin = await r.bearer(STAFF.employerAdmin, 'issuer');
      const opened = await request(r.t.app)
        .post('/api/v1/recovery-cases')
        .set(officer)
        .send({
          credentialIds: [r.employment.id],
          identityCheckMethod: 'existing_hr_record',
          identityCheckReference: 'HR-FILE 77',
        });
      expect(opened.status, opened.text).toBe(201);
      const approved = await request(r.t.app)
        .post(`/api/v1/recovery-cases/${opened.body.id}/approve`)
        .set(admin);
      expect(approved.status, approved.text).toBe(200);

      // the thief answers with the lost phone (its credential and key): the status says revoked
      const first = await r.fetched();
      const res = await r.answer(first, {
        vp_token: vpToken(await r.presentation(EMPLOYMENT_NAMES, first)),
        state: first.state,
      });
      await expectHttpRejected(
        r,
        first.sessionId,
        res,
        ['revocation_status', 'status', 'credential_revoked'],
        [P, P, N, F, P],
      );
      expect(JSON.stringify(await r.resultRow(first.sessionId))).not.toContain(
        'holder_key_deactivated',
      );

      // a status that still looks active (a cache, a race): the deactivated key alone refuses it
      r.statusMockedValid = true;
      const second = await r.fetched();
      const again = await r.answer(second, {
        vp_token: vpToken(await r.presentation(EMPLOYMENT_NAMES, second)),
        state: second.state,
      });
      await expectHttpRejected(
        r,
        second.sessionId,
        again,
        ['holder_binding', 'holder_key_active', 'holder_key_deactivated'],
        [P, P, F, P, P],
      );
    } finally {
      await r.close();
    }
  });
});
