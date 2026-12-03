/**
 * The lifecycle of verification sessions (Decision 042): the transition table, conditional updates under concurrency,
 * lazy expiry, history; the wallet's answer at the response_uri (presentation or error, OpenID4VP 1.0 §8.2 and §8.5);
 * the staff endpoints for the waiting screen (status with sinceVersion, lists, cancel). Nothing secret is returned,
 * stored or logged.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import express from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  organisationStaff,
  VERIFICATION_SESSION_STATES,
  verificationSessionEvents,
  verificationSessions,
  type VerificationSession,
} from '../src/db/schema.js';
import { createApp } from '../src/app.js';
import { createKeyStore } from '../src/keys/key-store.js';
import { responseBody, verificationsRouter } from '../src/routes/verifications.routes.js';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import {
  ACTIVE_STATES,
  allowedFrom,
  canTransition,
  createSessionLifecycle,
  isTerminal,
  SESSION_STATES,
  TERMINAL_STATES,
  TRANSITIONS,
  type SessionState,
  type TransitionOptions,
} from '../src/services/verification-session-lifecycle.js';
import {
  LIST_LIMIT,
  WALLET_ERROR_CODES,
  walletErrorCode,
  type VerificationSessionsService,
} from '../src/services/verification-sessions.service.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { testConfig } from './helpers.js';
import { dbError } from './db/helpers.js';

const BASE = 'https://univault.example';
const PASSPHRASE = 'session-lifecycle-passphrase';
const NOW = new Date('2026-12-02T08:00:00.400Z');
const EXPIRES = new Date('2026-12-02T08:05:00.000Z');
const EMPLOYMENT = 'employment-verification';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';
/** Never in a staff answer, at any depth. */
const FORBIDDEN_KEYS = [
  'nonce',
  'nonceHash',
  'requestHandleHash',
  'handle',
  'qrContent',
  'requestUri',
  'request_uri',
  'responseUri',
  'response_uri',
  'requestObject',
  'vp_token',
  'vpToken',
  'presentation',
  'disclosures',
  'claims',
  'kb_jwt',
  'fetches',
  'staffId',
  'organisationId',
];
const VP_TOKEN = JSON.stringify({
  employment: ['eyJhbGciOiJSUzI1NiJ9.secret-payload.sig~secret-disclosure~eyJ.kb.jwt'],
});

let t: AuthedTestApp;
let keysDir: string;
let now = NOW;
let logged: string[] = [];
beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-lifecycle-'));
  t = await authedTestApp(
    {
      PUBLIC_BASE_URL: BASE,
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      VERIFICATION_RATE_LIMIT_MAX: '10000',
      VERIFIER_STATUS_RATE_LIMIT_MAX: '10000',
    },
    pino({ level: 'debug' }, { write: (line: string) => void logged.push(line) }),
    { now: () => now },
  );
  const store = createKeyStore({
    db: t.database.db,
    source: 'file',
    keysDir,
    passphrase: PASSPHRASE,
  });
  const keys = createVerifierKeysService(t.database.db, { keyStore: store });
  for (const id of await keys.verifiersWithoutActiveKey()) await keys.generateForVerifier(id);
  await keys.generateForPlatform();
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});
beforeEach(() => {
  now = NOW;
  logged = [];
});
const later = (seconds: number) => {
  now = new Date(NOW.getTime() + seconds * 1000);
};

const bearer = async (email: string, portal: 'verifier' | 'issuer' = 'verifier') => ({
  Authorization: `Bearer ${await t.tokenFor(email, portal)}`,
});
const rowOf = async (sessionId: string) =>
  (
    await t.database.db
      .select()
      .from(verificationSessions)
      .where(eq(verificationSessions.id, sessionId))
  )[0]!;
const eventsOf = async (sessionId: string) =>
  t.database.db
    .select()
    .from(verificationSessionEvents)
    .where(eq(verificationSessionEvents.sessionId, sessionId))
    .orderBy(asc(verificationSessionEvents.createdAt), asc(verificationSessionEvents.toStatus));

