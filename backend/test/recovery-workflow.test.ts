/**
 * The issuer's recovery workflow (Decision 093; docs/api/recovery-cases-api.md, docs/security/device-recovery.md §11):
 * queues with counts and search, the holder summary (ID number masked by the server), the holder's active credentials
 * for opening a case, per-credential tracking (offer state, new key fingerprint, supersession link once collected),
 * detail corrections at approval (schema-validated, holder record updated, audit with field NAMES only) and the admin
 * CSV export (no claim, no reference, no holder data).
 */
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeEcJwkThumbprint } from '@univault/crypto-core/node';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  credentialRecords,
  holderChangeEvents,
  holders,
  recoveryCaseEvents,
} from '../src/db/schema.js';
import {
  CREDENTIAL_OFFER_URI_PREFIX,
  PRE_AUTHORIZED_CODE_GRANT,
} from '../src/services/credential-offers.service.js';
import {
  EXPORT_COLUMNS,
  keyFingerprint,
  replacementOfferState,
} from '../src/services/recovery-cases.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger, testConfig } from './helpers.js';

const BASE = 'http://192.168.1.20:4000';
const EMPLOYER = `${BASE}/api/v1/issuers/employer-a`;
const PASSPHRASE = 'recovery-workflow-passphrase';
const REFERENCE = 'HR-DESK 2026/240';
const EMPLOYEE = (
  JSON.parse(
    readFileSync(new URL('./fixtures/seed-data/employees.json', import.meta.url), 'utf8'),
  ) as { records: { claims: Record<string, unknown> }[] }
).records[0]!.claims;

let t: AuthedTestApp;
let keysDir: string;
let logs: () => Record<string, unknown>[];
const tokens: Record<string, string> = {};
let offset = 0;
const now = () => new Date(Date.now() + offset);
const nowSeconds = () => Math.floor(now().getTime() / 1000);
afterEach(() => {
  offset = 0;
});

