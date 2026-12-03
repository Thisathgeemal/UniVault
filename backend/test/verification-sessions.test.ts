/**
 * Verification sessions (Decision 041, OpenID4VP 1.0): creation, the signed request object, its one address, the
 * nonce, expiry and cancellation, isolation, and what is stored and logged.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findTemplate, toDcqlQuery } from '@univault/claims-validation/templates';
import { verifyEs256Jwt, type EcPublicJwk } from '@univault/crypto-core/node';
import { eq } from 'drizzle-orm';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  organisations,
  organisationStaff,
  organisationTemplates,
  verificationSessions,
} from '../src/db/schema.js';
import { createKeyStore, type KeyStore } from '../src/keys/key-store.js';
import { verificationRouteTemplate } from '../src/routes/verifications.routes.js';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import { REQUEST_OBJECT_TYP, VERIFIER_ATTESTATION_TYP } from '../src/services/request-object.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { dbError } from './db/helpers.js';
import { testConfig } from './helpers.js';

const BASE = 'https://univault.example';
const PASSPHRASE = 'verification-sessions-passphrase';
const NOW = new Date('2026-12-02T08:00:00.400Z');
const EXPIRES = '2026-12-02T08:05:00.000Z';
const EMPLOYMENT = 'employment-verification';
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

let t: AuthedTestApp;
let store: KeyStore;
let keys: ReturnType<typeof createVerifierKeysService>;
let keysDir: string;
let now = NOW;
let logged: string[] = [];
beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-sessions-'));
  t = await authedTestApp(
    {
      PUBLIC_BASE_URL: `${BASE}/`,
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      VERIFICATION_RATE_LIMIT_MAX: '1000',
    },
    pino({ level: 'debug' }, { write: (line: string) => void logged.push(line) }),
    { now: () => now },
  );
  store = createKeyStore({ db: t.database.db, source: 'file', keysDir, passphrase: PASSPHRASE });
  keys = createVerifierKeysService(t.database.db, { keyStore: store });
  for (const id of await keys.verifiersWithoutActiveKey()) await keys.generateForVerifier(id);
  await keys.generateForPlatform();
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});
beforeEach(() => {
  now = NOW;
  logged = [];
});
const later = (seconds: number) => {
  now = new Date(NOW.getTime() + seconds * 1000);
};

const bearer = async (email: string) => ({
  Authorization: `Bearer ${await t.tokenFor(email, 'verifier')}`,
});
const post = async (email: string, path: string, body?: object) =>
  request(t.app)
    .post(`/api/v1/verifier${path}`)
    .set(await bearer(email))
    .send(body);
const create = async (email: string = STAFF.agencyOfficer, templateId = EMPLOYMENT) =>
  post(email, '/sessions', { templateId });
const statusOf = async (id: string, email: string = STAFF.agencyOfficer) =>
  request(t.app)
    .get(`/api/v1/verifier/sessions/${id}`)
    .set(await bearer(email));
const cancel = async (id: string, email: string = STAFF.agencyOfficer) =>
  post(email, `/sessions/${id}/cancel`);

interface Created {
  sessionId: string;
  qrContent: string;
}
const requestUriOf = (created: Created) =>
  new URL(new URL(created.qrContent).searchParams.get('request_uri')!);
const opened = async (email?: string, templateId?: string) => {
  const res = await create(email, templateId);
  expect(res.status).toBe(201);
  const created = res.body as Created;
  const { pathname } = requestUriOf(created);
  return {
    ...created,
    path: pathname,
    handle: pathname.split('/')[4]!,
    answerPath: pathname.replace(/request$/, 'response'),
  };
};
const fetchRequest = (path: string) =>
  request(t.app)
    .get(path)
    .buffer(true)
    .parse((res, done) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => done(null, text));
    });
/** As a wallet that knows the platform: the attestation, then the request with the key it names. */
async function verified(jws: string) {
  const platform = await request(t.app).get('/.well-known/univault-platform');
  const header = JSON.parse(Buffer.from(jws.split('.')[0]!, 'base64url').toString()) as {
    jwt: string;
  };
  const attestation = verifyEs256Jwt(
    header.jwt,
    platform.body.jwks.keys as EcPublicJwk[],
    VERIFIER_ATTESTATION_TYP,
  );
  if (!attestation.valid) throw new Error(attestation.error);
  const { jwk } = attestation.payload.cnf as { jwk: EcPublicJwk };
  const result = verifyEs256Jwt(jws, [jwk], REQUEST_OBJECT_TYP);
  if (!result.valid) throw new Error(result.error);
  return { header: result.header, payload: result.payload, attestation };
}
const rowOf = async (sessionId: string) =>
  (
    await t.database.db
      .select()
      .from(verificationSessions)
      .where(eq(verificationSessions.id, sessionId))
  )[0]!;
