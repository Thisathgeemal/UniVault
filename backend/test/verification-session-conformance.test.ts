/**
 * Conformance of session creation and the request_uri (Sprint 3 audit; docs/api/verification-sessions-api.md §4.1,
 * "Request object fields" and "Endpoint mapping"). One file for every item of the audit:
 *
 *   - the request object of a REAL created session against OpenID4VP 1.0 (§5, §5.1, §5.8, §5.9.3, §5.10.1, §6, §8.2,
 *     §12) and RFC 9101 (header and media type)
 *   - 1,000 sessions: session ids, handles, states and nonces all distinct, with the right length and alphabet
 *   - unknown, expired, cancelled, completed and used-up request_uris answer exactly alike
 *   - rate limit, Cache-Control: no-store, Content-Type
 *   - creation refusals: no token, an issuer-portal token, a template not enabled, an organisation that may not
 *     verify, no verifier key, bad input; nothing is created by any of them
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findTemplate, toDcqlQuery } from '@univault/claims-validation/templates';
import { verifyEs256Jwt, type EcPublicJwk } from '@univault/crypto-core/node';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  organisations,
  organisationTemplates,
  verificationSessions,
  verifierKeys,
} from '../src/db/schema.js';
import { createKeyStore } from '../src/keys/key-store.js';
import { REQUEST_OBJECT_MEDIA_TYPE } from '../src/routes/verifications.routes.js';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import {
  REQUEST_OBJECT_TYP,
  SELF_ISSUED_AUDIENCE,
  VERIFIER_ATTESTATION_TYP,
} from '../src/services/request-object.js';
import { MAX_REQUEST_FETCHES } from '../src/services/verification-sessions.service.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';

const BASE = 'https://univault.example';
const PASSPHRASE = 'session-conformance-passphrase';
const NOW = new Date('2026-12-03T08:00:00.400Z');
const TTL_SECONDS = 300;
const EMPLOYMENT = 'employment-verification';
const CLIENT_ID = `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`;
/** 32 random bytes in base64url without padding: 256 bits. */
const SECRET_256 = /^[A-Za-z0-9_-]{43}$/;
/** gen_random_uuid(): a version 4 UUID (122 random bits). */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let t: AuthedTestApp;
let keysDir: string;
let now = NOW;
const tokens = new Map<string, string>();

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-conformance-'));
  t = await authedTestApp(
    {
      PUBLIC_BASE_URL: BASE,
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      VERIFICATION_RATE_LIMIT_MAX: '100000',
      VERIFICATION_SESSION_TTL_SECONDS: String(TTL_SECONDS),
    },
    undefined,
    { now: () => now },
  );
  const store = createKeyStore({
    db: t.database.db,
    source: 'file',
    keysDir,
    passphrase: PASSPHRASE,
  });
  const keys = createVerifierKeysService(t.database.db, { keyStore: store });
  for (const id of await keys.verifiersWithoutActiveKey()) await keys.generateForVerifier(id);
  await keys.generateForPlatform();
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});
beforeEach(() => {
  now = NOW;
});

const bearer = async (email: string, app: AuthedTestApp = t) => {
  const key = `${email}:${app === t ? 'main' : 'other'}`;
  if (!tokens.has(key) || app !== t) tokens.set(key, await app.tokenFor(email, 'verifier'));
  return { Authorization: `Bearer ${tokens.get(key)!}` };
};
const create = async (
  body: unknown = { templateId: EMPLOYMENT },
  email: string = STAFF.agencyOfficer,
) =>
  request(t.app)
    .post('/api/v1/verifier/sessions')
    .set(await bearer(email))
    .send(body as object);
interface Created {
  sessionId: string;
  qrContent: string;
  expiresAt: string;
}
async function opened(email: string = STAFF.agencyOfficer) {
  const res = await create({ templateId: EMPLOYMENT }, email);
  expect(res.status).toBe(201);
  const created = res.body as Created;
  const qr = new URL(created.qrContent);
  const requestUri = new URL(qr.searchParams.get('request_uri')!);
  return {
    ...created,
    qrClientId: qr.searchParams.get('client_id')!,
    path: requestUri.pathname,
    handle: requestUri.pathname.split('/')[4]!,
  };
}
const fetchRequest = (path: string, app = t.app) =>
  request(app)
    .get(path)
    .buffer(true)
    .parse((res, done) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => done(null, text));
    });
