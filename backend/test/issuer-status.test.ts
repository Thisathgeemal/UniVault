/**
 * Signed batch status for wallets (Decision 033): POST <issuer identifier>/status.
 * The single public endpoint (GET /status/:id) is in credential-status.test.ts; here both are
 * compared for every kind of credential.
 */
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyJwt, verifySdJwt, type IssuerPublicJwk } from '@univault/crypto-core/node';
import { eq } from 'drizzle-orm';
import { pino } from 'pino';
import request, { type Response } from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { credentialRecords, issuerKeys } from '../src/db/schema.js';
import { createKeyStore } from '../src/keys/key-store.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import {
  createCredentialsService,
  type CredentialsService,
} from '../src/services/credentials.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger, testApp, testConfig } from './helpers.js';

const PASSPHRASE = 'test-key-passphrase-123';
const BASE_URL = 'http://localhost:4000';
const EMPLOYER = `${BASE_URL}/api/v1/issuers/employer-a`;
const BANK = `${BASE_URL}/api/v1/issuers/bank-a`;
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const DAY_MS = 86_400_000;
const ORIGIN = 'https://wallet.example';
/** A wallet's nonce: 16 bytes in Base64URL. */
const NONCE = 'q7Zk3vBn0fWc8TjLx5HsRA';

const claimsOf = (file: string) =>
  (
    JSON.parse(readFileSync(new URL(`./fixtures/seed-data/${file}`, import.meta.url), 'utf8')) as {
      records: { claims: Record<string, unknown> }[];
    }
  ).records[0]!.claims;
const EMPLOYEE_CLAIMS = claimsOf('employees.json');
const CUSTOMER_CLAIMS = claimsOf('customers.json');

interface Statuses {
  iss: string;
  iat: number;
  exp: number;
  nonce: string;
  statuses: { credentialId: string; status: string }[];
}

let fixedNow: Date | null = null;
const clock = () => fixedNow ?? new Date();
let keysDir: string;
let t: AuthedTestApp;
let logs: () => Record<string, unknown>[];
let signer: CredentialsService;
const tokens: Record<string, string> = {};
/** Every JWS of this file, for the log search. */
const answers: string[] = [];

const post = (body: unknown, issuerId = 'employer-a', app = t.app) =>
  request(app)
    .post(`/api/v1/issuers/${issuerId}/status`)
    .buffer(true)
    .parse((res, done) => {
      // supertest has no parser for application/jwt
      let text = '';
      res.on('data', (chunk) => (text += String(chunk)));
      res.on('end', () => {
        (res as unknown as { text: string }).text = text;
        done(null, /json/.test(res.headers['content-type'] ?? '') ? JSON.parse(text) : text);
      });
    })
    .send(body as object);
const ask = (ids: string[], issuerId?: string, nonce = NONCE) =>
  post({ nonce, credentialIds: ids }, issuerId);
const single = (id: string) => request(t.app).get(`/api/v1/status/${id}`);
const jwks = async (issuerId = 'employer-a') =>
  (await request(t.app).get(`/api/v1/issuers/${issuerId}/keys`)).body.keys as IssuerPublicJwk[];

/** The payload, after checking the signature with the published keys. */
async function payloadOf(res: Response, issuerId?: string): Promise<Statuses> {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const token = res.body as string;
  answers.push(token);
  const verified = verifyJwt(token, await jwks(issuerId), 'univault-status+jwt');
  if (!verified.valid) throw new Error(verified.error);
  return verified.payload as unknown as Statuses;
}
async function statusesOf(ids: string[], issuerId?: string) {
  const { statuses } = await payloadOf(await ask(ids, issuerId), issuerId);
  expect(statuses.map((s) => s.credentialId)).toEqual(ids); // every id once, in the order asked
  return statuses.map((s) => s.status);
}

