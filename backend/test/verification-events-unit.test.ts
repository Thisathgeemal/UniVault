/**
 * Verification events without an app (migrations 0024 and 0025, Decisions 062-064 and 067): hints, hashing, the append-only trigger,
 * chain verification (also of a tampered row), concurrent inserts, the retention purge with its checkpoint, the
 * dataset writers, the synthetic generator and the analytics CLI.
 */
import { createHash, createSecretKey, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { instantOf, parseArgs, runCli, UsageError } from '../src/analytics/cli.js';
import {
  createPseudonymiser,
  dataDictionary,
  EXPORT_COLUMN_NAMES,
  formatRows,
  SYNTHETIC_COLUMN_NAMES,
} from '../src/analytics/dataset.js';
import { ANOMALY_TYPES, generateSynthetic } from '../src/analytics/synthetic.js';
import type { Database } from '../src/db/client.js';
import { verificationEventChains, verificationEvents } from '../src/db/schema.js';
import { startDisclosurePurge } from '../src/services/disclosure-purge.js';
import {
  canonicalJson,
  chainKeyOf,
  EVENT_SCHEMA_VERSION,
  createNetworkHinter,
  eventHashOf,
  failedReasonCodes,
  networkPrefix,
  parseDeviceHint,
  purgeVerificationEvents,
  recordEvent,
  verifyEventChains,
  type EventInput,
} from '../src/services/verification-events.js';
import { dbError, freshDatabase, insertIssuersAndKey } from './db/helpers.js';

const DAY = 86_400_000;
/** One statement per query (the driver refuses several). */
const run = async (database: Database, ...statements: string[]) => {
  for (const statement of statements) await database.db.execute(sql.raw(statement));
};
/** An UPDATE or DELETE with the append-only trigger lifted (tests only: what an attacker with database access does). */
const tamper = (database: Database, statement: string) =>
  run(
    database,
    'ALTER TABLE verification_events DISABLE TRIGGER verification_events_no_change',
    statement,
    'ALTER TABLE verification_events ENABLE TRIGGER verification_events_no_change',
  );
const T0 = new Date('2026-12-01T03:00:00.000Z');
const refusal = (at: Date, orgId: string | null = null, reason = 'malformed'): EventInput => ({
  type: 'submission_refused',
  occurredAt: at,
  orgId,
  sessionId: null,
  outcome: 'refused',
  reasonCodes: [reason],
});

describe('device hint (the wallet header, Decision 063)', () => {
  it.each([
    ['android/1.0.0', { platform: 'android', walletVersion: '1.0.0' }],
    ['ios/12.34.567', { platform: 'ios', walletVersion: '12.34.567' }],
    [' android/2.0.1 ', { platform: 'android', walletVersion: '2.0.1' }],
  ])('%j → platform and version', (header, hint) => {
    expect(parseDeviceHint(header)).toEqual(hint);
  });

  it.each([
    undefined,
    '',
    'windows/1.0.0',
    'android/1.0',
    'android/1.0.0.0',
    'Android/1.0.0',
    'android/1.0.0; Pixel 8',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36',
    'x'.repeat(40),
    'ios/1000.0.0',
  ])('%j → unknown, no version', (header) => {
    expect(parseDeviceHint(header)).toEqual({ platform: 'unknown', walletVersion: null });
  });
});

describe('network hint (Decision 063)', () => {
  it.each([
    ['203.0.113.77', '4:203.0.113'],
    ['::ffff:203.0.113.77', '4:203.0.113'],
    ['::ffff:cb00:714d', '4:203.0.113'],
    ['2001:db8:abcd:12::1', '6:2001:0db8:abcd'],
    ['2001:DB8:ABCD:0012:0000:0000:0000:0001', '6:2001:0db8:abcd'],
    ['fe80::1%eth0', '6:fe80:0000:0000'],
    ['::1', '6:0000:0000:0000'],
    ['64:ff9b::192.0.2.33', '6:0064:ff9b:0000'],
  ])('the prefix of %s is %s', (address, prefix) => {
    expect(networkPrefix(address)).toBe(prefix);
  });

  it.each([undefined, '', 'localhost', '999.1.1.1', 'not an address'])(
    '%j has no prefix',
    (address) => {
      expect(networkPrefix(address)).toBeNull();
    },
  );

  const master = createSecretKey(randomBytes(32));
  const hinter = () => createNetworkHinter(async () => ({ key: master }));

  it('the same /24 on the same day: the same hint; another day or another network: another', async () => {
    const hint = hinter();
    const a = await hint('203.0.113.7', T0);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(await hint('203.0.113.250', new Date(T0.getTime() + 3600_000))).toBe(a);
    expect(await hint('::ffff:203.0.113.9', T0)).toBe(a);
    expect(await hint('203.0.114.7', T0)).not.toBe(a);
    const nextDay = await hint('203.0.113.7', new Date(T0.getTime() + DAY));
    expect(nextDay).toMatch(/^[0-9a-f]{32}$/);
    expect(nextDay).not.toBe(a);
    // and back to the first day (the day key is recomputed, the same)
    expect(await hint('203.0.113.7', T0)).toBe(a);
  });

  it('another master key: unrelated hints; the address itself is in no hint', async () => {
    const other = createNetworkHinter(async () => ({ key: createSecretKey(randomBytes(32)) }));
    const a = await hinter()('198.51.100.20', T0);
    expect(await other('198.51.100.20', T0)).not.toBe(a);
    // The hint is 32 hex characters only (so never the dotted address or its /24), never the
    // address bytes in hex (198.51.100.20 = c6 33 64 14), and never an unkeyed hash of the
    // address or its prefix. Deterministic checks: a random hint may contain "198" by chance.
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toContain('c6336414');
    for (const text of ['198.51.100.20', '198.51.100', '4:198.51.100']) {
      expect(a).not.toBe(createHash('sha256').update(text).digest('hex').slice(0, 32));
    }
  });

  it('no address, or no key: null, never an error', async () => {
    expect(await hinter()(undefined, T0)).toBeNull();
    const broken = createNetworkHinter(async () => {
      throw new Error('no key');
    });
    expect(await broken('203.0.113.7', T0)).toBeNull();
  });
});

describe('canonical JSON and failed reason codes', () => {
  it('sorts keys at every level, writes dates as ISO and leaves out undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: null, y: 'x' }], c: T0 }, u: undefined })).toBe(
      '{"a":{"c":"2026-12-01T03:00:00.000Z","d":[2,{"y":"x","z":null}]},"b":1}',
    );
  });

  it('every failed check counts, in check order; passed and not checked do not', () => {
    expect(
      failedReasonCodes([
        { status: 'passed', reasonCode: null },
        { status: 'failed', reasonCode: 'wrong_nonce' },
        { status: 'failed', reasonCode: 'status_unavailable' },
        { status: 'not_checked', reasonCode: null },
        { status: 'failed', reasonCode: null },
      ]),
    ).toEqual(['wrong_nonce', 'status_unavailable']);
  });
});

