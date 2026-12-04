/**
 * Checking a wallet's presentation end to end (Decision 043): real credentials signed by the backend's issuance path,
 * a wallet's answer at the response_uri, the session moved to verified or rejected in the same request, the stored
 * result (migration 0019: database rules, retention), GET /verifier/sessions/:id/result (organisation, 409, audit of
 * claim NAMES), replay into another session, revoked and superseded credentials, over-disclosure, and logs that never
 * hold a claim value, a token or a nonce.
 */
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findTemplate } from '@univault/claims-validation/templates';
import { createKeyBindingJwt, createPresentation } from '@univault/crypto-core';
import { count, eq, sql } from 'drizzle-orm';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  credentialRecords,
  credentialStatusEvents,
  verificationDisclosures,
  verificationResults,
  verificationResultViews,
  verificationSessions,
} from '../src/db/schema.js';
import { createKeyStore, VERIFICATION_DATA_KEY } from '../src/keys/key-store.js';
import { openClaims } from '../src/services/disclosure-cipher.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import {
  createCredentialsService,
  type CredentialsService,
} from '../src/services/credentials.service.js';
import { CHECK_IDS, REASON_CODES } from '../src/services/presentation-verification.js';
import { purgeExpiredDisclosures } from '../src/services/verification-results.service.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { dbError } from './db/helpers.js';

const BASE = 'https://univault.example';
const PASSPHRASE = 'verification-results-passphrase';
const NOW = new Date('2026-12-02T08:00:00.000Z');
const HOUR = 3600_000;
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

const recordsOf = (file: string) =>
  (
    JSON.parse(readFileSync(new URL(`./fixtures/seed-data/${file}`, import.meta.url), 'utf8')) as {
      records: { claims: Record<string, unknown> }[];
    }
  ).records;
const EMPLOYEE = recordsOf('employees.json')[0]!.claims;
const CUSTOMER = recordsOf('customers.json')[0]!.claims;

interface Holder {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  sign: (data: Uint8Array) => Uint8Array;
}
function newHolder(): Holder {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return {
    jwk: { kty: 'EC', crv: 'P-256', x, y },
    sign: (data) =>
      new Uint8Array(
        sign('sha256', data, { key: privateKey as KeyObject, dsaEncoding: 'ieee-p1363' }),
      ),
  };
}

let t: AuthedTestApp;
let keysDir: string;
let now = NOW;
let logged: string[] = [];
let signer: CredentialsService;
const holder = newHolder();
/** Signed credentials of the holder (one active credential per holder and type). */
let employment: { id: string; sdJwt: string };
let kyc: { id: string; sdJwt: string };

const bearer = async (email: string, portal: 'verifier' | 'issuer' = 'verifier') => ({
  Authorization: `Bearer ${await t.tokenFor(email, portal)}`,
});

let employeeCounter = 0;
/** A holder registered by the employer, a pending credential, signed to `holder` as the wallet's redemption does. */
async function employmentCredential(): Promise<{ id: string; sdJwt: string }> {
  employeeCounter += 1;
  const officer = await bearer(STAFF.employerOfficer, 'issuer');
  const created = await request(t.app)
    .post('/api/v1/holders')
    .set(officer)
    .send({
      claims: { ...EMPLOYEE, employee_id: `VR-${String(employeeCounter).padStart(5, '0')}` },
    });
  expect(created.status).toBe(201);
  const pending = await request(t.app)
    .post('/api/v1/credentials')
    .set(officer)
    .send({ holderId: created.body.id });
  expect(pending.status).toBe(201);
  const signed = await signer.signCredential(pending.body.id, holder.jwk);
  return { id: pending.body.id as string, sdJwt: signed.sdJwt };
}

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-results-'));
  t = await authedTestApp(
    {
      PUBLIC_BASE_URL: BASE,
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      VERIFICATION_RATE_LIMIT_MAX: '10000',
      VERIFIER_STATUS_RATE_LIMIT_MAX: '10000',
      LOG_LEVEL: 'debug',
    },
    pino({ level: 'debug' }, { write: (line: string) => void logged.push(line) }),
    { now: () => now },
  );
  const store = createKeyStore({
    db: t.database.db,
    source: 'file',
    keysDir,
    passphrase: PASSPHRASE,
  });
  const verifierKeys = createVerifierKeysService(t.database.db, { keyStore: store });
  for (const id of await verifierKeys.verifiersWithoutActiveKey())
    await verifierKeys.generateForVerifier(id);
  await verifierKeys.generateForPlatform();
  for (const [issuer, admin] of [
    ['employer-a', STAFF.employerAdmin],
    ['bank-a', STAFF.bankAdmin],
  ] as const) {
    const key = await request(t.app)
      .post(`/api/v1/issuers/${issuer}/keys`)
      .set(await bearer(admin, 'issuer'));
    expect(key.status).toBe(201);
  }
  signer = createCredentialsService(t.database.db, loadCredentialSchemas(), {
    keyStore: store,
    publicBaseUrl: BASE,
    now: () => now,
  });
  employment = await employmentCredential();
  const bankOfficer = await bearer(STAFF.bankOfficer, 'issuer');
  const customer = await request(t.app)
    .post('/api/v1/holders')
    .set(bankOfficer)
    .send({ externalRef: 'VR-CUST-0001', claims: CUSTOMER });
  expect(customer.status).toBe(201);
  const pending = await request(t.app)
    .post('/api/v1/credentials')
    .set(bankOfficer)
    .send({ holderId: customer.body.id });
  expect(pending.status).toBe(201);
  kyc = {
    id: pending.body.id as string,
    sdJwt: (await signer.signCredential(pending.body.id, holder.jwk)).sdJwt,
  };
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});
beforeEach(() => {
  now = NOW;
  logged = [];
});

