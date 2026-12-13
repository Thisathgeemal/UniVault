/**
 * Credential activity counts and device recognition (migration 0026, Decisions 071 and 072, contract 1.1): through the
 * real backend. Counts per identified credential across verifier organisations, the window, 00:00 UTC, day keys, the 24 h
 * purge (lazy, scheduled, start-up function), fail-open without a key, and the deny-list: no activity hash in any event,
 * export or API answer; the counts never in the verifier's events API. Device recognition from the wallet header only.
 */
import { createHmac, createSecretKey, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportRows } from '../src/analytics/cli.js';
import { EXPORT_COLUMN_NAMES, formatRows } from '../src/analytics/dataset.js';
import { credentialActivity, verificationEvents } from '../src/db/schema.js';
import {
  activityHashOf,
  CREDENTIAL_ACTIVITY_DATA_KEY,
  createCredentialActivity,
  credentialRefOf,
  dayKeyOf,
  purgeCredentialActivity,
  utcDay,
} from '../src/services/credential-activity.js';
import { startDisclosurePurge } from '../src/services/disclosure-purge.js';
import { recordEvent, verifyEventChains } from '../src/services/verification-events.js';
import {
  isDeviceUnrecognised,
  loadWalletReleases,
  walletReleases,
} from '../src/services/wallet-releases.js';
import { STAFF } from './auth-helpers.js';
import { dbError, freshDatabase } from './db/helpers.js';
import {
  createVerificationWorld,
  EMPLOYMENT_NAMES,
  vpToken,
  type VerificationWorld,
} from './verification-world.js';

const RELEASED = { 'UniVault-Wallet': `android/${walletReleases().current}` };
const UNRELEASED = { 'UniVault-Wallet': 'ios/9.9.9' };

let world: VerificationWorld;
const app = () => world.t.app;

/** The request object as text (superagent buffers only types it knows). */
const asText = ((
  r: { setEncoding: (e: string) => void; on: (e: string, f: (c?: string) => void) => void },
  done: (e: null, b: string) => void,
) => {
  let text = '';
  r.setEncoding('utf8');
  r.on('data', (chunk?: string) => (text += chunk ?? ''));
  r.on('end', () => done(null, text));
}) as unknown as Parameters<request.Test['parse']>[0];

/** One verification by `email`'s organisation with the world's credential; `nonce` 'wrong' = a replayed answer. */
async function verify(
  email: string,
  options: { headers?: Record<string, string>; nonce?: 'wrong'; tamper?: boolean } = {},
) {
  const headers = options.headers ?? RELEASED;
  const session = await world.opened(email);
  const res = await request(app()).get(session.path).set(headers).buffer(true).parse(asText);
  expect(res.status).toBe(200);
  const payload = JSON.parse(
    Buffer.from((res.body as string).split('.')[1]!, 'base64url').toString('utf8'),
  ) as { nonce: string; state: string; client_id: string };
  let token = await world.presentation(EMPLOYMENT_NAMES, {
    clientId: payload.client_id,
    nonce: options.nonce === 'wrong' ? 'a-nonce-from-another-request-0001' : payload.nonce,
  });
  // a changed signature byte: issuer_signature fails, so the credential is NOT identified
  if (options.tamper)
    token = token.replace(
      /^([^.]+\.[^.]+\.)(.)/,
      (_m, head: string, c: string) => head + (c === 'A' ? 'B' : 'A'),
    );
  const answer = await request(app())
    .post(session.answerPath)
    .set(headers)
    .type('form')
    .send({ vp_token: vpToken(token), state: payload.state });
  expect(answer.status).toBe(200);
  const events = await world.t.database.db
    .select()
    .from(verificationEvents)
    .where(eq(verificationEvents.sessionId, session.sessionId))
    .orderBy(asc(verificationEvents.chainSeq));
  return {
    session,
    events,
    final: events.find((e) => ['verified', 'rejected'].includes(e.eventType))!,
  };
}
const counts = (event: {
  credentialVerifications1h: number | null;
  credentialDistinctVerifiers1h: number | null;
}) => [event.credentialVerifications1h, event.credentialDistinctVerifiers1h];
const activityRows = () =>
  world.t.database.db.select().from(credentialActivity).orderBy(asc(credentialActivity.id));
const masterKey = async () => (await world.store.getDataKey(CREDENTIAL_ACTIVITY_DATA_KEY)).key;
const expectedHash = async (at: Date) =>
  activityHashOf(
    dayKeyOf(await masterKey(), utcDay(at)),
    credentialRefOf('employer-a', world.employment.id),
  );

