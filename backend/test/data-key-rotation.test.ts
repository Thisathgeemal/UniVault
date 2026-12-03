/**
 * Rotation of the verification data key (Decision 055, data-key-rotation.ts, key-store.ts): every stored value is
 * re-encrypted with the new key in batches; an interrupted run is resumed by the next one with the same new key; every
 * value is readable at every moment; the old key is kept as a retired file; unreadable values are left and counted;
 * expired ones are purged instead; env mode refuses. One test against the real backend: after a rotation by another
 * process, the result endpoint shows the claims, also of a value restored from before the rotation (a backup).
 */
import { mkdir, mkdtemp, readdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verificationDisclosures } from '../src/db/schema.js';
import {
  createKeyStore,
  dataKeyFileName,
  nextDataKeyFileName,
  retiredDataKeyFileName,
  VERIFICATION_DATA_KEY,
  type DataKey,
  type KeyStore,
} from '../src/keys/key-store.js';
import { openClaims, sealClaims, storedKid } from '../src/services/disclosure-cipher.js';
import { rotateVerificationDataKey } from '../src/services/data-key-rotation.js';
import type { Database } from '../src/db/client.js';
import { freshDatabase } from './db/helpers.js';
import {
  createVerificationWorld,
  EMPLOYMENT_NAMES,
  PASSPHRASE,
  vpToken,
  type VerificationWorld,
} from './verification-world.js';

const NOW = new Date('2026-12-04T09:00:00.000Z');
const HOUR = 3_600_000;
const sessionId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const claimsOf = (n: number) => ({ full_name: `Synthetic Person ${n}`, employee_id: `EMP-${n}` });

let database: Database;
let folder: string;
beforeAll(async () => {
  database = await freshDatabase();
});
afterAll(async () => {
  await database.close();
});
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'univault-rotation-'));
  await database.exec(
    'SET session_replication_role = replica; DELETE FROM verification_disclosures; SET session_replication_role = DEFAULT;',
  );
  return () => rm(folder, { recursive: true, force: true });
});

const store = (overrides: Partial<Parameters<typeof createKeyStore>[0]> = {}) =>
  createKeyStore({
    db: database.db,
    source: 'file',
    keysDir: folder,
    passphrase: PASSPHRASE,
    createDataKeys: true,
    ...overrides,
  });

/** Stored rows as the backend writes them (foreign keys off for the fixture: no session or result is needed). */
async function insert(n: number, key: DataKey, expiresAt = new Date(NOW.getTime() + HOUR)) {
  const value = sealClaims(claimsOf(n), sessionId(n), key);
  await database.exec(`
    SET session_replication_role = replica;
    INSERT INTO verification_disclosures (session_id, organisation_id, ciphertext, created_at, expires_at)
    VALUES ('${sessionId(n)}', 'agency-a', '${value}', '${new Date(NOW.getTime() - HOUR).toISOString()}',
      '${expiresAt.toISOString()}');
    SET session_replication_role = DEFAULT;`);
  return value;
}
const rows = async () =>
  database.db
    .select({
      sessionId: verificationDisclosures.sessionId,
      ciphertext: verificationDisclosures.ciphertext,
    })
    .from(verificationDisclosures)
    .orderBy(verificationDisclosures.sessionId);
/** Every row opens with the key its kid names (found through the key store): readable "throughout". */
async function everyRowReadable(keys: KeyStore) {
  for (const row of await rows()) {
    const key = await keys.findDataKey(VERIFICATION_DATA_KEY, storedKid(row.ciphertext)!);
    expect(key, `a key for ${row.sessionId}`).not.toBeNull();
    const n = Number(row.sessionId.slice(-12));
    expect(openClaims(row.ciphertext, row.sessionId, key!)).toEqual(claimsOf(n));
  }
}

