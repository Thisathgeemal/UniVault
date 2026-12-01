/**
 * Verifiable identity of verifiers (Decision 039): the re-verification rule and its audit, the operator's
 * command, signing keys and rotation, public and signed metadata, signed request objects.
 */
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  computeEcJwkThumbprint,
  verifyEs256Jwt,
  verifyJwt,
  type EcPublicJwk,
} from '@univault/crypto-core/node';
import { eq } from 'drizzle-orm';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  issuerKeys,
  platformKeys,
  verifierKeys,
  verifierProfileChangeEvents,
  verifierProfiles,
  verifierVerificationEvents,
} from '../src/db/schema.js';
import {
  createKeyStore,
  KeyStoreError,
  PLATFORM_KEY_OWNER,
  verifierKeyOwner,
  type KeyStore,
} from '../src/keys/key-store.js';
import { createIssuerKeysService } from '../src/services/issuer-keys.service.js';
import {
  createRequestObjectSigner,
  REQUEST_OBJECT_TYP,
  SELF_ISSUED_AUDIENCE,
  VERIFIER_ATTESTATION_TYP,
} from '../src/services/request-object.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import {
  createVerifierMetadataService,
  VERIFIER_METADATA_TYP,
} from '../src/services/verifier-metadata.service.js';
import { printable, setVerification } from '../src/services/verifier-profile.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { testConfig } from './helpers.js';

const BASE = 'https://univault.example';
const PASSPHRASE = 'verifier-identity-passphrase';
const AGENCY = 'agency-a';
const NOW = new Date('2026-12-02T08:00:00.000Z');
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

let t: AuthedTestApp;
let keysDir: string;
let store: KeyStore;
let keys: ReturnType<typeof createVerifierKeysService>;
let admin: string;
let officer: string;
const logged: string[] = [];

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-verifier-keys-'));
  t = await authedTestApp(
    { PUBLIC_BASE_URL: BASE, ISSUER_KEYS_DIR: keysDir, ISSUER_KEY_PASSPHRASE: PASSPHRASE },
    pino({ level: 'debug' }, { write: (line: string) => void logged.push(line) }),
    { now: () => NOW },
  );
  store = createKeyStore({ db: t.database.db, source: 'file', keysDir, passphrase: PASSPHRASE });
  keys = createVerifierKeysService(t.database.db, { keyStore: store });
  admin = await t.tokenFor(STAFF.agencyAdmin, 'verifier');
  officer = await t.tokenFor(STAFF.agencyOfficer, 'verifier');
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});

const get = (path: string, token: string) =>
  request(t.app).get(`/api/v1${path}`).set(bearer(token));
const patch = (body: object, token = admin) =>
  request(t.app).patch('/api/v1/verifier/profile').set(bearer(token)).send(body);
const verify = (organisationId = AGENCY, to: 'verified' | 'unverified' = 'verified') =>
  setVerification(t.database.db, { organisationId, to, operator: 'operator-x' });
const metadataPath = (id: string) => `/.well-known/univault-verifier/api/v1/verifiers/${id}`;
const metadata = (id = AGENCY) => request(t.app).get(metadataPath(id));
const signedMetadata = (id = AGENCY) =>
  request(t.app)
    .get(metadataPath(id))
    .set('Accept', 'application/jwt')
    .buffer(true)
    .parse((res, callback) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => callback(null, text));
    });
const platformJwks = async () =>
  (await request(t.app).get('/.well-known/univault-platform')).body.jwks.keys as EcPublicJwk[];

