/**
 * npm run org:verify / org:unverify / keys:init / keys:rotate-platform as real processes on an on-disk database
 * (Vitest project "heavy"): what they print, what they record, and that they refuse politely.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { platformKeys, verifierProfiles, verifierVerificationEvents } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';

const BACKEND = fileURLToPath(new URL('../', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/seed-data/', import.meta.url));
const PASSPHRASE = 'org-verify-cli-passphrase';
/** Eight CLI processes, each opening PGlite on disk. */
const CLI_TEST_TIMEOUT_MS = 240_000;

let dir: string | undefined;
let open: Database | undefined;
afterEach(async () => {
  await open?.close().catch(() => undefined);
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('the operator commands', () => {
  it(
    'verify and unverify with a name, print what was vouched for, and make every kind of key',
    async () => {
      dir = await mkdtemp(join(tmpdir(), 'univault-org-verify-'));
      const url = `pglite://${join(dir, 'db').replace(/\\/g, '/')}`;
      const env = {
        ...Object.fromEntries(
          ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'USERPROFILE', 'USERNAME', 'HOME', 'USER']
            .filter((name) => process.env[name])
            .map((name) => [name, process.env[name]]),
        ),
        DOTENV_CONFIG_PATH: join(dir, 'none.env'),
        NODE_ENV: 'development',
        DATABASE_URL: url,
        ISSUER_KEYS_DIR: join(dir, 'keys'),
        ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      };
      const cli = (...args: string[]) => {
        const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/db/cli.ts', ...args], {
          cwd: BACKEND,
          env,
          encoding: 'utf8',
          timeout: 60_000,
        });
        return { status: result.status, out: result.stdout + result.stderr };
      };
      const withDb = async <T>(work: (database: Database) => Promise<T>) => {
        open = await createDatabase(url);
        const result = await work(open);
        await open.close();
        open = undefined;
        return result;
      };
      await withDb(async (database) => {
        await runMigrations(database);
        await seedDatabase(database.db, { dataDir: FIXTURES, staffPassword: 'test-password-123' });
      });
      const agency = () =>
        withDb(async ({ db }) => ({
          profile: (
            await db
              .select()
              .from(verifierProfiles)
              .where(eq(verifierProfiles.organisationId, 'agency-a'))
          )[0]!,
          events: await db
            .select()
            .from(verifierVerificationEvents)
            .where(eq(verifierVerificationEvents.organisationId, 'agency-a'))
            .orderBy(verifierVerificationEvents.createdAt),
        }));

      const off = cli('org-unverify', 'agency-a', '--by', 'Nimali P');
      expect(off.status, off.out).toBe(0);
      expect(off.out).toMatch(/unverified agency-a by Nimali P at 20\d\d-/);
      expect((await agency()).profile).toMatchObject({
        verificationStatus: 'unverified',
        verifiedAt: null,
      });

      const on = cli('org-verify', 'agency-a');
      expect(on.status, on.out).toBe(0);
      expect(on.out).toContain('Lanka Talent Bridge Recruitment (Private) Limited (Demo)');
      expect(on.out).toContain('PV DEMO-0101');
      expect(on.out).not.toContain('verify@lanka-talent-bridge.example');
      const { profile, events } = await agency();
      expect(profile.verificationStatus).toBe('verified');
      expect(events.map((e) => [e.toStatus, e.cause])).toEqual([
        ['verified', 'seed'],
        ['unverified', 'cli'],
        ['verified', 'cli'],
      ]);
      expect(events[1]!.operator).toBe('Nimali P');
      expect(events[2]!.operator).toBeTruthy(); // the operating system's user
      expect(events[2]!.createdAt).toEqual(profile.verifiedAt);
      expect(cli('org-verify', 'agency-a').out).toContain('agency-a is already verified');

      for (const args of [['org-verify'], ['org-verify', 'agency-a', 'extra']]) {
        const usage = cli(...args);
        expect(usage.status).toBe(1);
        expect(usage.out).toContain('Usage: npm run org:verify');
      }
      const refused = cli('org-verify', 'employer-a');
      expect(refused.status).toBe(1);
      expect(refused.out).toContain('"employer-a" is not an organisation that verifies');

      const keys = cli('keys');
      expect(keys.status, keys.out).toBe(0);
      for (const owner of ['employer-a', 'verifier:agency-a', 'verifier:bank-a', 'platform'])
        expect(keys.out).toMatch(new RegExp(`generated ${owner} +kid [A-Za-z0-9_-]{43}`));
      expect(keys.out).not.toMatch(/PRIVATE KEY|org-verify-cli-passphrase/);
      const rotated = cli('rotate-platform');
      expect(rotated.status, rotated.out).toBe(0);
      const rows = await withDb(({ db }) => db.select().from(platformKeys));
      expect(rows.map((r) => r.status).sort()).toEqual(['active', 'retired']);
    },
    CLI_TEST_TIMEOUT_MS,
  );
});
