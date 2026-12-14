/**
 * Anomaly scoring in the verification pipeline (Decisions 082-084, docs/ai/integration.md), on a real backend
 * (verification-world.ts) with an AI client double:
 * - synchronous: verified / rejected with the AI saying normal, suspicious or nothing (every Not Scored path) → the outcome,
 *   the reason, the disclosed claims and the wallet's univault_outcome are exactly what they are without the AI; the
 *   anomaly fields are stored with the result (and returned by the result endpoint only) and an anomaly_scored event
 *   points at the verified / rejected event;
 * - background: session_created and submission_refused are scored after their transaction, in a bounded queue
 *   (concurrency, length, drop the oldest → queue_full), failures never reach a request;
 * - the hash chains still verify (append-only: a score is a new event); the export carries the anomaly columns;
 * - /health has the ai block; nothing of a score in lists, history, status or events.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { pino } from 'pino';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createPseudonymiser, datasetRow, EXPORT_COLUMN_NAMES } from '../src/analytics/dataset.js';
import type { Db } from '../src/db/client.js';
import { verificationEvents, type VerificationEvent } from '../src/db/schema.js';
import type { AiClient, AiClientStats, AiHealth, ScoreOutcome } from '../src/services/ai-client.js';
import type { ScoreRequest } from '../src/services/ai-features.js';
import {
  anomalyFields,
  createAnomalyScoring,
  disabledAnomalyScoring,
  QUEUE_CONCURRENCY,
  QUEUE_MAX_LENGTH,
  storableScore,
  type AnomalyScoring,
} from '../src/services/anomaly-scoring.js';
import { verifyEventChains } from '../src/services/verification-events.js';
import { STAFF } from './auth-helpers.js';
import {
  createVerificationWorld,
  EMPLOYMENT_NAMES,
  UNKNOWN_HANDLE,
  vpToken,
  type VerificationWorld,
} from './verification-world.js';

const NORMAL: ScoreOutcome = {
  status: 'scored',
  score: 0.4123,
  isAnomaly: false,
  threshold: 0.6,
  modelVersion: 'iforest-v1',
  contractVersion: '1.2',
  reasons: [],
  latencyMs: 7,
};
const SUSPICIOUS: ScoreOutcome = {
  ...NORMAL,
  score: 0.8,
  isAnomaly: true,
  reasons: ['org_sessions_1h', 'hour_of_day'],
};

/** A scripted AI client: answers with `next` (or what it returns), records every request. */
class FakeAi implements AiClient {
  next: ScoreOutcome | ((request: ScoreRequest) => Promise<ScoreOutcome>) = NORMAL;
  health: AiHealth['status'] = 'ok';
  circuit: AiClientStats['circuit'] = 'closed';
  requests: ScoreRequest[] = [];
  async score(request: ScoreRequest) {
    this.requests.push(request);
    return typeof this.next === 'function' ? this.next(request) : this.next;
  }
  probeHealth() {
    return Promise.resolve(this.lastHealth());
  }
  private lastHealth(): AiHealth {
    return {
      status: this.health,
      modelVersion: this.health === 'ok' ? 'iforest-v1' : null,
      contractVersion: this.health === 'ok' ? '1.2' : null,
      checkedAt: new Date(),
    };
  }
  stats(): AiClientStats {
    return {
      scored: 0,
      notScored: {},
      circuit: this.circuit,
      consecutiveFailures: 0,
      lastHealth: this.lastHealth(),
    };
  }
}

/** The app is built before the database exists: a scoring that delegates to the one set afterwards. */
function lateScoring(): AnomalyScoring & {
  use(s: AnomalyScoring): void;
  current(): AnomalyScoring;
} {
  let current: AnomalyScoring = disabledAnomalyScoring(() => new Date());
  return {
    use: (s) => (current = s),
    current: () => current,
    scoreInTransaction: (tx, e) => current.scoreInTransaction(tx, e),
    enqueue: (id) => current.enqueue(id),
    health: () => current.health(),
    stats: () => current.stats(),
    drain: () => current.drain(),
    stop: () => current.stop(),
  };
}

let world: VerificationWorld | undefined;
let scoring: AnomalyScoring | undefined;
afterEach(async () => {
  await scoring?.stop();
  scoring = undefined;
  await world?.close();
  world = undefined;
});

async function setUp(options: { disabled?: boolean } = {}) {
  const late = lateScoring();
  world = await createVerificationWorld({}, { anomalyScoring: late });
  const ai = new FakeAi();
  if (!options.disabled) {
    scoring = createAnomalyScoring({
      db: world.t.database.db,
      client: ai,
      logger: pino({ level: 'silent' }),
      now: () => world!.now,
    });
    late.use(scoring);
  }
  const db = world.t.database.db;
  return { w: world, ai, db, late };
}

