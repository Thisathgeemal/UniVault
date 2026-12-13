/**
 * Verification events through the real backend (migrations 0024 and 0025, Decisions 062-064 and 067): every event type with its
 * fields (accepted, rejected with several failed checks, declined, expired, cancelled, every refusal, the fetch limit,
 * a result viewed), the same-transaction rule, the deny-list scan of every stored row, the hints, and
 * GET /api/v1/verifier/events (administrators only, own organisation, pages, no network hint).
 */
import { asc, desc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  credentialRecords,
  verificationEvents,
  verificationSessionEvents,
} from '../src/db/schema.js';
import { EXPORT_COLUMN_NAMES, formatRows } from '../src/analytics/dataset.js';
import { exportRows } from '../src/analytics/cli.js';
import { failedReasonCodes, verifyEventChains } from '../src/services/verification-events.js';
import { STAFF } from './auth-helpers.js';
import {
  createVerificationWorld,
  EMPLOYMENT_NAMES,
  UNKNOWN_HANDLE,
  vpToken,
  type VerificationWorld,
} from './verification-world.js';

const WALLET = { 'UniVault-Wallet': 'android/1.0.0' };
const HINT = /^[0-9a-f]{32}$/;
/** THE allow-list of stored columns (Decision 062): a new column must be added here on purpose. */
const COLUMNS = [
  // migration 0028 (schema version 5, Decision 083): only anomaly_scored rows hold them (an advisory score, codes only)
  'anomalyContractVersion',
  'anomalyLabel',
  'anomalyLatencyMs',
  'anomalyModelVersion',
  'anomalyNotScoredReason',
  'anomalyReasons',
  'anomalyScore',
  'anomalyScoredAt',
  'anomalyStatus',
  'anomalyThreshold',
  'chainKey',
  'chainSeq',
  'credentialDistinctVerifiers1h',
  'credentialType',
  'credentialVerifications1h',
  'devicePlatform',
  'deviceUnrecognised',
  'eventHash',
  'eventType',
  'fetchAfterCreateMs',
  'handlingMs',
  'id',
  'issuerOrgId',
  'networkHint',
  'occurredAt',
  'orgDistinctCredentials1h',
  'orgId',
  'orgSecondsSinceLastSession',
  'outcome',
  'prevHash',
  'reasonCodes',
  'requestFetchCount',
  'requestObjectMs',
  'responseAfterFetchMs',
  'schemaVersion',
  'scoredEventId',
  'sessionId',
  'statusAgeSeconds',
  'statusResult',
  'templateId',
  'templateVersion',
  'verificationDurationMs',
  'walletVersion',
];

let world: VerificationWorld;
/** Every secret a wallet saw in these tests: none of it may be stored. */
const secrets: string[] = [];

const app = () => world.t.app;
const eventsOf = (sessionId: string) =>
  world.t.database.db
    .select()
    .from(verificationEvents)
    .where(eq(verificationEvents.sessionId, sessionId))
    .orderBy(asc(verificationEvents.chainSeq));
const lastPlatformEvent = async () =>
  (
    await world.t.database.db
      .select()
      .from(verificationEvents)
      .where(eq(verificationEvents.chainKey, 'platform'))
      .orderBy(desc(verificationEvents.chainSeq))
      .limit(1)
  )[0];