const decode = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
const sessionCount = async () => (await t.database.db.select().from(verificationSessions)).length;

// ---------------------------------------------------------------------------
describe('the request object of a real session (OpenID4VP 1.0, RFC 9101)', () => {
  async function fetched() {
    const session = await opened();
    const res = await fetchRequest(session.path);
    expect(res.status).toBe(200);
    const jws = res.body as string;
    const [header, payload] = jws.split('.').map((part, i) => (i < 2 ? decode(part) : null));
    return { session, res, jws, header: header!, payload: payload! };
  }

  it('response: 200, Content-Type application/oauth-authz-req+jwt (RFC 9101 §10.2, OpenID4VP §5.10.1), Cache-Control no-store; a compact JWS', async () => {
    const { res, jws } = await fetched();
    expect(REQUEST_OBJECT_MEDIA_TYPE).toBe('application/oauth-authz-req+jwt');
    expect(res.headers['content-type']).toBe('application/oauth-authz-req+jwt');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(jws.split('.')).toHaveLength(3);
  });

  it('header: typ oauth-authz-req+jwt (§5, RFC 9101 §10.8), alg ES256, kid = the verifier’s ACTIVE key, jwt = the platform’s attestation (§12)', async () => {
    const { header } = await fetched();
    expect(Object.keys(header).sort()).toEqual(['alg', 'jwt', 'kid', 'typ']);
    expect(header.typ).toBe(REQUEST_OBJECT_TYP);
    expect(header.alg).toBe('ES256');
    const [active] = await t.database.db
      .select({ kid: verifierKeys.kid })
      .from(verifierKeys)
      .where(and(eq(verifierKeys.organisationId, 'agency-a'), eq(verifierKeys.status, 'active')));
    expect(header.kid).toBe(active!.kid);
    expect(decode((header.jwt as string).split('.')[0]!)).toMatchObject({
      typ: VERIFIER_ATTESTATION_TYP,
      alg: 'ES256',
    });
  });

  it('signature chain: the attestation verifies with the platform’s published key, the request with the key in its cnf (§5.9.3, §12)', async () => {
    const { jws, header } = await fetched();
    const platform = await request(t.app).get('/.well-known/univault-platform');
    expect(platform.status).toBe(200);
    const attestation = verifyEs256Jwt(
      header.jwt as string,
      platform.body.jwks.keys as EcPublicJwk[],
      VERIFIER_ATTESTATION_TYP,
    );
    expect(attestation.valid).toBe(true);
    if (!attestation.valid) return;
    const { jwk } = attestation.payload.cnf as { jwk: EcPublicJwk };
    expect(verifyEs256Jwt(jws, [jwk], REQUEST_OBJECT_TYP).valid).toBe(true);
    // a changed payload breaks it
    const [h, , s] = jws.split('.');
    const forged = `${h}.${Buffer.from(JSON.stringify({ nonce: 'x' })).toString('base64url')}.${s}`;
    expect(verifyEs256Jwt(forged, [jwk], REQUEST_OBJECT_TYP).valid).toBe(false);
  });

  it('claims: response_type vp_token (§5), response_mode direct_post (§8.2), response_uri (§8.2), dcql_query (§5.1, §6)', async () => {
    const { payload, session } = await fetched();
    expect(payload.response_type).toBe('vp_token');
    expect(payload.response_mode).toBe('direct_post');
    expect(payload.response_uri).toBe(`${BASE}/api/v1/verifications/${session.handle}/response`);
    expect(payload).not.toHaveProperty('redirect_uri'); // direct_post: response_uri only (§8.2)
    expect(payload.dcql_query).toEqual(
      JSON.parse(JSON.stringify(toDcqlQuery(findTemplate(EMPLOYMENT)!))),
    );
  });

  it('client_id: verifier_attestation prefix (§5.9.3), identical to the QR code’s (§5.10.1), the attestation’s sub without the prefix (§12)', async () => {
    const { payload, session, header } = await fetched();
    expect(payload.client_id).toBe(CLIENT_ID);
    expect(payload.client_id).toBe(session.qrClientId);
    const attestation = decode((header.jwt as string).split('.')[1]!);
    expect(attestation.sub).toBe(CLIENT_ID.replace(/^verifier_attestation:/, ''));
    expect(attestation.redirect_uris).toEqual([payload.response_uri]);
  });

  it('nonce and state: 256 bits each (§5, §14.1 / §14.3.2); the nonce is stored as a hash only, the state as issued', async () => {
    const { payload, session } = await fetched();
    expect(payload.nonce).toMatch(SECRET_256);
    expect(payload.state).toMatch(SECRET_256);
    expect(Buffer.from(payload.nonce as string, 'base64url')).toHaveLength(32);
    expect(Buffer.from(payload.state as string, 'base64url')).toHaveLength(32);
    const [row] = await t.database.db
      .select()
      .from(verificationSessions)
      .where(eq(verificationSessions.id, session.sessionId));
    expect(row!.nonceHash).toBe(hashBase64Url(payload.nonce as string));
    expect(row!.state).toBe(payload.state);
  });

  it('iat = now, exp = the session’s end (whole seconds), aud = https://self-issued.me/v2 (§5.8: static wallet metadata)', async () => {
    const { payload, session } = await fetched();
    expect(payload.iat).toBe(Math.floor(NOW.getTime() / 1000));
    expect(payload.exp).toBe(Date.parse(session.expiresAt) / 1000);
    expect(payload.exp).toBe(Math.floor(NOW.getTime() / 1000) + TTL_SECONDS);
    expect(payload.aud).toBe(SELF_ISSUED_AUDIENCE);
    expect(SELF_ISSUED_AUDIENCE).toBe('https://self-issued.me/v2');
  });

  it('nothing else: exactly these claims (plus client_metadata §5.1 and the univault_purpose extension, Decision 046)', async () => {
    const { payload } = await fetched();
    expect(Object.keys(payload).sort()).toEqual(
      [
        'aud',
        'client_id',
        'client_metadata',
        'dcql_query',
        'exp',
        'iat',
        'nonce',
        'response_mode',
        'response_type',
        'response_uri',
        'state',
        'univault_purpose',
      ].sort(),
    );
  });
});

