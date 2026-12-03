/**
 * Encryption at rest of the disclosed claims of accepted verifications (Decision 050, migration 0021,
 * docs/security/verification-data-encryption.md): the cipher (round trip, tampering of ciphertext, IV, tag and
 * associated data, another kid), the key store's data key (made outside production, required in production, the
 * bundle, the passphrase), the migration that deletes plaintext rows, and the real backend (the stored value, the
 * result endpoint, a value that does not decrypt, nothing of the claims or the key in a log).
 */
import { mkdtemp, readdir, readFile, rm, stat, copyFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/client.js';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.js';
import { verificationDisclosures, verificationResultViews } from '../src/db/schema.js';
import {
  createKeyStore,
  dataKeyFileName,
  KeyStoreError,
  VERIFICATION_DATA_KEY,
  type DataKey,
} from '../src/keys/key-store.js';
import { checkIssuerKeysAtStartup } from '../src/keys/startup-check.js';
import {
  DisclosureCipherError,
  openClaims,
  sealClaims,
  storedKid,
} from '../src/services/disclosure-cipher.js';
import type { PresentationVerification } from '../src/services/presentation-verification.js';
import { sealDisclosures } from '../src/services/verification-results.service.js';
import { STAFF } from './auth-helpers.js';
import { freshDatabase } from './db/helpers.js';
import {
  claimValues,
  createVerificationWorld,
  EMPLOYMENT_NAMES,
  PASSPHRASE,
  vpToken,
  worldDataKey,
  type VerificationWorld,
} from './verification-world.js';

const SESSION_A = '11111111-1111-4111-8111-111111111111';
const SESSION_B = '22222222-2222-4222-8222-222222222222';
const CLAIMS = { full_name: 'Nimal Perera', employee_id: 'EMP-00042', designation: 'Engineer' };

/** Flips one byte of a base64url part (the last character carries padding bits: never tamper there). */
function flip(part: string, at = 0): string {
  const bytes = Buffer.from(part, 'base64url');
  bytes[at] = bytes[at]! ^ 0x01;
  return bytes.toString('base64url');
}
const reasonOf = (run: () => unknown): string => {
  try {
    run();
  } catch (err) {
    return err instanceof DisclosureCipherError ? err.reason : `other: ${String(err)}`;
  }
  return 'no error';
};

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'univault-data-key-'));
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

const storeIn = async (
  dir: string,
  overrides: Partial<Parameters<typeof createKeyStore>[0]> = {},
) =>
  createKeyStore({
    db: (await sharedDb()).db,
    source: 'file',
    keysDir: dir,
    passphrase: PASSPHRASE,
    createDataKeys: true,
    ...overrides,
  });
let dbPromise: ReturnType<typeof freshDatabase> | undefined;
const sharedDb = () => (dbPromise ??= freshDatabase());
afterAll(async () => {
  if (dbPromise) await (await dbPromise).close();
});