// ---------------------------------------------------------------------------
// The wallet's side

interface Opened {
  sessionId: string;
  path: string;
  answerPath: string;
  templateId: string;
}
async function opened(email: string, templateId: string): Promise<Opened> {
  const res = await request(t.app)
    .post('/api/v1/verifier/sessions')
    .set(await bearer(email))
    .send({ templateId });
  expect(res.status).toBe(201);
  const qr = new URL(res.body.qrContent as string);
  const { pathname } = new URL(qr.searchParams.get('request_uri')!);
  return {
    sessionId: res.body.sessionId as string,
    path: pathname,
    answerPath: pathname.replace(/request$/, 'response'),
    templateId,
  };
}
interface Fetched extends Opened {
  nonce: string;
  state: string;
  clientId: string;
}
/** As a wallet: fetch the request (the signature is the wallet's business, tested elsewhere) and read it. */
async function fetched(email: string, templateId: string): Promise<Fetched> {
  const session = await opened(email, templateId);
  const res = await request(t.app)
    .get(session.path)
    .buffer(true)
    .parse((r, done) => {
      let text = '';
      r.setEncoding('utf8');
      r.on('data', (chunk: string) => (text += chunk));
      r.on('end', () => done(null, text));
    });
  expect(res.status).toBe(200);
  const payload = JSON.parse(
    Buffer.from((res.body as string).split('.')[1]!, 'base64url').toString('utf8'),
  ) as { nonce: string; state: string; client_id: string };
  return { ...session, nonce: payload.nonce, state: payload.state, clientId: payload.client_id };
}
async function presentation(
  sdJwt: string,
  names: string[],
  to: Pick<Fetched, 'nonce' | 'clientId'>,
): Promise<string> {
  const shown = createPresentation(sdJwt, names);
  return (
    shown +
    (await createKeyBindingJwt({
      presentation: shown,
      aud: to.clientId,
      nonce: to.nonce,
      iat: Math.floor(now.getTime() / 1000),
      sign: holder.sign,
    }))
  );
}
const vpToken = (templateId: string, token: string) => JSON.stringify({ [templateId]: [token] });
const answer = (session: Fetched, vp: string) =>
  request(t.app).post(session.answerPath).type('form').send({ vp_token: vp, state: session.state });

const sessionRow = async (id: string) =>
  (
    await t.database.db.select().from(verificationSessions).where(eq(verificationSessions.id, id))
  )[0]!;
const resultRow = async (id: string) =>
  (
    await t.database.db
      .select()
      .from(verificationResults)
      .where(eq(verificationResults.sessionId, id))
  )[0];
/** The stored claims of a disclosure row, decrypted with the data key the app made in keysDir (Decision 050). */
const claimsOf = async (row: { sessionId: string; ciphertext: string }) =>
  openClaims(
    row.ciphertext,
    row.sessionId,
    await createKeyStore({
      db: t.database.db,
      source: 'file',
      keysDir,
      passphrase: PASSPHRASE,
    }).getDataKey(VERIFICATION_DATA_KEY),
  );
const disclosureRow = async (id: string) =>
  (
    await t.database.db
      .select()
      .from(verificationDisclosures)
      .where(eq(verificationDisclosures.sessionId, id))
  )[0];
const resultOf = async (id: string, email: string) =>
  request(t.app)
    .get(`/api/v1/verifier/sessions/${id}/result`)
    .set(await bearer(email));

const EMPLOYMENT_NAMES = ['full_name', 'employee_id', 'designation'];
const KYC_NAMES = [
  'full_name',
  'id_document_type',
  'id_document_number',
  'date_of_birth',
  'nationality',
  'permanent_address',
];

/** Every value of the credential that must never be logged. */
const claimValues = (claims: Record<string, unknown>) =>
  Object.values(claims)
    .filter((v): v is string => typeof v === 'string' && v.length >= 4)
    .map((v) => JSON.stringify(v).slice(1, -1));

