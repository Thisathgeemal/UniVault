/**
 * Flagged activity (Decision 089): GET /verifier/flagged-events, /summary and POST /:id/review; the reviews table
 * (migration 0030) and the export's review columns.
 */
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPseudonymiser, datasetRow, EXPORT_COLUMN_NAMES } from '../src/analytics/dataset.js';
import { exportRows } from '../src/analytics/cli.js';
import { seededAnomaly } from '../src/db/seed-verification-history.js';
import {
  flaggedEventReviews,
  organisationStaff,
  verificationEvents,
  verificationSessions,
  type VerificationEvent,
} from '../src/db/schema.js';
import { anomalyEvent } from '../src/services/anomaly-scoring.js';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import {
  decodeFlaggedCursor,
  encodeFlaggedCursor,
  REVIEW_CATEGORIES,
} from '../src/services/flagged-events.js';
import {
  recordEvent,
  verifyEventChains,
  type EventInput,
} from '../src/services/verification-events.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { dbError } from './db/helpers.js';

const NOW = new Date('2026-12-10T08:00:00.000Z');
const EMPLOYMENT = 'employment-verification';
const EMPLOYMENT_VCT = 'urn:univault:vct:EmploymentCredential:1';
/** Never in a flagged-events answer, at any depth. */
const FORBIDDEN_KEYS = [
  'networkHint',
  'network_hint',
  'credentialVerifications1h',
  'credentialDistinctVerifiers1h',
  'orgDistinctCredentials1h',
  'eventHash',
  'prevHash',
  'chainKey',
  'chainSeq',
  'staffId',
  'organisationId',
  'orgId',
  'nonce',
  'claims',
  'latencyMs',
  'contractVersion',
];

let t: AuthedTestApp;
const staffIds: Record<string, string> = {};
beforeAll(async () => {
  t = await authedTestApp({ VERIFIER_STATUS_RATE_LIMIT_MAX: '10000' }, undefined, {
    now: () => NOW,
  });
  for (const email of [STAFF.agencyAdmin, STAFF.agencyOfficer, STAFF.shopAdmin]) {
    const [row] = await t.database.db
      .select({ id: organisationStaff.id })
      .from(organisationStaff)
      .where(eq(organisationStaff.email, email));
    staffIds[email] = row!.id;
  }
});
afterAll(() => t.database.close());

const bearer = async (email: string) => ({
  Authorization: `Bearer ${await t.tokenFor(email, 'verifier')}`,
});
const orgOf = (email: string) => (email === STAFF.shopAdmin ? 'phone-shop-a' : 'agency-a');

/** A pending session started by `by` (the CHECKs of migration 0018). */
async function session(by: string, createdAt: Date): Promise<string> {
  const [row] = await t.database.db
    .insert(verificationSessions)
    .values({
      organisationId: orgOf(by),
      staffId: staffIds[by]!,
      templateId: EMPLOYMENT,
      templateVersion: 1,
      requestHandleHash: hashBase64Url(randomBytes(32).toString('base64url')),
      state: randomBytes(32).toString('base64url'),
      createdAt,
      expiresAt: new Date(createdAt.getTime() + 300_000),
    })
    .returning({ id: verificationSessions.id });
  return row!.id;
}

interface Flag {
  by?: string;
  /** false: an event of the organisation without a session (a refused submission). */
  withSession?: boolean;
  type?: 'session_created' | 'verified' | 'submission_refused';
  at: Date;
  /** The scores appended, in order (the last one is the latest result). */
  scores?: number[];
  orgId?: string | null;
}

/** An event and its anomaly_scored results, through recordEvent() (the hash chain and every CHECK hold). */
async function flag(options: Flag): Promise<VerificationEvent> {
  const { by = STAFF.agencyOfficer, type = 'session_created', at, scores = [0.81] } = options;
  const orgId = options.orgId === undefined ? orgOf(by) : options.orgId;
  const sessionId = options.withSession === false || orgId === null ? null : await session(by, at);
  return t.database.db.transaction(async (tx) => {
    const input: EventInput = {
      type,
      occurredAt: at,
      orgId,
      sessionId,
      ...(sessionId ? { templateId: EMPLOYMENT, templateVersion: 1 } : {}),
      ...(type === 'verified' ? { outcome: 'accepted', credentialType: EMPLOYMENT_VCT } : {}),
      ...(type === 'submission_refused'
        ? { outcome: 'refused', reasonCodes: ['session_closed'] }
        : {}),
      networkHint: 'a'.repeat(32),
    };
    const event = await recordEvent(tx, input);
    for (const [i, score] of scores.entries())
      await recordEvent(
        tx,
        anomalyEvent(
          event,
          seededAnomaly(
            {
              label: score >= 0.6421 ? 'suspicious' : 'normal',
              score,
              reasons: ['org_sessions_1h', 'credential_verifications_1h'],
            },
            new Date(at.getTime() + 1000 * (i + 1)),
          ),
        ),
      );
    return event;
  });
}

