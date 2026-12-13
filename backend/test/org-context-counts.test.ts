/**
 * The two organisation context inputs of AI contract 1.2 (migration 0027, Decision 075), computed by recordEvent() itself:
 * org_distinct_credentials_1h (distinct activity hashes of the organisation in credential_activity, last hour, a count only)
 * and org_seconds_since_last_session (seconds since the organisation's previous session_created; null for its first). The
 * window edges, other organisations, the cap, events without an organisation, the hash chain (version 4), the CHECKs, and
 * that no activity hash ever reaches an event row or an export.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { datasetRow, EXPORT_COLUMN_NAMES, formatRows } from '../src/analytics/dataset.js';
import type { Database } from '../src/db/client.js';
import {
  credentialActivity,
  organisationStaff,
  verificationEventChains,
  verificationSessions,
} from '../src/db/schema.js';
import {
  EVENT_SCHEMA_VERSION,
  MAX_SECONDS_SINCE_LAST_SESSION,
  orgContextOf,
  recordEvent,
  verifyEventChains,
  type EventInput,
} from '../src/services/verification-events.js';
import { authedTestApp, STAFF } from './auth-helpers.js';
import { dbError } from './db/helpers.js';

// before any seeded verification history: only this file's events are "earlier"
const T0 = new Date('2020-01-06T05:00:00.000Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const hash = () => randomBytes(32).toString('hex');

// two verifier organisations of the seed and one staff member of each
const ORGS = { 'agency-a': STAFF.agencyOfficer, 'phone-shop-a': STAFF.shopOfficer } as const;
type Org = keyof typeof ORGS;

let database: Database;

/** A pending session row (the events table needs one for every event but a refusal). */
async function sessionOf(orgId: Org, when: Date): Promise<string> {
  const [staff] = await database.db
    .select({ id: organisationStaff.id })
    .from(organisationStaff)
    .where(eq(organisationStaff.email, ORGS[orgId]));
  const id = randomUUID();
  await database.db.insert(verificationSessions).values({
    id,
    organisationId: orgId,
    staffId: staff!.id,
    templateId: 'employment-verification',
    templateVersion: 1,
    requestHandleHash: randomBytes(32).toString('base64url'),
    state: randomBytes(32).toString('base64url'),
    createdAt: when,
    expiresAt: new Date(when.getTime() + 300_000),
  });
  return id;
}

const created = async (when: Date, orgId: Org = 'agency-a'): Promise<EventInput> => ({
  type: 'session_created',
  occurredAt: when,
  orgId,
  sessionId: await sessionOf(orgId, when),
  templateId: 'employment-verification',
  templateVersion: 1,
  requestFetchCount: 0,
});
const refusal = (when: Date, orgId: Org | null = 'agency-a'): EventInput => ({
  type: 'submission_refused',
  occurredAt: when,
  orgId,
  sessionId: null,
  outcome: 'refused',
  reasonCodes: ['malformed'],
});

const record = async (input: EventInput | Promise<EventInput>) => {
  const event = await input;
  return database.db.transaction((tx) => recordEvent(tx, event));
};
const activity = (orgId: string, activityHash: string, when: Date) =>
  database.db.insert(credentialActivity).values({ activityHash, orgId, occurredAt: when });

beforeEach(async () => {
  database = (await authedTestApp()).database;
});
afterEach(async () => {
  await database.close();
});

describe('org_seconds_since_last_session (Decision 075)', () => {
  it("null for the organisation's first session; then whole seconds since the previous session_created", async () => {
    const first = await record(created(T0));
    expect(EVENT_SCHEMA_VERSION).toBe(5);
    expect(first).toMatchObject({ schemaVersion: 5, orgSecondsSinceLastSession: null });
    // a session_created never counts itself: the gap to the one before (90.9 s → 90)
    const second = await record(created(at(90.9)));
    expect(second.orgSecondsSinceLastSession).toBe(90);
    // another event: the gap to the latest session_created at or before it
    expect((await record(refusal(at(150))))!.orgSecondsSinceLastSession).toBe(59);
    // the same millisecond as the previous session: 0
    expect((await record(created(at(150)))).orgSecondsSinceLastSession).toBe(59);
    expect((await record(refusal(at(150)))).orgSecondsSinceLastSession).toBe(0);
  });

  it("other organisations' sessions and later sessions do not count; no organisation → null", async () => {
    await record(created(T0, 'phone-shop-a'));
    // agency-a has none yet, even though phone-shop-a has one
    expect((await record(created(at(10)))).orgSecondsSinceLastSession).toBeNull();
    // a session recorded LATER but dated in the future is not "before" an earlier event
    await record(created(at(3600)));
    expect((await record(refusal(at(20)))).orgSecondsSinceLastSession).toBe(10);
    const platform = await record(refusal(at(30), null));
    expect(platform).toMatchObject({
      orgId: null,
      orgSecondsSinceLastSession: null,
      orgDistinctCredentials1h: 0,
    });
  });

  it('is capped at 10 years', async () => {
    await record(created(new Date(T0.getTime() - 11 * 365 * 86_400_000)));
    expect((await record(created(T0))).orgSecondsSinceLastSession).toBe(
      MAX_SECONDS_SINCE_LAST_SESSION,
    );
  });
});