const gone = (res: request.Response) => {
  expect(res.status).toBe(404);
  const body = (typeof res.body === 'string' ? JSON.parse(res.body) : res.body) as {
    error: { code: string };
  };
  expect(body.error.code).toBe('VERIFICATION_REQUEST_NOT_AVAILABLE');
  expect(res.headers['cache-control']).toBe('no-store');
};

// ---------------------------------------------------------------------------
describe('POST /verifier/sessions', () => {
  it.each([STAFF.agencyOfficer, STAFF.agencyAdmin])(
    '%s starts a verification: the QR content, the end and the server time',
    async (email) => {
      const res = await create(email);
      expect(res.status).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        sessionId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        templateId: EMPLOYMENT,
        templateVersion: 1,
        status: 'pending',
        version: 1,
        createdAt: NOW.toISOString(),
        expiresAt: EXPIRES, // whole seconds
        requestRetrievedAt: null,
        responseReceivedAt: null,
        completedAt: null,
        serverTime: NOW.toISOString(),
        qrContent: expect.any(String),
      });
      const [staff] = await t.database.db
        .select()
        .from(organisationStaff)
        .where(eq(organisationStaff.email, email));
      expect(await rowOf((res.body as Created).sessionId)).toMatchObject({
        organisationId: 'agency-a',
        staffId: staff!.id,
        nonceHash: null,
        fetches: 0,
      });
    },
  );

  it('the QR content is openid4vp:// with the client_id and the request_uri, and nothing else', async () => {
    const { qrContent, handle, sessionId } = await opened();
    expect(qrContent).toMatch(/^openid4vp:\/\/\?client_id=[^&]+&request_uri=[^&]+$/);
    const { searchParams } = new URL(qrContent);
    expect(searchParams.get('client_id')).toBe(
      `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`,
    );
    const uri = searchParams.get('request_uri')!;
    expect(uri).toBe(`${BASE}/api/v1/verifications/${handle}/request`);
    expect(Buffer.from(handle, 'base64url')).toHaveLength(32);
    expect(uri.length).toBeLessThan(512); // RFC 9101 §5.2
    expect(qrContent).not.toContain(sessionId);
  });

  it('a template that is not enabled: 403; an unknown one: 404; nothing is created', async () => {
    const count = async () => (await t.database.db.select().from(verificationSessions)).length;
    const before = await count();
    const notEnabled = await create(STAFF.agencyAdmin, 'kyc-verification');
    expect([notEnabled.status, notEnabled.body.error.code]).toEqual([403, 'TEMPLATE_NOT_ENABLED']);
    const unknown = await create(STAFF.agencyAdmin, 'everything');
    expect([unknown.status, unknown.body.error.code]).toEqual([404, 'TEMPLATE_NOT_FOUND']);
    expect(await count()).toBe(before);
  });

  it.each([
    ['nothing', {}],
    ['an organisation', { templateId: EMPLOYMENT, organisationId: 'bank-a' }],
    ['claims of its own', { templateId: EMPLOYMENT, dcql_query: { credentials: [] } }],
    ['a number', { templateId: 1 }],
  ])('refuses %s (400)', async (_label, body) => {
    expect((await post(STAFF.agencyAdmin, '/sessions', body)).status).toBe(400);
  });

  it('without a key of the verifier: 503 at once, not at the phone', async () => {
    const none = await authedTestApp({ PUBLIC_BASE_URL: BASE });
    const res = await request(none.app)
      .post('/api/v1/verifier/sessions')
      .set('Authorization', `Bearer ${await none.tokenFor(STAFF.agencyAdmin, 'verifier')}`)
      .send({ templateId: EMPLOYMENT });
    expect([res.status, res.body.error.code]).toEqual([503, 'ISSUER_KEY_UNAVAILABLE']);
    expect(await none.database.db.select().from(verificationSessions)).toEqual([]);
    await none.database.close();
  });

  it('lives as long as configured', async () => {
    const short = await authedTestApp(
      {
        PUBLIC_BASE_URL: BASE,
        ISSUER_KEYS_DIR: keysDir,
        ISSUER_KEY_PASSPHRASE: PASSPHRASE,
        VERIFICATION_SESSION_TTL_SECONDS: '20',
      },
      undefined,
      { now: () => NOW },
    );
    const own = createKeyStore({
      db: short.database.db,
      source: 'file',
      keysDir,
      passphrase: PASSPHRASE,
    });
    const service = createVerifierKeysService(short.database.db, { keyStore: own });
    await service.generateForVerifier('agency-a');
    await service.generateForPlatform();
    const res = await request(short.app)
      .post('/api/v1/verifier/sessions')
      .set('Authorization', `Bearer ${await short.tokenFor(STAFF.agencyAdmin, 'verifier')}`)
      .send({ templateId: EMPLOYMENT });
    expect(res.body.expiresAt).toBe('2026-12-02T08:00:20.000Z');
    await short.database.close();
  });
});