type Who = 'officer' | 'admin' | 'bankAdmin';
const api = (method: 'get' | 'post', path: string, who?: Who) => {
  const req = request(t.app)[method](`/api/v1${path}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const openCase = (credentialIds: string[], who: Who = 'officer') =>
  api('post', '/recovery-cases', who).send({
    credentialIds,
    identityCheckMethod: 'existing_hr_record',
    identityCheckReference: REFERENCE,
  });
const approve = (caseId: string, body?: object) =>
  body
    ? api('post', `/recovery-cases/${caseId}/approve`, 'admin').send(body)
    : api('post', `/recovery-cases/${caseId}/approve`, 'admin');
const getCase = (caseId: string) => api('get', `/recovery-cases/${caseId}`, 'officer');

let counter = 0;
/** A holder (its own unique name and reference) with a pending credential. */
async function pending(name?: string) {
  counter += 1;
  const reference = `WRK-${String(counter).padStart(5, '0')}`;
  const holder = await api('post', '/holders', 'officer').send({
    claims: { ...EMPLOYEE, employee_id: reference, ...(name ? { full_name: name } : {}) },
  });
  expect(holder.status, holder.text).toBe(201);
  const made = await api('post', '/credentials', 'officer').send({ holderId: holder.body.id });
  expect(made.status, made.text).toBe(201);
  return { credentialId: made.body.id as string, holderId: holder.body.id as string, reference };
}

interface Key {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  privateKey: KeyObject;
  thumbprint: string;
}
function newKey(): Key {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const jwk = { kty: 'EC' as const, crv: 'P-256' as const, x, y };
  return { jwk, privateKey, thumbprint: computeEcJwkThumbprint(jwk) };
}
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jws(header: object, payload: object, key: KeyObject) {
  const input = `${encode(header)}.${encode(payload)}`;
  return `${input}.${sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
const path = (url: string) => url.slice(BASE.length);
const dpopNonce = async () =>
  (await request(t.app).post(`${path(EMPLOYER)}/nonce`)).headers['dpop-nonce'] as string;
const dpop = (key: Key, url: string, nonce: string, token?: string) =>
  jws(
    { typ: 'dpop+jwt', alg: 'ES256', jwk: key.jwk },
    {
      jti: randomUUID(),
      htm: 'POST',
      htu: url,
      iat: nowSeconds(),
      nonce,
      ...(token ? { ath: createHash('sha256').update(token).digest('base64url') } : {}),
    },
    key.privateKey,
  );
const codeOf = (qrContent: string) =>
  JSON.parse(decodeURIComponent(qrContent.slice(CREDENTIAL_OFFER_URI_PREFIX.length))).grants[
    PRE_AUTHORIZED_CODE_GRANT
  ]['pre-authorized_code'] as string;
/** The real OpenID4VCI endpoints with `key`; the issued SD-JWT. */
async function receive(code: string, key: Key) {
  const tokenUrl = `${EMPLOYER}/token`;
  const granted = await request(t.app)
    .post(path(tokenUrl))
    .type('form')
    .set('DPoP', dpop(key, tokenUrl, await dpopNonce()))
    .send({ grant_type: PRE_AUTHORIZED_CODE_GRANT, 'pre-authorized_code': code });
  expect(granted.status, granted.text).toBe(200);
  const token = granted.body.access_token as string;
  const nonce = await dpopNonce();
  const cNonce = (await request(t.app).post(`${path(EMPLOYER)}/nonce`)).body.c_nonce as string;
  const url = `${EMPLOYER}/credential`;
  const issued = await request(t.app)
    .post(path(url))
    .set('Authorization', `DPoP ${token}`)
    .set('DPoP', dpop(key, url, nonce, token))
    .send({
      credential_configuration_id: 'EmploymentCredential',
      proofs: {
        jwt: [
          jws(
            { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: key.jwk },
            { aud: EMPLOYER, iat: nowSeconds(), nonce: cNonce },
            key.privateKey,
          ),
        ],
      },
    });
  expect(issued.status, issued.text).toBe(200);
  return issued.body.credentials[0].credential as string;
}
/** A credential collected by a wallet (old phone). */
async function delivered(name?: string) {
  const made = await pending(name);
  const offer = await api('post', '/credential-offers', 'officer').send({
    credentialId: made.credentialId,
  });
  expect(offer.status, offer.text).toBe(201);
  await receive(codeOf(offer.body.qrContent as string), newKey());
  return made;
}
const auditOf = async (caseId: string) =>
  t.database.db
    .select()
    .from(recoveryCaseEvents)
    .where(eq(recoveryCaseEvents.caseId, caseId))
    .orderBy(asc(recoveryCaseEvents.id));
const row = async (id: string) =>
  (await t.database.db.select().from(credentialRecords).where(eq(credentialRecords.id, id)))[0]!;

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-recovery-workflow-'));
  const captured = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
  logs = captured.lines;
  t = await authedTestApp(
    {
      PUBLIC_BASE_URL: BASE,
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      ISSUANCE_RATE_LIMIT_MAX: '100000',
      RECOVERY_RATE_LIMIT_MAX: '10000',
      LOG_LEVEL: 'debug',
    },
    captured.logger,
    { now },
  );
  tokens.officer = await t.tokenFor(STAFF.employerOfficer);
  tokens.admin = await t.tokenFor(STAFF.employerAdmin);
  tokens.bankAdmin = await t.tokenFor(STAFF.bankAdmin);
  expect((await api('post', '/issuers/employer-a/keys', 'admin')).status).toBe(201);
});

afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});

describe('helpers', () => {
  it('offer states: active → pending, redeemed → redeemed, anything else ended → expired', () => {
    expect(replacementOfferState('active')).toBe('pending');
    expect(replacementOfferState('redeemed')).toBe('redeemed');
    expect(replacementOfferState('expired')).toBe('expired');
    expect(replacementOfferState('invalidated')).toBe('expired');
  });

  it('a key fingerprint is the first 8 characters of the thumbprint, never more', () => {
    const key = newKey();
    expect(keyFingerprint(key.thumbprint)).toBe(key.thumbprint.slice(0, 8));
    expect(keyFingerprint(key.thumbprint)).toHaveLength(8);
    expect(keyFingerprint(null)).toBeNull();
  });
});

