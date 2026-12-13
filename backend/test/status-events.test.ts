/**
 * The wallets' live status channel (Decision 034): WebSocket <issuer identifier>/events over a real HTTP
 * server, with the real revoke and reissue services behind the staff API.
 */
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket, type ClientOptions } from 'ws';
import { credentialRecords } from '../src/db/schema.js';
import {
  attachStatusEvents,
  type StatusEventsServer,
  type StatusEventsServerOptions,
} from '../src/events/events-server.js';
import { createNotificationStats } from '../src/events/notification-stats.js';
import { createInProcessStatusEvents, type StatusEvents } from '../src/events/status-events.js';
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
const EMPLOYER = `${BASE_URL}/api/v1/issuers/employer-a`;
const BANK = `${BASE_URL}/api/v1/issuers/bank-a`;
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const SECRET_NOTE = 'Synthetic note that must not leak';

const recordsOf = (file: string) =>
  (
    JSON.parse(readFileSync(new URL(`./fixtures/seed-data/${file}`, import.meta.url), 'utf8')) as {
      records: { claims: Record<string, unknown> }[];
    }
  ).records[0]!.claims;
const EMPLOYEE = recordsOf('employees.json');
const CUSTOMER = recordsOf('customers.json');

interface HolderKey {
  jwk: Record<string, unknown>;
  privateJwk: Record<string, unknown>;
  privateKey: KeyObject;
}
interface Held {
  id: string;
  key: HolderKey;
}
interface Message {
  type: string;
  nonce?: string;
  accepted?: number;
  rejected?: number;
  credentialId?: string;
}

let t: AuthedTestApp;
let keysDir: string;
let events: StatusEvents;
let signer: CredentialsService;
let logs: () => Record<string, unknown>[];
let logger: ReturnType<typeof captureLogger>['logger'];
const stats = createNotificationStats();
const tokens: Record<string, string> = {};
/** Nonces and proofs of this file, for the log search. */
const secrets: string[] = [];
const servers: { server: Server; channel: StatusEventsServer }[] = [];
const clients: WebSocket[] = [];

const newKey = (): HolderKey => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    jwk: publicKey.export({ format: 'jwk' }) as Record<string, unknown>,
    privateJwk: privateKey.export({ format: 'jwk' }) as Record<string, unknown>,
    privateKey,
  };
};