describe('the table (migration 0024): append-only, chained, purged with a checkpoint', () => {
  let database: Database;
  const insert = (input: EventInput) => database.db.transaction((tx) => recordEvent(tx, input));

  beforeAll(async () => {
    database = await freshDatabase();
    await insertIssuersAndKey(database);
  });
  afterAll(async () => {
    await database.close();
  });

  it('chains per organisation: sequence 1, 2, …, each prev_hash = the previous event_hash', async () => {
    const first = await insert(refusal(T0, 'employer-a'));
    const second = await insert(refusal(new Date(T0.getTime() + 1000), 'employer-a', 'oversized'));
    const platform = await insert(refusal(T0));
    expect(first).toMatchObject({ chainKey: 'org:employer-a', chainSeq: 1, prevHash: null });
    expect(second).toMatchObject({
      chainKey: 'org:employer-a',
      chainSeq: 2,
      prevHash: first.eventHash,
    });
    expect(platform).toMatchObject({ chainKey: 'platform', chainSeq: 1, prevHash: null });
    const { eventHash, ...rest } = second;
    expect(eventHashOf(rest)).toBe(eventHash);
    expect(chainKeyOf(null)).toBe('platform');
  });

  it('schema version 2 (Decision 067): the server timings are hashed; a version 1 row hashes as it did before migration 0025', async () => {
    // its own database: the shared one's chains are counted by the purge test
    const own = await freshDatabase();
    const event = await own.db
      .transaction((tx) =>
        recordEvent(tx, {
          ...refusal(T0, null, 'oversized'),
          handlingMs: 12.6,
          requestObjectMs: -3,
        }),
      )
      .finally(() => own.close());
    expect(EVENT_SCHEMA_VERSION).toBe(5);
    // whole milliseconds, never negative (as the other timings)
    expect(event).toMatchObject({ schemaVersion: 5, handlingMs: 13, requestObjectMs: 0 });
    const { eventHash, ...rest } = event;
    expect(eventHashOf(rest)).toBe(eventHash);
    expect(eventHashOf({ ...rest, handlingMs: 14 })).not.toBe(eventHash);
    expect(eventHashOf({ ...rest, requestObjectMs: 1 })).not.toBe(eventHash);
    // version 1: exactly the hash of the fields 0024 had (the two new ones are not part of it at all)
    const v1 = { ...rest, schemaVersion: 1, handlingMs: null, requestObjectMs: null };
    const {
      handlingMs: _h,
      requestObjectMs: _r,
      credentialVerifications1h: _c,
      credentialDistinctVerifiers1h: _d,
      deviceUnrecognised: _u,
      orgDistinctCredentials1h: _o,
      orgSecondsSinceLastSession: _s,
      scoredEventId: _e,
      anomalyStatus: _as,
      anomalyLabel: _al,
      anomalyScore: _sc,
      anomalyThreshold: _at,
      anomalyModelVersion: _am,
      anomalyContractVersion: _ac,
      anomalyReasons: _ar,
      anomalyNotScoredReason: _an,
      anomalyLatencyMs: _lm,
      anomalyScoredAt: _sa,
      ...before0025
    } = v1;
    const legacy = createHash('sha256').update(canonicalJson(before0025)).digest('hex');
    expect(eventHashOf(v1)).toBe(legacy);
    // version 3 (Decisions 071, 072): its three fields are hashed; a version 2 row hashes without them
    expect(eventHashOf({ ...rest, deviceUnrecognised: true })).not.toBe(eventHash);
    expect(eventHashOf({ ...rest, credentialVerifications1h: 2 })).not.toBe(eventHash);
    expect(eventHashOf({ ...rest, credentialDistinctVerifiers1h: 2 })).not.toBe(eventHash);
    const v2 = { ...rest, schemaVersion: 2 };
    expect(eventHashOf({ ...v2, deviceUnrecognised: true })).toBe(eventHashOf(v2));
    // version 4 (Decision 075): the two organisation context fields are hashed; a version 3 row hashes without them
    expect(eventHashOf({ ...rest, orgDistinctCredentials1h: 7 })).not.toBe(eventHash);
    expect(eventHashOf({ ...rest, orgSecondsSinceLastSession: 9 })).not.toBe(eventHash);
    const v3 = { ...rest, schemaVersion: 3 };
    expect(eventHashOf({ ...v3, orgDistinctCredentials1h: 7 })).toBe(eventHashOf(v3));
    // version 5 (Decision 083): the score's fields are hashed; a version 4 row hashes without them
    expect(eventHashOf({ ...rest, scoredEventId: rest.id })).not.toBe(eventHash);
    expect(eventHashOf({ ...rest, anomalyScore: 0.5 })).not.toBe(eventHash);
    expect(eventHashOf({ ...rest, anomalyNotScoredReason: 'timeout' })).not.toBe(eventHash);
    const v4 = { ...rest, schemaVersion: 4 };
    expect(eventHashOf({ ...v4, anomalyScore: 0.5, scoredEventId: rest.id })).toBe(eventHashOf(v4));
  });

  it('a chain with rows written before migration 0025 (version 1) and after (version 2) still verifies', async () => {
    const own = await freshDatabase();
    try {
      await insertIssuersAndKey(own);
      // a version 1 row as 0024's code wrote it: no server timings, the hash over the old fields
      const old = {
        id: '00000000-0000-4000-8000-000000000001',
        chainKey: 'org:bank-a',
        chainSeq: 1,
        occurredAt: T0,
        eventType: 'submission_refused' as const,
        orgId: 'bank-a',
        sessionId: null,
        templateId: null,
        templateVersion: null,
        credentialType: null,
        issuerOrgId: null,
        outcome: 'refused' as const,
        reasonCodes: ['malformed'],
        statusResult: null,
        statusAgeSeconds: null,
        fetchAfterCreateMs: null,
        responseAfterFetchMs: null,
        verificationDurationMs: null,
        handlingMs: null,
        requestObjectMs: null,
        requestFetchCount: null,
        devicePlatform: null,
        walletVersion: null,
        networkHint: null,
        schemaVersion: 1,
        prevHash: null,
        credentialVerifications1h: null,
        credentialDistinctVerifiers1h: null,
        deviceUnrecognised: null,
        orgDistinctCredentials1h: null,
        orgSecondsSinceLastSession: null,
        scoredEventId: null,
        anomalyStatus: null,
        anomalyLabel: null,
        anomalyScore: null,
        anomalyThreshold: null,
        anomalyModelVersion: null,
        anomalyContractVersion: null,
        anomalyReasons: null,
        anomalyNotScoredReason: null,
        anomalyLatencyMs: null,
        anomalyScoredAt: null,
      };
      const hash = eventHashOf(old);
      await own.db.insert(verificationEventChains).values({ chainKey: 'org:bank-a' });
      await own.db.insert(verificationEvents).values({ ...old, eventHash: hash });
      await run(
        own,
        `UPDATE verification_event_chains SET last_seq = 1, last_hash = '${hash}' WHERE chain_key = 'org:bank-a'`,
      );
      const next = await own.db.transaction((tx) =>
        recordEvent(tx, { ...refusal(new Date(T0.getTime() + 1000), 'bank-a'), handlingMs: 5 }),
      );
      expect(next).toMatchObject({ chainSeq: 2, prevHash: hash, schemaVersion: 5, handlingMs: 5 });
      expect(await verifyEventChains(own.db)).toEqual([
        expect.objectContaining({ chainKey: 'org:bank-a', ok: true }),
      ]);
      // a version 1 row can never hold them, and they are never negative
      await own.db.insert(verificationEventChains).values({ chainKey: 'platform' });
      const raw = (version: number, column: string, value: number) =>
        dbError(
          own.db.execute(
            sql.raw(
              `INSERT INTO verification_events (id, chain_key, chain_seq, occurred_at, event_type, outcome, reason_codes,
                 schema_version, prev_hash, event_hash, ${column})
               VALUES (gen_random_uuid(), 'platform', 99, now(), 'submission_refused', 'refused', '{malformed}',
                 ${version}, '${'0'.repeat(64)}', '${'1'.repeat(64)}', ${value})`,
            ),
          ),
        );
      expect(await raw(1, 'handling_ms', 5)).toMatch(/verification_events_timings_need_v2/);
      expect(await raw(1, 'request_object_ms', 5)).toMatch(/verification_events_timings_need_v2/);
      expect(await raw(2, 'handling_ms', -1)).toMatch(/verification_events_server_timings/);
      expect(await raw(2, 'request_object_ms', -1)).toMatch(/verification_events_server_timings/);
      // an unknown version (5) is refused (here migration 0027's CHECK, which wants a version 4+ row's count, may fire
      // first; the schema_version CHECK alone: org-context-counts.test.ts)
      expect(await raw(5, 'handling_ms', 1)).toMatch(
        /verification_events_(schema_version|org_context)/,
      );
    } finally {
      await own.close();
    }
  });

  it('refuses UPDATE, DELETE and TRUNCATE', async () => {
    expect(
      await dbError(database.db.execute(sql`UPDATE verification_events SET reason_codes = '{}'`)),
    ).toMatch(/append-only \(UPDATE\)/);
    expect(await dbError(database.db.execute(sql`DELETE FROM verification_events`))).toMatch(
      /append-only \(DELETE\)/,
    );
    expect(await dbError(database.db.execute(sql`TRUNCATE verification_events CASCADE`))).toMatch(
      /append-only \(TRUNCATE\)/,
    );
  });

  it('refuses values outside the rules (codes, hints, a refusal without its reason)', async () => {
    await expect(insert({ ...refusal(T0), reasonCodes: ['Not A Code'] })).rejects.toThrow(
      /fixed codes/,
    );
    await run(
      database,
      `INSERT INTO verification_event_chains (chain_key) VALUES ('platform') ON CONFLICT DO NOTHING`,
    );
    const bad = (column: string, value: string) =>
      dbError(
        database.db.execute(
          sql.raw(
            `INSERT INTO verification_events (id, chain_key, chain_seq, occurred_at, event_type, outcome, reason_codes,
               schema_version, prev_hash, event_hash, ${column})
             VALUES (gen_random_uuid(), 'platform', 999, now(), 'submission_refused', 'refused', '{malformed}', 1,
               '${'0'.repeat(64)}', '${'1'.repeat(64)}', ${value})`,
          ),
        ),
      );
    expect(await bad('network_hint', `'203.0.113.7'`)).toMatch(/verification_events_network_hint/);
    expect(await bad('device_platform', `'Mozilla/5.0'`)).toMatch(/verification_events_device/);
    expect(await bad('wallet_version', `'1.0.0'`)).toMatch(/verification_events_device/);
    expect(await bad('credential_type', `'eyJhbGciOi.x.y'`)).toMatch(
      /verification_events_credential_type/,
    );
    expect(await bad('template_id', `'employment-verification'`)).toMatch(
      /verification_events_template/,
    );
    const noReason = await dbError(
      database.db.execute(
        sql.raw(`INSERT INTO verification_events (id, chain_key, chain_seq, occurred_at, event_type, outcome,
          schema_version, event_hash) VALUES (gen_random_uuid(), 'platform', 998, now(), 'submission_refused',
          'refused', 1, '${'1'.repeat(64)}')`),
      ),
    );
    expect(noReason).toMatch(/verification_events_(refusal|hashes)/);
  });

  it('concurrent inserts into one chain: no gap, no fork, the chain verifies', async () => {
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        insert(refusal(new Date(T0.getTime() + 10_000 + i), 'bank-a', 'rate_limited')),
      ),
    );
    const rows = await database.db
      .select({ seq: verificationEvents.chainSeq })
      .from(verificationEvents)
      .where(sql`chain_key = 'org:bank-a'`);
    expect(rows.map((r) => r.seq).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    );
    expect((await verifyEventChains(database.db)).every((r) => r.ok)).toBe(true);
  });

  it('verification finds an edited row (trigger lifted for the test), a deleted one and a moved head', async () => {
    const [victim] = await database.db
      .select()
      .from(verificationEvents)
      .where(sql`chain_key = 'org:bank-a' AND chain_seq = 5`);
    const edit = (statement: string) => tamper(database, statement);
    await edit(
      `UPDATE verification_events SET reason_codes = '{oversized}' WHERE id = '${victim!.id}'`,
    );
    let report = (await verifyEventChains(database.db, 3)).find(
      (r) => r.chainKey === 'org:bank-a',
    )!;
    expect(report).toMatchObject({
      ok: false,
      brokenEventId: victim!.id,
      problem: 'event_hash',
      events: 4,
    });
    await edit(
      `UPDATE verification_events SET reason_codes = '{rate_limited}' WHERE id = '${victim!.id}'`,
    );
    expect((await verifyEventChains(database.db)).every((r) => r.ok)).toBe(true);

    // a row taken out of the middle: the next one no longer follows
    const [sixth] = await database.db
      .select()
      .from(verificationEvents)
      .where(sql`chain_key = 'org:bank-a' AND chain_seq = 6`);
    await database.db.execute(
      sql`CREATE TEMP TABLE kept AS SELECT * FROM verification_events WHERE id = ${sixth!.id}`,
    );
    await edit(`DELETE FROM verification_events WHERE id = '${sixth!.id}'`);
    report = (await verifyEventChains(database.db)).find((r) => r.chainKey === 'org:bank-a')!;
    expect(report).toMatchObject({ ok: false, problem: 'sequence' });
    await database.db.execute(sql`INSERT INTO verification_events SELECT * FROM kept`);
    await database.db.execute(sql`DROP TABLE kept`);

    // a wrong prev_hash, and a head that does not match the last event
    await edit(
      `UPDATE verification_events SET prev_hash = '${'a'.repeat(64)}' WHERE id = '${sixth!.id}'`,
    );
    report = (await verifyEventChains(database.db)).find((r) => r.chainKey === 'org:bank-a')!;
    expect(report).toMatchObject({ ok: false, problem: 'prev_hash', brokenEventId: sixth!.id });
    await edit(
      `UPDATE verification_events SET prev_hash = '${sixth!.prevHash}' WHERE id = '${sixth!.id}'`,
    );
    await database.db.execute(
      sql`UPDATE verification_event_chains SET last_seq = last_seq + 1 WHERE chain_key = 'org:bank-a'`,
    );
    report = (await verifyEventChains(database.db)).find((r) => r.chainKey === 'org:bank-a')!;
    expect(report).toMatchObject({ ok: false, problem: 'head' });
    await database.db.execute(
      sql`UPDATE verification_event_chains SET last_seq = last_seq - 1 WHERE chain_key = 'org:bank-a'`,
    );
    expect((await verifyEventChains(database.db)).every((r) => r.ok)).toBe(true);
  });

  it('the purge deletes a prefix per chain, moves the checkpoint, and the rest still verifies', async () => {
    // employer-a: two events at T0 / T0+1 s; platform: one at T0; bank-a: 25 at T0+10 s…
    const purged = await purgeVerificationEvents(database.db, new Date(T0.getTime() + 5000));
    expect(purged).toBe(3);
    const chains = await database.db.select().from(verificationEventChains);
    const employer = chains.find((c) => c.chainKey === 'org:employer-a')!;
    expect(employer).toMatchObject({ checkpointSeq: 2, lastSeq: 2 });
    expect(employer.checkpointHash).toBe(employer.lastHash);
    expect(chains.find((c) => c.chainKey === 'org:bank-a')).toMatchObject({ checkpointSeq: 0 });
    const reports = await verifyEventChains(database.db);
    expect(reports.every((r) => r.ok)).toBe(true);
    expect(reports.find((r) => r.chainKey === 'org:employer-a')).toMatchObject({ events: 0 });

    // new events continue from the head, and verify from the checkpoint
    const next = await insert(refusal(new Date(T0.getTime() + DAY), 'employer-a'));
    expect(next).toMatchObject({ chainSeq: 3, prevHash: employer.lastHash });
    await purgeVerificationEvents(database.db, new Date(T0.getTime() + 10_012));
    expect((await verifyEventChains(database.db)).every((r) => r.ok)).toBe(true);
    // nothing more to purge: nothing happens
    expect(await purgeVerificationEvents(database.db, new Date(T0.getTime() + 10_012))).toBe(0);
    // and outside the purge function the trigger still refuses
    expect(await dbError(database.db.execute(sql`DELETE FROM verification_events`))).toMatch(
      /append-only/,
    );
  });

  it('the scheduled purge runs the event purge with the retention cutoff, and survives its failure', async () => {
    const cutoffs: Date[] = [];
    const lines: string[] = [];
    const logger = pino({ level: 'info' }, { write: (line: string) => void lines.push(line) });
    const purge = startDisclosurePurge({
      db: database.db,
      intervalMinutes: 60,
      logger,
      now: () => T0,
      purge: async () => 0,
      eventRetentionDays: 180,
      purgeEvents: async (_db, cutoff) => {
        cutoffs.push(cutoff);
        return 4;
      },
    });
    expect(await purge.runOnce()).toBe(0);
    expect(cutoffs).toEqual([new Date(T0.getTime() - 180 * DAY)]);
    expect(lines.join('')).toMatch(/Verification events past their retention deleted/);
    await purge.stop();

    const failing = startDisclosurePurge({
      db: database.db,
      intervalMinutes: 60,
      logger,
      purge: async () => 2,
      eventRetentionDays: 30,
      purgeEvents: async () => {
        throw new Error('boom');
      },
    });
    expect(await failing.runOnce()).toBe(2);
    expect(lines.join('')).toMatch(/Scheduled purge of verification events failed/);
    expect(lines.join('')).not.toMatch(/boom/);
    await failing.stop();

    // nothing old enough: no line; a failure that is not an Error: still only a warning
    const before = lines.length;
    const quiet = startDisclosurePurge({
      db: database.db,
      intervalMinutes: 60,
      logger,
      purge: async () => 0,
      eventRetentionDays: 30,
      purgeEvents: async () => 0,
    });
    expect(await quiet.runOnce()).toBe(0);
    expect(lines.slice(before).join('')).not.toMatch(/Verification events/);
    await quiet.stop();
    const odd = startDisclosurePurge({
      db: database.db,
      intervalMinutes: 60,
      logger,
      purge: async () => 0,
      eventRetentionDays: 30,
      purgeEvents: () => Promise.reject('not an error'),
    });
    expect(await odd.runOnce()).toBe(0);
    expect(lines.slice(before).join('')).toMatch(/"errorClass":"string"/);
    await odd.stop();

    // without a retention: no event purge at all
    const none = startDisclosurePurge({
      db: database.db,
      intervalMinutes: 60,
      logger,
      purge: async () => 0,
      purgeEvents: async () => {
        throw new Error('must not run');
      },
    });
    expect(await none.runOnce()).toBe(0);
    await none.stop();
  });
});