// ---------------------------------------------------------------------------
describe('accepted: verified in the same request, the result and the claims kept', () => {
  it.each<[string, string, string[], () => { sdJwt: string }]>([
    ['employment-verification', STAFF.agencyOfficer, EMPLOYMENT_NAMES, () => employment],
    ['kyc-verification', STAFF.bankVerifierOfficer, KYC_NAMES, () => kyc],
    ['age-verification', STAFF.shopOfficer, ['age_over_18'], () => kyc],
  ])('%s', async (templateId, officer, names, credential) => {
    const session = await fetched(officer, templateId);
    const token = await presentation(credential().sdJwt, names, session);
    logged = [];
    const res = await answer(session, vpToken(templateId, token));
    // the holder is told the outcome, nothing more (Decision 049)
    expect([res.status, res.body]).toEqual([200, { univault_outcome: 'accepted' }]);
    expect(await sessionRow(session.sessionId)).toMatchObject({
      status: 'verified',
      outcomeReasonCode: null,
      completedAt: now,
    });
    const stored = (await resultRow(session.sessionId))!;
    expect(stored).toMatchObject({ outcome: 'accepted', firstFailureCode: null });
    expect(stored.checks.map((c) => [c.id, c.status])).toEqual(
      CHECK_IDS.map((id) => [id, 'passed']),
    );
    const disclosure = (await disclosureRow(session.sessionId))!;
    expect(Object.keys(await claimsOf(disclosure)).sort()).toEqual([...names].sort());
    expect(disclosure.expiresAt).toEqual(new Date(now.getTime() + 24 * HOUR));

    const result = await resultOf(session.sessionId, officer);
    expect(result.status).toBe(200);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body).toMatchObject({
      sessionId: session.sessionId,
      outcome: 'accepted',
      reasonCode: null,
      issuer: { verified: true, name: expect.any(String) },
      template: {
        id: templateId,
        version: findTemplate(templateId)!.version,
        name: { en: expect.any(String) },
      },
      disclosuresExpired: false,
      verifiedAt: now.toISOString(),
      retentionExpiresAt: new Date(now.getTime() + 24 * HOUR).toISOString(),
    });
    expect(Object.keys(result.body.disclosedClaims).sort()).toEqual([...names].sort());
    expect(result.body.template.claims.map((c: { name: string }) => c.name)).toEqual(names);
    for (const claim of result.body.template.claims)
      expect(claim.label).toEqual({ en: expect.any(String), si: expect.any(String) });
    // never a claim, a token or a nonce in a log line
    const log = logged.join('\n');
    for (const value of [
      ...claimValues(await claimsOf(disclosure)),
      token.split('~')[0]!,
      token.slice(token.lastIndexOf('~') + 1),
      session.nonce,
      session.state,
    ])
      expect(log).not.toContain(value);
    expect(log).toContain('"to":"verified"');
    expect(log).toContain('Verification result viewed');
  });

  /** The test wallet chooses the claim set (the UniVault wallet: optional claims off until the holder turns them on). */
  it.each<[string, string[]]>([
    ['with the nationality (the first claim set)', KYC_NAMES],
    [
      'without the nationality (required claims only)',
      KYC_NAMES.filter((n) => n !== 'nationality'),
    ],
  ])('KYC v2 %s: verified, exactly those claims kept (Decision 047)', async (_label, names) => {
    const session = await fetched(STAFF.bankVerifierOfficer, 'kyc-verification');
    expect(await sessionRow(session.sessionId)).toMatchObject({ templateVersion: 2 });
    const res = await answer(
      session,
      vpToken('kyc-verification', await presentation(kyc.sdJwt, names, session)),
    );
    expect([res.status, res.body]).toEqual([200, { univault_outcome: 'accepted' }]);
    expect(await sessionRow(session.sessionId)).toMatchObject({ status: 'verified' });
    const disclosure = (await disclosureRow(session.sessionId))!;
    expect(Object.keys(await claimsOf(disclosure)).sort()).toEqual([...names].sort());
    const result = await resultOf(session.sessionId, STAFF.bankVerifierOfficer);
    expect(result.body).toMatchObject({ outcome: 'accepted', template: { version: 2 } });
    expect(Object.keys(result.body.disclosedClaims).sort()).toEqual([...names].sort());
    // the template's claims, each marked: the portal can say an optional one was not shared
    expect(
      result.body.template.claims.map((c: { name: string; required: boolean }) => [
        c.name,
        c.required,
      ]),
    ).toEqual(KYC_NAMES.map((name) => [name, name !== 'nationality']));
  });

  it('KYC v2: a claim beyond the template is still rejected (extra_claim), nothing kept', async () => {
    const session = await fetched(STAFF.bankVerifierOfficer, 'kyc-verification');
    await answer(
      session,
      vpToken(
        'kyc-verification',
        await presentation(
          kyc.sdJwt,
          [...KYC_NAMES.filter((n) => n !== 'nationality'), 'email'],
          session,
        ),
      ),
    );
    expect(await sessionRow(session.sessionId)).toMatchObject({
      status: 'rejected',
      outcomeReasonCode: 'extra_claim',
    });
    expect(await disclosureRow(session.sessionId)).toBeUndefined();
  });

  it('the status endpoint is as it was: the outcome, never a claim', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    const status = await request(t.app)
      .get(`/api/v1/verifier/sessions/${session.sessionId}/status`)
      .set(await bearer(STAFF.agencyOfficer));
    expect(status.body).toMatchObject({
      state: 'verified',
      outcome: { result: 'verified', reasonCode: null },
    });
    expect(JSON.stringify(status.body)).not.toContain(String(EMPLOYEE.full_name));
  });

  it('every view is recorded: staff, session, claim NAMES only', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    await resultOf(session.sessionId, STAFF.agencyOfficer);
    await resultOf(session.sessionId, STAFF.agencyAdmin);
    const views = await t.database.db
      .select()
      .from(verificationResultViews)
      .where(eq(verificationResultViews.sessionId, session.sessionId));
    expect(views).toHaveLength(2);
    for (const view of views) {
      expect(view.claimNames.sort()).toEqual([...EMPLOYMENT_NAMES].sort());
      expect(view.organisationId).toBe('agency-a');
    }
    expect(new Set(views.map((v) => v.staffId)).size).toBe(2);
    expect(JSON.stringify(views)).not.toContain(String(EMPLOYEE.full_name));
  });

  it('the status lookup leaves nothing an issuer can see: no event, no log line with the credential', async () => {
    const before = await t.database.db.select({ n: count() }).from(credentialStatusEvents);
    const issuerView = await request(t.app)
      .get(`/api/v1/credentials/${employment.id}/events`)
      .set(await bearer(STAFF.employerAdmin, 'issuer'));
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    logged = [];
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    const answerLogs = logged.join('\n');
    expect(await t.database.db.select({ n: count() }).from(credentialStatusEvents)).toEqual(before);
    const after = await request(t.app)
      .get(`/api/v1/credentials/${employment.id}/events`)
      .set(await bearer(STAFF.employerAdmin, 'issuer'));
    expect(after.body).toEqual(issuerView.body);
    expect(answerLogs).not.toContain(employment.id);
  });
});

