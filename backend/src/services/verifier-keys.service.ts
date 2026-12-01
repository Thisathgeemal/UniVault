/**
 * Signing keys of verifiers and of the platform (ES256, Decision 039): generation, rotation, publication.
 * Private keys are the key store's alone (Decision 014). As for issuers, a rotation retires the old key in one
 * transaction; unlike there, only the ACTIVE key is published: a request lives minutes, so an old key has nothing
 * left to verify, and a key that was given up must not be accepted any more.
 */
import type { EcPublicJwk } from '@univault/crypto-core/node';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { organisations, platformKeys, verifierKeys } from '../db/schema.js';
import { PLATFORM_KEY_OWNER, verifierKeyOwner, type KeyStore } from '../keys/key-store.js';
import { AppError } from '../lib/errors.js';

const PUBLIC_JWK_MEMBERS = ['kty', 'crv', 'x', 'y', 'kid', 'alg', 'use'] as const;

/** Only the public members are ever published (RFC 7517). */
export const toPublicEcJwk = (stored: Record<string, unknown>): EcPublicJwk =>
  Object.fromEntries(
    PUBLIC_JWK_MEMBERS.map((name) => [name, stored[name]]),
  ) as unknown as EcPublicJwk;

export interface GeneratedVerifierKey {
  kid: string;
  alg: 'ES256';
  createdAt: string;
  retiredKid: string | null;
}

export interface VerifierKeyInfo {
  kid: string;
  alg: string;
  status: 'active' | 'retired';
  createdAt: string;
  retiredAt: string | null;
}

export const verifierNotFound = () =>
  new AppError(404, 'VERIFIER_NOT_FOUND', 'The verifier does not exist');

export type VerifierKeysService = ReturnType<typeof createVerifierKeysService>;

export function createVerifierKeysService(db: Db, options: { keyStore: KeyStore }) {
  type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
  /** Generates a key and publishes it with `publish`, which retires the old one in the same transaction. */
  const generate = async (
    owner: string,
    publish: (
      tx: Tx,
      key: { kid: string; publicJwk: Record<string, unknown> },
    ) => Promise<string | null>,
    isPublished: (kid: string) => Promise<boolean>,
  ): Promise<GeneratedVerifierKey> => {
    const keyPair = await options.keyStore.createKeyPair('ES256');
    try {
      const retiredKid = await db.transaction((tx) =>
        publish(tx, { kid: keyPair.kid, publicJwk: { ...keyPair.publicJwk } }),
      );
      await options.keyStore.reload(owner);
      return { kid: keyPair.kid, alg: 'ES256', createdAt: keyPair.createdAt, retiredKid };
    } catch (err) {
      // Do not leave an unpublished private key on disk
      if (!(await isPublished(keyPair.kid))) await keyPair.discard();
      throw err;
    }
  };
  const retired = () => ({ status: 'retired' as const, retiredAt: new Date() });

  return {
    /** The published keys of a verifier: its active one. */
    async activeJwks(organisationId: string): Promise<{ keys: EcPublicJwk[] }> {
      const rows = await db
        .select({ publicJwk: verifierKeys.publicJwk })
        .from(verifierKeys)
        .where(
          and(eq(verifierKeys.organisationId, organisationId), eq(verifierKeys.status, 'active')),
        );
      return { keys: rows.map((row) => toPublicEcJwk(row.publicJwk)) };
    },

    async platformJwks(): Promise<{ keys: EcPublicJwk[] }> {
      const rows = await db
        .select({ publicJwk: platformKeys.publicJwk })
        .from(platformKeys)
        .where(eq(platformKeys.status, 'active'));
      return { keys: rows.map((row) => toPublicEcJwk(row.publicJwk)) };
    },

    /** For the verifier's own staff: every key, active first, newest first. No key material. */
    async list(organisationId: string): Promise<VerifierKeyInfo[]> {
      const rows = await db
        .select()
        .from(verifierKeys)
        .where(eq(verifierKeys.organisationId, organisationId))
        .orderBy(verifierKeys.status, desc(verifierKeys.createdAt));
      return rows.map((r) => ({
        kid: r.kid,
        alg: r.alg,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        retiredAt: r.retiredAt?.toISOString() ?? null,
      }));
    },

    /** A new key for a verifier; the active one is retired. */
    async generateForVerifier(organisationId: string): Promise<GeneratedVerifierKey> {
      const [organisation] = await db
        .select({ canVerify: organisations.canVerify })
        .from(organisations)
        .where(eq(organisations.id, organisationId));
      if (!organisation?.canVerify) throw verifierNotFound();
      return generate(
        verifierKeyOwner(organisationId),
        async (tx, key) => {
          const [old] = await tx
            .update(verifierKeys)
            .set(retired())
            .where(
              and(
                eq(verifierKeys.organisationId, organisationId),
                eq(verifierKeys.status, 'active'),
              ),
            )
            .returning({ kid: verifierKeys.kid });
          await tx.insert(verifierKeys).values({ ...key, organisationId });
          return old?.kid ?? null;
        },
        async (kid) =>
          (await db.select().from(verifierKeys).where(eq(verifierKeys.kid, kid))).length > 0,
      );
    },

    /** A new key for the platform (CLI only); the active one is retired. */
    async generateForPlatform(): Promise<GeneratedVerifierKey> {
      return generate(
        PLATFORM_KEY_OWNER,
        async (tx, key) => {
          const [old] = await tx
            .update(platformKeys)
            .set(retired())
            .where(eq(platformKeys.status, 'active'))
            .returning({ kid: platformKeys.kid });
          await tx.insert(platformKeys).values(key);
          return old?.kid ?? null;
        },
        async (kid) =>
          (await db.select().from(platformKeys).where(eq(platformKeys.kid, kid))).length > 0,
      );
    },

    async platformHasKey(): Promise<boolean> {
      return (
        (await db.select().from(platformKeys).where(eq(platformKeys.status, 'active'))).length > 0
      );
    },

    /** Organisations that verify and have no active key yet. */
    async verifiersWithoutActiveKey(): Promise<string[]> {
      const rows = await db
        .select({ id: organisations.id })
        .from(organisations)
        .leftJoin(
          verifierKeys,
          and(eq(verifierKeys.organisationId, organisations.id), eq(verifierKeys.status, 'active')),
        )
        .where(and(eq(organisations.canVerify, true), isNull(verifierKeys.kid)))
        .orderBy(organisations.id);
      return rows.map((row) => row.id);
    },
  };
}
