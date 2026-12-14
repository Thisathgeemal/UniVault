/**
 * The history of verifications (Decision 045): GET /verifier/sessions/history and /:id/events, the scope rule on every
 * staff endpoint of a session (an administrator sees the organisation, an officer their own; anything else is the same
 * 404), filters, keyset pages with an opaque cursor, the credential type (presented or requested), what is never returned,
 * the indexes of migration 0020, and the synthetic seed history.
 */
import { randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { count, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDatabase } from '../src/db/seed.js';
import {
  SEED_ANOMALY_THRESHOLD,
  seededAnomaly,
  seededChecks,
  seededStatus,
} from '../src/db/seed-verification-history.js';
import {
  flaggedEventReviews,
  organisationStaff,
  verificationDisclosures,
  verificationEvents,
  verificationResults,
  verificationSessionEvents,
  verificationSessions,
  type VerificationSessionState,
} from '../src/db/schema.js';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import { verifyEventChains } from '../src/services/verification-events.js';
import {
  anomalyLabelOf,
  decodeCursor,
  decodeScoreCursor,
  encodeCursor,
  encodeScoreCursor,
} from '../src/services/verification-history.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { freshDatabase } from './db/helpers.js';

const NOW = new Date('2026-12-02T08:00:00.000Z');
const EMPLOYMENT = 'employment-verification';
const EMPLOYMENT_VCT = 'urn:univault:vct:EmploymentCredential:1';
const KYC_VCT = 'urn:univault:vct:KYCCredential:1';
/** Never in a history or events answer, at any depth. */
const FORBIDDEN_KEYS = [
  'nonce',
  'nonceHash',
  'requestHandleHash',
  'handle',
  'qrContent',
  'request_uri',
  'response_uri',
  'requestObject',
  'vp_token',
  'presentation',
  'disclosures',
  'disclosedClaims',
  'claims',
  'checks',
  'fetches',
  'organisationId',
  'staffId',
  'outcomeReasonCode',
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
const secret = () => randomBytes(32).toString('base64url');
let counter = 0;
/** A unique id; `prefix` (8 hex) gives it a chosen reference. */
const idWith = (prefix?: string) => {
  counter += 1;
  return `${prefix ?? 'c0ffee00'}-0000-4000-8000-${String(counter).padStart(12, '0')}`;
};

interface Finished {
  by?: string;
  state?: Exclude<VerificationSessionState, 'pending' | 'request_retrieved' | 'response_received'>;
  completedAt: Date;
  templateId?: string;
  /** For verified / rejected: the presented credential type (null = not trusted), or no result at all. */
  presented?: string | null;
  reason?: string;
  id?: string;
  /** The result's anomaly fields (migration 0028); none: a result from before scoring. */
  anomaly?: 'normal' | 'suspicious' | 'not_scored';
  /** A scored result's own score (default 0.8123 suspicious, 0.2134 normal). */
  score?: number;
}
/** The anomaly columns of a stored result (the CHECK of migration 0028 holds for each). */
const anomalyColumns = (kind: Finished['anomaly'], at: Date, score?: number) =>
  kind === undefined
    ? {}
    : kind === 'not_scored'
      ? {
          anomalyStatus: 'not_scored' as const,
          anomalyNotScoredReason: 'timeout' as const,
          anomalyLatencyMs: 301,
          anomalyScoredAt: at,
        }
      : {
          anomalyStatus: 'scored' as const,
          anomalyLabel: kind,
          anomalyScore: score ?? (kind === 'suspicious' ? 0.8123 : 0.2134),
          anomalyThreshold: 0.6421,
          anomalyModelVersion: 'iforest-v1',
          anomalyContractVersion: '1.2',
          anomalyReasons: kind === 'suspicious' ? ['org_sessions_1h'] : [],
          anomalyLatencyMs: 7,
          anomalyScoredAt: at,
        };
/** A final session as the lifecycle leaves it (the CHECKs of migration 0018), with its history and result. */
async function finished(options: Finished): Promise<string> {
  const { completedAt, state = 'verified', by = STAFF.agencyOfficer } = options;
  const id = options.id ?? idWith();
  const createdAt = new Date(completedAt.getTime() - 60_000);
  const checked = state === 'verified' || state === 'rejected';
  const retrieved = checked || state === 'declined';
  const reason =
    state === 'rejected'
      ? (options.reason ?? 'credential_revoked')
      : state === 'declined'
        ? 'access_denied'
        : null;
  await t.database.db.insert(verificationSessions).values({
    id,
    organisationId: by === STAFF.shopAdmin ? 'phone-shop-a' : 'agency-a',
    staffId: staffIds[by]!,
    templateId: options.templateId ?? EMPLOYMENT,
    templateVersion: 1,
    requestHandleHash: hashBase64Url(secret()),
    state: secret(),
    status: state,
    version: 3,
    fetches: retrieved ? 1 : 0,
    nonceHash: retrieved ? hashBase64Url(secret()) : null,
    createdAt,
    expiresAt: state === 'expired' ? completedAt : new Date(createdAt.getTime() + 300_000),
    requestRetrievedAt: retrieved ? createdAt : null,
    responseReceivedAt: checked ? completedAt : null,
    completedAt,
    outcomeReasonCode: reason,
  });
  await t.database.db.insert(verificationSessionEvents).values([
    {
      sessionId: id,
      organisationId: by === STAFF.shopAdmin ? 'phone-shop-a' : 'agency-a',
      fromStatus: null,
      toStatus: 'pending',
      createdAt,
    },
    {
      sessionId: id,
      organisationId: by === STAFF.shopAdmin ? 'phone-shop-a' : 'agency-a',
      fromStatus: 'pending',
      toStatus: state,
      reasonCode: reason,
      createdAt: completedAt,
    },
  ]);
  if (checked && options.presented !== undefined) {
    await t.database.db.insert(verificationResults).values({
      sessionId: id,
      organisationId: 'agency-a',
      outcome: state === 'verified' ? 'accepted' : 'rejected',
      checks: seededChecks(state === 'verified' ? null : reason),
      firstFailureCode: state === 'verified' ? null : reason,
      credentialType: options.presented,
      issuerOrgId: 'employer-a',
      verifiedAt: completedAt,
      retentionExpiresAt: state === 'verified' ? new Date(completedAt.getTime() + 3600_000) : null,
      ...seededStatus(state === 'verified' ? null : reason, undefined, completedAt),
      ...anomalyColumns(options.anomaly, completedAt, options.score),
    });
  }
  return id;
}

/** A day of its own for each test (the database is shared): from / to as a client in Colombo sends them. */
const day = (date: string) => ({
  from: `${date}T00:00:00.000+05:30`,
  to: `${date}T23:59:59.999+05:30`,
  /** HH:MM in Colombo that day, as an instant. */
  at: (time: string, seconds = 0) =>
    new Date(new Date(`${date}T${time}:00.000+05:30`).getTime() + seconds * 1000),
});
const history = async (email: string, query: Record<string, string | number> = {}) =>
  request(t.app)
    .get('/api/v1/verifier/sessions/history')
    .query(query)
    .set(await bearer(email));
const idsOf = (res: request.Response) => (res.body.items as { id: string }[]).map(({ id }) => id);
const keysOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(keysOf)
    : value && typeof value === 'object'
      ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])
      : [];