// ---------------------------------------------------------------------------
describe('rejected: the first failure is the session’s reason, no claim is kept', () => {
  it('replay: the presentation made for one session, sent to another, fails holder_binding (nonce)', async () => {
    const first = await fetched(STAFF.agencyOfficer, 'employment-verification');
    const second = await fetched(STAFF.agencyOfficer, 'employment-verification');
    const token = await presentation(employment.sdJwt, EMPLOYMENT_NAMES, first);
    const res = await answer(second, vpToken('employment-verification', token));
    // the wallet is told it was not accepted, never which check failed or why (Decision 049)
    expect([res.status, res.body]).toEqual([200, { univault_outcome: 'rejected' }]);
    const text = res.text;
    for (const word of [...REASON_CODES, ...CHECK_IDS, 'wrong_nonce', 'reason', 'check'])
      expect(text).not.toContain(String(word));
    expect(await sessionRow(second.sessionId)).toMatchObject({
      status: 'rejected',
      outcomeReasonCode: 'wrong_nonce',
    });
    const stored = (await resultRow(second.sessionId))!;
    expect(stored.checks.map((c) => c.status)).toEqual([
      'passed',
      'passed',
      'failed',
      'passed',
      'passed',
    ]);
    expect(await disclosureRow(second.sessionId)).toBeUndefined();
    // the first session still takes it
    expect((await answer(first, vpToken('employment-verification', token))).status).toBe(200);
    expect((await sessionRow(first.sessionId)).status).toBe('verified');

    const result = await resultOf(second.sessionId, STAFF.agencyOfficer);
    expect(result.body).toMatchObject({
      outcome: 'rejected',
      reasonCode: 'wrong_nonce',
      disclosedClaims: null,
      disclosuresExpired: false,
      retentionExpiresAt: null,
    });
    const binding = result.body.checks.find((c: { id: string }) => c.id === 'holder_binding');
    expect(binding).toMatchObject({ status: 'failed', reasonCode: 'wrong_nonce' });
    const views = await t.database.db
      .select()
      .from(verificationResultViews)
      .where(eq(verificationResultViews.sessionId, second.sessionId));
    expect(views.map((v) => v.claimNames)).toEqual([[]]);
  });

  it('over-disclosure: extra_claim; the extra value is stored, returned and logged nowhere', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    const token = await presentation(
      employment.sdJwt,
      [...EMPLOYMENT_NAMES, 'nic_number', 'work_phone'],
      session,
    );
    logged = [];
    await answer(session, vpToken('employment-verification', token));
    expect(await sessionRow(session.sessionId)).toMatchObject({
      status: 'rejected',
      outcomeReasonCode: 'extra_claim',
    });
    const result = await resultOf(session.sessionId, STAFF.agencyOfficer);
    // this session's rows (the KYC fixture shares the synthetic NIC number with the employee)
    const id = session.sessionId;
    const everything = JSON.stringify([
      await t.database.db.execute(sql`select * from verification_results where session_id = ${id}`),
      await t.database.db.execute(
        sql`select * from verification_session_events where session_id = ${id}`,
      ),
      await t.database.db.execute(
        sql`select * from verification_result_views where session_id = ${id}`,
      ),
      await t.database.db.execute(sql`select * from verification_sessions where id = ${id}`),
      result.body,
      logged,
    ]);
    expect(await disclosureRow(id)).toBeUndefined();
    for (const value of [EMPLOYEE.nic_number, EMPLOYEE.work_phone])
      expect(everything).not.toContain(String(value));
  });

  it('a revoked credential: credential_revoked', async () => {
    const revoked = await employmentCredential();
    const res = await request(t.app)
      .post(`/api/v1/credentials/${revoked.id}/revoke`)
      .set(await bearer(STAFF.employerAdmin, 'issuer'))
      .send({ reason: 'employment_ended' });
    expect(res.status).toBe(200);
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(revoked.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    expect(await sessionRow(session.sessionId)).toMatchObject({
      status: 'rejected',
      outcomeReasonCode: 'credential_revoked',
    });
  });

  it('a replaced (superseded) credential: credential_superseded', async () => {
    const replaced = await employmentCredential();
    const res = await request(t.app)
      .post(`/api/v1/credentials/${replaced.id}/reissue`)
      .set(await bearer(STAFF.employerOfficer, 'issuer'))
      .send({ reason: 'details_changed' });
    expect(res.status).toBe(201);
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(replaced.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    expect((await sessionRow(session.sessionId)).outcomeReasonCode).toBe('credential_superseded');
  });

  it('a vp_token that is no DCQL answer: malformed_presentation, with the checks to show', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(session, 'not json at all');
    const result = await resultOf(session.sessionId, STAFF.agencyOfficer);
    expect(result.body).toMatchObject({
      outcome: 'rejected',
      reasonCode: 'malformed_presentation',
      credentialType: null,
      issuer: { id: null, name: null, verified: false },
    });
    expect(result.body.checks).toHaveLength(5);
  });

  it('cancelled while it was being checked would stay cancelled: a second answer changes nothing', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    const token = await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session);
    await answer(session, vpToken('employment-verification', token));
    const again = await answer(session, vpToken('employment-verification', token));
    expect(again.status).toBe(400);
    expect((await sessionRow(session.sessionId)).version).toBe(4);
  });
});