// ---------------------------------------------------------------------------
describe('1,000 sessions', () => {
  it('session ids, request_uri handles, states and nonces: all distinct, right length and alphabet; the handle is not the session id', async () => {
    const N = 1000;
    const ids = new Set<string>();
    const handles = new Set<string>();
    const states = new Set<string>();
    const nonces = new Set<string>();
    const auth = await bearer(STAFF.agencyOfficer);
    for (let start = 0; start < N; start += 50) {
      const batch = await Promise.all(
        Array.from({ length: Math.min(50, N - start) }, async () => {
          const res = await request(t.app)
            .post('/api/v1/verifier/sessions')
            .set(auth)
            .send({ templateId: EMPLOYMENT });
          expect(res.status).toBe(201);
          const created = res.body as Created;
          const path = new URL(new URL(created.qrContent).searchParams.get('request_uri')!)
            .pathname;
          const fetched = await fetchRequest(path);
          expect(fetched.status).toBe(200);
          const payload = decode((fetched.body as string).split('.')[1]!);
          return {
            id: created.sessionId,
            handle: path.split('/')[4]!,
            state: payload.state as string,
            nonce: payload.nonce as string,
          };
        }),
      );
      for (const { id, handle, state, nonce } of batch) {
        expect(id).toMatch(UUID_V4);
        expect(handle).toMatch(SECRET_256);
        expect(state).toMatch(SECRET_256);
        expect(nonce).toMatch(SECRET_256);
        expect(handle).not.toContain(id);
        ids.add(id);
        handles.add(handle);
        states.add(state);
        nonces.add(nonce);
      }
    }
    expect([ids.size, handles.size, states.size, nonces.size]).toEqual([N, N, N, N]);
    // no value is used twice across kinds either
    expect(new Set([...handles, ...states, ...nonces]).size).toBe(3 * N);
  }, 240_000);
});

