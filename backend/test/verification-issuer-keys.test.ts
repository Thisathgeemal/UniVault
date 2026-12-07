/**
 * Issuer key validity through the real backend (Decision 058): after a rotation, a credential the old key signed while it
 * was active still verifies; once the old key is marked compromised (`npm run keys:compromise`), the same credential is
 * rejected with issuer_key_revoked. The real presentation lookups (verification-sessions.service.ts) carry retired_at
 * and compromised_at to verifyPresentationForSession().
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIssuerKeysService } from '../src/services/issuer-keys.service.js';
import { STAFF } from './auth-helpers.js';
import {
  BASE,
  createVerificationWorld,
  EMPLOYMENT_NAMES,
  vpToken,
  type VerificationWorld,
} from './verification-world.js';

let w: VerificationWorld;
beforeAll(async () => {
  w = await createVerificationWorld();
});
afterAll(async () => {
  await w.close();
});

const kidOf = (sdJwt: string) =>
  (
    JSON.parse(Buffer.from(sdJwt.split('.')[0]!, 'base64url').toString('utf8')) as {
      kid: string;
    }
  ).kid;

async function verifyOnce() {
  w.now = new Date();
  const session = await w.fetched();
  const token = await w.presentation(EMPLOYMENT_NAMES, session);
  const res = await w.answer(session, { vp_token: vpToken(token), state: session.state });
  expect(res.status).toBe(200);
  return w.sessionRow(session.sessionId);
}

describe('issuer key rotation and compromise', () => {
  it('a credential of a retired key (signed while it was active) is still verified', async () => {
    const rotated = await request(w.t.app)
      .post('/api/v1/issuers/employer-a/keys')
      .set(await w.bearer(STAFF.employerAdmin, 'issuer'));
    expect(rotated.status).toBe(201);
    expect(rotated.body.kid).not.toBe(kidOf(w.employment.sdJwt));
    const row = await verifyOnce();
    expect(row).toMatchObject({ status: 'verified', outcomeReasonCode: null });
  });

  it('once the retired key is marked compromised, the same credential is rejected: issuer_key_revoked', async () => {
    const marked = await createIssuerKeysService(w.t.database.db, {
      keyStore: w.store,
      publicBaseUrl: BASE,
    }).markCompromised('employer-a', kidOf(w.employment.sdJwt), new Date());
    expect(marked).toBe('compromised');
    const row = await verifyOnce();
    expect(row).toMatchObject({ status: 'rejected', outcomeReasonCode: 'issuer_key_revoked' });
    const result = await w.resultRow(row.id);
    expect(result).toBeDefined();
    expect(JSON.stringify(result)).toContain('issuer_key_revoked');
  });
});
