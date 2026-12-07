/**
 * Credential status (FR-BAK-01, Decision 013).
 *
 * effectiveStatus() is the ONE place that decides what a credential's status means at a
 * given moment. It is used by the public status endpoints (GET /api/v1/status/:id for verifiers and
 * POST <issuer>/status for wallets, both through publicStatus()) and by
 * the issuer portal's credential metadata (GET /credentials, GET /credentials/:id), so the
 * two can never disagree.
 *
 * 'expired' is computed, never stored: the database keeps the stored status ('valid') and
 * expires_at, and nothing writes 'expired'.
 */
import { and, eq, gt, inArray, lte, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { credentialRecords } from '../db/schema.js';
import { AppError } from '../lib/errors.js';

/** Statuses stored in credential_records.status. */
export type CredentialStatus = 'pending' | 'valid' | 'revoked' | 'superseded';

/** The stored status, or 'expired' for a valid credential whose expiry has passed. */
export type EffectiveStatus = CredentialStatus | 'expired';

export const EFFECTIVE_STATUSES = ['pending', 'valid', 'revoked', 'superseded', 'expired'] as const;

/**
 * Pure: the status of a credential at `now`.
 *
 * Precedence: revoked > superseded > expired > valid. A credential is expired when
 * now >= expiresAt (the expiry instant itself is already expired, matching the JWT `exp`
 * rule). 'pending' stays 'pending': it was never issued to a wallet, so it has no public
 * status (the status endpoint answers 404 for it).
 */
export function effectiveStatus(
  record: { status: CredentialStatus; expiresAt: Date },
  now: Date,
): EffectiveStatus {
  if (record.status === 'revoked' || record.status === 'superseded') return record.status;
  if (record.status === 'pending') return 'pending';
  return now.getTime() >= record.expiresAt.getTime() ? 'expired' : 'valid';
}

/**
 * SQL twin of effectiveStatus() at `now`: the same precedence and the same inclusive boundary
 * (expired when expires_at <= now). Used by the credential list filter
 * (GET /credentials?effectiveStatus=…) and the dashboard counts, so the three can never
 * disagree. revoked / superseded / pending are stored statuses and match themselves.
 */
export function effectiveStatusCondition(status: EffectiveStatus, now: Date): SQL {
  const valid = eq(credentialRecords.status, 'valid');
  if (status === 'expired') return and(valid, lte(credentialRecords.expiresAt, now))!;
  if (status === 'valid') return and(valid, gt(credentialRecords.expiresAt, now))!;
  return eq(credentialRecords.status, status);
}

/** The public status response. Exactly these four keys; nothing else is ever returned. */
export interface PublicCredentialStatus {
  credentialId: string;
  status: Exclude<EffectiveStatus, 'pending'>;
  expiresAt: string;
  checkedAt: string;
}

/** One entry of the wallets' batch answer: exactly these two keys. */
export interface BatchCredentialStatus {
  credentialId: string;
  status: PublicCredentialStatus['status'] | 'unknown';
}

export interface CredentialStatusService {
  /**
   * Public status of a SIGNED credential (issued_at set). Unknown ids and credentials that were
   * never signed – pending, or revoked while pending – get the same 404.
   */
  lookup(credentialId: string): Promise<PublicCredentialStatus>;
  /**
   * Statuses of credentials of ONE issuer at `at`, in the order asked for. Ids that do not exist,
   * belong to another issuer or were never signed are all 'unknown'.
   */
  lookupMany(
    issuerId: string,
    credentialIds: readonly string[],
    at: Date,
  ): Promise<BatchCredentialStatus[]>;
  /**
   * The verifier's INTERNAL lookup of one credential (verifyPresentationForSession(), Decision 061): the same rule as lookupMany(),
   * plus when the issuer last changed the status (issued, revoked or replaced; the expiry for an expired one), if known.
   * One SELECT: nothing is written, logged or published, so the issuer cannot see that a verification happened.
   */
  lookupForVerification(
    issuerId: string,
    credentialId: string,
    at: Date,
  ): Promise<{ status: BatchCredentialStatus['status']; statusUpdatedAt: Date | null }>;
}

/**
 * THE public status of a record, used by both public endpoints; null when it has none.
 *
 * Visibility rule: only a credential that was signed (issued_at, set by signCredential at
 * redemption) ever reached a wallet, so only it has a public status. A credential revoked while
 * pending is 'revoked' for the issuer (effectiveStatus is unchanged) but hidden here.
 */
function publicStatus(
  record: { status: CredentialStatus; expiresAt: Date; issuedAt: Date | null } | undefined,
  at: Date,
): PublicCredentialStatus['status'] | null {
  if (!record || record.issuedAt === null) return null;
  const status = effectiveStatus(record, at);
  return status === 'pending' ? null : status;
}

/** One error object shape for "unknown" and "never signed", so they cannot be told apart. */
export const credentialStatusNotFound = () =>
  new AppError(404, 'CREDENTIAL_STATUS_NOT_FOUND', 'No status is available for this credential');

export function createCredentialStatusService(
  db: Pick<Db, 'select'>,
  options: { now?: () => Date } = {},
): CredentialStatusService {
  const now = options.now ?? (() => new Date());
  return {
    async lookup(credentialId) {
      // One indexed primary-key query for every request, whatever the outcome: unknown and
      // never-signed credentials follow the same path and throw the same error
      const [row] = await db
        .select({
          status: credentialRecords.status,
          expiresAt: credentialRecords.expiresAt,
          issuedAt: credentialRecords.issuedAt,
        })
        .from(credentialRecords)
        .where(eq(credentialRecords.id, credentialId));
      const checkedAt = now();
      const status = publicStatus(row, checkedAt);
      if (!row || !status) throw credentialStatusNotFound();
      return {
        credentialId,
        status,
        expiresAt: row.expiresAt.toISOString(),
        checkedAt: checkedAt.toISOString(),
      };
    },

    async lookupMany(issuerId, credentialIds, at) {
      // One query for the whole request, whatever the ids are; then one rule for every id
      const rows = await db
        .select({
          id: credentialRecords.id,
          status: credentialRecords.status,
          expiresAt: credentialRecords.expiresAt,
          issuedAt: credentialRecords.issuedAt,
        })
        .from(credentialRecords)
        .where(
          and(
            eq(credentialRecords.issuerId, issuerId),
            inArray(credentialRecords.id, [...credentialIds]),
          ),
        );
      const byId = new Map(rows.map((row) => [row.id, row]));
      return credentialIds.map((credentialId) => ({
        credentialId,
        // the database returns UUIDs in lower case, whatever case was asked for
        status: publicStatus(byId.get(credentialId.toLowerCase()), at) ?? 'unknown',
      }));
    },

    async lookupForVerification(issuerId, credentialId, at) {
      const [row] = await db
        .select({
          status: credentialRecords.status,
          expiresAt: credentialRecords.expiresAt,
          issuedAt: credentialRecords.issuedAt,
          revokedAt: credentialRecords.revokedAt,
          supersededAt: credentialRecords.supersededAt,
        })
        .from(credentialRecords)
        .where(
          and(
            eq(credentialRecords.issuerId, issuerId),
            eq(credentialRecords.id, credentialId.toLowerCase()),
          ),
        );
      const status = publicStatus(row, at);
      if (!row || !status) return { status: 'unknown', statusUpdatedAt: null };
      const updatedAt = {
        valid: row.issuedAt,
        revoked: row.revokedAt,
        superseded: row.supersededAt,
        expired: row.expiresAt,
      }[status];
      return { status, statusUpdatedAt: updatedAt ?? null };
    },
  };
}