beforeAll(async () => {
  world = await createVerificationWorld();
  // after the credential was issued (its iat is the real clock at creation): one minute on
  world.now = new Date(world.now.getTime() + 60_000);
});
afterAll(async () => {
  await world.close();
});

describe('credential activity counts (Decision 071)', () => {
  it('counts the same credential across verifiers, this presentation included; a rejected one counts too', async () => {
    const first = await verify(STAFF.agencyOfficer);
    expect(first.final.eventType).toBe('verified');
    expect(counts(first.final)).toEqual([1, 1]);
    world.now = new Date(world.now.getTime() + 60_000);
    expect(counts((await verify(STAFF.agencyOfficer)).final)).toEqual([2, 1]);
    world.now = new Date(world.now.getTime() + 60_000);
    // another organisation (bank-a) with the same credential
    expect(counts((await verify(STAFF.bankVerifierOfficer)).final)).toEqual([3, 2]);
    world.now = new Date(world.now.getTime() + 60_000);
    // a replayed answer: rejected for the nonce, but the signature held, so the credential was identified
    const replay = await verify(STAFF.bankVerifierOfficer, { nonce: 'wrong' });
    expect(replay.final).toMatchObject({ eventType: 'rejected' });
    expect(replay.final.reasonCodes).toContain('wrong_nonce');
    expect(counts(replay.final)).toEqual([4, 2]);
    // only the final event of a checked presentation carries counts
    for (const event of replay.events.filter((e) => e !== replay.final))
      expect(counts(event)).toEqual([null, null]);
  });

  it('a presentation whose signature fails identifies nothing: no counts, no row', async () => {
    world.now = new Date(world.now.getTime() + 60_000);
    const before = (await activityRows()).length;
    const forged = await verify(STAFF.agencyOfficer, { tamper: true });
    expect(forged.final.eventType).toBe('rejected');
    expect(forged.final.reasonCodes).toContain('invalid_signature');
    expect(counts(forged.final)).toEqual([null, null]);
    expect(await activityRows()).toHaveLength(before);
  });

  it('the window is one hour: older presentations no longer count', async () => {
    world.now = new Date(world.now.getTime() + 61 * 60_000);
    expect(counts((await verify(STAFF.agencyOfficer)).final)).toEqual([1, 1]);
  });

  it('stores only the keyed hash of the day; the next day another hash, and the window survives 00:00 UTC', async () => {
    // the next 00:00 UTC after the clock (at least an hour away from the presentations above)
    const midnight = Math.ceil((world.now.getTime() + 2 * 3600_000) / 86_400_000) * 86_400_000;
    const lateAt = new Date(midnight - 10 * 60_000);
    const earlyAt = new Date(midnight + 10 * 60_000);
    world.now = lateAt;
    const late = await verify(STAFF.agencyOfficer);
    expect(counts(late.final)).toEqual([1, 1]);
    world.now = earlyAt;
    const early = await verify(STAFF.bankVerifierOfficer);
    // yesterday's row is found under yesterday's key
    expect(counts(early.final)).toEqual([2, 2]);
    const rows = await activityRows();
    const [a, b] = rows.slice(-2);
    expect(a!.activityHash).toBe(await expectedHash(lateAt));
    expect(b!.activityHash).toBe(await expectedHash(earlyAt));
    expect(a!.activityHash).not.toBe(b!.activityHash);
    expect(Object.keys(b!).sort()).toEqual(['activityHash', 'id', 'occurredAt', 'orgId']);
    // the hash is not a plain hash of the reference (it needs the key)
    expect(b!.activityHash).not.toBe(
      createHmac('sha256', Buffer.alloc(32))
        .update(credentialRefOf('employer-a', world.employment.id))
        .digest('hex'),
    );
  });

  it('rows older than 24 hours are purged: lazily by the next insert, by the scheduler and the start-up function', async () => {
    const before = await activityRows();
    expect(before.length).toBeGreaterThan(2);
    world.now = new Date(before.at(-1)!.occurredAt.getTime() + 24 * 3600_000 + 1000);
    await verify(STAFF.agencyOfficer);
    const after = await activityRows();
    expect(after).toHaveLength(1);
    expect(after[0]!.occurredAt.getTime()).toBe(world.now.getTime());
    // the purge function itself (start-up) and the scheduled run
    expect(await purgeCredentialActivity(world.t.database.db, world.now)).toBe(0);
    const purge = startDisclosurePurge({
      db: world.t.database.db,
      intervalMinutes: 60,
      logger: { info: () => undefined, warn: () => undefined },
      now: () => new Date(world.now.getTime() + 24 * 3600_000 + 1),
    });
    await purge.runOnce();
    await purge.stop();
    expect(await activityRows()).toHaveLength(0);
  });

  it('no activity hash in any event, export or API answer; the counts are not in the verifier events API', async () => {
    // fresh rows to look for
    world.now = new Date(world.now.getTime() + 25 * 3600_000);
    const done = await verify(STAFF.agencyOfficer);
    await verify(STAFF.bankVerifierOfficer);
    const hashes = (await activityRows()).map((r) => r.activityHash);
    expect(hashes.length).toBeGreaterThan(0);
    // yesterday's hash of the same credential too (the window's second key)
    hashes.push(await expectedHash(new Date(world.now.getTime() - 86_400_000)));
    const events = JSON.stringify(await world.t.database.db.select().from(verificationEvents));
    const all = await exportRows(world.t.database, {
      from: new Date(0),
      to: new Date('2100-01-01T00:00:00Z'),
      keepIds: true,
    });
    const files = (['csv', 'jsonl'] as const).map((f) => formatRows(all, EXPORT_COLUMN_NAMES, f));
    const admin = await world.bearer(STAFF.agencyAdmin);
    const answers = [
      await request(app()).get('/api/v1/verifier/events?limit=100').set(admin),
      await request(app())
        .get(`/api/v1/verifier/sessions/${done.session.sessionId}/result`)
        .set(admin),
      await request(app())
        .get(`/api/v1/verifier/sessions/${done.session.sessionId}/events`)
        .set(admin),
      await request(app()).get('/api/v1/verifier/sessions/history').set(admin),
    ];
    for (const answer of answers) expect(answer.status).toBe(200);
    const texts = [events, ...files, ...answers.map((a) => JSON.stringify(a.body))];
    for (const hash of hashes) for (const text of texts) expect(text).not.toContain(hash);
    // the export carries the counts (platform analytics); the verifier never sees them
    expect(all.some((r) => r.credential_verifications_1h !== null)).toBe(true);
    const api = JSON.stringify(answers[0]!.body);
    expect(api).not.toMatch(/credential_?[vV]erifications|[dD]istinct_?[vV]erifiers|activity/);
    // contract 1.2 (Decision 075): the organisation's distinct-credential count is in the export (a number), never in the API
    const verified = all.filter((r) => r.event_type === 'verified');
    expect(verified.length).toBeGreaterThan(0);
    expect(verified.every((r) => Number.isInteger(r.org_distinct_credentials_1h))).toBe(true);
    expect(verified.some((r) => (r.org_distinct_credentials_1h ?? 0) >= 1)).toBe(true);
    expect(api).not.toMatch(/[dD]istinct_?[cC]redentials|[sS]econds_?[sS]ince/);
    // and the chains still verify with the version 3 fields in the hash
    expect((await verifyEventChains(world.t.database.db)).every((r) => r.ok)).toBe(true);
  });
});