describe('queues, counts and search', () => {
  it('counts per queue for the whole organisation; queue and search filter the list', async () => {
    const before = (await api('get', '/recovery-cases', 'officer')).body.counts as Record<
      string,
      number
    >;
    const waiting = await delivered('Queue Waiting Holder');
    const awaiting = await delivered('Queue Awaiting Holder');
    const closed = await delivered('Queue Closed Holder');
    const approvedCase = (await openCase([waiting.credentialId])).body.id as string;
    expect((await approve(approvedCase)).status).toBe(200);
    const openedCase = (await openCase([awaiting.credentialId])).body.id as string;
    const cancelledCase = (await openCase([closed.credentialId])).body.id as string;
    expect((await api('post', `/recovery-cases/${cancelledCase}/cancel`, 'officer')).status).toBe(
      200,
    );

    const all = await api('get', '/recovery-cases', 'officer');
    expect(all.status).toBe(200);
    expect(all.body.counts).toEqual({
      awaiting_approval: before.awaiting_approval! + 1,
      waiting_for_holder: before.waiting_for_holder! + 1,
      completed: before.completed!,
      closed: before.closed! + 1,
    });

    const ids = async (query: string) =>
      (
        (await api('get', `/recovery-cases?${query}&limit=100`, 'officer')).body.cases as {
          id: string;
        }[]
      ).map((c) => c.id);
    expect(await ids('queue=awaiting_approval')).toContain(openedCase);
    expect(await ids('queue=awaiting_approval')).not.toContain(approvedCase);
    expect(await ids('queue=waiting_for_holder')).toContain(approvedCase);
    expect(await ids('queue=closed')).toContain(cancelledCase);
    expect(await ids('queue=completed')).not.toContain(approvedCase);

    // search: by name (any case, part of it) or by the holder's reference; LIKE wildcards are literal
    expect(await ids('q=queue%20awaiting')).toEqual([openedCase]);
    expect(await ids(`q=${waiting.reference.toLowerCase()}`)).toEqual([approvedCase]);
    expect(await ids('q=%25')).toEqual([]);
    expect(await ids('q=queue&queue=closed')).toEqual([cancelledCase]);

    const listed = (await api('get', `/recovery-cases?q=${awaiting.reference}`, 'officer')).body;
    expect(listed.cases[0].holders).toEqual([
      { fullName: 'Queue Awaiting Holder', externalRef: awaiting.reference },
    ]);
    expect(JSON.stringify(listed)).not.toContain(REFERENCE);
    expect(JSON.stringify(listed)).not.toContain(String(EMPLOYEE.nic_number));

    // another organisation sees none of it
    const bank = await api('get', '/recovery-cases?q=queue', 'bankAdmin');
    expect(bank.body.cases).toEqual([]);
    expect((await api('get', '/recovery-cases?queue=elsewhere', 'officer')).status).toBe(400);
    await api('post', `/recovery-cases/${openedCase}/cancel`, 'officer');
  });
});