const eventsOf = (db: Db, sessionId: string) =>
  db
    .select()
    .from(verificationEvents)
    .where(eq(verificationEvents.sessionId, sessionId))
    .orderBy(asc(verificationEvents.chainSeq));

/** A verification answered: accepted (the template's claims) or rejected (a wrong nonce). */
async function verify(w: VerificationWorld, kind: 'accept' | 'reject') {
  const session = await w.fetched();
  const token = await w.presentation(
    EMPLOYMENT_NAMES,
    kind === 'accept' ? session : { ...session, nonce: 'not-the-nonce-of-this-request' },
  );
  const res = await w.answer(session, { vp_token: vpToken(token), state: session.state });
  return { session, res };
}

async function chainsOk(db: Db) {
  const reports = await verifyEventChains(db);
  expect(reports.length).toBeGreaterThan(0);
  for (const r of reports) expect(r).toMatchObject({ ok: true });
}

describe('synchronous scoring of verified / rejected (advisory only)', () => {
  it.each([
    ['normal', NORMAL, { status: 'scored', label: 'normal', score: 0.4123 }],
    ['suspicious', SUSPICIOUS, { status: 'scored', label: 'suspicious', score: 0.8 }],
    [
      'not scored (timeout)',
      { status: 'not_scored', reason: 'timeout', latencyMs: 301 } as const,
      { status: 'not_scored', label: null, score: null, notScoredReason: 'timeout' },
    ],
    [
      'not scored (circuit_open)',
      { status: 'not_scored', reason: 'circuit_open', latencyMs: 0 } as const,
      { status: 'not_scored', notScoredReason: 'circuit_open', latencyMs: 0 },
    ],
  ] as const)(
    'accepted with the AI saying %s: the outcome is unchanged and the fields are stored',
    async (_n, next, stored) => {
      const { w, ai, db } = await setUp();
      ai.next = next;
      const { session, res } = await verify(w, 'accept');
      expect(res.status).toBe(200);
      expect(res.body).toStrictEqual({ univault_outcome: 'accepted' });
      const result = await w.resultOf(session.sessionId);
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ outcome: 'accepted', reasonCode: null });
      expect(Object.keys(result.body.disclosedClaims).sort()).toEqual([...EMPLOYMENT_NAMES].sort());
      expect(result.body.anomaly).toMatchObject(stored);
      expect(await w.resultRow(session.sessionId)).toMatchObject({
        anomalyStatus: stored.status,
        anomalyNotScoredReason: 'notScoredReason' in stored ? stored.notScoredReason : null,
      });
      // the request was built in the final transaction, for the verified event
      expect(ai.requests.at(-1)).toMatchObject({
        contract_version: '1.2',
        event: { event_type: 'verified', outcome: 'accepted', reason_codes: [] },
      });
      // the score is a NEW event pointing at the verified one, in the same chain
      const events = await eventsOf(db, session.sessionId);
      const verified = events.find((e) => e.eventType === 'verified')!;
      const score = events.find(
        (e) => e.eventType === 'anomaly_scored' && e.scoredEventId === verified.id,
      )!;
      expect(score).toMatchObject({
        chainKey: verified.chainKey,
        chainSeq: verified.chainSeq + 1,
        schemaVersion: 5,
        anomalyStatus: stored.status,
        reasonCodes: [],
        templateId: null,
      });
      await chainsOk(db);
    },
  );

  it('rejected: the same outcome and reason with a suspicious score, with the AI down, and with scoring disabled', async () => {
    const outcomes: unknown[] = [];
    for (const variant of ['suspicious', 'down', 'disabled'] as const) {
      const { w, ai } = await setUp({ disabled: variant === 'disabled' });
      ai.next =
        variant === 'down'
          ? { status: 'not_scored', reason: 'unavailable', latencyMs: 2 }
          : SUSPICIOUS;
      const { session, res } = await verify(w, 'reject');
      expect(res.body).toStrictEqual({ univault_outcome: 'rejected' });
      const result = await w.resultOf(session.sessionId);
      outcomes.push({
        outcome: result.body.outcome,
        reasonCode: result.body.reasonCode,
        checks: result.body.checks,
        disclosedClaims: result.body.disclosedClaims,
      });
      expect(result.body.anomaly).toMatchObject(
        variant === 'suspicious'
          ? { status: 'scored', label: 'suspicious' }
          : {
              status: 'not_scored',
              notScoredReason: variant === 'down' ? 'unavailable' : 'disabled',
            },
      );
      if (variant !== 'disabled')
        expect(ai.requests.at(-1)).toMatchObject({
          event: { event_type: 'rejected', outcome: 'rejected' },
        });
      await scoring?.stop();
      scoring = undefined;
      await w.close();
      world = undefined;
    }
    expect(outcomes[0]).toMatchObject({ outcome: 'rejected', reasonCode: expect.any(String) });
    expect(outcomes[1]).toStrictEqual(outcomes[0]);
    expect(outcomes[2]).toStrictEqual(outcomes[0]);
  });

  it('disabled: not_scored disabled with the result, no anomaly_scored event, nothing asked', async () => {
    const { w, ai, db } = await setUp({ disabled: true });
    const { session, res } = await verify(w, 'accept');
    expect(res.body).toStrictEqual({ univault_outcome: 'accepted' });
    expect((await w.resultOf(session.sessionId)).body.anomaly).toMatchObject({
      status: 'not_scored',
      notScoredReason: 'disabled',
      latencyMs: null,
    });
    expect((await eventsOf(db, session.sessionId)).map((e) => e.eventType)).not.toContain(
      'anomaly_scored',
    );
    expect(ai.requests).toHaveLength(0);
  });

  it('an AI client that throws, or a score the database would refuse: the verification completes', async () => {
    const { w, ai } = await setUp();
    ai.next = () => Promise.reject(new Error('boom'));
    let { session, res } = await verify(w, 'accept');
    expect(res.body).toStrictEqual({ univault_outcome: 'accepted' });
    expect((await w.resultOf(session.sessionId)).body.anomaly).toMatchObject({
      status: 'not_scored',
      notScoredReason: 'error',
    });
    ai.next = { ...NORMAL, reasons: ['Not A Field Name'] };
    ({ session, res } = await verify(w, 'accept'));
    expect(res.body).toStrictEqual({ univault_outcome: 'accepted' });
    expect((await w.resultOf(session.sessionId)).body.anomaly).toMatchObject({
      status: 'not_scored',
      notScoredReason: 'invalid_response',
    });
  });

  it('no score in the session, status, list or events answers; the history has the label and score only (Decisions 088, 089)', async () => {
    const { w, ai } = await setUp();
    ai.next = SUSPICIOUS;
    const { session } = await verify(w, 'accept');
    const auth = await w.bearer(STAFF.agencyAdmin);
    for (const path of [
      `/api/v1/verifier/sessions/${session.sessionId}`,
      `/api/v1/verifier/sessions/${session.sessionId}/status`,
      `/api/v1/verifier/sessions/${session.sessionId}/events`,
      '/api/v1/verifier/sessions?status=recent',
      '/api/v1/verifier/events',
    ]) {
      const res = await request(w.t.app).get(path).set(auth);
      expect(res.status, path).toBe(200);
      expect(JSON.stringify(res.body), path).not.toMatch(/anomal|iforest|suspicious/i);
    }
    const history = await request(w.t.app).get('/api/v1/verifier/sessions/history').set(auth);
    expect(history.status).toBe(200);
    const item = (
      history.body.items as {
        id: string;
        anomalyLabel: unknown;
        anomalyScore: unknown;
        anomalyThreshold: unknown;
      }[]
    ).find((i) => i.id === session.sessionId);
    expect(item?.anomalyLabel).toBe('suspicious');
    expect(typeof item?.anomalyScore).toBe('number');
    expect(typeof item?.anomalyThreshold).toBe('number');
    // never the model or the reasons
    expect(JSON.stringify(history.body)).not.toMatch(
      /iforest|org_sessions_1h|hour_of_day|reasons/i,
    );
  });
});

