/**
 * OpenID4VCI 1.0 wallet endpoints: metadata, token, nonce, credential (docs/api/openid4vci-api.md).
 *
 * The clock is the real time plus `offset`, so staff tokens (real time) stay valid while a test
 * moves the issuance clock. Every code, token, nonce, proof and SD-JWT seen by a test is collected,
 * and the last tests search the logs and the database for them.
 */
import {
  generateKeyPairSync,
  randomUUID,
  sign,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  computeEcJwkThumbprint,
  verifySdJwt,
  type IssuerPublicJwk,
} from '@univault/crypto-core/node';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  credentialOffers,
  credentialRecords,
  credentialStatusEvents,
  holders,
  issuanceAccessTokens,
  issuanceNonces,
} from '../src/db/schema.js';
import { KeyStoreError, type KeyStore } from '../src/keys/key-store.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import { PRE_AUTHORIZED_CODE_GRANT } from '../src/services/credential-offers.service.js';
import { createOpenId4VciService } from '../src/services/openid4vci.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger, testApp, testConfig } from './helpers.js';

const BASE_URL = 'http://192.168.1.20:4000';
const EMPLOYER = `${BASE_URL}/api/v1/issuers/employer-a`;
const BANK = `${BASE_URL}/api/v1/issuers/bank-a`;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const CONFIG = {
  ISSUER_KEY_PASSPHRASE: 'test-key-passphrase-123',
  PUBLIC_BASE_URL: BASE_URL,
  JWT_SECRET: 'test-jwt-secret-that-is-long-enough-123456',
  ISSUANCE_RATE_LIMIT_MAX: '100000',
};
const EMPLOYEE_CLAIMS = (
  JSON.parse(
    readFileSync(new URL('./fixtures/seed-data/employees.json', import.meta.url), 'utf8'),
  ) as { records: { claims: Record<string, unknown> }[] }
).records[0]!.claims;

let keysDir: string;
let t: AuthedTestApp;
let logs: () => Record<string, unknown>[];
let tokens: Record<'employerOfficer' | 'employerAdmin' | 'bankAdmin', string>;

/** Moves the server's clock. */
let offset = 0;
const now = () => new Date(Date.now() + offset);
const nowSeconds = () => Math.floor(now().getTime() / 1000);
afterEach(() => {
  offset = 0;
});

/** Every secret a test saw. */
const secrets = new Set<string>();
const remember = <T extends string>(value: T): T => {
  secrets.add(value);
  return value;
};