// ---------------------------------------------------------------------------
describe('a request_uri that is not available answers exactly alike', () => {
  /** Everything but the per-request correlation id, which is new for every response and says nothing of the case. */
  const comparable = (res: request.Response) => ({
    status: res.status,
    body: (() => {
      const { error } = JSON.parse(res.body as string) as { error: Record<string, unknown> };
      expect(error.requestId).toMatch(/^[0-9a-f-]{36}$/);
      const { requestId: _fresh, ...rest } = error;
      return rest;
    })(),
    contentType: res.headers['content-type'],
    cacheControl: res.headers['cache-control'],
  });
  const answer = (path: string, form: Record<string, string>) =>
    request(t.app)
      .post(path.replace(/request$/, 'response'))
      .type('form')
      .send(form);

  it('unknown, expired, cancelled, completed and used up: the same 404 and the same body, no-store', async () => {
    const unknown = await fetchRequest(`/api/v1/verifications/${'Q'.repeat(43)}/request`);

    const expiring = await opened();
    now = new Date(NOW.getTime() + (TTL_SECONDS + 1) * 1000);
    const expired = await fetchRequest(expiring.path);
    now = NOW;

    const cancelling = await opened();
    const cancelled = await request(t.app)
      .post(`/api/v1/verifier/sessions/${cancelling.sessionId}/cancel`)
      .set(await bearer(STAFF.agencyOfficer));
    expect(cancelled.status).toBe(200);
    const afterCancel = await fetchRequest(cancelling.path);

    // completed: the wallet answered (here: declined), the session is final
    const completing = await opened();
    const first = await fetchRequest(completing.path);
    const { state } = decode((first.body as string).split('.')[1]!);
    expect(
      (await answer(completing.path, { error: 'access_denied', state: state as string })).status,
    ).toBe(200);
    const afterAnswer = await fetchRequest(completing.path);

    const usingUp = await opened();
    for (let i = 0; i < MAX_REQUEST_FETCHES; i += 1)
      expect((await fetchRequest(usingUp.path)).status).toBe(200);
    const usedUp = await fetchRequest(usingUp.path);

    const reference = comparable(unknown);
    expect(reference.status).toBe(404);
    expect(reference.body).toEqual({
      code: 'VERIFICATION_REQUEST_NOT_AVAILABLE',
      message: 'This request is not available',
    });
    expect(reference.cacheControl).toBe('no-store');
    for (const res of [expired, afterCancel, afterAnswer, usedUp])
      expect(comparable(res)).toEqual(reference);
  });

  it('a malformed address (not 43 base64url characters) is 400, not 404: it could never be a request', async () => {
    const res = await fetchRequest('/api/v1/verifications/not-a-handle/request');
    expect(res.status).toBe(400);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).not.toContain('not-a-handle');
  });
});

// ---------------------------------------------------------------------------
describe('rate limit of the request_uri', () => {
  it('per caller address: the request after the limit is 429 RATE_LIMITED with RateLimit headers', async () => {
    const limited = await authedTestApp({ VERIFICATION_RATE_LIMIT_MAX: '2' });
    const path = `/api/v1/verifications/${'R'.repeat(43)}/request`;
    const statuses: number[] = [];
    let last: request.Response | undefined;
    for (let i = 0; i < 3; i += 1) {
      last = await fetchRequest(path, limited.app);
      statuses.push(last.status);
    }
    expect(statuses).toEqual([404, 404, 429]);
    expect(JSON.parse(last!.body as string).error.code).toBe('RATE_LIMITED');
    expect(last!.headers.ratelimit ?? last!.headers['ratelimit-policy']).toBeDefined();
    expect(last!.headers['cache-control']).toBe('no-store');
    await limited.database.close();
  });
});