async function opened(email: string = STAFF.agencyOfficer, templateId = EMPLOYMENT) {
  const res = await request(t.app)
    .post('/api/v1/verifier/sessions')
    .set(await bearer(email))
    .send({ templateId });
  expect(res.status).toBe(201);
  const qr = new URL(res.body.qrContent as string);
  const { pathname } = new URL(qr.searchParams.get('request_uri')!);
  return {
    sessionId: res.body.sessionId as string,
    path: pathname,
    answerPath: pathname.replace(/request$/, 'response'),
  };
}
/** A session whose request a wallet fetched: what it needs to answer. */
async function retrieved(email?: string) {
  const session = await opened(email);
  expect((await request(t.app).get(session.path)).status).toBe(200);
  return { ...session, state: (await rowOf(session.sessionId)).state };
}
const answer = (path: string, form: Record<string, string>) =>
  request(t.app).post(path).type('form').send(form);
const statusOf = async (id: string, email: string = STAFF.agencyOfficer, query = '') =>
  request(t.app)
    .get(`/api/v1/verifier/sessions/${id}/status${query}`)
    .set(await bearer(email));
const list = async (status?: string, email: string = STAFF.agencyOfficer) =>
  request(t.app)
    .get(`/api/v1/verifier/sessions${status ? `?status=${status}` : ''}`)
    .set(await bearer(email));
const cancel = async (id: string, email: string = STAFF.agencyOfficer) =>
  request(t.app)
    .post(`/api/v1/verifier/sessions/${id}/cancel`)
    .set(await bearer(email));
const refused = (res: request.Response, description = 'This request is not available') => {
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: 'invalid_request', error_description: description });
  expect(res.headers['cache-control']).toBe('no-store');
};
/** Every key of a JSON value, at any depth. */
const keysOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(keysOf)
    : value && typeof value === 'object'
      ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])
      : [];