const staff = (
  method: 'get' | 'post',
  path: string,
  who: 'officer' | 'admin' | 'bank' = 'officer',
) => request(t.app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${tokens[who]}`);

let counter = 0;
async function pending(issuer: 'employer' | 'bank' = 'employer') {
  counter += 1;
  const number = `BST-${String(counter).padStart(5, '0')}`;
  const body =
    issuer === 'employer'
      ? { claims: { ...EMPLOYEE_CLAIMS, employee_id: number } }
      : { externalRef: number, claims: CUSTOMER_CLAIMS };
  const who = issuer === 'employer' ? 'officer' : 'bank';
  const holder = await staff('post', '/holders', who).send(body);
  expect(holder.status, holder.text).toBe(201);
  const made = await staff('post', '/credentials', who).send({ holderId: holder.body.id });
  expect(made.status, made.text).toBe(201);
  return made.body.id as string;
}
async function valid(issuer?: 'employer' | 'bank') {
  const id = await pending(issuer);
  const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({
    format: 'jwk',
  });
  await signer.signCredential(id, jwk);
  return id;
}
async function revoke(id: string, body: object = { reason: 'employment_ended' }) {
  expect((await staff('post', `/credentials/${id}/revoke`, 'admin').send(body)).status).toBe(200);
  return id;
}
const revoked = async () => revoke(await valid());
async function superseded() {
  const id = await valid();
  const res = await staff('post', `/credentials/${id}/reissue`).send({
    reason: 'other',
    note: 'Synthetic note that must not leak',
  });
  expect(res.status).toBe(201);
  return { id, replacement: res.body.credential.id as string };
}
async function expired() {
  const id = await valid();
  await t.database.db
    .update(credentialRecords)
    .set({ issuedAt: new Date(Date.now() - 2 * DAY_MS), expiresAt: new Date(Date.now() - 1000) })
    .where(eq(credentialRecords.id, id));
  return id;
}

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-batch-status-'));
  const captured = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
  logs = captured.lines;
  t = await authedTestApp(
    {
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      PUBLIC_BASE_URL: BASE_URL,
      STATUS_RATE_LIMIT_MAX: '1000', // the rate-limit test uses its own app
    },
    captured.logger,
    { now: clock },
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
    now: clock,
  });
});
afterEach(() => {
  fixedNow = null;
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
describe('the statuses', () => {
  it('valid, revoked, superseded, expired and unknown in one answer', async () => {
    const ids = [await valid(), await revoked(), (await superseded()).id, await expired()];
    expect(await statusesOf([...ids, UNKNOWN_ID])).toEqual([
      'valid',
      'revoked',
      'superseded',
      'expired',
      'unknown',
    ]);
  });

  it('expired by the injected clock, inclusive; revoked and superseded stay ahead of it', async () => {
    const id = await valid();
    const others = [await revoked(), (await superseded()).id];
    const [row] = await t.database.db
      .select()
      .from(credentialRecords)
      .where(eq(credentialRecords.id, id));
    const { expiresAt } = row!;
    fixedNow = new Date(expiresAt.getTime() - 1000);
    expect(await statusesOf([id])).toEqual(['valid']);
    fixedNow = expiresAt;
    expect(await statusesOf([id])).toEqual(['expired']);
    fixedNow = new Date(Date.now() + 5 * 365 * DAY_MS);
    expect(await statusesOf(others)).toEqual(['revoked', 'superseded']);
  });

  it('pending, revoked while pending, a pending replacement and another issuer’s: unknown', async () => {
    const waiting = await pending();
    const never = await revoke(await pending(), { reason: 'issued_in_error' });
    const { replacement } = await superseded();
    const foreign = await valid('bank');
    expect(await statusesOf([waiting, never, replacement, foreign, UNKNOWN_ID])).toEqual(
      Array(5).fill('unknown'),
    );
    // the bank itself knows its credential, and not the employer's
    expect(await statusesOf([foreign, await valid()], 'bank-a')).toEqual(['valid', 'unknown']);
  });

  it('unknown and pending answers are identical except for the id', async () => {
    fixedNow = new Date();
    const id = await pending();
    const [a, b] = [await ask([id]), await ask([UNKNOWN_ID])];
    const [first, second] = [await payloadOf(a), await payloadOf(b)];
    expect(JSON.stringify(first).replace(id, UNKNOWN_ID)).toBe(JSON.stringify(second));
    for (const name of ['content-type', 'content-length', 'cache-control']) {
      expect(a.headers[name]).toBe(b.headers[name]);
    }
  });

  it('a signed-looking row without issued_at is unknown (defence in depth)', async () => {
    const id = await valid();
    await t.database.db
      .update(credentialRecords)
      .set({
        status: 'revoked',
        revokedAt: new Date(),
        revocationReason: 'other',
        issuedAt: null,
        issuerKid: null,
        holderKeyThumbprint: null,
      })
      .where(eq(credentialRecords.id, id));
    expect(await statusesOf([id])).toEqual(['unknown']);
  });

  it('agrees with GET /status/:id for every kind of credential', async () => {
    const { id, replacement } = await superseded();
    const ids = [await valid(), await revoked(), id, replacement, await expired(), await pending()];
    const batch = await statusesOf([...ids, UNKNOWN_ID]);
    const one: string[] = [];
    for (const each of [...ids, UNKNOWN_ID]) {
      const res = await single(each);
      one.push(res.status === 404 ? 'unknown' : res.body.status);
    }
    expect(batch).toEqual(one);
    expect(new Set(batch)).toEqual(
      new Set(['valid', 'revoked', 'superseded', 'expired', 'unknown']),
    );
  });

  it('50 ids; ids in upper case are found and returned as they were sent', async () => {
    const id = await valid();
    const ids = [id.toUpperCase(), ...Array.from({ length: 49 }, () => randomUUID())];
    expect(await statusesOf(ids)).toEqual(['valid', ...Array(49).fill('unknown')]);
  });
});

// ---------------------------------------------------------------------------
describe('the signed answer', () => {
  it('header, claims, media type and caching', async () => {
    fixedNow = new Date('2026-11-30T09:30:15.700Z');
    const res = await ask([UNKNOWN_ID]);
    const payload = await payloadOf(res);
    expect(res.headers['content-type']).toBe('application/jwt');
    expect(res.headers['cache-control']).toBe('no-store');
    const [row] = await t.database.db
      .select()
      .from(issuerKeys)
      .where(eq(issuerKeys.issuerId, 'employer-a'));
    const header = JSON.parse(
      Buffer.from((res.body as string).split('.')[0]!, 'base64url').toString(),
    );
    expect(header).toEqual({ alg: 'RS256', typ: 'univault-status+jwt', kid: row!.kid });
    const iat = Math.floor(fixedNow.getTime() / 1000);
    expect(payload).toEqual({
      iss: EMPLOYER,
      iat,
      exp: iat + 300,
      nonce: NONCE,
      statuses: [{ credentialId: UNKNOWN_ID, status: 'unknown' }],
    });
  });

  it('echoes the nonce of this request', async () => {
    const nonces = ['A'.repeat(22), 'B'.repeat(43)];
    const echoed: string[] = [];
    for (const nonce of nonces) {
      echoed.push((await payloadOf(await ask([UNKNOWN_ID], 'employer-a', nonce))).nonce);
    }
    expect(echoed).toEqual(nonces);
  });

  it('is signed by the asked issuer only', async () => {
    const res = await ask([UNKNOWN_ID], 'bank-a');
    expect((await payloadOf(res, 'bank-a')).iss).toBe(BANK);
    expect(verifyJwt(res.body as string, await jwks('employer-a'), 'univault-status+jwt')).toEqual({
      valid: false,
      error: 'KEY_ID_MISMATCH',
    });
  });

  it('is found through the metadata: the endpoint and the keys of jwt-vc-issuer', async () => {
    const known = async (name: string) =>
      (await request(t.app).get(`/.well-known/${name}/api/v1/issuers/employer-a`)).body;
    const { univault_status_endpoint: endpoint } = await known('openid-credential-issuer');
    expect(endpoint).toBe(`${EMPLOYER}/status`);
    const { jwks_uri } = await known('jwt-vc-issuer');
    const { keys } = (await request(t.app).get(new URL(jwks_uri).pathname)).body;
    const res = await ask([UNKNOWN_ID]);
    expect(verifyJwt(res.body as string, keys, 'univault-status+jwt').valid).toBe(true);
  });

  it('after a key rotation: signed with the new key', async () => {
    const rotated = await staff('post', '/issuers/bank-a/keys', 'bank');
    const res = await ask([UNKNOWN_ID], 'bank-a');
    await payloadOf(res, 'bank-a');
    const header = JSON.parse(
      Buffer.from((res.body as string).split('.')[0]!, 'base64url').toString(),
    );
    expect(header.kid).toBe(rotated.body.kid);
  });

  it('has no forbidden fields: reason, note, replacement, times, holder, staff', async () => {
    const { id, replacement } = await superseded();
    const payload = await payloadOf(await ask([id, await revoked(), UNKNOWN_ID]));
    expect(Object.keys(payload)).toEqual(['iss', 'iat', 'exp', 'nonce', 'statuses']);
    for (const entry of payload.statuses) {
      expect(Object.keys(entry)).toEqual(['credentialId', 'status']);
    }
    const text = JSON.stringify(payload);
    for (const secret of [
      replacement,
      'Synthetic note',
      'employment_ended',
      String(EMPLOYEE_CLAIMS.full_name),
      'expiresAt',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('is no credential: a verifier that requires the typ of a credential refuses it', async () => {
    const res = await ask([UNKNOWN_ID]);
    const [key] = await jwks();
    const result = await verifySdJwt(`${res.body as string}~`, key!);
    expect(result.header?.typ).not.toBe('dc+sd-jwt');
  });
});

// ---------------------------------------------------------------------------
describe('refused requests', () => {
  const many = (n: number) => Array.from({ length: n }, () => randomUUID());

  it.each<[string, () => unknown]>([
    ['no body', () => undefined],
    ['no ids', () => ({ nonce: NONCE })],
    ['an empty list', () => ({ nonce: NONCE, credentialIds: [] })],
    ['51 ids', () => ({ nonce: NONCE, credentialIds: many(51) })],
    ['not a list', () => ({ nonce: NONCE, credentialIds: UNKNOWN_ID })],
    ['a malformed id', () => ({ nonce: NONCE, credentialIds: [UNKNOWN_ID, 'not-a-uuid'] })],
    ['a number', () => ({ nonce: NONCE, credentialIds: [1] })],
    ['null', () => ({ nonce: NONCE, credentialIds: [null] })],
    [
      'a duplicate',
      () => ({ nonce: NONCE, credentialIds: [UNKNOWN_ID, randomUUID(), UNKNOWN_ID] }),
    ],
    [
      'a duplicate in another case',
      () => {
        const id = randomUUID();
        return { nonce: NONCE, credentialIds: [id, id.toUpperCase()] };
      },
    ],
    ['an array', () => [UNKNOWN_ID]],
  ])('%s → 400 VALIDATION_ERROR for the whole request', async (_name, body) => {
    const res = await post(body());
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.body)).not.toContain(UNKNOWN_ID);
  });

  it.each<[string, unknown]>([
    ['no nonce', undefined],
    ['an empty nonce', ''],
    ['15 bytes', 'A'.repeat(20)],
    ['one character short', NONCE.slice(1)],
    ['over 64 bytes', 'A'.repeat(87)],
    ['an impossible length', 'A'.repeat(25)],
    ['not Base64URL', `${NONCE.slice(0, 21)}+`],
    ['padding', `${NONCE}==`],
    ['a line break', `${NONCE}\n`],
    ['a number', 1234567890123456],
    ['a list', [NONCE]],
  ])('%s → 400 VALIDATION_ERROR', async (_name, nonce) => {
    const res = await post({ nonce, credentialIds: [UNKNOWN_ID] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain('nonce');
    expect(JSON.stringify(res.body)).not.toContain(NONCE.slice(1, 20));
  });

  it('nonces of 16 and 64 bytes are accepted', async () => {
    for (const nonce of [NONCE, 'A'.repeat(43), 'A'.repeat(86)]) {
      expect((await payloadOf(await ask([UNKNOWN_ID], 'employer-a', nonce))).nonce).toBe(nonce);
    }
  });

  it('a body that is not JSON, or too large', async () => {
    const url = '/api/v1/issuers/employer-a/status';
    const broken = await request(t.app).post(url).type('json').send('{');
    expect([broken.status, broken.body.error.code]).toEqual([400, 'INVALID_JSON']);
    const text = await request(t.app).post(url).type('text').send('x');
    expect([text.status, text.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    const large = await post({ nonce: NONCE, credentialIds: many(500) });
    expect([large.status, large.body.error.code]).toEqual([413, 'PAYLOAD_TOO_LARGE']);
  });

  it('unknown issuer → 404, malformed issuer id → 400', async () => {
    const unknown = await ask([UNKNOWN_ID], 'nobody-here');
    expect([unknown.status, unknown.body.error.code]).toEqual([404, 'ISSUER_NOT_FOUND']);
    const bad = await ask([UNKNOWN_ID], 'No_Issuer');
    expect([bad.status, bad.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
  });

  it('GET is not an endpoint', async () => {
    const res = await request(t.app).get('/api/v1/issuers/employer-a/status');
    expect([res.status, res.body.error.code]).toEqual([404, 'NOT_FOUND']);
  });

  it('no usable key → 503 ISSUER_KEY_UNAVAILABLE, whatever the reason', async () => {
    // employer-b has no key at all; employer-a's cannot be decrypted here
    const none = await ask([UNKNOWN_ID], 'employer-b');
    const broken = createApp(
      testConfig({ ISSUER_KEYS_DIR: keysDir, ISSUER_KEY_PASSPHRASE: 'a-wrong-passphrase-1234' }),
      pino({ level: 'silent' }),
      { database: t.database },
    );
    const wrong = await post({ nonce: NONCE, credentialIds: [UNKNOWN_ID] }, 'employer-a', broken);
    for (const res of [none, wrong]) {
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('ISSUER_KEY_UNAVAILABLE');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(JSON.stringify(res.body)).not.toMatch(/KEY_NOT_FOUND|KEY_DECRYPT_FAILED/);
    }
  });

  it('no database → 503 STATUS_UNAVAILABLE', async () => {
    const res = await post({ nonce: NONCE, credentialIds: [UNKNOWN_ID] }, 'employer-a', testApp());
    expect([res.status, res.body.error.code]).toEqual([503, 'STATUS_UNAVAILABLE']);
  });
});

// ---------------------------------------------------------------------------
describe('public access', () => {
  it('any origin may POST (no credentials); the preflight allows Content-Type', async () => {
    const res = await ask([UNKNOWN_ID]).set('Origin', ORIGIN);
    await payloadOf(res);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    const preflight = await request(t.app)
      .options('/api/v1/issuers/employer-a/status')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type');
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('*');
    expect(preflight.headers['access-control-allow-methods']).toBe('POST');
    expect(preflight.headers['access-control-allow-headers']).toContain('Content-Type');
    // the neighbours keep the allow-list
    const other = await request(t.app).get('/api/v1/issuers/employer-a/keys').set('Origin', ORIGIN);
    expect(other.status).toBe(403);
  });

  it('is rate limited per request, whatever the number of ids, with a counter of its own', async () => {
    const captured = captureLogger(testConfig({ LOG_LEVEL: 'info' }));
    const limited = await authedTestApp({ STATUS_RATE_LIMIT_MAX: '3' }, captured.logger);
    try {
      const url = '/api/v1/issuers/employer-a/status';
      const send = (body: object) => request(limited.app).post(url).send(body);
      const ids = [UNKNOWN_ID, randomUUID()];
      expect((await send({ nonce: NONCE, credentialIds: ids })).status).toBe(503); // no key here; counted
      expect((await send({})).status).toBe(400); // counted too
      expect((await request(limited.app).post(url).type('json').send('{')).status).toBe(400);
      const res = await send({ nonce: NONCE, credentialIds: ids });
      expect([res.status, res.body.error.code]).toEqual([429, 'RATE_LIMITED']);
      expect(res.headers['cache-control']).toBe('no-store');
      const others = await request(limited.app).get(`/api/v1/status/${UNKNOWN_ID}`);
      expect(others.status).toBe(404);
      const warning = captured.lines().find((l) => l.level === 40 && l.code === 'RATE_LIMITED') as {
        req: { url: string };
      };
      expect(warning.req.url).toBe('/api/v1/issuers/:issuerId/status');
      expect(JSON.stringify(captured.lines())).not.toContain(UNKNOWN_ID);
    } finally {
      await limited.database.close();
    }
  });
});

// ---------------------------------------------------------------------------
describe('logging', () => {
  it('debug only, the route template, the number of ids; never an id or an answer', async () => {
    const id = await valid();
    await ask([id, UNKNOWN_ID]);
    await request(t.app).post(`/api/v1/issuers/employer-a/status?ids=${UNKNOWN_ID}`).send({});
    const lines = logs();
    const of = lines.filter(
      (l) => (l.req as { url?: string })?.url === '/api/v1/issuers/:issuerId/status',
    );
    expect(of).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 20,
          msg: 'Credential statuses requested',
          issuerId: 'employer-a',
          count: 2,
        }),
      ]),
    );
    // louder: only a key that cannot be used (issuer id and kid), and a method that does not exist
    for (const line of of.filter((l) => (l.level as number) > 20)) {
      expect([line.msg, line.code]).toEqual(
        line.level === 50
          ? [expect.stringMatching(/^(Issuer signing key unavailable|request errored)$/), undefined]
          : ['Route GET /api/v1/issuers/employer-a/status not found', 'NOT_FOUND'],
      );
    }
    for (const line of of) {
      const text = JSON.stringify(line);
      expect(text).not.toContain(id);
      expect(text).not.toContain(UNKNOWN_ID);
      expect(text).not.toContain(NONCE);
    }
    const all = JSON.stringify(lines);
    expect(answers.length).toBeGreaterThan(10);
    for (const answer of answers) expect(all).not.toContain(answer.split('.')[2]);
  });
});