/** The request object (application/oauth-authz-req+jwt) as text: superagent buffers only types it knows. */
const asText = ((
  r: { setEncoding: (e: string) => void; on: (e: string, f: (c?: string) => void) => void },
  done: (e: null, b: string) => void,
) => {
  let text = '';
  r.setEncoding('utf8');
  r.on('data', (chunk?: string) => (text += chunk ?? ''));
  r.on('end', () => done(null, text));
}) as unknown as Parameters<request.Test['parse']>[0];
/** The wallet's fetch, with its header (or another / none). */
async function walletFetch(path: string, headers: Record<string, string> = WALLET) {
  const res = await request(app()).get(path).set(headers).buffer(true).parse(asText);
  if (res.status !== 200) return { status: res.status, nonce: '', state: '', clientId: '' };
  const payload = JSON.parse(
    Buffer.from((res.body as string).split('.')[1]!, 'base64url').toString('utf8'),
  ) as { nonce: string; state: string; client_id: string };
  secrets.push(payload.nonce, payload.state, path.split('/')[4]!);
  return { status: 200, nonce: payload.nonce, state: payload.state, clientId: payload.client_id };
}
const walletAnswer = (path: string, form: Record<string, string>, headers = WALLET) =>
  request(app()).post(path).set(headers).type('form').send(form);
/** A session answered with a valid presentation (accepted). */
async function accepted(email: string = STAFF.agencyOfficer) {
  const session = await world.opened(email);
  const fetched = await walletFetch(session.path);
  const token = await world.presentation(EMPLOYMENT_NAMES, fetched);
  const res = await walletAnswer(session.answerPath, {
    vp_token: vpToken(token),
    state: fetched.state,
  });
  expect(res.body).toEqual({ univault_outcome: 'accepted' });
  return { ...session, ...fetched };
}

beforeAll(async () => {
  world = await createVerificationWorld();
});
afterAll(async () => {
  await world.close();
});