describe('the holder summary and the holder’s active credentials', () => {
  it('the case shows the holder from the issuer’s record, the ID number masked by the server', async () => {
    const made = await delivered('Masked Summary Holder');
    const opened = await openCase([made.credentialId]);
    expect(opened.status).toBe(201);
    const nic = String(EMPLOYEE.nic_number);
    expect(opened.body.holders).toEqual([
      {
        id: made.holderId,
        fullName: 'Masked Summary Holder',
        externalRef: made.reference,
        recordType: 'employee',
        idNumberLast4: nic.slice(-4),
      },
    ]);
    expect(JSON.stringify(opened.body)).not.toContain(nic);
    await api('post', `/recovery-cases/${opened.body.id}/cancel`, 'officer');
  });

  it('candidates: only valid, delivered, unexpired credentials of this issuer; busy ones flagged', async () => {
    const made = await delivered('Candidate Holder');
    const answer = await api(
      'get',
      `/recovery-cases/holders/${made.holderId}/credentials`,
      'officer',
    );
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body.holder).toMatchObject({
      id: made.holderId,
      fullName: 'Candidate Holder',
      idNumberLast4: String(EMPLOYEE.nic_number).slice(-4),
    });
    expect(answer.body.credentials).toEqual([
      {
        credentialId: made.credentialId,
        credentialType: 'EmploymentCredential',
        issuedAt: expect.any(String),
        expiresAt: expect.any(String),
        inRecoveryCase: false,
      },
    ]);
    expect(JSON.stringify(answer.body)).not.toContain(String(EMPLOYEE.nic_number));

    // in an open case: still listed, flagged
    const opened = await openCase([made.credentialId]);
    const again = await api('get', `/recovery-cases/holders/${made.holderId}/credentials`, 'admin');
    expect(again.body.credentials[0].inRecoveryCase).toBe(true);
    await api('post', `/recovery-cases/${opened.body.id}/cancel`, 'officer');

    // a pending credential (never delivered) is not a candidate
    const notDelivered = await pending('Pending Candidate');
    const none = await api(
      'get',
      `/recovery-cases/holders/${notDelivered.holderId}/credentials`,
      'officer',
    );
    expect(none.body.credentials).toEqual([]);

    // another organisation's holder looks missing; a bad id is 400
    expect(
      (await api('get', `/recovery-cases/holders/${made.holderId}/credentials`, 'bankAdmin'))
        .status,
    ).toBe(404);
    expect(
      (await api('get', '/recovery-cases/holders/not-a-uuid/credentials', 'officer')).status,
    ).toBe(400);
  });
});

describe('per-credential tracking and supersession', () => {
  it('pending offer → collected with a NEW key: fingerprint, issued at, replacedBy; old stays revoked (device_lost)', async () => {
    const made = await delivered('Tracking Holder');
    const caseId = (await openCase([made.credentialId])).body.id as string;
    const before = (await getCase(caseId)).body.credentials[0];
    expect(before).toMatchObject({
      oldStatus: 'valid',
      revokedAt: null,
      offerState: null,
      replacement: null,
      replacedBy: null,
    });

    const approved = await approve(caseId);
    expect(approved.status).toBe(200);
    const waiting = (await getCase(caseId)).body.credentials[0];
    expect(waiting).toMatchObject({
      oldStatus: 'revoked',
      revocationReason: 'device_lost',
      offerState: 'pending',
      replacement: {
        credentialId: waiting.replacementCredentialId,
        status: 'pending',
        issuedAt: null,
        keyFingerprint: null,
      },
      replacedBy: null, // not superseded until a wallet collected the replacement
    });
    expect(waiting.revokedAt).toEqual(expect.any(String));

    const key = newKey();
    await receive(codeOf(approved.body.offers[0].qrContent as string), key);
    const done = await getCase(caseId);
    expect(done.body.status).toBe('completed');
    const item = done.body.credentials[0];
    expect(item).toMatchObject({
      oldStatus: 'revoked',
      revocationReason: 'device_lost',
      offerState: 'redeemed',
      replacedBy: item.replacementCredentialId,
      replacement: {
        status: 'valid',
        issuedAt: expect.any(String),
        keyFingerprint: key.thumbprint.slice(0, 8),
      },
    });
    expect(JSON.stringify(done.body)).not.toContain(key.thumbprint); // the fingerprint only

    // the stored link: the replacement names the old credential; the old one stays revoked with its reason
    const replacement = await row(item.replacementCredentialId as string);
    expect(replacement.replacesCredentialId).toBe(made.credentialId);
    const old = await row(made.credentialId);
    expect(old.status).toBe('revoked');
    expect(old.revocationReason).toBe('device_lost');
    expect(old.supersededAt).toBeNull();
  });

  it('an offer that ended unused shows as expired', async () => {
    const made = await delivered('Expired Offer Holder');
    const caseId = (await openCase([made.credentialId])).body.id as string;
    expect((await approve(caseId)).status).toBe(200);
    offset = 24 * 3_600_000;
    expect((await getCase(caseId)).body.credentials[0].offerState).toBe('expired');
  });
});

