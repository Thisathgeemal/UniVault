/**
 * Rotation of the verification data key (Decision 055, docs/security/verification-data-encryption.md §5):
 * `npm run keys:rotate-data-key` (db/cli.ts). The backend must be stopped (the CLI checks).
 *
 *   1. keyStore.beginDataKeyRotation(): a new key (new kid) in `data-verification.next.key.json`, or the one of an
 *      earlier run that stopped half-way (resumed).
 *   2. The expired values are purged (nothing to re-encrypt), then every value NOT under the new kid is re-encrypted
 *      in batches, each batch in one transaction, each row updated only if it is still what was read (conditional).
 *      A value under the active, the new or a kept retired key is readable at every moment.
 *   3. keyStore.finishDataKeyRotation(): the old key is kept as a retired file (older backups stay readable), the new
 *      one becomes the active key.
 *
 * Crash-safe and re-runnable: a stop at any point leaves values under the old or the new key (both readable), and the
 * next run continues. A value that decrypts under no key (tampered, or a key that is gone) is left as it is and
 * counted: it was already shown as unavailable. Nothing here logs or returns a claim or a key.
 */
import { and, eq, not, like } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { verificationDisclosures } from '../db/schema.js';
import { VERIFICATION_DATA_KEY, type DataKey, type KeyStore } from '../keys/key-store.js';
import { openClaims, sealClaims, storedKid } from './disclosure-cipher.js';
import { purgeExpiredDisclosures } from './verification-results.service.js';

export const ROTATION_BATCH_SIZE = 100;

export interface RotationReport {
  resumed: boolean;
  previousKid: string;
  newKid: string;
  purged: number;
  reencrypted: number;
  /** Values that decrypt under no key: left unchanged. */
  unreadable: number;
  batches: number;
}

export async function rotateVerificationDataKey(options: {
  db: Db;
  keyStore: Pick<KeyStore, 'beginDataKeyRotation' | 'finishDataKeyRotation' | 'findDataKey'>;
  now: () => Date;
  batchSize?: number;
  /** After each committed batch (the CLI prints progress; tests stop a run here to simulate a crash). */
  onBatch?: (done: { batch: number; reencrypted: number }) => void | Promise<void>;
}): Promise<RotationReport> {
  const { db, keyStore, now } = options;
  const batchSize = options.batchSize ?? ROTATION_BATCH_SIZE;
  const { active, next, resumed } = await keyStore.beginDataKeyRotation(VERIFICATION_DATA_KEY);
  const purged = await purgeExpiredDisclosures(db, now());

  const keys = new Map<string, DataKey | null>([
    [active.kid, active],
    [next.kid, next],
  ]);
  const keyFor = async (kid: string | null): Promise<DataKey | null> => {
    if (!kid) return null;
    if (!keys.has(kid)) keys.set(kid, await keyStore.findDataKey(VERIFICATION_DATA_KEY, kid));
    return keys.get(kid) ?? null;
  };

  let reencrypted = 0;
  let batches = 0;
  const unreadable = new Set<string>(); // session ids: skipped by later batches of this run
  for (;;) {
    const notYet = not(like(verificationDisclosures.ciphertext, `v1.${next.kid}.%`));
    const rows = (
      await db
        .select({
          sessionId: verificationDisclosures.sessionId,
          ciphertext: verificationDisclosures.ciphertext,
        })
        .from(verificationDisclosures)
        .where(notYet)
        .orderBy(verificationDisclosures.sessionId)
        .limit(batchSize + unreadable.size)
    ).filter((row) => !unreadable.has(row.sessionId));
    if (rows.length === 0) break;
    let changed = 0;
    await db.transaction(async (tx) => {
      for (const row of rows.slice(0, batchSize)) {
        const key = await keyFor(storedKid(row.ciphertext));
        let sealed: string;
        try {
          if (!key) throw new Error('no key');
          sealed = sealClaims(openClaims(row.ciphertext, row.sessionId, key), row.sessionId, next);
        } catch {
          unreadable.add(row.sessionId);
          continue;
        }
        const updated = await tx
          .update(verificationDisclosures)
          .set({ ciphertext: sealed })
          .where(
            and(
              eq(verificationDisclosures.sessionId, row.sessionId),
              eq(verificationDisclosures.ciphertext, row.ciphertext),
            ),
          )
          .returning({ sessionId: verificationDisclosures.sessionId });
        changed += updated.length;
      }
    });
    batches += 1;
    reencrypted += changed;
    await options.onBatch?.({ batch: batches, reencrypted });
  }

  await keyStore.finishDataKeyRotation(VERIFICATION_DATA_KEY);
  return {
    resumed,
    previousKid: active.kid,
    newKid: next.kid,
    purged,
    reencrypted,
    unreadable: unreadable.size,
    batches,
  };
}