// ---------------------------------------------------------------------------
describe('the re-verification rule', () => {
  beforeEach(() => verify());

  it.each([
    ['displayName', { displayName: 'Another name' }],
    ['displayNameSi', { displayNameSi: 'වෙනත් නමක්' }],
    ['legalName', { legalName: 'Another Limited' }],
    ['website', { website: 'https://another.example/' }],
    ['website (removed)', { website: null }],
  ])('%s: a change takes the verification away', async (_field, change) => {
    const before = (await get('/verifier/profile', admin)).body.profile;
    expect(before.verificationStatus).toBe('verified');
    const { profile } = (await patch(change)).body;
    expect(profile).toMatchObject({ verificationStatus: 'unverified', verifiedAt: null });
    expect((await metadata()).body.verification_status).toBe('unverified');
    await patch({ website: 'https://lanka-talent-bridge.example/' });
  });

  it('the other fields do not, and neither does saving the same values', async () => {
    const { profile } = (await get('/verifier/profile', admin)).body;
    const res = await patch({
      displayName: profile.displayName,
      displayNameSi: profile.displayNameSi,
      legalName: ` ${profile.legalName} `,
      website: profile.website,
      purpose: 'Another purpose',
      privacyPolicyUrl: 'https://another.example/privacy',
      businessRegistrationNo: 'PV 9',
      contactEmail: 'other@another.example',
    });
    expect(res.status).toBe(200);
    expect(res.body.profile).toMatchObject({
      verificationStatus: 'verified',
      verifiedAt: profile.verifiedAt,
      purpose: 'Another purpose',
    });
  });

  it('a verifier cannot get it back by changing the name back', async () => {
    const { displayName } = (await get('/verifier/profile', admin)).body.profile;
    await patch({ displayName: 'For a moment' });
    const { profile } = (await patch({ displayName })).body;
    expect(profile).toMatchObject({ displayName, verificationStatus: 'unverified' });
  });

  it('an unverified profile that changes is no second event', async () => {
    await verify(AGENCY, 'unverified');
    const count = async () =>
      (await t.database.db.select().from(verifierVerificationEvents)).length;
    const before = await count();
    await patch({ legalName: 'Yet Another Limited' });
    expect(await count()).toBe(before);
  });
});

