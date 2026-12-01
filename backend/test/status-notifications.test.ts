/**
 * Staff actions and the live status channel (Decisions 034, 036): which actions publish, that a failing publisher
 * changes nothing for the staff member or the wallet's pull, and the numbers for administrators.
 * The channel itself (WebSocket) is in status-events.test.ts.
 */
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyJwt } from '@univault/crypto-core';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { credentialRecords } from '../src/db/schema.js';
import { createNotificationStats } from '../src/events/notification-stats.js';
import { createStatusAnnouncer } from '../src/events/status-announcer.js';
import type { StatusEventPublisher } from '../src/events/status-events.js';
import { createKeyStore } from '../src/keys/key-store.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import {
  createCredentialsService,
  type CredentialsService,
} from '../src/services/credentials.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger, testConfig } from './helpers.js';

const PASSPHRASE = 'test-key-passphrase-123';
const BASE_URL = 'https://api.example.lk';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const EMPLOYEE = (
  JSON.parse(
    readFileSync(new URL('./fixtures/seed-data/employees.json', import.meta.url), 'utf8'),
  ) as { records: { claims: Record<string, unknown> }[] }
).records[0]!.claims;

/** The error of a broken publisher: its message names what must not be logged. */
class BrokerDownError extends Error {}

let t: AuthedTestApp;
let keysDir: string;
let signer: CredentialsService;
let clock: Date | null = null;
const now = () => clock ?? new Date();
const stats = createNotificationStats();
const captured = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
const publish = vi.fn<StatusEventPublisher['publish']>();
const tokens = { officer: '', admin: '', bank: '', bankOfficer: '' };