// ---------------------------------------------------------------------------
describe('the request object (request_uri)', () => {
  it('has exactly the claims of OpenID4VP, signed by the verifier whose key the platform attests', async () => {
    const { path, sessionId, answerPath } = await opened();
    const res = await fetchRequest(path);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/oauth-authz-req+jwt');
    expect(res.headers['cache-control']).toBe('no-store');
    const { header, payload, attestation } = await verified(res.body as string);
    const iat = Math.floor(NOW.getTime() / 1000);
    const exp = Date.parse(EXPIRES) / 1000;
    expect(Object.keys(header)).toEqual(['alg', 'typ', 'kid', 'jwt']);
    expect(payload).toEqual({
      response_type: 'vp_token',
      response_mode: 'direct_post',
      response_uri: `${BASE}${answerPath}`,
      nonce: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      dcql_query: toDcqlQuery(findTemplate(EMPLOYMENT)!),
      univault_purpose: { template_id: EMPLOYMENT, version: 1 },
      client_metadata: {
        vp_formats_supported: {
          'dc+sd-jwt': { 'sd-jwt_alg_values': ['RS256'], 'kb-jwt_alg_values': ['ES256'] },
        },
      },
      client_id: `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`,
      aud: 'https://self-issued.me/v2',
      iat,
      exp,
    });
    expect(attestation.payload).toMatchObject({
      iss: BASE,
      sub: `${BASE}/api/v1/verifiers/agency-a`,
      exp,
      redirect_uris: [payload.response_uri],
      display_name: 'Lanka Talent Bridge (Demo)',
      verification_status: 'verified',
    });
    const row = await rowOf(sessionId);
    expect(row).toMatchObject({
      status: 'request_retrieved',
      version: 2,
      fetches: 1,
      requestRetrievedAt: NOW,
    });
    expect(payload.state).toBe(row.state);
  });

  it.each(['kyc-verification', 'age-verification', EMPLOYMENT])(
    'asks with the DCQL query of the template (%s)',
    async (id) => {
      const { path } = await opened(STAFF.bankVerifierOfficer, id);
      const { payload } = await verified((await fetchRequest(path)).body as string);
      expect(payload.dcql_query).toEqual(
        JSON.parse(JSON.stringify(toDcqlQuery(findTemplate(id)!))),
      );
      // the purpose: the template and the version that was stored, never a text (Decision 046)
      expect(payload.univault_purpose).toEqual({
        template_id: id,
        version: findTemplate(id)!.version,
      });
      expect(JSON.stringify(payload)).not.toContain(findTemplate(id)!.holderPurpose.en);
      expect(JSON.stringify(payload)).not.toContain(findTemplate(id)!.purpose.en);
      expect(payload.client_id).toBe(`verifier_attestation:${BASE}/api/v1/verifiers/bank-a`);
    },
  );

  it('the purpose is part of what the verifier signed: another one breaks the signature', async () => {
    const { path } = await opened();
    const jws = (await fetchRequest(path)).body as string;
    const { attestation } = await verified(jws);
    const [header, body, signature] = jws.split('.') as [string, string, string];
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<
      string,
      unknown
    >;
    expect(payload.univault_purpose).toEqual({ template_id: EMPLOYMENT, version: 1 });
    const forged = Buffer.from(
      JSON.stringify({
        ...payload,
        univault_purpose: { template_id: 'kyc-verification', version: 1 },
      }),
    ).toString('base64url');
    const { jwk } = attestation.payload.cnf as { jwk: EcPublicJwk };
    expect(
      verifyEs256Jwt(`${header}.${forged}.${signature}`, [jwk], REQUEST_OBJECT_TYP).valid,
    ).toBe(false);
  });

  it('keys of other verifiers do not verify it', async () => {
    const { path } = await opened();
    const jws = (await fetchRequest(path)).body as string;
    const shop = await keys.activeJwks('phone-shop-a');
    expect(verifyEs256Jwt(jws, shop.keys, REQUEST_OBJECT_TYP).valid).toBe(false);
  });

  it('nonces and states of sessions differ; only the hash of the nonce is stored', async () => {
    const seen: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const { path, sessionId, handle } = await opened();
      const jws = (await fetchRequest(path)).body as string;
      const { payload } = await verified(jws);
      seen.push(payload.nonce as string, payload.state as string);
      const row = await rowOf(sessionId);
      expect(row.nonceHash).toBe(hashBase64Url(payload.nonce as string));
      const stored = JSON.stringify(row);
      for (const secret of [payload.nonce as string, handle, jws])
        expect(stored).not.toContain(secret);
    }
    expect(new Set(seen).size).toBe(10);
  });

  it('can be fetched three times; each time with a new nonce, and only the last one counts', async () => {
    const { path, sessionId } = await opened();
    const nonces: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      later(i * 10);
      const { payload } = await verified((await fetchRequest(path)).body as string);
      nonces.push(payload.nonce as string);
    }
    expect(new Set(nonces).size).toBe(3);
    const row = await rowOf(sessionId);
    expect(row.nonceHash).toBe(hashBase64Url(nonces[2]!));
    // the first time; fetching again changes nothing the portal shows, so not the version either
    expect(row).toMatchObject({ fetches: 3, requestRetrievedAt: NOW, version: 2 });
    gone(await fetchRequest(path));
    expect((await rowOf(sessionId)).nonceHash).toBe(row.nonceHash);
    expect((await statusOf(sessionId)).body.status).toBe('request_retrieved');
  });

  it('two wallets at once: both fetches count, one nonce is the last', async () => {
    const { path, sessionId } = await opened();
    const answers = await Promise.all([fetchRequest(path), fetchRequest(path)]);
    const nonces = await Promise.all(
      answers.map(async (a) => (await verified(a.body as string)).payload.nonce as string),
    );
    const row = await rowOf(sessionId);
    expect(row).toMatchObject({ fetches: 2, status: 'request_retrieved', version: 2 });
    expect(nonces.map(hashBase64Url)).toContain(row.nonceHash);
  });

  it('not from its end on: the last second, and the instant itself', async () => {
    const { path, sessionId } = await opened();
    now = new Date(Date.parse(EXPIRES) - 1);
    expect((await fetchRequest(path)).status).toBe(200);
    now = new Date(EXPIRES);
    gone(await fetchRequest(path));
    // stored by the first read or write after its end (lazy expiry), ended at its end
    expect(await rowOf(sessionId)).toMatchObject({
      status: 'expired',
      completedAt: new Date(EXPIRES),
      version: 3,
    });
    expect((await statusOf(sessionId)).body.status).toBe('expired');
  });

  it('not after it was cancelled', async () => {
    const { path, sessionId } = await opened();
    await cancel(sessionId);
    gone(await fetchRequest(path));
    expect((await rowOf(sessionId)).nonceHash).toBeNull();
  });

  it.each(['response_received', 'verified', 'rejected'] as const)(
    'not once it is %s',
    async (status) => {
      const { path, sessionId } = await opened();
      await fetchRequest(path);
      await t.database.db
        .update(verificationSessions)
        .set({
          status,
          responseReceivedAt: now,
          completedAt: status === 'response_received' ? null : now,
        })
        .where(eq(verificationSessions.id, sessionId));
      gone(await fetchRequest(path));
    },
  );

  it('not when the template was disabled or the organisation may not verify any more', async () => {
    const { path } = await opened(STAFF.bankVerifierOfficer);
    const setTemplate = (enabled: boolean) =>
      t.database.db
        .update(organisationTemplates)
        .set({ enabled })
        .where(eq(organisationTemplates.organisationId, 'bank-a'));
    const setVerify = (canVerify: boolean) =>
      t.database.db.update(organisations).set({ canVerify }).where(eq(organisations.id, 'bank-a'));
    await setTemplate(false);
    gone(await fetchRequest(path));
    await setTemplate(true);
    await setVerify(false);
    gone(await fetchRequest(path));
    await setVerify(true);
    expect((await fetchRequest(path)).status).toBe(200);
  });

  it('KYC: a new session asks with v2 (claim_sets); one stored with v1 still asks with v1 (Decision 047)', async () => {
    const newer = await opened(STAFF.bankVerifierOfficer, 'kyc-verification');
    expect(await rowOf(newer.sessionId)).toMatchObject({ templateVersion: 2 });
    const { payload } = await verified((await fetchRequest(newer.path)).body as string);
    const [query] = (payload.dcql_query as { credentials: { claim_sets?: string[][] }[] })
      .credentials;
    expect(query!.claim_sets).toHaveLength(2);
    expect(payload.univault_purpose).toEqual({ template_id: 'kyc-verification', version: 2 });

    const older = await opened(STAFF.bankVerifierOfficer, 'kyc-verification');
    await t.database.db
      .update(verificationSessions)
      .set({ templateVersion: 1 })
      .where(eq(verificationSessions.id, older.sessionId));
    const v1 = await verified((await fetchRequest(older.path)).body as string);
    expect(v1.payload.dcql_query).toEqual(
      JSON.parse(JSON.stringify(toDcqlQuery(findTemplate('kyc-verification', 1)!))),
    );
    expect(JSON.stringify(v1.payload.dcql_query)).not.toContain('claim_sets');
    expect(v1.payload.univault_purpose).toEqual({ template_id: 'kyc-verification', version: 1 });
  });

  it('not with a version that does not exist (any more)', async () => {
    const { path, sessionId } = await opened();
    await t.database.db
      .update(verificationSessions)
      .set({ templateVersion: 99 })
      .where(eq(verificationSessions.id, sessionId));
    gone(await fetchRequest(path));
  });

  it('unknown addresses are refused like used ones; the session id opens nothing', async () => {
    const { sessionId } = await opened();
    gone(await fetchRequest(`/api/v1/verifications/${'A'.repeat(43)}/request`));
    const byId = await fetchRequest(`/api/v1/verifications/${sessionId}/request`);
    expect(byId.status).toBe(400);
  });

  it('HEAD and POST fetch nothing', async () => {
    const { path, sessionId } = await opened();
    expect((await request(t.app).head(path)).status).toBe(405);
    expect((await request(t.app).post(path)).status).toBe(404);
    expect((await rowOf(sessionId)).fetches).toBe(0);
  });

  it('a failure to sign uses up nothing', async () => {
    const { path, sessionId } = await opened();
    const broken = createApp(
      testConfig({ PUBLIC_BASE_URL: BASE, ISSUER_KEYS_DIR: join(keysDir, 'nowhere') }),
      pino({ level: 'silent' }),
      { database: t.database, now: () => now },
    );
    expect((await request(broken).get(path)).status).toBe(503);
    expect(await rowOf(sessionId)).toMatchObject({ status: 'pending', fetches: 0 });
    expect((await fetchRequest(path)).status).toBe(200);
  });

  it('a request fetched after a key rotation is signed with the new key', async () => {
    const { path } = await opened(STAFF.shopOfficer, 'age-verification');
    const before = await verified((await fetchRequest(path)).body as string);
    const rotated = await keys.generateForVerifier('phone-shop-a');
    const after = await verified((await fetchRequest(path)).body as string);
    expect(after.header.kid).toBe(rotated.kid);
    expect(before.header.kid).toBe(rotated.retiredKid);
  });
});