describe('one event per step, with its fields', () => {
  it('accepted: created → request_retrieved → response_received → verified, then result_viewed', async () => {
    const session = await accepted();
    const events = await eventsOf(session.sessionId);
    expect(events.map((e) => e.eventType)).toEqual([
      'session_created',
      'request_retrieved',
      'response_received',
      'verified',
    ]);
    const [created, retrieved, received, verified] = events;
    expect(created).toMatchObject({
      orgId: 'agency-a',
      chainKey: 'org:agency-a',
      templateId: 'employment-verification',
      templateVersion: 1,
      outcome: null,
      reasonCodes: [],
      requestFetchCount: 0,
      devicePlatform: null,
      networkHint: null,
      schemaVersion: 5,
      handlingMs: null,
      requestObjectMs: null,
    });
    expect(retrieved).toMatchObject({
      requestFetchCount: 1,
      devicePlatform: 'android',
      walletVersion: '1.0.0',
      outcome: null,
    });
    expect(retrieved!.networkHint).toMatch(HINT);
    expect(retrieved!.fetchAfterCreateMs).toBeGreaterThanOrEqual(0);
    // NFR-07 (Decision 067): the request_uri's own work on the fetch, nothing on the others
    expect(Number.isInteger(retrieved!.requestObjectMs)).toBe(true);
    expect(retrieved!.requestObjectMs).toBeGreaterThanOrEqual(0);
    expect(retrieved!.handlingMs).toBeNull();
    expect(received).toMatchObject({ handlingMs: null, requestObjectMs: null });
    expect(received).toMatchObject({
      devicePlatform: 'android',
      networkHint: retrieved!.networkHint,
    });
    expect(received!.responseAfterFetchMs).toBeGreaterThanOrEqual(0);
    expect(verified).toMatchObject({
      outcome: 'accepted',
      reasonCodes: [],
      credentialType: 'urn:univault:vct:EmploymentCredential:1',
      issuerOrgId: 'employer-a',
      statusResult: 'active',
      statusAgeSeconds: 0,
      requestFetchCount: 1,
      devicePlatform: 'android',
      networkHint: retrieved!.networkHint,
    });
    expect(Number.isInteger(verified!.verificationDurationMs)).toBe(true);
    expect(verified!.verificationDurationMs).toBeGreaterThanOrEqual(0);
    // the response endpoint's own work contains the check
    expect(Number.isInteger(verified!.handlingMs)).toBe(true);
    expect(verified!.handlingMs!).toBeGreaterThanOrEqual(verified!.verificationDurationMs!);
    expect(verified!.requestObjectMs).toBeNull();

    expect((await world.resultOf(session.sessionId)).status).toBe(200);
    const viewed = (await eventsOf(session.sessionId)).at(-1)!;
    expect(viewed).toMatchObject({
      eventType: 'result_viewed',
      outcome: 'accepted',
      credentialType: 'urn:univault:vct:EmploymentCredential:1',
      statusResult: 'active',
      devicePlatform: null,
      networkHint: null,
    });
  });

  it('rejected for several reasons: EVERY failed check in reason_codes, the session keeps the first', async () => {
    world.statusLookupFails = true;
    try {
      const session = await world.opened();
      const fetched = await walletFetch(session.path);
      const token = await world.presentation(EMPLOYMENT_NAMES, {
        ...fetched,
        nonce: 'not-the-nonce',
      });
      const res = await walletAnswer(session.answerPath, {
        vp_token: vpToken(token),
        state: fetched.state,
      });
      expect(res.body).toEqual({ univault_outcome: 'rejected' });
      const rejected = (await eventsOf(session.sessionId)).at(-1)!;
      const result = (await world.resultRow(session.sessionId))!;
      expect(rejected.eventType).toBe('rejected');
      expect(rejected.outcome).toBe('rejected');
      expect(rejected.reasonCodes).toEqual(failedReasonCodes(result.checks));
      expect(rejected.reasonCodes).toEqual(
        expect.arrayContaining(['wrong_nonce', 'status_unavailable']),
      );
      expect((await world.sessionRow(session.sessionId)).outcomeReasonCode).toBe(
        rejected.reasonCodes[0],
      );
      expect(rejected.statusResult).toBe('unavailable');
    } finally {
      world.statusLookupFails = false;
    }
  });

  it('declined: the whitelisted wallet error as its code', async () => {
    const session = await world.opened();
    const fetched = await walletFetch(session.path);
    expect(
      (await walletAnswer(session.answerPath, { error: 'access_denied', state: fetched.state }))
        .status,
    ).toBe(200);
    expect((await eventsOf(session.sessionId)).at(-1)).toMatchObject({
      eventType: 'declined',
      outcome: 'declined',
      reasonCodes: ['access_denied'],
      devicePlatform: 'android',
      requestFetchCount: 1,
      verificationDurationMs: null,
    });
    expect((await eventsOf(session.sessionId)).at(-1)!.handlingMs).toBeGreaterThanOrEqual(0);
    const other = await world.opened();
    const again = await walletFetch(other.path);
    await walletAnswer(other.answerPath, { error: 'my own words', state: again.state });
    expect((await eventsOf(other.sessionId)).at(-1)!.reasonCodes).toEqual(['wallet_error']);
  });

  it('expired (lazily, by the next read): no fetch, no hints', async () => {
    const session = await world.opened();
    const start = world.now;
    world.now = new Date(start.getTime() + 301_000);
    try {
      const status = await request(app())
        .get(`/api/v1/verifier/sessions/${session.sessionId}/status`)
        .set(await world.bearer(STAFF.agencyOfficer));
      expect(status.body.state).toBe('expired');
    } finally {
      world.now = start;
    }
    expect((await eventsOf(session.sessionId)).map((e) => [e.eventType, e.outcome])).toEqual([
      ['session_created', null],
      ['expired', 'expired'],
    ]);
  });

  it('cancelled; a refused second cancel writes nothing', async () => {
    const session = await world.opened();
    const cancel = async () =>
      request(app())
        .post(`/api/v1/verifier/sessions/${session.sessionId}/cancel`)
        .set(await world.bearer(STAFF.agencyOfficer));
    expect((await cancel()).status).toBe(200);
    expect((await cancel()).status).toBe(409);
    expect((await eventsOf(session.sessionId)).map((e) => e.eventType)).toEqual([
      'session_created',
      'cancelled',
    ]);
  });

  it('every fetch is recorded with its count; over the limit: request_fetch_limit_exceeded, same 404', async () => {
    const session = await world.opened();
    for (let i = 0; i < 3; i += 1) expect((await walletFetch(session.path)).status).toBe(200);
    expect((await walletFetch(session.path)).status).toBe(404);
    expect((await walletFetch(session.path, {})).status).toBe(404);
    const events = await eventsOf(session.sessionId);
    expect(events.map((e) => [e.eventType, e.requestFetchCount])).toEqual([
      ['session_created', 0],
      ['request_retrieved', 1],
      ['request_retrieved', 2],
      ['request_retrieved', 3],
      ['request_fetch_limit_exceeded', 3],
      ['request_fetch_limit_exceeded', 3],
    ]);
    expect(events[4]).toMatchObject({ devicePlatform: 'android', outcome: null });
    expect(events[4]!.networkHint).toMatch(HINT);
    expect(events[5]).toMatchObject({ devicePlatform: 'unknown', walletVersion: null });
    // every hand-out (first and again) has its own request_object_ms; a refused one has none
    for (const fetched of events.slice(1, 4))
      expect(fetched.requestObjectMs).toBeGreaterThanOrEqual(0);
    for (const refused of events.slice(4)) expect(refused.requestObjectMs).toBeNull();
  });
});