describe('device recognition (Decision 072)', () => {
  it('released version: recognised; unreleased version, unknown platform or no header: unrecognised; no wallet contact: null', async () => {
    world.now = new Date(world.now.getTime() + 2 * 3600_000);
    const released = await verify(STAFF.agencyOfficer, { headers: RELEASED });
    const unreleased = await verify(STAFF.agencyOfficer, { headers: UNRELEASED });
    const none = await verify(STAFF.agencyOfficer, { headers: {} });
    const garbled = await verify(STAFF.agencyOfficer, {
      headers: { 'UniVault-Wallet': 'Pixel 8; Android 14' },
    });
    const of = (run: Awaited<ReturnType<typeof verify>>, type: string) =>
      run.events.find((e) => e.eventType === type)!;
    for (const type of ['request_retrieved', 'response_received', 'verified']) {
      expect(of(released, type).deviceUnrecognised).toBe(false);
      expect(of(unreleased, type)).toMatchObject({
        devicePlatform: 'ios',
        deviceUnrecognised: true,
      });
      expect(of(none, type)).toMatchObject({ devicePlatform: 'unknown', deviceUnrecognised: true });
      expect(of(garbled, type)).toMatchObject({
        devicePlatform: 'unknown',
        deviceUnrecognised: true,
      });
    }
    // events without a wallet request: null (like device_platform)
    expect(of(released, 'session_created')).toMatchObject({
      devicePlatform: null,
      deviceUnrecognised: null,
    });
    expect(released.events.every((e) => e.schemaVersion === 5)).toBe(true);
  });

  it('isDeviceUnrecognised() and the releases file', async () => {
    const list = { current: '1.2.0', android: ['1.1.0', '1.2.0'], ios: ['1.2.0'] };
    expect(isDeviceUnrecognised({ platform: 'android', walletVersion: '1.1.0' }, list)).toBe(false);
    expect(isDeviceUnrecognised({ platform: 'ios', walletVersion: '1.1.0' }, list)).toBe(true);
    expect(isDeviceUnrecognised({ platform: 'unknown', walletVersion: null }, list)).toBe(true);
    expect(isDeviceUnrecognised({ platform: 'android', walletVersion: null }, list)).toBe(true);
    // the shipped file names the wallet's own version (wallet/app.config.ts)
    expect(walletReleases().android).toContain(walletReleases().current);
    const dir = await mkdtemp(join(tmpdir(), 'univault-releases-'));
    try {
      const write = async (content: unknown) => {
        const file = join(dir, `r${Math.random()}.json`);
        await writeFile(file, JSON.stringify(content));
        return file;
      };
      expect(loadWalletReleases(await write(list))).toEqual(list);
      expect(() => loadWalletReleases(join(dir, 'missing.json'))).toThrow();
      for (const bad of [
        { ...list, current: '9.9.9' },
        { ...list, android: [] },
        { ...list, android: ['1.2'] },
        { ...list, windows: ['1.0.0'] },
      ]) {
        const file = await write(bad);
        expect(() => loadWalletReleases(file)).toThrow();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('unit: day keys, fail-open, CHECK constraints', () => {
  it('day keys differ per day and are deterministic', () => {
    const key = createSecretKey(randomBytes(32));
    expect(dayKeyOf(key, '2026-12-08').equals(dayKeyOf(key, '2026-12-08'))).toBe(true);
    expect(dayKeyOf(key, '2026-12-08').equals(dayKeyOf(key, '2026-12-09'))).toBe(false);
    expect(activityHashOf(dayKeyOf(key, '2026-12-08'), 'employer-a|x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('without a key: no hashes (never throws)', async () => {
    const activity = createCredentialActivity(() => Promise.reject(new Error('no key')));
    expect(await activity.hashes('employer-a|x', new Date())).toBeNull();
  });

  it('recordEvent refuses counts on another event type; the database refuses bad counts and version 2 rows with them', async () => {
    const database = await freshDatabase();
    try {
      await expect(
        database.db.transaction((tx) =>
          recordEvent(tx, {
            type: 'submission_refused',
            occurredAt: new Date(),
            orgId: null,
            sessionId: null,
            outcome: 'refused',
            reasonCodes: ['malformed'],
            credentialCounts: { credentialVerifications1h: 1, credentialDistinctVerifiers1h: 1 },
          }),
        ),
      ).rejects.toThrow(TypeError);
      await database.db.execute(
        sql`INSERT INTO verification_event_chains (chain_key) VALUES ('platform')`,
      );
      const insert = (columns: string, values: string, version = 3) =>
        dbError(
          database.db.execute(
            sql.raw(
              `INSERT INTO verification_events (id, chain_key, chain_seq, occurred_at, event_type, outcome, reason_codes,
                 schema_version, prev_hash, event_hash, ${columns})
               VALUES (gen_random_uuid(), 'platform', 99, now(), 'submission_refused', 'refused', '{malformed}',
                 ${version}, '${'0'.repeat(64)}', '${'1'.repeat(64)}', ${values})`,
            ),
          ),
        );
      // counts on a refusal; only one of the two; more verifiers than presentations
      expect(
        await insert('credential_verifications_1h, credential_distinct_verifiers_1h', '1, 1'),
      ).toMatch(/credential_counts/);
      expect(await insert('credential_verifications_1h', '1')).toMatch(/credential_counts/);
      // device_unrecognised without a wallet contact, and false for an unknown platform
      expect(await insert('device_unrecognised', 'true')).toMatch(/device_unrecognised/);
      expect(await insert('device_platform, device_unrecognised', "'unknown', false")).toMatch(
        /device_unrecognised/,
      );
      // version 3 with a wallet contact must say it
      expect(await insert('device_platform', "'android'")).toMatch(/device_unrecognised/);
      // a version 2 row never holds the version 3 fields
      expect(await insert('device_platform, device_unrecognised', "'android', true", 2)).toMatch(
        /device_unrecognised/,
      );
      // the activity table: hex hashes only
      expect(
        await dbError(
          database.db.execute(
            sql`INSERT INTO credential_activity (activity_hash, org_id, occurred_at) VALUES ('not-a-hash', 'bank-a', now())`,
          ),
        ),
      ).toMatch(/credential_activity_hash/);
    } finally {
      await database.close();
    }
  });
});