describe('dataset writers and pseudonyms', () => {
  it('pseudonyms are stable within an export and unrelated across exports', () => {
    const one = createPseudonymiser();
    const two = createPseudonymiser();
    expect(one('org', 'agency-a')).toMatch(/^org-[0-9a-f]{10}$/);
    expect(one('org', 'agency-a')).toBe(one('org', 'agency-a'));
    expect(one('org', 'agency-a')).not.toBe(two('org', 'agency-a'));
    expect(one('ses', 'x')).toMatch(/^ses-[0-9a-f]{12}$/);
    expect(one('org', null)).toBeNull();
  });

  it('CSV quotes what needs it and joins codes with |; JSON Lines keeps arrays', () => {
    const rows = [{ a: 'x,y', b: ['wrong_nonce', 'status_stale'], c: null, d: 'say "hi"' }];
    expect(formatRows(rows, ['a', 'b', 'c', 'd'], 'csv')).toBe(
      'a,b,c,d\n"x,y",wrong_nonce|status_stale,,"say ""hi"""\n',
    );
    expect(formatRows(rows, ['b', 'c', 'missing'], 'jsonl')).toBe(
      '{"b":["wrong_nonce","status_stale"],"c":null,"missing":null}\n',
    );
  });

  it('the dictionary describes exactly the columns of the file, with the schema version', () => {
    const dictionary = dataDictionary({
      columns: EXPORT_COLUMN_NAMES,
      kind: 'export',
      pseudonymised: true,
      rows: 3,
      generatedAt: T0,
    });
    expect(dictionary.schema_version).toBe(5);
    expect(dictionary.columns.map((c) => c.name)).toEqual(EXPORT_COLUMN_NAMES);
    expect(EXPORT_COLUMN_NAMES).not.toContain('is_anomaly');
    expect(SYNTHETIC_COLUMN_NAMES.slice(-3)).toEqual([
      'is_anomaly',
      'anomaly_type',
      'is_synthetic',
    ]);
  });
});