describe('Server-Timing on the two wallet answers (NFR-07, Decision 067)', () => {
  const DURATION = (metric: string) => new RegExp(`^${metric};dur=[0-9]+[.][0-9]$`);

  it('on by default outside production: request;dur= on the request object, handling;dur= on a checked answer and a decline', async () => {
    const session = await world.opened();
    const fetched = await request(app()).get(session.path).set(WALLET).buffer(true).parse(asText);
    expect(fetched.status).toBe(200);
    // a duration, nothing else: no description, no identifier
    expect(fetched.headers['server-timing']).toMatch(DURATION('request'));
    const payload = JSON.parse(
      Buffer.from((fetched.body as string).split('.')[1]!, 'base64url').toString('utf8'),
    ) as { nonce: string; state: string; client_id: string };
    secrets.push(payload.nonce, payload.state);
    const token = await world.presentation(EMPLOYMENT_NAMES, {
      nonce: payload.nonce,
      clientId: payload.client_id,
    });
    const answered = await walletAnswer(session.answerPath, {
      vp_token: vpToken(token),
      state: payload.state,
    });
    expect(answered.body).toEqual({ univault_outcome: 'accepted' });
    expect(answered.headers['server-timing']).toMatch(DURATION('handling'));

    const other = await world.opened();
    const again = await walletFetch(other.path);
    const declined = await walletAnswer(other.answerPath, {
      error: 'access_denied',
      state: again.state,
    });
    expect(declined.headers['server-timing']).toMatch(DURATION('handling'));
  });

  it('never on a refusal, nor on a staff route', async () => {
    const session = await world.opened();
    const refused = await walletAnswer(session.answerPath, { state: 'x'.repeat(43) });
    expect(refused.status).toBe(400);
    expect(refused.headers['server-timing']).toBeUndefined();
    const missing = await request(app()).get(
      '/api/v1/verifications/' + 'A'.repeat(43) + '/request',
    );
    expect(missing.status).toBe(404);
    expect(missing.headers['server-timing']).toBeUndefined();
    const status = await request(app())
      .get(`/api/v1/verifier/sessions/${session.sessionId}/status`)
      .set(await world.bearer(STAFF.agencyOfficer));
    expect(status.headers['server-timing']).toBeUndefined();
  });

  it('off when VERIFICATION_SERVER_TIMING=false (the production default)', async () => {
    const quiet = await createVerificationWorld({ VERIFICATION_SERVER_TIMING: 'false' });
    try {
      const session = await quiet.opened();
      const fetched = await request(quiet.t.app)
        .get(session.path)
        .set(WALLET)
        .buffer(true)
        .parse(asText);
      expect(fetched.status).toBe(200);
      expect(fetched.headers['server-timing']).toBeUndefined();
      const payload = JSON.parse(
        Buffer.from((fetched.body as string).split('.')[1]!, 'base64url').toString('utf8'),
      ) as { state: string };
      const declined = await request(quiet.t.app)
        .post(session.answerPath)
        .set(WALLET)
        .type('form')
        .send({ error: 'access_denied', state: payload.state });
      expect(declined.status).toBe(200);
      expect(declined.headers['server-timing']).toBeUndefined();
    } finally {
      await quiet.close();
    }
  });
});