describe('a rotation', () => {
  it('re-encrypts every value with a new kid in batches; the old key is retired and kept', async () => {
    const keys = store();
    const old = await keys.getDataKey(VERIFICATION_DATA_KEY);
    for (let n = 1; n <= 5; n += 1) await insert(n, old);
    const batches: number[] = [];
    const report = await rotateVerificationDataKey({
      db: database.db,
      keyStore: keys,
      now: () => NOW,
      batchSize: 2,
      onBatch: ({ reencrypted }) => void batches.push(reencrypted),
    });
    expect(report).toMatchObject({
      resumed: false,
      previousKid: old.kid,
      reencrypted: 5,
      unreadable: 0,
      purged: 0,
      batches: 3,
    });
    expect(batches).toEqual([2, 4, 5]);
    expect(report.newKid).not.toBe(old.kid);
    for (const row of await rows()) expect(storedKid(row.ciphertext)).toBe(report.newKid);
    await everyRowReadable(keys);
    // the new key is the active one, also for a new process; the old one is a retired file; no rotation is open
    const fresh = store({ createDataKeys: false });
    expect((await fresh.getDataKey(VERIFICATION_DATA_KEY)).kid).toBe(report.newKid);
    expect((await fresh.findDataKey(VERIFICATION_DATA_KEY, old.kid))?.kid).toBe(old.kid);
    const files = await readdir(folder);
    expect(files).toContain(retiredDataKeyFileName(VERIFICATION_DATA_KEY, old.kid));
    expect(files).not.toContain(nextDataKeyFileName(VERIFICATION_DATA_KEY));
    // the cache of the store that rotated follows too: new values are sealed with the new key
    expect((await keys.getDataKey(VERIFICATION_DATA_KEY)).kid).toBe(report.newKid);
  });

  it('interrupted after one batch: values under both keys stay readable; the next run resumes with the SAME new key', async () => {
    const keys = store();
    const old = await keys.getDataKey(VERIFICATION_DATA_KEY);
    for (let n = 1; n <= 5; n += 1) await insert(n, old);
    const crash = rotateVerificationDataKey({
      db: database.db,
      keyStore: keys,
      now: () => NOW,
      batchSize: 2,
      onBatch: () => {
        throw new Error('power cut');
      },
    });
    await expect(crash).rejects.toThrow('power cut');
    const kids = new Set((await rows()).map((r) => storedKid(r.ciphertext)));
    expect(kids.size).toBe(2); // two values moved, three not yet
    expect(kids).toContain(old.kid);
    expect(await readdir(folder)).toContain(nextDataKeyFileName(VERIFICATION_DATA_KEY));
    await everyRowReadable(store({ createDataKeys: false }));
    const [newKid] = [...kids].filter((k) => k !== old.kid);
    // the old key is still the active one until the rotation ends
    expect((await store().getDataKey(VERIFICATION_DATA_KEY)).kid).toBe(old.kid);

    const report = await rotateVerificationDataKey({
      db: database.db,
      keyStore: store(),
      now: () => NOW,
    });
    expect(report).toMatchObject({ resumed: true, newKid, reencrypted: 3, unreadable: 0 });
    for (const row of await rows()) expect(storedKid(row.ciphertext)).toBe(newKid);
    await everyRowReadable(store({ createDataKeys: false }));
  });

  it('a crash between keeping the old key and the rename: the next run finishes without losing either key', async () => {
    const keys = store();
    const old = await keys.getDataKey(VERIFICATION_DATA_KEY);
    await insert(1, old);
    const { next } = await keys.beginDataKeyRotation(VERIFICATION_DATA_KEY);
    // what finishDataKeyRotation() does first, then "the crash"
    await writeFile(
      join(folder, retiredDataKeyFileName(VERIFICATION_DATA_KEY, old.kid)),
      await readFile(join(folder, `data-${VERIFICATION_DATA_KEY}.key.json`), 'utf8'),
    );
    const report = await rotateVerificationDataKey({
      db: database.db,
      keyStore: store(),
      now: () => NOW,
    });
    expect(report).toMatchObject({ resumed: true, newKid: next.kid, reencrypted: 1 });
    expect((await store().getDataKey(VERIFICATION_DATA_KEY)).kid).toBe(next.kid);
    await everyRowReadable(store());
  });

  it('a second rotation retires the first new key; values of before both rotations come back through their kid', async () => {
    const keys = store();
    const first = await keys.getDataKey(VERIFICATION_DATA_KEY);
    const backup = await insert(1, first);
    const one = await rotateVerificationDataKey({
      db: database.db,
      keyStore: keys,
      now: () => NOW,
    });
    const two = await rotateVerificationDataKey({
      db: database.db,
      keyStore: keys,
      now: () => NOW,
    });
    expect(two.previousKid).toBe(one.newKid);
    for (const row of await rows()) expect(storedKid(row.ciphertext)).toBe(two.newKid);
    // a value from a backup of before the first rotation
    const kept = await keys.findDataKey(VERIFICATION_DATA_KEY, first.kid);
    expect(openClaims(backup, sessionId(1), kept!)).toEqual(claimsOf(1));
  });

  it('a value that decrypts under no key is left unchanged and counted; expired values are purged, not re-encrypted', async () => {
    const keys = store();
    const old = await keys.getDataKey(VERIFICATION_DATA_KEY);
    await insert(1, old);
    const tampered = await insert(2, old);
    await database.db
      .update(verificationDisclosures)
      .set({ ciphertext: `${tampered.slice(0, -4)}AAAA` })
      .where(eq(verificationDisclosures.sessionId, sessionId(2)));
    const lostKey: DataKey = { kid: 'L'.repeat(22), key: old.key };
    await insert(3, lostKey); // a kid no file has
    await insert(4, old, new Date(NOW.getTime() - 1)); // past its retention
    const report = await rotateVerificationDataKey({
      db: database.db,
      keyStore: keys,
      now: () => NOW,
      batchSize: 1,
    });
    expect(report).toMatchObject({ reencrypted: 1, unreadable: 2, purged: 1 });
    const left = await rows();
    expect(left.map((r) => r.sessionId)).toEqual([sessionId(1), sessionId(2), sessionId(3)]);
    expect(storedKid(left[0]!.ciphertext)).toBe(report.newKid);
    expect(left[1]!.ciphertext).toBe(`${tampered.slice(0, -4)}AAAA`);
    expect(storedKid(left[2]!.ciphertext)).toBe('L'.repeat(22));
  });

  it('nothing stored: the key is still rotated', async () => {
    const keys = store();
    const old = await keys.getDataKey(VERIFICATION_DATA_KEY);
    const report = await rotateVerificationDataKey({
      db: database.db,
      keyStore: keys,
      now: () => NOW,
    });
    expect(report).toMatchObject({ reencrypted: 0, batches: 0 });
    expect((await keys.getDataKey(VERIFICATION_DATA_KEY)).kid).not.toBe(old.kid);
  });
});