// ---------------------------------------------------------------------------
describe('the scope rule (Decision 045)', () => {
  const d = day('2026-11-01');
  let mine: string;
  let admins: string;
  let shops: string;
  beforeAll(async () => {
    mine = await finished({ completedAt: d.at('10:00'), presented: EMPLOYMENT_VCT });
    admins = await finished({
      completedAt: d.at('11:00'),
      by: STAFF.agencyAdmin,
      state: 'declined',
    });
    shops = await finished({
      completedAt: d.at('12:00'),
      by: STAFF.shopAdmin,
      state: 'cancelled',
      templateId: 'age-verification',
    });
  });

  it('history: an administrator sees the organisation, an officer their own, nobody another organisation', async () => {
    const window = { from: d.from, to: d.to };
    expect(idsOf(await history(STAFF.agencyAdmin, window))).toEqual([admins, mine]);
    expect(idsOf(await history(STAFF.agencyOfficer, window))).toEqual([mine]);
    expect(idsOf(await history(STAFF.shopAdmin, window))).toEqual([shops]);
  });

  it('events and every endpoint of one session: someone elseâ€™s is the same 404 as an unknown one', async () => {
    const as = async (email: string, path: string) =>
      request(t.app)
        .get(`/api/v1/verifier/sessions/${path}`)
        .set(await bearer(email));
    const unknown = await as(STAFF.agencyOfficer, `${idWith()}/events`);
    expect(unknown.status).toBe(404);
    for (const path of [
      `${admins}/events`,
      `${admins}/status`,
      admins,
      `${admins}/result`,
      `${shops}/events`,
    ]) {
      const res = await as(STAFF.agencyOfficer, path);
      expect([path, res.status, res.body.error?.code]).toEqual([
        path,
        404,
        unknown.body.error.code,
      ]);
    }
    const cancel = await request(t.app)
      .post(`/api/v1/verifier/sessions/${admins}/cancel`)
      .set(await bearer(STAFF.agencyOfficer));
    expect(cancel.status).toBe(404);
    // the administrator sees both
    expect((await as(STAFF.agencyAdmin, `${mine}/events`)).status).toBe(200);
    expect((await as(STAFF.agencyAdmin, `${admins}/events`)).status).toBe(200);
    expect((await as(STAFF.agencyOfficer, `${mine}/events`)).status).toBe(200);
  });

  it('no login, or the issuer portalâ€™s token: 401', async () => {
    expect((await request(t.app).get('/api/v1/verifier/sessions/history')).status).toBe(401);
    const issuer = await request(t.app)
      .get('/api/v1/verifier/sessions/history')
      .set('Authorization', `Bearer ${await t.tokenFor(STAFF.employerAdmin, 'issuer')}`);
    expect(issuer.status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
describe('GET /verifier/sessions/history: items', () => {
  const d = day('2026-11-02');
  it('what an item holds; nothing of a holder or a secret; no-store', async () => {
    const id = await finished({
      completedAt: d.at('09:00'),
      presented: EMPLOYMENT_VCT,
      by: STAFF.agencyAdmin,
    });
    const res = await history(STAFF.agencyAdmin, { from: d.from, to: d.to });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      items: [
        {
          id,
          reference: id.slice(0, 8),
          state: 'verified',
          result: 'accepted',
          templateId: EMPLOYMENT,
          templateName: { en: 'Employment verification', si: expect.any(String) },
          templateVersion: 1,
          credentialType: EMPLOYMENT_VCT,
          credentialTypeSource: 'presented',
          createdAt: new Date(d.at('09:00').getTime() - 60_000).toISOString(),
          completedAt: d.at('09:00').toISOString(),
          createdBy: { id: staffIds[STAFF.agencyAdmin], displayName: expect.any(String) },
          // a result from before scoring (migration 0028): no activity check
          anomalyLabel: null,
          anomalyScore: null,
          anomalyThreshold: null,
        },
      ],
      nextCursor: null,
      serverTime: NOW.toISOString(),
    });
    for (const forbidden of FORBIDDEN_KEYS) expect(keysOf(res.body)).not.toContain(forbidden);
  });

  it('credential type: the presented one, else the requested one (no result, or one whose signature failed)', async () => {
    const e = day('2026-11-03');
    const presented = await finished({ completedAt: e.at('09:00'), presented: KYC_VCT });
    const untrusted = await finished({
      completedAt: e.at('10:00'),
      state: 'rejected',
      reason: 'invalid_signature',
      presented: null,
    });
    const declined = await finished({
      completedAt: e.at('11:00'),
      state: 'declined',
      templateId: 'age-verification',
    });
    const items = (await history(STAFF.agencyOfficer, { from: e.from, to: e.to })).body.items as {
      id: string;
      credentialType: string;
      credentialTypeSource: string;
    }[];
    const byId = Object.fromEntries(
      items.map((i) => [i.id, [i.credentialType, i.credentialTypeSource]]),
    );
    expect(byId).toEqual({
      [presented]: [KYC_VCT, 'presented'],
      [untrusted]: [EMPLOYMENT_VCT, 'requested'],
      [declined]: [KYC_VCT, 'requested'],
    });
  });

  it('only final sessions; an overdue one is expired first (lazy expiry) and then listed', async () => {
    const e = day('2026-11-04');
    const open = idWith();
    const createdAt = e.at('10:00');
    await t.database.db.insert(verificationSessions).values({
      id: open,
      organisationId: 'agency-a',
      staffId: staffIds[STAFF.agencyOfficer]!,
      templateId: EMPLOYMENT,
      templateVersion: 1,
      requestHandleHash: hashBase64Url(secret()),
      state: secret(),
      createdAt,
      expiresAt: new Date(createdAt.getTime() + 300_000),
    });
    const res = await history(STAFF.agencyOfficer, { from: e.from, to: e.to });
    expect(res.body.items).toEqual([
      expect.objectContaining({ id: open, state: 'expired', result: 'expired' }),
    ]);
  });
});

// ---------------------------------------------------------------------------
describe('filters', () => {
  const d = day('2026-11-05');
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    ids.accepted = await finished({ completedAt: d.at('08:00'), presented: EMPLOYMENT_VCT });
    ids.rejected = await finished({
      completedAt: d.at('09:00'),
      state: 'rejected',
      presented: EMPLOYMENT_VCT,
    });
    ids.declined = await finished({
      completedAt: d.at('10:00'),
      state: 'declined',
      templateId: 'age-verification',
    });
    ids.expired = await finished({ completedAt: d.at('11:00'), state: 'expired' });
    ids.cancelled = await finished({
      completedAt: d.at('12:00'),
      state: 'cancelled',
      by: STAFF.agencyAdmin,
    });
    ids.reference = await finished({
      completedAt: d.at('13:00'),
      state: 'cancelled',
      id: idWith('abcd1234'),
    });
  });
  const window = { from: d.from, to: d.to };

  it.each([
    ['accepted', ['accepted']],
    ['rejected,declined', ['declined', 'rejected']],
    ['expired', ['expired']],
    ['cancelled,cancelled', ['reference', 'cancelled']],
  ])('result=%s (accepted = verified)', async (result, expected) => {
    expect(idsOf(await history(STAFF.agencyAdmin, { ...window, result }))).toEqual(
      expected.map((k) => ids[k]),
    );
  });

  it('templateId; reference prefix (4 to 8 characters, any case); combined', async () => {
    expect(
      idsOf(await history(STAFF.agencyAdmin, { ...window, templateId: 'age-verification' })),
    ).toEqual([ids.declined]);
    expect(idsOf(await history(STAFF.agencyAdmin, { ...window, reference: 'ABCD' }))).toEqual([
      ids.reference,
    ]);
    expect(idsOf(await history(STAFF.agencyAdmin, { ...window, reference: 'abcd1234' }))).toEqual([
      ids.reference,
    ]);
    expect(
      idsOf(
        await history(STAFF.agencyAdmin, {
          ...window,
          result: 'cancelled',
          reference: 'abcd',
          templateId: EMPLOYMENT,
        }),
      ),
    ).toEqual([ids.reference]);
    expect(
      idsOf(
        await history(STAFF.agencyAdmin, {
          ...window,
          result: 'accepted',
          templateId: 'age-verification',
        }),
      ),
    ).toEqual([]);
  });

  it('createdBy: an administrator narrows to one person; an officerâ€™s is ignored (always their own)', async () => {
    expect(
      idsOf(
        await history(STAFF.agencyAdmin, { ...window, createdBy: staffIds[STAFF.agencyAdmin]! }),
      ),
    ).toEqual([ids.cancelled]);
    const officer = await history(STAFF.agencyOfficer, {
      ...window,
      createdBy: staffIds[STAFF.agencyAdmin]!,
    });
    expect(idsOf(officer)).not.toContain(ids.cancelled);
    expect(idsOf(officer)).toContain(ids.accepted);
  });

  it('from / to with +05:30: inclusive bounds on completed_at, to the millisecond', async () => {
    const e = day('2026-11-06');
    const first = await finished({ completedAt: e.at('00:00') }); // 18:30:00Z the day before
    const before = await finished({ completedAt: e.at('00:00', -1) });
    const last = await finished({ completedAt: new Date(new Date(e.to).getTime()) });
    const after = await finished({ completedAt: new Date(new Date(e.to).getTime() + 1) });
    const found = idsOf(await history(STAFF.agencyOfficer, { from: e.from, to: e.to }));
    expect(found).toEqual([last, first]);
    expect(found).not.toContain(before);
    expect(found).not.toContain(after);
    // only one bound
    expect(
      idsOf(await history(STAFF.agencyOfficer, { from: e.to, to: day('2026-11-07').to })),
    ).toContain(after);
  });

  it.each<[string, Record<string, string | number>]>([
    ['an unknown result', { result: 'verified' }],
    ['an empty result', { result: '' }],
    ['a reference of 3 characters', { reference: 'abc' }],
    ['a reference that is no hex', { reference: 'zzzz' }],
    ['a time without an offset', { from: '2026-11-05T00:00:00' }],
    ['a date only', { to: '2026-11-05' }],
    ['from after to', { from: d.to, to: d.from }],
    ['createdBy that is no id', { createdBy: 'nimal' }],
    ['limit 0', { limit: 0 }],
    ['limit 101', { limit: 101 }],
    ['an unknown parameter', { sort: 'asc' }],
  ])('400 for %s', async (_label, query) => {
    const res = await history(STAFF.agencyAdmin, query);
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe('pages and the cursor', () => {
  const d = day('2026-11-08');
  const same = d.at('10:00');
  const ids: string[] = [];
  beforeAll(async () => {
    // three at the same instant: the id decides (descending), so no row is lost or repeated between pages
    for (const suffix of ['00000001', '00000002', '00000003'])
      ids.push(await finished({ completedAt: same, id: `${suffix}-0000-4000-8000-000000000008` }));
    ids.push(await finished({ completedAt: d.at('09:00') }));
  });
  const window = { from: d.from, to: d.to };

  it('newest first, equal times by id; nextCursor until the end, then null', async () => {
    const first = await history(STAFF.agencyOfficer, { ...window, limit: 2 });
    expect(idsOf(first)).toEqual([ids[2], ids[1]]);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await history(STAFF.agencyOfficer, {
      ...window,
      limit: 2,
      cursor: first.body.nextCursor,
    });
    expect(idsOf(second)).toEqual([ids[0], ids[3]]);
    expect(second.body.nextCursor).toBeNull();
    const all = await history(STAFF.agencyOfficer, { ...window, limit: 4 });
    expect(all.body.nextCursor).toBeNull(); // exactly a page: no empty page after it
    expect(decodeCursor(first.body.nextCursor)).toEqual({ completedAt: same, id: ids[1] });
  });

  it('limit: default 25, at most 100', async () => {
    const e = day('2026-11-09');
    for (let i = 0; i < 27; i += 1) await finished({ completedAt: e.at('10:00', i) });
    const page = await history(STAFF.agencyOfficer, { from: e.from, to: e.to });
    expect(page.body.items).toHaveLength(25);
    const rest = await history(STAFF.agencyOfficer, {
      from: e.from,
      to: e.to,
      cursor: page.body.nextCursor,
    });
    expect(rest.body.items).toHaveLength(2);
    expect(
      (await history(STAFF.agencyOfficer, { from: e.from, to: e.to, limit: 100 })).body.items,
    ).toHaveLength(27);
  });

  it.each<[string, () => string]>([
    ['not base64url', () => 'not a cursor!'],
    ['not JSON', () => Buffer.from('{oops').toString('base64url')],
    [
      'another version',
      () =>
        Buffer.from(JSON.stringify({ v: 2, c: same.toISOString(), i: ids[0] })).toString(
          'base64url',
        ),
    ],
    [
      'an extra member',
      () =>
        Buffer.from(JSON.stringify({ v: 1, c: same.toISOString(), i: ids[0], o: 'x' })).toString(
          'base64url',
        ),
    ],
    [
      'an id that is no UUID',
      () =>
        Buffer.from(JSON.stringify({ v: 1, c: same.toISOString(), i: "1' OR 1=1" })).toString(
          'base64url',
        ),
    ],
    [
      'a time that is no time',
      () => Buffer.from(JSON.stringify({ v: 1, c: 'yesterday', i: ids[0] })).toString('base64url'),
    ],
    [
      'a time in another form',
      () =>
        Buffer.from(JSON.stringify({ v: 1, c: '2026-11-08T04:30:00Z', i: ids[0] })).toString(
          'base64url',
        ),
    ],
    ['an array', () => Buffer.from('[1]').toString('base64url')],
    [
      'a changed character',
      () => {
        const valid = encodeCursor(same, ids[0]!);
        return `${valid.slice(0, -1)}${valid.endsWith('A') ? 'B' : 'A'}`;
      },
    ],
  ])('a tampered or invalid cursor (%s): 400 INVALID_CURSOR', async (_label, cursor) => {
    const res = await history(STAFF.agencyOfficer, { ...window, cursor: cursor() });
    expect(res.status).toBe(400);
    expect(['INVALID_CURSOR', 'VALIDATION_ERROR']).toContain(res.body.error.code);
  });
});

// ---------------------------------------------------------------------------
describe('GET /verifier/sessions/:id/events', () => {
  it('the status changes in order, with reason codes only; no-store', async () => {
    const d = day('2026-11-10');
    const id = await finished({ completedAt: d.at('10:00'), state: 'declined' });
    const res = await request(t.app)
      .get(`/api/v1/verifier/sessions/${id}/events`)
      .set(await bearer(STAFF.agencyOfficer));
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      items: [
        {
          fromState: null,
          toState: 'pending',
          reasonCode: null,
          at: new Date(d.at('10:00').getTime() - 60_000).toISOString(),
        },
        {
          fromState: 'pending',
          toState: 'declined',
          reasonCode: 'access_denied',
          at: d.at('10:00').toISOString(),
        },
      ],
    });
    for (const forbidden of FORBIDDEN_KEYS) expect(keysOf(res.body)).not.toContain(forbidden);
  });

  it('changes of one instant come in the order of the lifecycle; a malformed id is 400', async () => {
    const d = day('2026-11-11');
    const id = idWith();
    const at = d.at('10:00');
    await t.database.db.insert(verificationSessions).values({
      id,
      organisationId: 'agency-a',
      staffId: staffIds[STAFF.agencyOfficer]!,
      templateId: EMPLOYMENT,
      templateVersion: 1,
      requestHandleHash: hashBase64Url(secret()),
      state: secret(),
      status: 'rejected',
      version: 4,
      fetches: 1,
      nonceHash: hashBase64Url(secret()),
      createdAt: at,
      expiresAt: new Date(at.getTime() + 300_000),
      requestRetrievedAt: at,
      responseReceivedAt: at,
      completedAt: at,
      outcomeReasonCode: 'wrong_nonce',
    });
    // inserted in the "wrong" order on purpose
    await t.database.db.insert(verificationSessionEvents).values(
      (
        [
          ['response_received', 'rejected', 'wrong_nonce'],
          ['request_retrieved', 'response_received', null],
          [null, 'pending', null],
          ['pending', 'request_retrieved', null],
        ] as const
      ).map(([fromStatus, toStatus, reasonCode]) => ({
        sessionId: id,
        organisationId: 'agency-a',
        fromStatus,
        toStatus,
        reasonCode,
        createdAt: at,
      })),
    );
    const events = await request(t.app)
      .get(`/api/v1/verifier/sessions/${id}/events`)
      .set(await bearer(STAFF.agencyAdmin));
    expect(events.body.items.map((e: { toState: string }) => e.toState)).toEqual([
      'pending',
      'request_retrieved',
      'response_received',
      'rejected',
    ]);
    const bad = await request(t.app)
      .get('/api/v1/verifier/sessions/not-an-id/events')
      .set(await bearer(STAFF.agencyAdmin));
    expect(bad.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe('the indexes of migration 0020', () => {
  it('the history query of an organisation, and of one officer, uses its index (PostgreSQL planner, PGlite)', async () => {
    const db = t.database.db;
    // a handful of rows: the planner would scan the table; forbid that to see which index it can use
    await db.execute(sql`SET enable_seqscan = off`);
    try {
      const plan = async (query: ReturnType<typeof sql>) =>
        JSON.stringify(
          ((await db.execute(sql`EXPLAIN ${query}`)) as unknown as { rows: unknown[] }).rows,
        );
      expect(
        await plan(sql`SELECT id FROM verification_sessions
          WHERE organisation_id = 'agency-a' AND completed_at IS NOT NULL
          ORDER BY completed_at DESC, id DESC LIMIT 26`),
      ).toContain('verification_sessions_history_idx');
      expect(
        await plan(sql`SELECT id FROM verification_sessions
          WHERE organisation_id = 'agency-a' AND staff_id = ${staffIds[STAFF.agencyOfficer]}::uuid
            AND completed_at IS NOT NULL
          ORDER BY completed_at DESC, id DESC LIMIT 26`),
      ).toContain('verification_sessions_history_staff_idx');
    } finally {
      await db.execute(sql`RESET enable_seqscan`);
    }
  });
});

// ---------------------------------------------------------------------------
describe('the synthetic seed history (seed-data/verification-history.json)', () => {
  it('36 final sessions of Lanka Talent Bridge over 30 days, by both accounts, with history and results that satisfy the CHECKs; no disclosures; once', async () => {
    const database = await freshDatabase();
    try {
      const db = database.db;
      const first = await seedDatabase(db, { staffPassword: 'seed-test-password', now: NOW });
      expect(first.verificationSessions).toBe(36);
      const again = await seedDatabase(db, { staffPassword: 'seed-test-password', now: NOW });
      expect(again.verificationSessions).toBe(0);
      const sessions = await db.select().from(verificationSessions);
      expect(sessions).toHaveLength(36);
      expect(new Set(sessions.map((s) => s.organisationId))).toEqual(new Set(['agency-a']));
      expect(new Set(sessions.map((s) => s.staffId)).size).toBe(2);
      expect(new Set(sessions.map((s) => s.status))).toEqual(
        new Set(['verified', 'rejected', 'declined', 'expired', 'cancelled']),
      );
      for (const s of sessions) {
        expect(s.completedAt!.getTime()).toBeLessThan(NOW.getTime());
        expect(s.completedAt!.getTime()).toBeGreaterThan(NOW.getTime() - 31 * 86_400_000);
      }
      const rejectedReasons = new Set(
        sessions.filter((s) => s.status === 'rejected').map((s) => s.outcomeReasonCode),
      );
      expect(rejectedReasons.size).toBeGreaterThanOrEqual(5);
      // every result: accepted exactly for the verified ones, and only with five passed checks (the database agrees)
      const results = await db.select().from(verificationResults);
      expect(results).toHaveLength(
        sessions.filter((s) => ['verified', 'rejected'].includes(s.status)).length,
      );
      for (const r of results) {
        const session = sessions.find((s) => s.id === r.sessionId)!;
        expect(r.outcome).toBe(session.status === 'verified' ? 'accepted' : 'rejected');
        expect(r.firstFailureCode).toBe(session.outcomeReasonCode);
      }
      expect((await db.select({ n: count() }).from(verificationDisclosures))[0]!.n).toBe(0);
      // five synthetic activity checks (Decision 088): every state; each with its anomaly_scored event after the
      // verified / rejected one; the chain still verifies
      const labels = results
        .filter((r) => r.anomalyStatus !== null)
        .map((r) => anomalyLabelOf(r.anomalyStatus, r.anomalyLabel))
        .sort();
      expect(labels).toEqual(['normal', 'normal', 'not_scored', 'suspicious', 'suspicious']);
      const scored = await db
        .select()
        .from(verificationEvents)
        .where(eq(verificationEvents.eventType, 'anomaly_scored'));
      // + the flagged activity (Decision 089): 6 background scores of session_created, 1 of a refused submission
      expect(scored).toHaveLength(12);
      const scoredTypes: string[] = [];
      for (const event of scored) {
        const [of] = await db
          .select()
          .from(verificationEvents)
          .where(eq(verificationEvents.id, event.scoredEventId!));
        scoredTypes.push(of!.eventType);
        expect(event.chainSeq).toBe(of!.chainSeq + 1);
      }
      expect(scoredTypes.sort()).toEqual([
        'rejected',
        'session_created',
        'session_created',
        'session_created',
        'session_created',
        'session_created',
        'session_created',
        'submission_refused',
        'verified',
        'verified',
        'verified',
        'verified',
      ]);
      // the flags (latest suspicious) and their reviews: 2 results, 5 of the burst, 1 refusal; 4 reviews of 3 flags
      const suspicious = scored.filter((e) => e.anomalyLabel === 'suspicious');
      expect(suspicious).toHaveLength(8);
      const reviews = await db.select().from(flaggedEventReviews).orderBy(flaggedEventReviews.id);
      expect(reviews.map((r) => [r.decision, r.category])).toEqual([
        ['legitimate', 'known_busy_period'],
        ['legitimate', 'staff_testing'],
        ['legitimate', 'staff_testing'],
        ['concern', 'suspected_misuse'],
      ]);
      for (const r of reviews) {
        expect(suspicious.map((e) => e.scoredEventId)).toContain(r.eventId);
        expect(r.reviewedAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
      }
      expect(new Set(reviews.map((r) => r.eventId)).size).toBe(3);
      for (const report of await verifyEventChains(db)) expect(report).toMatchObject({ ok: true });
      // the history of each ends in its state
      for (const s of sessions) {
        const events = await db
          .select()
          .from(verificationSessionEvents)
          .where(eq(verificationSessionEvents.sessionId, s.id));
        expect(events.some((e) => e.toStatus === s.status)).toBe(true);
        expect(events.some((e) => e.fromStatus === null && e.toStatus === 'pending')).toBe(true);
      }
    } finally {
      await database.close();
    }
  });

  it('seededChecks(): an unknown reason is a mistake of the data', () => {
    expect(() => seededChecks('no_such_reason')).toThrow(/no check/);
  });

  it('seededAnomaly(): a label that does not match the score is a mistake of the data; Not Scored reasons', () => {
    const at = new Date(NOW);
    expect(() => seededAnomaly({ label: 'normal', score: 0.9 }, at)).toThrow(/does not match/);
    expect(() => seededAnomaly({ label: 'suspicious', score: 0.1 }, at)).toThrow(/does not match/);
    expect(seededAnomaly({ label: 'suspicious', score: 0.7 }, at)).toMatchObject({
      status: 'scored',
      label: 'suspicious',
      threshold: SEED_ANOMALY_THRESHOLD,
      reasons: [],
    });
    for (const [reason, latency] of [
      ['timeout', 301],
      ['unavailable', 3],
      ['circuit_open', 0],
    ] as const)
      expect(seededAnomaly({ not_scored: reason }, at)).toMatchObject({
        status: 'not_scored',
        label: null,
        notScoredReason: reason,
        latencyMs: latency,
      });
  });
});

// ---------------------------------------------------------------------------
describe('the activity check label and filter (Decision 088)', () => {
  const d = day('2026-11-20');
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    ids.normal = await finished({
      completedAt: d.at('09:00'),
      presented: EMPLOYMENT_VCT,
      anomaly: 'normal',
    });
    ids.suspicious = await finished({
      completedAt: d.at('09:10'),
      presented: EMPLOYMENT_VCT,
      anomaly: 'suspicious',
    });
    ids.rejectedSuspicious = await finished({
      completedAt: d.at('09:20'),
      state: 'rejected',
      presented: EMPLOYMENT_VCT,
      anomaly: 'suspicious',
    });
    ids.notScored = await finished({
      completedAt: d.at('09:30'),
      presented: EMPLOYMENT_VCT,
      anomaly: 'not_scored',
    });
    ids.before = await finished({ completedAt: d.at('09:40'), presented: EMPLOYMENT_VCT });
    ids.declined = await finished({ completedAt: d.at('09:50'), state: 'declined' });
    // the admin's own, suspicious: never in the officer's history, whatever the filter
    ids.admins = await finished({
      completedAt: d.at('10:00'),
      by: STAFF.agencyAdmin,
      presented: EMPLOYMENT_VCT,
      anomaly: 'suspicious',
    });
  });
  const labels = (res: request.Response) =>
    Object.fromEntries(
      (res.body.items as { id: string; anomalyLabel: string | null }[]).map((i) => [
        i.id,
        i.anomalyLabel,
      ]),
    );

  it('each item: the label, score and threshold of its result (Decision 089); null without a score', async () => {
    const res = await history(STAFF.agencyAdmin, { from: d.from, to: d.to });
    expect(res.status).toBe(200);
    expect(labels(res)).toEqual({
      [ids.normal!]: 'normal',
      [ids.suspicious!]: 'suspicious',
      [ids.rejectedSuspicious!]: 'suspicious',
      [ids.notScored!]: 'not_scored',
      [ids.before!]: null,
      [ids.declined!]: null,
      [ids.admins!]: 'suspicious',
    });
    const scores = Object.fromEntries(
      (
        res.body.items as {
          id: string;
          anomalyScore: number | null;
          anomalyThreshold: number | null;
        }[]
      ).map((i) => [i.id, [i.anomalyScore, i.anomalyThreshold]]),
    );
    expect(scores).toEqual({
      [ids.normal!]: [0.2134, 0.6421],
      [ids.suspicious!]: [0.8123, 0.6421],
      [ids.rejectedSuspicious!]: [0.8123, 0.6421],
      [ids.notScored!]: [null, null],
      [ids.before!]: [null, null],
      [ids.declined!]: [null, null],
      [ids.admins!]: [0.8123, 0.6421],
    });
    // numbers only: never the model, the reasons or why it was not scored
    const body = JSON.stringify(res.body);
    for (const leak of ['iforest', 'reasons', 'org_sessions_1h', 'timeout', 'latency'])
      expect(body).not.toContain(leak);
  });

  it.each([
    ['suspicious', ['rejectedSuspicious', 'suspicious', 'admins']],
    ['normal', ['normal']],
    ['not_scored', ['notScored']],
  ])('?anomaly=%s: only those (admin: the organisation)', async (anomaly, expected) => {
    const res = await history(STAFF.agencyAdmin, { from: d.from, to: d.to, anomaly });
    expect(res.status).toBe(200);
    expect(new Set(idsOf(res))).toEqual(new Set(expected.map((key) => ids[key])));
  });

  it('an officer: their own sessions only, with or without the filter (scope unchanged)', async () => {
    const all = await history(STAFF.agencyOfficer, { from: d.from, to: d.to });
    expect(idsOf(all)).not.toContain(ids.admins);
    expect(idsOf(all)).toHaveLength(6);
    const suspicious = await history(STAFF.agencyOfficer, {
      from: d.from,
      to: d.to,
      anomaly: 'suspicious',
    });
    expect(new Set(idsOf(suspicious))).toEqual(new Set([ids.suspicious, ids.rejectedSuspicious]));
    // another organisation sees nothing of these
    const shop = await history(STAFF.shopAdmin, { from: d.from, to: d.to, anomaly: 'suspicious' });
    expect(idsOf(shop)).toEqual([]);
  });

  it('combines with the other filters and pages with the cursor', async () => {
    const rejected = await history(STAFF.agencyOfficer, {
      from: d.from,
      to: d.to,
      anomaly: 'suspicious',
      result: 'rejected',
    });
    expect(idsOf(rejected)).toEqual([ids.rejectedSuspicious]);
    const first = await history(STAFF.agencyAdmin, {
      from: d.from,
      to: d.to,
      anomaly: 'suspicious',
      limit: 2,
    });
    expect(idsOf(first)).toEqual([ids.admins, ids.rejectedSuspicious]);
    const second = await history(STAFF.agencyAdmin, {
      from: d.from,
      to: d.to,
      anomaly: 'suspicious',
      limit: 2,
      cursor: first.body.nextCursor,
    });
    expect([idsOf(second), second.body.nextCursor]).toEqual([[ids.suspicious], null]);
  });

  it.each(['', 'unknown', 'Suspicious', 'normal,suspicious', 'null', 'missing'])(
    '?anomaly=%s: 400',
    async (anomaly) => {
      const res = await history(STAFF.agencyAdmin, { anomaly });
      expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    },
  );

  it('anomalyLabelOf(): the stored status and label to the history label', () => {
    expect(anomalyLabelOf(null, null)).toBeNull();
    expect(anomalyLabelOf('scored', 'normal')).toBe('normal');
    expect(anomalyLabelOf('scored', 'suspicious')).toBe('suspicious');
    expect(anomalyLabelOf('not_scored', null)).toBe('not_scored');
    // anything the CHECK would refuse is no label
    expect(anomalyLabelOf('scored', null)).toBeNull();
    expect(anomalyLabelOf('scored', 'other')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('sort=anomaly_score (Decision 089)', () => {
  const d = day('2026-11-21');
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    // two sessions share 0.7500 (the tie is broken by id, descending)
    ids.high = await finished({
      completedAt: d.at('09:00'),
      presented: EMPLOYMENT_VCT,
      anomaly: 'suspicious',
      score: 0.9312,
    });
    ids.tieLow = await finished({
      id: idWith('11111111'),
      completedAt: d.at('09:10'),
      presented: EMPLOYMENT_VCT,
      anomaly: 'suspicious',
      score: 0.75,
    });
    ids.tieHigh = await finished({
      id: idWith('ffffffff'),
      completedAt: d.at('09:20'),
      presented: EMPLOYMENT_VCT,
      anomaly: 'suspicious',
      score: 0.75,
    });
    ids.normal = await finished({
      completedAt: d.at('09:30'),
      presented: EMPLOYMENT_VCT,
      anomaly: 'normal',
      score: 0.1204,
    });
    ids.notScored = await finished({
      completedAt: d.at('09:40'),
      presented: EMPLOYMENT_VCT,
      anomaly: 'not_scored',
    });
    ids.declined = await finished({ completedAt: d.at('09:50'), state: 'declined' });
    ids.admins = await finished({
      completedAt: d.at('10:00'),
      by: STAFF.agencyAdmin,
      presented: EMPLOYMENT_VCT,
      anomaly: 'suspicious',
      score: 0.99,
    });
  });
  const unscoredOrder = () => [ids.declined!, ids.notScored!].sort().reverse(); // id descending among the unscored

  it('highest score first, ties by id descending, unscored last (also by id)', async () => {
    const res = await history(STAFF.agencyOfficer, {
      from: d.from,
      to: d.to,
      sort: 'anomaly_score',
    });
    expect(res.status).toBe(200);
    expect(idsOf(res)).toEqual([ids.high, ids.tieHigh, ids.tieLow, ids.normal, ...unscoredOrder()]);
    // the default order is unchanged: newest first
    const byTime = await history(STAFF.agencyOfficer, {
      from: d.from,
      to: d.to,
      sort: 'completed_at',
    });
    expect(idsOf(byTime)).toEqual([
      ids.declined,
      ids.notScored,
      ids.normal,
      ids.tieHigh,
      ids.tieLow,
      ids.high,
    ]);
  });

  it('pages of one, two and three: every session exactly once, in order, across the tie and the unscored', async () => {
    const expected = [ids.high, ids.tieHigh, ids.tieLow, ids.normal, ...unscoredOrder()];
    for (const limit of [1, 2, 3]) {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 10; i += 1) {
        const res = await history(STAFF.agencyOfficer, {
          from: d.from,
          to: d.to,
          sort: 'anomaly_score',
          limit,
          ...(cursor ? { cursor } : {}),
        });
        expect(res.status).toBe(200);
        seen.push(...idsOf(res));
        cursor = res.body.nextCursor ?? undefined;
        if (!cursor) break;
      }
      expect(seen, `limit ${limit}`).toEqual(expected);
    }
  });

  it('the scope and the filters still hold: an admin sees the organisation; ?anomaly= combines', async () => {
    const admin = await history(STAFF.agencyAdmin, {
      from: d.from,
      to: d.to,
      sort: 'anomaly_score',
      anomaly: 'suspicious',
    });
    expect(idsOf(admin)).toEqual([ids.admins, ids.high, ids.tieHigh, ids.tieLow]);
    const shop = await history(STAFF.shopAdmin, { from: d.from, to: d.to, sort: 'anomaly_score' });
    expect(idsOf(shop)).toEqual([]);
  });

  it('a cursor of the other order, an edited one or an unknown sort is a 400', async () => {
    const time = encodeCursor(d.at('09:00'), ids.high!);
    const score = encodeScoreCursor(0.75, ids.tieHigh!);
    for (const [sort, cursor] of [
      ['anomaly_score', time],
      ['completed_at', score],
    ] as const) {
      const res = await history(STAFF.agencyOfficer, { sort, cursor });
      expect(res.status, sort).toBe(400);
      expect(res.body.error.code).toBe('INVALID_CURSOR');
    }
    const bad = await history(STAFF.agencyOfficer, { sort: 'score' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('decodeScoreCursor(): only its own canonical form', () => {
    const id = '5eed4157-0000-4000-8000-000000000001';
    expect(decodeScoreCursor(encodeScoreCursor(0.75, id))).toEqual({ score: 0.75, id });
    expect(decodeScoreCursor(encodeScoreCursor(null, id))).toEqual({ score: null, id });
    const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    for (const cursor of [
      'not a cursor!',
      Buffer.from('{').toString('base64url'),
      enc(null),
      enc([1]),
      enc({ v: 1, k: 's', s: 1.5, i: id }),
      enc({ v: 1, k: 's', s: -0.1, i: id }),
      enc({ v: 1, k: 's', s: '0.5', i: id }),
      enc({ v: 1, k: 't', s: 0.5, i: id }),
      enc({ v: 2, k: 's', s: 0.5, i: id }),
      enc({ v: 1, k: 's', s: 0.5, i: 'nope' }),
      enc({ v: 1, k: 's', s: 0.5, i: id, x: 1 }),
      enc({ i: id, k: 's', s: 0.5, v: 1 }), // not the canonical key order
      `${encodeScoreCursor(0.5, id)}=`,
    ])
      expect(() => decodeScoreCursor(cursor), cursor).toThrow(/cursor/i);
  });
});

// ---------------------------------------------------------------------------
describe('edges', () => {
  it('a template that is no longer known: no name, no requested type', async () => {
    const d = day('2026-11-12');
    const id = await finished({
      completedAt: d.at('10:00'),
      state: 'cancelled',
      templateId: 'retired-template',
    });
    const [item] = (await history(STAFF.agencyOfficer, { from: d.from, to: d.to })).body.items;
    expect(item).toMatchObject({
      id,
      templateName: null,
      credentialType: null,
      credentialTypeSource: 'requested',
    });
  });

  it('a cursor of JSON null: 400', async () => {
    const res = await history(STAFF.agencyOfficer, {
      cursor: Buffer.from('null').toString('base64url'),
    });
    expect([res.status, res.body.error.code]).toEqual([400, 'INVALID_CURSOR']);
  });

  describe('a verification history file that the seed refuses, or reads as it is', () => {
    const FIXTURES = fileURLToPath(new URL('./fixtures/seed-data/', import.meta.url));
    const SESSION = {
      id: '5eed4157-ffff-4000-8000-000000000001',
      days_ago: 2,
      time: '10:00',
      template: EMPLOYMENT,
      created_by: 'officer',
      result: 'accepted',
    };
    async function withHistory(content: string) {
      const dir = await mkdtemp(join(tmpdir(), 'univault-history-seed-'));
      for (const file of ['issuers.json', 'verifiers.json', 'employees.json', 'customers.json'])
        await copyFile(join(FIXTURES, file), join(dir, file));
      await writeFile(join(dir, 'verification-history.json'), content);
      return dir;
    }
    const file = (over: Record<string, unknown> = {}, session: Record<string, unknown> = {}) =>
      JSON.stringify({
        _synthetic: true,
        organisation_key: 'agency-a',
        sessions: [{ ...SESSION, ...session }],
        ...over,
      });

    it.each<[string, string, RegExp]>([
      ['malformed JSON', '{oops', /JSON/],
      ['not marked synthetic', file({ _synthetic: false }), /not marked _synthetic/],
      [
        'of an organisation that does not verify',
        file({ organisation_key: 'employer-a' }),
        /belongs to no verifier/,
      ],
      ['with an unknown template', file({}, { template: 'no-such-template' }), /unknown template/],
      // the dual organisation's officer@ is an issuer officer (no verifier role); its verifier officer is verifier-officer@
      ['of an organisation without officer@', file({ organisation_key: 'bank-a' }), /no officer/],
    ])('%s: refused, nothing seeded', async (_label, content, error) => {
      const dir = await withHistory(content);
      const database = await freshDatabase();
      try {
        await expect(
          seedDatabase(database.db, {
            dataDir: dir,
            staffPassword: 'seed-test-password',
            now: NOW,
          }),
        ).rejects.toThrow(error);
        expect((await database.db.select({ n: count() }).from(verificationSessions))[0]!.n).toBe(0);
      } finally {
        await database.close();
        await rm(dir, { recursive: true, force: true });
      }
    });

    it('an accepted session without an issuer: a result without one', async () => {
      const dir = await withHistory(file());
      const database = await freshDatabase();
      try {
        const result = await seedDatabase(database.db, {
          dataDir: dir,
          staffPassword: 'seed-test-password',
          now: NOW,
        });
        expect(result.verificationSessions).toBe(1);
        const [row] = await database.db.select().from(verificationResults);
        expect(row).toMatchObject({
          outcome: 'accepted',
          issuerOrgId: null,
          credentialType: EMPLOYMENT_VCT,
        });
      } finally {
        await database.close();
        await rm(dir, { recursive: true, force: true });
      }
    });
  });
});