// ---------------------------------------------------------------------------
describe('the audit trail', () => {
  it('has field names, staff and time, never a value; an edit without a change writes nothing', async () => {
    const before = await t.database.db.select().from(verifierProfileChangeEvents);
    await patch({ purpose: 'SECRET-PURPOSE', contactEmail: 'secret@agency.example' });
    await patch({ purpose: 'SECRET-PURPOSE' });
    const after = await t.database.db.select().from(verifierProfileChangeEvents);
    expect(after).toHaveLength(before.length + 1);
    expect(after.at(-1)).toMatchObject({
      organisationId: AGENCY,
      changedFields: ['purpose', 'contact_email'],
      createdAt: NOW,
    });
    expect(JSON.stringify(after)).not.toMatch(/SECRET|secret@/);
    expect(logged.join('')).not.toMatch(/SECRET|secret@/);
  });

  it('the history for staff: both kinds, newest first, no operator and no value', async () => {
    await verify(AGENCY, 'unverified');
    await verify();
    for (const token of [admin, officer]) {
      const res = await get('/verifier/profile/history', token);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const history = res.body.history as { type: string; at: string }[];
      expect(history.length).toBeLessThanOrEqual(50);
      expect(history.map((e) => e.at)).toEqual([...history.map((e) => e.at)].sort().reverse());
      expect(history.find((e) => e.type === 'verified')).toEqual({
        type: 'verified',
        at: expect.any(String),
      });
      expect(history.find((e) => e.type === 'changed')).toEqual({
        type: 'changed',
        fields: expect.any(Array),
        staffName: 'Lanka Talent Bridge Recruitment (Demo) Admin',
        at: expect.any(String),
      });
      expect(JSON.stringify(history)).not.toMatch(/operator-x|SECRET|secret@/);
    }
  });

  it('shows nothing of another organisation, and a removed verification after the change that caused it', async () => {
    const shop = await t.tokenFor(STAFF.shopAdmin, 'verifier');
    await patch({ displayName: 'New shop name' }, shop);
    const { history } = (await get('/verifier/profile/history', shop)).body;
    // everything of the agency happened before: the seed's verification, then these two
    expect(history.map((e: { type: string }) => e.type).slice(0, 3)).toEqual(
      expect.arrayContaining(['unverified', 'changed', 'verified']),
    );
    const at = (type: string) =>
      history.findIndex((e: { type: string }) => e.type === type) as number;
    expect(at('unverified')).toBeLessThan(at('changed'));
    expect(history).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
describe('org:verify and org:unverify', () => {
  it('record who and when, once per change, and say what was vouched for', async () => {
    await verify(AGENCY, 'unverified');
    const at = new Date('2026-12-02T09:00:00.000Z');
    const result = await setVerification(t.database.db, {
      organisationId: AGENCY,
      to: 'verified',
      operator: '  Nimali  ',
      now: at,
    });
    const [profile] = await t.database.db
      .select()
      .from(verifierProfiles)
      .where(eq(verifierProfiles.organisationId, AGENCY));
    expect(result).toEqual({
      organisationId: AGENCY,
      changed: true,
      displayName: profile!.displayName,
      displayNameSi: profile!.displayNameSi,
      legalName: profile!.legalName,
      businessRegistrationNo: profile!.businessRegistrationNo,
      website: profile!.website,
    });
    expect(profile).toMatchObject({ verificationStatus: 'verified', verifiedAt: at });
    const events = () =>
      t.database.db
        .select()
        .from(verifierVerificationEvents)
        .where(eq(verifierVerificationEvents.organisationId, AGENCY));
    const before = await events();
    expect(before).toContainEqual(
      expect.objectContaining({
        toStatus: 'verified',
        cause: 'cli',
        operator: 'Nimali',
        createdAt: at,
      }),
    );
    expect((await verify()).changed).toBe(false);
    expect(await events()).toHaveLength(before.length);
  });

  it.each([
    ['an issuer that does not verify', 'employer-a', /not an organisation that verifies/],
    ['an unknown organisation', 'nobody-x', /not an organisation that verifies/],
  ])('refuse %s', async (_label, id, message) => {
    await expect(verify(id)).rejects.toThrow(message);
  });

  it('refuse a verifier without a profile, a registration number or a website, and no operator', async () => {
    const bank = eq(verifierProfiles.organisationId, 'bank-a');
    const set = (values: object) => t.database.db.update(verifierProfiles).set(values).where(bank);
    const number = { businessRegistrationNo: 'PQ 1' };
    await verify('bank-a', 'unverified');
    await set({ businessRegistrationNo: null });
    await expect(verify('bank-a')).rejects.toThrow(/registration number and a website/);
    await set({ ...number, website: null });
    await expect(verify('bank-a')).rejects.toThrow(/registration number and a website/);
    await expect(
      setVerification(t.database.db, { organisationId: 'bank-a', to: 'verified', operator: ' ' }),
    ).rejects.toThrow(/operator/);
    await t.database.db.delete(verifierProfiles).where(bank);
    await expect(verify('bank-a')).rejects.toThrow(/has not saved a profile/);
  });

  it('print no control or direction characters', () => {
    expect(printable(null)).toBe('–');
    expect(printable('A\u001b[31mB\u202eC ප්‍ර')).toBe('A[31mBC ප්‍ර');
  });
});

// ---------------------------------------------------------------------------
describe('signing keys', () => {
  it('keys:init: every verifier and the platform without one, not the other issuers', async () => {
    expect(await keys.verifiersWithoutActiveKey()).toEqual([AGENCY, 'bank-a', 'phone-shop-a']);
    expect(await keys.platformHasKey()).toBe(false);
    for (const id of await keys.verifiersWithoutActiveKey()) await keys.generateForVerifier(id);
    await keys.generateForPlatform();
    expect(await keys.verifiersWithoutActiveKey()).toEqual([]);
    expect(await keys.platformHasKey()).toBe(true);
    await expect(keys.generateForVerifier('employer-a')).rejects.toMatchObject({ status: 404 });
    await expect(keys.generateForVerifier('nobody-x')).rejects.toMatchObject({ status: 404 });
  });

  it('the files are encrypted, and the database has public parts only', async () => {
    const files = await readdir(keysDir);
    expect(files.filter((f) => f.endsWith('.private.pem'))).toHaveLength(4);
    const rows = [
      ...(await t.database.db.select().from(verifierKeys)),
      ...(await t.database.db.select().from(platformKeys)),
    ];
    for (const row of rows) {
      expect(Object.keys(row.publicJwk).sort()).toEqual([
        'alg',
        'crv',
        'kid',
        'kty',
        'use',
        'x',
        'y',
      ]);
      expect(computeEcJwkThumbprint(row.publicJwk as never)).toBe(row.kid);
    }
    expect(new Set(rows.map((r) => r.kid)).size).toBe(4);
  });

  it('the start-up check loads them all; a bank has a key of each kind', async () => {
    await createIssuerKeysService(t.database.db, {
      keyStore: store,
      publicBaseUrl: BASE,
    }).generateKey('bank-a');
    const fresh = createKeyStore({
      db: t.database.db,
      source: 'file',
      keysDir,
      passphrase: PASSPHRASE,
    });
    expect(await fresh.init()).toMatchObject({ activeKeys: 5, loaded: 5, failures: [] });
    const issuer = await fresh.getSigningKey('bank-a');
    const verifier = await fresh.getSigningKey(verifierKeyOwner('bank-a'));
    const platform = await fresh.getSigningKey(PLATFORM_KEY_OWNER);
    expect(issuer.privateKey.asymmetricKeyType).toBe('rsa');
    for (const key of [verifier, platform]) expect(key.privateKey.asymmetricKeyType).toBe('ec');
    expect(new Set([issuer.kid, verifier.kid, platform.kid]).size).toBe(3);
  });

  it('the bundle carries them, and env mode loads them from it', async () => {
    const path = join(keysDir, 'bundle.b64');
    const { keys: bundled } = await store.writeBundle(path);
    expect(bundled.map((k) => k.issuerId)).toEqual([
      'bank-a',
      'platform:univault',
      'verifier:agency-a',
      'verifier:bank-a',
      'verifier:phone-shop-a',
    ]);
    const { readFile } = await import('node:fs/promises');
    const env = createKeyStore({
      db: t.database.db,
      source: 'env',
      keysDir: 'nowhere',
      passphrase: PASSPHRASE,
      bundle: await readFile(path, 'utf8'),
    });
    expect(await env.init()).toMatchObject({ activeKeys: 5, loaded: 5 });
    await rm(path);
    await expect(env.createKeyPair('ES256')).rejects.toMatchObject({ status: 409 });
  });

  it('a key file of another kind or of another verifier is refused, with ids only', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'univault-verifier-bad-'));
    const { readFile } = await import('node:fs/promises');
    const kidOf = async (id: string) =>
      (
        await t.database.db.select().from(verifierKeys).where(eq(verifierKeys.organisationId, id))
      )[0]!.kid;
    const pem = (kid: string) => readFile(join(keysDir, `${kid}.private.pem`));
    const [rsa] = await t.database.db.select().from(issuerKeys);
    const agency = await kidOf(AGENCY);
    const bad = createKeyStore({
      db: t.database.db,
      source: 'file',
      keysDir: dir,
      passphrase: PASSPHRASE,
      retryBackoffSeconds: 0,
    });
    const code = async () =>
      bad.getSigningKey(verifierKeyOwner(AGENCY)).then(
        () => null,
        (err: KeyStoreError) => [err.code, err.message],
      );
    expect((await code())![0]).toBe('KEY_NOT_FOUND');
    await writeFile(join(dir, `${agency}.private.pem`), await pem(rsa!.kid));
    const wrongKind = await code();
    expect(wrongKind![0]).toBe('KEY_SOURCE_INVALID');
    expect(wrongKind![1]).toContain('verifier:agency-a');
    expect(wrongKind![1]).not.toContain(dir);
    await writeFile(join(dir, `${agency}.private.pem`), await pem(await kidOf('bank-a')));
    expect((await code())![0]).toBe('KEY_KID_MISMATCH');
    await writeFile(join(dir, `${agency}.private.pem`), await pem(agency));
    const [row] = await t.database.db
      .select()
      .from(verifierKeys)
      .where(eq(verifierKeys.kid, agency));
    const other = await t.database.db
      .select()
      .from(verifierKeys)
      .where(eq(verifierKeys.organisationId, 'bank-a'));
    const setJwk = (publicJwk: Record<string, unknown>) =>
      t.database.db.update(verifierKeys).set({ publicJwk }).where(eq(verifierKeys.kid, agency));
    await setJwk({ ...row!.publicJwk, x: other[0]!.publicJwk.x });
    expect((await code())![0]).toBe('KEY_PUBLIC_MISMATCH');
    await setJwk(row!.publicJwk);
    expect(await code()).toBeNull();
    await rm(dir, { recursive: true, force: true });
  });

  it('GET /verifier/keys: ids, status and dates for every verifier role, no key material', async () => {
    for (const token of [admin, officer]) {
      const res = await get('/verifier/keys', token);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        verifierId: `${BASE}/api/v1/verifiers/agency-a`,
        metadataUri: `${BASE}/.well-known/univault-verifier/api/v1/verifiers/agency-a`,
        keys: [
          {
            kid: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
            alg: 'ES256',
            status: 'active',
            createdAt: expect.any(String),
            retiredAt: null,
          },
        ],
      });
    }
  });

  it('POST /verifier/keys: admin only, own organisation only; the old key is retired and no longer published', async () => {
    const refused = await request(t.app).post('/api/v1/verifier/keys').set(bearer(officer));
    expect(refused.status).toBe(403);
    const jwks = async (id: string) =>
      ((await metadata(id)).body.jwks.keys as EcPublicJwk[]).map((k) => k.kid);
    const shop = await jwks('phone-shop-a');
    const [old] = await jwks(AGENCY);
    const res = await request(t.app).post('/api/v1/verifier/keys').set(bearer(admin));
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      kid: expect.any(String),
      alg: 'ES256',
      createdAt: expect.any(String),
      retiredKid: old,
    });
    expect(await jwks(AGENCY)).toEqual([res.body.kid]);
    expect(await jwks('phone-shop-a')).toEqual(shop);
    const list = (await get('/verifier/keys', admin)).body.keys as {
      kid: string;
      status: string;
    }[];
    expect(list.map((k) => [k.kid, k.status])).toEqual([
      [res.body.kid, 'active'],
      [old, 'retired'],
    ]);
    const issuerToken = await t.tokenFor(STAFF.bankAdmin, 'issuer');
    expect(
      (await request(t.app).post('/api/v1/verifier/keys').set(bearer(issuerToken))).status,
    ).toBe(401);
    expect(logged.join('')).not.toMatch(/PRIVATE KEY|"d":/);
  });

  it('without a passphrase: 503, and nothing is written', async () => {
    const app = createApp(
      testConfig({
        JWT_SECRET: 'test-jwt-secret-that-is-long-enough-123456',
        ISSUER_KEYS_DIR: keysDir,
        ISSUER_KEY_PASSPHRASE: '',
      }),
      pino({ level: 'silent' }),
      { database: t.database },
    );
    const before = await t.database.db.select().from(verifierKeys);
    const res = await request(app).post('/api/v1/verifier/keys').set(bearer(admin));
    expect(res.status).toBe(503);
    expect(await t.database.db.select().from(verifierKeys)).toEqual(before);
  });

  it('a key that could not be published leaves no file', async () => {
    const before = (await readdir(keysDir)).length;
    const broken = {
      ...store,
      createKeyPair: store.createKeyPair,
      reload: () => Promise.resolve(),
    } as KeyStore;
    const failing = createVerifierKeysService(
      Object.assign(Object.create(t.database.db) as typeof t.database.db, {
        transaction: () => Promise.reject(new Error('lost')),
      }),
      { keyStore: broken },
    );
    await expect(failing.generateForVerifier(AGENCY)).rejects.toThrow('lost');
    await expect(failing.generateForPlatform()).rejects.toThrow('lost');
    expect((await readdir(keysDir)).length).toBe(before);
  });
});