describe('the cipher: AES-256-GCM, a random IV per value, the session id as associated data', () => {
  let key: DataKey;
  beforeAll(async () => {
    key = await (
      await storeIn(await mkdtemp(join(folder, 'cipher-')))
    ).getDataKey(VERIFICATION_DATA_KEY);
  });

  it('round trip; the stored form is v1.<kid>.<iv>.<ciphertext+tag> with nothing readable in it', () => {
    const stored = sealClaims(CLAIMS, SESSION_A, key);
    const [version, kid, iv, body, ...rest] = stored.split('.');
    expect([version, kid, rest]).toEqual(['v1', key.kid, []]);
    expect(Buffer.from(iv!, 'base64url')).toHaveLength(12);
    expect(Buffer.from(body!, 'base64url').length).toBe(
      Buffer.byteLength(JSON.stringify(CLAIMS)) + 16,
    );
    for (const value of [...Object.values(CLAIMS), ...Object.keys(CLAIMS)]) {
      expect(stored).not.toContain(value);
      expect(Buffer.from(body!, 'base64url').toString('latin1')).not.toContain(value);
    }
    expect(openClaims(stored, SESSION_A, key)).toEqual(CLAIMS);
  });

  it('a new IV for every value: the same claims never give the same text', () => {
    const values = new Set(Array.from({ length: 20 }, () => sealClaims(CLAIMS, SESSION_A, key)));
    expect(values.size).toBe(20);
    expect(new Set([...values].map((v) => v.split('.')[2])).size).toBe(20);
  });

  it('tampering with the ciphertext, the IV or the tag fails authentication', () => {
    const [v, kid, iv, body] = sealClaims(CLAIMS, SESSION_A, key).split('.') as [
      string,
      string,
      string,
      string,
    ];
    const tagAt = Buffer.from(body, 'base64url').length - 3;
    expect(reasonOf(() => openClaims([v, kid, iv, flip(body, 0)].join('.'), SESSION_A, key))).toBe(
      'authentication',
    );
    expect(reasonOf(() => openClaims([v, kid, flip(iv, 0), body].join('.'), SESSION_A, key))).toBe(
      'authentication',
    );
    expect(
      reasonOf(() => openClaims([v, kid, iv, flip(body, tagAt)].join('.'), SESSION_A, key)),
    ).toBe('authentication');
  });

  it('a value moved to another session (the associated data) does not decrypt', () => {
    expect(reasonOf(() => openClaims(sealClaims(CLAIMS, SESSION_A, key), SESSION_B, key))).toBe(
      'authentication',
    );
  });

  it('another kid, or another key under the same kid, is refused', async () => {
    const other = await (
      await storeIn(await mkdtemp(join(folder, 'other-')))
    ).getDataKey(VERIFICATION_DATA_KEY);
    expect(other.kid).not.toBe(key.kid);
    const stored = sealClaims(CLAIMS, SESSION_A, key);
    expect(reasonOf(() => openClaims(stored, SESSION_A, other))).toBe('kid');
    expect(reasonOf(() => openClaims(stored, SESSION_A, { ...other, kid: key.kid }))).toBe(
      'authentication',
    );
  });

  it.each([
    ['plaintext JSON', JSON.stringify(CLAIMS)],
    ['another version', `v2.${'k'.repeat(22)}.${'i'.repeat(16)}.${'c'.repeat(40)}`],
    ['a missing part', 'v1.aaaaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbb'],
    ['an empty value', ''],
  ])('%s is a format error, never a crash', (_label, stored) => {
    expect(reasonOf(() => openClaims(stored, SESSION_A, key))).toBe('format');
  });

  it('authenticated content that is not a claims object is a content error', () => {
    for (const value of [[1, 2], null, 'text'])
      expect(
        reasonOf(() =>
          openClaims(
            sealClaims(value as unknown as Record<string, unknown>, SESSION_A, key),
            SESSION_A,
            key,
          ),
        ),
      ).toBe('content');
  });

  it('storedKid(): the kid of a stored value, null for a malformed one', () => {
    expect(storedKid(sealClaims(CLAIMS, SESSION_A, key))).toBe(key.kid);
    expect(storedKid(JSON.stringify(CLAIMS))).toBeNull();
    expect(storedKid('')).toBeNull();
  });

  it('the error says why in a word, never a value', () => {
    try {
      openClaims(sealClaims(CLAIMS, SESSION_A, key), SESSION_B, key);
    } catch (err) {
      expect((err as Error).message).toBe(
        'The disclosed claims could not be decrypted (authentication)',
      );
    }
  });

  it('sealDisclosures(): nothing for a rejection; no data key = recorded without claims (failed), never a throw', async () => {
    const accepted = {
      outcome: 'accepted',
      disclosedClaims: CLAIMS,
    } as unknown as PresentationVerification;
    const rejected = {
      outcome: 'rejected',
      disclosedClaims: null,
    } as unknown as PresentationVerification;
    expect(await sealDisclosures(rejected, SESSION_A, async () => key)).toEqual({
      sealed: null,
      failed: false,
    });
    expect(
      await sealDisclosures(accepted, SESSION_A, () =>
        Promise.reject(new KeyStoreError('KEY_NOT_FOUND', 'data:verification', '(none)')),
      ),
    ).toEqual({ sealed: null, failed: true });
    const sealed = await sealDisclosures(accepted, SESSION_A, async () => key);
    expect(openClaims(sealed.sealed!, SESSION_A, key)).toEqual(CLAIMS);
  });
});