// ---------------------------------------------------------------------------
describe('the transition table', () => {
  const secret = () => randomBytes(32).toString('base64url');
  /** The columns that a session in each state has (the CHECKs of migration 0018). */
  const columnsIn = (state: SessionState): Partial<VerificationSession> => {
    const retrievedColumns = { nonceHash: secret(), fetches: 1, requestRetrievedAt: NOW };
    const final = { completedAt: NOW };
    switch (state) {
      case 'pending':
        return {};
      case 'request_retrieved':
        return retrievedColumns;
      case 'response_received':
        return { ...retrievedColumns, responseReceivedAt: NOW };
      case 'verified':
      case 'rejected':
        return { ...retrievedColumns, responseReceivedAt: NOW, ...final };
      case 'declined':
        return { ...retrievedColumns, ...final, outcomeReasonCode: 'access_denied' };
      case 'expired':
      case 'cancelled':
        return final;
    }
  };
  const optionsFor = (to: SessionState): TransitionOptions => {
    switch (to) {
      case 'request_retrieved':
        return { set: { nonceHash: secret(), fetches: 1, requestRetrievedAt: NOW } };
      case 'response_received':
        return { set: { responseReceivedAt: NOW } };
      case 'declined':
        return { reasonCode: 'access_denied' };
      case 'verified':
      case 'rejected':
        return { reasonCode: 'test_reason' };
      default:
        return {};
    }
  };
  let staffId: string;
  beforeAll(async () => {
    const [staff] = await t.database.db
      .select()
      .from(organisationStaff)
      .where(eq(organisationStaff.email, STAFF.agencyOfficer));
    staffId = staff!.id;
  });
  const sessionIn = async (state: SessionState, expiresAt = EXPIRES) => {
    const [row] = await t.database.db
      .insert(verificationSessions)
      .values({
        organisationId: 'agency-a',
        staffId,
        templateId: EMPLOYMENT,
        templateVersion: 1,
        requestHandleHash: hashBase64Url(secret()),
        state: secret(),
        createdAt: new Date(expiresAt.getTime() - 300_000),
        expiresAt,
        status: state,
        ...columnsIn(state),
      })
      .returning();
    return row!;
  };
  const lifecycle = () => createSessionLifecycle(t.database.db, { now: () => now });

  it('lists every state; final ones lead nowhere, active ones lead somewhere', () => {
    expect([...SESSION_STATES].sort()).toEqual(Object.keys(TRANSITIONS).sort());
    expect([...ACTIVE_STATES, ...TERMINAL_STATES].sort()).toEqual([...SESSION_STATES].sort());
    for (const state of TERMINAL_STATES) {
      expect(TRANSITIONS[state]).toEqual([]);
      expect(isTerminal(state)).toBe(true);
    }
    for (const state of ACTIVE_STATES) {
      expect(TRANSITIONS[state].length).toBeGreaterThan(0);
      expect(isTerminal(state)).toBe(false);
      // every active state can end by expiry or cancellation
      expect(TRANSITIONS[state]).toEqual(expect.arrayContaining(['expired', 'cancelled']));
    }
    expect(allowedFrom('cancelled')).toEqual([...ACTIVE_STATES]);
    expect(allowedFrom('declined')).toEqual(['request_retrieved']);
    expect(allowedFrom('pending')).toEqual([]);
  });

  const pairs = SESSION_STATES.flatMap((from) => SESSION_STATES.map((to) => [from, to] as const));
  it.each(pairs)('%s → %s: as the table says', async (from, to) => {
    const row = await sessionIn(from);
    const result = await lifecycle().transition({ sessionId: row.id }, to, optionsFor(to));
    const after = await rowOf(row.id);
    const events = await eventsOf(row.id);
    if (canTransition(from, to)) {
      expect(result).toMatchObject({ ok: true, from, session: { status: to, version: 2 } });
      expect(after).toMatchObject({ status: to, version: 2 });
      if (isTerminal(to)) expect(after.completedAt).toEqual(to === 'expired' ? EXPIRES : now);
      expect(events.map((e) => [e.fromStatus, e.toStatus, e.organisationId])).toEqual([
        [from, to, 'agency-a'],
      ]);
    } else {
      expect(result).toMatchObject({ ok: false, reason: 'not-allowed', session: { status: from } });
      expect(after).toEqual(row); // nothing changed, not even the version
      expect(events).toEqual([]);
    }
  });

  it.each(TERMINAL_STATES)('%s is final: the database refuses any change of it', async (state) => {
    const row = await sessionIn(state);
    const message = await dbError(
      t.database.db
        .update(verificationSessions)
        .set({ version: 99 })
        .where(eq(verificationSessions.id, row.id)),
    );
    expect(message).toContain('is final');
  });

  it('an unknown session: not-found, nothing written', async () => {
    expect(await lifecycle().transition({ sessionId: UNKNOWN }, 'cancelled')).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(await lifecycle().transition({ handleHash: 'H'.repeat(43) }, 'cancelled')).toEqual({
      ok: false,
      reason: 'not-found',
    });
  });

  it('reason codes are fixed codes: anything else is a programming error, and nothing changes', async () => {
    const row = await sessionIn('request_retrieved');
    await expect(
      lifecycle().transition({ sessionId: row.id }, 'declined', { reasonCode: 'Free text <b>' }),
    ).rejects.toThrow(TypeError);
    expect(await rowOf(row.id)).toEqual(row);
  });

  it('concurrency: of simultaneous transitions that exclude each other, exactly one wins', async () => {
    // both only from request_retrieved: whichever comes second finds the other's state
    const row = await sessionIn('request_retrieved');
    const results = await Promise.all([
      lifecycle().transition(
        { sessionId: row.id },
        'response_received',
        optionsFor('response_received'),
      ),
      lifecycle().transition({ sessionId: row.id }, 'declined', optionsFor('declined')),
      lifecycle().transition(
        { sessionId: row.id },
        'response_received',
        optionsFor('response_received'),
      ),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await eventsOf(row.id)).toHaveLength(1);
    expect((await rowOf(row.id)).version).toBe(2);
  });

  it('lazy expiry: a transition of an overdue session expires it first and is refused', async () => {
    const row = await sessionIn('request_retrieved');
    now = EXPIRES; // the end is inclusive
    const result = await lifecycle().transition(
      { sessionId: row.id },
      'response_received',
      optionsFor('response_received'),
    );
    expect(result).toMatchObject({
      ok: false,
      reason: 'not-allowed',
      session: { status: 'expired' },
    });
    expect(await rowOf(row.id)).toMatchObject({
      status: 'expired',
      completedAt: EXPIRES,
      version: 2,
    });
    expect((await eventsOf(row.id)).map((e) => [e.fromStatus, e.toStatus])).toEqual([
      ['request_retrieved', 'expired'],
    ]);
  });

  it('lazy expiry of an organisation: every overdue active session, none of another, none that is final', async () => {
    const overdue = new Date(NOW.getTime() - 1000);
    const mine = await Promise.all(ACTIVE_STATES.map((state) => sessionIn(state, overdue)));
    const done = await sessionIn('cancelled', overdue);
    const open = await sessionIn('pending');
    const expired = await lifecycle().expireOverdue({ organisationId: 'agency-a' });
    expect(expired).toBeGreaterThanOrEqual(3);
    for (const row of mine) expect((await rowOf(row.id)).status).toBe('expired');
    expect((await rowOf(done.id)).status).toBe('cancelled');
    expect((await rowOf(open.id)).status).toBe('pending');
    expect(await lifecycle().expireOverdue({ organisationId: 'agency-a' })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('responseBody(): what the holder is told (Decision 049)', () => {
  it.each(VERIFICATION_SESSION_STATES)('%s', (status) => {
    const expected =
      status === 'verified'
        ? { univault_outcome: 'accepted' }
        : status === 'rejected'
          ? { univault_outcome: 'rejected' }
          : {};
    // a decline, or a session cancelled / expired while it was checked: nothing to tell
    expect(responseBody({ status })).toEqual(expected);
  });
});

// ---------------------------------------------------------------------------
describe('the wallet’s answer (response_uri, direct_post)', () => {
  it('a presentation: 200 { univault_outcome }, response_received, then checked in the same request (this one is no credential: rejected); nothing of it is stored, logged or returned', async () => {
    const { sessionId, answerPath, state } = await retrieved();
    later(20);
    const res = await answer(answerPath, { vp_token: VP_TOKEN, state });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ univault_outcome: 'rejected' }); // never the reason (malformed_credential)
    expect(res.text).not.toContain('malformed');
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers['cache-control']).toBe('no-store');
    const row = await rowOf(sessionId);
    expect(row).toMatchObject({
      status: 'rejected',
      version: 4,
      responseReceivedAt: now,
      completedAt: now,
      outcomeReasonCode: 'malformed_credential',
    });
    // the last two at the same instant of the test clock: any order
    const history = (await eventsOf(sessionId)).map((e) => [
      e.fromStatus,
      e.toStatus,
      e.reasonCode,
    ]);
    expect(history).toHaveLength(4);
    expect(history).toEqual(
      expect.arrayContaining([
        [null, 'pending', null],
        ['pending', 'request_retrieved', null],
        ['request_retrieved', 'response_received', null],
        ['response_received', 'rejected', 'malformed_credential'],
      ]),
    );
    const stored = JSON.stringify([row, await eventsOf(sessionId)]);
    for (const secret of ['secret-payload', 'secret-disclosure', 'kb.jwt', state])
      expect(logged.join('')).not.toContain(secret);
    for (const secret of ['secret-payload', 'secret-disclosure', 'kb.jwt'])
      expect(stored).not.toContain(secret);
    expect(logged.join('')).toContain('"to":"rejected"');
  });

  it('a decline (access_denied): declined with that code; the description is neither kept nor logged', async () => {
    const { sessionId, answerPath, state } = await retrieved();
    const res = await answer(answerPath, {
      error: 'access_denied',
      error_description: 'holder said no – private words',
      state,
    });
    expect([res.status, res.body]).toEqual([200, {}]); // a decline has no outcome to tell (Decision 049)
    expect(await rowOf(sessionId)).toMatchObject({
      status: 'declined',
      outcomeReasonCode: 'access_denied',
      completedAt: now,
      responseReceivedAt: null,
      version: 3,
    });
    expect((await eventsOf(sessionId)).find((e) => e.toStatus === 'declined')).toMatchObject({
      fromStatus: 'request_retrieved',
      reasonCode: 'access_denied',
    });
    expect(logged.join('')).not.toContain('private words');
    expect(JSON.stringify(await rowOf(sessionId))).not.toContain('private words');
  });

  it.each([...WALLET_ERROR_CODES])('the OpenID4VP error %s is kept as it is', async (error) => {
    const { sessionId, answerPath, state } = await retrieved();
    expect((await answer(answerPath, { error, state })).status).toBe(200);
    expect((await rowOf(sessionId)).outcomeReasonCode).toBe(error);
  });

  it.each(['server_error', 'Access_Denied', 'x'.repeat(100), 'drop table; <b>'])(
    'any other error code (%s) is kept as the generic wallet_error',
    async (error) => {
      const { sessionId, answerPath, state } = await retrieved();
      expect((await answer(answerPath, { error, state })).status).toBe(200);
      expect(await rowOf(sessionId)).toMatchObject({
        status: 'declined',
        outcomeReasonCode: 'wallet_error',
      });
      expect(walletErrorCode(error)).toBe('wallet_error');
    },
  );

  it.each<[string, (state: string) => Record<string, string>]>([
    ['no state', () => ({ vp_token: VP_TOKEN })],
    ['an empty state', () => ({ vp_token: VP_TOKEN, state: '' })],
    ['neither presentation nor error', (state) => ({ state })],
    ['both', (state) => ({ vp_token: VP_TOKEN, error: 'access_denied', state })],
    ['a vp_token of one character', (state) => ({ vp_token: 'x', state })],
  ])('malformed form (%s): invalid_request, nothing changes', async (_label, form) => {
    const { sessionId, answerPath, state } = await retrieved();
    const before = await rowOf(sessionId);
    refused(await answer(answerPath, form(state)), 'The response is malformed');
    expect(await rowOf(sessionId)).toEqual(before);
  });

  it.each([
    ['no JSON', 'eyJ.x.y~'],
    ['a list', '["a"]'],
    ['no queries', '{}'],
    ['a query with no presentation', '{"employment":[]}'],
    ['another kind of id', '{"a b":["x"]}'],
  ])(
    'a vp_token that is no DCQL answer (%s): the session is rejected with malformed_presentation, 200 rejected without the reason',
    async (_label, vpToken) => {
      const { sessionId, answerPath, state } = await retrieved();
      const res = await answer(answerPath, { vp_token: vpToken, state });
      expect([res.status, res.body]).toEqual([200, { univault_outcome: 'rejected' }]);
      expect(await rowOf(sessionId)).toMatchObject({
        status: 'rejected',
        outcomeReasonCode: 'malformed_presentation',
      });
    },
  );

  it('not form-encoded, too large, or a malformed address: refused, nothing changes', async () => {
    const { sessionId, answerPath, state } = await retrieved();
    const before = await rowOf(sessionId);
    const json = await request(t.app)
      .post(answerPath)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ vp_token: VP_TOKEN, state }));
    refused(json, 'The response is malformed');
    const broken = await request(t.app)
      .post(answerPath)
      .set('Content-Type', 'application/x-www-form-urlencoded; charset=koi8-r')
      .send('state=x');
    expect(broken.status).toBe(400); // an unknown charset
    const large = await answer(answerPath, { vp_token: 'x'.repeat(300_000), state });
    expect(large.status).toBe(413);
    expect(large.body.error).toBe('invalid_request');
    refused(
      await answer('/api/v1/verifications/short/response', { error: 'access_denied', state }),
    );
    expect(await rowOf(sessionId)).toEqual(before);
  });

  it('another state, an unknown address, or a request that was never fetched: refused, nothing changes', async () => {
    const { sessionId, answerPath } = await retrieved();
    const before = await rowOf(sessionId);
    refused(await answer(answerPath, { error: 'access_denied', state: 'S'.repeat(43) }));
    refused(await answer(answerPath, { error: 'access_denied', state: 'short' }));
    expect(await rowOf(sessionId)).toEqual(before);
    refused(
      await answer(`/api/v1/verifications/${'U'.repeat(43)}/response`, {
        error: 'access_denied',
        state: 'x',
      }),
    );
    const fresh = await opened();
    const pending = await rowOf(fresh.sessionId);
    refused(await answer(fresh.answerPath, { vp_token: VP_TOKEN, state: pending.state }));
    expect(await rowOf(fresh.sessionId)).toEqual(pending);
  });

  it('a second answer, an answer after a cancellation, after the end: refused; the late one expires it', async () => {
    const first = await retrieved();
    expect(
      (await answer(first.answerPath, { vp_token: VP_TOKEN, state: first.state })).status,
    ).toBe(200);
    const received = await rowOf(first.sessionId);
    refused(await answer(first.answerPath, { error: 'access_denied', state: first.state }));
    expect(await rowOf(first.sessionId)).toEqual(received);

    const cancelled = await retrieved();
    expect((await cancel(cancelled.sessionId)).status).toBe(200);
    const after = await rowOf(cancelled.sessionId);
    refused(await answer(cancelled.answerPath, { vp_token: VP_TOKEN, state: cancelled.state }));
    expect(await rowOf(cancelled.sessionId)).toEqual(after);

    const late = await retrieved();
    later(300);
    refused(await answer(late.answerPath, { vp_token: VP_TOKEN, state: late.state }));
    expect(await rowOf(late.sessionId)).toMatchObject({
      status: 'expired',
      responseReceivedAt: null,
    });
  });

  it('two answers at once: exactly one wins', async () => {
    const { sessionId, answerPath, state } = await retrieved();
    const results = await Promise.all([
      answer(answerPath, { vp_token: VP_TOKEN, state }),
      answer(answerPath, { error: 'access_denied', state }),
      answer(answerPath, { vp_token: VP_TOKEN, state }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400, 400]);
    const transitions = (await eventsOf(sessionId)).filter(
      (e) => e.fromStatus === 'request_retrieved',
    );
    expect(transitions).toHaveLength(1);
  });

  it('a request_uri fetched after the answer is refused (the request was used)', async () => {
    const { path, answerPath, state } = await retrieved();
    await answer(answerPath, { error: 'access_denied', state });
    expect((await request(t.app).get(path)).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
describe('GET /verifier/sessions/:id/status', () => {
  it('what the waiting screen needs, at every step; never a secret, never a claim', async () => {
    const { sessionId, path, answerPath } = await opened();
    const first = await statusOf(sessionId);
    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.body).toEqual({
      id: sessionId,
      state: 'pending',
      version: 1,
      templateId: EMPLOYMENT,
      templateName: { en: 'Employment verification', si: expect.any(String) },
      createdAt: NOW.toISOString(),
      expiresAt: EXPIRES.toISOString(),
      serverTime: NOW.toISOString(),
      requestRetrievedAt: null,
      responseReceivedAt: null,
      completedAt: null,
      outcome: null,
    });
    later(10);
    await request(t.app).get(path);
    const state = (await rowOf(sessionId)).state;
    expect((await statusOf(sessionId)).body).toMatchObject({
      state: 'request_retrieved',
      version: 2,
      requestRetrievedAt: now.toISOString(),
    });
    later(20);
    await answer(answerPath, { error: 'access_denied', state });
    const declined = await statusOf(sessionId);
    expect(declined.body).toMatchObject({
      state: 'declined',
      version: 3,
      completedAt: now.toISOString(),
      outcome: { result: 'declined', reasonCode: 'access_denied' },
    });
    for (const body of [first.body, declined.body]) {
      const keys = keysOf(body);
      for (const forbidden of FORBIDDEN_KEYS) expect(keys).not.toContain(forbidden);
      expect(JSON.stringify(body)).not.toContain(state);
    }
  });

  it('?sinceVersion: 204 without a body while nothing changed, the status once it did', async () => {
    const { sessionId, path } = await opened();
    const same = await statusOf(sessionId, STAFF.agencyOfficer, '?sinceVersion=1');
    expect(same.status).toBe(204);
    expect(same.text).toBe('');
    expect(same.headers['cache-control']).toBe('no-store');
    await request(t.app).get(path);
    const changed = await statusOf(sessionId, STAFF.agencyOfficer, '?sinceVersion=1');
    expect([changed.status, changed.body.version]).toEqual([200, 2]);
    expect((await statusOf(sessionId, STAFF.agencyOfficer, '?sinceVersion=2')).status).toBe(204);
    // expiry is a change too, found by the poll itself
    later(300);
    const expired = await statusOf(sessionId, STAFF.agencyOfficer, '?sinceVersion=2');
    expect(expired.body).toMatchObject({ state: 'expired', version: 3, outcome: null });
    for (const bad of ['0', '-1', 'x', '1.5', '9999999999'])
      expect((await statusOf(sessionId, STAFF.agencyOfficer, `?sinceVersion=${bad}`)).status).toBe(
        400,
      );
  });

  it('either role; another organisation’s or an unknown session is the same 404, never 403', async () => {
    const { sessionId } = await opened();
    expect((await statusOf(sessionId, STAFF.agencyAdmin)).status).toBe(200);
    const unknown = await statusOf(UNKNOWN);
    expect(unknown.status).toBe(404);
    for (const email of [STAFF.shopOfficer, STAFF.bankVerifierOfficer]) {
      const other = await statusOf(sessionId, email);
      expect(other.status).toBe(404);
      expect(other.body.error).toMatchObject({
        code: unknown.body.error.code,
        message: unknown.body.error.message,
      });
    }
    expect((await statusOf('not-a-uuid')).status).toBe(400);
  });

  it('without a token, or with an issuer portal token: 401', async () => {
    const { sessionId } = await opened();
    const path = `/api/v1/verifier/sessions/${sessionId}/status`;
    expect((await request(t.app).get(path)).status).toBe(401);
    // the bank's admin has a role in both portals: the issuer token still does not count here
    const issuer = await request(t.app)
      .get(path)
      .set(await bearer(STAFF.bankAdmin, 'issuer'));
    expect(issuer.status).toBe(401);
  });

  it('rate limited per staff member', async () => {
    const limited = await authedTestApp({
      PUBLIC_BASE_URL: BASE,
      VERIFIER_STATUS_RATE_LIMIT_MAX: '2',
    });
    const token = async (email: string) => ({
      Authorization: `Bearer ${await limited.tokenFor(email, 'verifier')}`,
    });
    const officer = await token(STAFF.agencyOfficer);
    const path = `/api/v1/verifier/sessions/${UNKNOWN}/status`;
    const statuses = [];
    for (let i = 0; i < 3; i += 1)
      statuses.push((await request(limited.app).get(path).set(officer)).status);
    expect(statuses).toEqual([404, 404, 429]);
    // another staff member has a budget of their own
    expect(
      (
        await request(limited.app)
          .get(path)
          .set(await token(STAFF.agencyAdmin))
      ).status,
    ).toBe(404);
    await limited.database.close();
  });
});

// ---------------------------------------------------------------------------
describe('GET /verifier/sessions?status=active|recent', () => {
  it('active: not final, own organisation (an administrator: all of it), newest first, with who started it; recent: final in 24 hours', async () => {
    // a fresh organisation clock: everything before is long over
    now = new Date('2026-12-05T10:00:00.000Z');
    const start = now.getTime();
    const at = (seconds: number) => {
      now = new Date(start + seconds * 1000);
    };
    const a = await opened();
    at(1);
    const b = await retrieved(STAFF.agencyAdmin);
    at(2);
    const c = await opened();
    await cancel(c.sessionId);
    const shop = await opened(STAFF.shopOfficer, 'age-verification');
    at(3);
    const active = await list('active', STAFF.agencyAdmin);
    expect(active.status).toBe(200);
    expect(active.headers['cache-control']).toBe('no-store');
    const [officer] = await t.database.db
      .select()
      .from(organisationStaff)
      .where(eq(organisationStaff.email, STAFF.agencyAdmin));
    expect(active.body.sessions.map((s: { id: string }) => s.id)).toEqual([
      b.sessionId,
      a.sessionId,
    ]);
    expect(active.body.sessions[0]).toEqual({
      id: b.sessionId,
      state: 'request_retrieved',
      version: 2,
      templateId: EMPLOYMENT,
      templateName: { en: 'Employment verification', si: expect.any(String) },
      createdBy: officer!.displayName,
      createdAt: new Date(start + 1000).toISOString(),
      expiresAt: expect.any(String),
      completedAt: null,
    });
    expect(active.body.serverTime).toBe(now.toISOString());
    expect((await list(undefined, STAFF.agencyAdmin)).body).toEqual(active.body); // active is the default

    const recent = await list('recent', STAFF.agencyAdmin);
    expect(recent.body.sessions.map((s: { id: string }) => s.id)).toEqual([c.sessionId]);
    expect(recent.body.sessions[0]).toMatchObject({ state: 'cancelled', version: 2 });
    // Decision 045: an officer sees only the sessions they started (b is the administrator's)
    const ids = async (status: string) =>
      ((await list(status)).body.sessions as { id: string }[]).map(({ id }) => id);
    expect(await ids('active')).toEqual([a.sessionId]);
    expect(await ids('recent')).toEqual([c.sessionId]);
    for (const body of [active.body, recent.body]) {
      const keys = keysOf(body);
      for (const forbidden of FORBIDDEN_KEYS) expect(keys).not.toContain(forbidden);
      expect(JSON.stringify(body)).not.toContain(STAFF.agencyAdmin);
    }
    expect(JSON.stringify((await list('active', STAFF.shopOfficer)).body)).not.toContain(
      a.sessionId,
    );
    expect((await list('active', STAFF.shopOfficer)).body.sessions[0].id).toBe(shop.sessionId);

    // a list expires what is over; recent keeps 24 hours
    at(400);
    const afterEnd = await list('recent', STAFF.agencyAdmin);
    expect(afterEnd.body.sessions.map((s: { id: string }) => s.id)).toEqual(
      expect.arrayContaining([a.sessionId, b.sessionId, c.sessionId]),
    );
    expect((await list('active', STAFF.agencyAdmin)).body.sessions).toEqual([]);
    at(2 + 24 * 3600 + 1);
    const nextDay = (await list('recent', STAFF.agencyAdmin)).body.sessions.map(
      (s: { id: string }) => s.id,
    );
    expect(nextDay).not.toContain(c.sessionId); // ended at +2 s
    expect(nextDay).toContain(a.sessionId); // expired at +300 s
  });

  it('at most 50', async () => {
    now = new Date('2026-12-07T10:00:00.000Z');
    for (let i = 0; i < LIST_LIMIT + 1; i += 1) await opened(STAFF.shopOfficer, 'age-verification');
    expect((await list('active', STAFF.shopOfficer)).body.sessions).toHaveLength(LIST_LIMIT);
  });

  it('another filter: 400; without a token: 401', async () => {
    expect((await list('all')).status).toBe(400);
    expect((await request(t.app).get('/api/v1/verifier/sessions?status=active')).status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
describe('POST /verifier/sessions/:id/cancel', () => {
  it.each(['pending', 'request_retrieved', 'response_received'] as const)(
    'from %s: cancelled; the request_uri and the response_uri stop working',
    async (from) => {
      const session = await opened();
      if (from !== 'pending') await request(t.app).get(session.path);
      const state = (await rowOf(session.sessionId)).state;
      // A wallet's answer is checked in its own request: only the lifecycle can hold a session here
      if (from === 'response_received')
        await createSessionLifecycle(t.database.db, { now: () => now }).transition(
          { sessionId: session.sessionId },
          'response_received',
          { set: { responseReceivedAt: now } },
        );
      expect((await rowOf(session.sessionId)).status).toBe(from);
      const res = await cancel(session.sessionId);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'cancelled', completedAt: now.toISOString() });
      expect((await request(t.app).get(session.path)).status).toBe(404);
      refused(await answer(session.answerPath, { error: 'access_denied', state }));
      expect((await statusOf(session.sessionId)).body).toMatchObject({
        state: 'cancelled',
        outcome: null,
      });
    },
  );

  it('not from a final state (409 with the state); another organisation’s: 404', async () => {
    const { sessionId, answerPath, state } = await retrieved();
    await answer(answerPath, { error: 'access_denied', state });
    const res = await cancel(sessionId);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'VERIFICATION_SESSION_NOT_ACTIVE',
      details: { status: 'declined' },
    });
    const other = await opened();
    expect((await cancel(other.sessionId, STAFF.shopAdmin)).status).toBe(404);
    expect((await rowOf(other.sessionId)).status).toBe('pending');
  });
});

// ---------------------------------------------------------------------------
describe('edges', () => {
  it('the last two fetches at once: one gets the request, the other is refused', async () => {
    const { path, sessionId } = await opened();
    expect((await request(t.app).get(path)).status).toBe(200);
    expect((await request(t.app).get(path)).status).toBe(200);
    const both = await Promise.all([request(t.app).get(path), request(t.app).get(path)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
    expect(await rowOf(sessionId)).toMatchObject({ fetches: 3, version: 2 });
  });

  it('a template version that no longer exists: the status says so with templateName null', async () => {
    const { sessionId } = await opened();
    await t.database.db
      .update(verificationSessions)
      .set({ templateVersion: 99 })
      .where(eq(verificationSessions.id, sessionId));
    expect((await statusOf(sessionId)).body).toMatchObject({
      templateName: null,
      state: 'pending',
    });
  });

  it('the answer without a database: 503 in OAuth format', async () => {
    const bare = createApp(testConfig(), pino({ level: 'silent' }));
    const unavailable = await request(bare)
      .post(`/api/v1/verifications/${'C'.repeat(43)}/response`)
      .type('form')
      .send({ error: 'access_denied', state: 'x' });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({
      error: 'temporarily_unavailable',
      error_description: 'Verification is not available',
    });
  });

  it('an unexpected failure of the answer goes to the general handler (500), without the body', async () => {
    const failing = {
      receiveResponse: () => Promise.reject(new Error('database is down')),
    } as unknown as VerificationSessionsService;
    const app = express();
    app.use(verificationsRouter({ sessions: failing, rateLimit: { max: 100, windowMinutes: 1 } }));
    let seen: unknown;
    app.use(((err, _req, res, _next) => {
      seen = err;
      res.status(500).json({ error: 'server_error' });
    }) as express.ErrorRequestHandler);
    const res = await request(app)
      .post(`/api/v1/verifications/${'C'.repeat(43)}/response`)
      .type('form')
      .send({ vp_token: VP_TOKEN, state: 'x' });
    expect(res.status).toBe(500);
    expect((seen as Error).message).toBe('database is down');
  });
});