// ---------------------------------------------------------------------------
describe('public metadata', () => {
  it('has exactly the members, and no personal data or registration number', async () => {
    const res = await metadata();
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.headers.vary).toMatch(/Accept/);
    expect(Object.keys(res.body as object)).toEqual([
      'verifier_id',
      'display_name',
      'display_name_si',
      'legal_name',
      'website',
      'privacy_policy_url',
      'purpose',
      'verification_status',
      'jwks',
    ]);
    expect(res.body.verifier_id).toBe(`${BASE}/api/v1/verifiers/agency-a`);
    expect(res.text).not.toMatch(/@|PV |admin|officer|operator|"d"/);
    for (const key of res.body.jwks.keys as object[])
      expect(Object.keys(key).sort()).toEqual(['alg', 'crv', 'kid', 'kty', 'use', 'x', 'y']);
  });

  it('a verifier without a saved profile has the name of the organisation, unverified', async () => {
    expect((await metadata('bank-a')).body).toMatchObject({
      display_name: 'UniVault Demo Bank',
      legal_name: 'UniVault Demo Bank',
      display_name_si: null,
      website: null,
      verification_status: 'unverified',
    });
  });

  it.each([['employer-a'], ['nobody-x']])('%s is no verifier: 404, in both forms', async (id) => {
    for (const res of [await metadata(id), await signedMetadata(id)]) {
      expect(res.status).toBe(404);
      expect(res.headers['cache-control'] ?? '').not.toContain('max-age=60');
    }
    expect((await metadata(id)).body.error.code).toBe('VERIFIER_NOT_FOUND');
  });

  it('a malformed id is 400; the issuer metadata of a verifier stays unknown', async () => {
    expect((await metadata('Not_An_Id')).status).toBe(400);
    const issuer = await request(t.app).get(
      '/.well-known/openid-credential-issuer/api/v1/issuers/agency-a',
    );
    expect(issuer.status).toBe(404);
  });

  it('signed: by the platform key, typ univault-verifier+jwt, 15 minutes, the same content', async () => {
    const res = await signedMetadata();
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/jwt');
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const platform = await platformJwks();
    expect(platform).toHaveLength(1);
    const result = verifyEs256Jwt(res.body as string, platform, VERIFIER_METADATA_TYP);
    expect(result).toMatchObject({
      valid: true,
      header: { alg: 'ES256', typ: 'univault-verifier+jwt', kid: platform[0]!.kid },
    });
    const iat = NOW.getTime() / 1000;
    expect(result.valid && result.payload).toEqual({
      iss: BASE,
      sub: `${BASE}/api/v1/verifiers/agency-a`,
      iat,
      exp: iat + 900,
      ...((await metadata()).body as object),
    });
    // not by the verifier's own key, and nothing else
    const own = (await metadata()).body.jwks.keys as EcPublicJwk[];
    expect(verifyEs256Jwt(res.body as string, own, VERIFIER_METADATA_TYP)).toEqual({
      valid: false,
      error: 'KEY_ID_MISMATCH',
    });
    expect(verifyEs256Jwt(res.body as string, platform, REQUEST_OBJECT_TYP).valid).toBe(false);
    expect(verifyJwt(res.body as string, [], VERIFIER_METADATA_TYP)).toEqual({
      valid: false,
      error: 'UNSUPPORTED_ALGORITHM',
    });
  });

  it('the platform document: the platform and its active key only; it rotates', async () => {
    const res = await request(t.app).get('/.well-known/univault-platform');
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(Object.keys(res.body as object)).toEqual(['platform', 'jwks']);
    expect(res.body.platform).toBe(BASE);
    const [before] = await platformJwks();
    const rotated = await keys.generateForPlatform();
    expect(rotated.retiredKid).toBe(before!.kid);
    expect((await platformJwks()).map((k) => k.kid)).toEqual([rotated.kid]);
    const token = (await signedMetadata()).body as string;
    expect(verifyEs256Jwt(token, await platformJwks(), VERIFIER_METADATA_TYP).valid).toBe(true);
    expect(verifyEs256Jwt(token, [before!], VERIFIER_METADATA_TYP).valid).toBe(false);
  });

  it('without a platform key: the signed form is 503 and not cacheable, the plain one works', async () => {
    const none = await authedTestApp({ PUBLIC_BASE_URL: BASE });
    const signed = await request(none.app)
      .get(metadataPath(AGENCY))
      .set('Accept', 'application/jwt');
    expect(signed.status).toBe(503);
    expect(signed.body.error.code).toBe('ISSUER_KEY_UNAVAILABLE');
    expect(signed.headers['cache-control'] ?? '').not.toContain('max-age');
    expect((await request(none.app).get(metadataPath(AGENCY))).body.jwks).toEqual({ keys: [] });
    await none.database.close();
  });

  it('without a database: 503', async () => {
    const app = createApp(testConfig(), pino({ level: 'silent' }));
    expect((await request(app).get(metadataPath(AGENCY))).status).toBe(503);
    expect((await request(app).get('/.well-known/univault-platform')).status).toBe(503);
  });
});

