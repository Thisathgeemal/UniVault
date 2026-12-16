import { copyFile, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTableColumns, sql } from 'drizzle-orm';
import { getTableConfig, getViewConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../../src/db/client.js';
import { MIGRATIONS_DIR, runMigrations } from '../../src/db/migrate.js';
import * as schema from '../../src/db/schema.js';
import {
  DEV_EVENT_REASONS,
  RECOVERY_REVOCATION_REASON,
  REDELIVERED_REASON,
  REISSUE_REASONS,
  REVOCATION_REASONS,
} from '../../src/services/credentials.service.js';
import { issuerIdentifier } from '../../src/lib/issuer-identifier.js';
import { OFFER_INVALIDATION_REASONS } from '../../src/services/credential-offers.service.js';
import { dbError, freshDatabase } from './helpers.js';

const rows = async <T>(database: Database, query: ReturnType<typeof sql>) =>
  ((await database.db.execute(query)) as unknown as { rows: T[] }).rows;

describe('migrations', () => {
  let database: Database;
  beforeAll(async () => {
    database = await createDatabase('pglite://memory');
  });
  afterAll(() => database.close());

  it('creates all tables on an empty database', async () => {
    const result = await runMigrations(database);
    expect(result.applied).toEqual([
      '0001_initial_schema.sql',
      '0002_staff_login_protection.sql',
      '0003_holder_audit.sql',
      '0004_offer_invalidation.sql',
      '0005_revocation_and_status_events.sql',
      '0006_reason_value_checks.sql',
      '0007_dev_simulated_expiry_event.sql',
      '0008_offer_invalidation_reason.sql',
      '0009_openid4vci_tokens.sql',
      '0010_dpop.sql',
      '0011_credential_redelivery.sql',
      '0012_holder_edit.sql',
      '0013_verifier_organisations.sql',
      '0014_verifier_identity.sql',
      '0015_organisation_templates.sql',
      '0016_organisation_template_events.sql',
      '0017_verification_sessions.sql',
      '0018_verification_session_lifecycle.sql',
      '0019_verification_results.sql',
      '0020_verification_history_indexes.sql',
      '0021_verification_disclosures_encrypted.sql',
      '0022_issuer_key_compromise.sql',
      '0023_verification_status_evidence.sql',
      '0024_verification_events.sql',
      '0025_verification_event_timings.sql',
      '0026_credential_activity_and_device_recognition.sql',
      '0027_org_context_counts.sql',
      '0028_anomaly_results.sql',
      '0029_device_recovery.sql',
      '0030_flagged_event_reviews.sql',
      '0031_recovery_requests.sql',
      '0032_recovery_detail_corrections.sql',
      '0033_staff_preferred_language.sql',
    ]);
    const tables = await rows<{ table_name: string }>(
      database,
      sql`select table_name from information_schema.tables where table_schema = 'public' order by 1`,
    );
    expect(tables.map((t) => t.table_name)).toEqual([
      'credential_activity',
      'credential_offers',
      'credential_records',
      'credential_status_events',
      'flagged_event_reviews',
      'holder_change_events',
      'holder_key_deactivations',
      'holders',
      'issuance_access_tokens',
      'issuance_dpop_nonces',
      'issuance_dpop_proofs',
      'issuance_nonces',
      'issuer_keys',
      'issuers', // a view (migration 0013)
      'organisation_staff',
      'organisation_template_events',
      'organisation_templates',
      'organisations',
      'platform_keys',
      'recovery_case_credentials',
      'recovery_case_events',
      'recovery_case_requests',
      'recovery_cases',
      'recovery_request_events',
      'recovery_request_offers',
      'recovery_requests',
      'schema_migrations',
      'verification_disclosures',
      'verification_event_chains',
      'verification_events',
      'verification_result_views',
      'verification_results',
      'verification_session_events',
      'verification_sessions',
      'verifier_keys',
      'verifier_profile_change_events',
      'verifier_profiles',
      'verifier_verification_events',
    ]);
  });

  it('does nothing when run again', async () => {
    const result = await runMigrations(database);
    expect(result).toEqual({
      applied: [],
      alreadyApplied: [
        '0001_initial_schema.sql',
        '0002_staff_login_protection.sql',
        '0003_holder_audit.sql',
        '0004_offer_invalidation.sql',
        '0005_revocation_and_status_events.sql',
        '0006_reason_value_checks.sql',
        '0007_dev_simulated_expiry_event.sql',
        '0008_offer_invalidation_reason.sql',
        '0009_openid4vci_tokens.sql',
        '0010_dpop.sql',
        '0011_credential_redelivery.sql',
        '0012_holder_edit.sql',
        '0013_verifier_organisations.sql',
        '0014_verifier_identity.sql',
        '0015_organisation_templates.sql',
        '0016_organisation_template_events.sql',
        '0017_verification_sessions.sql',
        '0018_verification_session_lifecycle.sql',
        '0019_verification_results.sql',
        '0020_verification_history_indexes.sql',
        '0021_verification_disclosures_encrypted.sql',
        '0022_issuer_key_compromise.sql',
        '0023_verification_status_evidence.sql',
        '0024_verification_events.sql',
        '0025_verification_event_timings.sql',
        '0026_credential_activity_and_device_recognition.sql',
        '0027_org_context_counts.sql',
        '0028_anomaly_results.sql',
        '0029_device_recovery.sql',
        '0030_flagged_event_reviews.sql',
        '0031_recovery_requests.sql',
        '0032_recovery_detail_corrections.sql',
        '0033_staff_preferred_language.sql',
      ],
    });
  });

  it('creates the status and type enums', async () => {
    const values = await rows<{ v: string }>(
      database,
      sql`select unnest(enum_range(null::credential_status))::text as v`,
    );
    expect(values.map((r) => r.v)).toEqual(['pending', 'valid', 'revoked', 'superseded']);
  });

  it('refuses to run when an applied migration file was edited', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'univault-mig-'));
    const db2 = await createDatabase('pglite://memory');
    try {
      await writeFile(join(dir, '0001_test.sql'), 'CREATE TABLE t1 (id int);');
      await runMigrations(db2, `${dir}/`);
      await writeFile(join(dir, '0001_test.sql'), 'CREATE TABLE t1 (id int, extra text);');
      await expect(runMigrations(db2, `${dir}/`)).rejects.toThrow(
        /was changed after it was applied/,
      );
    } finally {
      await db2.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rolls back a failing migration completely', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'univault-mig-'));
    const db2 = await createDatabase('pglite://memory');
    try {
      await writeFile(
        join(dir, '0001_bad.sql'),
        'CREATE TABLE half (id int);\nSELECT * FROM missing_table;',
      );
      await expect(runMigrations(db2, `${dir}/`)).rejects.toThrow();
      const exists = await rows<{ n: number }>(
        db2,
        sql`select count(*)::int as n from information_schema.tables where table_name = 'half'`,
      );
      expect(exists[0]?.n).toBe(0);
    } finally {
      await db2.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('points at the backend/migrations folder', () => {
    expect(MIGRATIONS_DIR.replace(/\\/g, '/')).toMatch(/backend\/migrations\/$/);
  });
});

describe('migration 0005 on existing credentials', () => {
  let database: Database;
  let oldDir: string;
  const KID = 'A'.repeat(43);
  const HOLDER = '11111111-1111-4111-8111-111111111111';

  beforeAll(async () => {
    database = await createDatabase('pglite://memory');
    // Apply 0001–0004 only, store credentials the old way, then apply 0005
    oldDir = await mkdtemp(join(tmpdir(), 'univault-0005-'));
    for (const file of (await readdir(MIGRATIONS_DIR)).filter((f) => f < '0005')) {
      await copyFile(join(MIGRATIONS_DIR, file), join(oldDir, file));
    }
    await runMigrations(database, `${oldDir}/`);
    await database.exec(`
      INSERT INTO issuers (id, name, issuer_type) VALUES ('employer-a', 'Employer A', 'employer');
      INSERT INTO issuer_keys (kid, issuer_id, public_jwk)
        VALUES ('${KID}', 'employer-a', '{"kty":"RSA","kid":"${KID}"}');
      INSERT INTO holders (id, issuer_id, record_type, external_ref, full_name, claims)
        VALUES ('${HOLDER}', 'employer-a', 'employee', 'E-1', 'Test', '{}');
      INSERT INTO credential_records (id, issuer_id, holder_id, credential_type, vct, status,
          claims_snapshot, issuer_kid, holder_key_thumbprint, issued_at, expires_at, created_at,
          status_updated_at, revoked_at, revocation_reason)
      VALUES
        ('a0000000-0000-4000-8000-000000000001', 'employer-a', '${HOLDER}', 'EmploymentCredential',
         'v', 'superseded', '{}', '${KID}', 't', now() - interval '2 days', now() + interval '1 year',
         now() - interval '3 days', now() - interval '1 day', now() - interval '1 day',
         'Designation changed'),
        ('a0000000-0000-4000-8000-000000000002', 'employer-a', '${HOLDER}', 'EmploymentCredential',
         'v', 'revoked', '{}', '${KID}', 't', now() - interval '2 days', now() + interval '1 year',
         now() - interval '3 days', now() - interval '1 day', now() - interval '1 day', NULL),
        ('a0000000-0000-4000-8000-000000000003', 'employer-a', '${HOLDER}', 'EmploymentCredential',
         'v', 'pending', '{}', NULL, NULL, NULL, now() + interval '1 year',
         now() - interval '3 days', now() - interval '3 days', NULL, NULL);
    `);
    await runMigrations(database);
  });
  afterAll(async () => {
    await database.close();
    await rm(oldDir, { recursive: true, force: true });
  });

  it('moves the superseded time out of revoked_at and fills a missing revocation reason', async () => {
    const result = await rows<Record<string, unknown>>(
      database,
      sql`select status, revoked_at is not null as revoked, revocation_reason,
                 superseded_at is not null as superseded
          from credential_records order by id`,
    );
    expect(result).toEqual([
      { status: 'superseded', revoked: false, revocation_reason: null, superseded: true },
      { status: 'revoked', revoked: true, revocation_reason: 'other', superseded: false },
      { status: 'pending', revoked: false, revocation_reason: null, superseded: false },
    ]);
  });

  it('backfills a creation event for every credential, plus signing and the last change', async () => {
    const result = await rows<{
      id: string;
      from_status: string | null;
      to_status: string;
      reason: string | null;
    }>(
      database,
      sql`select credential_id as id, from_status, to_status, reason
          from credential_status_events order by credential_id, created_at`,
    );
    const history = (n: number) =>
      result
        .filter((r) => r.id.endsWith(String(n)))
        .map((r) => [r.from_status, r.to_status, r.reason]);
    expect(history(1)).toEqual([
      [null, 'pending', null],
      ['pending', 'valid', null],
      ['valid', 'superseded', 'Designation changed'],
    ]);
    expect(history(2)).toEqual([
      [null, 'pending', null],
      ['pending', 'valid', null],
      ['valid', 'revoked', 'other'],
    ]);
    expect(history(3)).toEqual([[null, 'pending', null]]);
  });
});

describe('migration 0006 (reason value CHECKs, NOT VALID)', () => {
  let database: Database;
  let oldDir: string;
  const KID = 'B'.repeat(43);
  const HOLDER = '22222222-2222-4222-8222-222222222222';
  const OLD_REVOKED = 'b0000000-0000-4000-8000-000000000001';
  const VALID = 'b0000000-0000-4000-8000-000000000002';

  /** Inserts a credential revoked with `reason` (free text was allowed before 0006). */
  const insertRevoked = (id: string, reason: string) =>
    database.exec(`
      INSERT INTO credential_records (id, issuer_id, holder_id, credential_type, vct, status,
          claims_snapshot, expires_at, revoked_at, revocation_reason)
      VALUES ('${id}', 'employer-a', '${HOLDER}', 'EmploymentCredential', 'v', 'revoked', '{}',
          now() + interval '1 year', now(), '${reason}')`);
  const insertEvent = (credentialId: string, reason: string) =>
    database.exec(`
      INSERT INTO credential_status_events (credential_id, issuer_id, from_status, to_status, reason)
      VALUES ('${credentialId}', 'employer-a', 'valid', 'revoked', '${reason}')`);

  beforeAll(async () => {
    database = await createDatabase('pglite://memory');
    // Apply 0001–0005, store free-text reasons (allowed then), then apply 0006
    oldDir = await mkdtemp(join(tmpdir(), 'univault-0006-'));
    for (const file of (await readdir(MIGRATIONS_DIR)).filter((f) => f < '0006')) {
      await copyFile(join(MIGRATIONS_DIR, file), join(oldDir, file));
    }
    await runMigrations(database, `${oldDir}/`);
    await database.exec(`
      INSERT INTO issuers (id, name, issuer_type) VALUES ('employer-a', 'Employer A', 'employer');
      INSERT INTO issuer_keys (kid, issuer_id, public_jwk)
        VALUES ('${KID}', 'employer-a', '{"kty":"RSA","kid":"${KID}"}');
      INSERT INTO holders (id, issuer_id, record_type, external_ref, full_name, claims)
        VALUES ('${HOLDER}', 'employer-a', 'employee', 'E-1', 'Test', '{}');
    `);
    await insertRevoked(OLD_REVOKED, 'Left the company');
    await insertEvent(OLD_REVOKED, 'Designation changed');
    // Now 0006 only (0007 is tested separately)
    await copyFile(
      join(MIGRATIONS_DIR, '0006_reason_value_checks.sql'),
      join(oldDir, '0006_reason_value_checks.sql'),
    );
    const result = await runMigrations(database, `${oldDir}/`);
    expect(result.applied).toEqual(['0006_reason_value_checks.sql']);
  });
  afterAll(async () => {
    await database.close();
    await rm(oldDir, { recursive: true, force: true });
  });

  it('keeps rows stored before 0006 with their free-text reasons', async () => {
    const records = await rows<{ revocation_reason: string }>(
      database,
      sql`select revocation_reason from credential_records where id = ${OLD_REVOKED}`,
    );
    expect(records).toEqual([{ revocation_reason: 'Left the company' }]);
    const events = await rows<{ reason: string }>(
      database,
      sql`select reason from credential_status_events where credential_id = ${OLD_REVOKED}`,
    );
    expect(events).toEqual([{ reason: 'Designation changed' }]);
  });

  it('adds both constraints as NOT VALID (existing rows not checked)', async () => {
    const constraints = await rows<{ conname: string; convalidated: boolean }>(
      database,
      sql`select conname, convalidated from pg_constraint
          where conname like '%reason_value' order by conname`,
    );
    expect(constraints).toEqual([
      { conname: 'credential_records_revocation_reason_value', convalidated: false },
      { conname: 'credential_status_events_reason_value', convalidated: false },
    ]);
  });

  it('rejects a new credential with a reason outside the API enum', async () => {
    expect(
      await dbError(insertRevoked('b0000000-0000-4000-8000-000000000009', 'Left the company')),
    ).toContain('credential_records_revocation_reason_value');
  });

  it('rejects a new status event with a reason outside the API enum', async () => {
    expect(await dbError(insertEvent(OLD_REVOKED, 'Designation changed'))).toContain(
      'credential_status_events_reason_value',
    );
  });

  it('accepts every API reason value', async () => {
    for (const [n, reason] of REVOCATION_REASONS.entries()) {
      await insertRevoked(`b0000000-0000-4000-8000-0000000001${n}0`, reason);
    }
    await insertRevoked(VALID, 'other');
    for (const reason of new Set([...REVOCATION_REASONS, ...REISSUE_REASONS])) {
      await insertEvent(VALID, reason);
    }
    const count = await rows<{ n: number }>(
      database,
      sql`select count(*)::int as n from credential_status_events where credential_id = ${VALID}`,
    );
    expect(count).toEqual([{ n: new Set([...REVOCATION_REASONS, ...REISSUE_REASONS]).size }]);
  });

  it('lists exactly the API enum values (SQL and TypeScript agree)', async () => {
    const defs = await rows<{ conname: string; def: string }>(
      database,
      sql`select conname, pg_get_constraintdef(oid) as def from pg_constraint
          where conname like '%reason_value' order by conname`,
    );
    const values = (def: string) => [...def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort();
    expect(values(defs[0]!.def)).toEqual([...REVOCATION_REASONS].sort());
    expect(values(defs[1]!.def)).toEqual(
      [...new Set([...REVOCATION_REASONS, ...REISSUE_REASONS])].sort(),
    );
  });
});

describe('migration 0007 (dev simulated expiry event)', () => {
  let database: Database;
  const KID = 'C'.repeat(43);
  const HOLDER = '33333333-3333-4333-8333-333333333333';
  const CREDENTIAL = 'c0000000-0000-4000-8000-000000000001';

  const insertEvent = (from: string, to: string, reason: string | null) =>
    database.exec(`
      INSERT INTO credential_status_events (credential_id, issuer_id, from_status, to_status, reason)
      VALUES ('${CREDENTIAL}', 'employer-a', '${from}', '${to}', ${reason ? `'${reason}'` : 'NULL'})`);

  beforeAll(async () => {
    database = await freshDatabase(); // every migration, 0007 included
    await database.exec(`
      INSERT INTO issuers (id, name, issuer_type) VALUES ('employer-a', 'Employer A', 'employer');
      INSERT INTO issuer_keys (kid, issuer_id, public_jwk)
        VALUES ('${KID}', 'employer-a', '{"kty":"RSA","kid":"${KID}"}');
      INSERT INTO holders (id, issuer_id, record_type, external_ref, full_name, claims)
        VALUES ('${HOLDER}', 'employer-a', 'employee', 'E-1', 'Test', '{}');
      INSERT INTO credential_records (id, issuer_id, holder_id, credential_type, vct, status,
          claims_snapshot, issuer_kid, holder_key_thumbprint, issued_at, expires_at)
      VALUES ('${CREDENTIAL}', 'employer-a', '${HOLDER}', 'EmploymentCredential', 'v', 'valid',
          '{}', '${KID}', 't', now() - interval '1 day', now() + interval '1 year');
    `);
  });
  afterAll(() => database.close());

  it("allows a valid → valid event only with 'dev_simulated_expiry' or 'redelivered' (0011)", async () => {
    await insertEvent('valid', 'valid', 'dev_simulated_expiry');
    await insertEvent('valid', 'valid', 'redelivered');
    expect(await dbError(insertEvent('valid', 'valid', null))).toContain(
      'credential_status_events_changes_status',
    );
    expect(await dbError(insertEvent('valid', 'valid', 'other'))).toContain(
      'credential_status_events_changes_status',
    );
    for (const reason of ['dev_simulated_expiry', 'redelivered']) {
      expect(await dbError(insertEvent('revoked', 'revoked', reason))).toContain(
        'credential_status_events_changes_status',
      );
    }
    // 'redelivered' is never the reason of a real change
    expect(await dbError(insertEvent('valid', 'revoked', 'redelivered'))).toContain(
      'credential_status_events_redelivered',
    );
  });

  it('keeps the reason CHECK NOT VALID and adds the dev reason to the API values', async () => {
    const [constraint] = await rows<{ convalidated: boolean; def: string }>(
      database,
      sql`select convalidated, pg_get_constraintdef(oid) as def from pg_constraint
          where conname = 'credential_status_events_reason_value'`,
    );
    expect(constraint!.convalidated).toBe(false);
    const values = [...constraint!.def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort();
    expect(values).toEqual(
      [
        ...new Set([
          ...REVOCATION_REASONS,
          ...REISSUE_REASONS,
          ...DEV_EVENT_REASONS,
          REDELIVERED_REASON,
          RECOVERY_REVOCATION_REASON, // 0029 (re-added NOT VALID)
        ]),
      ].sort(),
    );
    expect(await dbError(insertEvent('valid', 'revoked', 'Left the company'))).toContain(
      'credential_status_events_reason_value',
    );
  });
});

describe('migration 0011 (re-delivery)', () => {
  let database: Database;
  let oldDir: string;
  const KID = 'F'.repeat(43);
  const HOLDER = '55555555-5555-4555-8555-555555555555';
  const credential = (n: number) => `f0000000-0000-4000-8000-00000000000${n}`;
  const offer = (n: number) => `f1000000-0000-4000-8000-00000000000${n}`;
  const token = (n: number, used: boolean) => `
    INSERT INTO issuance_access_tokens (offer_id, token_hash, expires_at, used_at)
    VALUES ('${offer(n)}', '${String(n).repeat(43)}', now() + interval '5 minutes',
            ${used ? 'now()' : 'NULL'});`;

  beforeAll(async () => {
    database = await createDatabase('pglite://memory');
    oldDir = await mkdtemp(join(tmpdir(), 'univault-0011-'));
    for (const file of (await readdir(MIGRATIONS_DIR)).filter((f) => f < '0011')) {
      await copyFile(join(MIGRATIONS_DIR, file), join(oldDir, file));
    }
    await runMigrations(database, `${oldDir}/`);
    const record = (n: number) => `
      INSERT INTO credential_records (id, issuer_id, holder_id, credential_type, vct, status,
          claims_snapshot, expires_at)
      VALUES ('${credential(n)}', 'employer-a', '${HOLDER}', 'EmploymentCredential', 'v', 'pending',
          '{}', now() + interval '1 year');
      INSERT INTO credential_offers (id, credential_id, pre_authorized_code_hash, expires_at)
      VALUES ('${offer(n)}', '${credential(n)}', '${String(n + 4).repeat(43)}',
          now() + interval '5 minutes');`;
    await database.exec(`
      INSERT INTO issuers (id, name, issuer_type) VALUES ('employer-a', 'Employer A', 'employer');
      INSERT INTO issuer_keys (kid, issuer_id, public_jwk)
        VALUES ('${KID}', 'employer-a', '{"kty":"RSA","kid":"${KID}"}');
      INSERT INTO holders (id, issuer_id, record_type, external_ref, full_name, claims)
        VALUES ('${HOLDER}', 'employer-a', 'employee', 'E-1', 'Test', '{}');
      ${record(1)} ${record(2)} ${token(1, true)} ${token(2, false)}
    `);
    await copyFile(
      join(MIGRATIONS_DIR, '0011_credential_redelivery.sql'),
      join(oldDir, '0011_credential_redelivery.sql'),
    );
    await runMigrations(database, `${oldDir}/`);
  });
  afterAll(async () => {
    await database.close();
    await rm(oldDir, { recursive: true, force: true });
  });

  it('a token used before it counts as used up; an unused one can still deliver', async () => {
    const found = await rows<{ offer_id: string; deliveries: number }>(
      database,
      sql`select offer_id, deliveries from issuance_access_tokens order by offer_id`,
    );
    expect(found).toEqual([
      { offer_id: offer(1), deliveries: 3 },
      { offer_id: offer(2), deliveries: 0 },
    ]);
  });

  it('never more than 3 deliveries, and deliveries exactly when used', async () => {
    const set = (values: string) =>
      database.exec(`UPDATE issuance_access_tokens SET ${values} WHERE offer_id = '${offer(2)}'`);
    expect(await dbError(set('deliveries = 4, used_at = now()'))).toContain('deliveries');
    expect(await dbError(set('deliveries = 1'))).toContain('issuance_access_tokens_deliveries');
    expect(await dbError(set('used_at = now()'))).toContain('issuance_access_tokens_deliveries');
    await set('deliveries = 1, used_at = now()');
  });
});

describe('migration 0013 (organisations that issue and/or verify)', () => {
  let database: Database;
  let oldDir: string;
  let before: Record<string, Record<string, unknown>[]>;
  const KID = 'G'.repeat(43);
  const HOLDER = '66666666-6666-4666-8666-666666666666';
  const ADMIN = '66666666-0000-4000-8000-000000000001';
  const OFFICER = '66666666-0000-4000-8000-000000000002';
  const CREDENTIAL = '66666666-0000-4000-8000-000000000003';
  const OFFER = '66666666-0000-4000-8000-000000000004';
  /** Every table with data, before and after: the columns that existed before it. */
  /** Columns migrations after 0013 add to these tables (0022: issuer_keys.compromised_at). */
  const ADDED_AFTER_0013: Record<string, string[]> = { issuer_keys: ['compromised_at'] };
  const UNCHANGED = [
    'issuer_keys',
    'holders',
    'holder_change_events',
    'credential_records',
    'credential_offers',
    'credential_status_events',
    'issuance_nonces',
    'issuance_dpop_nonces',
  ];
  const all = (table: string) =>
    rows<Record<string, unknown>>(database, sql.raw(`select * from ${table} order by 1`));
  const run = (statement: string) => database.exec(statement);

  beforeAll(async () => {
    database = await createDatabase('pglite://memory');
    oldDir = await mkdtemp(join(tmpdir(), 'univault-0013-'));
    for (const file of (await readdir(MIGRATIONS_DIR)).filter((f) => f < '0013')) {
      await copyFile(join(MIGRATIONS_DIR, file), join(oldDir, file));
    }
    await runMigrations(database, `${oldDir}/`);
    await run(`
      INSERT INTO issuers (id, name, issuer_type, email_domain, created_at, updated_at) VALUES
        ('employer-a', 'Employer A', 'employer', 'a.example', '2026-11-20T10:00:00Z', '2026-11-21T10:00:00Z'),
        ('bank-a', 'Bank A', 'bank', NULL, '2026-11-20T10:00:00Z', '2026-11-20T10:00:00Z');
      INSERT INTO issuer_keys (kid, issuer_id, public_jwk)
        VALUES ('${KID}', 'employer-a', '{"kty":"RSA","kid":"${KID}"}');
      INSERT INTO issuer_staff (id, issuer_id, email, display_name, password_hash, role, is_active,
          last_login_at, failed_login_attempts, locked_until, created_at, updated_at) VALUES
        ('${ADMIN}', 'employer-a', 'Admin@a.example', 'Admin', 'scrypt$a', 'admin', true,
         '2026-11-30T08:00:00Z', 3, NULL, '2026-11-20T10:00:00Z', '2026-11-30T08:00:00Z'),
        ('${OFFICER}', 'employer-a', 'officer@a.example', 'Officer', 'scrypt$o', 'officer', false,
         NULL, 0, '2026-11-30T09:00:00Z', '2026-11-20T10:00:00Z', '2026-11-30T08:30:00Z');
      INSERT INTO holders (id, issuer_id, record_type, external_ref, full_name, claims, created_by_staff_id)
        VALUES ('${HOLDER}', 'employer-a', 'employee', 'E-1', 'Test', '{}', '${OFFICER}');
      INSERT INTO holder_change_events (holder_id, issuer_id, staff_id, changed_fields)
        VALUES ('${HOLDER}', 'employer-a', '${ADMIN}', '{designation}');
      INSERT INTO credential_records (id, issuer_id, holder_id, credential_type, vct, status,
          claims_snapshot, issuer_kid, holder_key_thumbprint, issued_at, expires_at,
          created_by_staff_id)
        VALUES ('${CREDENTIAL}', 'employer-a', '${HOLDER}', 'EmploymentCredential', 'v', 'valid',
          '{}', '${KID}', 't', now() - interval '1 day', now() + interval '1 year', '${OFFICER}');
      INSERT INTO credential_offers (id, credential_id, pre_authorized_code_hash, expires_at,
          created_by_staff_id)
        VALUES ('${OFFER}', '${CREDENTIAL}', '${'H'.repeat(43)}', now() + interval '5 minutes', '${OFFICER}');
      INSERT INTO credential_status_events (credential_id, issuer_id, from_status, to_status, staff_id)
        VALUES ('${CREDENTIAL}', 'employer-a', NULL, 'pending', '${OFFICER}');
      INSERT INTO issuance_nonces (nonce_hash, issuer_id, expires_at)
        VALUES ('${'N'.repeat(43)}', 'employer-a', now() + interval '5 minutes');
      INSERT INTO issuance_dpop_nonces (nonce_hash, issuer_id, expires_at)
        VALUES ('${'D'.repeat(43)}', 'employer-a', now() + interval '5 minutes');
    `);
    before = {};
    for (const table of [...UNCHANGED, 'issuers', 'issuer_staff']) before[table] = await all(table);
    const result = await runMigrations(database);
    expect(result.applied[0]).toBe('0013_verifier_organisations.sql');
  });
  afterAll(async () => {
    await database.close();
    await rm(oldDir, { recursive: true, force: true });
  });

  it.each(UNCHANGED)('%s: every row, id and reference is what it was', async (table) => {
    expect(before[table]!.length).toBeGreaterThan(0);
    // columns that LATER migrations add (runMigrations applies them too) are null on old rows
    const later = ADDED_AFTER_0013[table] ?? [];
    const now = (await all(table)).map((row) => {
      for (const column of later) {
        expect(row[column]).toBeNull();
        delete row[column];
      }
      return row;
    });
    expect(now).toEqual(before[table]);
  });

  it('issuers: the same rows with the same ids, all of them issuing and none verifying', async () => {
    const was = before.issuers!;
    expect((await all('organisations')).map((o) => ({ ...o }))).toEqual(
      was.map((i) => ({ ...i, can_issue: true, can_verify: false })),
    );
    expect(await all('issuers')).toEqual(was); // the view: exactly the old table
  });

  it('staff: the same rows, with the role mapped and no verifier role; updated_at untouched', async () => {
    const was = before.issuer_staff!;
    expect(was.map((s) => s.role)).toEqual(['admin', 'officer']);
    expect(await all('organisation_staff')).toEqual(
      was.map(({ issuer_id, role, ...rest }) => ({
        ...rest,
        organisation_id: issuer_id,
        issuer_role: `issuer_${String(role)}`,
        verifier_role: null,
        preferred_language: null, // migration 0033: never chosen
      })),
    );
  });

  it('the issuer identifier of every existing issuer is unchanged (it is made of the id)', async () => {
    const identifiers = (await all('issuers')).map((i) =>
      issuerIdentifier('https://issuer.example', String(i.id)),
    );
    expect(identifiers).toEqual([
      'https://issuer.example/api/v1/issuers/bank-a',
      'https://issuer.example/api/v1/issuers/employer-a',
    ]);
  });

  it('foreign keys and the case-insensitive email still hold', async () => {
    expect(await dbError(run(`DELETE FROM organisations WHERE id = 'employer-a'`))).toMatch(
      /foreign key/,
    );
    expect(
      await dbError(
        run(`INSERT INTO organisation_staff (organisation_id, email, display_name, password_hash, issuer_role)
             VALUES ('bank-a', 'ADMIN@A.EXAMPLE', 'X', 'scrypt$x', 'issuer_officer')`),
      ),
    ).toContain('issuer_staff_email_unique');
    expect(await dbError(run(`DELETE FROM organisation_staff WHERE id = '${OFFICER}'`))).toMatch(
      /foreign key/,
    );
  });

  it('a staff language preference is empty, en or si (migration 0033, Decision 094)', async () => {
    const set = (value: string) =>
      run(`UPDATE organisation_staff SET preferred_language = ${value} WHERE id = '${OFFICER}'`);
    for (const value of [`'si'`, `'en'`, 'NULL']) await set(value);
    expect(await dbError(set(`'ta'`))).toContain('organisation_staff_preferred_language');
    expect(await dbError(set(`'SI'`))).toContain('organisation_staff_preferred_language');
  });

  it('an organisation has a capability, and an issuer type exactly when it issues', async () => {
    const add = (id: string, columns: string, values: string) =>
      run(`INSERT INTO organisations (id, name, ${columns}) VALUES ('${id}', 'Name', ${values})`);
    expect(await dbError(add('org-x', 'can_issue, can_verify', 'false, false'))).toContain(
      'organisations_some_capability',
    );
    for (const [columns, values] of [
      ['can_verify', 'true'], // can_issue by default, without a type
      ['can_issue', 'true'],
      ['can_issue, can_verify, issuer_type', `false, true, 'bank'`],
    ] as const) {
      expect(await dbError(add('org-x', columns, values))).toContain('organisations_issuer_type');
    }
    await add('agency-a', 'can_issue, can_verify', 'false, true');
    await add('both-a', 'can_verify, issuer_type', `true, 'bank'`);
  });

  it('the issuers view shows no organisation that only verifies, and cannot make one', async () => {
    expect((await all('issuers')).map((i) => i.id)).toEqual(['bank-a', 'both-a', 'employer-a']);
    expect(
      await dbError(
        run(`INSERT INTO issuers (id, name, issuer_type) VALUES ('org-x', 'Name', NULL)`),
      ),
    ).toContain('organisations_issuer_type');
    await run(`UPDATE issuers SET name = 'Changed' WHERE id = 'agency-a'`); // not there: nothing happens
    expect((await all('organisations')).find((o) => o.id === 'agency-a')?.name).toBe('Name');
  });

  it('an organisation that only verifies gets no key, holder or credential', async () => {
    const refused = [
      `INSERT INTO issuer_keys (kid, issuer_id, public_jwk)
         VALUES ('${'V'.repeat(43)}', 'agency-a', '{"kty":"RSA","kid":"${'V'.repeat(43)}"}')`,
      `INSERT INTO holders (issuer_id, record_type, external_ref, full_name, claims)
         VALUES ('agency-a', 'employee', 'E-2', 'Test', '{}')`,
      `INSERT INTO credential_records (issuer_id, holder_id, credential_type, vct, claims_snapshot, expires_at)
         VALUES ('agency-a', '${HOLDER}', 'EmploymentCredential', 'v', '{}', now() + interval '1 year')`,
      `UPDATE holders SET issuer_id = 'agency-a' WHERE id = '${HOLDER}'`,
    ];
    for (const statement of refused) {
      expect(await dbError(run(statement))).toContain('may not issue credentials');
    }
  });

  it('a staff member has at least one role, and only roles the organisation has the capability for', async () => {
    const add = (organisation: string, roles: string) =>
      run(`INSERT INTO organisation_staff (organisation_id, email, display_name, password_hash, issuer_role, verifier_role)
           VALUES ('${organisation}', 'new-${organisation}@x.example', 'X', 'scrypt$x', ${roles})`);
    expect(await dbError(add('agency-a', 'NULL, NULL'))).toContain('organisation_staff_some_role');
    expect(await dbError(add('agency-a', `'issuer_admin', 'verifier_admin'`))).toContain(
      'does not have the capability',
    );
    expect(await dbError(add('employer-a', `'issuer_admin', 'verifier_admin'`))).toContain(
      'does not have the capability',
    );
    expect(await dbError(add('agency-a', `NULL, 'issuer_admin'`))).toContain('invalid input value');
    await add('agency-a', `NULL, 'verifier_officer'`);
    await add('both-a', `'issuer_officer', 'verifier_admin'`);
  });

  it('a verifier profile: only of an organisation that verifies, with a plain https website', async () => {
    const add = (organisation: string, website: string, name = 'Name') =>
      run(`INSERT INTO verifier_profiles (organisation_id, display_name, legal_name, website)
           VALUES ('${organisation}', '${name}', 'Legal name', ${website})`);
    expect(await dbError(add('employer-a', 'NULL'))).toContain('may not verify credentials');
    expect(await dbError(add('nobody', 'NULL'))).toMatch(/foreign key/);
    expect(await dbError(add('agency-a', 'NULL', 'A'))).toMatch(/check constraint/);
    for (const website of [
      'http://a.example/',
      'https://user@a.example/',
      'https://a.example/?q',
      'https://a.example/#f',
      'javascript:x',
    ]) {
      expect(await dbError(add('agency-a', `'${website}'`)), website).toMatch(/check constraint/);
    }
    await add('agency-a', `'https://a.example/path'`);
  });
});

describe('migration 0014 (verifier identity)', () => {
  let database: Database;
  let oldDir: string;
  const run = (statement: string) => database.exec(statement);
  const all = (table: string) =>
    rows<Record<string, unknown>>(database, sql.raw(`select * from ${table} order by 1`));
  const KID = 'H'.repeat(43);
  const jwk = (kid: string, more = '') =>
    `{"kty":"EC","crv":"P-256","x":"x","y":"y","kid":"${kid}"${more}}`;

  beforeAll(async () => {
    database = await createDatabase('pglite://memory');
    oldDir = await mkdtemp(join(tmpdir(), 'univault-0014-'));
    for (const file of (await readdir(MIGRATIONS_DIR)).filter((f) => f < '0014')) {
      await copyFile(join(MIGRATIONS_DIR, file), join(oldDir, file));
    }
    await runMigrations(database, `${oldDir}/`);
    await run(`
      INSERT INTO organisations (id, name, can_issue, can_verify) VALUES ('agency-a', 'Agency A', false, true);
      INSERT INTO organisations (id, name, issuer_type) VALUES ('employer-a', 'Employer A', 'employer');
      INSERT INTO organisation_staff (organisation_id, email, display_name, password_hash, verifier_role)
        VALUES ('agency-a', 'a@a.example', 'A', 'scrypt$x', 'verifier_admin');
      INSERT INTO verifier_profiles (organisation_id, display_name, website, description, created_at, updated_at)
        VALUES ('agency-a', 'Agency', 'https://a.example/', 'Checks <b>jobs</b>',
                '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z');
    `);
    await runMigrations(database);
  });
  afterAll(async () => {
    await database.close();
    await rm(oldDir, { recursive: true, force: true });
  });

  it('keeps a profile: the description is its purpose, the legal name is the name; nobody verified it', async () => {
    expect(await all('verifier_profiles')).toEqual([
      {
        organisation_id: 'agency-a',
        display_name: 'Agency',
        website: 'https://a.example/',
        purpose: 'Checks (b)jobs(/b)', // the API refuses HTML now
        created_at: '2026-12-01 10:00:00+00',
        updated_at: '2026-12-01 11:00:00+00',
        display_name_si: null,
        legal_name: 'Agency A',
        business_registration_no: null,
        privacy_policy_url: null,
        contact_email: null,
        verification_status: 'unverified',
        verified_at: null,
      },
    ]);
  });

  it('verified exactly with a time; no HTML, http or odd number in new values', async () => {
    const set = (values: string) => run(`UPDATE verifier_profiles SET purpose = 'p', ${values}`);
    expect(await dbError(set(`verification_status = 'verified'`))).toContain(
      'verifier_profiles_verified',
    );
    expect(await dbError(set(`verified_at = now()`))).toContain('verifier_profiles_verified');
    expect(await dbError(set(`legal_name = 'A <i>'`))).toContain('verifier_profiles_no_html');
    for (const bad of [
      `legal_name = 'A'`,
      `legal_name = NULL`,
      `privacy_policy_url = 'http://a.example/'`,
      `business_registration_no = '<PV>'`,
      `contact_email = 'nobody'`,
      `display_name_si = 'X'`,
    ])
      expect(await dbError(set(bad)), bad).toMatch(/constraint/);
    await set(`verification_status = 'verified', verified_at = now()`);
  });

  it('the audit tables take field names only, and are append-only', async () => {
    const change = (fields: string) =>
      run(`INSERT INTO verifier_profile_change_events (organisation_id, staff_id, changed_fields)
           SELECT 'agency-a', id, ${fields} FROM organisation_staff LIMIT 1`);
    for (const bad of [`'{}'`, `'{"New name"}'`, `'{display_name,NULL}'`, `'{description}'`])
      expect(await dbError(change(bad)), bad).toContain('verifier_profile_change_events_fields');
    await change(`'{display_name,contact_email}'`);
    const decide = (to: string, cause: string, operator: string) =>
      run(`INSERT INTO verifier_verification_events (organisation_id, to_status, cause, operator)
           VALUES ('agency-a', '${to}', '${cause}', ${operator})`);
    expect(await dbError(decide('verified', 'cli', 'NULL'))).toContain('_operator');
    expect(await dbError(decide('unverified', 'profile_changed', `'me'`))).toContain('_operator');
    expect(await dbError(decide('verified', 'profile_changed', 'NULL'))).toContain('_edit');
    expect(await dbError(decide('verified', 'web', 'NULL'))).toContain('cause');
    await decide('verified', 'cli', `'operator'`);
    for (const table of ['verifier_profile_change_events', 'verifier_verification_events']) {
      expect(await dbError(run(`UPDATE ${table} SET created_at = now()`))).toContain('append-only');
      expect(await dbError(run(`DELETE FROM ${table}`))).toContain('append-only');
    }
  });

  it('keys: public P-256 keys, one active each, only of an organisation that verifies', async () => {
    const add = (organisation: string, kid: string, key = jwk(kid)) =>
      run(
        `INSERT INTO verifier_keys (kid, organisation_id, public_jwk) VALUES ('${kid}', '${organisation}', '${key}')`,
      );
    expect(await dbError(add('employer-a', KID))).toContain('may not verify credentials');
    expect(await dbError(add('agency-a', KID, jwk('other')))).toMatch(/check constraint/);
    expect(await dbError(add('agency-a', KID, jwk(KID, ',"d":"secret"')))).toMatch(
      /check constraint/,
    );
    expect(await dbError(add('agency-a', KID, `{"kty":"RSA","kid":"${KID}"}`))).toMatch(
      /check constraint/,
    );
    await add('agency-a', KID);
    expect(await dbError(add('agency-a', 'I'.repeat(43)))).toContain('verifier_keys_one_active');
    const platform = (kid: string) =>
      run(`INSERT INTO platform_keys (kid, public_jwk) VALUES ('${kid}', '${jwk(kid)}')`);
    await platform(KID);
    expect(await dbError(platform('J'.repeat(43)))).toContain('platform_keys_one_active');
    expect(await dbError(run(`UPDATE platform_keys SET status = 'retired'`))).toMatch(
      /check constraint/,
    );
  });
});

describe('migration 0016 (template history)', () => {
  let database: Database;
  let oldDir: string;
  const STAFF = '66666666-6666-4666-8666-666666666666';
  const add = (organisation: string, template: string) =>
    database.exec(`INSERT INTO organisation_template_events (organisation_id, template_id, enabled)
                   VALUES ('${organisation}', '${template}', true)`);

  beforeAll(async () => {
    database = await createDatabase('pglite://memory');
    oldDir = await mkdtemp(join(tmpdir(), 'univault-0016-'));
    for (const file of (await readdir(MIGRATIONS_DIR)).filter((f) => f < '0016')) {
      await copyFile(join(MIGRATIONS_DIR, file), join(oldDir, file));
    }
    await runMigrations(database, `${oldDir}/`);
    await database.exec(`
      INSERT INTO organisations (id, name, can_issue, can_verify) VALUES ('agency-a', 'Agency A', false, true);
      INSERT INTO organisations (id, name, issuer_type) VALUES ('employer-a', 'Employer A', 'employer');
      INSERT INTO organisation_staff (id, organisation_id, email, display_name, password_hash, verifier_role)
        VALUES ('${STAFF}', 'agency-a', 'a@a.example', 'A', 'scrypt$x', 'verifier_admin');
      INSERT INTO organisation_templates (organisation_id, template_id, enabled, updated_by, updated_at) VALUES
        ('agency-a', 'age-verification', false, '${STAFF}', '2026-12-01T10:00:00Z'),
        ('agency-a', 'employment-verification', true, NULL, '2026-12-01T09:00:00Z');
    `);
    await runMigrations(database);
  });
  afterAll(async () => {
    await database.close();
    await rm(oldDir, { recursive: true, force: true });
  });

  it('starts with the last change of every row that exists', async () => {
    expect(
      await rows<Record<string, unknown>>(
        database,
        sql`select organisation_id, template_id, enabled, staff_id, created_at
            from organisation_template_events order by created_at`,
      ),
    ).toEqual([
      {
        organisation_id: 'agency-a',
        template_id: 'employment-verification',
        enabled: true,
        staff_id: null,
        created_at: '2026-12-01 09:00:00+00',
      },
      {
        organisation_id: 'agency-a',
        template_id: 'age-verification',
        enabled: false,
        staff_id: STAFF,
        created_at: '2026-12-01 10:00:00+00',
      },
    ]);
  });

  it('is append-only, takes ids only, and only of an organisation that verifies', async () => {
    const run = (statement: string) => dbError(database.exec(statement));
    expect(await run('UPDATE organisation_template_events SET enabled = true')).toContain(
      'append-only',
    );
    expect(await run('DELETE FROM organisation_template_events')).toContain('append-only');
    expect(await run(`DELETE FROM organisation_staff WHERE id = '${STAFF}'`)).toMatch(
      /foreign key/,
    );
    expect(await dbError(add('employer-a', 'age-verification'))).toContain(
      'may not verify credentials',
    );
    expect(await dbError(add('agency-a', 'Age <b>'))).toMatch(/check constraint/);
    await add('agency-a', 'kyc-verification');
  });
});

describe('migration 0008 (offer invalidation reason)', () => {
  let database: Database;
  let oldDir: string;
  const KID = 'D'.repeat(43);
  const HOLDER = '44444444-4444-4444-8444-444444444444';
  const PENDING = 'd0000000-0000-4000-8000-000000000001';
  const REVOKED = 'd0000000-0000-4000-8000-000000000002';
  const SUPERSEDED = 'd0000000-0000-4000-8000-000000000003';
  const offer = (n: number) => `e0000000-0000-4000-8000-00000000000${n}`;

  beforeAll(async () => {
    database = await createDatabase('pglite://memory');
    // Apply 0001–0007, store invalidated offers without a reason, then apply 0008
    oldDir = await mkdtemp(join(tmpdir(), 'univault-0008-'));
    for (const file of (await readdir(MIGRATIONS_DIR)).filter((f) => f < '0008')) {
      await copyFile(join(MIGRATIONS_DIR, file), join(oldDir, file));
    }
    await runMigrations(database, `${oldDir}/`);
    await database.exec(`
      INSERT INTO issuers (id, name, issuer_type) VALUES ('employer-a', 'Employer A', 'employer');
      INSERT INTO issuer_keys (kid, issuer_id, public_jwk)
        VALUES ('${KID}', 'employer-a', '{"kty":"RSA","kid":"${KID}"}');
      INSERT INTO holders (id, issuer_id, record_type, external_ref, full_name, claims)
        VALUES ('${HOLDER}', 'employer-a', 'employee', 'E-1', 'Test', '{}');
      INSERT INTO credential_records (id, issuer_id, holder_id, credential_type, vct, status,
          claims_snapshot, expires_at, revoked_at, revocation_reason)
      VALUES
        ('${PENDING}', 'employer-a', '${HOLDER}', 'EmploymentCredential', 'v', 'pending', '{}',
         now() + interval '1 year', NULL, NULL),
        ('${REVOKED}', 'employer-a', '${HOLDER}', 'EmploymentCredential', 'v', 'revoked', '{}',
         now() + interval '1 year', now(), 'issued_in_error');
      INSERT INTO credential_records (id, issuer_id, holder_id, credential_type, vct, status,
          claims_snapshot, issuer_kid, holder_key_thumbprint, issued_at, expires_at, created_at,
          superseded_at)
      VALUES ('${SUPERSEDED}', 'employer-a', '${HOLDER}', 'EmploymentCredential', 'v',
          'superseded', '{}', '${KID}', 't', now() - interval '2 days', now() + interval '1 year',
          now() - interval '3 days', now());
      INSERT INTO credential_offers (id, credential_id, pre_authorized_code_hash, expires_at,
          created_at, invalidated_at)
      VALUES
        -- replaced by offer 2 (created at the instant offer 1 was invalidated)
        ('${offer(1)}', '${PENDING}', 'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH1', now() + interval '1 hour',
         '2026-11-20T10:00:00Z', '2026-11-20T10:05:00Z'),
        ('${offer(2)}', '${PENDING}', 'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH2', now() + interval '1 hour',
         '2026-11-20T10:05:00Z', NULL),
        -- invalidated when its credential was revoked
        ('${offer(3)}', '${REVOKED}', 'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH3', now() + interval '1 hour',
         '2026-11-20T10:00:00Z', '2026-11-20T11:00:00Z'),
        -- replaced, then the credential was revoked: still 'replaced'
        ('${offer(4)}', '${REVOKED}', 'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH4', now() + interval '1 hour',
         '2026-11-20T09:00:00Z', '2026-11-20T10:00:00Z'),
        -- invalidated when its credential was reissued
        ('${offer(5)}', '${SUPERSEDED}', 'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH5', now() + interval '1 hour',
         '2026-11-20T09:00:00Z', '2026-11-20T12:00:00Z');
    `);
    await runMigrations(database);
  });
  afterAll(async () => {
    await database.close();
    await rm(oldDir, { recursive: true, force: true });
  });

  it('backfills a reason for every invalidated offer, and none for the others', async () => {
    const result = await rows<{ id: string; invalidation_reason: string | null }>(
      database,
      sql`select id, invalidation_reason from credential_offers order by id`,
    );
    expect(result.map((r) => r.invalidation_reason)).toEqual([
      'replaced',
      null,
      'credential_revoked',
      'replaced',
      'credential_superseded',
    ]);
  });

  it('validates both constraints (every existing row satisfies them)', async () => {
    const constraints = await rows<{ conname: string; convalidated: boolean }>(
      database,
      sql`select conname, convalidated from pg_constraint
          where conname like 'credential_offers_invalidation_reason%' order by conname`,
    );
    expect(constraints).toEqual([
      { conname: 'credential_offers_invalidation_reason_value', convalidated: true },
      { conname: 'credential_offers_invalidation_reason_with_time', convalidated: true },
    ]);
  });

  it('lists exactly the service reasons (SQL and TypeScript agree)', async () => {
    const [constraint] = await rows<{ def: string }>(
      database,
      sql`select pg_get_constraintdef(oid) as def from pg_constraint
          where conname = 'credential_offers_invalidation_reason_value'`,
    );
    const values = [...constraint!.def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort();
    expect(values).toEqual([...OFFER_INVALIDATION_REASONS].sort());
  });
});

describe('Drizzle definitions match the SQL migration', () => {
  let database: Database;
  beforeAll(async () => {
    database = await freshDatabase();
  });
  afterAll(() => database.close());

  const tables = [
    schema.organisations,
    schema.verifierProfiles,
    schema.verifierProfileChangeEvents,
    schema.verifierVerificationEvents,
    schema.verifierKeys,
    schema.organisationTemplates,
    schema.organisationTemplateEvents,
    schema.verificationSessions,
    schema.verificationSessionEvents,
    schema.verificationResults,
    schema.verificationDisclosures,
    schema.verificationResultViews,
    schema.platformKeys,
    schema.flaggedEventReviews,
    schema.recoveryRequests,
    schema.recoveryCaseRequests,
    schema.recoveryRequestOffers,
    schema.recoveryRequestEvents,
    schema.issuerKeys,
    schema.organisationStaff,
    schema.holders,
    schema.credentialRecords,
    schema.credentialOffers,
    schema.credentialStatusEvents,
    schema.issuanceAccessTokens,
    schema.issuanceNonces,
    schema.issuanceDpopNonces,
    schema.issuanceDpopProofs,
  ];

  it('the issuers view has exactly the columns Drizzle expects', async () => {
    const dbColumns = await rows<{ column_name: string }>(
      database,
      sql`select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'issuers'`,
    );
    const expected = Object.values(getViewConfig(schema.issuers).selectedFields).map(
      (column) => (column as { name: string }).name,
    );
    expect(dbColumns.map((c) => c.column_name).sort()).toEqual(expected.sort());
  });

  it.each(tables.map((t) => [getTableConfig(t).name, t] as const))(
    'table %s has exactly the columns Drizzle expects, with matching nullability',
    async (name, table) => {
      const dbColumns = await rows<{ column_name: string; is_nullable: string }>(
        database,
        sql`select column_name, is_nullable from information_schema.columns
            where table_schema = 'public' and table_name = ${name}`,
      );
      const drizzleColumns = Object.values(getTableColumns(table));
      expect(dbColumns.map((c) => c.column_name).sort()).toEqual(
        drizzleColumns.map((c) => c.name).sort(),
      );
      for (const column of drizzleColumns) {
        const dbColumn = dbColumns.find((c) => c.column_name === column.name);
        expect(dbColumn?.is_nullable, `${name}.${column.name} nullability`).toBe(
          column.notNull ? 'NO' : 'YES',
        );
      }
    },
  );

  it.each(tables.map((t) => [getTableConfig(t).name, t] as const))(
    'table %s: every Drizzle foreign key exists in the SQL schema',
    async (name, table) => {
      const sqlForeignKeys = await rows<{ column_name: string; foreign_table: string }>(
        database,
        sql`select kcu.column_name, ccu.table_name as foreign_table
            from information_schema.table_constraints tc
            join information_schema.key_column_usage kcu
              on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
            join information_schema.constraint_column_usage ccu
              on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
            where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'
              and tc.table_name = ${name}`,
      );
      const inSql = new Set(sqlForeignKeys.map((r) => `${r.column_name} -> ${r.foreign_table}`));
      const inDrizzle = getTableConfig(table).foreignKeys.flatMap((fk) => {
        const ref = fk.reference();
        const target = getTableConfig(ref.foreignTable).name;
        return ref.columns.map((c) => `${c.name} -> ${target}`);
      });
      for (const pair of inDrizzle) expect(inSql, `${name}: ${pair}`).toContain(pair);
    },
  );
});