// ---------------------------------------------------------------------------
describe('creation refusals: nothing is created', () => {
  it('no token: 401', async () => {
    const before = await sessionCount();
    const res = await request(t.app)
      .post('/api/v1/verifier/sessions')
      .send({ templateId: EMPLOYMENT });
    expect([res.status, res.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(await sessionCount()).toBe(before);
  });

  it('a token of the ISSUER portal (another audience): 401', async () => {
    const before = await sessionCount();
    const issuerToken = await t.tokenFor(STAFF.employerAdmin, 'issuer');
    const res = await request(t.app)
      .post('/api/v1/verifier/sessions')
      .set('Authorization', `Bearer ${issuerToken}`)
      .send({ templateId: EMPLOYMENT });
    expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_TOKEN']);
    expect(await sessionCount()).toBe(before);
  });

  it('a template not enabled for the organisation: 403 TEMPLATE_NOT_ENABLED; an unknown one: 404 TEMPLATE_NOT_FOUND', async () => {
    const before = await sessionCount();
    const setEnabled = (enabled: boolean) =>
      t.database.db
        .update(organisationTemplates)
        .set({ enabled })
        .where(
          and(
            eq(organisationTemplates.organisationId, 'agency-a'),
            eq(organisationTemplates.templateId, EMPLOYMENT),
          ),
        );
    await setEnabled(false);
    try {
      const disabled = await create();
      expect([disabled.status, disabled.body.error.code]).toEqual([403, 'TEMPLATE_NOT_ENABLED']);
    } finally {
      await setEnabled(true);
    }
    const unknown = await create({ templateId: 'no-such-template' });
    expect([unknown.status, unknown.body.error.code]).toEqual([404, 'TEMPLATE_NOT_FOUND']);
    expect(await sessionCount()).toBe(before);
  });

  it('an organisation that may not verify any more (can_verify false): its verifier token no longer works (401)', async () => {
    // bank-a issues and verifies (an organisation must keep one capability: a CHECK)
    const before = await sessionCount();
    const auth = await bearer(STAFF.bankVerifierOfficer);
    const setVerify = (canVerify: boolean) =>
      t.database.db.update(organisations).set({ canVerify }).where(eq(organisations.id, 'bank-a'));
    await setVerify(false);
    try {
      const res = await request(t.app)
        .post('/api/v1/verifier/sessions')
        .set(auth)
        .send({ templateId: EMPLOYMENT });
      expect([res.status, res.body.error.code]).toEqual([401, 'INVALID_TOKEN']);
    } finally {
      await setVerify(true);
    }
    expect(await sessionCount()).toBe(before);
  });

  it('no verifier key: 503 ISSUER_KEY_UNAVAILABLE at once, not at the holder’s phone', async () => {
    const none = await authedTestApp({ PUBLIC_BASE_URL: BASE });
    const res = await request(none.app)
      .post('/api/v1/verifier/sessions')
      .set(await bearer(STAFF.agencyAdmin, none))
      .send({ templateId: EMPLOYMENT });
    expect([res.status, res.body.error.code]).toEqual([503, 'ISSUER_KEY_UNAVAILABLE']);
    expect(await none.database.db.select().from(verificationSessions)).toEqual([]);
    await none.database.close();
  });

  it('bad input (no body at all): 400 VALIDATION_ERROR', async () => {
    const before = await sessionCount();
    const res = await request(t.app)
      .post('/api/v1/verifier/sessions')
      .set(await bearer(STAFF.agencyOfficer));
    expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    expect(await sessionCount()).toBe(before);
  });

  it.each([
    ['no templateId', {}],
    ['a number', { templateId: 7 }],
    ['an empty string', { templateId: '' }],
    ['61 characters', { templateId: 'a'.repeat(61) }],
    ['an extra member (organisation)', { templateId: EMPLOYMENT, organisationId: 'bank-a' }],
    ['claims of its own', { templateId: EMPLOYMENT, nonce: 'mine', state: 'mine' }],
  ])('bad input (%s): 400 VALIDATION_ERROR', async (_label, body) => {
    const before = await sessionCount();
    const res = await create(body);
    expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    expect(await sessionCount()).toBe(before);
  });
});