describe('refused submissions (submission_refused)', () => {
  it('malformed: the session named by the address, its organisation', async () => {
    const session = await world.opened();
    await walletFetch(session.path);
    expect((await walletAnswer(session.answerPath, { vp_token: '{}' })).status).toBe(400);
    expect((await eventsOf(session.sessionId)).at(-1)).toMatchObject({
      eventType: 'submission_refused',
      outcome: 'refused',
      reasonCodes: ['malformed'],
      orgId: 'agency-a',
      devicePlatform: 'android',
    });
  });

  it('unknown_state: a wrong state for a real session, and an address that names none (platform chain)', async () => {
    const session = await world.opened();
    await walletFetch(session.path);
    expect(
      (await walletAnswer(session.answerPath, { error: 'access_denied', state: 'nope' })).status,
    ).toBe(400);
    expect((await eventsOf(session.sessionId)).at(-1)).toMatchObject({
      reasonCodes: ['unknown_state'],
      orgId: 'agency-a',
    });
    const answer = `/api/v1/verifications/${UNKNOWN_HANDLE}/response`;
    expect((await walletAnswer(answer, { error: 'access_denied', state: 'x' })).status).toBe(400);
    expect(await lastPlatformEvent()).toMatchObject({
      eventType: 'submission_refused',
      reasonCodes: ['unknown_state'],
      orgId: null,
      sessionId: null,
      templateId: null,
      chainKey: 'platform',
      devicePlatform: 'android',
    });
    // a malformed address: the same
    expect(
      (await walletAnswer('/api/v1/verifications/short/response', { state: 'x' })).status,
    ).toBe(400);
    expect(await lastPlatformEvent()).toMatchObject({
      reasonCodes: ['unknown_state'],
      orgId: null,
    });
  });

  it('session_closed: an answer to a session that has ended', async () => {
    const session = await accepted();
    const res = await walletAnswer(session.answerPath, {
      error: 'access_denied',
      state: session.state,
    });
    expect(res.status).toBe(400);
    expect((await eventsOf(session.sessionId)).at(-1)).toMatchObject({
      eventType: 'submission_refused',
      reasonCodes: ['session_closed'],
    });
  });

  it('oversized and unsupported_content_type: the answers are unchanged', async () => {
    const session = await world.opened();
    await walletFetch(session.path);
    const big = await request(app())
      .post(session.answerPath)
      .set(WALLET)
      .type('form')
      .send(`vp_token=${'a'.repeat(300_000)}&state=x`);
    expect(big.status).toBe(413);
    expect(big.body).toEqual({
      error: 'invalid_request',
      error_description: 'The response is malformed',
    });
    expect((await eventsOf(session.sessionId)).at(-1)!.reasonCodes).toEqual(['oversized']);
    const json = await request(app()).post(session.answerPath).set(WALLET).send({ state: 'x' });
    expect(json.status).toBe(400);
    expect(json.body).toEqual({
      error: 'invalid_request',
      error_description: 'The response is malformed',
    });
    expect((await eventsOf(session.sessionId)).at(-1)!.reasonCodes).toEqual([
      'unsupported_content_type',
    ]);
  });

  it('rate_limited: recorded once per window, not for every refused request', async () => {
    const limited = await createVerificationWorld({ VERIFICATION_RATE_LIMIT_MAX: '2' });
    try {
      const answer = `/api/v1/verifications/${UNKNOWN_HANDLE}/response`;
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1)
        statuses.push(
          (await request(limited.t.app).post(answer).type('form').send({ state: 'x', error: 'x' }))
            .status,
        );
      expect(statuses).toEqual([400, 400, 429, 429, 429]);
      const rows = await limited.t.database.db
        .select()
        .from(verificationEvents)
        .where(eq(verificationEvents.chainKey, 'platform'))
        .orderBy(asc(verificationEvents.chainSeq));
      expect(rows.map((r) => r.reasonCodes[0])).toEqual([
        'unknown_state',
        'unknown_state',
        'rate_limited',
      ]);
      expect(rows[2]).toMatchObject({ devicePlatform: 'unknown', orgId: null });
    } finally {
      await limited.close();
    }
  });
});

