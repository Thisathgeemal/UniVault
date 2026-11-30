/**
 * OpenID4VCI 1.0 wallet endpoints: metadata, token, nonce, credential (docs/api/openid4vci-api.md), with
 * DPoP (RFC 9449, Decision 031). `tokenRequest` and `credentialRequest` send a correct DPoP proof unless a
 * test says otherwise; `keyOf(token)` is the key a token is bound to.
 *
 * The clock is the real time plus `offset`, so staff tokens (real time) stay valid while a test
 * moves the issuance clock. Every code, token, nonce, proof and SD-JWT seen by a test is collected,
 * and the last tests search the logs and the database for them.
 */
import {
  createHash,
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
  decodeSdJwt,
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
  issuanceDpopNonces,
  issuanceDpopProofs,
  issuanceNonces,
} from '../src/db/schema.js';
import { KeyStoreError, type KeyStore } from '../src/keys/key-store.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import { PRE_AUTHORIZED_CODE_GRANT } from '../src/services/credential-offers.service.js';
import { createOpenId4VciService, MAX_DELIVERIES } from '../src/services/openid4vci.service.js';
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

// --- DPoP -------------------------------------------------------------------------------------
/** A fresh server-provided DPoP nonce (undefined: no such issuer). */
async function dpopNonce(issuer = EMPLOYER): Promise<string | undefined> {
  const res = await request(t.app).post(`${path(issuer)}/nonce`);
  const value = res.headers['dpop-nonce'] as string | undefined;
  if (res.status === 200) remember(res.body.c_nonce as string);
  return value === undefined ? undefined : remember(value);
}
interface DpopChange {
  header?: object;
  payload?: object;
  signWith?: KeyObject;
}
const athOf = (token: string) => createHash('sha256').update(token).digest('base64url');
/** A DPoP proof for a POST to `url`; `token` adds ath. */
function dpopProof(
  key: HolderKey,
  url: string,
  nonceValue: string | undefined,
  change: DpopChange = {},
  token?: string,
): string {
  return jws(
    { typ: 'dpop+jwt', alg: 'ES256', jwk: key.publicJwk, ...change.header },
    {
      jti: randomUUID(),
      htm: 'POST',
      htu: url,
      iat: nowSeconds(),
      nonce: nonceValue,
      ...(token === undefined ? {} : { ath: athOf(token) }),
      ...change.payload,
    },
    change.signWith ?? key.privateKey,
  );
}

/** The key each access token of a test is bound to. */
const tokenKeys = new Map<string, HolderKey>();
const keyOf = (token: string): HolderKey => tokenKeys.get(token) ?? holderKey();

/** `dpop`: null = no header, a string = this header, else how the correct proof is changed. */
async function tokenRequest(
  form: Record<string, string>,
  issuer = EMPLOYER,
  key = holderKey(),
  dpop: DpopChange | string | null = {},
) {
  const req = request(t.app)
    .post(`${path(issuer)}/token`)
    .type('form');
  if (typeof dpop === 'string') req.set('DPoP', dpop);
  else if (dpop !== null) {
    req.set('DPoP', dpopProof(key, `${issuer}/token`, await dpopNonce(issuer), dpop));
  }
  const res = await req.send(form);
  if (res.status === 200) tokenKeys.set(remember(res.body.access_token as string), key);
  return res;
}
const codeForm = (code: string) => ({
  grant_type: PRE_AUTHORIZED_CODE_GRANT,
  'pre-authorized_code': code,
});
async function redeem(code: string, issuer = EMPLOYER, key = holderKey()): Promise<string> {
  const res = await tokenRequest(codeForm(code), issuer, key);
  expect(res.status, res.text).toBe(200);
  return remember(res.body.access_token as string);
}
async function freshToken(key = holderKey()) {
  const offer = await freshOffer();
  return { ...offer, key, token: await redeem(offer.code, EMPLOYER, key) };
}

async function nonce(issuer = EMPLOYER): Promise<string> {
  const res = await request(t.app).post(`${path(issuer)}/nonce`);
  expect(res.status).toBe(200);
  return remember(res.body.c_nonce as string);
}

/** `dpop` as in tokenRequest(); `key` signs the DPoP proof (default: the token's own key). */
async function credentialRequest(
  token: string | null,
  body: unknown,
  issuer = EMPLOYER,
  app = t.app,
  { key, dpop = {} }: { key?: HolderKey; dpop?: DpopChange | string | null } = {},
) {
  const req = request(app).post(`${path(issuer)}/credential`);
  if (token !== null) req.set('Authorization', `DPoP ${token}`);
  if (typeof dpop === 'string') req.set('DPoP', dpop);
  else if (dpop !== null && token !== null) {
    const url = `${issuer}/credential`;
    req.set('DPoP', dpopProof(key ?? keyOf(token), url, await dpopNonce(issuer), dpop, token));
  }
  return req.send(body as object);
}
const requestBody = (jwt: string, configuration = 'EmploymentCredential') => ({
  credential_configuration_id: configuration,
  proofs: { jwt: [jwt] },
});
/** The normal request: a fresh nonce, the key of the token. */
async function collect(token: string) {
  const key = keyOf(token);
  const res = await credentialRequest(token, requestBody(proof(key, await nonce())));
  if (res.status === 200) remember(res.body.credentials[0].credential as string);
  return { key, res };
}

const offerRow = async (offerId: string) =>
  (await t.database.db.select().from(credentialOffers).where(eq(credentialOffers.id, offerId)))[0]!;
const credentialRow = async (id: string) =>
  (await t.database.db.select().from(credentialRecords).where(eq(credentialRecords.id, id)))[0]!;

const tokenRow = async (offerId: string) =>
  (
    await t.database.db
      .select()
      .from(issuanceAccessTokens)
      .where(eq(issuanceAccessTokens.offerId, offerId))
  )[0]!;
/** The status history, oldest first (several events may have the same time). */
const eventsOf = async (credentialId: string) => {
  const rows = await t.database.db
    .select()
    .from(credentialStatusEvents)
    .where(eq(credentialStatusEvents.credentialId, credentialId))
    .orderBy(credentialStatusEvents.createdAt);
  const rank = (e: (typeof rows)[number]) =>
    e.fromStatus === null ? 0 : e.fromStatus === 'pending' ? 1 : e.reason === 'redelivered' ? 2 : 3;
  return rows.sort((a, b) => rank(a) - rank(b));
};
/** What the tests read of an SD-JWT's header and payload. */
interface Part {
  [name: string]: unknown;
  kid: string;
  cnf: { jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string } };
}
const partOf = (sdJwt: string, index: number): Part =>
  JSON.parse(Buffer.from(sdJwt.split('~')[0]!.split('.')[index]!, 'base64url').toString());
