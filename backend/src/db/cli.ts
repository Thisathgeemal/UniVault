/**
 * Database commands (run from backend/):
 *   npm run db:migrate   apply new SQL migrations
 *   npm run db:seed      migrate, then load synthetic organisations, staff and holders
 *   npm run db:inspect   show tables, row counts and sample rows
 *   npm run db:reset     DELETE all data and recreate (development only)
 *   npm run keys:init    generate a signing key for every issuer and verifier, and the platform, without one
 *   npm run keys:rotate-platform   a new platform key (the old one is retired)
 *   npm run keys:rotate-data-key   a new verification data key; every stored value re-encrypted (Decision 055;
 *                        the backend must be stopped, file mode only; re-runnable after a crash)
 *   npm run keys:compromise -- <issuerId> <kid>   a RETIRED issuer key is never trusted again (Decision 058)
 *   npm run org:verify -- <organisationId> [--by <name>]     UniVault vouches for a verifier's identity
 *   npm run org:unverify -- <organisationId> [--by <name>]   and takes it back (docs/security/verifier-identity.md)
 *   npm run keys:bundle  write the active encrypted keys as ISSUER_KEYS_BUNDLE to
 *                        <ISSUER_KEYS_DIR>/issuer-keys.bundle.b64 (add --force to replace it)
 *   npm run db:seed:demo dashboard demo credentials for Serendib Trading only (development;
 *                        skips if present; add --reset to remove only the demo rows)
 *   npm run db:holder:set -- <ref> <claim> <value>
 *                        DEVELOPMENT ONLY: change one text claim of a holder record (to show a
 *                        reissue difference; prints the claim name only)
 */
import 'dotenv/config';
import { rm } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { resolve } from 'node:path';
import { count, sql } from 'drizzle-orm';
import { loadConfig } from '../config/env.js';
import { backendIsRunning } from '../lib/backend-running.js';
import { createDatabase, PGLITE_PREFIX, type Database } from './client.js';
import { runMigrations } from './migrate.js';
import * as schema from './schema.js';
import {
  KEY_BUNDLE_FILE_NAME,
  keyStoreFromConfig,
  VERIFICATION_DATA_KEY,
} from '../keys/key-store.js';
import { rotateVerificationDataKey } from '../services/data-key-rotation.js';
import { NETWORK_HINT_DATA_KEY } from '../services/verification-events.js';
import { CREDENTIAL_ACTIVITY_DATA_KEY } from '../services/credential-activity.js';
import { createIssuerKeysService } from '../services/issuer-keys.service.js';
import { createVerifierKeysService } from '../services/verifier-keys.service.js';
import { printable, setVerification } from '../services/verifier-profile.service.js';
import { loadCredentialSchemas } from '../services/credential-schemas.js';
import { DEFAULT_SEED_PASSWORD, seedDatabase } from './seed.js';
import { demoCountsTable, removeDemoData, seedDemoData } from './seed-demo.js';
import { devUpdateHolderClaim } from './dev-holder-update.js';

const TABLES = [
  ['organisations', schema.organisations],
  ['verifier_profiles', schema.verifierProfiles],
  ['issuer_keys', schema.issuerKeys],
  ['organisation_templates', schema.organisationTemplates],
  ['organisation_template_events', schema.organisationTemplateEvents],
  ['verification_sessions', schema.verificationSessions],
  ['verifier_keys', schema.verifierKeys],
  ['platform_keys', schema.platformKeys],
  ['organisation_staff', schema.organisationStaff],
  ['holders', schema.holders],
  ['credential_records', schema.credentialRecords],
  ['credential_offers', schema.credentialOffers],
  ['issuance_access_tokens', schema.issuanceAccessTokens],
  ['issuance_nonces', schema.issuanceNonces],
  ['issuance_dpop_nonces', schema.issuanceDpopNonces],
  ['issuance_dpop_proofs', schema.issuanceDpopProofs],
] as const;

async function migrate(database: Database): Promise<void> {
  const result = await runMigrations(database);
  for (const f of result.applied) console.log(`  applied   ${f}`);
  for (const f of result.alreadyApplied) console.log(`  up to date ${f}`);
}