describe('org_distinct_credentials_1h (Decision 075)', () => {
  it('counts DISTINCT activity hashes of the organisation in (t − 1 h, t]', async () => {
    const [a, b, c, d, e] = [hash(), hash(), hash(), hash(), hash()];
    await activity('agency-a', a, at(-10)); // counted
    await activity('agency-a', a, at(-5)); // the same credential again: still one
    await activity('agency-a', b, at(0)); // at t exactly: counted (the window ends at t, inclusive)
    await activity('agency-a', c, at(-3600)); // exactly one hour earlier: NOT counted (start exclusive)
    await activity('agency-a', d, at(1)); // after t: not counted
    await activity('phone-shop-a', e, at(-1)); // another organisation: not counted
    const event = await record(refusal(T0));
    expect(event.orgDistinctCredentials1h).toBe(2);
    const context = await database.db.transaction((tx) => orgContextOf(tx, 'phone-shop-a', T0));
    expect(context.orgDistinctCredentials1h).toBe(1);
  });

  it('is 0 without activity, and on every event type (a context count, not a presentation field)', async () => {
    expect((await record(created(T0))).orgDistinctCredentials1h).toBe(0);
    await activity('agency-a', hash(), at(5));
    expect((await record(created(at(6)))).orgDistinctCredentials1h).toBe(1);
  });

  it('no activity hash in the event row or in either export format; the chain verifies with version 4', async () => {
    const hashes = [hash(), hash(), hash()];
    for (const [n, h] of hashes.entries()) await activity('agency-a', h, at(-n));
    const events = [await record(created(T0)), await record(refusal(at(1)))];
    expect(events.map((e) => e.orgDistinctCredentials1h)).toEqual([3, 3]);
    const rows = events.map((e) => datasetRow(e, null));
    const texts = [
      JSON.stringify(events),
      formatRows(rows, EXPORT_COLUMN_NAMES, 'csv'),
      formatRows(rows, EXPORT_COLUMN_NAMES, 'jsonl'),
    ];
    for (const text of texts) for (const h of hashes) expect(text).not.toContain(h);
    expect(EXPORT_COLUMN_NAMES).toEqual(
      expect.arrayContaining(['org_distinct_credentials_1h', 'org_seconds_since_last_session']),
    );
    expect(rows[1]).toMatchObject({
      org_distinct_credentials_1h: 3,
      org_seconds_since_last_session: 1,
      schema_version: 5,
    });
    expect((await verifyEventChains(database.db)).every((r) => r.ok)).toBe(true);
  });
});

describe('migration 0027 CHECKs', () => {
  it('version 4 needs the distinct count in range; the gap null or in range; neither for older versions', async () => {
    await database.db
      .insert(verificationEventChains)
      .values([{ chainKey: 'platform' }, { chainKey: 'org:agency-a' }])
      .onConflictDoNothing();
    const insert = (version: number, columns: string, values: string, org = 'NULL') =>
      dbError(
        database.db.execute(
          sql.raw(
            `INSERT INTO verification_events (id, chain_key, chain_seq, occurred_at, event_type, outcome, reason_codes,
               schema_version, prev_hash, event_hash, org_id${columns ? `, ${columns}` : ''})
             VALUES (gen_random_uuid(), ${org === 'NULL' ? "'platform'" : `'org:' || ${org}`}, 99, now(),
               'submission_refused', 'refused', '{malformed}',
               ${version}, '${'0'.repeat(64)}', '${'1'.repeat(64)}', ${org}${values ? `, ${values}` : ''})`,
          ),
        ),
      );
    const CHECK = /verification_events_org_context/;
    expect(await insert(4, '', '')).toMatch(CHECK); // version 4 without the count
    expect(await insert(4, 'org_distinct_credentials_1h', '-1')).toMatch(CHECK);
    expect(await insert(4, 'org_distinct_credentials_1h', '1000001')).toMatch(CHECK);
    // no organisation: 0 and null only
    expect(await insert(4, 'org_distinct_credentials_1h', '2')).toMatch(CHECK);
    expect(
      await insert(4, 'org_distinct_credentials_1h, org_seconds_since_last_session', '0, 5'),
    ).toMatch(CHECK);
    expect(
      await insert(
        4,
        'org_distinct_credentials_1h, org_seconds_since_last_session',
        '0, 315360001',
        "'agency-a'",
      ),
    ).toMatch(CHECK);
    // older versions never hold them
    expect(await insert(3, 'org_distinct_credentials_1h', '0')).toMatch(CHECK);
    expect(await insert(3, 'org_seconds_since_last_session', '5')).toMatch(CHECK);
    expect(await insert(6, 'org_distinct_credentials_1h', '0')).toMatch(
      /verification_events_schema_version/,
    );
  });
});
