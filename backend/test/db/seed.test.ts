import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createDatabase, type Database } from '../../src/db/client.js';
import {
  holders,
  organisations,
  organisationStaff,
  organisationTemplateEvents,
  organisationTemplates,
  verifierProfiles,
} from '../../src/db/schema.js';
import { SEED_DATA_DIR, seedDatabase } from '../../src/db/seed.js';
import { verifyPassword } from '../../src/lib/passwords.js';
import { testConfig } from '../helpers.js';
import { freshDatabase } from './helpers.js';

const FIXTURES = fileURLToPath(new URL('../fixtures/seed-data/', import.meta.url));

describe('seeding sample records', () => {
  let database: Database;
  beforeAll(async () => {
    database = await freshDatabase();
  });
  afterAll(() => database.close());

  it('stores issuers, staff and holders from the synthetic seed data', async () => {
    const result = await seedDatabase(database.db, {
      dataDir: FIXTURES,
      staffPassword: 'test-password-123',
    });
    expect(result).toMatchObject({
      issuers: 3,
      staff: 6,
      holders: 5,
      verifiers: 2,
      verifierStaff: 5,
    });
  });

  it('retrieves holders with their issuer and original claims', async () => {
    const employee = await database.db.query.holders.findFirst({
      where: eq(holders.externalRef, 'STC-00001'),
      with: { issuer: true },
    });
    expect(employee?.issuer.id).toBe('employer-a');
    expect(employee?.recordType).toBe('employee');
    expect(employee?.claims).toHaveProperty('designation');
    expect(employee?.subjectRef).toBe('P0001');

    const customers = await database.db
      .select()
      .from(holders)
      .where(eq(holders.issuerId, 'bank-a'));
    expect(customers).toHaveLength(2);
    expect(customers[0]?.claims).toHaveProperty('id_document_number');
  });

  it('links the same synthetic person across two issuers via subject_ref', async () => {
    const records = await database.db.select().from(holders).where(eq(holders.subjectRef, 'P0001'));
    expect(records.map((r) => r.issuerId).sort()).toEqual(['bank-a', 'employer-a']);
  });

  it('creates working staff logins', async () => {
    const admin = await database.db.query.organisationStaff.findFirst({
      where: eq(organisationStaff.email, 'admin@bank-a.example'),
    });
    expect(admin?.issuerRole).toBe('issuer_admin');
    expect(await verifyPassword('test-password-123', admin!.passwordHash)).toBe(true);
  });

  it('stores the organisations that verify, with their profiles and roles', async () => {
    const all = await database.db.select().from(organisations).orderBy(organisations.id);
    expect(all.map((o) => [o.id, o.canIssue, o.canVerify, o.issuerType])).toEqual([
      ['agency-a', false, true, null],
      ['bank-a', true, true, 'bank'],
      ['employer-a', true, false, 'employer'],
      ['employer-b', true, false, 'employer'],
      ['phone-shop-a', false, true, null],
    ]);
    const profiles = await database.db
      .select()
      .from(verifierProfiles)
      .orderBy(verifierProfiles.organisationId);
    expect(profiles.map((p) => p.organisationId)).toEqual(['agency-a', 'bank-a', 'phone-shop-a']);
    for (const profile of profiles) {
      expect(profile).toMatchObject({
        verificationStatus: 'verified',
        verifiedAt: expect.any(Date),
      });
      expect(profile.displayNameSi).toMatch(/[\u0D80-\u0DFF]/);
      expect(profile.privacyPolicyUrl).toMatch(/^https:\/\/[a-z-]+\.example\/privacy$/);
    }
    for (const profile of profiles)
      expect(profile.website).toMatch(/^https:\/\/[a-z-]+\.example\/$/);
    const bankAdmin = await database.db.query.organisationStaff.findFirst({
      where: eq(organisationStaff.email, 'admin@bank-a.example'),
    });
    expect(bankAdmin).toMatchObject({
      issuerRole: 'issuer_admin',
      verifierRole: 'verifier_admin',
    });
  });

  it('a database seeded before verifiers existed gets them; what was changed since stays', async () => {
    const set = (values: object) =>
      database.db
        .update(organisationStaff)
        .set(values)
        .where(eq(organisationStaff.email, 'admin@bank-a.example'));
    await set({ verifierRole: null });
    await database.db
      .update(organisations)
      .set({ canVerify: false })
      .where(eq(organisations.id, 'bank-a'));
    await database.db
      .update(verifierProfiles)
      .set({ displayName: 'Changed since' })
      .where(eq(verifierProfiles.organisationId, 'agency-a'));
    await seedDatabase(database.db, { dataDir: FIXTURES, staffPassword: 'another-password-1' });
    const admin = await database.db.query.organisationStaff.findFirst({
      where: eq(organisationStaff.email, 'admin@bank-a.example'),
      with: { organisation: { with: { verifierProfile: true } } },
    });
    expect(admin).toMatchObject({ issuerRole: 'issuer_admin', verifierRole: 'verifier_admin' });
    expect(admin?.organisation.canVerify).toBe(true);
    expect(admin?.organisation.verifierProfile?.displayName).toBe('UniVault Demo Bank');
    expect(await verifyPassword('test-password-123', admin!.passwordHash)).toBe(true);
    const [agency] = await database.db
      .select()
      .from(verifierProfiles)
      .where(eq(verifierProfiles.organisationId, 'agency-a'));
    expect(agency?.displayName).toBe('Changed since');
    // A role somebody gave on purpose is not raised
    await set({ verifierRole: 'verifier_officer' });
    await seedDatabase(database.db, { dataDir: FIXTURES, staffPassword: 'another-password-1' });
    const again = await database.db.query.organisationStaff.findFirst({
      where: eq(organisationStaff.email, 'admin@bank-a.example'),
    });
    expect(again?.verifierRole).toBe('verifier_officer');
  });

  it('completes and verifies a profile seeded before migration 0014, never one that was edited or decided about', async () => {
    const old = await freshDatabase();
    await seedDatabase(old.db, { dataDir: FIXTURES, staffPassword: 'test-password-123' });
    await old.exec(`DELETE FROM verifier_profiles`);
    await old.exec(`
      ALTER TABLE verifier_verification_events DISABLE TRIGGER verifier_verification_events_no_change;
      DELETE FROM verifier_verification_events WHERE organisation_id <> 'phone-shop-a';
      INSERT INTO verifier_profiles (organisation_id, display_name, legal_name, website) VALUES
        ('agency-a', 'Lanka Talent Bridge (Demo)', 'X Y', 'https://lanka-talent-bridge.example/'),
        ('bank-a', 'Another name', 'X Y', 'https://bank-a.example/'),
        ('phone-shop-a', 'Ceylon Mobile House (Demo)', 'X Y', 'https://ceylon-mobile.example/');`);
    await seedDatabase(old.db, { dataDir: FIXTURES, staffPassword: 'test-password-123' });
    const status = async () =>
      (await old.db.select().from(verifierProfiles).orderBy(verifierProfiles.organisationId)).map(
        (p) => [p.organisationId, p.verificationStatus],
      );
    expect(await status()).toEqual([
      ['agency-a', 'verified'],
      ['bank-a', 'unverified'],
      ['phone-shop-a', 'unverified'],
    ]);
    await old.close();
  });

  it('enables the templates each verifier needs; what somebody decided since stays', async () => {
    const enabled = async () =>
      (
        await database.db
          .select()
          .from(organisationTemplates)
          .orderBy(organisationTemplates.organisationId, organisationTemplates.templateId)
      ).map((t) => [t.organisationId, t.templateId, t.enabled, t.updatedBy]);
    const asSeeded = [
      ['agency-a', 'employment-verification', true, null],
      ['bank-a', 'age-verification', true, null],
      ['bank-a', 'employment-verification', true, null],
      ['bank-a', 'kyc-verification', true, null],
      ['phone-shop-a', 'age-verification', true, null],
    ];
    expect(await enabled()).toEqual(asSeeded);
    // each with ONE history entry, although the seed has run several times
    const events = await database.db
      .select()
      .from(organisationTemplateEvents)
      .orderBy(organisationTemplateEvents.organisationId, organisationTemplateEvents.templateId);
    expect(events.map((e) => [e.organisationId, e.templateId, e.enabled, e.staffId])).toEqual(
      asSeeded,
    );
    await database.db
      .update(organisationTemplates)
      .set({ enabled: false })
      .where(eq(organisationTemplates.organisationId, 'phone-shop-a'));
    await seedDatabase(database.db, { dataDir: FIXTURES, staffPassword: 'test-password-123' });
    expect((await enabled()).at(-1)).toEqual(['phone-shop-a', 'age-verification', false, null]);
  });

  it('the seed data and the fixtures use the same templates; an unknown one is refused', async () => {
    const templatesIn = async (dir: string) => {
      const file = JSON.parse(await readFile(join(dir, 'verifiers.json'), 'utf8')) as {
        verifiers: { organisation_key: string; templates: string[] }[];
      };
      return file.verifiers.map((v) => [v.organisation_key, v.templates]);
    };
    expect(await templatesIn(SEED_DATA_DIR)).toEqual(await templatesIn(FIXTURES));
    const dir = await mkdtemp(join(tmpdir(), 'univault-seed-'));
    try {
      await cp(FIXTURES, dir, { recursive: true });
      const path = join(dir, 'verifiers.json');
      const text = await readFile(path, 'utf8');
      await writeFile(path, text.replaceAll('kyc-verification', 'everything'));
      await expect(seedDatabase(database.db, { dataDir: dir })).rejects.toThrow(
        'bank-a uses an unknown template (everything)',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('is safe to run again (no duplicates)', async () => {
    const again = await seedDatabase(database.db, {
      dataDir: FIXTURES,
      staffPassword: 'test-password-123',
    });
    expect(again).toMatchObject({
      issuers: 0,
      staff: 0,
      holders: 0,
      verifiers: 0,
      verifierStaff: 0,
    });
  });
});

describe('database URL', () => {
  it('rejects an unsupported DATABASE_URL', async () => {
    await expect(createDatabase('mysql://localhost/db')).rejects.toThrow(
      /pglite:\/\/ or postgres:\/\//,
    );
  });
});

describe('health endpoint reports the database', () => {
  it('reports database "up" when connected', async () => {
    const database = await freshDatabase();
    const app = createApp(testConfig(), pino({ level: 'silent' }), { database });
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.database).toBe('up');
    expect(res.body.keys).toEqual({ status: 'ok', activeKeys: 0, loaded: 0 });
    await database.close();
  });

  it('returns 503 "degraded" when the database is down', async () => {
    const database = await freshDatabase();
    await database.close();
    const app = createApp(testConfig(), pino({ level: 'silent' }), { database });
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', database: 'down' });
    // The keys can't be counted without the database: unknown, not "ok" with zero counts
    expect(res.body.keys).toEqual({ status: 'unknown' });
  });
});