describe('background scoring of session_created and submission_refused', () => {
  it('scores a new session and a refusal after their transactions; the chains verify', async () => {
    const { w, ai, db } = await setUp();
    ai.next = SUSPICIOUS;
    const session = await w.opened();
    const refused = await request(w.t.app)
      .post(`/api/v1/verifications/${UNKNOWN_HANDLE}/response`)
      .type('form')
      .send({ error: 'access_denied', state: 'x' });
    expect(refused.status).toBe(400);
    await scoring!.drain();
    const created = (await eventsOf(db, session.sessionId)).find(
      (e) => e.eventType === 'session_created',
    )!;
    const scores = await db
      .select()
      .from(verificationEvents)
      .where(eq(verificationEvents.eventType, 'anomaly_scored'));
    const ofCreated = scores.find((s) => s.scoredEventId === created.id);
    expect(ofCreated).toMatchObject({
      anomalyStatus: 'scored',
      anomalyLabel: 'suspicious',
      sessionId: session.sessionId,
    });
    const [refusal] = await db
      .select()
      .from(verificationEvents)
      .where(
        and(
          eq(verificationEvents.eventType, 'submission_refused'),
          eq(verificationEvents.chainKey, 'platform'),
        ),
      );
    expect(scores.find((s) => s.scoredEventId === refusal!.id)).toMatchObject({
      chainKey: 'platform',
      orgId: null,
      sessionId: null,
    });
    expect(ai.requests.map((r) => r.event.event_type)).toEqual(
      expect.arrayContaining(['session_created', 'submission_refused']),
    );
    await chainsOk(db);
  });

  it('a failing AI or a vanished event never reaches the request; the queue is bounded and drops the oldest', async () => {
    const { w, db } = await setUp({ disabled: true });
    // four real session_created events (scoring off while they are made)
    const sessions = [];
    for (let i = 0; i < 4; i += 1) sessions.push(await w.opened());
    const ids: string[] = [];
    for (const s of sessions)
      ids.push(
        (await eventsOf(db, s.sessionId)).find((e) => e.eventType === 'session_created')!.id,
      );

    const ai = new FakeAi();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    ai.next = async () => {
      await gate;
      return NORMAL;
    };
    const warnings: string[] = [];
    scoring = createAnomalyScoring({
      db,
      client: ai,
      logger: pino({ level: 'warn' }, { write: (l: string) => void warnings.push(l) }),
      now: () => w.now,
      concurrency: 1,
      maxLength: 2,
    });
    scoring.enqueue(ids[0]!); // running
    scoring.enqueue(ids[1]!); // waiting
    scoring.enqueue(ids[2]!); // waiting
    scoring.enqueue(ids[3]!); // full: ids[1] is dropped
    expect(scoring.stats()).toMatchObject({ active: 1, queued: 2, dropped: 1 });
    release();
    await scoring.drain();
    const scores = await db
      .select()
      .from(verificationEvents)
      .where(eq(verificationEvents.eventType, 'anomaly_scored'));
    const of = (id: string) => scores.find((s) => s.scoredEventId === id);
    expect(of(ids[1]!)).toMatchObject({
      anomalyStatus: 'not_scored',
      anomalyNotScoredReason: 'queue_full',
    });
    for (const id of [ids[0]!, ids[2]!, ids[3]!])
      expect(of(id)).toMatchObject({ anomalyStatus: 'scored' });

    // failures: an AI that throws, an unknown event id: nothing thrown, the queue keeps going
    ai.next = () => Promise.reject(new TypeError('AI exploded'));
    scoring.enqueue(randomUUID());
    scoring.enqueue(ids[0]!);
    await scoring.drain();
    const again = await db
      .select()
      .from(verificationEvents)
      .where(eq(verificationEvents.scoredEventId, ids[0]!));
    expect(again.map((e) => e.anomalyNotScoredReason)).toContain('error');
    expect(warnings.join('')).toContain('TypeError');
    expect(warnings.join('')).not.toContain('AI exploded');
    // and a request right after works as ever
    const res = await verify(w, 'accept');
    expect(res.res.body).toStrictEqual({ univault_outcome: 'accepted' });
    await chainsOk(db);
  });

  it('stop(): nothing more is taken; defaults are 4 at a time, 1000 waiting', async () => {
    expect(QUEUE_CONCURRENCY).toBe(4);
    expect(QUEUE_MAX_LENGTH).toBe(1000);
    const { db, w } = await setUp({ disabled: true });
    const ai = new FakeAi();
    scoring = createAnomalyScoring({
      db,
      client: ai,
      logger: pino({ level: 'silent' }),
      now: () => w.now,
    });
    await scoring.stop();
    scoring.enqueue(randomUUID());
    expect(scoring.stats()).toMatchObject({ queued: 0, active: 0 });
    expect(ai.requests).toHaveLength(0);
  });

  it('the anomaly_scored event cannot be written: logged, the score is still returned', async () => {
    const { db, w } = await setUp({ disabled: true });
    const ai = new FakeAi();
    const warnings: string[] = [];
    scoring = createAnomalyScoring({
      db,
      client: ai,
      logger: pino({ level: 'warn' }, { write: (l: string) => void warnings.push(l) }),
      now: () => w.now,
    });
    // an event whose session does not exist: the anomaly_scored row's foreign key fails in the savepoint
    const ghost = {
      id: randomUUID(),
      chainKey: 'org:agency-a',
      chainSeq: 1,
      occurredAt: w.now,
      eventType: 'session_created',
      orgId: 'agency-a',
      sessionId: randomUUID(),
      reasonCodes: [],
    } as unknown as VerificationEvent;
    const fields = await db.transaction((tx) => scoring!.scoreInTransaction(tx, ghost));
    expect(fields).toMatchObject({ status: 'scored', label: 'normal' });
    expect(warnings.join('')).toContain('anomaly_scored event not recorded');
  });
});