const staff = (method: 'get' | 'post', path: string, who: keyof typeof tokens = 'officer') =>
  request(t.app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${tokens[who]}`);
const statsOf = (who: keyof typeof tokens = 'admin', issuerId = 'employer-a') =>
  staff('get', `/issuers/${issuerId}/notifications/stats`, who);
const published = () => publish.mock.calls.map(([id]) => id);

let counter = 0;
async function pending(): Promise<string> {
  counter += 1;
  const claims = { ...EMPLOYEE, employee_id: `NTF-${String(counter).padStart(5, '0')}` };
  const holder = await staff('post', '/holders').send({ claims });
  const made = await staff('post', '/credentials').send({ holderId: holder.body.id });
  expect(made.status, made.text).toBe(201);
  return made.body.id as string;
}
async function held(): Promise<string> {
  const id = await pending();
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  await signer.signCredential(id, publicKey.export({ format: 'jwk' }) as Record<string, unknown>);
  return id;
}
const revoke = (id: string, reason = 'employment_ended') =>
  staff('post', `/credentials/${id}/revoke`, 'admin').send({ reason });
const reissue = (id: string) =>
  staff('post', `/credentials/${id}/reissue`).send({ reason: 'details_changed' });
const storedStatus = async (id: string) =>
  (
    await t.database.db
      .select({ status: credentialRecords.status })
      .from(credentialRecords)
      .where(eq(credentialRecords.id, id))
  )[0]!.status;

/** What a wallet gets that asks now: the issuer's signed answer, verified. */
async function pulled(id: string): Promise<string> {
  const nonce = 'bm9uY2Utb2YtdGhlLXRlc3Q';
  const res = await request(t.app)
    .post('/api/v1/issuers/employer-a/status')
    .send({ nonce, credentialIds: [id] });
  expect(res.status, res.text).toBe(200);
  const jwks = JSON.parse((await request(t.app).get('/api/v1/issuers/employer-a/keys')).text) as {
    keys: never[];
  };
  const answer = res.text;
  const verified = verifyJwt(answer, jwks.keys, 'univault-status+jwt');
  expect(verified.valid).toBe(true);
  const payload = (verified as { payload: Record<string, unknown> }).payload;
  expect(payload.nonce).toBe(nonce);
  return (payload.statuses as { credentialId: string; status: string }[])[0]!.status;
}

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-notifications-'));
  t = await authedTestApp(
    {
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      PUBLIC_BASE_URL: BASE_URL,
      STATUS_RATE_LIMIT_MAX: '1000',
    },
    captured.logger,
    { now, statusEvents: { publish }, notificationStats: stats },
  );
  tokens.officer = await t.tokenFor(STAFF.employerOfficer);
  tokens.admin = await t.tokenFor(STAFF.employerAdmin);
  tokens.bank = await t.tokenFor(STAFF.bankAdmin);
  tokens.bankOfficer = await t.tokenFor(STAFF.bankOfficer);
  expect((await staff('post', '/issuers/employer-a/keys', 'admin')).status).toBe(201);
  signer = createCredentialsService(t.database.db, loadCredentialSchemas(), {
    keyStore: createKeyStore({
      db: t.database.db,
      source: 'file',
      keysDir,
      passphrase: PASSPHRASE,
    }),
    publicBaseUrl: BASE_URL,
    now,
  });
});
beforeEach(() => {
  publish.mockReset();
});
afterEach(() => {
  clock = null;
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
describe('which actions publish', () => {
  it('revoking a valid credential: once, its id', async () => {
    const id = await held();
    expect((await revoke(id)).status).toBe(200);
    expect(published()).toEqual([id]);
  });

  it('reissuing: once, the id of the superseded credential', async () => {
    const id = await held();
    expect((await reissue(id)).status).toBe(201);
    expect(published()).toEqual([id]);
  });

  it('issuing, offering, cancelling and revoking a pending credential: nothing, no wallet holds it', async () => {
    const id = await pending();
    const offer = await staff('post', '/credential-offers').send({ credentialId: id });
    expect(offer.status).toBe(201);
    const path = `/credential-offers/${offer.body.offerId as string}/cancel`;
    expect((await staff('post', path)).status).toBe(200);
    expect((await revoke(id, 'issued_in_error')).status).toBe(200);
    expect(await storedStatus(id)).toBe('revoked');
    expect(published()).toEqual([]);
  });

  it('a replacement that is revoked before a wallet collected it: nothing', async () => {
    const replacement = (await reissue(await held())).body.credential.id as string;
    publish.mockClear();
    expect((await revoke(replacement)).status).toBe(200);
    expect(published()).toEqual([]);
  });

  it('what counts is the status under the lock: collected just before the revocation, it is published', async () => {
    const id = await pending();
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    await signer.signCredential(id, publicKey.export({ format: 'jwk' }) as Record<string, unknown>);
    const res = await revoke(id);
    expect(res.body.issuedAt).not.toBeNull(); // the portal's wording follows this
    expect(published()).toEqual([id]);
  });

  it('expiry: nothing, also when the status is read; an expired credential that is revoked or renewed: published', async () => {
    const [a, b] = [await held(), await held()];
    clock = new Date(Date.now() + 400 * 24 * 3_600_000);
    expect((await request(t.app).get(`/api/v1/status/${a}`)).body.status).toBe('expired');
    expect(await pulled(b)).toBe('expired');
    expect(published()).toEqual([]);
    expect((await revoke(a)).status).toBe(200);
    expect((await reissue(b)).status).toBe(201);
    expect(published()).toEqual([a, b]);
  });

  it('refused actions: nothing', async () => {
    const id = await held();
    expect((await revoke(id, 'nonsense')).status).toBe(400);
    expect(
      (await staff('post', `/credentials/${id}/revoke`).send({ reason: 'other' })).status,
    ).toBe(403);
    expect((await staff('post', `/credentials/${id}/reissue`, 'bank').send({})).status).toBe(400);
    expect((await revoke(id)).status).toBe(200);
    publish.mockClear();
    expect((await revoke(id)).status).toBe(409);
    expect((await reissue(id)).status).toBe(409);
    expect(published()).toEqual([]);
  });

  it('a transaction that is rolled back: nothing published, nothing counted', async () => {
    const [a, b] = [await held(), await held()];
    const before = stats.snapshot('employer-a');
    await t.database.db.execute(sql`
      CREATE FUNCTION refuse_event() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'refused by the test'; END $$`);
    await t.database.db.execute(sql`
      CREATE TRIGGER refuse_event BEFORE INSERT ON credential_status_events
      FOR EACH ROW EXECUTE FUNCTION refuse_event()`);
    try {
      expect((await revoke(a)).status).toBe(500);
      expect((await reissue(b)).status).toBe(500);
    } finally {
      await t.database.db.execute(sql`DROP TRIGGER refuse_event ON credential_status_events`);
      await t.database.db.execute(sql`DROP FUNCTION refuse_event()`);
    }
    expect(published()).toEqual([]);
    expect(stats.snapshot('employer-a')).toEqual(before);
    expect(await storedStatus(a)).toBe('valid');
  });
});

// ---------------------------------------------------------------------------
describe('a failing publisher', () => {
  const failures: [string, (id: string) => void][] = [
    [
      'throws',
      (id) => {
        throw new BrokerDownError(`cannot publish ${id}`);
      },
    ],
    // void in the interface, but an async function satisfies it
    ['rejects', (id) => Promise.reject(new BrokerDownError(`cannot publish ${id}`)) as never],
  ];

  it.each(failures)(
    '%s: the actions succeed, and a wallet that asks gets the new status',
    async (_how, fail) => {
      const [a, b] = [await held(), await held()];
      const before = stats.snapshot('employer-a');
      const from = captured.lines().length;
      publish.mockImplementation(fail);

      const revoked = await revoke(a);
      expect(revoked.status).toBe(200);
      expect(revoked.body).toMatchObject({ id: a, status: 'revoked' });
      const reissued = await reissue(b);
      expect(reissued.status).toBe(201);
      expect(reissued.body.replaces).toEqual({ id: b, status: 'superseded' });
      expect(published()).toEqual([a, b]); // it was tried, and not again

      expect(await storedStatus(a)).toBe('revoked');
      expect(await storedStatus(b)).toBe('superseded');
      expect(await pulled(a)).toBe('revoked');
      expect(await pulled(b)).toBe('superseded');

      await vi.waitFor(() =>
        expect(stats.snapshot('employer-a')).toEqual({
          ...before,
          publishFailures: before.publishFailures + 2,
        }),
      );
      const lines = captured.lines().slice(from);
      const warnings = lines.filter((l) => l.msg === 'Status event not published');
      expect(
        warnings.map(({ level, issuerId, route, errorName }) => ({
          level,
          issuerId,
          route,
          errorName,
        })),
      ).toEqual(
        ['revoke', 'reissue'].map((action) => ({
          level: 40,
          issuerId: 'employer-a',
          route: `POST /api/v1/credentials/:credentialId/${action}`,
          errorName: 'BrokerDownError',
        })),
      );
      for (const line of warnings) {
        expect(JSON.stringify(line)).not.toMatch(UUID); // no credential, request or staff id
        expect(line).not.toHaveProperty('req');
        expect(JSON.stringify(line)).not.toContain('cannot publish');
      }
      expect(lines.filter((l) => (l.level as number) >= 50)).toEqual([]);
    },
  );

  it('a publisher that never answers keeps nobody waiting', async () => {
    const id = await held();
    publish.mockImplementation(() => new Promise(() => undefined) as never);
    expect((await revoke(id)).status).toBe(200);
  });

  it('the response is the same whether it was published or not', async () => {
    const [a, b] = [await held(), await held()];
    const good = await revoke(a);
    publish.mockImplementation(() => {
      throw new BrokerDownError('x');
    });
    const bad = await revoke(b);
    expect(Object.keys(bad.body)).toEqual(Object.keys(good.body));
    expect(Object.keys(bad.headers).sort()).toEqual(Object.keys(good.headers).sort());
  });

  it('the announcer: something that is not an Error, and an async publisher that succeeds', async () => {
    const own = createNotificationStats();
    const logger = { warn: vi.fn() };
    const change = { issuerId: 'i', credentialId: 'c', route: 'r' };
    const announce = (publisher: StatusEventPublisher) =>
      createStatusAnnouncer({ publisher, stats: own, logger: logger as never }).announce(change);
    expect(
      announce({
        publish: () => {
          throw 'c';
        },
      }),
    ).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      { issuerId: 'i', route: 'r', errorName: 'string' },
      'Status event not published',
    );
    announce({ publish: () => Promise.resolve() as never });
    await vi.waitFor(() => expect(own.snapshot('i').eventsPublished).toBe(1));
    expect(own.snapshot('i').publishFailures).toBe(1);
  });
});

// ---------------------------------------------------------------------------
describe('GET /issuers/:issuerId/notifications/stats', () => {
  it('an administrator of the issuer: numbers only, not cached', async () => {
    const before = stats.snapshot('employer-a');
    await revoke(await held());
    const res = await statsOf();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body)).toEqual(['eventsPublished', 'publishFailures']);
    expect(res.text).not.toMatch(/deliver|connect/i);
    expect(res.body).toEqual({ ...before, eventsPublished: before.eventsPublished + 1 });
    expect(Object.values(res.body).every(Number.isInteger)).toBe(true);
  });

  it('officers, other issuers and anonymous callers do not get it', async () => {
    const path = '/api/v1/issuers/employer-a/notifications/stats';
    expect((await request(t.app).get(path)).status).toBe(401);
    expect((await statsOf('officer')).status).toBe(403);
    expect((await statsOf('bank')).status).toBe(403);
    expect((await statsOf('bankOfficer', 'bank-a')).status).toBe(403);
    expect((await statsOf('admin', 'Not_An_Issuer')).status).toBe(400);
  });

  it('every issuer has its own; nothing yet is zero', async () => {
    expect((await statsOf('bank', 'bank-a')).body).toEqual({
      eventsPublished: 0,
      publishFailures: 0,
    });
  });

  it('a snapshot does not change afterwards', () => {
    const own = createNotificationStats();
    own.count('i', 'publishFailures');
    const snapshot = own.snapshot('i');
    own.count('i', 'publishFailures');
    expect([snapshot.publishFailures, own.snapshot('i').publishFailures]).toEqual([1, 2]);
  });
});