describe('the key store side', () => {
  it('without an active key there is nothing to rotate; without a rotation there is nothing to finish', async () => {
    const keys = store({ createDataKeys: false });
    await expect(keys.beginDataKeyRotation(VERIFICATION_DATA_KEY)).rejects.toMatchObject({
      code: 'KEY_NOT_FOUND',
    });
    await store().getDataKey(VERIFICATION_DATA_KEY);
    expect(await keys.finishDataKeyRotation(VERIFICATION_DATA_KEY)).toBeNull();
  });

  it('findDataKey(): a kid that is no kid, or that no file has, is null', async () => {
    const keys = store();
    await keys.getDataKey(VERIFICATION_DATA_KEY);
    expect(await keys.findDataKey(VERIFICATION_DATA_KEY, '../../etc')).toBeNull();
    expect(await keys.findDataKey(VERIFICATION_DATA_KEY, 'Z'.repeat(22))).toBeNull();
    await expect(keys.findDataKey('NOT A NAME', 'Z'.repeat(22))).rejects.toMatchObject({
      code: 'KEY_SOURCE_INVALID',
    });
  });

  it('getDataKey(): a name that is no name is refused before any file is read', async () => {
    await expect(store().getDataKey('NOT A NAME')).rejects.toMatchObject({
      code: 'KEY_SOURCE_INVALID',
    });
  });

  it('findDataKey() without any key file is null', async () => {
    const keys = store({ createDataKeys: false });
    expect(await keys.findDataKey(VERIFICATION_DATA_KEY, 'Z'.repeat(22))).toBeNull();
  });

  it('a key file that cannot be read (here a folder) is KEY_SOURCE_INVALID, not "no key"', async () => {
    await mkdir(join(folder, dataKeyFileName(VERIFICATION_DATA_KEY)));
    await expect(store().getDataKey(VERIFICATION_DATA_KEY)).rejects.toMatchObject({
      code: 'KEY_SOURCE_INVALID',
    });
    await rm(join(folder, dataKeyFileName(VERIFICATION_DATA_KEY)), { recursive: true });
    const keys = store();
    await keys.getDataKey(VERIFICATION_DATA_KEY);
    const kid = 'Y'.repeat(22);
    await mkdir(join(folder, retiredDataKeyFileName(VERIFICATION_DATA_KEY, kid)));
    await expect(keys.findDataKey(VERIFICATION_DATA_KEY, kid)).rejects.toMatchObject({
      code: 'KEY_SOURCE_INVALID',
    });
  });

  it('env mode (ISSUER_KEYS_BUNDLE) refuses: rotate in file mode, then keys:bundle', async () => {
    const env = createKeyStore({
      db: database.db,
      source: 'env',
      bundle: '',
      keysDir: folder,
      passphrase: PASSPHRASE,
    });
    for (const run of [
      () => env.beginDataKeyRotation(VERIFICATION_DATA_KEY),
      () => env.finishDataKeyRotation(VERIFICATION_DATA_KEY),
    ])
      await expect(run()).rejects.toMatchObject({
        status: 409,
        code: 'KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE',
      });
    expect(await env.findDataKey(VERIFICATION_DATA_KEY, 'Z'.repeat(22))).toBeNull();
  });

  it('a key file is never printed: the report holds kids and counts only', async () => {
    const keys = store();
    const old = await keys.getDataKey(VERIFICATION_DATA_KEY);
    await insert(1, old);
    const report = await rotateVerificationDataKey({
      db: database.db,
      keyStore: keys,
      now: () => NOW,
    });
    const text = JSON.stringify(report);
    const raw = old.key.export();
    for (const secret of [
      raw.toString('base64'),
      raw.toString('base64url'),
      raw.toString('hex'),
      'Synthetic',
    ])
      expect(text).not.toContain(secret);
  });
});