describe('the stored fields', () => {
  it('anomalyFields(): rounds the latency, keeps 5 reasons, refuses what the CHECK would', () => {
    const at = new Date('2026-12-13T00:00:00Z');
    expect(anomalyFields({ ...NORMAL, latencyMs: 3.6 }, at)).toMatchObject({
      latencyMs: 4,
      scoredAt: at,
    });
    expect(
      anomalyFields({ status: 'not_scored', reason: 'timeout', latencyMs: 300.4 }, at),
    ).toMatchObject({ latencyMs: 300, label: null });
    expect(
      anomalyFields({ status: 'not_scored', reason: 'error', latencyMs: null }, at),
    ).toMatchObject({
      latencyMs: null,
    });
    for (const bad of [
      { score: 1.5 },
      { score: Number.NaN },
      { threshold: 1 },
      { threshold: 0 },
      { isAnomaly: true },
      { modelVersion: 'Model V1' },
      { contractVersion: '2.0' },
      { reasons: ['x-y'] },
      { latencyMs: -1 },
    ]) {
      const outcome = { ...NORMAL, ...bad } as Extract<ScoreOutcome, { status: 'scored' }>;
      expect(storableScore(outcome), JSON.stringify(bad)).toBe(false);
      expect(anomalyFields(outcome, at)).toMatchObject({
        status: 'not_scored',
        notScoredReason: 'invalid_response',
      });
    }
    expect(storableScore(SUSPICIOUS as Extract<ScoreOutcome, { status: 'scored' }>)).toBe(true);
  });

  it('the export: an anomaly_scored row with its columns, the scored event pseudonymised', async () => {
    const { w, ai, db } = await setUp();
    ai.next = SUSPICIOUS;
    const { session } = await verify(w, 'accept');
    const events = await eventsOf(db, session.sessionId);
    const verified = events.find((e) => e.eventType === 'verified')!;
    const score = events.find((e) => e.scoredEventId === verified.id)!;
    for (const column of [
      'event',
      'scored_event',
      'anomaly_status',
      'anomaly_label',
      'anomaly_score',
      'anomaly_threshold',
      'anomaly_model_version',
      'anomaly_contract_version',
      'anomaly_reasons',
      'anomaly_not_scored_reason',
      'anomaly_latency_ms',
      'anomaly_scored_at',
    ])
      expect(EXPORT_COLUMN_NAMES).toContain(column);
    const pseudonym = createPseudonymiser();
    const row = datasetRow(score, pseudonym);
    expect(row).toMatchObject({
      event_type: 'anomaly_scored',
      scored_event: pseudonym('evt', verified.id),
      anomaly_label: 'suspicious',
      anomaly_score: 0.8,
      anomaly_reasons: ['org_sessions_1h', 'hour_of_day'],
    });
    expect(datasetRow(verified, pseudonym)).toMatchObject({
      event: pseudonym('evt', verified.id),
      anomaly_status: null,
      scored_event: null,
    });
    expect(JSON.stringify(row)).not.toContain(verified.id);
  });
});

describe('/health: the ai block', () => {
  it('ok with the model version and the circuit; degraded when unreachable or the circuit is open; disabled', async () => {
    const { w, ai, late } = await setUp();
    await late.current().drain(); // the start-up probe
    let res = await request(w.t.app).get('/api/v1/health');
    expect(res.body.ai).toStrictEqual({
      status: 'ok',
      modelVersion: 'iforest-v1',
      circuit: 'closed',
    });
    const httpStatus = res.status;
    ai.circuit = 'open';
    res = await request(w.t.app).get('/api/v1/health');
    expect(res.body.ai).toMatchObject({ status: 'degraded', circuit: 'open' });
    expect(res.status).toBe(httpStatus); // the AI never makes the backend unhealthy
    ai.circuit = 'closed';
    ai.health = 'unreachable';
    res = await request(w.t.app).get('/api/v1/health');
    expect(res.body.ai).toStrictEqual({
      status: 'degraded',
      modelVersion: null,
      circuit: 'closed',
    });
    late.use(disabledAnomalyScoring(() => new Date()));
    res = await request(w.t.app).get('/api/v1/health');
    expect(res.body.ai).toStrictEqual({ status: 'disabled', modelVersion: null, circuit: null });
  });
});