async function inspect(database: Database): Promise<void> {
  const { db } = database;
  console.log('\nTables and row counts');
  const counts = [];
  for (const [name, table] of TABLES) {
    const [row] = await db.select({ n: count() }).from(table);
    counts.push({ table: name, rows: row?.n ?? 0 });
  }
  console.table(counts);

  console.log('Organisations');
  console.table(
    (await db.select().from(schema.organisations)).map((o) => ({
      id: o.id,
      name: o.name,
      issues: o.canIssue ? o.issuerType : '–',
      verifies: o.canVerify ? 'yes' : '–',
    })),
  );

  console.log('Holders per issuer');
  const perIssuer = (await db.execute(
    sql`select issuer_id, record_type, count(*)::int as holders from holders group by 1, 2 order by 1`,
  )) as unknown as { rows: Record<string, unknown>[] };
  console.table(perIssuer.rows);

  console.log('Issuer signing keys (public keys only)');
  const keyRows = await db.query.issuerKeys.findMany({
    orderBy: (k, { asc: a }) => [a(k.issuerId), a(k.createdAt)],
  });
  console.table(
    keyRows.map((k) => ({
      issuer: k.issuerId,
      kid: `${k.kid.slice(0, 12)}…`,
      alg: k.alg,
      status: k.status,
    })),
  );

  console.log('Sample holders (with their issuer, via relation)');
  const sample = await db.query.holders.findMany({ limit: 3, with: { issuer: true } });
  console.table(
    sample.map((h) => ({
      externalRef: h.externalRef,
      fullName: h.fullName,
      issuer: h.issuer.name,
      recordType: h.recordType,
    })),
  );
}

