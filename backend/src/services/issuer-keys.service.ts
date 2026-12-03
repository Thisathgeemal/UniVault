/**
 * Issuer signing keys: generation, rotation and public-key publication.
 *
 * - Private keys are created and stored by the key store (src/keys/key-store.ts, the only
 *   code that touches them): encrypted with ISSUER_KEY_PASSPHRASE in ISSUER_KEYS_DIR
 *   (git-ignored). In env mode (ISSUER_KEYS_BUNDLE) keys cannot be generated here: 409.
 *   Private keys never enter the database or an API response.
 * - Public keys go into the issuer_keys table and are published as a
 *   JSON Web Key Set (JWKS) at GET /api/v1/issuers/:issuerId/keys.
 * - Rotation retires the current key instead of deleting it: credentials
 *   signed with the old key must keep verifying until they expire.
 */
import type { IssuerPublicJwk } from '@univault/crypto-core/node';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import type { KeyStore } from '../keys/key-store.js';
import { issuerKeys, issuers } from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { issuerJwksUri, issuerJwtVcMetadataUri } from '../lib/issuer-identifier.js';

/** Only these members are ever published (RFC 7517) – never private key material. */
const PUBLIC_JWK_MEMBERS = ['kty', 'kid', 'use', 'alg', 'n', 'e'] as const;

export interface PublicJwks {
  keys: IssuerPublicJwk[];
}

export interface GeneratedKeyInfo {
  issuerId: string;
  kid: string;
  alg: 'RS256';
  createdAt: string;
  /** The previously active key, now retired (if there was one). */
  retiredKid: string | null;
}

/** A signing key as the issuer's administrators see it: no key material, not even the public part. */
export interface SigningKeyInfo {
  kid: string;
  alg: string;
  status: 'active' | 'retired';
  createdAt: string;
  retiredAt: string | null;
  /** Marked compromised (Decision 058): left out of the published key set; its credentials are refused. */
  compromisedAt: string | null;
}

export interface SigningKeyList {
  issuerId: string;
  /** The published key set: every key below, the retired ones too, except a compromised one. */
  jwksUri: string;
  metadataUri: string;
  keys: SigningKeyInfo[];
}

export interface IssuerSummary {
  id: string;
  name: string;
  type: 'employer' | 'bank';
  jwksUri: string;
}

export interface IssuerKeysService {
  listIssuers(): Promise<IssuerSummary[]>;
  getPublicJwks(issuerId: string): Promise<PublicJwks>;
  /** Active key first, then retired keys, newest first; empty before the first key. */
  listSigningKeys(issuerId: string): Promise<SigningKeyList>;
  generateKey(issuerId: string): Promise<GeneratedKeyInfo>;
  /** Issuers that have no active signing key yet. */
  issuersWithoutActiveKey(): Promise<string[]>;
  /**
   * npm run keys:compromise (Decision 058): a RETIRED key is never trusted again. Refuses an active key (rotate first)
   * and an unknown one; marking twice keeps the first time.
   */
  markCompromised(
    issuerId: string,
    kid: string,
    at: Date,
  ): Promise<'compromised' | 'already' | 'active' | 'unknown'>;
}

export function issuerNotFound(issuerId: string): AppError {
  return new AppError(404, 'ISSUER_NOT_FOUND', `Issuer "${issuerId}" does not exist`);
}

export function toPublicJwk(stored: Record<string, unknown>): IssuerPublicJwk {
  const jwk = Object.fromEntries(
    PUBLIC_JWK_MEMBERS.filter((m) => stored[m] !== undefined).map((m) => [m, stored[m]]),
  );
  return jwk as unknown as IssuerPublicJwk;
}