// The answer (response_uri) and the lifecycle: verification-session-responses.test.ts

// ---------------------------------------------------------------------------
describe('GET /verifier/sessions/:id and cancel', () => {
  it('the status follows: pending, request_retrieved, cancelled; the QR content is not shown again', async () => {
    const { sessionId, path } = await opened();
    const states = [(await statusOf(sessionId)).body.status as string];
    later(5);
    await fetchRequest(path);
    const fetched = await statusOf(sessionId);
    states.push(fetched.body.status as string);
    expect(fetched.body).toEqual({
      sessionId,
      templateId: EMPLOYMENT,
      templateVersion: 1,
      status: 'request_retrieved',
      version: 2,
      createdAt: NOW.toISOString(),
      expiresAt: EXPIRES,
      requestRetrievedAt: now.toISOString(),
      responseReceivedAt: null,
      completedAt: null,
      serverTime: now.toISOString(),
    });
    const ended = await cancel(sessionId, STAFF.agencyAdmin);
    expect(ended.status).toBe(200);
    expect(ended.body).toMatchObject({
      status: 'cancelled',
      version: 3,
      completedAt: now.toISOString(),
    });
    states.push((await statusOf(sessionId)).body.status as string);
    expect(states).toEqual(['pending', 'request_retrieved', 'cancelled']);
  });

  it('a session that has ended cannot be cancelled (409), and stays as it is', async () => {
    const cancelled = await opened();
    await cancel(cancelled.sessionId);
    const again = await cancel(cancelled.sessionId);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({
      code: 'VERIFICATION_SESSION_NOT_ACTIVE',
      details: { status: 'cancelled' },
    });
    const expired = await opened();
    later(300);
    const late = await cancel(expired.sessionId);
    expect(late.body.error.details).toEqual({ status: 'expired' });
    expect((await rowOf(expired.sessionId)).status).toBe('expired'); // lazily, by that attempt
  });

  it('another organisation’s session does not exist (404)', async () => {
    const { sessionId } = await opened();
    for (const email of [STAFF.shopAdmin, STAFF.bankAdmin]) {
      for (const res of [await statusOf(sessionId, email), await cancel(sessionId, email)]) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('VERIFICATION_SESSION_NOT_FOUND');
      }
    }
    expect((await statusOf(sessionId)).body.status).toBe('pending');
    expect((await statusOf(UNKNOWN)).status).toBe(404);
    expect((await statusOf('not-an-id')).status).toBe(400);
  });

  it('without a token: 401', async () => {
    expect((await request(t.app).post('/api/v1/verifier/sessions')).status).toBe(401);
    expect((await request(t.app).get(`/api/v1/verifier/sessions/${UNKNOWN}`)).status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
describe('limits, storage and logs', () => {
  it('both public addresses are rate limited together, per address of the caller', async () => {
    const limited = await authedTestApp({ VERIFICATION_RATE_LIMIT_MAX: '3' });
    const path = `/api/v1/verifications/${'C'.repeat(43)}`;
    const statuses = [];
    for (const method of ['get', 'post', 'get', 'get', 'post'] as const)
      statuses.push(
        (await request(limited.app)[method](`${path}/${method === 'get' ? 'request' : 'response'}`))
          .status,
      );
    // an answer without a body: invalid_request (400)
    expect(statuses).toEqual([404, 400, 404, 429, 429]);
    await limited.database.close();
  });

  it('without a database: 503', async () => {
    const bare = createApp(testConfig(), pino({ level: 'silent' }));
    const res = await request(bare).get(`/api/v1/verifications/${'C'.repeat(43)}/request`);
    expect(res.status).toBe(503);
  });

  it('logs ids, never the address, the nonce, the state, the request or a person', async () => {
    const { path, handle, sessionId, answerPath } = await opened();
    const jws = (await fetchRequest(path)).body as string;
    await fetchRequest(`${path}?x=1`);
    await request(t.app).get(`/api/v1/verifications/${handle}`);
    await request(t.app).get(`${path.toUpperCase().replace(handle.toUpperCase(), handle)}`);
    await request(t.app).post(answerPath).send({ vp_token: 'x' });
    await cancel(sessionId);
    const { payload } = await verified(jws);
    const text = logged.join('');
    for (const secret of [handle, payload.nonce, payload.state, jws, STAFF.agencyOfficer])
      expect(text).not.toContain(secret);
    expect(text).toContain('"url":"/api/v1/verifications/:handle/request"');
    expect(text).toContain(sessionId);
  });

  it('the log template covers every form of the address', () => {
    expect(verificationRouteTemplate('/api/v1/verifications/abc/request/')).toBe(
      '/api/v1/verifications/:handle/request',
    );
    expect(verificationRouteTemplate('/API/V1/verifications/abc/Response')).toBe(
      '/api/v1/verifications/:handle/response',
    );
    expect(verificationRouteTemplate('/api/v1/verifications/abc')).toBe(
      '/api/v1/verifications/:handle',
    );
    expect(verificationRouteTemplate('/api/v1/verifier/sessions/abc')).toBeNull();
  });

  it('the table has no column for holder data, and its rules hold', async () => {
    const columns = Object.keys(await rowOf((await opened()).sessionId)).sort();
    expect(columns).toEqual(
      [
        'id',
        'organisationId',
        'staffId',
        'templateId',
        'templateVersion',
        'requestHandleHash',
        'nonceHash',
        'state',
        'status',
        'version',
        'fetches',
        'createdAt',
        'expiresAt',
        'requestRetrievedAt',
        'responseReceivedAt',
        'completedAt',
        'outcomeReasonCode',
      ].sort(),
    );
    const { sessionId } = await opened();
    const bad = (values: Partial<typeof verificationSessions.$inferInsert>) =>
      dbError(
        t.database.db
          .update(verificationSessions)
          .set(values)
          .where(eq(verificationSessions.id, sessionId)),
      );
    expect(await bad({ status: 'request_retrieved' })).toContain('verification_sessions_retrieved');
    expect(await bad({ nonceHash: 'N'.repeat(43) })).toContain('verification_sessions_retrieved');
    expect(await bad({ status: 'cancelled' })).toContain('verification_sessions_completed');
    expect(await bad({ completedAt: now })).toContain('verification_sessions_completed');
    expect(await bad({ responseReceivedAt: now })).toContain('verification_sessions_response');
    expect(await bad({ outcomeReasonCode: 'access_denied' })).toContain(
      'verification_sessions_outcome',
    );
    expect(
      await bad({ status: 'declined' as never, completedAt: now, requestRetrievedAt: now }),
    ).toMatch(/verification_sessions_(retrieved|outcome)/);
    expect(await bad({ status: 'request_fetched' as never })).toContain(
      'verification_sessions_status',
    );
    expect(await bad({ version: 0 })).toMatch(/check constraint/);
    expect(await bad({ outcomeReasonCode: 'Free text!' })).toMatch(/check constraint/);
    expect(await bad({ fetches: 4 })).toMatch(/check constraint/);
    expect(await bad({ expiresAt: new Date(0) })).toMatch(/check constraint/);
    expect(await bad({ organisationId: 'employer-a' })).toContain('may not verify credentials');
  });
});