const list = async (email: string, query: Record<string, string | number> = {}) =>
  request(t.app)
    .get('/api/v1/verifier/flagged-events')
    .query(query)
    .set(await bearer(email));
const summary = async (email: string) =>
  request(t.app)
    .get('/api/v1/verifier/flagged-events/summary')
    .set(await bearer(email));
const review = async (email: string, id: string, body: object) =>
  request(t.app)
    .post(`/api/v1/verifier/flagged-events/${id}/review`)
    .send(body)
    .set(await bearer(email));
const idsOf = (res: request.Response) => (res.body.items as { id: string }[]).map(({ id }) => id);
const keysOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(keysOf)
    : value && typeof value === 'object'
      ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])
      : [];
/** A day of its own for each describe (the database is shared). */
const day = (date: string) => ({
  from: `${date}T00:00:00.000+05:30`,
  to: `${date}T23:59:59.999+05:30`,
  at: (time: string, seconds = 0) =>
    new Date(new Date(`${date}T${time}:00.000+05:30`).getTime() + seconds * 1000),
});

// ---------------------------------------------------------------------------
describe('GET /verifier/flagged-events: what is flagged, and what an item holds', () => {
  const d = day('2026-12-01');
  const ev: Record<string, VerificationEvent> = {};
  beforeAll(async () => {
    ev.created = await flag({ at: d.at('09:00') });
    ev.verified = await flag({ at: d.at('09:10'), type: 'verified', scores: [0.7342] });
    ev.normal = await flag({ at: d.at('09:20'), scores: [0.2] });
    // re-scored: suspicious first, normal later → the latest (normal) counts: not flagged
    ev.cleared = await flag({ at: d.at('09:30'), scores: [0.9, 0.3] });
    // normal first, suspicious later → flagged with the later score
    ev.raised = await flag({ at: d.at('09:40'), scores: [0.3, 0.88] });
    ev.unscored = await flag({ at: d.at('09:50'), scores: [] });
    ev.refusedOrg = await flag({
      at: d.at('10:00'),
      type: 'submission_refused',
      withSession: false,
      scores: [0.95],
    });
    ev.refusedPlatform = await flag({
      at: d.at('10:10'),
      type: 'submission_refused',
      orgId: null,
      scores: [0.97],
    });
    ev.admins = await flag({ at: d.at('10:20'), by: STAFF.agencyAdmin });
    ev.shop = await flag({ at: d.at('10:30'), by: STAFF.shopAdmin });
  });

  it('an administrator: the organisation’s suspicious events (latest result), newest first; never the platform’s or another organisation’s', async () => {
    const res = await list(STAFF.agencyAdmin, { from: d.from, to: d.to });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(idsOf(res)).toEqual([
      ev.admins!.id,
      ev.refusedOrg!.id,
      ev.raised!.id,
      ev.verified!.id,
      ev.created!.id,
    ]);
    expect(res.body.nextCursor).toBeNull();
  });

  it('an item: the event, its session reference, template, type, the latest score; a new review', async () => {
    const res = await list(STAFF.agencyAdmin, { from: d.from, to: d.to });
    const items = res.body.items as Record<string, unknown>[];
    const raised = items.find((i) => i.id === ev.raised!.id)!;
    expect(raised).toEqual({
      id: ev.raised!.id,
      occurredAt: d.at('09:40').toISOString(),
      type: 'session_created',
      sessionId: ev.raised!.sessionId,
      reference: ev.raised!.sessionId!.slice(0, 8),
      templateId: EMPLOYMENT,
      templateName: { en: expect.any(String), si: expect.any(String) },
      templateVersion: 1,
      credentialType: null,
      score: 0.88,
      threshold: 0.6421,
      modelVersion: 'iforest-v1',
      reasons: ['org_sessions_1h', 'credential_verifications_1h'],
      scoredAt: d.at('09:40', 2).toISOString(),
      review: { state: 'new', category: null, reviewedBy: null, reviewedAt: null, count: 0 },
    });
    const verified = items.find((i) => i.id === ev.verified!.id)!;
    expect(verified).toMatchObject({ type: 'verified', credentialType: EMPLOYMENT_VCT });
    const refused = items.find((i) => i.id === ev.refusedOrg!.id)!;
    expect(refused).toMatchObject({
      type: 'submission_refused',
      sessionId: null,
      reference: null,
      templateId: null,
      templateName: null,
      templateVersion: null,
    });
  });

  it('never a network hint, credential activity count, hash, chain position, staff or organisation id', async () => {
    const res = await list(STAFF.agencyAdmin, { from: d.from, to: d.to });
    const keys = new Set(keysOf(res.body));
    for (const key of FORBIDDEN_KEYS) expect(keys.has(key), key).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('a'.repeat(32));
  });

  it('an officer: only events of sessions they started; never an event without a session', async () => {
    const res = await list(STAFF.agencyOfficer, { from: d.from, to: d.to });
    expect(idsOf(res)).toEqual([ev.raised!.id, ev.verified!.id, ev.created!.id]);
    const shop = await list(STAFF.shopAdmin, { from: d.from, to: d.to });
    expect(idsOf(shop)).toEqual([ev.shop!.id]);
  });

  it('?type= filters by event type (a comma list); an unknown type is a 400', async () => {
    const created = await list(STAFF.agencyAdmin, {
      from: d.from,
      to: d.to,
      type: 'session_created',
    });
    expect(idsOf(created)).toEqual([ev.admins!.id, ev.raised!.id, ev.created!.id]);
    const two = await list(STAFF.agencyAdmin, {
      from: d.from,
      to: d.to,
      type: 'verified,submission_refused',
    });
    expect(idsOf(two)).toEqual([ev.refusedOrg!.id, ev.verified!.id]);
    const bad = await list(STAFF.agencyAdmin, { type: 'anomaly_scored' });
    expect(bad.status).toBe(400);
    expect((await list(STAFF.agencyAdmin, { type: 'nope' })).status).toBe(400);
  });

  it('?from / ?to bound the event time; from after to is a 400', async () => {
    const morning = await list(STAFF.agencyAdmin, {
      from: d.from,
      to: d.at('09:45').toISOString(),
    });
    expect(idsOf(morning)).toEqual([ev.raised!.id, ev.verified!.id, ev.created!.id]);
    const backwards = await list(STAFF.agencyAdmin, { from: d.to, to: d.from });
    expect(backwards.status).toBe(400);
  });

  it('pages with the cursor: every flag once, in order; an edited cursor is a 400', async () => {
    const all: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i += 1) {
      const res = await list(STAFF.agencyAdmin, {
        from: d.from,
        to: d.to,
        limit: 2,
        ...(cursor ? { cursor } : {}),
      });
      expect(res.status).toBe(200);
      all.push(...idsOf(res));
      cursor = res.body.nextCursor ?? undefined;
      if (!cursor) break;
    }
    expect(all).toEqual([
      ev.admins!.id,
      ev.refusedOrg!.id,
      ev.raised!.id,
      ev.verified!.id,
      ev.created!.id,
    ]);
    const bad = await list(STAFF.agencyAdmin, { cursor: 'nope!' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_CURSOR');
    expect((await list(STAFF.agencyAdmin, { limit: 0 })).status).toBe(400);
    expect((await list(STAFF.agencyAdmin, { extra: 1 })).status).toBe(400);
  });

  it('needs a verifier sign-in', async () => {
    expect((await request(t.app).get('/api/v1/verifier/flagged-events')).status).toBe(401);
    const issuer = await request(t.app)
      .get('/api/v1/verifier/flagged-events')
      .set({ Authorization: `Bearer ${await t.tokenFor(STAFF.employerAdmin)}` });
    expect(issuer.status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
describe('POST /verifier/flagged-events/:id/review and the review state', () => {
  const d = day('2026-12-02');
  const ev: Record<string, VerificationEvent> = {};
  beforeAll(async () => {
    ev.officers = await flag({ at: d.at('09:00') });
    ev.second = await flag({ at: d.at('09:10') });
    ev.admins = await flag({ at: d.at('09:20'), by: STAFF.agencyAdmin });
    ev.orgLevel = await flag({
      at: d.at('09:30'),
      type: 'submission_refused',
      withSession: false,
    });
    ev.normal = await flag({ at: d.at('09:40'), scores: [0.2] });
    ev.shop = await flag({ at: d.at('09:50'), by: STAFF.shopAdmin });
  });

  it('an officer reviews a flag of their own session: the latest review shows, with the reviewer’s name', async () => {
    const res = await review(STAFF.agencyOfficer, ev.officers!.id, {
      decision: 'legitimate',
      category: 'known_busy_period',
    });
    expect(res.status).toBe(200);
    expect(res.body.review).toEqual({
      state: 'reviewed_legitimate',
      category: 'known_busy_period',
      reviewedBy: expect.any(String),
      reviewedAt: NOW.toISOString(),
      count: 1,
    });
    expect(keysOf(res.body)).not.toContain('staffId');
  });

  it('a second review is appended; the latest wins, the history is kept', async () => {
    const res = await review(STAFF.agencyAdmin, ev.officers!.id, {
      decision: 'concern',
      category: 'suspected_misuse',
    });
    expect(res.status).toBe(200);
    expect(res.body.review).toMatchObject({
      state: 'reviewed_concern',
      category: 'suspected_misuse',
      count: 2,
    });
    const rows = await t.database.db
      .select()
      .from(flaggedEventReviews)
      .where(eq(flaggedEventReviews.eventId, ev.officers!.id));
    expect(rows.map((r) => [r.decision, r.category])).toEqual([
      ['legitimate', 'known_busy_period'],
      ['concern', 'suspected_misuse'],
    ]);
  });

  it('?review= filters by the latest state', async () => {
    const page = async (review: string) =>
      idsOf(await list(STAFF.agencyAdmin, { from: d.from, to: d.to, review }));
    await review(STAFF.agencyAdmin, ev.second!.id, {
      decision: 'legitimate',
      category: 'staff_testing',
    });
    expect(await page('reviewed_concern')).toEqual([ev.officers!.id]);
    expect(await page('reviewed_legitimate')).toEqual([ev.second!.id]);
    expect(await page('new')).toEqual([ev.orgLevel!.id, ev.admins!.id]);
    expect((await list(STAFF.agencyAdmin, { review: 'reviewed' })).status).toBe(400);
  });

  it('an officer may not review a colleague’s or an organisation-level flag: the same 404 as an unknown one', async () => {
    for (const id of [ev.admins!.id, ev.orgLevel!.id, ev.shop!.id, ev.normal!.id]) {
      const res = await review(STAFF.agencyOfficer, id, {
        decision: 'legitimate',
        category: 'other',
      });
      expect(res.status, id).toBe(404);
      expect(res.body.error.code).toBe('FLAGGED_EVENT_NOT_FOUND');
    }
    const unknown = await review(STAFF.agencyAdmin, '5eed4157-0000-4000-8000-00000000ffff', {
      decision: 'legitimate',
      category: 'other',
    });
    expect(unknown.status).toBe(404);
    // another organisation's admin, and a flag that is not suspicious
    expect(
      (
        await review(STAFF.shopAdmin, ev.admins!.id, {
          decision: 'legitimate',
          category: 'other',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await review(STAFF.agencyAdmin, ev.normal!.id, {
          decision: 'legitimate',
          category: 'other',
        })
      ).status,
    ).toBe(404);
  });

  it('an administrator reviews an organisation-level flag', async () => {
    const res = await review(STAFF.agencyAdmin, ev.orgLevel!.id, {
      decision: 'legitimate',
      category: 'system_issue',
    });
    expect(res.status).toBe(200);
    expect(res.body.review.state).toBe('reviewed_legitimate');
  });

  it('fixed lists only: no free text, no other field, a category that goes with the decision', async () => {
    for (const body of [
      {},
      { decision: 'legitimate' },
      { decision: 'maybe', category: 'other' },
      { decision: 'legitimate', category: 'because I said so' },
      { decision: 'legitimate', category: 'other', note: 'free text' },
      { decision: 'legitimate', category: 'suspected_misuse' },
      { decision: 'concern', category: 'known_busy_period' },
      { decision: 'concern', category: 'staff_testing' },
    ]) {
      const res = await review(STAFF.agencyAdmin, ev.admins!.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await review(STAFF.agencyAdmin, 'not-a-uuid', {})).status).toBe(400);
    // nothing was written by a refused review
    const rows = await t.database.db
      .select()
      .from(flaggedEventReviews)
      .where(eq(flaggedEventReviews.eventId, ev.admins!.id));
    expect(rows).toEqual([]);
  });

  it('logs an audit line with ids, decision and category', async () => {
    const lines: string[] = [];
    const { Writable } = await import('node:stream');
    const { default: pino } = await import('pino');
    const logger = pino(
      { level: 'info' },
      new Writable({
        write(chunk, _enc, done) {
          lines.push(String(chunk));
          done();
        },
      }),
    );
    const logged = await authedTestApp({}, logger, { now: () => NOW });
    try {
      const [staff] = await logged.database.db
        .select({ id: organisationStaff.id })
        .from(organisationStaff)
        .where(eq(organisationStaff.email, STAFF.agencyAdmin));
      const event = await logged.database.db.transaction(async (tx) => {
        const scored = await recordEvent(tx, {
          type: 'submission_refused',
          occurredAt: NOW,
          orgId: 'agency-a',
          sessionId: null,
          outcome: 'refused',
          reasonCodes: ['malformed'],
        });
        await recordEvent(
          tx,
          anomalyEvent(scored, seededAnomaly({ label: 'suspicious', score: 0.9 }, NOW)),
        );
        return scored;
      });
      const res = await request(logged.app)
        .post(`/api/v1/verifier/flagged-events/${event.id}/review`)
        .send({ decision: 'concern', category: 'other' })
        .set({
          Authorization: `Bearer ${await logged.tokenFor(STAFF.agencyAdmin, 'verifier')}`,
        });
      expect(res.status).toBe(200);
      const line = lines.map((l) => JSON.parse(l)).find((l) => l.msg === 'Flagged event reviewed');
      expect(line).toMatchObject({
        eventId: event.id,
        organisationId: 'agency-a',
        staffId: staff!.id,
        decision: 'concern',
        category: 'other',
      });
    } finally {
      await logged.database.close();
    }
  });
});

// ---------------------------------------------------------------------------
describe('GET /verifier/flagged-events/summary', () => {
  it('counts the new (unreviewed) flags in scope: the organisation for an administrator, own for an officer', async () => {
    const before = {
      admin: (await summary(STAFF.agencyAdmin)).body.newCount as number,
      officer: (await summary(STAFF.agencyOfficer)).body.newCount as number,
      shop: (await summary(STAFF.shopAdmin)).body.newCount as number,
    };
    const d = day('2026-12-03');
    const own = await flag({ at: d.at('09:00') });
    await flag({ at: d.at('09:10'), by: STAFF.agencyAdmin });
    await flag({ at: d.at('09:20'), scores: [0.1] }); // normal: not a flag
    const after = await summary(STAFF.agencyOfficer);
    expect(after.status).toBe(200);
    expect(after.headers['cache-control']).toBe('no-store');
    expect(after.body).toEqual({ newCount: before.officer + 1 });
    expect((await summary(STAFF.agencyAdmin)).body).toEqual({ newCount: before.admin + 2 });
    expect((await summary(STAFF.shopAdmin)).body).toEqual({ newCount: before.shop });
    await review(STAFF.agencyOfficer, own.id, { decision: 'legitimate', category: 'other' });
    expect((await summary(STAFF.agencyOfficer)).body).toEqual({ newCount: before.officer });
    expect((await summary(STAFF.agencyAdmin)).body).toEqual({ newCount: before.admin + 1 });
  });
});

// ---------------------------------------------------------------------------
describe('flagged_event_reviews (migration 0030)', () => {
  it('is append-only, with fixed decisions and categories, and a reviewer of the organisation', async () => {
    const event = await flag({ at: day('2026-12-04').at('09:00') });
    const row = {
      eventId: event.id,
      orgId: 'agency-a',
      staffId: staffIds[STAFF.agencyAdmin]!,
      decision: 'legitimate' as const,
      category: 'other' as const,
      reviewedAt: NOW,
    };
    await t.database.db.insert(flaggedEventReviews).values(row);
    expect(
      await dbError(t.database.db.update(flaggedEventReviews).set({ decision: 'concern' })),
    ).toMatch(/append-only/);
    expect(await dbError(t.database.db.delete(flaggedEventReviews))).toMatch(/append-only/);
    // a category that does not go with the decision, an unknown one, a reviewer of another organisation
    expect(
      await dbError(
        t.database.db
          .insert(flaggedEventReviews)
          .values({ ...row, decision: 'concern', category: 'staff_testing' }),
      ),
    ).toMatch(/flagged_event_reviews_category/);
    expect(
      await dbError(
        t.database.db.execute(
          sql`INSERT INTO flagged_event_reviews (event_id, org_id, staff_id, decision, category, reviewed_at)
              VALUES (${event.id}, 'agency-a', ${staffIds[STAFF.agencyAdmin]!}, 'legitimate', 'free text', now())`,
        ),
      ),
    ).toMatch(/check/i);
    expect(
      await dbError(
        t.database.db
          .insert(flaggedEventReviews)
          .values({ ...row, staffId: staffIds[STAFF.shopAdmin]! }),
      ),
    ).toMatch(/flagged_event_reviews_staff/);
  });

  it('REVIEW_CATEGORIES agrees with the CHECK', () => {
    expect(REVIEW_CATEGORIES).toEqual({
      legitimate: ['known_busy_period', 'staff_testing', 'system_issue', 'other'],
      concern: ['suspected_misuse', 'system_issue', 'other'],
    });
  });

  it('the chains still verify: reviews are not events', async () => {
    const result = await verifyEventChains(t.database.db);
    expect(result.every((chain) => chain.ok)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('the export: review labels (Decision 089)', () => {
  it('review_decision / review_category are export columns before is_anomaly', () => {
    expect(EXPORT_COLUMN_NAMES.slice(-2)).toEqual(['review_decision', 'review_category']);
  });

  it('the latest review of a flagged event, labels only; null elsewhere and on its anomaly_scored rows', async () => {
    const d = day('2026-12-05');
    const reviewed = await flag({ at: d.at('09:00') });
    const unreviewed = await flag({ at: d.at('09:10') });
    await review(STAFF.agencyOfficer, reviewed.id, {
      decision: 'legitimate',
      category: 'known_busy_period',
    });
    await review(STAFF.agencyOfficer, reviewed.id, {
      decision: 'concern',
      category: 'system_issue',
    });
    const rows = await exportRows(t.database, {
      from: d.at('00:00'),
      to: d.at('23:59'),
      keepIds: true,
      pageSize: 3,
    });
    const of = (id: string) => rows.find((r) => r.event === id)!;
    expect([of(reviewed.id).review_decision, of(reviewed.id).review_category]).toEqual([
      'concern',
      'system_issue',
    ]);
    expect([of(unreviewed.id).review_decision, of(unreviewed.id).review_category]).toEqual([
      null,
      null,
    ]);
    for (const row of rows.filter((r) => r.event_type === 'anomaly_scored'))
      expect([row.review_decision, row.review_category]).toEqual([null, null]);
    // never the reviewer
    const text = JSON.stringify(rows);
    for (const id of Object.values(staffIds)) expect(text).not.toContain(id);
  });

  it('datasetRow(): no review = nulls', async () => {
    const [event] = await t.database.db.select().from(verificationEvents).limit(1);
    const row = datasetRow(event!, createPseudonymiser());
    expect([row.review_decision, row.review_category]).toEqual([null, null]);
  });
});

// ---------------------------------------------------------------------------
describe('the cursor', () => {
  it('reads only its own canonical form', () => {
    const id = '5eed4157-0000-4000-8000-000000000001';
    const at = new Date('2026-12-01T03:30:00.000Z');
    expect(decodeFlaggedCursor(encodeFlaggedCursor(at, id))).toEqual({ occurredAt: at, id });
    const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    for (const cursor of [
      'not a cursor!',
      Buffer.from('{').toString('base64url'),
      enc(null),
      enc([]),
      enc({ v: 1, o: 'yesterday', i: id }),
      enc({ v: 2, o: at.toISOString(), i: id }),
      enc({ v: 1, o: at.toISOString(), i: 'x' }),
      enc({ v: 1, o: at.toISOString(), i: id, x: 1 }),
      enc({ v: 1, o: '2026-12-01T03:30:00Z', i: id }),
    ])
      expect(() => decodeFlaggedCursor(cursor), cursor).toThrow(/cursor/i);
  });
});