// ---------------------------------------------------------------------------
describe('signRequestObject', () => {
  const signer = () =>
    createRequestObjectSigner(t.database.db, {
      keyStore: store,
      metadata: metadataService,
      publicBaseUrl: BASE,
      now: () => NOW,
    });
  const metadataService = {
    metadata: (id: string) =>
      createVerifierMetadataService(t.database.db, {
        keys,
        keyStore: store,
        publicBaseUrl: BASE,
        now: () => NOW,
      }).metadata(id),
  };
  const UNTIL = new Date(NOW.getTime() + 300_000);
  const signed = (id: string) => signer().signRequestObject(id, PAYLOAD, UNTIL);
  /** What a wallet does: the keys of the verifier's metadata, the typ of OpenID4VP. */
  const verifyWith = async (token: string, id: string) =>
    verifyEs256Jwt(token, (await metadata(id)).body.jwks.keys as EcPublicJwk[], REQUEST_OBJECT_TYP);
  const PAYLOAD = {
    response_type: 'vp_token',
    response_uri: `${BASE}/answer`,
    nonce: 'n-1',
    dcql_query: { credentials: [] },
  };

  it('signs with the key of this verifier: typ, kid, client_id, aud and lifetime', async () => {
    const token = await signed(AGENCY);
    const result = await verifyWith(token, AGENCY);
    const iat = NOW.getTime() / 1000;
    expect(result).toEqual({
      valid: true,
      header: {
        alg: 'ES256',
        typ: 'oauth-authz-req+jwt',
        kid: (await store.getSigningKey(verifierKeyOwner(AGENCY))).kid,
        jwt: expect.any(String),
      },
      payload: {
        ...PAYLOAD,
        client_id: `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`,
        aud: SELF_ISSUED_AUDIENCE,
        iat,
        exp: iat + 300,
      },
    });
  });

  it('carries the platform’s attestation of that key, for this address and until the request ends', async () => {
    const token = await signed(AGENCY);
    const request_ = await verifyWith(token, AGENCY);
    if (!request_.valid) throw new Error(request_.error);
    const attestation = verifyEs256Jwt(
      request_.header.jwt as string,
      await platformJwks(),
      VERIFIER_ATTESTATION_TYP,
    );
    const { verifier_id, jwks, ...profile } = (await metadata()).body as {
      verifier_id: string;
      jwks: { keys: EcPublicJwk[] };
    };
    const iat = NOW.getTime() / 1000;
    expect(attestation).toMatchObject({
      valid: true,
      payload: {
        iss: BASE,
        sub: verifier_id,
        iat,
        exp: iat + 300,
        cnf: { jwk: jwks.keys[0] },
        redirect_uris: [PAYLOAD.response_uri],
        ...profile,
      },
    });
    // §5.9.3: the client_id without its prefix is the sub, and the key in cnf verifies the request
    if (!attestation.valid) throw new Error(attestation.error);
    expect(request_.payload.client_id).toBe(
      `verifier_attestation:${String(attestation.payload.sub)}`,
    );
    const { jwk } = attestation.payload.cnf as { jwk: EcPublicJwk };
    expect(verifyEs256Jwt(token, [jwk], REQUEST_OBJECT_TYP).valid).toBe(true);
    expect(Object.keys(jwk)).not.toContain('d');
    expect(JSON.stringify(attestation.payload)).not.toMatch(/registration|contact|@/);
    // neither passes as the other, nor as metadata
    expect(verifyEs256Jwt(request_.header.jwt as string, [jwk], REQUEST_OBJECT_TYP).valid).toBe(
      false,
    );
    expect(
      verifyEs256Jwt(request_.header.jwt as string, await platformJwks(), VERIFIER_METADATA_TYP)
        .valid,
    ).toBe(false);
  });

  it("another verifier's keys, the platform's and an issuer's do not verify it", async () => {
    const token = await signed(AGENCY);
    expect(await verifyWith(token, 'phone-shop-a')).toEqual({
      valid: false,
      error: 'KEY_ID_MISMATCH',
    });
    expect(verifyEs256Jwt(token, await platformJwks(), REQUEST_OBJECT_TYP).valid).toBe(false);
    expect(verifyEs256Jwt(token, await platformJwks(), VERIFIER_METADATA_TYP).valid).toBe(false);
  });

  it.each(['client_id', 'aud', 'iat', 'exp', 'iss'])('a payload cannot set %s', async (name) => {
    await expect(
      signer().signRequestObject(AGENCY, { ...PAYLOAD, [name]: 'x' }, UNTIL),
    ).rejects.toThrow(/must not set/);
  });

  it('only for an organisation that verifies, and only with a usable key', async () => {
    for (const id of ['employer-a', 'nobody-x'])
      await expect(signed(id)).rejects.toMatchObject({ status: 404 });
    const lost = createRequestObjectSigner(t.database.db, {
      keyStore: createKeyStore({
        db: t.database.db,
        source: 'file',
        keysDir: join(keysDir, 'nowhere'),
        passphrase: PASSPHRASE,
      }),
      metadata: metadataService,
      publicBaseUrl: `${BASE}/`,
      now: () => NOW,
    });
    await expect(lost.signRequestObject(AGENCY, PAYLOAD, UNTIL)).rejects.toBeInstanceOf(
      KeyStoreError,
    );
  });

  it('an old key is not used after a rotation', async () => {
    const before = await signed(AGENCY);
    await keys.generateForVerifier(AGENCY);
    expect((await verifyWith(before, AGENCY)).valid).toBe(false);
    expect((await verifyWith(await signed(AGENCY), AGENCY)).valid).toBe(true);
  });

  it('logs nothing of a key or a request', () => {
    expect(logged.join('')).not.toMatch(/PRIVATE KEY|oauth-authz-req|eyJ/);
  });
});