export function createIssuerKeysService(
  db: Db,
  options: { keyStore: KeyStore; publicBaseUrl: string },
): IssuerKeysService {
  const isPublished = async (kid: string) =>
    (await db.select({ kid: issuerKeys.kid }).from(issuerKeys).where(eq(issuerKeys.kid, kid)))
      .length > 0;
  const issuerExists = async (issuerId: string) =>
    (await db.select({ id: issuers.id }).from(issuers).where(eq(issuers.id, issuerId))).length > 0;

  // Active key first, then retired keys newest first (still needed for older credentials)
  const keysOf = (issuerId: string) =>
    db
      .select()
      .from(issuerKeys)
      .where(eq(issuerKeys.issuerId, issuerId))
      .orderBy(
        sql`case when ${issuerKeys.status} = 'active' then 0 else 1 end`,
        desc(issuerKeys.createdAt),
      );

  return {
    async listIssuers() {
      const rows = await db.select().from(issuers).orderBy(asc(issuers.id));
      return rows.map((i) => ({
        id: i.id,
        name: i.name,
        type: i.issuerType,
        jwksUri: issuerJwksUri(options.publicBaseUrl, i.id),
      }));
    },

    async getPublicJwks(issuerId) {
      if (!(await issuerExists(issuerId))) throw issuerNotFound(issuerId);
      const rows = await keysOf(issuerId);
      if (rows.length === 0) {
        throw new AppError(
          404,
          'ISSUER_KEYS_NOT_FOUND',
          `Issuer "${issuerId}" has not published a signing key yet`,
        );
      }
      // a compromised key is not published: wallets and verifiers that read the JWKS stop trusting it
      return {
        keys: rows.filter((r) => r.compromisedAt === null).map((r) => toPublicJwk(r.publicJwk)),
      };
    },

    async listSigningKeys(issuerId) {
      if (!(await issuerExists(issuerId))) throw issuerNotFound(issuerId);
      const rows = await keysOf(issuerId);
      return {
        issuerId,
        jwksUri: issuerJwksUri(options.publicBaseUrl, issuerId),
        metadataUri: issuerJwtVcMetadataUri(options.publicBaseUrl, issuerId),
        keys: rows.map((r) => ({
          kid: r.kid,
          alg: r.alg,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
          retiredAt: r.retiredAt?.toISOString() ?? null,
          compromisedAt: r.compromisedAt?.toISOString() ?? null,
        })),
      };
    },

    async generateKey(issuerId) {
      if (!(await issuerExists(issuerId))) throw issuerNotFound(issuerId);

      // 1. The key store creates the key pair and stores the encrypted private key
      //    (409 in env mode, 503 without a passphrase)
      const keyPair = await options.keyStore.createKeyPair('RS256');

      // 2. Retire the current key and publish the new one – in one transaction,
      //    so there is never a moment with zero or two active keys
      try {
        const retiredKid = await db.transaction(async (tx) => {
          const retired = await tx
            .update(issuerKeys)
            .set({ status: 'retired', retiredAt: new Date() })
            .where(and(eq(issuerKeys.issuerId, issuerId), eq(issuerKeys.status, 'active')))
            .returning({ kid: issuerKeys.kid });
          await tx.insert(issuerKeys).values({
            kid: keyPair.kid,
            issuerId,
            alg: 'RS256',
            publicJwk: { ...keyPair.publicJwk },
            status: 'active',
          });
          return retired[0]?.kid ?? null;
        });
        // 3. Clear the issuer's cached key and load (and check) the new one
        await options.keyStore.reload(issuerId);
        return {
          issuerId,
          kid: keyPair.kid,
          alg: 'RS256',
          createdAt: keyPair.createdAt,
          retiredKid,
        };
      } catch (err) {
        // Do not leave an unpublished private key on disk
        if (!(await isPublished(keyPair.kid))) await keyPair.discard();
        throw err;
      }
    },

    async markCompromised(issuerId, kid, at) {
      const [key] = await db
        .select({ status: issuerKeys.status, compromisedAt: issuerKeys.compromisedAt })
        .from(issuerKeys)
        .where(and(eq(issuerKeys.issuerId, issuerId), eq(issuerKeys.kid, kid)));
      if (!key) return 'unknown';
      if (key.status === 'active') return 'active';
      if (key.compromisedAt) return 'already';
      const marked = await db
        .update(issuerKeys)
        .set({ compromisedAt: at })
        .where(
          and(
            eq(issuerKeys.issuerId, issuerId),
            eq(issuerKeys.kid, kid),
            eq(issuerKeys.status, 'retired'),
            isNull(issuerKeys.compromisedAt),
          ),
        )
        .returning({ kid: issuerKeys.kid });
      return marked.length === 1 ? 'compromised' : 'already';
    },

    async issuersWithoutActiveKey() {
      const rows = (await db.execute(sql`
        select i.id from issuers i
        where not exists (select 1 from issuer_keys k where k.issuer_id = i.id and k.status = 'active')
        order by i.id
      `)) as unknown as { rows: { id: string }[] };
      return rows.rows.map((r) => r.id);
    },
  };
}
