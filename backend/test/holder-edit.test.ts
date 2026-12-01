/**
 * PATCH /holders/:id (officer, admin): the full record is checked again, the reference never changes, the version must
 * be the current one, the audit trail has field NAMES only, and the active credential is reported (Decision 035).
 */
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  credentialRecords,
  holderChangeEvents,
  holders,
  organisationStaff,
} from '../src/db/schema.js';
import { createKeyStore } from '../src/keys/key-store.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import {
  createCredentialsService,
  type CredentialsService,
} from '../src/services/credentials.service.js';
import { MAX_CHANGES_SHOWN } from '../src/services/holders.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { dbError } from './db/helpers.js';
import { captureLogger } from './helpers.js';

const PASSPHRASE = 'test-key-passphrase-123';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const NOW = new Date('2026-12-01T06:00:00.000Z');
const SECRET = 'Zebra Handler Confidential';

const fixture = (file: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/seed-data/${file}`, import.meta.url), 'utf8')) as {
    records: { claims: Record<string, unknown> }[];
  };
const EMPLOYEE = fixture('employees.json').records[0]!.claims;
const CUSTOMER = fixture('customers.json').records[0]!.claims;

let t: AuthedTestApp;
let logs: () => Record<string, unknown>[];
let keysDir: string;
let signer: CredentialsService;
let clock = NOW;
let tokens: Record<'employerOfficer' | 'employerAdmin' | 'bankOfficer' | 'bankAdmin', string>;

type Token = string | null;
const call = (
  method: 'get' | 'post' | 'patch',
  path: string,
  body?: object,
  token: Token = tokens.employerOfficer,
) => {
  const req = request(t.app)[method](`/api/v1${path}`);
  if (token) void req.set('Authorization', `Bearer ${token}`);
  return body ? req.send(body) : req;
};
const patch = (id: string, body: object, token: Token = tokens.employerOfficer) =>
  call('patch', `/holders/${id}`, body, token);

let counter = 0;
async function newEmployee(claims: Record<string, unknown> = {}) {
  counter += 1;
  const res = await call('post', '/holders', {
    claims: { ...EMPLOYEE, employee_id: `STC-6${String(counter).padStart(4, '0')}`, ...claims },
  });
  expect(res.status).toBe(201);
  return res.body as {
    id: string;
    externalRef: string;
    version: number;
    claims: Record<string, unknown>;
  };
}
async function newCustomer(claims: Record<string, unknown> = {}) {
  counter += 1;
  const res = await call(
    'post',
    '/holders',
    {
      externalRef: `CUS-ED-${String(counter).padStart(4, '0')}`,
      claims: { ...CUSTOMER, ...claims },
    },
    tokens.bankOfficer,
  );
  expect(res.status).toBe(201);
  return res.body as { id: string; externalRef: string; version: number };
}
const rowOf = async (id: string) =>
  (await t.database.db.select().from(holders).where(eq(holders.id, id)))[0]!;
const eventsOf = (id: string) =>
  t.database.db.select().from(holderChangeEvents).where(eq(holderChangeEvents.holderId, id));
const walletKey = () =>
  generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' });

async function issue(holderId: string, sign: boolean) {
  const res = await call('post', '/credentials', { holderId });
  expect(res.status).toBe(201);
  if (sign) await signer.signCredential(res.body.id as string, walletKey());
  return res.body.id as string;
}

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-holder-edit-'));
  const capture = captureLogger();
  logs = capture.lines;
  t = await authedTestApp(
    { ISSUER_KEYS_DIR: keysDir, ISSUER_KEY_PASSPHRASE: PASSPHRASE },
    capture.logger,
    { now: () => clock },
  );
  const [employerOfficer, employerAdmin, bankOfficer, bankAdmin] = await Promise.all([
    t.tokenFor(STAFF.employerOfficer),
    t.tokenFor(STAFF.employerAdmin),
    t.tokenFor(STAFF.bankOfficer),
    t.tokenFor(STAFF.bankAdmin),
  ]);
  tokens = { employerOfficer, employerAdmin, bankOfficer, bankAdmin };
  const key = await call('post', '/issuers/employer-a/keys', {}, tokens.employerAdmin);
  expect(key.status).toBe(201);
  signer = createCredentialsService(t.database.db, loadCredentialSchemas(), {
    keyStore: createKeyStore({
      db: t.database.db,
      source: 'file',
      keysDir,
      passphrase: PASSPHRASE,
    }),
    publicBaseUrl: 'http://localhost:4000',
    now: () => clock,
  });
});
afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});

describe('changing a record', () => {
  it('officer: changes what is sent, keeps the rest, raises the version', async () => {
    const before = await newEmployee();
    expect(before.version).toBe(1);
    const res = await patch(before.id, {
      version: 1,
      claims: { designation: 'Senior Coordinator', full_name: 'Lahiru A. Silva' },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: before.id,
      version: 2,
      externalRef: before.externalRef,
      fullName: 'Lahiru A. Silva',
      hasActiveCredential: false,
      activeCredentialId: null,
      activeCredentialStatus: null,
    });
    expect(res.body.claims).toEqual({
      ...before.claims,
      designation: 'Senior Coordinator',
      full_name: 'Lahiru A. Silva',
    });
    const row = await rowOf(before.id);
    expect(row).toMatchObject({ fullName: 'Lahiru A. Silva', version: 2, claims: res.body.claims });
    const again = await call('get', `/holders/${before.id}`);
    expect(again.body).toEqual(res.body);
    // and the list finds the new name
    const list = await call('get', '/holders?search=Lahiru%20A.');
    expect(list.body.holders.map((h: { id: string }) => h.id)).toContain(before.id);
  });

  it('admin may; null removes an optional claim; a new claim is added', async () => {
    const before = await newEmployee({ work_location: 'Galle Branch' });
    const res = await patch(
      before.id,
      { version: 1, claims: { work_location: null, work_email: 'a@serendib.example' } },
      tokens.employerAdmin,
    );
    expect(res.status).toBe(200);
    expect(res.body.claims).not.toHaveProperty('work_location');
    expect(res.body.claims.work_email).toBe('a@serendib.example');
    expect(res.body.changes[0].changedFields).toEqual(['work_email', 'work_location']);
  });

  it('an object claim is replaced as a whole', async () => {
    const before = await newCustomer();
    const address = {
      line1: 'No. 5, Lake Road',
      city: 'Kandy',
      district: 'Kandy',
      postal_code: '20000',
      country: 'LK',
    };
    const res = await patch(
      before.id,
      { version: 1, claims: { permanent_address: address } },
      tokens.bankOfficer,
    );
    expect(res.status).toBe(200);
    expect(res.body.claims.permanent_address).toEqual(address);
    expect(res.body.changes[0].changedFields).toEqual(['permanent_address']);
  });

  it('age_over_18 is worked out from the date of birth, never taken from the client', async () => {
    const before = await newCustomer({ date_of_birth: '1990-05-01' });
    const child = await patch(
      before.id,
      { version: 1, claims: { date_of_birth: '2012-05-01', age_over_18: true } },
      tokens.bankOfficer,
    );
    expect(child.status).toBe(200);
    expect(child.body.claims.age_over_18).toBe(false);
    expect(child.body.changes[0].changedFields).toEqual(['age_over_18', 'date_of_birth']);
    const only = await patch(
      before.id,
      { version: 2, claims: { age_over_18: true } },
      tokens.bankOfficer,
    );
    expect(only.body).toMatchObject({ version: 2, claims: { age_over_18: false } });
    expect(await eventsOf(before.id)).toHaveLength(1);
  });

  it('nothing different: 200, no new version, no audit row', async () => {
    const before = await newEmployee();
    const { updatedAt } = await rowOf(before.id);
    for (const claims of [{}, { designation: before.claims.designation }]) {
      const res = await patch(before.id, { version: 1, claims });
      expect(res.status).toBe(200);
      expect(res.body.version).toBe(1);
    }
    expect((await rowOf(before.id)).updatedAt).toEqual(updatedAt);
    expect(await eventsOf(before.id)).toEqual([]);
  });

  it('a portrait can be added and removed', async () => {
    const before = await newEmployee();
    const portrait = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64')}`;
    const added = await patch(before.id, { version: 1, claims: { portrait } });
    expect(added.body.claims.portrait).toBe(portrait);
    const removed = await patch(before.id, { version: 2, claims: { portrait: null } });
    expect(removed.body.claims).not.toHaveProperty('portrait');
  });
});