const staffPost = (path: string, token: string, body: object = {}) =>
  request(t.app).post(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
const staffGet = (path: string, token: string) =>
  request(t.app).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`);

let counter = 0;
/** A new employee with a pending Employment credential. */
async function newCredential(): Promise<string> {
  counter += 1;
  const holder = await staffPost('/holders', tokens.employerOfficer, {
    claims: { ...EMPLOYEE_CLAIMS, employee_id: `STC-8${String(counter).padStart(4, '0')}` },
  });
  expect(holder.status).toBe(201);
  const credential = await staffPost('/credentials', tokens.employerOfficer, {
    holderId: holder.body.id,
  });
  expect(credential.status).toBe(201);
  return credential.body.id as string;
}

async function newOffer(credentialId: string, token = tokens.employerOfficer) {
  const res = await staffPost('/credential-offers', token, { credentialId });
  expect(res.status).toBe(201);
  const offer = res.body.credentialOffer;
  return {
    credentialId,
    offerId: res.body.offerId as string,
    issuer: offer.credential_issuer as string,
    code: remember(offer.grants[PRE_AUTHORIZED_CODE_GRANT]['pre-authorized_code'] as string),
  };
}
const freshOffer = async () => newOffer(await newCredential());

const path = (url: string) => url.slice(BASE_URL.length);

function tokenRequest(form: Record<string, string>, issuer = EMPLOYER) {
  return request(t.app)
    .post(`${path(issuer)}/token`)
    .type('form')
    .send(form);
}
const codeForm = (code: string) => ({
  grant_type: PRE_AUTHORIZED_CODE_GRANT,
  'pre-authorized_code': code,
});
async function redeem(code: string, issuer = EMPLOYER): Promise<string> {
  const res = await tokenRequest(codeForm(code), issuer);
  expect(res.status, res.text).toBe(200);
  return remember(res.body.access_token as string);
}
async function freshToken() {
  const offer = await freshOffer();
  return { ...offer, token: await redeem(offer.code) };
}

async function nonce(issuer = EMPLOYER): Promise<string> {
  const res = await request(t.app).post(`${path(issuer)}/nonce`);
  expect(res.status).toBe(200);
  return remember(res.body.c_nonce as string);
}

interface HolderKey {
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
  privateKey: KeyObject;
}
function holderKey(): HolderKey {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    publicJwk: publicKey.export({ format: 'jwk' }),
    privateJwk: privateKey.export({ format: 'jwk' }),
    privateKey,
  };
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
/** A signed JWS over exactly this header and payload (`payload` may be a raw string). */
function jws(header: object, payload: unknown, key: KeyObject): string {
  const body =
    typeof payload === 'string' ? Buffer.from(payload).toString('base64url') : encode(payload);
  const input = `${encode(header)}.${body}`;
  const signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return remember(`${input}.${signature.toString('base64url')}`);
}
function proof(
  key: HolderKey,
  cNonce: string,
  change: { header?: object; payload?: object; signWith?: KeyObject } = {},
): string {
  return jws(
    { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: key.publicJwk, ...change.header },
    { aud: EMPLOYER, iat: nowSeconds(), nonce: cNonce, ...change.payload },
    change.signWith ?? key.privateKey,
  );
}

function credentialRequest(token: string | null, body: unknown, issuer = EMPLOYER, app = t.app) {
  const req = request(app).post(`${path(issuer)}/credential`);
  if (token !== null) req.set('Authorization', `Bearer ${token}`);
  return req.send(body as object);
}
const requestBody = (jwt: string, configuration = 'EmploymentCredential') => ({
  credential_configuration_id: configuration,
  proofs: { jwt: [jwt] },
});
/** The normal request with a fresh nonce and key. */
async function collect(token: string) {
  const key = holderKey();
  const res = await credentialRequest(token, requestBody(proof(key, await nonce())));
  if (res.status === 200) remember(res.body.credentials[0].credential as string);
  return { key, res };
}

const offerRow = async (offerId: string) =>
  (await t.database.db.select().from(credentialOffers).where(eq(credentialOffers.id, offerId)))[0]!;
const credentialRow = async (id: string) =>
  (await t.database.db.select().from(credentialRecords).where(eq(credentialRecords.id, id)))[0]!;

function expectOAuthError(res: request.Response, status: number, error: string) {
  expect({ status: res.status, error: res.body.error }).toEqual({ status, error });
  expect(Object.keys(res.body).sort()).toEqual(['error', 'error_description']);
  expect(res.body.error_description).toMatch(/^[\x20-\x21\x23-\x5b\x5d-\x7e]+$/); // RFC 6749 §5.2
  expect(res.headers['cache-control']).toBe('no-store');
}

/** A second app on the same database (other configuration, key store or logger). */
function secondApp(overrides: Record<string, string>, deps: { keyStore?: KeyStore } = {}) {
  const config = testConfig({ ...CONFIG, ISSUER_KEYS_DIR: keysDir, ...overrides });
  const captured = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
  return {
    app: createApp(config, captured.logger, { database: t.database, now, ...deps }),
    lines: captured.lines,
  };
}

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-oid4vci-'));
  const captured = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
  logs = captured.lines;
  t = await authedTestApp({ ...CONFIG, ISSUER_KEYS_DIR: keysDir }, captured.logger, { now });
  tokens = {
    employerOfficer: await t.tokenFor(STAFF.employerOfficer),
    employerAdmin: await t.tokenFor(STAFF.employerAdmin),
    bankAdmin: await t.tokenFor(STAFF.bankAdmin),
  };
  expect((await staffPost('/issuers/employer-a/keys', tokens.employerAdmin)).status).toBe(201);
  expect((await staffPost('/issuers/bank-a/keys', tokens.bankAdmin)).status).toBe(201);
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------
describe('metadata', () => {
  const wellKnown = (name: string, issuer: string) =>
    request(t.app).get(`/.well-known/${name}${path(issuer)}`);

  it.each([
    ['employer-a', EMPLOYER, 'EmploymentCredential', 'Employment credential'],
    ['bank-a', BANK, 'KYCCredential', 'KYC credential'],
  ] as const)('issuer metadata of %s', async (issuerId, issuer, type, title) => {
    const res = await wellKnown('openid-credential-issuer', issuer);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    const body = res.body;
    expect(Object.keys(body).sort()).toEqual([
      'credential_configurations_supported',
      'credential_endpoint',
      'credential_issuer',
      'display',
      'nonce_endpoint',
    ]); // no authorization_servers: the issuer is its own (§12.2.4)
    expect(body.credential_issuer).toBe(issuer);
    expect(body.credential_endpoint).toBe(`${issuer}/credential`);
    expect(body.nonce_endpoint).toBe(`${issuer}/nonce`);
    const { issuers } = (await request(t.app).get('/api/v1/issuers')).body;
    const name = issuers.find((i: { id: string }) => i.id === issuerId).name;
    expect(body.display).toEqual([{ name, locale: 'en' }]);

    expect(Object.keys(body.credential_configurations_supported)).toEqual([type]);
    const { credential_metadata, ...configuration } =
      body.credential_configurations_supported[type];
    const schemas = loadCredentialSchemas();
    expect(configuration).toEqual({
      format: 'dc+sd-jwt',
      scope: type,
      vct: schemas.metadata(type).vct,
      cryptographic_binding_methods_supported: ['jwk'],
      credential_signing_alg_values_supported: ['RS256'],
      proof_types_supported: { jwt: { proof_signing_alg_values_supported: ['ES256'] } },
    });
    expect(credential_metadata.display).toEqual([
      { name: title, locale: 'en' },
      { name: expect.stringMatching(/[඀-෿]/), locale: 'si' },
    ]);
    // Every claim of the schema once, required ones mandatory, with a name in both languages
    const { fields } = schemas.describe(type);
    expect(
      credential_metadata.claims.map((c: { path: string[]; mandatory: boolean }) => [
        c.path,
        c.mandatory,
      ]),
    ).toEqual(fields.map((f) => [[f.name], f.required]));
    for (const claim of credential_metadata.claims) {
      expect(Object.keys(claim).sort()).toEqual(['display', 'mandatory', 'path']);
      expect(claim.display).toEqual([
        { name: expect.not.stringMatching(/_/), locale: 'en' },
        { name: expect.stringMatching(/[඀-෿]/), locale: 'si' },
      ]);
    }
    expect(res.text).not.toContain(String(EMPLOYEE_CLAIMS.full_name)); // no values
  });

  it('every schema claim has a display name, and there are no others', () => {
    const schemas = loadCredentialSchemas();
    for (const type of ['EmploymentCredential', 'KYCCredential'] as const) {
      expect(Object.keys(schemas.metadata(type).display.claims).sort()).toEqual(
        schemas
          .describe(type)
          .fields.map((f) => f.name)
          .sort(),
      );
    }
  });

  it('authorization server metadata: the issuer is its own server, anonymous access', async () => {
    for (const [issuer, type] of [
      [EMPLOYER, 'EmploymentCredential'],
      [BANK, 'KYCCredential'],
    ] as const) {
      const res = await wellKnown('oauth-authorization-server', issuer);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=300');
      expect(res.body).toEqual({
        issuer,
        token_endpoint: `${issuer}/token`,
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: [type],
        grant_types_supported: [PRE_AUTHORIZED_CODE_GRANT],
        'pre-authorized_grant_anonymous_access_supported': true,
      });
    }
  });

  it("jwt-vc-issuer points to the issuer's own JWKS", async () => {
    for (const issuer of [EMPLOYER, BANK]) {
      const res = await wellKnown('jwt-vc-issuer', issuer);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=300');
      expect(Object.keys(res.body).sort()).toEqual(['issuer', 'jwks_uri']);
      expect(res.body.issuer).toBe(issuer);
      const jwks = await request(t.app).get(path(res.body.jwks_uri));
      const active = await t.database.db.query.issuerKeys.findMany({
        where: (k, { eq: is }) => is(k.issuerId, issuer.split('/').at(-1)!),
      });
      expect(jwks.body.keys.map((k: IssuerPublicJwk) => k.kid)).toEqual(active.map((k) => k.kid));
    }
  });

  it('offers, metadata and the credential use the same identifier', async () => {
    const offer = await freshOffer();
    const meta = await wellKnown('openid-credential-issuer', offer.issuer);
    expect(meta.body.credential_issuer).toBe(offer.issuer);
    const { res } = await collect(await redeem(offer.code));
    const payload = JSON.parse(
      Buffer.from(res.body.credentials[0].credential.split('.')[1], 'base64url').toString(),
    );
    expect(payload.iss).toBe(offer.issuer);
  });

  it.each(['openid-credential-issuer', 'oauth-authorization-server', 'jwt-vc-issuer'])(
    '%s: unknown issuer 404, malformed id 400, nothing at the host root',
    async (name) => {
      const unknown = await wellKnown(name, `${BASE_URL}/api/v1/issuers/nobody`);
      expect(unknown.status).toBe(404);
      expect(unknown.body.error.code).toBe('ISSUER_NOT_FOUND');
      expect((await wellKnown(name, `${BASE_URL}/api/v1/issuers/A_B`)).status).toBe(400);
      expect((await request(t.app).get(`/.well-known/${name}`)).status).toBe(404);
    },
  );

  it('answers 503 without a database', async () => {
    const app = testApp();
    const meta = await request(app).get(`/.well-known/openid-credential-issuer${path(EMPLOYER)}`);
    expect(meta.status).toBe(503);
    const token = await request(app)
      .post(`${path(EMPLOYER)}/token`)
      .type('form')
      .send({});
    expectOAuthError(token, 503, 'temporarily_unavailable');
  });
});

// ---------------------------------------------------------------------------------------------
describe('token endpoint', () => {
  it('exchanges the code for an opaque token; only hashes are stored', async () => {
    const { code, offerId } = await freshOffer();
    const res = await tokenRequest(codeForm(code));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.body).toEqual({
      access_token: expect.stringMatching(SECRET),
      token_type: 'Bearer',
      expires_in: 300,
      scope: 'EmploymentCredential',
    });
    remember(res.body.access_token);
    const [row] = await t.database.db
      .select()
      .from(issuanceAccessTokens)
      .where(eq(issuanceAccessTokens.offerId, offerId));
    expect(row!.tokenHash).toMatch(SECRET);
    expect(row!.tokenHash).not.toBe(res.body.access_token);
    expect(row!.expiresAt.getTime() - row!.createdAt.getTime()).toBe(300_000);
    expect(row!.usedAt).toBeNull();
    const offer = await offerRow(offerId);
    expect(offer.codeRedeemedAt).not.toBeNull();
    expect(offer.redeemedAt).toBeNull(); // the credential has not been collected yet
  });

  it('refuses a reused code (counted, logged with ids only)', async () => {
    const { code, offerId, credentialId } = await freshOffer();
    await redeem(code);
    expectOAuthError(await tokenRequest(codeForm(code)), 400, 'invalid_grant');
    expect((await offerRow(offerId)).failedAttempts).toBe(1);
    expect(
      logs().find((l) => l.msg === 'Pre-authorised code refused' && l.offerId === offerId),
    ).toMatchObject({ credentialId, issuerId: 'employer-a', reason: 'code_already_used' });
  });

  it('of concurrent requests with one code exactly one succeeds', async () => {
    const { code, offerId } = await freshOffer();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => tokenRequest(codeForm(code))),
    );
    const ok = results.filter((r) => r.status === 200);
    expect(ok).toHaveLength(1);
    remember(ok[0]!.body.access_token);
    for (const r of results.filter((x) => x !== ok[0])) expectOAuthError(r, 400, 'invalid_grant');
    const rows = await t.database.db
      .select()
      .from(issuanceAccessTokens)
      .where(eq(issuanceAccessTokens.offerId, offerId));
    expect(rows).toHaveLength(1);
  });

  it('refuses an expired code (exactly at its expiry)', async () => {
    const { code, offerId } = await freshOffer();
    const { expiresAt } = await offerRow(offerId);
    offset = expiresAt.getTime() - Date.now();
    expectOAuthError(await tokenRequest(codeForm(code)), 400, 'invalid_grant');
  });

  it('refuses a cancelled, a replaced and a revoked offer, and a reissued credential', async () => {
    const cancelled = await freshOffer();
    await staffPost(`/credential-offers/${cancelled.offerId}/cancel`, tokens.employerOfficer);
    const replaced = await freshOffer();
    await newOffer(replaced.credentialId);
    const revoked = await freshOffer();
    const revoke = await staffPost(
      `/credentials/${revoked.credentialId}/revoke`,
      tokens.employerAdmin,
      { reason: 'issued_in_error' },
    );
    expect(revoke.status).toBe(200);
    for (const { code, offerId } of [cancelled, replaced, revoked]) {
      expectOAuthError(await tokenRequest(codeForm(code)), 400, 'invalid_grant');
      expect((await offerRow(offerId)).codeRedeemedAt).toBeNull();
    }
  });

  it('refuses a credential that is not pending even if its offer still looks active', async () => {
    const { code, credentialId, offerId } = await freshOffer();
    await t.database.db
      .update(credentialRecords)
      .set({ status: 'revoked', revokedAt: now(), revocationReason: 'other' })
      .where(eq(credentialRecords.id, credentialId));
    expect((await offerRow(offerId)).invalidatedAt).toBeNull();
    expectOAuthError(await tokenRequest(codeForm(code)), 400, 'invalid_grant');
  });

  it('refuses a credential past its own expiry', async () => {
    const { code, credentialId } = await freshOffer();
    await t.database.db
      .update(credentialRecords)
      .set({ createdAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() - 1000) })
      .where(eq(credentialRecords.id, credentialId));
    expectOAuthError(await tokenRequest(codeForm(code)), 400, 'invalid_grant');
  });

  it("refuses the code at another issuer's endpoint and keeps it usable", async () => {
    const { code, offerId } = await freshOffer();
    expectOAuthError(await tokenRequest(codeForm(code), BANK), 400, 'invalid_grant');
    expectOAuthError(
      await tokenRequest(codeForm(code), `${BASE_URL}/api/v1/issuers/nobody`),
      400,
      'invalid_grant',
    );
    expect((await offerRow(offerId)).failedAttempts).toBe(0);
    await redeem(code);
  });

  it.each<[string, Record<string, string>, string]>([
    ['nothing', {}, 'invalid_request'],
    ['no grant type', { 'pre-authorized_code': 'x' }, 'invalid_request'],
    ['no code', { grant_type: PRE_AUTHORIZED_CODE_GRANT }, 'invalid_request'],
    ['an empty code', codeForm(''), 'invalid_request'],
    [
      'another grant type',
      { ...codeForm('x'), grant_type: 'authorization_code' },
      'unsupported_grant_type',
    ],
    ['a malformed code', codeForm('not-a-code'), 'invalid_grant'],
    ['an unknown code', codeForm('A'.repeat(43)), 'invalid_grant'],
  ])('%s → error', async (_name, form, error) => {
    expectOAuthError(await tokenRequest(form), 400, error);
  });

  it('refuses tx_code and authorization_details without using up the code', async () => {
    const { code } = await freshOffer();
    expectOAuthError(
      await tokenRequest({ ...codeForm(code), tx_code: '493536' }),
      400,
      'invalid_request',
    );
    expectOAuthError(
      await tokenRequest({ ...codeForm(code), authorization_details: '[]' }),
      400,
      'invalid_request',
    );
    // Unknown parameters and an empty tx_code (RFC 6749 §3.2: omitted) are ignored
    const res = await tokenRequest({ ...codeForm(code), tx_code: '', client_id: 'any', x: 'y' });
    expect(res.status).toBe(200);
    remember(res.body.access_token);
  });

  it('refuses a repeated parameter, a JSON body, and a body that is too large', async () => {
    const { code } = await freshOffer();
    const url = `${path(EMPLOYER)}/token`;
    const form = new URLSearchParams(codeForm(code)).toString();
    const repeated = await request(t.app)
      .post(url)
      .type('form')
      .send(`${form}&pre-authorized_code=${code}`);
    expectOAuthError(repeated, 400, 'invalid_request');
    expectOAuthError(await request(t.app).post(url).send(codeForm(code)), 400, 'invalid_request');
    expectOAuthError(
      await request(t.app)
        .post(url)
        .type('form')
        .send(`${form}&x=${'y'.repeat(9000)}`),
      413,
      'invalid_request',
    );
    // In the URL it is not a request parameter, and it must not reach the log
    const inUrl = await request(t.app).post(`${url}?${form}`);
    expectOAuthError(inUrl, 400, 'invalid_request');
    await redeem(code);
  });

  it('is limited per IP address and endpoint', async () => {
    const { app } = secondApp({ ISSUANCE_RATE_LIMIT_MAX: '2' });
    const post = (name: string) => request(app).post(`${path(EMPLOYER)}/${name}`);
    for (const name of ['token', 'nonce', 'credential']) {
      for (let i = 0; i < 2; i += 1) expect((await post(name)).status).not.toBe(429);
      expectOAuthError(await post(name), 429, 'temporarily_unavailable');
    }
  });

  it('only POST is a wallet endpoint', async () => {
    expect((await request(t.app).get(`${path(EMPLOYER)}/token`)).status).toBe(404);
    expect((await request(t.app).post('/api/v1/credential-offers/token')).status).toBe(404);
  });

  it('a new offer also ends an expired one whose code was used', async () => {
    const { credentialId, offerId, token } = await freshToken();
    const { expiresAt } = await offerRow(offerId);
    offset = expiresAt.getTime() - Date.now() + 1;
    await newOffer(credentialId);
    expect((await offerRow(offerId)).invalidationReason).toBe('replaced');
    offset = 0; // the token itself has not expired
    expectOAuthError((await collect(token)).res, 401, 'invalid_token');
  });
});

// ---------------------------------------------------------------------------------------------
describe('nonce endpoint', () => {
  it('returns a fresh, uncacheable c_nonce and stores only its hash', async () => {
    const res = await request(t.app).post(`${path(EMPLOYER)}/nonce`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({ c_nonce: expect.stringMatching(SECRET) });
    const first = remember(res.body.c_nonce as string);
    expect(await nonce()).not.toBe(first);
    const rows = await t.database.db.select().from(issuanceNonces);
    expect(rows.map((r) => r.nonceHash)).not.toContain(first);
    for (const r of rows) expect(r.expiresAt.getTime() - r.createdAt.getTime()).toBe(300_000);
  });

  it('unknown issuer: 404', async () => {
    const res = await request(t.app).post('/api/v1/issuers/nobody/nonce');
    expectOAuthError(res, 404, 'invalid_request');
  });

  it('expired nonces are removed when a new one is made', async () => {
    await nonce();
    offset = 300_000;
    await nonce();
    const rows = await t.database.db.select().from(issuanceNonces);
    expect(rows.every((r) => r.expiresAt > now())).toBe(true);
  });

  it('is single use', async () => {
    const { token } = await freshToken();
    const other = await freshToken();
    const key = holderKey();
    const cNonce = await nonce();
    const first = await credentialRequest(token, requestBody(proof(key, cNonce)));
    expect(first.status).toBe(200);
    remember(first.body.credentials[0].credential);
    expectOAuthError(
      await credentialRequest(other.token, requestBody(proof(key, cNonce))),
      400,
      'invalid_nonce',
    );
    expect((await collect(other.token)).res.status).toBe(200); // the token is still good
  });

  it('expires after 5 minutes', async () => {
    const cNonce = await nonce();
    offset = 290_000;
    const { token } = await freshToken();
    offset = 300_000;
    const res = await credentialRequest(token, requestBody(proof(holderKey(), cNonce)));
    expectOAuthError(res, 400, 'invalid_nonce');
  });

  it("another issuer's, an unknown and a malformed nonce are refused", async () => {
    const { token } = await freshToken();
    for (const bad of [await nonce(BANK), 'B'.repeat(43), 'short']) {
      const res = await credentialRequest(token, requestBody(proof(holderKey(), bad)));
      expectOAuthError(res, 400, 'invalid_nonce');
      expect(res.body.c_nonce).toBeUndefined(); // §8.3.1.2: fetched from the nonce endpoint
    }
  });
});

// ---------------------------------------------------------------------------------------------
describe('credential endpoint: success', () => {
  it('offer → token → nonce → credential: signed, bound to the wallet, recorded', async () => {
    const issuedBefore = (await staffGet('/dashboard/summary', tokens.employerOfficer)).body.counts;
    const { credentialId, offerId, code } = await freshOffer();
    const token = await redeem(code);
    expect(
      (await staffGet(`/credential-offers/${offerId}`, tokens.employerOfficer)).body.status,
    ).toBe('active');
    const { key, res } = await collect(token);

    expect(res.status, res.text).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.body).toEqual({ credentials: [{ credential: expect.any(String) }] });

    // The SD-JWT verifies with the key that jwt-vc-issuer points to
    const sdJwt = res.body.credentials[0].credential as string;
    const header = JSON.parse(Buffer.from(sdJwt.split('.')[0]!, 'base64url').toString());
    const vcIssuer = await request(t.app).get(`/.well-known/jwt-vc-issuer${path(EMPLOYER)}`);
    const jwks = (await request(t.app).get(path(vcIssuer.body.jwks_uri))).body.keys;
    const jwk = jwks.find((k: IssuerPublicJwk) => k.kid === header.kid);
    expect(header).toMatchObject({ alg: 'RS256', typ: 'dc+sd-jwt' });
    const result = await verifySdJwt(sdJwt, jwk, { currentDate: nowSeconds() });
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    const { kty, crv, x, y } = key.publicJwk;
    expect(result.claims).toMatchObject({
      iss: EMPLOYER,
      jti: credentialId,
      vct: 'urn:univault:vct:EmploymentCredential:1',
      cnf: { jwk: { kty, crv, x, y } },
      full_name: EMPLOYEE_CLAIMS.full_name,
    });

    // Offer redeemed, token used, credential valid, event without staff, dashboard up by one
    const offer = await staffGet(`/credential-offers/${offerId}`, tokens.employerOfficer);
    expect(offer.body).toMatchObject({ status: 'redeemed', credentialStatus: 'valid' });
    const thumbprint = computeEcJwkThumbprint(key.publicJwk as never);
    expect((await offerRow(offerId)).redeemedWalletThumbprint).toBe(thumbprint);
    expect(await credentialRow(credentialId)).toMatchObject({
      status: 'valid',
      issuerKid: header.kid,
      holderKeyThumbprint: thumbprint,
    });
    const [tokenRow] = await t.database.db
      .select()
      .from(issuanceAccessTokens)
      .where(eq(issuanceAccessTokens.offerId, offerId));
    expect(tokenRow!.usedAt).not.toBeNull();
    const events = await t.database.db
      .select()
      .from(credentialStatusEvents)
      .where(
        and(
          eq(credentialStatusEvents.credentialId, credentialId),
          eq(credentialStatusEvents.toStatus, 'valid'),
        ),
      );
    expect(events).toEqual([expect.objectContaining({ fromStatus: 'pending', staffId: null })]);
    const counts = (await staffGet('/dashboard/summary', tokens.employerOfficer)).body.counts;
    expect(counts.issued).toBe(issuedBefore.issued + 1);
    expect(counts.active).toBe(issuedBefore.active + 1);
    expect((await request(t.app).get(`/api/v1/status/${credentialId}`)).body.status).toBe('valid');
  });

  it('issues a KYC credential from a bank, at the bank', async () => {
    const [customer] = await t.database.db
      .select()
      .from(holders)
      .where(eq(holders.issuerId, 'bank-a'));
    const created = await staffPost('/credentials', tokens.bankAdmin, { holderId: customer!.id });
    const offer = await newOffer(created.body.id, tokens.bankAdmin);
    expect(offer.issuer).toBe(BANK);
    const token = await redeem(offer.code, BANK);
    const key = holderKey();
    const jwt = proof(key, await nonce(BANK), { payload: { aud: BANK } });
    // The employer's endpoint does not know this token
    expectOAuthError(
      await credentialRequest(token, requestBody(jwt, 'KYCCredential')),
      401,
      'invalid_token',
    );
    const res = await credentialRequest(token, requestBody(jwt, 'KYCCredential'), BANK);
    expect(res.status, res.text).toBe(200);
    remember(res.body.credentials[0].credential);
  });

  it('still works after the offer expired, while the access token is valid', async () => {
    const { offerId, code } = await freshOffer();
    const { expiresAt } = await offerRow(offerId);
    offset = expiresAt.getTime() - Date.now() - 1000;
    const token = await redeem(code);
    offset += 60_000;
    expect((await collect(token)).res.status).toBe(200);
    const offer = await staffGet(`/credential-offers/${offerId}`, tokens.employerOfficer);
    expect(offer.body.status).toBe('redeemed');
  });

  it('ignores unknown request parameters and extra members of the jwk', async () => {
    const { token } = await freshToken();
    const key = holderKey();
    const jwt = proof(key, await nonce(), {
      header: { jwk: { ...key.publicJwk, alg: 'ES256', use: 'sig', kid: 'ignored' } },
    });
    const res = await credentialRequest(token, { ...requestBody(jwt), format: 'x' });
    expect(res.status).toBe(200);
    remember(res.body.credentials[0].credential);
    const result = JSON.parse(
      Buffer.from(res.body.credentials[0].credential.split('.')[1], 'base64url').toString(),
    );
    expect(Object.keys(result.cnf.jwk).sort()).toEqual(['crv', 'kty', 'x', 'y']);
  });
});

// ---------------------------------------------------------------------------------------------
describe('credential endpoint: access token', () => {
  it('no token: 401 with a plain Bearer challenge', async () => {
    for (const header of [undefined, 'Basic abc', 'Bearer ', 'Bearer a b']) {
      const req = request(t.app).post(`${path(EMPLOYER)}/credential`);
      if (header !== undefined) req.set('Authorization', header);
      const res = await req.send({});
      expectOAuthError(res, 401, 'invalid_token');
      expect(res.headers['www-authenticate']).toBe('Bearer');
    }
  });

  it('an unknown or malformed token: 401 invalid_token', async () => {
    for (const token of ['C'.repeat(43), 'abc', tokens.employerAdmin]) {
      const res = await credentialRequest(token, requestBody('x.y.z'));
      expectOAuthError(res, 401, 'invalid_token');
      expect(res.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
    }
  });

  it('a used token', async () => {
    const { token } = await freshToken();
    expect((await collect(token)).res.status).toBe(200);
    expectOAuthError((await collect(token)).res, 401, 'invalid_token');
  });

  it('an expired token (exactly at its expiry)', async () => {
    const { token, offerId, credentialId } = await freshToken();
    const [row] = await t.database.db
      .select()
      .from(issuanceAccessTokens)
      .where(eq(issuanceAccessTokens.offerId, offerId));
    offset = row!.expiresAt.getTime() - Date.now();
    expectOAuthError((await collect(token)).res, 401, 'invalid_token');
    expect((await credentialRow(credentialId)).status).toBe('pending');
  });

  it('of concurrent requests with one token exactly one gets the credential', async () => {
    const { token, credentialId } = await freshToken();
    const bodies = await Promise.all(
      Array.from({ length: 5 }, async () => requestBody(proof(holderKey(), await nonce()))),
    );
    const results = await Promise.all(bodies.map((body) => credentialRequest(token, body)));
    const ok = results.filter((r) => r.status === 200);
    expect(ok).toHaveLength(1);
    remember(ok[0]!.body.credentials[0].credential);
    for (const r of results.filter((x) => x !== ok[0])) {
      expect(['invalid_token', 'credential_request_denied']).toContain(r.body.error);
      expect(r.text).not.toContain('~');
    }
    const events = await t.database.db
      .select()
      .from(credentialStatusEvents)
      .where(
        and(
          eq(credentialStatusEvents.credentialId, credentialId),
          eq(credentialStatusEvents.toStatus, 'valid'),
        ),
      );
    expect(events).toHaveLength(1);
  });

  it.each<[string, (offer: { offerId: string; credentialId: string }) => Promise<unknown>]>([
    [
      'cancelled',
      (o) => staffPost(`/credential-offers/${o.offerId}/cancel`, tokens.employerOfficer),
    ],
    ['replaced by a newer offer', (o) => newOffer(o.credentialId)],
    [
      'revoked',
      (o) =>
        staffPost(`/credentials/${o.credentialId}/revoke`, tokens.employerAdmin, {
          reason: 'issued_in_error',
        }),
    ],
  ])('the token of an offer that was %s meanwhile ends', async (_name, change) => {
    const offer = await freshToken();
    await change(offer);
    expectOAuthError((await collect(offer.token)).res, 401, 'invalid_token');
    expect((await credentialRow(offer.credentialId)).issuedAt).toBeNull();
  });

  it('a credential that is no longer pending is never signed (second line of defence)', async () => {
    const { token, credentialId, offerId } = await freshToken();
    await t.database.db
      .update(credentialRecords)
      .set({ status: 'revoked', revokedAt: now(), revocationReason: 'other' })
      .where(eq(credentialRecords.id, credentialId));
    expectOAuthError((await collect(token)).res, 400, 'credential_request_denied');
    expect((await credentialRow(credentialId)).issuedAt).toBeNull();
    expect((await offerRow(offerId)).redeemedAt).toBeNull();
  });

  it('a credential that expired meanwhile is never signed', async () => {
    const { token, credentialId } = await freshToken();
    await t.database.db
      .update(credentialRecords)
      .set({ createdAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() - 1000) })
      .where(eq(credentialRecords.id, credentialId));
    expectOAuthError((await collect(token)).res, 400, 'credential_request_denied');
  });

  it('an offer cancelled while signing: everything is rolled back', async () => {
    const { token, credentialId, offerId } = await freshToken();
    const { createCredentialsService } = await import('../src/services/credentials.service.js');
    const { createKeyStore } = await import('../src/keys/key-store.js');
    const real = createCredentialsService(t.database.db, loadCredentialSchemas(), {
      keyStore: createKeyStore({
        db: t.database.db,
        source: 'file',
        keysDir,
        passphrase: CONFIG.ISSUER_KEY_PASSPHRASE,
      }),
      publicBaseUrl: BASE_URL,
      now,
    });
    const service = createOpenId4VciService(t.database.db, {
      publicBaseUrl: BASE_URL,
      offers: { findOfferByCode: async () => null } as never,
      credentials: {
        ...real,
        signCredential: async (...args) => {
          await t.database.db
            .update(credentialOffers)
            .set({ invalidatedAt: now(), invalidationReason: 'cancelled' })
            .where(eq(credentialOffers.id, offerId));
          return real.signCredential(...args);
        },
      },
      now,
    });
    const body = requestBody(proof(holderKey(), await nonce()));
    await expect(service.issueCredential('employer-a', token, body)).rejects.toMatchObject({
      error: 'invalid_token',
    });
    expect((await credentialRow(credentialId)).status).toBe('pending');
    const [row] = await t.database.db
      .select()
      .from(issuanceAccessTokens)
      .where(eq(issuanceAccessTokens.offerId, offerId));
    expect(row!.usedAt).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('credential endpoint: request', () => {
  let token: string;
  let credentialId: string;
  beforeAll(async () => {
    ({ token, credentialId } = await freshToken());
  });
  afterAll(async () => {
    // No refused request signed anything or used up the token
    expect((await credentialRow(credentialId)).status).toBe('pending');
    expect((await collect(token)).res.status).toBe(200);
  });

  it.each<[string, (jwt: string) => unknown, string]>([
    ['no configuration id', (jwt) => ({ proofs: { jwt: [jwt] } }), 'invalid_credential_request'],
    [
      "another type's configuration",
      (jwt) => requestBody(jwt, 'KYCCredential'),
      'unknown_credential_configuration',
    ],
    [
      'an unknown configuration',
      (jwt) => requestBody(jwt, 'Nothing'),
      'unknown_credential_configuration',
    ],
    [
      'a configuration id of the wrong type',
      (jwt) => ({ ...requestBody(jwt), credential_configuration_id: 1 }),
      'invalid_credential_request',
    ],
    [
      'a credential identifier',
      (jwt) => ({ credential_identifier: 'a', proofs: { jwt: [jwt] } }),
      'unknown_credential_identifier',
    ],
    [
      'both ids',
      (jwt) => ({ ...requestBody(jwt), credential_identifier: 'a' }),
      'invalid_credential_request',
    ],
    [
      'response encryption',
      (jwt) => ({ ...requestBody(jwt), credential_response_encryption: {} }),
      'invalid_encryption_parameters',
    ],
    ['no proofs', () => ({ credential_configuration_id: 'EmploymentCredential' }), 'invalid_proof'],
    [
      'the pre-1.0 proof member',
      (jwt) => ({
        credential_configuration_id: 'EmploymentCredential',
        proof: { proof_type: 'jwt', jwt },
      }),
      'invalid_proof',
    ],
    [
      'no proof in the array',
      () => ({ ...requestBody(''), proofs: { jwt: [] } }),
      'invalid_credential_request',
    ],
    [
      'a proof that is not an array',
      (jwt) => ({ ...requestBody(''), proofs: { jwt } }),
      'invalid_credential_request',
    ],
    [
      'two proofs',
      (jwt) => ({ ...requestBody(''), proofs: { jwt: [jwt, jwt] } }),
      'invalid_credential_request',
    ],
    [
      'two proof types',
      (jwt) => ({ ...requestBody(''), proofs: { jwt: [jwt], attestation: ['x'] } }),
      'invalid_credential_request',
    ],
    ['no proof type', () => ({ ...requestBody(''), proofs: {} }), 'invalid_credential_request'],
    [
      'another proof type',
      () => ({ ...requestBody(''), proofs: { attestation: ['x'] } }),
      'invalid_proof',
    ],
    [
      'a proof that is not a string',
      () => ({ ...requestBody(''), proofs: { jwt: [{}] } }),
      'invalid_credential_request',
    ],
    ['an array', () => [], 'invalid_credential_request'],
  ])('%s', async (_name, body, error) => {
    const jwt = proof(holderKey(), await nonce());
    expectOAuthError(await credentialRequest(token, body(jwt)), 400, error);
  });

  it('a body that is not JSON, not valid JSON, or too large', async () => {
    const post = (type: string, text: string) =>
      request(t.app)
        .post(`${path(EMPLOYER)}/credential`)
        .set('Authorization', `Bearer ${token}`)
        .set('Content-Type', type)
        .send(text);
    expectOAuthError(await post('text/plain', '{}'), 400, 'invalid_credential_request');
    expectOAuthError(await post('application/json', '{'), 400, 'invalid_credential_request');
    expectOAuthError(
      await post('application/json', JSON.stringify({ x: 'y'.repeat(20_000) })),
      413,
      'invalid_credential_request',
    );
  });
});

// ---------------------------------------------------------------------------------------------
describe('credential endpoint: key proof', () => {
  let token: string;
  let credentialId: string;
  beforeAll(async () => {
    ({ token, credentialId } = await freshToken());
  });
  afterAll(async () => {
    expect((await credentialRow(credentialId)).status).toBe('pending');
    expect((await collect(token)).res.status).toBe(200);
  });

  type Change = Parameters<typeof proof>[2];
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' });

  it.each<[string, (key: HolderKey) => Change]>([
    ['wrong typ', () => ({ header: { typ: 'JWT' } })],
    ['no typ', () => ({ header: { typ: undefined } })],
    ['alg none', () => ({ header: { alg: 'none' } })],
    ['alg HS256', () => ({ header: { alg: 'HS256' } })],
    [
      'alg RS256 with an RSA key',
      () => ({ header: { alg: 'RS256', jwk: rsa.publicKey.export({ format: 'jwk' }) } }),
    ],
    ['no jwk', () => ({ header: { jwk: undefined } })],
    ['an RSA jwk', () => ({ header: { jwk: rsa.publicKey.export({ format: 'jwk' }) } })],
    ['a P-384 jwk', () => ({ header: { jwk: p384.publicKey.export({ format: 'jwk' }) } })],
    ['a symmetric jwk', () => ({ header: { jwk: { kty: 'oct', k: 'AAAA' } } })],
    ['a private jwk', (key) => ({ header: { jwk: key.privateJwk } })],
    [
      'a point off the curve',
      (key) => ({ header: { jwk: { ...key.publicJwk, y: 'A'.repeat(43) } } }),
    ],
    ['kid next to jwk', () => ({ header: { kid: 'did:example:1#1' } })],
    ['kid instead of jwk', () => ({ header: { kid: 'x', jwk: undefined } })],
    ['x5c', () => ({ header: { x5c: ['AA=='] } })],
    ['crit', () => ({ header: { crit: ['b64'], b64: false } })],
    ['signed by another key', () => ({ signWith: holderKey().privateKey })],
    ["another issuer's aud", () => ({ payload: { aud: BANK } })],
    ['aud with a trailing slash', () => ({ payload: { aud: `${EMPLOYER}/` } })],
    ['aud as an array', () => ({ payload: { aud: [EMPLOYER] } })],
    ['no aud', () => ({ payload: { aud: undefined } })],
    ['iat 61 s ago', () => ({ payload: { iat: nowSeconds() - 62 } })],
    ['iat 61 s ahead', () => ({ payload: { iat: nowSeconds() + 62 } })],
    ['iat as a string', () => ({ payload: { iat: String(nowSeconds()) } })],
    ['no iat', () => ({ payload: { iat: undefined } })],
    ['no nonce', () => ({ payload: { nonce: undefined } })],
    ['iss although access was anonymous', () => ({ payload: { iss: 'wallet' } })],
  ])('%s → invalid_proof', async (_name, change) => {
    const key = holderKey();
    const jwt = proof(key, await nonce(), change(key));
    expectOAuthError(await credentialRequest(token, requestBody(jwt)), 400, 'invalid_proof');
  });

  it('a malformed, oversized, tampered or non-object proof', async () => {
    const key = holderKey();
    const good = proof(key, await nonce());
    const [header, payload, signature] = good.split('.') as [string, string, string];
    const typ = { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: key.publicJwk };
    for (const bad of [
      'not-a-jwt',
      `${header}.${payload}`,
      `${header}.${payload}.`,
      `${header}.${encode({ aud: EMPLOYER, iat: nowSeconds(), nonce: 'x' })}.${signature}`,
      `${good}${'A'.repeat(9000)}`,
      jws(typ, 'not json', key.privateKey),
      jws(typ, 'null', key.privateKey),
    ]) {
      expectOAuthError(await credentialRequest(token, requestBody(bad)), 400, 'invalid_proof');
    }
  });

  it('iat within 60 s either way is accepted', async () => {
    for (const shift of [-58, 58]) {
      const fresh = await freshToken();
      const jwt = proof(holderKey(), await nonce(), { payload: { iat: nowSeconds() + shift } });
      const res = await credentialRequest(fresh.token, requestBody(jwt));
      expect(res.status).toBe(200);
      remember(res.body.credentials[0].credential);
    }
  });
});

// ---------------------------------------------------------------------------------------------
describe('failures of the server', () => {
  const brokenStore = (error: Error) =>
    ({ getSigningKey: () => Promise.reject(error) }) as unknown as KeyStore;

  it('an unavailable issuer key: 503, and the same token works later', async () => {
    const { token, credentialId } = await freshToken();
    const { app, lines } = secondApp(
      {},
      { keyStore: brokenStore(new KeyStoreError('KEY_NOT_FOUND', 'employer-a', 'kid-1')) },
    );
    const body = requestBody(proof(holderKey(), await nonce()));
    expectOAuthError(
      await credentialRequest(token, body, EMPLOYER, app),
      503,
      'temporarily_unavailable',
    );
    expect(lines().find((l) => l.msg === 'Wallet issuance failed')).toMatchObject({
      keyStore: { code: 'KEY_NOT_FOUND', issuerId: 'employer-a', kid: 'kid-1' },
    });
    expect((await credentialRow(credentialId)).status).toBe('pending');
    expect((await collect(token)).res.status).toBe(200);
  });

  it('an unexpected error: 500 without details, and its message is not logged', async () => {
    const { token } = await freshToken();
    const { app, lines } = secondApp({}, { keyStore: brokenStore(new Error('SECRET-DETAIL')) });
    const body = requestBody(proof(holderKey(), await nonce()));
    const res = await credentialRequest(token, body, EMPLOYER, app);
    expectOAuthError(res, 500, 'server_error');
    expect(res.text).not.toContain('SECRET-DETAIL');
    const line = lines().find((l) => l.msg === 'Wallet issuance failed')!;
    expect(line.errorName).toBe('Error');
    expect(JSON.stringify(lines())).not.toContain('SECRET-DETAIL');
  });
});

// ---------------------------------------------------------------------------------------------
describe('nothing secret is logged or stored', () => {
  it('REDACT_PATHS cover codes, tokens, nonces, proofs and the SD-JWT', () => {
    const captured = captureLogger();
    const value = `secret-${randomUUID()}`;
    for (const name of [
      'pre-authorized_code',
      'preAuthorizedCode',
      'access_token',
      'accessToken',
      'c_nonce',
      'nonce',
      'proof',
      'proofs',
      'sdJwt',
      'credentials',
      'authorization',
    ]) {
      captured.logger.info({ [name]: value, body: { [name]: value } }, name);
    }
    expect(captured.lines()).toHaveLength(11);
    expect(JSON.stringify(captured.lines())).not.toContain(value);
  });

  it('the logs of every test above hold none of them', () => {
    expect(secrets.size).toBeGreaterThan(100);
    const text = JSON.stringify(logs());
    expect(text).toContain('Credential issued to a wallet');
    for (const secret of secrets) expect(text.includes(secret)).toBe(false);
    // Nor a part of one: an SD-JWT's signed part, or a claim value
    expect(text).not.toContain(String(EMPLOYEE_CLAIMS.full_name));
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{20}/);
  });

  it('the database holds none of them', async () => {
    const tables = [
      'credential_offers',
      'issuance_access_tokens',
      'issuance_nonces',
      'credential_records',
      'credential_status_events',
    ];
    for (const table of tables) {
      const { rows } = (await t.database.db.execute(
        sql.raw(`select row_to_json(x)::text as r from ${table} x`),
      )) as unknown as { rows: { r: string }[] };
      const text = rows.map((r) => r.r).join('\n');
      for (const secret of secrets) expect(text.includes(secret)).toBe(false);
    }
  });
});