async function main(): Promise<void> {
  const command = process.argv[2];
  const config = loadConfig();
  if (command === 'seed-demo' && config.NODE_ENV === 'production') {
    throw new Error('db:seed:demo is disabled in production');
  }
  if (command === 'holder-set' && config.NODE_ENV === 'production') {
    throw new Error('db:holder:set is disabled in production');
  }
  if (command === 'reset') {
    if (config.NODE_ENV === 'production') throw new Error('db:reset is disabled in production');
    if (!config.DATABASE_URL.startsWith(PGLITE_PREFIX)) {
      throw new Error('db:reset only deletes the embedded development database (pglite://)');
    }
    const dir = resolve(config.DATABASE_URL.slice(PGLITE_PREFIX.length));
    await rm(dir, { recursive: true, force: true });
    console.log(`Deleted ${dir}`);
  }

  if (command === 'rotate-data-key' && (await backendIsRunning(config.PORT))) {
    // PGlite is single-process, and a running backend would go on encrypting with the old key
    throw new Error(
      `The backend answers on port ${config.PORT}: stop it (every instance) before npm run keys:rotate-data-key.`,
    );
  }

  const database = await createDatabase(config.DATABASE_URL);
  try {
    console.log(
      `Database: ${database.driver} (${config.DATABASE_URL.replace(/\/\/[^@]*@/, '//***@')})`,
    );
    switch (command) {
      case 'migrate':
        await migrate(database);
        break;
      case 'seed':
      case 'reset': {
        await migrate(database);
        // An empty value (e.g. "SEED_STAFF_PASSWORD=" from .env.example) means "use the default"
        const password = process.env.SEED_STAFF_PASSWORD || DEFAULT_SEED_PASSWORD;
        const result = await seedDatabase(database.db, { staffPassword: password });
        console.log(
          `  seeded    ${result.issuers} issuers, ${result.staff} issuer staff, ${result.verifiers} verifiers, ${result.verifierStaff} verifier staff, ${result.holders} holders, ${result.verificationSessions} synthetic verification sessions (new rows)`,
        );
        console.log('\nPortal logins (development only):');
        console.table(result.staffLogins);
        if (password === DEFAULT_SEED_PASSWORD)
          console.log(`Password for all: ${DEFAULT_SEED_PASSWORD}`);
        break;
      }
      case 'inspect':
        await inspect(database);
        break;
      case 'keys': {
        // Generate a signing key for every issuer, every verifier and the platform without an active one
        await migrate(database);
        const keyStore = keyStoreFromConfig(database.db, config);
        const service = createIssuerKeysService(database.db, {
          keyStore,
          publicBaseUrl: config.PUBLIC_BASE_URL,
        });
        const missing = await service.issuersWithoutActiveKey();
        if (missing.length === 0) console.log('  every issuer already has an active signing key');
        for (const issuerId of missing) {
          const key = await service.generateKey(issuerId);
          console.log(`  generated ${issuerId.padEnd(12)} kid ${key.kid}`);
        }
        const verifiers = createVerifierKeysService(database.db, { keyStore });
        const without = await verifiers.verifiersWithoutActiveKey();
        if (without.length === 0) console.log('  every verifier already has an active signing key');
        for (const id of without) {
          const key = await verifiers.generateForVerifier(id);
          console.log(`  generated ${`verifier:${id}`.padEnd(12)} kid ${key.kid}`);
        }
        if (await verifiers.platformHasKey()) {
          console.log('  the platform already has an active signing key');
        } else {
          const key = await verifiers.generateForPlatform();
          console.log(`  generated ${'platform'.padEnd(12)} kid ${key.kid}`);
        }
        // The data key of verification claims (Decision 050): made once, never printed
        const dataKey = await keyStore.ensureDataKey(VERIFICATION_DATA_KEY);
        console.log(
          dataKey === 'created'
            ? '  generated the verification data key (encrypted with the passphrase)'
            : '  the verification data key already exists',
        );
        // The key of network hints (Decision 063): day keys are derived from it, never printed
        const hintKey = await keyStore.ensureDataKey(NETWORK_HINT_DATA_KEY);
        console.log(
          hintKey === 'created'
            ? '  generated the network-hint key (encrypted with the passphrase)'
            : '  the network-hint key already exists',
        );
        // The key of credential activity hashes (Decision 071): day keys are derived from it (HKDF), never printed
        const activityKey = await keyStore.ensureDataKey(CREDENTIAL_ACTIVITY_DATA_KEY);
        console.log(
          activityKey === 'created'
            ? '  generated the credential-activity key (encrypted with the passphrase)'
            : '  the credential-activity key already exists',
        );
        console.log(`\nPrivate keys (encrypted): ${resolve(config.ISSUER_KEYS_DIR)}`);
        console.log(`Public keys: ${config.PUBLIC_BASE_URL}/api/v1/issuers/<issuer-id>/keys`);
        console.log(`Platform key: ${config.PUBLIC_BASE_URL}/.well-known/univault-platform`);
        break;
      }
      case 'rotate-platform': {
        await migrate(database);
        const key = await createVerifierKeysService(database.db, {
          keyStore: keyStoreFromConfig(database.db, config),
        }).generateForPlatform();
        console.log(`  generated platform kid ${key.kid} (retired ${key.retiredKid ?? 'none'})`);
        console.log('Restart the server if it runs: it checks its keys at start-up.');
        break;
      }
      case 'rotate-data-key': {
        await migrate(database);
        const report = await rotateVerificationDataKey({
          db: database.db,
          keyStore: keyStoreFromConfig(database.db, config),
          now: () => new Date(),
          onBatch: ({ batch, reencrypted }) =>
            console.log(`  batch ${batch}: ${reencrypted} value(s) re-encrypted so far`),
        });
        // kids name keys, they are no key material; never a value or a key
        console.log(
          `  ${report.resumed ? 'resumed' : 'started'} rotation: kid ${report.previousKid.slice(0, 6)}… → ${report.newKid.slice(0, 6)}…`,
        );
        console.log(
          `  re-encrypted ${report.reencrypted}, purged ${report.purged} expired, left ${report.unreadable} unreadable (already shown as unavailable)`,
        );
        console.log(
          `  the old key is kept as data-verification.${report.previousKid}.retired.key.json (older backups stay readable)`,
        );
        console.log(
          'In env mode (ISSUER_KEY_SOURCE=env) run npm run keys:bundle -- --force and update ISSUER_KEYS_BUNDLE.',
        );
        break;
      }
      case 'compromise-key': {
        const [issuerId, kid] = process.argv.slice(3);
        if (!issuerId || !kid) {
          console.log('Usage: npm run keys:compromise -- <issuerId> <kid>');
          process.exitCode = 1;
          break;
        }
        await migrate(database);
        const result = await createIssuerKeysService(database.db, {
          keyStore: keyStoreFromConfig(database.db, config),
          publicBaseUrl: config.PUBLIC_BASE_URL,
        }).markCompromised(issuerId, kid, new Date());
        const messages = {
          compromised: `  marked ${issuerId} key ${kid} as compromised: its credentials are refused, it is no longer published`,
          already: `  ${issuerId} key ${kid} was already marked compromised`,
          active: `  ${issuerId} key ${kid} is the ACTIVE key: rotate it first (issuer portal → Issuer keys, or POST /issuers/${issuerId}/keys), then mark it`,
          unknown: `  ${issuerId} has no key ${kid}`,
        } as const;
        console.log(messages[result]);
        if (result === 'active' || result === 'unknown') process.exitCode = 1;
        break;
      }
      case 'org-verify':
      case 'org-unverify': {
        // Works in production too: the operator with access to the server decides (Decision 039)
        const [organisationId, ...rest] = process.argv.slice(3);
        const by = rest[0] === '--by' ? rest[1] : undefined;
        if (!organisationId || (rest.length > 0 && !by)) {
          console.log('Usage: npm run org:verify -- <organisationId> [--by <name>]');
          process.exitCode = 1;
          break;
        }
        await migrate(database);
        const to = command === 'org-verify' ? ('verified' as const) : ('unverified' as const);
        const operator = by ?? userInfo().username;
        const at = new Date();
        const result = await setVerification(database.db, {
          organisationId,
          to,
          operator,
          now: at,
        });
        console.log(
          result.changed
            ? `  ${to.padEnd(10)} ${organisationId} by ${printable(operator)} at ${at.toISOString()}`
            : `  unchanged  ${organisationId} is already ${to}`,
        );
        // What was vouched for, as it was at that moment: compare it with the documents
        console.table({
          'display name': printable(result.displayName),
          'display name (si)': printable(result.displayNameSi),
          'legal name': printable(result.legalName),
          'business registration no.': printable(result.businessRegistrationNo),
          website: printable(result.website),
        });
        break;
      }
      case 'bundle': {
        // Reads the ACTIVE encrypted key files (checked like start-up) and writes the bundle for
        // ISSUER_KEYS_BUNDLE. The bundle itself is never printed: only ids, kids and the path
        await migrate(database);
        const fileStore = keyStoreFromConfig(database.db, { ...config, ISSUER_KEY_SOURCE: 'file' });
        const result = await fileStore.writeBundle(
          resolve(config.ISSUER_KEYS_DIR, KEY_BUNDLE_FILE_NAME),
          { force: process.argv.includes('--force') },
        );
        for (const key of result.keys)
          console.log(`  bundled   ${key.issuerId.padEnd(12)} kid ${key.kid}`);
        console.log(`\nBundle written (mode 0600): ${result.path}`);
        console.log(
          'Set its content as the host secret ISSUER_KEYS_BUNDLE, with ISSUER_KEY_SOURCE=env and ISSUER_KEY_PASSPHRASE. Do not commit or paste it anywhere else.',
        );
        console.log(
          'Reminder: delete this local bundle file once ISSUER_KEYS_BUNDLE is set on the host.',
        );
        break;
      }
      case 'seed-demo': {
        await migrate(database);
        if (process.argv.includes('--reset')) {
          const removed = await removeDemoData(database.db, config.NODE_ENV);
          console.log(
            `  removed   ${removed.credentials} demo credentials and ${removed.derived} replacement(s) made from them (other data untouched)`,
          );
          break;
        }
        const result = await seedDemoData(database.db, {
          keyStore: keyStoreFromConfig(database.db, config),
          schemas: loadCredentialSchemas(config.CREDENTIAL_SCHEMAS_DIR),
          publicBaseUrl: config.PUBLIC_BASE_URL,
          offerTtlSeconds: config.CREDENTIAL_OFFER_TTL_SECONDS,
          nodeEnv: config.NODE_ENV,
        });
        console.log(
          result.outcome === 'created'
            ? '  created   demo credentials:'
            : '  skipped   demo data already exists (npm run db:seed:demo -- --reset removes it):',
        );
        console.table(demoCountsTable(result.counts)); // counts only
        break;
      }
      case 'holder-set': {
        const [externalRef, claim, value] = process.argv.slice(3);
        if (!externalRef || !claim || value === undefined) {
          console.log('Usage: npm run db:holder:set -- <externalRef> <claim> <value>');
          process.exitCode = 1;
          break;
        }
        await migrate(database);
        const result = await devUpdateHolderClaim(
          database.db,
          loadCredentialSchemas(config.CREDENTIAL_SCHEMAS_DIR),
          { externalRef, claim, value, nodeEnv: config.NODE_ENV },
        );
        // The claim name only: never the value (it may be personal data)
        console.log(`  updated   ${result.claim} of holder ${result.holderId} (${externalRef})`);
        break;
      }
      default:
        console.log(
          'Usage: tsx src/db/cli.ts <migrate | seed | inspect | reset | keys | rotate-platform | rotate-data-key | compromise-key | bundle | org-verify | org-unverify | seed-demo | holder-set>',
        );
        process.exitCode = 1;
    }
  } finally {
    await database.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