// --- Staff side ---------------------------------------------------------------------------------
const staff = (
  method: 'get' | 'post',
  path: string,
  who: 'officer' | 'admin' | 'bank' = 'officer',
) => request(t.app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${tokens[who]}`);

let counter = 0;
async function pending(issuer: 'employer' | 'bank' = 'employer') {
  counter += 1;
  const number = `EVT-${String(counter).padStart(5, '0')}`;
  const who = issuer === 'employer' ? 'officer' : 'bank';
  const body =
    issuer === 'employer'
      ? { claims: { ...EMPLOYEE, employee_id: number } }
      : { externalRef: number, claims: CUSTOMER };
  const holder = await staff('post', '/holders', who).send(body);
  const made = await staff('post', '/credentials', who).send({ holderId: holder.body.id });
  expect(made.status, made.text).toBe(201);
  return made.body.id as string;
}
async function held(issuer?: 'employer' | 'bank'): Promise<Held> {
  const id = await pending(issuer);
  const key = newKey();
  await signer.signCredential(id, key.jwk);
  return { id, key };
}
const revoke = (id: string, body: object = { reason: 'employment_ended' }) =>
  staff('post', `/credentials/${id}/revoke`, 'admin').send(body);
const reissue = (id: string) =>
  staff('post', `/credentials/${id}/reissue`).send({ reason: 'other', note: SECRET_NOTE });

// --- Server and wallet side ---------------------------------------------------------------------
async function listen(overrides: Partial<StatusEventsServerOptions> = {}) {
  const server = createServer(t.app);
  const channel = attachStatusEvents(server, {
    db: t.database.db,
    events,
    publicBaseUrl: BASE_URL,
    logger,
    limits: {
      connectionsPerIp: 100,
      connections: 100,
      attempts: { max: 1000, windowMinutes: 1 },
    },
    ...overrides,
  });
  servers.push({ server, channel });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, channel, port: (server.address() as AddressInfo).port };
}

class Client {
  readonly messages: Message[] = [];
  readonly raw: string[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;
  readonly refused: Promise<number>;
  constructor(readonly ws: WebSocket) {
    clients.push(ws);
    ws.on('error', () => undefined);
    ws.on('message', (data) => {
      this.raw.push(String(data));
      const message = JSON.parse(String(data)) as Message;
      if (message.nonce) secrets.push(message.nonce);
      this.messages.push(message);
    });
    this.closed = new Promise((resolve) =>
      ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })),
    );
    this.refused = new Promise((resolve) =>
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0)),
    );
  }
  async next(type: string): Promise<Message> {
    await vi.waitFor(() => expect(this.messages.some((m) => m.type === type)).toBe(true), 5000);
    return this.messages.find((m) => m.type === type)!;
  }
  /** Everything the server sent so far has arrived. */
  async settled() {
    this.ws.ping();
    await once(this.ws, 'pong');
  }
  get events() {
    return this.messages.filter((m) => m.type === 'status-changed');
  }
}
const open = (port: number, issuerId = 'employer-a', options: ClientOptions = {}) =>
  new Client(new WebSocket(`ws://127.0.0.1:${port}/api/v1/issuers/${issuerId}/events`, options));

interface ProofChange {
  header?: object;
  payload?: object;
  signWith?: KeyObject;
}
function proof(
  key: HolderKey,
  credentialId: string,
  nonce: string,
  change: ProofChange = {},
  aud = EMPLOYER,
) {
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = { alg: 'ES256', typ: 'univault-subscribe+jwt', jwk: key.jwk, ...change.header };
  const iat = Math.floor(Date.now() / 1000);
  const input = `${b64(header)}.${b64({ aud, credential_id: credentialId, nonce, iat, ...change.payload })}`;
  const jws = `${input}.${sign('sha256', Buffer.from(input), {
    key: change.signWith ?? key.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')}`;
  secrets.push(jws);
  return jws;
}
const entry = (of: Held, nonce: string, change: ProofChange = {}, aud?: string) => ({
  credentialId: of.id,
  proof: proof(of.key, of.id, nonce, change, aud),
});
const send = (client: Client, subscriptions: unknown, type = 'subscribe') =>
  client.ws.send(JSON.stringify({ type, subscriptions }));

/** A connection subscribed to these credentials. */
async function subscribed(port: number, list: Held[], issuerId = 'employer-a', aud = EMPLOYER) {
  const client = open(port, issuerId);
  const { nonce } = await client.next('challenge');
  send(
    client,
    list.map((of) => entry(of, nonce!, {}, aud)),
  );
  expect(await client.next('subscribed')).toEqual({
    type: 'subscribed',
    accepted: list.length,
    rejected: 0,
  });
  return client;
}
/** The answer to one subscribe message. */
async function answerTo(port: number, entries: (nonce: string) => unknown[], issuerId?: string) {
  const client = open(port, issuerId);
  const { nonce } = await client.next('challenge');
  send(client, entries(nonce!));
  const answer = await client.next('subscribed');
  return { client, answer };
}

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-events-'));
  const captured = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
  ({ logger, lines: logs } = captured);
  events = createInProcessStatusEvents();
  t = await authedTestApp(
    { ISSUER_KEYS_DIR: keysDir, ISSUER_KEY_PASSPHRASE: PASSPHRASE, PUBLIC_BASE_URL: BASE_URL },
    captured.logger,
    { statusEvents: { publish: (id) => events.publish(id) }, notificationStats: stats },
  );
  tokens.officer = await t.tokenFor(STAFF.employerOfficer);
  tokens.admin = await t.tokenFor(STAFF.employerAdmin);
  tokens.bank = await t.tokenFor(STAFF.bankAdmin);
  expect((await staff('post', '/issuers/employer-a/keys', 'admin')).status).toBe(201);
  expect((await staff('post', '/issuers/bank-a/keys', 'bank')).status).toBe(201);
  signer = createCredentialsService(t.database.db, loadCredentialSchemas(), {
    keyStore: createKeyStore({
      db: t.database.db,
      source: 'file',
      keysDir,
      passphrase: PASSPHRASE,
    }),
    publicBaseUrl: BASE_URL,
  });
});
afterEach(async () => {
  for (const ws of clients.splice(0)) ws.terminate();
  for (const { server, channel } of servers.splice(0)) {
    await channel.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
describe('subscribing', () => {
  it('challenge → subscribe with the holder keys → subscribed', async () => {
    const { port } = await listen();
    const [a, b] = [await held(), await held()];
    const client = open(port);
    const challenge = await client.next('challenge');
    expect(Object.keys(challenge)).toEqual(['type', 'nonce']);
    expect(challenge.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes
    send(client, [entry(a, challenge.nonce!), entry(b, challenge.nonce!)]);
    expect(await client.next('subscribed')).toEqual({
      type: 'subscribed',
      accepted: 2,
      rejected: 0,
    });
  });

  it('every connection gets its own nonce', async () => {
    const { port } = await listen();
    const nonces = await Promise.all(
      [1, 2, 3].map(async () => (await open(port).next('challenge')).nonce),
    );
    expect(new Set(nonces).size).toBe(3);
  });

  it('the bank’s wallet at the bank’s channel', async () => {
    const { port } = await listen();
    const kyc = await held('bank');
    await subscribed(port, [kyc], 'bank-a', BANK);
  });

  it('a credential id in upper case is the same credential', async () => {
    const { port } = await listen();
    const a = await held();
    const upper = { ...a, id: a.id.toUpperCase() };
    const client = await subscribed(port, [upper]);
    await revoke(a.id);
    expect(await client.next('status-changed')).toEqual({
      type: 'status-changed',
      credentialId: a.id,
    });
  });

  it('wrong key, pending, never signed, unknown, other issuer, malformed: identical answers', async () => {
    const { port } = await listen();
    const a = await held();
    const waiting = { id: await pending(), key: newKey() };
    const never = { id: await pending(), key: newKey() };
    await revoke(never.id, { reason: 'issued_in_error' });
    const foreign = await held('bank');
    const cases: Record<string, (nonce: string) => unknown> = {
      'wrong key': (n) => entry({ ...a, key: newKey() }, n),
      pending: (n) => entry(waiting, n),
      'revoked while pending': (n) => entry(never, n),
      unknown: (n) => entry({ id: UNKNOWN_ID, key: newKey() }, n),
      'another issuer’s': (n) => entry(foreign, n),
      'another issuer’s, for that issuer': (n) => entry(foreign, n, {}, BANK),
      'not an id': (n) => entry({ ...a, id: 'x' }, n),
    };
    const seen = new Map<string, string>();
    for (const [name, make] of Object.entries(cases)) {
      const { client } = await answerTo(port, (nonce) => [make(nonce)]);
      const { code, reason } = await client.closed;
      seen.set(name, JSON.stringify([client.raw.slice(1), code, reason]));
    }
    expect(new Set(seen.values())).toEqual(
      new Set([
        JSON.stringify([
          ['{"type":"subscribed","accepted":0,"rejected":1}'],
          1008,
          'no subscription',
        ]),
      ]),
    );
  });

  it.each<[string, (key: HolderKey, id: string) => ProofChange]>([
    ['another typ', () => ({ header: { typ: 'openid4vci-proof+jwt' } })],
    ['the typ of a DPoP proof', () => ({ header: { typ: 'dpop+jwt' } })],
    ['no typ', () => ({ header: { typ: undefined } })],
    ['alg none', () => ({ header: { alg: 'none' } })],
    ['alg ES384', () => ({ header: { alg: 'ES384' } })],
    ['no jwk', () => ({ header: { jwk: undefined } })],
    ['a private jwk', (key) => ({ header: { jwk: key.privateJwk } })],
    ['a kid next to the jwk', () => ({ header: { kid: 'x' } })],
    ['crit', () => ({ header: { crit: ['b64'], b64: false } })],
    ['signed by another key', () => ({ signWith: newKey().privateKey })],
    ['another aud', () => ({ payload: { aud: BANK } })],
    ['aud with a slash', () => ({ payload: { aud: `${EMPLOYER}/` } })],
    ['aud as a list', () => ({ payload: { aud: [EMPLOYER] } })],
    ['another credential_id', () => ({ payload: { credential_id: UNKNOWN_ID } })],
    ['no credential_id', () => ({ payload: { credential_id: undefined } })],
    ['another nonce', () => ({ payload: { nonce: 'A'.repeat(43) } })],
    ['no nonce', () => ({ payload: { nonce: undefined } })],
    ['iat 20 minutes ago', () => ({ payload: { iat: Math.floor(Date.now() / 1000) - 1200 } })],
    ['iat 20 minutes ahead', () => ({ payload: { iat: Math.floor(Date.now() / 1000) + 1200 } })],
    ['iat as text', () => ({ payload: { iat: '1' } })],
  ])('a proof with %s is rejected', async (_name, change) => {
    const { port } = await listen();
    const a = await held();
    const { answer } = await answerTo(port, (nonce) => [entry(a, nonce, change(a.key, a.id))]);
    expect(answer).toEqual({ type: 'subscribed', accepted: 0, rejected: 1 });
  });

  it.each([-600, -180, 180, 600])(
    'a phone clock that is %d s off is accepted; the nonce proves freshness',
    async (offset) => {
      const at = new Date(Math.floor(Date.now() / 1000) * 1000);
      const { port } = await listen({ now: () => at });
      const a = await held();
      const iat = at.getTime() / 1000 + offset;
      const { answer } = await answerTo(port, (nonce) => [entry(a, nonce, { payload: { iat } })]);
      expect(answer).toMatchObject({ accepted: 1, rejected: 0 });
      const { answer: wrong } = await answerTo(port, () => [
        entry(a, 'A'.repeat(43), { payload: { iat } }),
      ]);
      expect(wrong).toMatchObject({ accepted: 0, rejected: 1 });
    },
  );

  it.each([-601, 601])('%d s off is rejected', async (offset) => {
    const at = new Date(Math.floor(Date.now() / 1000) * 1000);
    const { port } = await listen({ now: () => at });
    const a = await held();
    const iat = at.getTime() / 1000 + offset;
    const { answer } = await answerTo(port, (nonce) => [entry(a, nonce, { payload: { iat } })]);
    expect(answer).toMatchObject({ accepted: 0, rejected: 1 });
  });

  it('a proof recorded on one connection does not work on another (its nonce is used up)', async () => {
    const { port } = await listen();
    const a = await held();
    let recorded: unknown;
    const first = await answerTo(port, (nonce) => [(recorded = entry(a, nonce))]);
    expect(first.answer).toMatchObject({ accepted: 1 });
    const { answer } = await answerTo(port, () => [recorded]);
    expect(answer).toMatchObject({ accepted: 0, rejected: 1 });
  });

  it('a nonce of another connection is rejected', async () => {
    const { port } = await listen();
    const a = await held();
    const first = await open(port).next('challenge');
    const { answer } = await answerTo(port, () => [entry(a, first.nonce!)]);
    expect(answer).toMatchObject({ accepted: 0, rejected: 1 });
  });

  it('an expired nonce is rejected', async () => {
    let offset = 0;
    const { port } = await listen({ now: () => new Date(Date.now() + offset) });
    const a = await held();
    const client = open(port);
    const { nonce } = await client.next('challenge');
    offset = 60_001; // the proof's iat follows, so only the nonce is too old
    const iat = Math.floor((Date.now() + offset) / 1000);
    send(client, [entry(a, nonce!, { payload: { iat } })]);
    expect(await client.next('subscribed')).toMatchObject({ accepted: 0, rejected: 1 });
  });

  it('a nonce is single use: a second subscribe message closes the connection', async () => {
    const { port } = await listen();
    const [a, b] = [await held(), await held()];
    const client = await subscribed(port, [a]);
    send(client, [entry(b, client.messages[0]!.nonce!)]);
    expect(await client.closed).toEqual({ code: 1008, reason: 'unexpected message' });
    expect(client.messages.filter((m) => m.type === 'subscribed')).toHaveLength(1);
  });

  it('good and bad entries together: the good ones are accepted', async () => {
    const { port } = await listen();
    const [a, b] = [await held(), await held()];
    const { client, answer } = await answerTo(port, (nonce) => [
      entry(a, nonce),
      entry({ ...b, key: newKey() }, nonce),
      null,
      'text',
      { credentialId: a.id },
      { credentialId: a.id, proof: 'x'.repeat(5000) },
      { credentialId: a.id, proof: 'not.a.jws' },
      entry(a, nonce), // a second time
    ]);
    expect(answer).toEqual({ type: 'subscribed', accepted: 1, rejected: 7 });
    await revoke(b.id);
    await revoke(a.id);
    await client.next('status-changed');
    await client.settled();
    expect(client.events).toEqual([{ type: 'status-changed', credentialId: a.id }]);
  });

  it('the holder of a credential that is already revoked may subscribe (and gets nothing)', async () => {
    const { port } = await listen();
    const a = await held();
    await revoke(a.id);
    await subscribed(port, [a]);
  });
});

// ---------------------------------------------------------------------------
describe('limits', () => {
  it('no subscribe message in time: closed', async () => {
    const { port } = await listen({ timings: { subscribeMs: 100 } });
    const client = open(port);
    await client.next('challenge');
    expect(await client.closed).toEqual({ code: 1008, reason: 'no subscription' });
  });

  it('a subscribed connection stays open after that time', async () => {
    const { port, channel } = await listen({ timings: { subscribeMs: 300 } });
    const client = await subscribed(port, [await held()]);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await client.settled();
    expect(channel.connections()).toBe(1);
  });

  it('50 subscriptions are accepted as a message, 51 are not', async () => {
    const { port } = await listen();
    const { answer } = await answerTo(port, () => Array(50).fill({}));
    expect(answer).toMatchObject({ accepted: 0, rejected: 50 });
    const client = open(port);
    await client.next('challenge');
    send(client, Array(51).fill({}));
    expect(await client.closed).toEqual({ code: 1008, reason: 'invalid message' });
    expect(client.messages).toHaveLength(1);
  });

  it.each<[string, (client: Client) => void]>([
    ['not JSON', (c) => c.ws.send('{')],
    ['binary', (c) => c.ws.send(Buffer.from('{"type":"subscribe","subscriptions":[{}]}'))],
    ['another type', (c) => send(c, [{}], 'challenge')],
    ['no subscriptions', (c) => send(c, [])],
    ['not a list', (c) => send(c, { 0: {} })],
    ['an array', (c) => c.ws.send('[]')],
  ])('a message that is %s closes the connection', async (_name, act) => {
    const { port } = await listen();
    const client = open(port);
    await client.next('challenge');
    act(client);
    expect(await client.closed).toEqual({ code: 1008, reason: 'invalid message' });
  });

  it('a message over 64 KB closes the connection', async () => {
    const { port } = await listen();
    const client = open(port);
    await client.next('challenge');
    client.ws.send('x'.repeat(64 * 1024 + 1));
    expect((await client.closed).code).toBe(1009);
  });

  it('connections per address: the next one is refused, and allowed when one has closed', async () => {
    const { port } = await listen({
      limits: { connectionsPerIp: 2, connections: 100, attempts: { max: 100, windowMinutes: 1 } },
    });
    const [first] = [open(port), open(port)];
    await Promise.all([
      first!.next('challenge'),
      vi.waitFor(() => expect(clients).toHaveLength(2)),
    ]);
    expect(await open(port).refused).toBe(429);
    first!.ws.close();
    await first!.closed;
    await vi.waitFor(async () => {
      const again = open(port);
      expect(await Promise.race([again.refused, again.next('challenge')])).toMatchObject({
        type: 'challenge',
      });
    });
  });

  it('connections in total, and new connections per minute', async () => {
    const total = await listen({
      limits: { connectionsPerIp: 10, connections: 1, attempts: { max: 100, windowMinutes: 1 } },
    });
    await open(total.port).next('challenge');
    expect(await open(total.port).refused).toBe(429);
    const rate = await listen({
      limits: { connectionsPerIp: 10, connections: 10, attempts: { max: 2, windowMinutes: 1 } },
    });
    for (const client of [open(rate.port), open(rate.port)]) {
      await client.next('challenge');
      client.ws.terminate();
    }
    expect(await open(rate.port).refused).toBe(429);
    // refused ones are not counted as open
    await vi.waitFor(() => expect(rate.channel.connections()).toBe(0));
  });
});

// ---------------------------------------------------------------------------
describe('events', () => {
  it('a revocation reaches its subscribers only', async () => {
    const { port } = await listen();
    const [a, b] = [await held(), await held()];
    const both = await subscribed(port, [a, b]);
    const same = await subscribed(port, [a]);
    const other = await subscribed(port, [b]);
    const silent = open(port); // connected, not subscribed
    await silent.next('challenge');
    expect((await revoke(a.id, { reason: 'other', note: SECRET_NOTE })).status).toBe(200);
    for (const client of [both, same]) {
      await client.next('status-changed');
      await client.settled();
      // exactly this text: no status, reason, note, time or replacement
      expect(client.raw.slice(2)).toEqual([`{"type":"status-changed","credentialId":"${a.id}"}`]);
    }
    for (const client of [other, silent]) {
      await client.settled();
      expect(client.events).toEqual([]);
    }
  });

  it('a reissue: the old id, not the replacement', async () => {
    const { port } = await listen();
    const a = await held();
    const client = await subscribed(port, [a]);
    const res = await reissue(a.id);
    expect(res.status).toBe(201);
    await client.next('status-changed');
    await client.settled();
    expect(client.raw.slice(2)).toEqual([`{"type":"status-changed","credentialId":"${a.id}"}`]);
    expect(client.raw.join()).not.toContain(res.body.credential.id);
  });

  it('is published after the commit: the new status can be read by then', async () => {
    const [a, b] = [await held(), await held()];
    const seen: Promise<unknown>[] = [];
    const before = events;
    // PGlite has one connection: inside the transaction this query would never answer
    events = {
      ...before,
      publish: (id) =>
        void seen.push(
          t.database.db
            .select({ id: credentialRecords.id, status: credentialRecords.status })
            .from(credentialRecords)
            .where(eq(credentialRecords.id, id))
            .then(([row]) => row),
        ),
    };
    try {
      await revoke(a.id);
      await reissue(b.id);
      expect(await Promise.all(seen)).toEqual([
        { id: a.id, status: 'revoked' },
        { id: b.id, status: 'superseded' },
      ]);
    } finally {
      events = before;
    }
  });

  it('no event for a change that failed or was rolled back', async () => {
    const { port } = await listen();
    const [a, b] = [await held(), await held()];
    const client = await subscribed(port, [a, b]);
    expect((await revoke(a.id, { reason: 'nonsense' })).status).toBe(400);
    expect(
      (await staff('post', `/credentials/${a.id}/revoke`).send({ reason: 'other' })).status,
    ).toBe(403);
    // the last write of both transactions fails
    await t.database.db.execute(sql`
      CREATE FUNCTION refuse_event() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'refused by the test'; END $$`);
    await t.database.db.execute(sql`
      CREATE TRIGGER refuse_event BEFORE INSERT ON credential_status_events
      FOR EACH ROW EXECUTE FUNCTION refuse_event()`);
    try {
      expect((await revoke(a.id)).status).toBe(500);
      expect((await reissue(b.id)).status).toBe(500);
    } finally {
      await t.database.db.execute(sql`DROP TRIGGER refuse_event ON credential_status_events`);
      await t.database.db.execute(sql`DROP FUNCTION refuse_event()`);
    }
    await client.settled();
    expect(client.events).toEqual([]);
    expect((await revoke(a.id)).status).toBe(200);
    await client.next('status-changed');
  });

  it('a credential revoked while pending: no event, not even for who subscribes to others', async () => {
    const { port } = await listen();
    const client = await subscribed(port, [await held()]);
    const publish = vi.spyOn(events, 'publish');
    expect((await revoke(await pending(), { reason: 'issued_in_error' })).status).toBe(200);
    await client.settled();
    expect(publish).not.toHaveBeenCalled();
    expect(client.events).toEqual([]);
    publish.mockRestore();
  });

  it('a closed connection is forgotten; the change itself succeeds', async () => {
    const { port, channel } = await listen();
    const a = await held();
    const client = await subscribed(port, [a]);
    client.ws.terminate();
    await client.closed;
    await vi.waitFor(() => expect(channel.connections()).toBe(0));
    expect((await revoke(a.id)).status).toBe(200);
    expect(client.events).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
describe('what staff learn (Decision 036)', () => {
  const statsNow = async () =>
    (await staff('get', '/issuers/employer-a/notifications/stats', 'admin')).body as Record<
      string,
      number
    >;

  const PUBLIC = ['eventsPublished', 'publishFailures'];

  it('the totals rise by the same for one action, however many wallets are connected', async () => {
    const { port } = await listen();
    const [a, b, c, d] = [await held(), await held(), await held(), await held()];
    await subscribed(port, [a]);
    await subscribed(port, [a]);
    await subscribed(port, [b]);
    const start = await statsNow();
    /** What an administrator sees who reads the totals directly before and after one action. */
    const seenAround = async (action: () => PromiseLike<{ status: number }>) => {
      const before = await statsNow();
      expect((await action()).status).toBeLessThan(300);
      const after = await statsNow();
      expect([Object.keys(before), Object.keys(after)]).toEqual([PUBLIC, PUBLIC]);
      return PUBLIC.map((name) => after[name]! - before[name]!);
    };
    const two = await seenAround(() => revoke(a.id));
    const one = await seenAround(() => reissue(b.id));
    const none = [await seenAround(() => revoke(c.id)), await seenAround(() => reissue(d.id))];
    expect([two, one, ...none]).toEqual(Array(4).fill([1, 0]));
    // nor do connections that come and go change them
    const now = await statsNow();
    const other = await subscribed(port, [await held()]);
    expect(await statsNow()).toEqual(now);
    other.ws.terminate();
    await other.closed;
    expect(await statsNow()).toEqual({ ...start, eventsPublished: start.eventsPublished! + 4 });
    expect(stats.snapshot('bank-a')).toEqual({ eventsPublished: 0, publishFailures: 0 });
  });

  it('a message that cannot be written changes neither the action nor the totals', async () => {
    const { port } = await listen();
    const a = await held();
    await subscribed(port, [a]);
    const before = await statsNow();
    const write = vi
      .spyOn(WebSocket.prototype, 'send')
      .mockImplementationOnce(((_data: unknown, done: (err?: Error) => void) =>
        done(new Error('broken pipe'))) as never);
    expect((await revoke(a.id)).status).toBe(200);
    expect(write).toHaveBeenCalledTimes(1);
    write.mockRestore();
    expect(await statsNow()).toEqual({ ...before, eventsPublished: before.eventsPublished! + 1 });
  });

  it('deliveries and connections: server-wide, in the debug log only, without ids, when they changed', async () => {
    const from = logs().length;
    const lines = () =>
      logs()
        .slice(from)
        .filter((l) => l.msg === 'Status channel totals');
    const { port } = await listen({ timings: { pingMs: 50 } });
    const [a, b] = [await held(), await held()];
    const wallet = await subscribed(port, [a, b]);
    const write = vi.spyOn(WebSocket.prototype, 'send');
    write.mockImplementationOnce(((_data: unknown, done: (err?: Error) => void) =>
      done(new Error('broken pipe'))) as never);
    await revoke(a.id);
    write.mockRestore();
    await revoke(b.id);
    await wallet.next('status-changed');
    const expected = { deliveriesAttempted: 2, deliveryFailures: 1, connections: 1 };
    await vi.waitFor(() => expect(lines().at(-1)).toMatchObject(expected), 5000);
    const said = lines().length;
    await new Promise((resolve) => setTimeout(resolve, 200)); // several rounds
    expect(lines()).toHaveLength(said);
    for (const line of lines()) {
      expect(line.level).toBe(20);
      expect(Object.keys(line).sort()).toEqual(
        [...Object.keys(expected), 'component', 'env', 'level', 'msg', 'service', 'time'].sort(),
      );
    }
    wallet.ws.terminate();
    await vi.waitFor(() => expect(lines().at(-1)).toMatchObject({ connections: 0 }), 5000);
  });

  it('the answer to an action is the same with and without a connected wallet', async () => {
    const { port } = await listen();
    const [a, b, c, d] = [await held(), await held(), await held(), await held()];
    await subscribed(port, [a, b]);
    /** Everything but the ids, names, references and times of the record. */
    const shape = (value: unknown): unknown =>
      value !== null && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)]))
        : value === null
          ? null
          : typeof value;
    for (const [connected, alone] of [
      [await revoke(a.id), await revoke(c.id)],
      [await reissue(b.id), await reissue(d.id)],
    ] as const) {
      expect(connected.status).toBe(alone.status);
      expect(shape(connected.body)).toEqual(shape(alone.body));
      expect(Object.keys(connected.headers).sort()).toEqual(Object.keys(alone.headers).sort());
      for (const { text } of [connected, alone]) {
        expect(text).not.toMatch(/online|offline|deliver|notif|subscri|connect|push/i);
      }
    }
    // nor does the history: the same members, whoever was connected
    const history = async (id: string) =>
      (await staff('get', `/credentials/${id}/events`)).body.events as object[];
    expect((await history(a.id)).map(shape)).toEqual((await history(c.id)).map(shape));
  });
});

describe('the in-process publisher', () => {
  it('calls the listeners of the id, until they unsubscribe, and survives a failing one', () => {
    const bus = createInProcessStatusEvents();
    const seen: string[] = [];
    const ends = [
      bus.subscribe('a', () => {
        throw new Error('broken connection');
      }),
      bus.subscribe('a', (id) => seen.push(`1 ${id}`)),
      bus.subscribe('a', (id) => seen.push(`2 ${id}`)),
      bus.subscribe('b', (id) => seen.push(`3 ${id}`)),
    ];
    bus.publish('a');
    bus.publish('nobody');
    ends[1]!();
    ends[1]!(); // twice is harmless
    bus.publish('a');
    for (const end of ends) end();
    bus.publish('a');
    bus.publish('b');
    expect(seen).toEqual(['1 a', '2 a', '2 a']);
  });
});

// ---------------------------------------------------------------------------
describe('connection', () => {
  it('a wallet that stops answering pings is closed after two missed pongs; others stay', async () => {
    const { port, channel } = await listen({ timings: { pingMs: 500 } });
    const a = await held();
    const alive = await subscribed(port, [a]);
    const dead = open(port, 'employer-a', { autoPong: false });
    await dead.next('challenge');
    let pings = 0;
    dead.ws.on('ping', () => (pings += 1));
    expect((await dead.closed).code).toBe(1006); // terminated
    expect(pings).toBe(2);
    await alive.settled();
    expect(channel.connections()).toBe(1);
  });

  describe('the wallet’s ping', () => {
    const ping = (client: Client) => client.ws.send('{"type":"ping"}');

    it('is answered with a pong and nothing else, again and again; the connection stays', async () => {
      const { port, channel } = await listen({ timings: { minClientPingMs: 0 } });
      const a = await held();
      const client = await subscribed(port, [a]);
      for (let i = 0; i < 3; i += 1) ping(client);
      await vi.waitFor(() => expect(client.raw).toHaveLength(5));
      expect(client.raw.slice(2)).toEqual(Array(3).fill('{"type":"pong"}'));
      expect(channel.connections()).toBe(1);
      await revoke(a.id);
      await client.next('status-changed'); // still subscribed
    });

    it('before subscribing it closes the connection', async () => {
      const { port } = await listen();
      const client = open(port);
      await client.next('challenge');
      ping(client);
      expect(await client.closed).toEqual({ code: 1008, reason: 'invalid message' });
      expect(client.messages).toHaveLength(1);
    });

    it('while the subscription is being checked it closes the connection', async () => {
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      let queries = 0;
      const db = {
        select: (fields: never) => ({
          from: (table: never) => ({
            where: async (condition: never) => {
              queries += 1;
              if (queries > 1) await gate;
              return t.database.db.select(fields).from(table).where(condition);
            },
          }),
        }),
      } as never;
      const { port } = await listen({ db });
      const a = await held();
      const client = open(port);
      const { nonce } = await client.next('challenge');
      send(client, [entry(a, nonce!)]);
      await vi.waitFor(() => expect(queries).toBe(2));
      ping(client);
      expect(await client.closed).toEqual({ code: 1008, reason: 'unexpected message' });
      release();
    });

    it('too often, or with anything else in it: closed', async () => {
      const { port } = await listen();
      const a = await held();
      const often = await subscribed(port, [a]);
      ping(often);
      ping(often);
      expect(await often.closed).toEqual({ code: 1008, reason: 'unexpected message' });
      expect(often.raw.slice(2)).toEqual(['{"type":"pong"}']);
      for (const text of ['{"type":"ping","x":1}', '{"type":"pong"}', 'ping']) {
        const client = await subscribed(port, [a]);
        client.ws.send(text);
        expect((await client.closed).reason).toBe('unexpected message');
      }
      const binary = await subscribed(port, [a]);
      binary.ws.send(Buffer.from('{"type":"ping"}'));
      expect((await binary.closed).reason).toBe('unexpected message');
    });

    it('a wallet that pings but answers no pings of the server is still cut off', async () => {
      const { port } = await listen({ timings: { pingMs: 500, minClientPingMs: 0 } });
      const client = open(port, 'employer-a', { autoPong: false });
      const a = await held();
      const { nonce } = await client.next('challenge');
      send(client, [entry(a, nonce!)]);
      await client.next('subscribed');
      const timer = setInterval(() => ping(client), 100);
      expect((await client.closed).code).toBe(1006);
      clearInterval(timer);
    });
  });

  it('shutdown: closes every connection (1001), refuses new ones, lets the server close', async () => {
    const { port, channel, server } = await listen();
    const client = await subscribed(port, [await held()]);
    const waiting = open(port);
    await waiting.next('challenge');
    const closing = channel.close();
    const stopped = new Promise((resolve) => server.close(resolve));
    expect(await client.closed).toEqual({ code: 1001, reason: 'server shutting down' });
    expect((await waiting.closed).code).toBe(1001);
    await closing;
    await stopped;
    expect(channel.connections()).toBe(0);
  });

  it('shutdown does not wait for a client that never answers', async () => {
    const { port, channel, server } = await listen();
    const socket = connect(port, '127.0.0.1');
    socket.write(
      'GET /api/v1/issuers/employer-a/events HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\n' +
        'Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
    );
    await vi.waitFor(() => expect(channel.connections()).toBe(1));
    const started = Date.now();
    await channel.close();
    await new Promise((resolve) => server.close(resolve));
    expect(Date.now() - started).toBeLessThan(5000);
    socket.destroy();
  });

  it('while shutting down: 503', async () => {
    const { port, channel } = await listen();
    await channel.close();
    expect(await open(port).refused).toBe(503);
  });

  it('unknown issuer, another path: 404; the metadata names the endpoint (wss for https)', async () => {
    const { port } = await listen();
    expect(await open(port, 'nobody-here').refused).toBe(404);
    expect(await open(port, 'No_Issuer').refused).toBe(404);
    const meta = await request(t.app).get(
      '/.well-known/openid-credential-issuer/api/v1/issuers/employer-a',
    );
    expect(meta.body.univault_events_endpoint).toBe(
      'wss://api.example.lk/api/v1/issuers/employer-a/events',
    );
  });

  it('a database error: 500 before, 1011 after the handshake; nothing is told', async () => {
    const broken = {
      select: () => {
        throw new Error('secret database detail');
      },
    } as never;
    const { port } = await listen({ db: broken });
    expect(await open(port).refused).toBe(500);
    let failing = false;
    const db = {
      select: (fields: never) =>
        (failing ? (broken as typeof t.database.db) : t.database.db).select(fields),
    } as never;
    const later = await listen({ db });
    const a = await held();
    const client = open(later.port);
    const { nonce } = await client.next('challenge');
    failing = true;
    send(client, [entry(a, nonce!)]);
    expect(await client.closed).toEqual({ code: 1011, reason: '' });
    expect(client.messages).toHaveLength(1);
  });

  it('a failure that is not an Error: still 500 / 1011, logged by its type only', async () => {
    let failing = true;
    const db = {
      select: (fields: never) => {
        if (failing) throw 'secret database detail';
        return t.database.db.select(fields);
      },
    } as never;
    const { port } = await listen({ db });
    expect(await open(port).refused).toBe(500);
    failing = false;
    const a = await held();
    const client = open(port);
    const { nonce } = await client.next('challenge');
    failing = true;
    send(client, [entry(a, nonce!)]);
    expect(await client.closed).toEqual({ code: 1011, reason: '' });
    const failed = logs().filter(
      (l) => l.msg === 'Upgrade failed' || l.msg === 'Status subscription failed',
    );
    expect(failed.some((l) => l.errorName === 'string')).toBe(true);
  });

  it('a wallet that leaves while its proofs are checked is not subscribed', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let queries = 0;
    const subscribe = vi.fn(events.subscribe);
    const db = {
      select: (fields: never) => ({
        from: (table: never) => ({
          where: async (condition: never) => {
            queries += 1;
            if (queries > 1) await gate;
            return t.database.db.select(fields).from(table).where(condition);
          },
        }),
      }),
    } as never;
    const { port, channel } = await listen({ db, events: { ...events, subscribe } });
    const a = await held();
    const client = open(port);
    const { nonce } = await client.next('challenge');
    send(client, [entry(a, nonce!)]);
    await vi.waitFor(() => expect(queries).toBe(2));
    client.ws.terminate();
    await vi.waitFor(() => expect(channel.connections()).toBe(0));
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('other requests are not affected: HTTP, and (where Node can tell) other upgrades', async () => {
    const { port } = await listen();
    const base = `http://127.0.0.1:${port}/api/v1`;
    expect((await fetch(`${base}/issuers`)).status).toBe(200);
    expect((await fetch(`${base}/issuers/employer-a/events`)).status).toBe(404); // no upgrade
    const status = await new Promise((resolve) =>
      httpRequest(
        `${base}/issuers`,
        { headers: { Connection: 'Upgrade', Upgrade: 'h2c' } },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      ).end(),
    );
    expect(status).toBe('shouldUpgradeCallback' in createServer() ? 200 : 404);
  });
});

// ---------------------------------------------------------------------------
describe('logging', () => {
  it('ids at debug only; no nonce, proof, address or message at any level', async () => {
    const lines = logs();
    const own = lines.filter((l) => l.component === 'status-events');
    const sent = own.filter((l) => l.msg === 'Status event sent');
    expect(sent.length).toBeGreaterThan(3);
    expect(sent[0]).toMatchObject({ level: 20, issuerId: 'employer-a' });
    expect(sent[0]!.credentialId).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(own.filter((l) => (l.level as number) > 20).map((l) => l.msg))).toEqual(
      new Set([
        'Too many status event connections',
        'Upgrade failed',
        'Status subscription failed',
      ]),
    );
    for (const line of own.filter((l) => (l.level as number) > 20)) {
      expect(JSON.stringify(line)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-4/);
    }
    const all = JSON.stringify(own);
    expect(all).not.toMatch(/127\.0\.0\.1|::ffff|secret database detail/);
    expect(secrets.length).toBeGreaterThan(50);
    const everything = JSON.stringify(lines);
    for (const secret of secrets) expect(everything).not.toContain(secret);
  });
});