describe('detail corrections at approval', () => {
  it('the form reads the credential’s claims: admins only, while the case is opened, never cached', async () => {
    const made = await delivered('Claims Reader Holder');
    const caseId = (await openCase([made.credentialId])).body.id as string;
    const url = `/recovery-cases/${caseId}/credentials/${made.credentialId}/claims`;
    const read = await api('get', url, 'admin');
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toMatchObject({
      credentialId: made.credentialId,
      credentialType: 'EmploymentCredential',
      claims: { full_name: 'Claims Reader Holder', employee_id: made.reference },
    });
    expect((await api('get', url, 'officer')).status).toBe(403);
    expect((await api('get', url, 'bankAdmin')).status).toBe(404);
    const other = await delivered('Claims Other Holder');
    expect(
      (
        await api(
          'get',
          `/recovery-cases/${caseId}/credentials/${other.credentialId}/claims`,
          'admin',
        )
      ).status,
    ).toBe(404);
    expect(JSON.stringify(logs())).not.toContain('Claims Reader Holder');
    await api('post', `/recovery-cases/${caseId}/cancel`, 'officer');
    expect((await api('get', url, 'admin')).status).toBe(409);
  });

  it('the replacement and the holder record get the corrected details; the audit has field names only', async () => {
    const made = await delivered('Correction Holder');
    const caseId = (await openCase([made.credentialId])).body.id as string;
    const approved = await approve(caseId, {
      corrections: [
        {
          credentialId: made.credentialId,
          claims: { full_name: 'Corrected Holder Name', designation: 'Senior Analyst' },
        },
      ],
    });
    expect(approved.status, approved.text).toBe(200);
    const replacementId = approved.body.recoveryCase.credentials[0]
      .replacementCredentialId as string;

    const replacement = await row(replacementId);
    expect(replacement.claimsSnapshot).toMatchObject({
      full_name: 'Corrected Holder Name',
      designation: 'Senior Analyst',
      employee_id: made.reference,
    });
    expect(replacement.expiresAt.getTime()).toBeLessThanOrEqual(
      (await row(made.credentialId)).expiresAt.getTime(),
    );
    const [holder] = await t.database.db
      .select()
      .from(holders)
      .where(eq(holders.id, made.holderId));
    expect(holder!.fullName).toBe('Corrected Holder Name');
    expect(holder!.version).toBe(2);
    const changes = await t.database.db
      .select()
      .from(holderChangeEvents)
      .where(eq(holderChangeEvents.holderId, made.holderId));
    expect(changes.map((c) => c.changedFields)).toEqual([['designation', 'full_name']]);

    // the audit: the corrected field NAMES for that credential, never a value
    const audit = await auditOf(caseId);
    const corrected = audit.filter((e) => e.eventType === 'details_corrected');
    expect(corrected).toHaveLength(1);
    expect(corrected[0]).toMatchObject({
      credentialIds: [made.credentialId],
      changedFields: ['designation', 'full_name'],
    });
    expect(JSON.stringify(audit)).not.toContain('Senior Analyst');
    const timeline = await api('get', `/recovery-cases/${caseId}/events`, 'officer');
    expect(timeline.body.events.map((e: { eventType: string }) => e.eventType)).toEqual([
      'case_opened',
      'case_approved',
      'keys_deactivated',
      'credentials_revoked',
      'offers_created',
      'details_corrected',
    ]);
    expect(timeline.body.events.at(-1)).toMatchObject({
      staff: { id: expect.any(String), displayName: expect.any(String) },
      changedFields: ['designation', 'full_name'],
    });
    expect(timeline.body.events[0].changedFields).toEqual([]);
    const logged = JSON.stringify(logs());
    expect(logged).not.toContain('Corrected Holder Name');
    expect(logged).not.toContain('Senior Analyst');

    // the wallet collects the corrected credential
    const sdJwt = await receive(codeOf(approved.body.offers[0].qrContent as string), newKey());
    const disclosed = sdJwt
      .split('~')
      .slice(1)
      .filter(Boolean)
      .map((d) => JSON.parse(Buffer.from(d, 'base64url').toString('utf8')) as unknown[]);
    expect(disclosed).toContainEqual([expect.any(String), 'designation', 'Senior Analyst']);
  });

  it('refused corrections change nothing: unknown, reference, invalid value, credential outside the case', async () => {
    const made = await delivered('Refused Correction Holder');
    const other = await delivered('Not In Case Holder');
    const caseId = (await openCase([made.credentialId])).body.id as string;
    const correct = (claims: object, credentialId = made.credentialId) =>
      approve(caseId, { corrections: [{ credentialId, claims }] });

    const unknown = await correct({ favourite_colour: 'blue' });
    expect(unknown.status).toBe(422);
    expect(unknown.body.error.code).toBe('CORRECTION_INVALID');
    expect(unknown.body.error.details).toEqual([
      {
        credentialId: made.credentialId,
        path: 'claims.favourite_colour',
        code: 'unknown',
        message: 'is not a field of this credential',
      },
    ]);
    const reference = await correct({ employee_id: 'WRK-99999' });
    expect(reference.status).toBe(422);
    expect(reference.body.error.details[0]).toMatchObject({ code: 'reference' });
    const invalid = await correct({ full_name: '' });
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.details.map((d: { path: string }) => d.path)).toEqual(
      expect.arrayContaining(['claims.full_name', 'holder.claims.full_name']),
    );
    expect(JSON.stringify(invalid.body)).not.toContain(String(EMPLOYEE.full_name));
    const outside = await correct({ designation: 'X' }, other.credentialId);
    expect(outside.status).toBe(400);

    // request shape: 400 before anything
    expect(
      (await approve(caseId, { corrections: [{ credentialId: made.credentialId, claims: {} }] }))
        .status,
    ).toBe(400);
    expect((await approve(caseId, { corrections: [], extra: true })).status).toBe(400);
    expect(
      (
        await approve(caseId, {
          corrections: [
            { credentialId: made.credentialId, claims: { designation: 'A' } },
            { credentialId: made.credentialId, claims: { designation: 'B' } },
          ],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await approve(caseId, {
          corrections: [{ credentialId: made.credentialId, claims: { 'Bad Name': 'x' } }],
        })
      ).status,
    ).toBe(400);

    // nothing happened
    expect((await getCase(caseId)).body.status).toBe('opened');
    expect((await row(made.credentialId)).status).toBe('valid');
    const [holder] = await t.database.db
      .select()
      .from(holders)
      .where(eq(holders.id, made.holderId));
    expect(holder!.version).toBe(1);
    expect((await auditOf(caseId)).map((e) => e.eventType)).toEqual(['case_opened']);

    // and an empty corrections list is an ordinary approval
    expect((await approve(caseId, { corrections: [] })).status).toBe(200);
    expect((await auditOf(caseId)).some((e) => e.eventType === 'details_corrected')).toBe(false);
  });

  it('a correction that changes nothing is no correction; removing an optional field is one', async () => {
    const made = await delivered('Same Value Holder');
    const caseId = (await openCase([made.credentialId])).body.id as string;
    const optional = Object.keys(EMPLOYEE).find((name) => name === 'work_phone');
    const claims: Record<string, unknown> = { full_name: 'Same Value Holder' };
    if (optional) claims[optional] = null;
    const approved = await approve(caseId, {
      corrections: [{ credentialId: made.credentialId, claims }],
    });
    expect(approved.status, approved.text).toBe(200);
    const corrected = (await auditOf(caseId)).filter((e) => e.eventType === 'details_corrected');
    if (optional) {
      expect(corrected.map((e) => e.changedFields)).toEqual([[optional]]);
      const replacement = await row(
        approved.body.recoveryCase.credentials[0].replacementCredentialId as string,
      );
      expect(replacement.claimsSnapshot).not.toHaveProperty(optional);
    } else {
      expect(corrected).toEqual([]);
    }
  });

  it('the database refuses values in the audit: names only, and only for details_corrected', async () => {
    const made = await delivered('Audit Check Holder');
    const caseId = (await openCase([made.credentialId])).body.id as string;
    const [opened] = await auditOf(caseId);
    const insert = (eventType: 'details_corrected' | 'case_opened', changedFields: string[]) =>
      t.database.db.insert(recoveryCaseEvents).values({
        caseId,
        orgId: 'employer-a',
        eventType,
        staffId: opened!.staffId,
        credentialIds: [made.credentialId],
        changedFields,
        createdAt: now(),
      });
    await expect(insert('details_corrected', ['Lahiru Silva'])).rejects.toThrow();
    await expect(insert('details_corrected', [])).rejects.toThrow();
    await expect(insert('case_opened', ['full_name'])).rejects.toThrow();
    await expect(insert('details_corrected', ['full_name'])).resolves.toBeDefined();
    await api('post', `/recovery-cases/${caseId}/cancel`, 'officer');
  });
});

describe('the admin export', () => {
  it('CSV of the cases opened in the period: ids, dates, statuses, counts and codes only', async () => {
    const made = await delivered('Export Holder');
    const caseId = (await openCase([made.credentialId])).body.id as string;
    expect(
      (
        await approve(caseId, {
          corrections: [
            { credentialId: made.credentialId, claims: { designation: 'Exported Title' } },
          ],
        })
      ).status,
    ).toBe(200);
    const day = new Date(now().getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const answer = await api('get', `/recovery-cases/export?from=${day}&to=${day}`, 'admin');
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['content-disposition']).toBe(
      `attachment; filename=recovery-cases-employer-a-${day}-${day}.csv`,
    );
    const lines = answer.text.trimEnd().split('\r\n');
    expect(lines[0]).toBe(EXPORT_COLUMNS.join(','));
    const mine = lines.find((line) => line.startsWith(caseId))!.split(',');
    const cell = (name: (typeof EXPORT_COLUMNS)[number]) => mine[EXPORT_COLUMNS.indexOf(name)];
    expect(cell('status')).toBe('approved');
    expect(cell('identity_check_method')).toBe('existing_hr_record');
    expect(cell('credential_count')).toBe('1');
    expect(cell('collected_count')).toBe('0');
    expect(cell('corrected_count')).toBe('1');
    expect(cell('recovery_request_linked')).toBe('false');
    expect(cell('opened_by_staff_id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(cell('cancelled_by_staff_id')).toBe('');
    // never a claim, a reference, a holder's name or reference
    for (const secret of [REFERENCE, 'Export Holder', made.reference, 'Exported Title'])
      expect(answer.text).not.toContain(secret);

    // a period without it
    const empty = await api('get', '/recovery-cases/export?from=2020-01-01&to=2020-01-31', 'admin');
    expect(empty.text).toBe(`${EXPORT_COLUMNS.join(',')}\r\n`);
    const log = logs().find((l) => l.action === 'recovery_cases_export');
    expect(log).toMatchObject({ rows: expect.any(Number) });
  });

  it('admins only; the period is checked', async () => {
    expect(
      (await api('get', '/recovery-cases/export?from=2026-12-01&to=2026-12-31', 'officer')).status,
    ).toBe(403);
    expect((await api('get', '/recovery-cases/export?from=2026-12-01&to=2026-12-31')).status).toBe(
      401,
    );
    for (const query of [
      'from=2026-12-31&to=2026-12-01',
      'from=2025-01-01&to=2026-12-31',
      'from=yesterday&to=2026-12-31',
      'to=2026-12-31',
    ])
      expect((await api('get', `/recovery-cases/export?${query}`, 'admin')).status, query).toBe(
        400,
      );
    // another organisation's admin gets their own (none of employer-a's)
    const bank = await api(
      'get',
      '/recovery-cases/export?from=2026-01-01&to=2026-12-31',
      'bankAdmin',
    );
    expect(bank.status).toBe(200);
    expect(bank.text).not.toContain('existing_hr_record');
  });
});