describe('the real backend after a rotation by another process', () => {
  let w: VerificationWorld;
  beforeAll(async () => {
    w = await createVerificationWorld();
  });
  afterAll(async () => {
    await w.close();
  });

  it('the result endpoint shows the claims; also a value restored from before the rotation (a backup)', async () => {
    w.now = new Date();
    const session = await w.fetched();
    const token = await w.presentation(EMPLOYMENT_NAMES, session);
    const res = await w.answer(session, { vp_token: vpToken(token), state: session.state });
    expect(res.body).toEqual({ univault_outcome: 'accepted' });
    const before = (await w.disclosureRow(session.sessionId))!.ciphertext;

    const report = await rotateVerificationDataKey({
      db: w.t.database.db,
      keyStore: w.store,
      now: () => new Date(),
    });
    expect(report.reencrypted).toBeGreaterThanOrEqual(1);
    const after = await w.resultOf(session.sessionId);
    expect(after.body).toMatchObject({ outcome: 'accepted', disclosuresUnavailable: false });
    expect(Object.keys(after.body.disclosedClaims).sort()).toEqual([...EMPLOYMENT_NAMES].sort());

    // the value of before, as a restored backup would have it: opened with the retired key
    await w.t.database.db
      .update(verificationDisclosures)
      .set({ ciphertext: before })
      .where(eq(verificationDisclosures.sessionId, session.sessionId));
    const restored = await w.resultOf(session.sessionId);
    expect(restored.body).toMatchObject({ disclosuresUnavailable: false });
    expect(Object.keys(restored.body.disclosedClaims).sort()).toEqual([...EMPLOYMENT_NAMES].sort());
  });
});