describe('the data key in the key store', () => {
  it('outside production a missing key is made once (0600, encrypted with the passphrase), then reused', async () => {
    const dir = await mkdtemp(join(folder, 'dev-'));
    const first = await (await storeIn(dir)).getDataKey(VERIFICATION_DATA_KEY);
    expect(await readdir(dir)).toEqual([dataKeyFileName(VERIFICATION_DATA_KEY)]);
    const file = await readFile(join(dir, dataKeyFileName(VERIFICATION_DATA_KEY)), 'utf8');
    const parsed = JSON.parse(file) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['ciphertext', 'iv', 'kid', 'salt', 'v']);
    // the raw key is nowhere in the file, in any encoding
    const raw = first.key.export();
    for (const encoded of [raw.toString('base64'), raw.toString('base64url'), raw.toString('hex')])
      expect(file).not.toContain(encoded);
    if (process.platform !== 'win32')
      expect((await stat(join(dir, dataKeyFileName(VERIFICATION_DATA_KEY)))).mode & 0o077).toBe(0);
    const again = await (await storeIn(dir)).getDataKey(VERIFICATION_DATA_KEY);
    expect(again.kid).toBe(first.kid);
    expect(again.key.export().equals(raw)).toBe(true);
    expect(await (await storeIn(dir)).ensureDataKey(VERIFICATION_DATA_KEY)).toBe('exists');
  });

  it('keys:init (ensureDataKey) makes it when there is none', async () => {
    const dir = await mkdtemp(join(folder, 'init-'));
    const store = await storeIn(dir, { createDataKeys: false });
    expect(await store.ensureDataKey(VERIFICATION_DATA_KEY)).toBe('created');
    expect(await store.ensureDataKey(VERIFICATION_DATA_KEY)).toBe('exists');
  });

  it('in production a missing key is KEY_NOT_FOUND and the server refuses to start', async () => {
    const dir = await mkdtemp(join(folder, 'prod-'));
    const store = await storeIn(dir, { createDataKeys: false });
    await expect(store.getDataKey(VERIFICATION_DATA_KEY)).rejects.toMatchObject({
      code: 'KEY_NOT_FOUND',
      issuerId: 'data:verification',
    });
    expect(await readdir(dir)).toEqual([]); // nothing was made
    const lines: Record<string, unknown>[] = [];
    const logger = pino(
      { level: 'debug' },
      { write: (l: string) => void lines.push(JSON.parse(l)) },
    );
    const check = await checkIssuerKeysAtStartup(store, { strict: true, production: true, logger });
    expect(check.ok).toBe(false);
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: 60,
        code: 'KEY_NOT_FOUND',
        msg: expect.stringMatching(/Verification data key missing/),
      }),
    );
  });

  it('outside production without a key and without creating one: a warning, the server starts', async () => {
    const store = await storeIn(await mkdtemp(join(folder, 'warn-')), { createDataKeys: false });
    const lines: Record<string, unknown>[] = [];
    const logger = pino(
      { level: 'debug' },
      { write: (l: string) => void lines.push(JSON.parse(l)) },
    );
    const check = await checkIssuerKeysAtStartup(store, {
      strict: false,
      production: false,
      logger,
    });
    expect(check.ok).toBe(true);
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: 40,
        msg: expect.stringMatching(/recorded without their claims/),
      }),
    );
  });

  it('a wrong passphrase, or no passphrase, is KEY_DECRYPT_FAILED; a damaged file KEY_SOURCE_INVALID', async () => {
    const dir = await mkdtemp(join(folder, 'pass-'));
    await (await storeIn(dir)).getDataKey(VERIFICATION_DATA_KEY);
    await expect(
      (await storeIn(dir, { passphrase: 'a-wrong-passphrase-0000' })).getDataKey(
        VERIFICATION_DATA_KEY,
      ),
    ).rejects.toMatchObject({ code: 'KEY_DECRYPT_FAILED' });
    await expect(
      (await storeIn(dir, { passphrase: undefined })).getDataKey(VERIFICATION_DATA_KEY),
    ).rejects.toMatchObject({ code: 'KEY_DECRYPT_FAILED' });
    const damaged = await mkdtemp(join(folder, 'damaged-'));
    await import('node:fs/promises').then((fs) =>
      fs.writeFile(join(damaged, dataKeyFileName(VERIFICATION_DATA_KEY)), '{"v":1}'),
    );
    const error = await (
      await storeIn(damaged)
    )
      .getDataKey(VERIFICATION_DATA_KEY)
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(KeyStoreError);
    expect((error as KeyStoreError).code).toBe('KEY_SOURCE_INVALID');
    expect((error as Error).message).not.toContain(damaged);
  });

  it('env mode: a bundle entry carries the data key (still encrypted) and it opens from there', async () => {
    const dir = await mkdtemp(join(folder, 'bundle-'));
    const made = await (await storeIn(dir)).getDataKey(VERIFICATION_DATA_KEY);
    const encryptedDataKey = (
      await readFile(join(dir, dataKeyFileName(VERIFICATION_DATA_KEY)), 'utf8')
    ).trim();
    const db = (await sharedDb()).db;
    const bundleOf = (entries: unknown[]) =>
      Buffer.from(JSON.stringify(entries)).toString('base64');
    const env = createKeyStore({
      db,
      source: 'env',
      keysDir: dir,
      passphrase: PASSPHRASE,
      bundle: bundleOf([{ dataKey: VERIFICATION_DATA_KEY, encryptedDataKey }]),
    });
    const opened = await env.getDataKey(VERIFICATION_DATA_KEY);
    expect(opened.kid).toBe(made.kid);
    expect(opened.key.export().equals(made.key.export())).toBe(true);
    await expect(env.ensureDataKey(VERIFICATION_DATA_KEY)).rejects.toMatchObject({ status: 409 });
    // without the entry: KEY_NOT_FOUND (production refuses to start); a broken bundle: KEY_SOURCE_INVALID
    await expect(
      createKeyStore({
        db,
        source: 'env',
        keysDir: dir,
        passphrase: PASSPHRASE,
        bundle: bundleOf([{ dataKey: 'other', encryptedDataKey }]),
      }).getDataKey(VERIFICATION_DATA_KEY),
    ).rejects.toMatchObject({ code: 'KEY_NOT_FOUND' });
    await expect(
      createKeyStore({
        db,
        source: 'env',
        keysDir: dir,
        passphrase: PASSPHRASE,
        bundle: 'not base64 !',
      }).getDataKey(VERIFICATION_DATA_KEY),
    ).rejects.toMatchObject({ code: 'KEY_SOURCE_INVALID' });
  });
});