const payloadOf = (sdJwt: string) => partOf(sdJwt, 1);
/** Checks an SD-JWT with the JWKS its issuer publishes (crypto-core). */
async function verifiedByJwks(sdJwt: string, issuer = EMPLOYER) {
  const { kid } = partOf(sdJwt, 0);
  const meta = await request(t.app).get(`/.well-known/jwt-vc-issuer${path(issuer)}`);
  const jwks = (await request(t.app).get(path(meta.body.jwks_uri))).body.keys as IssuerPublicJwk[];
  return verifySdJwt(
    sdJwt,
    jwks.find((jwk) => jwk.kid === kid)!,
    { currentDate: nowSeconds() },
  );
}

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
      'univault_events_endpoint', // UniVault's own (§12.2.4 allows additional parameters)
      'univault_status_endpoint',
    ]); // no authorization_servers: the issuer is its own (§12.2.4)
    expect(body.credential_issuer).toBe(issuer);
    expect(body.credential_endpoint).toBe(`${issuer}/credential`);
    expect(body.nonce_endpoint).toBe(`${issuer}/nonce`);
    expect(body.univault_status_endpoint).toBe(`${issuer}/status`);
    expect(body.univault_events_endpoint).toBe(`${issuer.replace('http', 'ws')}/events`);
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
        dpop_signing_alg_values_supported: ['ES256'],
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
      token_type: 'DPoP',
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

  it('looks the code up by its SHA-256 hash, and by nothing else', async () => {
    const { code, offerId } = await freshOffer();
    expect((await offerRow(offerId)).preAuthorizedCodeHash).toBe(athOf(code));
    const other = remember('E'.repeat(43));
    await t.database.db
      .update(credentialOffers)
      .set({ preAuthorizedCodeHash: athOf(other) })
      .where(eq(credentialOffers.id, offerId));
    expectOAuthError(await tokenRequest(codeForm(code)), 400, 'invalid_grant');
    expectOAuthError(await tokenRequest(codeForm(athOf(other))), 400, 'invalid_grant');
    await redeem(other);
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
      'invalid_request', // no such issuer, so no DPoP nonce either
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
    // OpenID4VCI §7.2, RFC 9449 §8.2: the DPoP nonce comes along
    expect(remember(res.headers['dpop-nonce'] as string)).toMatch(SECRET);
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
    const key = holderKey();
    const { token } = await freshToken(key);
    const other = await freshToken(key);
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
    const res = await credentialRequest(token, requestBody(proof(keyOf(token), cNonce)));
    expectOAuthError(res, 400, 'invalid_nonce');
  });

  it("another issuer's, an unknown and a malformed nonce are refused", async () => {
    const { token } = await freshToken();
    for (const bad of [await nonce(BANK), 'B'.repeat(43), 'short']) {
      const res = await credentialRequest(token, requestBody(proof(keyOf(token), bad)));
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
    const key = holderKey();
    const token = await redeem(offer.code, BANK, key);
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
    const { token, key } = await freshToken();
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
  it('no token: 401 with a DPoP challenge without an error (RFC 9449 §7.2)', async () => {
    for (const header of [undefined, 'Basic abc', 'Bearer ', 'Bearer a b', 'DPoP ', 'DPoP a b']) {
      const req = request(t.app).post(`${path(EMPLOYER)}/credential`);
      if (header !== undefined) req.set('Authorization', header);
      const res = await req.send({});
      expectOAuthError(res, 401, 'invalid_token');
      expect(res.headers['www-authenticate']).toBe('DPoP algs="ES256"');
    }
  });

  it('an unknown or malformed token: 401 invalid_token', async () => {
    for (const token of ['C'.repeat(43), 'abc', tokens.employerAdmin]) {
      const res = await credentialRequest(token, requestBody('x.y.z'));
      expectOAuthError(res, 401, 'invalid_token');
      expect(res.headers['www-authenticate']).toMatch(
        /^DPoP error="invalid_token", error_description="[^"]+", algs="ES256"$/,
      );
    }
  });

  it('a used-up token (three deliveries)', async () => {
    const { token } = await freshToken();
    for (let i = 0; i < MAX_DELIVERIES; i += 1) {
      expect((await collect(token)).res.status).toBe(200);
    }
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

  it('concurrent requests with one token: signed once, delivered three times, the rest refused', async () => {
    const { token, credentialId, offerId } = await freshToken();
    const bodies = await Promise.all(
      Array.from({ length: 6 }, async () => requestBody(proof(keyOf(token), await nonce()))),
    );
    const results = await Promise.all(bodies.map((body) => credentialRequest(token, body)));
    const ok = results.filter((r) => r.status === 200);
    expect(ok).toHaveLength(MAX_DELIVERIES);
    const payloads = ok.map((r) => payloadOf(remember(r.body.credentials[0].credential)));
    expect(new Set(payloads.map(({ jti, iat, exp }) => `${jti} ${iat} ${exp}`)).size).toBe(1);
    for (const res of results.filter((x) => x.status !== 200)) {
      expectOAuthError(res, 401, 'invalid_token');
      expect(res.text).not.toContain('~');
    }
    expect((await tokenRow(offerId)).deliveries).toBe(MAX_DELIVERIES);
    const events = await eventsOf(credentialId);
    expect(events.map((e) => [e.fromStatus, e.toStatus, e.reason])).toEqual([
      [null, 'pending', null],
      ['pending', 'valid', null],
      ['valid', 'valid', 'redelivered'],
      ['valid', 'valid', 'redelivered'],
    ]);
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
    const body = requestBody(proof(keyOf(token), await nonce()));
    const dpop = dpopProof(keyOf(token), `${EMPLOYER}/credential`, await dpopNonce(), {}, token);
    await expect(service.issueCredential('employer-a', token, dpop, body)).rejects.toMatchObject({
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
    const jwt = proof(keyOf(token), await nonce());
    expectOAuthError(await credentialRequest(token, body(jwt)), 400, error);
  });

  it('a body that is not JSON, not valid JSON, or too large', async () => {
    const post = async (type: string, text: string) =>
      request(t.app)
        .post(`${path(EMPLOYER)}/credential`)
        .set(
          'DPoP',
          dpopProof(keyOf(token), `${EMPLOYER}/credential`, await dpopNonce(), {}, token),
        )
        .set('Authorization', `DPoP ${token}`)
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
    const key = keyOf(token);
    const jwt = proof(key, await nonce(), change(key));
    expectOAuthError(await credentialRequest(token, requestBody(jwt)), 400, 'invalid_proof');
  });

  it('a malformed, oversized, tampered or non-object proof', async () => {
    const key = keyOf(token);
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
      const jwt = proof(fresh.key, await nonce(), { payload: { iat: nowSeconds() + shift } });
      const res = await credentialRequest(fresh.token, requestBody(jwt));
      expect(res.status).toBe(200);
      remember(res.body.credentials[0].credential);
    }
  });
});

// ---------------------------------------------------------------------------------------------
describe('DPoP (RFC 9449): the proof', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' });

  it.each<[string, (key: HolderKey, url: string) => DpopChange]>([
    ['wrong typ', () => ({ header: { typ: 'JWT' } })],
    ['the typ of a key proof', () => ({ header: { typ: 'openid4vci-proof+jwt' } })],
    ['no typ', () => ({ header: { typ: undefined } })],
    ['alg none', () => ({ header: { alg: 'none' } })],
    ['alg HS256', () => ({ header: { alg: 'HS256' } })],
    [
      'alg RS256 with an RSA key',
      () => ({ header: { alg: 'RS256', jwk: rsa.publicKey.export({ format: 'jwk' }) } }),
    ],
    ['no jwk', () => ({ header: { jwk: undefined } })],
    ['jwk null', () => ({ header: { jwk: null } })],
    ['a P-384 jwk', () => ({ header: { jwk: p384.publicKey.export({ format: 'jwk' }) } })],
    ['a private jwk (d)', (key) => ({ header: { jwk: key.privateJwk } })],
    ['another private member', (key) => ({ header: { jwk: { ...key.publicJwk, k: 'AAAA' } } })],
    [
      'a point off the curve',
      (key) => ({ header: { jwk: { ...key.publicJwk, y: 'A'.repeat(43) } } }),
    ],
    ['crit', () => ({ header: { crit: ['b64'], b64: false } })],
    ['signed by another key', () => ({ signWith: holderKey().privateKey })],
    ['htm GET', () => ({ payload: { htm: 'GET' } })],
    ['htm in lower case', () => ({ payload: { htm: 'post' } })],
    ['no htm', () => ({ payload: { htm: undefined } })],
    ['htu of another endpoint', () => ({ payload: { htu: `${EMPLOYER}/nonce` } })],
    ["another issuer's htu", (_key, url) => ({ payload: { htu: url.replace(EMPLOYER, BANK) } })],
    ['htu of another host', (_key, url) => ({ payload: { htu: url.replace('192.', '193.') } })],
    ['htu with a query', (_key, url) => ({ payload: { htu: `${url}?a=b` } })],
    ['htu with a fragment', (_key, url) => ({ payload: { htu: `${url}#a` } })],
    ['htu with a user', (_key, url) => ({ payload: { htu: url.replace('//', '//a@') } })],
    ['htu with a trailing slash', (_key, url) => ({ payload: { htu: `${url}/` } })],
    ['htu that is no URL', () => ({ payload: { htu: 'token' } })],
    ['no htu', () => ({ payload: { htu: undefined } })],
    ['iat 61 s ago', () => ({ payload: { iat: nowSeconds() - 62 } })],
    ['iat 61 s ahead', () => ({ payload: { iat: nowSeconds() + 62 } })],
    ['iat as a string', () => ({ payload: { iat: String(nowSeconds()) } })],
    ['no iat', () => ({ payload: { iat: undefined } })],
    ['no jti', () => ({ payload: { jti: undefined } })],
    ['an empty jti', () => ({ payload: { jti: '' } })],
    ['a huge jti', () => ({ payload: { jti: 'x'.repeat(257) } })],
  ])('%s → invalid_dpop_proof at both endpoints; nothing is used up', async (_name, change) => {
    const { code, offerId } = await freshOffer();
    const key = holderKey();
    const atToken = await tokenRequest(
      codeForm(code),
      EMPLOYER,
      key,
      change(key, `${EMPLOYER}/token`),
    );
    expectOAuthError(atToken, 400, 'invalid_dpop_proof'); // §5: RFC 6749 §5.2
    expect((await offerRow(offerId)).codeRedeemedAt).toBeNull();

    const token = await redeem(code, EMPLOYER, key);
    const body = requestBody(proof(key, await nonce()));
    const atCredential = await credentialRequest(token, body, EMPLOYER, t.app, {
      dpop: change(key, `${EMPLOYER}/credential`),
    });
    expectOAuthError(atCredential, 401, 'invalid_dpop_proof');
    expect(atCredential.headers['www-authenticate']).toMatch(
      /^DPoP error="invalid_dpop_proof", error_description="[^"]+", algs="ES256"$/,
    );
    // neither the token nor the c_nonce was used
    const res = await credentialRequest(token, body);
    expect(res.status, res.text).toBe(200);
    remember(res.body.credentials[0].credential);
  });

  it('missing, malformed, oversized, repeated or not JSON', async () => {
    const { code, offerId } = await freshOffer();
    const key = holderKey();
    const good = async () => dpopProof(key, `${EMPLOYER}/token`, await dpopNonce());
    const one = await good();
    const header = { typ: 'dpop+jwt', alg: 'ES256', jwk: key.publicJwk };
    for (const bad of [
      null,
      '',
      'x',
      'a.b.c',
      one.slice(0, one.lastIndexOf('.')),
      `${one}, ${await good()}`, // two DPoP headers, as Node joins them (§4.3, 1)
      `${await good()}${'A'.repeat(5000)}`,
      jws(header, 'not json', key.privateKey),
      jws(header, 'null', key.privateKey),
    ]) {
      expectOAuthError(
        await tokenRequest(codeForm(code), EMPLOYER, key, bad),
        400,
        'invalid_dpop_proof',
      );
    }
    const twice = await request(t.app)
      .post(`${path(EMPLOYER)}/token`)
      .type('form')
      .set('DPoP', [one, await good()] as never)
      .send(codeForm(code));
    expectOAuthError(twice, 400, 'invalid_dpop_proof');
    expect((await offerRow(offerId)).codeRedeemedAt).toBeNull();
    expect((await offerRow(offerId)).failedAttempts).toBe(0);
    await redeem(code);
  });

  it('the htu is normalised (§4.3): case of scheme and host, default port, dot segments', async () => {
    for (const htu of [
      `${EMPLOYER}/token`.replace('http://', 'HTTP://'),
      `${EMPLOYER}/x/../token`,
    ]) {
      const { code } = await freshOffer();
      const res = await tokenRequest(codeForm(code), EMPLOYER, holderKey(), { payload: { htu } });
      expect(res.status, res.text).toBe(200);
    }
  });

  it('iat within 60 s either way and extra members are accepted', async () => {
    for (const shift of [-58, 58]) {
      const { code } = await freshOffer();
      const key = holderKey();
      const res = await tokenRequest(codeForm(code), EMPLOYER, key, {
        header: { kid: 'ignored', jwk: { ...key.publicJwk, use: 'sig', alg: 'ES256' } },
        payload: { iat: nowSeconds() + shift, other: 1 },
      });
      expect(res.status, res.text).toBe(200);
    }
  });

  it('a replayed proof is refused, at the same and at another endpoint’s request', async () => {
    const { code } = await freshOffer();
    const key = holderKey();
    const used = dpopProof(key, `${EMPLOYER}/token`, await dpopNonce());
    expect((await tokenRequest(codeForm(code), EMPLOYER, key, used)).status).toBe(200);
    const second = await freshOffer();
    const replay = await tokenRequest(codeForm(second.code), EMPLOYER, key, used);
    expectOAuthError(replay, 400, 'invalid_dpop_proof');
    expect(replay.body.error_description).toBe('The DPoP proof was already used');
    expect((await offerRow(second.offerId)).codeRedeemedAt).toBeNull();

    // the same jti of the same key in a newly signed proof is a replay, too
    const jti = randomUUID();
    const token = await redeem(second.code, EMPLOYER, key);
    const body = async () => requestBody(proof(key, await nonce()));
    const options = { dpop: { payload: { jti } } };
    const first = await credentialRequest(token, {}, EMPLOYER, t.app, options);
    expectOAuthError(first, 400, 'invalid_credential_request'); // the proof was accepted
    const again = await credentialRequest(token, await body(), EMPLOYER, t.app, options);
    expectOAuthError(again, 401, 'invalid_dpop_proof');
    // another key may use that jti
    const other = await freshToken();
    const res = await credentialRequest(
      other.token,
      requestBody(proof(other.key, await nonce())),
      EMPLOYER,
      t.app,
      options,
    );
    expect(res.status, res.text).toBe(200);
    remember(res.body.credentials[0].credential);
  });

  it('of concurrent requests with one proof exactly one is accepted', async () => {
    const key = holderKey();
    const used = dpopProof(key, `${EMPLOYER}/token`, await dpopNonce());
    const offers = [await freshOffer(), await freshOffer(), await freshOffer(), await freshOffer()];
    const results = await Promise.all(
      offers.map(({ code }) => tokenRequest(codeForm(code), EMPLOYER, key, used)),
    );
    expect(results.filter((res) => res.status === 200)).toHaveLength(1);
    for (const res of results.filter((x) => x.status !== 200)) {
      expectOAuthError(res, 400, 'invalid_dpop_proof');
    }
  });

  it('used proofs are stored as hashes, as long as they would be accepted, then removed', async () => {
    await freshToken();
    const before = await t.database.db.select().from(issuanceDpopProofs);
    expect(before.length).toBeGreaterThan(0);
    for (const row of before) expect(row.proofHash).toMatch(SECRET);
    offset = 10 * 60_000;
    await freshToken();
    const after = await t.database.db.select().from(issuanceDpopProofs);
    const kept = new Set(after.map((row) => row.proofHash));
    expect(before.some((row) => kept.has(row.proofHash))).toBe(false);
    expect(after.every((row) => row.expiresAt > now())).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
describe('DPoP (RFC 9449): server-provided nonce', () => {
  it('token endpoint: 400 use_dpop_nonce with DPoP-Nonce; the retry works; the code is unused', async () => {
    const { code, offerId } = await freshOffer();
    const key = holderKey();
    const first = await tokenRequest(codeForm(code), EMPLOYER, key, {
      payload: { nonce: undefined },
    });
    expectOAuthError(first, 400, 'use_dpop_nonce');
    const given = remember(first.headers['dpop-nonce'] as string);
    expect(given).toMatch(SECRET);
    expect(first.headers['www-authenticate']).toBeUndefined();
    expect((await offerRow(offerId)).codeRedeemedAt).toBeNull();
    const retry = await tokenRequest(
      codeForm(code),
      EMPLOYER,
      key,
      dpopProof(key, `${EMPLOYER}/token`, given),
    );
    expect(retry.status, retry.text).toBe(200);
  });

  it('credential endpoint: 401 with a challenge; the same nonce may be used again (§8.2)', async () => {
    const { token, key } = await freshToken();
    const body = requestBody(proof(key, await nonce()));
    const first = await credentialRequest(token, body, EMPLOYER, t.app, {
      dpop: { payload: { nonce: undefined } },
    });
    expectOAuthError(first, 401, 'use_dpop_nonce');
    expect(first.headers['www-authenticate']).toMatch(/^DPoP error="use_dpop_nonce", /);
    const given = remember(first.headers['dpop-nonce'] as string);
    const send = (jsonBody: unknown) =>
      credentialRequest(token, jsonBody, EMPLOYER, t.app, {
        dpop: dpopProof(key, `${EMPLOYER}/credential`, given, {}, token),
      });
    expectOAuthError(await send({}), 400, 'invalid_credential_request');
    const res = await send(body); // the c_nonce was not used by the refused requests
    expect(res.status, res.text).toBe(200);
    remember(res.body.credentials[0].credential);
  });

  it('an unknown, malformed, expired or another issuer’s nonce: a new one is given', async () => {
    const expired = await dpopNonce();
    offset = 300_000;
    for (const bad of ['D'.repeat(43), 'short', expired, await dpopNonce(BANK)]) {
      const { code } = await freshOffer();
      const res = await tokenRequest(codeForm(code), EMPLOYER, holderKey(), {
        payload: { nonce: bad },
      });
      expectOAuthError(res, 400, 'use_dpop_nonce');
      expect(remember(res.headers['dpop-nonce'] as string)).not.toBe(bad);
    }
  });

  it('is only given for a proof that is otherwise correct, and stored as a hash', async () => {
    const { code } = await freshOffer();
    const bad = await tokenRequest(codeForm(code), EMPLOYER, holderKey(), {
      payload: { htm: 'GET', nonce: undefined },
    });
    expect(bad.headers['dpop-nonce']).toBeUndefined();
    const given = (await dpopNonce())!;
    const rows = await t.database.db.select().from(issuanceDpopNonces);
    expect(rows.map((row) => row.nonceHash)).toContain(athOf(given));
    expect(rows.map((row) => row.nonceHash)).not.toContain(given);
    for (const row of rows) {
      expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(300_000);
    }
    offset = 300_000;
    await dpopNonce();
    const later = await t.database.db.select().from(issuanceDpopNonces);
    expect(later.every((row) => row.expiresAt > now())).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
describe('DPoP (RFC 9449): one key per redemption', () => {
  it('the token is bound to the thumbprint of the proof’s key; cnf is that key', async () => {
    const { token, key, offerId, credentialId } = await freshToken();
    const jkt = computeEcJwkThumbprint(key.publicJwk as never);
    const [row] = await t.database.db
      .select()
      .from(issuanceAccessTokens)
      .where(eq(issuanceAccessTokens.offerId, offerId));
    expect(row!.dpopJkt).toBe(jkt);
    const { res } = await collect(token);
    expect(res.status).toBe(200);
    const payload = JSON.parse(
      Buffer.from(res.body.credentials[0].credential.split('.')[1], 'base64url').toString(),
    );
    expect(computeEcJwkThumbprint(payload.cnf.jwk)).toBe(jkt);
    expect((await credentialRow(credentialId)).holderKeyThumbprint).toBe(jkt);
  });

  it('a stolen token with another key’s proof is refused, and stays usable for its owner', async () => {
    const { token, credentialId } = await freshToken();
    const thief = holderKey();
    const proofsBefore = (await t.database.db.select().from(issuanceDpopProofs)).length;
    const res = await credentialRequest(
      token,
      requestBody(proof(thief, await nonce())),
      EMPLOYER,
      t.app,
      { key: thief },
    );
    expectOAuthError(res, 401, 'invalid_token');
    expect(res.body.error_description).toBe('The access token is bound to another key');
    expect(res.headers['dpop-nonce']).toBeUndefined();
    expect((await credentialRow(credentialId)).status).toBe('pending');
    // nothing was written for the thief
    expect(await t.database.db.select().from(issuanceDpopProofs)).toHaveLength(proofsBefore);
    expect((await collect(token)).res.status).toBe(200);
  });

  it('a stolen token and a captured proof: the proof is single use and not for another request', async () => {
    const { token, key } = await freshToken();
    const captured = dpopProof(key, `${EMPLOYER}/credential`, await dpopNonce(), {}, token);
    expectOAuthError(
      await credentialRequest(token, {}, EMPLOYER, t.app, { dpop: captured }),
      400,
      'invalid_credential_request',
    );
    const thief = requestBody(proof(holderKey(), await nonce()));
    expectOAuthError(
      await credentialRequest(token, thief, EMPLOYER, t.app, { dpop: captured }),
      401,
      'invalid_dpop_proof',
    );
  });

  it('an intercepted, unused proof does not help either: the key proof must use its key', async () => {
    const { token, key, credentialId } = await freshToken();
    const intercepted = dpopProof(key, `${EMPLOYER}/credential`, await dpopNonce(), {}, token);
    const res = await credentialRequest(
      token,
      requestBody(proof(holderKey(), await nonce())),
      EMPLOYER,
      t.app,
      { dpop: intercepted },
    );
    expectOAuthError(res, 400, 'invalid_proof');
    expect(res.body.error_description).toBe('The key proof must use the key of the DPoP proof');
    expect((await credentialRow(credentialId)).status).toBe('pending');
  });

  it('key proof of another key: refused; the c_nonce and the token stay usable', async () => {
    const { token, key, credentialId } = await freshToken();
    const cNonce = await nonce();
    const other = await credentialRequest(token, requestBody(proof(holderKey(), cNonce)));
    expectOAuthError(other, 400, 'invalid_proof');
    expect((await credentialRow(credentialId)).status).toBe('pending');
    const res = await credentialRequest(token, requestBody(proof(key, cNonce)));
    expect(res.status, res.text).toBe(200);
    remember(res.body.credentials[0].credential);
  });

  it.each(['Bearer', 'bearer'])(
    'the %s scheme is refused for a DPoP-bound token (§7.2), with or without a proof',
    async (scheme) => {
      const { token, key } = await freshToken();
      for (const withProof of [true, false]) {
        const req = request(t.app)
          .post(`${path(EMPLOYER)}/credential`)
          .set('Authorization', `${scheme} ${token}`);
        if (withProof) {
          req.set('DPoP', dpopProof(key, `${EMPLOYER}/credential`, await dpopNonce(), {}, token));
        }
        const res = await req.send(requestBody(proof(key, await nonce())));
        expectOAuthError(res, 401, 'invalid_token');
        expect(res.headers['www-authenticate']).toMatch(/^DPoP error="invalid_token", /);
      }
      expect((await collect(token)).res.status).toBe(200);
    },
  );

  it('two Authorization headers: 400, neither is chosen', async () => {
    const { token } = await freshToken();
    const res = await request(t.app)
      .post(`${path(EMPLOYER)}/credential`)
      .set('Authorization', [`DPoP ${token}`, `Bearer ${token}`] as never)
      .send({});
    expectOAuthError(res, 400, 'invalid_request');
    expect(res.headers['www-authenticate']).toMatch(/^DPoP error="invalid_request", /);
  });

  it('the credential endpoint needs a proof with the ath of this token', async () => {
    const { token, key } = await freshToken();
    const other = await freshToken(key);
    const body = requestBody(proof(key, await nonce()));
    for (const dpop of [
      null,
      { payload: { ath: undefined } },
      { payload: { ath: athOf(other.token) } }, // §7: a proof for another token of the same key
      { payload: { ath: token } },
      { payload: { ath: '' } },
    ]) {
      const res = await credentialRequest(token, body, EMPLOYER, t.app, { dpop });
      expectOAuthError(res, 401, 'invalid_dpop_proof');
    }
    expect((await credentialRequest(token, body)).status).toBe(200);
  });

  it('a token made before migration 0010 (no key) is never accepted', async () => {
    const { token, offerId } = await freshToken();
    await t.database.db
      .update(issuanceAccessTokens)
      .set({ dpopJkt: null })
      .where(eq(issuanceAccessTokens.offerId, offerId));
    expectOAuthError((await collect(token)).res, 401, 'invalid_token');
  });

  it('concurrent redemptions of one code by two keys: one token, of the winner’s key', async () => {
    const { code, offerId } = await freshOffer();
    const contenders = [holderKey(), holderKey()];
    const results = await Promise.all(
      contenders.map((key) => tokenRequest(codeForm(code), EMPLOYER, key)),
    );
    const winner = results.findIndex((res) => res.status === 200);
    expect(results.filter((res) => res.status === 200)).toHaveLength(1);
    expectOAuthError(results[1 - winner]!, 400, 'invalid_grant');
    const [row] = await t.database.db
      .select()
      .from(issuanceAccessTokens)
      .where(eq(issuanceAccessTokens.offerId, offerId));
    expect(row!.dpopJkt).toBe(computeEcJwkThumbprint(contenders[winner]!.publicJwk as never));
  });
});

// ---------------------------------------------------------------------------------------------
describe('delivery: the response and the credential', () => {
  it.each([
    ['employer-a', EMPLOYER, 'EmploymentCredential'],
    ['bank-a', BANK, 'KYCCredential'],
  ] as const)('%s: format, header, claims and cnf', async (issuerId, issuer, type) => {
    const key = holderKey();
    let credentialId: string;
    let code: string;
    if (issuerId === 'employer-a') {
      ({ credentialId, code } = await freshOffer());
    } else {
      await t.database.db
        .update(credentialRecords)
        .set({ status: 'revoked', revokedAt: now(), revocationReason: 'other' })
        .where(
          and(eq(credentialRecords.issuerId, 'bank-a'), eq(credentialRecords.status, 'valid')),
        );
      const [customer] = await t.database.db
        .select()
        .from(holders)
        .where(eq(holders.issuerId, 'bank-a'));
      const made = await staffPost('/credentials', tokens.bankAdmin, { holderId: customer!.id });
      expect(made.status, made.text).toBe(201);
      ({ credentialId, code } = await newOffer(made.body.id, tokens.bankAdmin));
    }
    const token = await redeem(code, issuer, key);
    const jwt = proof(key, await nonce(issuer), { payload: { aud: issuer } });
    const res = await credentialRequest(token, requestBody(jwt, type), issuer);

    // OpenID4VCI 1.0 §8.3: 200, application/json, the credentials array and nothing else
    expect(res.status, res.text).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json(;|$)/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body)).toEqual(['credentials']);
    expect(res.body.credentials).toHaveLength(1);
    expect(Object.keys(res.body.credentials[0])).toEqual(['credential']);
    const sdJwt = remember(res.body.credentials[0].credential as string);
    expect(sdJwt.endsWith('~')).toBe(true); // Appendix A.3.4: an SD-JWT without key binding

    const header = partOf(sdJwt, 0);
    const record = await credentialRow(credentialId);
    expect(header).toEqual({ alg: 'RS256', typ: 'dc+sd-jwt', kid: record.issuerKid });
    expect((await verifiedByJwks(sdJwt, issuer)).valid).toBe(true);

    const payload = payloadOf(sdJwt);
    const meta = await request(t.app).get(`/.well-known/openid-credential-issuer${path(issuer)}`);
    expect(payload.iss).toBe(meta.body.credential_issuer);
    expect(payload.vct).toBe(meta.body.credential_configurations_supported[type].vct);
    expect(payload.jti).toBe(credentialId);
    expect(payload.iat).toBe(Math.floor(record.issuedAt!.getTime() / 1000));
    expect(payload.exp).toBe(record.expiresAt.getTime() / 1000);
    // SD-JWT VC draft 27 §2.2.2.3 and RFC 7800 §3.2: cnf.jwk, the public members only
    expect(Object.keys(payload.cnf)).toEqual(['jwk']);
    const { kty, crv, x, y } = key.publicJwk;
    expect(payload.cnf.jwk).toEqual({ kty, crv, x, y });
    // one key: DPoP jkt = key proof = cnf = what the issuer recorded
    const jkt = computeEcJwkThumbprint(key.publicJwk as never);
    expect(computeEcJwkThumbprint(payload.cnf.jwk)).toBe(jkt);
    expect(record.holderKeyThumbprint).toBe(jkt);
    // every subject claim is a disclosure, none is visible
    const visible = Object.keys(payload).filter((name) => !name.startsWith('_sd'));
    for (const name of loadCredentialSchemas().metadata(type).selectivelyDisclosable) {
      expect(visible).not.toContain(name);
    }
  });

  it('private members in the proof’s jwk never reach cnf: the request is refused', async () => {
    const { token, key, credentialId } = await freshToken();
    const jwt = proof(key, await nonce(), { header: { jwk: key.privateJwk } });
    expectOAuthError(await credentialRequest(token, requestBody(jwt)), 400, 'invalid_proof');
    expect((await credentialRow(credentialId)).status).toBe('pending');
  });

  it('deferred issuance does not exist (§8.3, §9): no endpoint, no metadata, no transaction_id', async () => {
    const meta = await request(t.app).get(`/.well-known/openid-credential-issuer${path(EMPLOYER)}`);
    for (const name of [
      'deferred_credential_endpoint',
      'notification_endpoint',
      'credential_response_encryption',
      'batch_credential_issuance',
    ]) {
      expect(meta.body).not.toHaveProperty(name);
    }
    for (const name of ['deferred_credential', 'deferred', 'notification']) {
      expect(
        (
          await request(t.app)
            .post(`${path(EMPLOYER)}/${name}`)
            .send({})
        ).status,
      ).toBe(404);
    }
    // a transaction_id in the request is ignored like any unknown parameter: no proofs, no credential
    const { token } = await freshToken();
    const res = await credentialRequest(token, { transaction_id: 'x' });
    expectOAuthError(res, 400, 'invalid_credential_request');
    const sources = ['services/openid4vci.service.ts', 'routes/openid4vci.routes.ts'].map((file) =>
      readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'),
    );
    for (const source of sources) expect(source).not.toMatch(/transaction_id|status\(202\)/);
  });

  // (superseded: only a delivered credential can be reissued, see "refused after a revocation, and after a reissue")
  it('a credential revoked before the first delivery is not delivered', async () => {
    const revoked = await freshToken();
    await staffPost(`/credentials/${revoked.credentialId}/revoke`, tokens.employerAdmin, {
      reason: 'issued_in_error',
    });
    expectOAuthError((await collect(revoked.token)).res, 401, 'invalid_token');
    expect((await credentialRow(revoked.credentialId)).issuedAt).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('re-delivery (Decision 032)', () => {
  const sdJwtOf = (res: request.Response) => {
    expect(res.status, res.text).toBe(200);
    return remember(res.body.credentials[0].credential as string);
  };
  const delivered = async () => {
    const fresh = await freshToken();
    return { ...fresh, first: sdJwtOf((await collect(fresh.token)).res) };
  };

  it('the same credential again: same id, dates, claims and cnf, new salts; both verify', async () => {
    const { token, key, credentialId, offerId, first } = await delivered();
    offset = 100_000; // a little later: iat must not move
    const second = sdJwtOf((await collect(token)).res);
    const third = sdJwtOf((await collect(token)).res);

    const jkt = computeEcJwkThumbprint(key.publicJwk as never);
    const salts = new Set<string>();
    const digests = new Set<string>();
    const decoded = await Promise.all([first, second, third].map((sdJwt) => decodeSdJwt(sdJwt)));
    for (const [n, copy] of [first, second, third].entries()) {
      const { _sd: sd, ...payload } = payloadOf(copy);
      const { _sd: _first, ...original } = payloadOf(first);
      expect(payload).toEqual(original); // iss, vct, jti, iat, exp, cnf, status …
      expect(payload.jti).toBe(credentialId);
      expect(computeEcJwkThumbprint(payload.cnf.jwk)).toBe(jkt);
      expect(decoded[n]!.claims).toEqual(decoded[0]!.claims);
      const { valid, errors } = await verifiedByJwks(copy);
      expect(errors).toEqual([]);
      expect(valid).toBe(true);
      for (const { salt } of decoded[n]!.disclosures) salts.add(salt);
      for (const digest of sd as string[]) digests.add(digest);
    }
    const perCopy = decoded[0]!.disclosures.length;
    expect(perCopy).toBeGreaterThan(5);
    expect(salts.size).toBe(3 * perCopy);
    expect(digests.size).toBeGreaterThanOrEqual(3 * perCopy);
    expect(new Set([first, second, third]).size).toBe(3);

    // one credential for everyone else
    const status = await request(t.app).get(`/api/v1/status/${credentialId}`);
    expect(status.body.status).toBe('valid');
    const list = await staffGet(`/credentials?q=${credentialId}`, tokens.employerOfficer);
    expect(list.body.credentials.map((c: { id: string }) => c.id)).toEqual([credentialId]);
    expect((await tokenRow(offerId)).deliveries).toBe(3);
  });

  it('is recorded as an event without a status change; the record and the counts stay', async () => {
    const { token, credentialId, offerId } = await delivered();
    const record = await credentialRow(credentialId);
    const offer = await offerRow(offerId);
    const used = (await tokenRow(offerId)).usedAt;
    const counts = (await staffGet('/dashboard/summary', tokens.employerOfficer)).body.counts;
    await collect(token);
    expect(await credentialRow(credentialId)).toEqual(record);
    expect(await offerRow(offerId)).toEqual(offer);
    expect((await tokenRow(offerId)).usedAt).toEqual(used);
    expect((await staffGet('/dashboard/summary', tokens.employerOfficer)).body.counts).toEqual(
      counts,
    );
    const events = await staffGet(`/credentials/${credentialId}/events`, tokens.employerOfficer);
    expect(events.body.events.at(-1)).toMatchObject({
      fromStatus: 'valid',
      toStatus: 'valid',
      reason: 'redelivered',
      staff: null,
    });
    const line = logs().find(
      (l) => l.msg === 'Credential delivered to a wallet again' && l.credentialId === credentialId,
    );
    expect(line).toMatchObject({ offerId, delivery: 2, issuerId: 'employer-a' });
  });

  it('the 4th request is refused', async () => {
    const { token, credentialId } = await delivered();
    expect((await collect(token)).res.status).toBe(200);
    expect((await collect(token)).res.status).toBe(200);
    expectOAuthError((await collect(token)).res, 401, 'invalid_token');
    expect((await eventsOf(credentialId)).filter((e) => e.reason === 'redelivered')).toHaveLength(
      2,
    );
  });

  it('refused once the access token has expired (exactly at its expiry)', async () => {
    const { token, offerId, credentialId } = await delivered();
    offset = (await tokenRow(offerId)).expiresAt.getTime() - Date.now();
    expectOAuthError((await collect(token)).res, 401, 'invalid_token');
    expect(await eventsOf(credentialId)).toHaveLength(2);
  });

  it('refused after a revocation, and after a reissue (superseded)', async () => {
    const revoked = await delivered();
    await staffPost(`/credentials/${revoked.credentialId}/revoke`, tokens.employerAdmin, {
      reason: 'issued_in_error',
    });
    const superseded = await delivered();
    const reissue = await staffPost(
      `/credentials/${superseded.credentialId}/reissue`,
      tokens.employerOfficer,
      { reason: 'details_changed' },
    );
    expect(reissue.status, reissue.text).toBe(201);
    for (const { token, offerId } of [revoked, superseded]) {
      expectOAuthError((await collect(token)).res, 400, 'credential_request_denied');
      expect((await tokenRow(offerId)).deliveries).toBe(1);
    }
  });

  it('refused once the credential itself has expired', async () => {
    const { token, credentialId } = await delivered();
    await t.database.db
      .update(credentialRecords)
      .set({ issuedAt: new Date(Date.now() - 5000), expiresAt: new Date(Date.now() - 1000) })
      .where(eq(credentialRecords.id, credentialId));
    expectOAuthError((await collect(token)).res, 400, 'credential_request_denied');
  });

  it('another key always fails: DPoP, key proof, and the record’s own key', async () => {
    const { token, key, credentialId, offerId } = await delivered();
    const thief = holderKey();
    const stolen = requestBody(proof(thief, await nonce()));
    expectOAuthError(
      await credentialRequest(token, stolen, EMPLOYER, t.app, { key: thief }),
      401,
      'invalid_token',
    );
    expectOAuthError(
      await credentialRequest(token, requestBody(proof(thief, await nonce()))),
      400,
      'invalid_proof',
    );
    // second line of defence: the record names another key than the token
    await t.database.db
      .update(credentialRecords)
      .set({ holderKeyThumbprint: computeEcJwkThumbprint(thief.publicJwk as never) })
      .where(eq(credentialRecords.id, credentialId));
    expectOAuthError((await collect(token)).res, 400, 'credential_request_denied');
    await t.database.db
      .update(credentialRecords)
      .set({ holderKeyThumbprint: computeEcJwkThumbprint(key.publicJwk as never) })
      .where(eq(credentialRecords.id, credentialId));
    expect((await tokenRow(offerId)).deliveries).toBe(1);
    expect((await collect(token)).res.status).toBe(200);
  });

  it('every proof must be fresh: an old c_nonce, an old DPoP proof', async () => {
    const { token, key } = await freshToken();
    const body = requestBody(proof(key, await nonce()));
    const dpop = dpopProof(key, `${EMPLOYER}/credential`, await dpopNonce(), {}, token);
    sdJwtOf(await credentialRequest(token, body, EMPLOYER, t.app, { dpop }));
    expectOAuthError(
      await credentialRequest(token, body, EMPLOYER, t.app, { dpop }),
      401,
      'invalid_dpop_proof',
    );
    expectOAuthError(await credentialRequest(token, body), 400, 'invalid_nonce');
    expectOAuthError(
      await credentialRequest(
        token,
        requestBody(proof(key, await nonce(), { payload: { iat: nowSeconds() - 120 } })),
      ),
      400,
      'invalid_proof',
    );
  });

  it('the claims are those of the first signing, also if the holder record changed', async () => {
    const { token, credentialId, first } = await delivered();
    const { holderId } = await credentialRow(credentialId);
    await t.database.db
      .update(holders)
      .set({ claims: { ...EMPLOYEE_CLAIMS, designation: 'Changed meanwhile' } })
      .where(eq(holders.id, holderId));
    const again = sdJwtOf((await collect(token)).res);
    expect((await decodeSdJwt(again)).claims).toEqual((await decodeSdJwt(first)).claims);
  });

  it('after a key rotation: signed with the new active key, and it verifies', async () => {
    const { token, credentialId, first } = await delivered();
    expect((await staffPost('/issuers/employer-a/keys', tokens.employerAdmin)).status).toBe(201);
    const again = sdJwtOf((await collect(token)).res);
    expect(partOf(again, 0).kid).not.toBe(partOf(first, 0).kid);
    for (const copy of [first, again]) expect((await verifiedByJwks(copy)).valid).toBe(true);
    expect((await credentialRow(credentialId)).issuerKid).toBe(partOf(first, 0).kid);
  });

  it('an unavailable issuer key: 503, and the delivery is not counted', async () => {
    const { token, key, offerId, credentialId } = await delivered();
    const { app } = secondApp(
      {},
      {
        keyStore: {
          getSigningKey: () =>
            Promise.reject(new KeyStoreError('KEY_NOT_FOUND', 'employer-a', 'kid-1')),
        } as unknown as KeyStore,
      },
    );
    const body = requestBody(proof(key, await nonce()));
    expectOAuthError(
      await credentialRequest(token, body, EMPLOYER, app),
      503,
      'temporarily_unavailable',
    );
    expect((await tokenRow(offerId)).deliveries).toBe(1);
    expect(await eventsOf(credentialId)).toHaveLength(2);
  });

  it('a revocation that comes while signing wins: nothing is delivered or counted', async () => {
    const { token, key, offerId, credentialId } = await delivered();
    const { createCredentialsService } = await import('../src/services/credentials.service.js');
    const { createKeyStore } = await import('../src/keys/key-store.js');
    const store = createKeyStore({
      db: t.database.db,
      source: 'file',
      keysDir,
      passphrase: CONFIG.ISSUER_KEY_PASSPHRASE,
    });
    const real = createCredentialsService(t.database.db, loadCredentialSchemas(), {
      keyStore: {
        ...store,
        getSigningKey: async (issuerId: string) => {
          await t.database.db
            .update(credentialRecords)
            .set({ status: 'revoked', revokedAt: now(), revocationReason: 'other' })
            .where(eq(credentialRecords.id, credentialId));
          return store.getSigningKey(issuerId);
        },
      },
      publicBaseUrl: BASE_URL,
      now,
    });
    const count = { calls: 0 };
    await expect(
      real.redeliver(credentialId, key.publicJwk, {
        inTransaction: async () => void (count.calls += 1),
      }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_REDELIVERABLE' });
    expect(count.calls).toBe(0);
    expect((await tokenRow(offerId)).deliveries).toBe(1);
    expectOAuthError((await collect(token)).res, 400, 'credential_request_denied');
  });

  it('an unknown credential cannot be delivered again', async () => {
    const { createCredentialsService } = await import('../src/services/credentials.service.js');
    const service = createCredentialsService(t.database.db, loadCredentialSchemas(), {
      keyStore: {} as KeyStore,
      publicBaseUrl: BASE_URL,
    });
    await expect(
      service.redeliver(randomUUID(), holderKey().publicJwk, { inTransaction: async () => {} }),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' });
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
    const body = requestBody(proof(keyOf(token), await nonce()));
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
    const body = requestBody(proof(keyOf(token), await nonce()));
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
      'dpop',
      'dpopNonce',
    ]) {
      captured.logger.info({ [name]: value, body: { [name]: value } }, name);
    }
    expect(captured.lines()).toHaveLength(13);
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
      'issuance_dpop_nonces',
      'issuance_dpop_proofs',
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
