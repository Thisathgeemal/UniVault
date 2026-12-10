/**
 * Credential activity counts (Decision 071, migration 0026, docs/security/credential-activity.md): how often ONE credential
 * was presented, and to how many verifiers, in the last hour, without the platform keeping anything that identifies the
 * credential beyond a day.
 *
 * - activity hash = HMAC-SHA256(dayKey, '<issuer id>|<jti>'). The jti is the credential's status reference (the id the
 *   status lookup asks the issuer about, lookupStatus(issuerId, jti)): stable for one credential, new with a reissue.
 *   It is taken ONLY from a presentation whose issuer signature AND integrity passed, so a forged presentation cannot
 *   add to (or read) another credential's counts.
 * - dayKey = HKDF-SHA256(the key store data key 'credential-activity', salt = none, info = label + UTC date), 32 bytes:
 *   the same credential gives an unrelated hash the next day, and the day keys are never stored.
 * - Rows: hash, verifier organisation, time. Nothing else (no jti, cnf thumbprint, session, claim). Deleted after 24 hours
 *   (purgeCredentialActivity(): the purge scheduler, at start-up and in every record() call). NEVER exported, never
 *   returned by an API, never copied into verification_events: only the two counts are.
 * - Counts (both include the presentation being recorded, like every context window of the AI contract, which ends at
 *   the event inclusive): credential_verifications_1h = rows of this credential in (at − 1 h, at], credential_distinct_
 *   verifiers_1h = distinct organisations among them. The window looks up the hash under today's AND yesterday's key,
 *   so it does not break at 00:00 UTC (05:30 Colombo).
 *
 * Fails open: without the data key (or for a presentation whose credential was not identified) the counts are null and
 * nothing is stored; a verification never fails because of it.
 */
import { createHmac, hkdfSync, type KeyObject } from 'node:crypto';
import { and, countDistinct, count, gt, inArray, lt, lte } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { credentialActivity } from '../db/schema.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Executor = Db | Tx;

/** The key store data key whose day keys make activity hashes. */
export const CREDENTIAL_ACTIVITY_DATA_KEY = 'credential-activity';
/** How long a row lives. */
export const CREDENTIAL_ACTIVITY_RETENTION_MS = 24 * 3600_000;
/** The counting window. */
export const CREDENTIAL_ACTIVITY_WINDOW_MS = 3600_000;
const DAY_MS = 86_400_000;
const HKDF_INFO = 'univault-credential-activity|v1|';

export interface CredentialCounts {
  credentialVerifications1h: number;
  credentialDistinctVerifiers1h: number;
}

/** The UTC day of an instant (YYYY-MM-DD): the period of one day key. */
export const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

/** The day key of `day` (HKDF-SHA256 of the master key, info = label + date). */
export function dayKeyOf(master: KeyObject, day: string): Buffer {
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), `${HKDF_INFO}${day}`, 32));
}

/** The activity hash of a credential reference under one day key (64 hex). */
export const activityHashOf = (dayKey: Buffer, credentialRef: string): string =>
  createHmac('sha256', dayKey).update(credentialRef).digest('hex');

/** `<issuer id>|<jti>`: the reference a credential is hashed by. */
export const credentialRefOf = (issuerId: string, jti: string): string => `${issuerId}|${jti}`;

/** Deletes the rows older than 24 hours before `now`. Returns how many. */
export async function purgeCredentialActivity(db: Executor, now: Date): Promise<number> {
  const deleted = await db
    .delete(credentialActivity)
    .where(
      lt(credentialActivity.occurredAt, new Date(now.getTime() - CREDENTIAL_ACTIVITY_RETENTION_MS)),
    )
    .returning({ id: credentialActivity.id });
  return deleted.length;
}

export type CredentialActivity = ReturnType<typeof createCredentialActivity>;

export function createCredentialActivity(masterKey: () => Promise<{ key: KeyObject }>) {
  const days = new Map<string, Buffer>();
  const dayKey = async (day: string): Promise<Buffer> => {
    let key = days.get(day);
    if (!key) {
      key = dayKeyOf((await masterKey()).key, day);
      // only today's and yesterday's are ever needed
      if (days.size >= 4) days.clear();
      days.set(day, key);
    }
    return key;
  };

  return {
    /**
     * The hashes `credentialRef` has today and yesterday (UTC), today's first; null without a key (never throws).
     * Computed BEFORE the transaction (the data key may be read from a file the first time).
     */
    async hashes(credentialRef: string, at: Date): Promise<[string, string] | null> {
      try {
        const today = utcDay(at);
        const yesterday = utcDay(new Date(at.getTime() - DAY_MS));
        return [
          activityHashOf(await dayKey(today), credentialRef),
          activityHashOf(await dayKey(yesterday), credentialRef),
        ];
      } catch {
        return null;
      }
    },

    /**
     * In the caller's transaction: purges rows past 24 hours, stores this presentation (today's hash) and returns the
     * counts of the last hour, this presentation included.
     */
    async record(
      tx: Tx,
      hashes: readonly [string, string],
      orgId: string,
      at: Date,
    ): Promise<CredentialCounts> {
      await purgeCredentialActivity(tx, at);
      await tx
        .insert(credentialActivity)
        .values({ activityHash: hashes[0], orgId, occurredAt: at });
      const [row] = await tx
        .select({
          verifications: count(),
          verifiers: countDistinct(credentialActivity.orgId),
        })
        .from(credentialActivity)
        .where(
          and(
            inArray(credentialActivity.activityHash, [...hashes]),
            gt(
              credentialActivity.occurredAt,
              new Date(at.getTime() - CREDENTIAL_ACTIVITY_WINDOW_MS),
            ),
            lte(credentialActivity.occurredAt, at),
          ),
        );
      return {
        credentialVerifications1h: Number(row!.verifications),
        credentialDistinctVerifiers1h: Number(row!.verifiers),
      };
    },
  };
}