describe('migration 0021: plaintext rows are deleted, plaintext can no longer be stored', () => {
  it('a plaintext disclosure of before 0021 is gone after it; the CHECK refuses plaintext', async () => {
    const before = await mkdtemp(join(folder, 'migrations-'));
    const upTo20 = join(before, 'm');
    await mkdir(upTo20);
    for (const file of (await readdir(MIGRATIONS_DIR)).filter((f) => /^00(0\d|1\d|20)_/.test(f)))
      await copyFile(join(MIGRATIONS_DIR, file), join(upTo20, file));
    const database = await createDatabase('pglite://memory');
    try {
      await runMigrations(database, `${upTo20}/`);
      // a row as 0019 stored it (foreign keys off for the fixture only: no session or result is needed for this)
      await database.exec(`
        SET session_replication_role = replica;
        INSERT INTO verification_disclosures (session_id, organisation_id, claims, created_at, expires_at)
        VALUES ('${SESSION_A}', 'agency-a', '{"full_name":"Nimal Perera"}', now(), now() + interval '1 hour');
        SET session_replication_role = DEFAULT;`);
      const count = async () =>
        (
          (await database.db.execute(
            sql`SELECT count(*)::int AS n FROM verification_disclosures`,
          )) as unknown as {
            rows: { n: number }[];
          }
        ).rows[0]!.n;
      expect(await count()).toBe(1);
      const applied = await runMigrations(database);
      expect(applied.applied[0]).toBe('0021_verification_disclosures_encrypted.sql');
      expect(await count()).toBe(0);
      const columns = (await database.db.execute(
        sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'verification_disclosures' ORDER BY column_name`,
      )) as unknown as { rows: { column_name: string }[] };
      expect(columns.rows.map((r) => r.column_name)).not.toContain('claims');
      const refused = await database
        .exec(
          `
          SET session_replication_role = replica;
          INSERT INTO verification_disclosures (session_id, organisation_id, ciphertext, created_at, expires_at)
          VALUES ('${SESSION_B}', 'agency-a', '{"full_name":"Nimal Perera"}', now(), now() + interval '1 hour');`,
        )
        .then(
          () => 'stored',
          (err: Error) => err.message,
        );
      await database.exec('SET session_replication_role = DEFAULT;').catch(() => undefined);
      expect(refused).toMatch(/check constraint/);
    } finally {
      await database.close();
    }
  });
});

describe('the real backend: stored encrypted, decrypted only for the result endpoint', () => {
  let w: VerificationWorld;
  beforeAll(async () => {
    w = await createVerificationWorld();
  });
  afterAll(async () => {
    await w.close();
  });
  beforeEach(() => {
    w.now = new Date();
  });

  async function acceptedSession() {
    const session = await w.fetched();
    const token = await w.presentation(EMPLOYMENT_NAMES, session);
    const res = await w.answer(session, { vp_token: vpToken(token), state: session.state });
    expect(res.body).toEqual({ univault_outcome: 'accepted' });
    return session;
  }
  const views = async (sessionId: string) =>
    w.t.database.db
      .select()
      .from(verificationResultViews)
      .where(eq(verificationResultViews.sessionId, sessionId));

  it('the row holds only v1.<kid>.<iv>.<ct>; the result endpoint still returns the claims; the view says shown', async () => {
    w.logged.length = 0;
    const session = await acceptedSession();
    const row = (await w.disclosureRow(session.sessionId))!;
    const key = await worldDataKey(w);
    expect(row.ciphertext).toMatch(
      /^v1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{24,}$/,
    );
    expect(row.ciphertext.split('.')[1]).toBe(key.kid);
    const result = await w.resultOf(session.sessionId);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      outcome: 'accepted',
      disclosuresExpired: false,
      disclosuresUnavailable: false,
    });
    expect(Object.keys(result.body.disclosedClaims).sort()).toEqual([...EMPLOYMENT_NAMES].sort());
    expect(result.body).not.toHaveProperty('decryptionFailed');
    for (const value of claimValues(result.body.disclosedClaims))
      expect(row.ciphertext).not.toContain(value);
    expect(await views(session.sessionId)).toEqual([
      expect.objectContaining({
        disclosures: 'shown',
        claimNames: expect.arrayContaining(EMPLOYMENT_NAMES),
      }),
    ]);
    // never a claim, the stored value or the key in a log line
    const log = w.logged.join('\n');
    const raw = key.key.export();
    for (const secret of [
      ...claimValues(result.body.disclosedClaims),
      row.ciphertext.split('.')[3]!,
      raw.toString('base64'),
      raw.toString('base64url'),
      raw.toString('hex'),
    ])
      expect(log).not.toContain(secret);
  });

  it('keys:bundle writes the data key into the bundle, still encrypted with the passphrase', async () => {
    const key = await worldDataKey(w);
    const out = join(w.keysDir, 'bundle.b64');
    const written = await w.store.writeBundle(out, { force: true });
    expect(written.keys).toContainEqual({ issuerId: 'data:verification', kid: key.kid });
    const bundle = await readFile(out, 'utf8');
    const raw = key.key.export();
    for (const encoded of [raw.toString('base64'), raw.toString('base64url'), raw.toString('hex')])
      expect(Buffer.from(bundle.trim(), 'base64').toString()).not.toContain(encoded);
    await rm(out);
  });

  it('lists, history and status never carry the claims (they are not decrypted there)', async () => {
    const session = await acceptedSession();
    const result = await w.resultOf(session.sessionId);
    const values = claimValues(result.body.disclosedClaims);
    const auth = await w.bearer(STAFF.agencyOfficer);
    for (const path of [
      '/api/v1/verifier/sessions?status=recent',
      '/api/v1/verifier/sessions/history',
      `/api/v1/verifier/sessions/${session.sessionId}`,
      `/api/v1/verifier/sessions/${session.sessionId}/status`,
      `/api/v1/verifier/sessions/${session.sessionId}/events`,
    ]) {
      const res = await request(w.t.app).get(path).set(auth);
      expect(res.status, path).toBe(200);
      for (const value of values) expect(res.text, path).not.toContain(value);
    }
  });

  it.each([
    [
      'a changed ciphertext',
      (stored: string) =>
        stored
          .split('.')
          .map((p, i) => (i === 3 ? flip(p, 1) : p))
          .join('.'),
    ],
    [
      'a changed IV',
      (stored: string) =>
        stored
          .split('.')
          .map((p, i) => (i === 2 ? flip(p, 0) : p))
          .join('.'),
    ],
    [
      'another kid',
      (stored: string) =>
        stored
          .split('.')
          .map((p, i) => (i === 1 ? 'Z'.repeat(22) : p))
          .join('.'),
    ],
  ])(
    '%s: the claims are unavailable, the view records it, a warning with ids only, no crash',
    async (_label, tamper) => {
      w.logged.length = 0;
      const session = await acceptedSession();
      const row = (await w.disclosureRow(session.sessionId))!;
      await w.t.database.db
        .update(verificationDisclosures)
        .set({ ciphertext: tamper(row.ciphertext) })
        .where(eq(verificationDisclosures.sessionId, session.sessionId));
      const result = await w.resultOf(session.sessionId);
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({
        outcome: 'accepted',
        disclosedClaims: null,
        disclosuresExpired: false,
        disclosuresUnavailable: true,
      });
      expect(await views(session.sessionId)).toEqual([
        expect.objectContaining({ disclosures: 'unavailable', claimNames: [] }),
      ]);
      const warning = w.logged
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => String(l.msg).includes('could not be decrypted'));
      expect(warning).toMatchObject({ level: 40, sessionId: session.sessionId });
      expect(JSON.stringify(warning)).not.toContain(row.ciphertext.split('.')[3]!);
    },
  );

  it('a value moved from another session (associated data) is unavailable', async () => {
    const first = await acceptedSession();
    const second = await acceptedSession();
    const moved = (await w.disclosureRow(first.sessionId))!.ciphertext;
    await w.t.database.db
      .update(verificationDisclosures)
      .set({ ciphertext: moved })
      .where(eq(verificationDisclosures.sessionId, second.sessionId));
    const result = await w.resultOf(second.sessionId);
    expect(result.body).toMatchObject({ disclosedClaims: null, disclosuresUnavailable: true });
    expect((await w.resultOf(first.sessionId)).body.disclosedClaims).not.toBeNull();
  });

  it('after the retention period: deleted, expired (not unavailable); the purge is unchanged', async () => {
    const session = await acceptedSession();
    w.now = new Date(w.now.getTime() + 25 * 3600_000);
    const result = await w.resultOf(session.sessionId);
    expect(result.body).toMatchObject({
      disclosedClaims: null,
      disclosuresExpired: true,
      disclosuresUnavailable: false,
    });
    expect(await w.disclosureRow(session.sessionId)).toBeUndefined();
    expect(await views(session.sessionId)).toEqual([
      expect.objectContaining({ disclosures: 'expired' }),
    ]);
  });

  it('a rejected result has no claims and the view says none', async () => {
    const session = await w.fetched();
    const token = await w.presentation(EMPLOYMENT_NAMES, { ...session, nonce: 'n'.repeat(43) });
    await w.answer(session, { vp_token: vpToken(token), state: session.state });
    const result = await w.resultOf(session.sessionId);
    expect(result.body).toMatchObject({
      outcome: 'rejected',
      disclosedClaims: null,
      disclosuresExpired: false,
      disclosuresUnavailable: false,
    });
    expect(await views(session.sessionId)).toEqual([
      expect.objectContaining({ disclosures: 'none' }),
    ]);
  });
});

describe('without a data key at run time', () => {
  it('an accepted answer is recorded without its claims, a warning is logged, the result says unavailable', async () => {
    const w = await createVerificationWorld();
    try {
      // the folder's data key is replaced by a damaged file before the app's first use of it
      const { writeFile } = await import('node:fs/promises');
      await writeFile(join(w.keysDir, dataKeyFileName(VERIFICATION_DATA_KEY)), 'not a key file');
      const session = await w.fetched();
      const token = await w.presentation(EMPLOYMENT_NAMES, session);
      const res = await w.answer(session, { vp_token: vpToken(token), state: session.state });
      expect(res.body).toEqual({ univault_outcome: 'accepted' });
      expect(await w.disclosureRow(session.sessionId)).toBeUndefined();
      expect(w.logged.join('\n')).toContain('Verification disclosures not stored');
      const result = await w.resultOf(session.sessionId);
      expect(result.body).toMatchObject({
        outcome: 'accepted',
        disclosedClaims: null,
        disclosuresUnavailable: true,
      });
    } finally {
      await w.close();
    }
  });
});