describe('the reference never changes', () => {
  it('employee: employee_id or externalRef of another value, or removed', async () => {
    const before = await newEmployee();
    for (const body of [
      { version: 1, claims: { employee_id: 'STC-99999' } },
      { version: 1, claims: { employee_id: null } },
      { version: 1, externalRef: 'STC-99999', claims: {} },
    ]) {
      const res = await patch(before.id, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('EXTERNAL_REF_IMMUTABLE');
    }
    expect((await rowOf(before.id)).version).toBe(1);
  });

  it('customer: externalRef', async () => {
    const before = await newCustomer();
    const res = await patch(
      before.id,
      { version: 1, externalRef: 'CUS-999999', claims: { occupation: 'Teacher' } },
      tokens.bankAdmin,
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('EXTERNAL_REF_IMMUTABLE');
    expect((await rowOf(before.id)).claims).not.toMatchObject({ occupation: 'Teacher' });
  });

  it('the same reference is no change', async () => {
    const before = await newEmployee();
    const res = await patch(before.id, {
      version: 1,
      externalRef: before.externalRef,
      claims: { employee_id: before.externalRef, department: 'Finance' },
    });
    expect(res.status).toBe(200);
    expect(res.body.changes[0].changedFields).toEqual(['department']);
  });
});

describe('the whole record is checked again', () => {
  it('the same issues as at registration', async () => {
    const before = await newEmployee();
    const wrong = { designation: 'A', employment_type: 'other', unknown_claim: 1, full_name: null };
    const res = await patch(before.id, { version: 1, claims: wrong });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const { full_name: _name, ...rest } = before.claims;
    const atRegistration = await call('post', '/holders', {
      claims: { ...rest, ...wrong, full_name: undefined, employee_id: 'STC-69999' },
    });
    expect(res.body.error.details).toEqual(atRegistration.body.error.details);
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'claims.designation',
      'claims.employment_type',
      'claims.full_name',
      'claims.unknown_claim',
    ]);
    expect(await rowOf(before.id)).toMatchObject({ version: 1, claims: before.claims });
  });

  it('a rule between fields (a passport needs its expiry date)', async () => {
    const before = await newCustomer({
      id_document_type: 'nic',
      id_document_number: '199212345678',
    });
    const res = await patch(
      before.id,
      { version: 1, claims: { id_document_type: 'passport', id_document_number: 'N1234567' } },
      tokens.bankOfficer,
    );
    expect(res.status).toBe(400);
    expect(res.body.error.details).toContainEqual({
      path: 'claims.id_document_expiry',
      code: 'required',
      message: 'is required',
    });
  });

  it('a portrait over the limit', async () => {
    const before = await newEmployee();
    const portrait = `data:image/jpeg;base64,${'A'.repeat(54_640)}`;
    const res = await patch(before.id, { version: 1, claims: { portrait } });
    expect(res.body.error.details[0]).toMatchObject({
      path: 'claims.portrait',
      code: 'photoTooLarge',
    });
  });

  it.each([
    ['no version', { claims: {} }],
    ['a version that is no number', { version: '1', claims: {} }],
    ['version 0', { version: 0, claims: {} }],
    ['no claims', { version: 1 }],
    ['claims that are a list', { version: 1, claims: [] }],
  ])('%s', async (_name, body) => {
    const before = await newEmployee();
    const res = await patch(before.id, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('optimistic concurrency', () => {
  it('an older version: 409 with the current one, and nothing written', async () => {
    const before = await newEmployee();
    await patch(before.id, { version: 1, claims: { department: 'Finance' } });
    const res = await patch(
      before.id,
      { version: 1, claims: { department: SECRET } },
      tokens.employerAdmin,
    );
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'HOLDER_CHANGED',
      details: { currentVersion: 2 },
    });
    expect(JSON.stringify(res.body)).not.toContain('Finance');
    expect((await rowOf(before.id)).claims.department).toBe('Finance');
    expect(await eventsOf(before.id)).toHaveLength(1);
    // with the current version it works
    expect(
      (await patch(before.id, { version: 2, claims: { department: 'HR' } })).body.version,
    ).toBe(3);
  });

  it('a version from the future is a conflict too', async () => {
    const before = await newEmployee();
    const res = await patch(before.id, { version: 7, claims: { department: 'HR' } });
    expect(res.status).toBe(409);
  });

  it('of simultaneous edits exactly one succeeds', async () => {
    const before = await newEmployee();
    const results = await Promise.all(
      ['Alpha', 'Bravo', 'Charlie', 'Delta'].map((department) =>
        patch(before.id, { version: 1, claims: { department } }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect((await rowOf(before.id)).version).toBe(2);
    expect(await eventsOf(before.id)).toHaveLength(1);
  });
});

describe('who may', () => {
  it('without a login: 401', async () => {
    const before = await newEmployee();
    const res = await patch(before.id, { version: 1, claims: { department: 'HR' } }, null);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('another issuer’s record looks like an unknown one (404)', async () => {
    const before = await newEmployee();
    const body = { version: 1, claims: { department: 'HR' } };
    const other = await patch(before.id, body, tokens.bankAdmin);
    const unknown = await patch(UNKNOWN_ID, body);
    for (const res of [other, unknown]) {
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({
        code: 'HOLDER_NOT_FOUND',
        message: 'Holder record not found',
      });
    }
    expect((await rowOf(before.id)).version).toBe(1);
    expect((await patch('not-a-uuid', body)).status).toBe(400);
  });
});

describe('the audit trail', () => {
  it('one row per change: staff, time and field names; no value anywhere, also not in the log', async () => {
    const before = await newEmployee();
    clock = new Date('2026-12-02T08:30:00.000Z');
    const res = await patch(before.id, {
      version: 1,
      claims: { designation: SECRET, work_phone: '+94112345678' },
    });
    clock = NOW;
    expect(res.status).toBe(200);
    const rows = await eventsOf(before.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      issuerId: 'employer-a',
      changedFields: ['designation', 'work_phone'],
      createdAt: new Date('2026-12-02T08:30:00.000Z'),
    });
    const [officer] = await t.database.db
      .select()
      .from(organisationStaff)
      .where(eq(organisationStaff.email, STAFF.employerOfficer));
    expect(rows[0]!.staffId).toBe(officer!.id);
    expect(res.body.changes).toEqual([
      {
        changedFields: ['designation', 'work_phone'],
        staff: { id: officer!.id, displayName: officer!.displayName },
        createdAt: '2026-12-02T08:30:00.000Z',
      },
    ]);
    const stored = JSON.stringify(
      (await t.database.db.execute(sql`select * from holder_change_events`)) as unknown,
    );
    for (const value of [SECRET, '+94112345678', String(before.claims.designation)]) {
      expect(stored).not.toContain(value);
      expect(JSON.stringify(logs())).not.toContain(value);
    }
    expect(logs()).toContainEqual(
      expect.objectContaining({
        msg: 'Holder record changed',
        holderId: before.id,
        issuerId: 'employer-a',
        staffId: officer!.id,
        version: 2,
        changed: 2,
      }),
    );
  });

  it('newest first, with names; the last 50 are shown', async () => {
    const before = await newEmployee();
    const [officer] = await t.database.db
      .select()
      .from(organisationStaff)
      .where(eq(organisationStaff.email, STAFF.employerOfficer));
    await t.database.db.insert(holderChangeEvents).values(
      Array.from({ length: MAX_CHANGES_SHOWN + 5 }, (_, i) => ({
        holderId: before.id,
        issuerId: 'employer-a',
        staffId: officer!.id,
        changedFields: ['department'],
        createdAt: new Date(NOW.getTime() + i * 1000),
      })),
    );
    const { body } = await call('get', `/holders/${before.id}`);
    expect(body.changes).toHaveLength(MAX_CHANGES_SHOWN);
    const times = body.changes.map((c: { createdAt: string }) => c.createdAt);
    expect(times).toEqual([...times].sort().reverse());
    expect(times[0]).toBe(new Date(NOW.getTime() + 54_000).toISOString());
  });

  it('the list of holders has no history', async () => {
    const { body } = await call('get', '/holders?limit=5');
    for (const holder of body.holders) {
      expect(holder).not.toHaveProperty('changes');
      expect(holder).not.toHaveProperty('claims');
    }
  });

  it('the database: append-only, names only, and only the holder’s own issuer', async () => {
    const before = await newEmployee();
    const [officer] = await t.database.db
      .select()
      .from(organisationStaff)
      .where(eq(organisationStaff.email, STAFF.employerOfficer));
    const insert = (changedFields: string[], issuerId = 'employer-a') =>
      t.database.db
        .insert(holderChangeEvents)
        .values({ holderId: before.id, issuerId, staffId: officer!.id, changedFields });
    await insert(['full_name']);
    await expect(
      dbError(t.database.db.update(holderChangeEvents).set({ changedFields: ['x'] })),
    ).resolves.toContain('append-only');
    await expect(dbError(t.database.db.delete(holderChangeEvents))).resolves.toContain(
      'append-only',
    );
    for (const wrong of [[], [''], ['Lahiru Silva'], ['ab', 'A,b'], ['x'.repeat(61)], ['a,b c']]) {
      await expect(dbError(insert(wrong))).resolves.toContain('holder_change_events_fields');
    }
    await expect(dbError(insert(['full_name'], 'bank-a'))).resolves.toContain('foreign key');
    await expect(
      dbError(t.database.db.update(holders).set({ version: 0 }).where(eq(holders.id, before.id))),
    ).resolves.toContain('holders_version_check');
  });
});

describe('the active credential', () => {
  it('none, waiting for the wallet, in the wallet, expired, revoked', async () => {
    const { id } = await newEmployee();
    const flags = async () => {
      const { body } = await call('get', `/holders/${id}`);
      return [body.hasActiveCredential, body.activeCredentialId, body.activeCredentialStatus];
    };
    expect(await flags()).toEqual([false, null, null]);
    const credentialId = await issue(id, false);
    expect(await flags()).toEqual([true, credentialId, 'pending']);
    await signer.signCredential(credentialId, walletKey());
    expect(await flags()).toEqual([true, credentialId, 'valid']);

    const res = await patch(id, { version: 1, claims: { designation: 'Director' } });
    expect(res.body).toMatchObject({
      hasActiveCredential: true,
      activeCredentialId: credentialId,
      activeCredentialStatus: 'valid',
    });
    // the credential itself is not touched by the edit
    const [record] = await t.database.db
      .select()
      .from(credentialRecords)
      .where(eq(credentialRecords.id, credentialId));
    expect(record!.claimsSnapshot.designation).not.toBe('Director');

    clock = new Date(record!.expiresAt);
    expect(await flags()).toEqual([false, null, null]);
    clock = NOW;
    await call(
      'post',
      `/credentials/${credentialId}/revoke`,
      { reason: 'employment_ended' },
      tokens.employerAdmin,
    );
    expect(await flags()).toEqual([false, null, null]);
  });

  it('after the edit the reissue preview shows the difference, and the replacement is the active one', async () => {
    const { id } = await newEmployee();
    const oldId = await issue(id, true);
    await patch(id, { version: 1, claims: { designation: 'Head of Logistics' } });
    const preview = await call('post', `/credentials/${oldId}/reissue/preview`, {
      reason: 'details_changed',
    });
    expect(preview.body.changedFields).toEqual(['designation']);
    const reissued = await call('post', `/credentials/${oldId}/reissue`, {
      reason: 'details_changed',
    });
    expect(reissued.status).toBe(201);
    const { body } = await call('get', `/holders/${id}`);
    expect(body).toMatchObject({
      activeCredentialId: reissued.body.credential.id,
      activeCredentialStatus: 'pending',
    });
  });

  it('a revoked credential of another holder is never shown', async () => {
    const a = await newEmployee();
    const b = await newEmployee();
    await issue(a.id, true);
    const { body } = await call('get', `/holders/${b.id}`);
    expect(body.hasActiveCredential).toBe(false);
  });
});