describe('synthetic dataset (Sprint 4)', () => {
  const options = { days: 30, orgs: 5, anomalyRate: 0.03, seed: 42 };

  it('is deterministic: the same seed gives the same rows, another seed others', () => {
    const a = generateSynthetic(options);
    const b = generateSynthetic(options);
    expect(formatRows(a.rows, SYNTHETIC_COLUMN_NAMES, 'csv')).toBe(
      formatRows(b.rows, SYNTHETIC_COLUMN_NAMES, 'csv'),
    );
    expect(generateSynthetic({ ...options, seed: 43 }).summary.rows).not.toBe(a.summary.rows);
  });

  it('about the anomaly rate, every type present and labelled, every row synthetic and in time order', () => {
    const { rows, summary } = generateSynthetic(options);
    expect(summary.anomalyShare).toBeGreaterThan(0.025);
    expect(summary.anomalyShare).toBeLessThan(0.06);
    expect(rows.filter((r) => r.is_anomaly)).toHaveLength(summary.anomalyRows);
    for (const type of ANOMALY_TYPES) expect(summary.byType[type].episodes).toBeGreaterThan(0);
    expect(rows.every((r) => r.is_synthetic && r.is_anomaly === (r.anomaly_type !== null))).toBe(
      true,
    );
    expect(rows.every((r, i) => i === 0 || rows[i - 1]!.occurred_at <= r.occurred_at)).toBe(true);
    expect(new Set(rows.map((r) => r.event_type))).toEqual(
      new Set([
        'session_created',
        'request_retrieved',
        'request_fetch_limit_exceeded',
        'response_received',
        'verified',
        'rejected',
        'declined',
        'expired',
        'cancelled',
        'submission_refused',
        'result_viewed',
      ]),
    );
    // normal traffic in working hours (Colombo), odd hours only in the labelled anomaly
    const colomboHour = (iso: string) => (new Date(iso).getUTCHours() + 5.5 + 24) % 24;
    const night = rows.filter(
      (r) => r.event_type === 'session_created' && colomboHour(r.occurred_at) < 6,
    );
    expect(night.length).toBeGreaterThan(0);
    expect(night.every((r) => r.anomaly_type === 'odd_hour_activity')).toBe(true);
    expect(
      rows
        .filter((r) => r.anomaly_type === 'stale_status_spike' && r.event_type === 'rejected')
        .every((r) => r.reason_codes.includes('status_stale') && r.status_result === 'stale'),
    ).toBe(true);
  });

  it('no anomalies at rate 0; options outside their range are refused', () => {
    expect(generateSynthetic({ ...options, days: 2, anomalyRate: 0 }).summary.anomalyRows).toBe(0);
    expect(() => generateSynthetic({ ...options, days: 0 })).toThrow(RangeError);
    expect(() => generateSynthetic({ ...options, orgs: 101 })).toThrow(RangeError);
    expect(() => generateSynthetic({ ...options, anomalyRate: 0.9 })).toThrow(RangeError);
    expect(() => generateSynthetic({ ...options, seed: 1.5 })).toThrow(RangeError);
  });
});