// ---------------------------------------------------------------------------
describe('GET /verifier/sessions/:id/result', () => {
  it('login of the verifier portal only; another organisation’s or an unknown session: the same 404', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    const path = `/api/v1/verifier/sessions/${session.sessionId}/result`;
    expect((await request(t.app).get(path)).status).toBe(401);
    expect(
      (
        await request(t.app)
          .get(path)
          .set(await bearer(STAFF.employerAdmin, 'issuer'))
      ).status,
    ).toBe(401);
    const other = await resultOf(session.sessionId, STAFF.shopAdmin);
    const unknown = await resultOf(UNKNOWN, STAFF.agencyOfficer);
    expect([other.status, unknown.status]).toEqual([404, 404]);
    expect(other.body.error.code).toBe(unknown.body.error.code);
    expect((await resultOf('not-an-id', STAFF.agencyOfficer)).status).toBe(400);
    // nothing was recorded for the refused ones
    const views = await t.database.db
      .select()
      .from(verificationResultViews)
      .where(eq(verificationResultViews.sessionId, session.sessionId));
    expect(views).toHaveLength(0);
  });

  it('409 until there is a result, and for a session that ended without one', async () => {
    const pending = await opened(STAFF.agencyOfficer, 'employment-verification');
    const waiting = await resultOf(pending.sessionId, STAFF.agencyOfficer);
    expect(waiting.status).toBe(409);
    expect(waiting.body.error).toMatchObject({
      code: 'VERIFICATION_RESULT_NOT_AVAILABLE',
      details: { status: 'pending' },
    });
    const declined = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await request(t.app)
      .post(declined.answerPath)
      .type('form')
      .send({ error: 'access_denied', state: declined.state });
    const ended = await resultOf(declined.sessionId, STAFF.agencyOfficer);
    expect(ended.status).toBe(409);
    expect(ended.body.error.details).toEqual({ status: 'declined' });
    expect(ended.body.error.message).toMatch(/ended/);
  });

  it('after the retention period: the claims are deleted, disclosuresExpired, the checks stay', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    now = new Date(NOW.getTime() + 24 * HOUR - 1000);
    expect(
      (await resultOf(session.sessionId, STAFF.agencyOfficer)).body.disclosedClaims,
    ).not.toBeNull();
    now = new Date(NOW.getTime() + 24 * HOUR);
    const expired = await resultOf(session.sessionId, STAFF.agencyOfficer);
    expect(expired.body).toMatchObject({
      outcome: 'accepted',
      disclosedClaims: null,
      disclosuresExpired: true,
      retentionExpiresAt: new Date(NOW.getTime() + 24 * HOUR).toISOString(),
    });
    expect(await disclosureRow(session.sessionId)).toBeUndefined();
    expect(await resultRow(session.sessionId)).toBeDefined();
    const views = await t.database.db
      .select()
      .from(verificationResultViews)
      .where(eq(verificationResultViews.sessionId, session.sessionId));
    expect(views.map((v) => v.claimNames.length).sort()).toEqual([0, 3]);
  });

  it('purgeExpiredDisclosures(): what the backend runs at start-up', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    expect(await purgeExpiredDisclosures(t.database.db, NOW)).toBe(0);
    expect(await disclosureRow(session.sessionId)).toBeDefined();
    expect(
      await purgeExpiredDisclosures(t.database.db, new Date(NOW.getTime() + 48 * HOUR)),
    ).toBeGreaterThanOrEqual(1);
    expect(await disclosureRow(session.sessionId)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe('status evidence stored with the result (Decision 061, migration 0023)', () => {
  const STATUS_KEYS = [
    'statusResult',
    'statusSource',
    'maxAgeSeconds',
    'ageSeconds',
    'status_checked_at',
  ];

  it('accepted (employment): active, live, checked now, 0 s old, the platform limit; the result endpoint returns it', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    expect(await resultRow(session.sessionId)).toMatchObject({
      outcome: 'accepted',
      statusResult: 'active',
      statusSource: 'live',
      statusCheckedAt: now,
      statusAgeSeconds: 0,
      statusMaxAgeSeconds: 300,
    });
    const result = await resultOf(session.sessionId, STAFF.agencyOfficer);
    expect(result.body.status).toEqual({
      result: 'active',
      source: 'live',
      checkedAt: now.toISOString(),
      ageSeconds: 0,
      maxAgeSeconds: 300,
    });
  });

  it('accepted (KYC): the template limit of 60 s is the one stored', async () => {
    const session = await fetched(STAFF.bankVerifierOfficer, 'kyc-verification');
    await answer(
      session,
      vpToken('kyc-verification', await presentation(kyc.sdJwt, KYC_NAMES, session)),
    );
    expect(await resultRow(session.sessionId)).toMatchObject({
      outcome: 'accepted',
      statusResult: 'active',
      statusMaxAgeSeconds: 60,
    });
    const result = await resultOf(session.sessionId, STAFF.bankVerifierOfficer);
    expect(result.body.status).toMatchObject({ result: 'active', maxAgeSeconds: 60 });
  });

  it('rejected (revoked): the status seen is stored; a later look does not change it', async () => {
    const revoked = await employmentCredential();
    await request(t.app)
      .post(`/api/v1/credentials/${revoked.id}/revoke`)
      .set(await bearer(STAFF.employerAdmin, 'issuer'))
      .send({ reason: 'employment_ended' });
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(revoked.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    expect(await resultRow(session.sessionId)).toMatchObject({
      outcome: 'rejected',
      firstFailureCode: 'credential_revoked',
      statusResult: 'revoked',
      statusSource: 'live',
      statusCheckedAt: now,
      statusAgeSeconds: 0,
      statusMaxAgeSeconds: 300,
    });
    now = new Date(NOW.getTime() + HOUR);
    const result = await resultOf(session.sessionId, STAFF.agencyOfficer);
    expect(result.body.status).toEqual({
      result: 'revoked',
      source: 'live',
      checkedAt: NOW.toISOString(),
      ageSeconds: 0,
      maxAgeSeconds: 300,
    });
  });

  it('a valid credential revoked AFTER its verification: the past result still says active', async () => {
    const later = await employmentCredential();
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(later.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    await request(t.app)
      .post(`/api/v1/credentials/${later.id}/revoke`)
      .set(await bearer(STAFF.employerAdmin, 'issuer'))
      .send({ reason: 'employment_ended' });
    const result = await resultOf(session.sessionId, STAFF.agencyOfficer);
    expect(result.body).toMatchObject({ outcome: 'accepted', status: { result: 'active' } });
  });

  it('not checked (malformed answer): no evidence stored, status null in the result', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(session, 'not json');
    expect(await resultRow(session.sessionId)).toMatchObject({
      statusResult: null,
      statusSource: null,
      statusCheckedAt: null,
      statusAgeSeconds: null,
      statusMaxAgeSeconds: null,
    });
    expect((await resultOf(session.sessionId, STAFF.agencyOfficer)).body.status).toBeNull();
  });

  it('never a credential id or an issuer time in the stored result', async () => {
    now = new Date(NOW.getTime() - HOUR); // issued an hour before the check
    const earlier = await employmentCredential();
    now = NOW;
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(earlier.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    const stored = await resultRow(session.sessionId);
    expect(stored).toMatchObject({ statusResult: 'active', statusCheckedAt: NOW });
    const [record] = await t.database.db
      .select({ issuedAt: credentialRecords.issuedAt })
      .from(credentialRecords)
      .where(eq(credentialRecords.id, earlier.id));
    expect(record!.issuedAt).toEqual(new Date(NOW.getTime() - HOUR));
    for (const value of [earlier.id, record!.issuedAt!.toISOString()])
      expect(JSON.stringify(stored)).not.toContain(value);
  });

  it('list, history, status, events and the session itself carry none of it', async () => {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await answer(
      session,
      vpToken(
        'employment-verification',
        await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session),
      ),
    );
    const auth = await bearer(STAFF.agencyOfficer);
    for (const path of [
      '/api/v1/verifier/sessions?status=recent',
      '/api/v1/verifier/sessions?status=active',
      '/api/v1/verifier/sessions/history',
      `/api/v1/verifier/sessions/${session.sessionId}`,
      `/api/v1/verifier/sessions/${session.sessionId}/status`,
      `/api/v1/verifier/sessions/${session.sessionId}/events`,
    ]) {
      const res = await request(t.app).get(path).set(auth);
      expect(res.status, path).toBe(200);
      const body = JSON.stringify(res.body);
      for (const key of [...STATUS_KEYS, 'maxAgeSeconds', '"source":"live"', 'checkedAt'])
        expect(body, `${path} ${key}`).not.toContain(key);
    }
    // the result endpoint is the one place
    expect(JSON.stringify((await resultOf(session.sessionId, STAFF.agencyOfficer)).body)).toContain(
      'maxAgeSeconds',
    );
  });

  it('the lookup creates no record an issuer can see: the credential and every issuer table unchanged', async () => {
    const issuerTables = [
      'credential_records',
      'credential_status_events',
      'credential_offers',
      'issuance_access_tokens',
      'issuance_nonces',
      'holders',
      'holder_change_events',
      'issuer_keys',
    ];
    const snapshot = async () =>
      Object.fromEntries(
        await Promise.all(
          issuerTables.map(async (table) => [
            table,
            JSON.stringify(
              (
                (await t.database.db.execute(
                  sql.raw(`select * from ${table} order by 1`),
                )) as unknown as {
                  rows: unknown[];
                }
              ).rows,
            ),
          ]),
        ),
      );
    const issuerView = async () =>
      (
        await request(t.app)
          .get(`/api/v1/credentials/${employment.id}`)
          .set(await bearer(STAFF.employerAdmin, 'issuer'))
      ).body;
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    const token = await presentation(employment.sdJwt, EMPLOYMENT_NAMES, session);
    const tablesBefore = await snapshot();
    const viewBefore = await issuerView();
    logged = [];
    await answer(session, vpToken('employment-verification', token));
    const answerLogs = logged.join('\n'); // the answer's request only (the issuer's own GET below logs its path)
    expect((await resultRow(session.sessionId))?.statusResult).toBe('active');
    expect(await snapshot()).toEqual(tablesBefore);
    expect(await issuerView()).toEqual(viewBefore);
    expect(answerLogs).not.toContain(employment.id);
  });
});

// ---------------------------------------------------------------------------
describe('the database rules (migration 0019)', () => {
  const passedChecks = () =>
    CHECK_IDS.map((id) => ({ id, status: 'passed', reasonCode: null, subChecks: [] }));
  /** A finished session to hang a hand-made result on. */
  async function finished() {
    const session = await fetched(STAFF.agencyOfficer, 'employment-verification');
    await request(t.app)
      .post(session.answerPath)
      .type('form')
      .send({ error: 'access_denied', state: session.state });
    return session.sessionId;
  }
  const insert = (sessionId: string, values: Record<string, unknown>) =>
    t.database.db.insert(verificationResults).values({
      sessionId,
      organisationId: 'agency-a',
      outcome: 'accepted',
      checks: passedChecks() as never,
      firstFailureCode: null,
      verifiedAt: NOW,
      retentionExpiresAt: new Date(NOW.getTime() + HOUR),
      statusResult: 'active',
      statusSource: 'live',
      statusCheckedAt: NOW,
      statusAgeSeconds: 0,
      statusMaxAgeSeconds: 300,
      ...values,
    });

  it('accepted is impossible with a check that did not pass, or with a check missing', async () => {
    const failed = passedChecks().map((c, i) =>
      i === 3 ? { ...c, status: 'failed', reasonCode: 'credential_revoked' } : c,
    );
    expect(await dbError(insert(await finished(), { checks: failed }))).toContain(
      'verification_results_outcome',
    );
    const notChecked = passedChecks().map((c, i) =>
      i === 4 ? { ...c, status: 'not_checked' } : c,
    );
    expect(await dbError(insert(await finished(), { checks: notChecked }))).toContain(
      'verification_results_outcome',
    );
    expect(
      await dbError(insert(await finished(), { checks: passedChecks().slice(0, 4) })),
    ).toContain('check');
  });

  it('rejected needs a reason and a failed check; only codes, no values, in the checks', async () => {
    expect(
      await dbError(insert(await finished(), { outcome: 'rejected', retentionExpiresAt: null })),
    ).toContain('verification_results_outcome');
    const withValue = passedChecks().map((c, i) =>
      i === 0 ? { ...c, value: String(EMPLOYEE.full_name) } : c,
    );
    expect(await dbError(insert(await finished(), { checks: withValue }))).toContain('check');
    const freeText = passedChecks().map((c, i) =>
      i === 0 ? { ...c, status: 'failed', reasonCode: 'The name was Nimal' } : c,
    );
    expect(
      await dbError(
        insert(await finished(), {
          checks: freeText,
          outcome: 'rejected',
          firstFailureCode: 'invalid_signature',
          retentionExpiresAt: null,
        }),
      ),
    ).toContain('check');
  });

  it('migration 0023: an accepted result needs active, fresh status evidence', async () => {
    for (const evidence of [
      {
        statusResult: null,
        statusSource: null,
        statusCheckedAt: null,
        statusAgeSeconds: null,
        statusMaxAgeSeconds: null,
      },
      { statusResult: 'stale', statusAgeSeconds: 301 },
      {
        statusResult: 'unavailable',
        statusSource: null,
        statusCheckedAt: null,
        statusAgeSeconds: null,
      },
      { statusResult: 'unknown' },
    ])
      expect(await dbError(insert(await finished(), evidence))).toContain('verification_results_');
  });

  it('migration 0023: the evidence is complete and consistent, or absent', async () => {
    const rejected = (evidence: Record<string, unknown>) => ({
      outcome: 'rejected',
      firstFailureCode: 'credential_revoked',
      retentionExpiresAt: null,
      checks: passedChecks().map((c, i) =>
        i === 3 ? { ...c, status: 'failed', reasonCode: 'credential_revoked' } : c,
      ),
      statusResult: 'revoked',
      ...evidence,
    });
    for (const [evidence, constraint] of [
      [{ statusResult: 'stale', statusAgeSeconds: 300 }, 'verification_results_status_evidence'], // not older than 300
      [{ statusResult: 'active', statusAgeSeconds: 301 }, 'verification_results_status_evidence'],
      [{ statusMaxAgeSeconds: null }, 'verification_results_status_evidence'], // no limit
      [{ statusSource: null }, 'verification_results_status_evidence'], // a time without a source
      [{ statusAgeSeconds: null }, 'verification_results_status_evidence'],
      [
        { statusCheckedAt: null, statusSource: null, statusAgeSeconds: null },
        'verification_results_status_evidence',
      ], // revoked needs a time
      [{ statusResult: 'maybe' }, 'check'],
      [{ statusSource: 'rumour' }, 'check'],
      [{ statusAgeSeconds: -1 }, 'check'],
      [{ statusMaxAgeSeconds: 0 }, 'check'],
      [{ statusResult: null }, 'verification_results_status_evidence'], // evidence without a result
    ] as const)
      expect(await dbError(insert(await finished(), rejected(evidence)))).toContain(constraint);
    // not checked at all: everything null
    await insert(
      await finished(),
      rejected({
        statusResult: null,
        statusSource: null,
        statusCheckedAt: null,
        statusAgeSeconds: null,
        statusMaxAgeSeconds: null,
      }),
    );
    // a failed lookup: a result and the limit, nothing seen
    await insert(
      await finished(),
      rejected({
        statusResult: 'unavailable',
        statusSource: null,
        statusCheckedAt: null,
        statusAgeSeconds: null,
      }),
    );
  });

  it('disclosures only of an accepted result; results never change', async () => {
    const accepted = await finished();
    await insert(accepted, {});
    const rejected = await finished();
    await insert(rejected, {
      outcome: 'rejected',
      firstFailureCode: 'wrong_nonce',
      retentionExpiresAt: null,
      checks: passedChecks().map((c, i) =>
        i === 2 ? { ...c, status: 'failed', reasonCode: 'wrong_nonce' } : c,
      ),
    });
    const disclose = (sessionId: string) =>
      t.database.db.insert(verificationDisclosures).values({
        sessionId,
        organisationId: 'agency-a',
        ciphertext: `v1.${'A'.repeat(22)}.${'A'.repeat(16)}.${'A'.repeat(24)}`,
        createdAt: NOW,
        expiresAt: new Date(NOW.getTime() + HOUR),
      });
    expect(await dbError(disclose(rejected))).toMatch(/foreign key|violates/);
    await disclose(accepted);
    expect(
      await dbError(
        t.database.db
          .update(verificationResults)
          .set({ outcome: 'rejected' })
          .where(eq(verificationResults.sessionId, accepted)),
      ),
    ).toContain('append-only');
    expect(
      await dbError(
        t.database.db.insert(verificationResultViews).values({
          sessionId: accepted,
          organisationId: 'agency-a',
          staffId: (await sessionRow(accepted)).staffId,
          claimNames: ['Nimal Perera'],
          viewedAt: NOW,
        }),
      ),
    ).toContain('check');
  });
});
