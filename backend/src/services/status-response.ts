/**
 * The signed answer of the wallets' batch status request (Decision 033, docs/api/status-api.md).
 * The issuer states what it knows about the ids it was asked for, signed with its active key, so
 * a wallet does not have to trust the connection or whoever serves the answer.
 */
import { createJwt } from '@univault/crypto-core/node';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { issuers } from '../db/schema.js';
import type { KeyStore } from '../keys/key-store.js';
import { issuerIdentifier } from '../lib/issuer-identifier.js';
import type { CredentialStatusService } from './credential-status.js';
import { issuerNotFound } from './issuer-keys.service.js';

/**
 * `typ` of the answer (RFC 8725 §3.11). UniVault's own, not registered: no registered type means
 * this (`statuslist+jwt` is a bit list of one status per credential of an issuer).
 */
export const STATUS_RESPONSE_TYP = 'univault-status+jwt';
/** The registered media type of any JWT (RFC 7519 §10.3.1). */
export const STATUS_RESPONSE_MEDIA_TYPE = 'application/jwt';
export const STATUS_RESPONSE_LIFETIME_SECONDS = 300;

export type StatusResponseService = ReturnType<typeof createStatusResponseService>;

export function createStatusResponseService(
  db: Pick<Db, 'select'>,
  options: {
    status: CredentialStatusService;
    keyStore: KeyStore;
    publicBaseUrl: string;
    now: () => Date;
  },
) {
  return {
    /** A compact JWS. Throws 404 ISSUER_NOT_FOUND, or KeyStoreError (503) without a usable key. */
    async create(
      issuerId: string,
      credentialIds: readonly string[],
      /** The wallet's own, returned so that it knows the answer is to this request. */
      nonce: string,
    ): Promise<string> {
      const [issuer] = await db
        .select({ id: issuers.id })
        .from(issuers)
        .where(eq(issuers.id, issuerId));
      if (!issuer) throw issuerNotFound(issuerId);
      const key = await options.keyStore.getSigningKey(issuer.id);
      // Before the query: the answer is never claimed to be newer than it is
      const at = options.now();
      const statuses = await options.status.lookupMany(issuer.id, credentialIds, at);
      const iat = Math.floor(at.getTime() / 1000);
      return createJwt(
        {
          iss: issuerIdentifier(options.publicBaseUrl, issuer.id),
          iat,
          exp: iat + STATUS_RESPONSE_LIFETIME_SECONDS,
          nonce,
          statuses,
        },
        STATUS_RESPONSE_TYP,
        key,
      );
    },
  };
}