describe('same transaction as the change (Decision 062)', () => {
  const failOn = async (type: string) => {
    await world.t.database.db.execute(
      sql.raw(`CREATE FUNCTION test_fail_event() RETURNS trigger AS $$
        BEGIN IF NEW.event_type = '${type}' THEN RAISE EXCEPTION 'test: event refused'; END IF; RETURN NEW; END
        $$ LANGUAGE plpgsql`),
    );
    await world.t.database.db.execute(
      sql.raw(`CREATE TRIGGER test_fail_event BEFORE INSERT ON verification_events
        FOR EACH ROW EXECUTE FUNCTION test_fail_event()`),
    );
  };
  const restore = async () => {
    await world.t.database.db.execute(
      sql.raw('DROP TRIGGER test_fail_event ON verification_events'),
    );
    await world.t.database.db.execute(sql.raw('DROP FUNCTION test_fail_event()'));
  };

  it('an event that cannot be written rolls the transition back with it', async () => {
    const session = await world.opened();
    const cancel = async () =>
      request(app())
        .post(`/api/v1/verifier/sessions/${session.sessionId}/cancel`)
        .set(await world.bearer(STAFF.agencyOfficer));
    await failOn('cancelled');
    try {
      expect((await cancel()).status).toBe(500);
    } finally {
      await restore();
    }
    expect((await world.sessionRow(session.sessionId)).status).toBe('pending');
    const history = await world.t.database.db
      .select()
      .from(verificationSessionEvents)
      .where(eq(verificationSessionEvents.sessionId, session.sessionId));
    expect(history.map((h) => h.toStatus)).toEqual(['pending']);
    expect((await cancel()).status).toBe(200);
    expect((await eventsOf(session.sessionId)).map((e) => e.eventType)).toEqual([
      'session_created',
      'cancelled',
    ]);
  });

  it('a refusal whose event cannot be written: the same answer, a warning without data', async () => {
    const before = world.logged.length;
    await failOn('submission_refused');
    try {
      const res = await walletAnswer(`/api/v1/verifications/${UNKNOWN_HANDLE}/response`, {
        state: 'x',
        error: 'x',
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_request');
    } finally {
      await restore();
    }
    const warning = world.logged
      .slice(before)
      .find((l) => l.includes('Verification event not recorded'));
    expect(warning).toBeDefined();
    expect(warning).toContain('"eventType":"submission_refused"');
    expect(warning).not.toContain(UNKNOWN_HANDLE);
  });

  it('an over-limit fetch whose event cannot be written: the same 404, a warning without data', async () => {
    const session = await world.opened();
    for (let i = 0; i < 3; i += 1) expect((await walletFetch(session.path)).status).toBe(200);
    const before = world.logged.length;
    await failOn('request_fetch_limit_exceeded');
    try {
      expect((await walletFetch(session.path)).status).toBe(404);
    } finally {
      await restore();
    }
    const warning = world.logged
      .slice(before)
      .find((l) => l.includes('Verification event not recorded'));
    expect(warning).toContain('"eventType":"request_fetch_limit_exceeded"');
    expect(warning).not.toContain(session.path.split('/')[4]!);
    const events = await eventsOf(session.sessionId);
    expect(events.map((e) => e.eventType)).not.toContain('request_fetch_limit_exceeded');
  });
});

describe('hints (Decision 063)', () => {
  it('the same network: the same hint within a day, another the next day', async () => {
    const a = await world.opened();
    const b = await world.opened();
    await walletFetch(a.path);
    await walletFetch(b.path);
    const hintOf = async (id: string) =>
      (await eventsOf(id)).find((e) => e.eventType === 'request_retrieved')!.networkHint;
    expect(await hintOf(a.sessionId)).toBe(await hintOf(b.sessionId));
    const start = world.now;
    world.now = new Date(start.getTime() + 86_400_000);
    try {
      const c = await world.opened();
      await walletFetch(c.path);
      expect(await hintOf(c.sessionId)).toMatch(HINT);
      expect(await hintOf(c.sessionId)).not.toBe(await hintOf(a.sessionId));
    } finally {
      world.now = start;
    }
  });

  it('no header or a browser User-Agent instead: unknown, and the raw text is never stored', async () => {
    const session = await world.opened();
    await walletFetch(session.path, {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36',
      'UniVault-Wallet': 'Pixel 8; Android 14',
    });
    expect((await eventsOf(session.sessionId)).at(-1)).toMatchObject({
      devicePlatform: 'unknown',
      walletVersion: null,
    });
  });
});

describe('never stored (the deny-list scan of every row)', () => {
  it('only the allow-listed columns; no claim, token, nonce, state, handle, credential id, key, address or User-Agent', async () => {
    const rows = await world.t.database.db.select().from(verificationEvents);
    expect(rows.length).toBeGreaterThan(30);
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(COLUMNS);
    const stored = JSON.stringify(rows);
    const [credential] = await world.t.database.db
      .select({ thumbprint: credentialRecords.holderKeyThumbprint })
      .from(credentialRecords)
      .where(eq(credentialRecords.id, world.employment.id));
    const denied = [
      ...EMPLOYMENT_NAMES,
      'given_name',
      'family_name',
      'nic',
      world.employment.id,
      credential!.thumbprint!,
      ...secrets,
      '127.0.0.1',
      '::ffff',
      'Mozilla',
      'Pixel',
      'UniVault-Wallet',
      'android/1.0.0',
      'Bearer',
      '@',
      '~',
      'eyJ',
      'vp_token',
    ].filter((s) => s.length > 0);
    for (const value of denied) expect(stored, `stored: ${value}`).not.toContain(value);
    // the export (ids kept, so nothing is hidden by pseudonyms) holds none of it either
    const all = await exportRows(world.t.database, {
      from: new Date(0),
      to: new Date('2100-01-01T00:00:00Z'),
      keepIds: true,
    });
    expect(all).toHaveLength(rows.length);
    for (const format of ['csv', 'jsonl'] as const) {
      const file = formatRows(all, EXPORT_COLUMN_NAMES, format);
      for (const value of denied)
        expect(file, `exported (${format}): ${value}`).not.toContain(value);
    }
    // and no staff id (an officer is a person): only organisation ids
    const staff = (await world.t.database.db.execute(
      sql`SELECT id FROM organisation_staff`,
    )) as unknown as {
      rows: { id: string }[];
    };
    for (const { id } of staff.rows) expect(stored).not.toContain(id);
  });

  it('every chain still verifies after all of this', async () => {
    const reports = await verifyEventChains(world.t.database.db);
    expect(reports.length).toBeGreaterThan(0);
    expect(reports.every((r) => r.ok)).toBe(true);
  });
});

describe('GET /api/v1/verifier/events', () => {
  const list = async (query = '', email: string = STAFF.agencyAdmin) =>
    request(app())
      .get(`/api/v1/verifier/events${query}`)
      .set(await world.bearer(email));

  it("an administrator: the organisation's events, newest first, without hints or hashes", async () => {
    const res = await list('?limit=100');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const events = res.body.events as Record<string, unknown>[];
    expect(events.length).toBeGreaterThan(10);
    const body = JSON.stringify(res.body);
    for (const key of [
      'networkHint',
      'network_hint',
      'eventHash',
      'prevHash',
      'chainSeq',
      'chainKey',
    ])
      expect(body).not.toContain(key);
    expect(Object.keys(events[0]!).sort()).toEqual(
      [
        'credentialType',
        'device',
        'id',
        'issuerOrgId',
        'occurredAt',
        'outcome',
        'reasonCodes',
        'requestFetchCount',
        'sessionId',
        'statusAgeSeconds',
        'statusResult',
        'templateId',
        'templateVersion',
        'timings',
        'type',
      ].sort(),
    );
    expect(events.some((e) => e.type === 'verified')).toBe(true);
    expect(events.some((e) => e.type === 'submission_refused')).toBe(true);
    // the platform chain (refusals without a session) is nobody's
    expect(events.every((e) => e.sessionId !== null)).toBe(true);
  });

  it('pages with a cursor: every event once, in order', async () => {
    const all = (await list('?limit=100')).body.events as { id: string }[];
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: request.Response = await list(`?limit=7${cursor ? `&cursor=${cursor}` : ''}`);
      expect(page.status).toBe(200);
      expect(page.body.events.length).toBeLessThanOrEqual(7);
      seen.push(...(page.body.events as { id: string }[]).map((e) => e.id));
      cursor = page.body.nextCursor as string | null;
    } while (cursor);
    expect(seen).toEqual(all.map((e) => e.id).slice(0, seen.length));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('filters by type, outcome and time', async () => {
    const verified = await list('?type=verified,rejected');
    expect(
      verified.body.events.every((e: { type: string }) =>
        ['verified', 'rejected'].includes(e.type),
      ),
    ).toBe(true);
    const refused = await list('?outcome=refused');
    expect(refused.body.events.length).toBeGreaterThan(0);
    expect(refused.body.events.every((e: { outcome: string }) => e.outcome === 'refused')).toBe(
      true,
    );
    const future = new Date(world.now.getTime() + 2 * 86_400_000).toISOString();
    expect((await list(`?from=${encodeURIComponent(future)}`)).body.events).toEqual([]);
    expect((await list(`?to=${encodeURIComponent('2020-01-01T00:00:00Z')}`)).body.events).toEqual(
      [],
    );
  });

  it('refuses bad queries', async () => {
    expect((await list('?type=everything')).status).toBe(400);
    expect((await list('?outcome=maybe')).status).toBe(400);
    expect((await list('?limit=101')).status).toBe(400);
    expect((await list('?cursor=not-a-cursor')).status).toBe(400);
    const edited = Buffer.from('{"v":1,"s":0}').toString('base64url');
    expect((await list(`?cursor=${edited}`)).body.error.code).toBe('INVALID_CURSOR');
    expect((await list('?from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z')).status).toBe(400);
    expect((await list('?network=1')).status).toBe(400);
  });

  it('officers 403, another organisation sees only its own, no token 401', async () => {
    expect((await list('', STAFF.agencyOfficer)).status).toBe(403);
    const ours = new Set(
      ((await list('?limit=100')).body.events as { id: string }[]).map((e) => e.id),
    );
    const theirs = (await list('?limit=100', STAFF.shopAdmin)).body.events as { id: string }[];
    expect(theirs.every((e) => !ours.has(e.id))).toBe(true);
    expect((await request(app()).get('/api/v1/verifier/events')).status).toBe(401);
  });
});