describe('analytics CLI', () => {
  let dir: string;
  let database: Database;
  const lines: string[] = [];
  const print = (line: string) => void lines.push(line);
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'univault-analytics-'));
    database = await freshDatabase();
    await insertIssuersAndKey(database);
    for (let i = 0; i < 5; i += 1)
      await database.db.transaction((tx) =>
        recordEvent(tx, {
          ...refusal(new Date(T0.getTime() + i * 1000), i % 2 ? 'employer-a' : null),
          networkHint: 'a'.repeat(32),
          device: { platform: 'ios', walletVersion: '1.0.1' },
        }),
      );
  });
  afterAll(async () => {
    await database.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('parses options strictly', () => {
    expect([...parseArgs(['--from', '2026-12-01', '--keep-org-ids']).entries()]).toEqual([
      ['from', '2026-12-01'],
      ['keep-org-ids', true],
    ]);
    expect(() => parseArgs(['from'])).toThrow(UsageError);
    expect(instantOf('2026-12-01', true)).toEqual(new Date('2026-12-02T00:00:00Z'));
    expect(instantOf('2026-12-01T05:30:00+05:30', false)).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(() => instantOf('2026-02-30', false)).toThrow(UsageError);
    expect(() => instantOf('yesterday', false)).toThrow(UsageError);
  });

  it('export: pseudonymised CSV with its dictionary; ids kept only on request; JSON Lines', async () => {
    const out = join(dir, 'events.csv');
    const code = await runCli(
      ['export', '--from', '2026-12-01', '--to', '2026-12-01', '--out', out],
      { database, print, now: () => T0 },
    );
    expect(code).toBe(0);
    const csv = await readFile(out, 'utf8');
    const [header, ...body] = csv.trim().split('\n');
    expect(header).toBe(EXPORT_COLUMN_NAMES.join(','));
    expect(body).toHaveLength(5);
    expect(csv).not.toContain('employer-a');
    expect(csv).toMatch(/org-[0-9a-f]{10}/);
    const dictionary = JSON.parse(await readFile(`${out}.dictionary.json`, 'utf8'));
    expect(dictionary).toMatchObject({ schema_version: 5, rows: 5, pseudonymised: true });

    const kept = join(dir, 'kept.jsonl');
    await runCli(
      [
        'export',
        '--from',
        '2026-12-01T00:00:00Z',
        '--to',
        '2026-12-01',
        '--out',
        kept,
        '--keep-org-ids',
      ],
      { database, print },
    );
    const lines2 = (await readFile(kept, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(lines2.filter((l) => l.org === 'employer-a')).toHaveLength(2);
    expect(Object.keys(lines2[0])).toEqual(EXPORT_COLUMN_NAMES);
    expect(lines.join('\n')).toMatch(/KEPT/);
  });

  it('export refuses bad options', async () => {
    const run = (args: string[]) => runCli(args, { database, print });
    await expect(
      run(['export', '--from', '2026-12-02', '--to', '2026-12-01', '--out', 'x']),
    ).rejects.toThrow(/before/);
    await expect(run(['export', '--to', '2026-12-01', '--out', 'x'])).rejects.toThrow(
      /--from is required/,
    );
    await expect(
      run([
        'export',
        '--from',
        '2026-12-01',
        '--to',
        '2026-12-01',
        '--out',
        'x',
        '--format',
        'xml',
      ]),
    ).rejects.toThrow(/csv or jsonl/);
    await expect(run(['export', '--from', '--to', '2026-12-01'])).rejects.toThrow(/needs a value/);
    await expect(run(['export', '--bogus', '1'])).rejects.toThrow(/unknown option/);
    await expect(run(['nonsense'])).rejects.toThrow(/command/);
  });

  it('verify-chain: OK, or the first broken event with exit code 1', async () => {
    lines.length = 0;
    expect(await runCli(['verify-chain'], { database, print })).toBe(0);
    expect(lines.join('\n')).toMatch(/all 2 chains OK/);
    const [victim] = await database.db.select().from(verificationEvents).limit(1);
    await tamper(
      database,
      `UPDATE verification_events SET network_hint = '${'b'.repeat(32)}' WHERE id = '${victim!.id}'`,
    );
    lines.length = 0;
    expect(await runCli(['verify-chain'], { database, print })).toBe(1);
    expect(lines.join('\n')).toContain(`event_hash at event ${victim!.id}`);
    expect(lines.join('\n')).toMatch(/1 chain\(s\) BROKEN/);
  });

  it('verify-chain on an empty database; a backend on the port is refused for PGlite', async () => {
    const empty = await freshDatabase();
    lines.length = 0;
    expect(await runCli(['verify-chain'], { database: empty, print })).toBe(0);
    expect(lines.join('\n')).toMatch(/nothing to verify/);
    await empty.close();
    // nothing on the port: a database of its own (memory), migrated, verified
    await expect(
      runCli(['verify-chain'], { config: { DATABASE_URL: 'pglite://memory', PORT: 1 }, print }),
    ).resolves.toBe(0);
    // something answers on the port: refused before the database is opened
    const server = createServer((_req, res) => res.end('ok'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    try {
      await expect(
        runCli(['verify-chain'], {
          config: { DATABASE_URL: 'pglite://memory', PORT: port },
          print,
        }),
      ).rejects.toThrow(/stop it first/);
    } finally {
      await new Promise((done) => server.close(done));
    }
  });

  it('generate-synthetic: the file, its dictionary and the summary', async () => {
    lines.length = 0;
    const out = join(dir, 'synthetic.jsonl');
    const code = await runCli(
      [
        'generate-synthetic',
        '--days',
        '3',
        '--orgs',
        '2',
        '--anomaly-rate',
        '0.05',
        '--seed',
        '7',
        '--out',
        out,
      ],
      { print },
    );
    expect(code).toBe(0);
    const rows = (await readFile(out, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(rows.every((r) => r.is_synthetic === true)).toBe(true);
    expect(Object.keys(rows[0])).toEqual(SYNTHETIC_COLUMN_NAMES);
    const dictionary = JSON.parse(await readFile(`${out}.dictionary.json`, 'utf8'));
    expect(dictionary.summary.rows).toBe(rows.length);
    expect(lines.join('\n')).toMatch(/SYNTHETIC/);
    expect(lines.join('\n')).toMatch(/burst_sessions/);
    await expect(
      runCli(['generate-synthetic', '--days', 'many', '--out', out], { print }),
    ).rejects.toThrow(/number/);
    await expect(
      runCli(
        ['generate-synthetic', '--out', join(dir, 's.csv'), '--end', '2026-11-01', '--days', '1'],
        { print },
      ),
    ).resolves.toBe(0);
  });
});
