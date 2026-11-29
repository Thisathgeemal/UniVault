/**
 * Wallet issuance: OpenID4VCI 1.0, pre-authorised code flow (Decisions 010, 011, 029).
 *
 *   redeemCode()       code  → access token   (§6, single use)
 *   createNonce()      –     → c_nonce        (§7, single use)
 *   issueCredential()  token + key proof → signed SD-JWT (§8)
 *
 * Only SHA-256 hashes of codes, tokens and nonces are stored. Codes, tokens, nonces, proofs and the
 * SD-JWT are never logged. Signing is signCredential() and nothing else.
 */
import { randomBytes } from 'node:crypto';
import { sha256Hasher } from '@univault/crypto-core';
import { and, eq, exists, gt, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import {
  credentialOffers,
  credentialRecords,
  issuanceAccessTokens,
  issuanceNonces,
  issuers,
} from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { issuerIdentifier } from '../lib/issuer-identifier.js';
import { OAuthError, oauthBadRequest } from '../lib/oauth-error.js';
import {
  hashPreAuthorizedCode,
  PRE_AUTHORIZED_CODE_GRANT,
  type CredentialOffersService,
} from './credential-offers.service.js';
import { verifyJwtProof } from './credential-proof.js';
import type { CredentialsService } from './credentials.service.js';

export const ACCESS_TOKEN_TTL_SECONDS = 300;
export const NONCE_TTL_SECONDS = 300;
const SECRET_BYTES = 32; // 256 bits
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const newSecret = () => randomBytes(SECRET_BYTES).toString('base64url');
const hashSecret = (value: string) => Buffer.from(sha256Hasher(value)).toString('base64url');
const later = (at: Date, seconds: number) => new Date(at.getTime() + seconds * 1000);

/** A form parameter: RFC 6749 §3.2 treats an empty one as omitted and forbids repeating one. */
const parameter = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const tokenRequestSchema = z.object({
  grant_type: parameter,
  'pre-authorized_code': parameter,
  tx_code: parameter,
  authorization_details: parameter,
});

const credentialRequestSchema = z.object({
  credential_configuration_id: z.string().min(1).optional(),
  credential_identifier: z.unknown().optional(),
  credential_response_encryption: z.unknown().optional(),
  proofs: z.record(z.string(), z.array(z.unknown()).min(1)).optional(),
});

export const invalidToken = () =>
  new OAuthError(
    401,
    'invalid_token',
    'The access token is missing, unknown, expired or already used',
    'Bearer error="invalid_token"',
  );
const requestDenied = () =>
  oauthBadRequest('credential_request_denied', 'This credential can no longer be issued');
const invalidRequest = (description: string) => oauthBadRequest('invalid_request', description);
const invalidCredentialRequest = (description: string) =>
  oauthBadRequest('invalid_credential_request', description);

/** Log context: ids only. */
export interface IssuanceIds {
  offerId: string;
  credentialId: string;
}

export interface TokenResult extends IssuanceIds {
  response: {
    access_token: string;
    token_type: 'Bearer';
    expires_in: number;
    /** The offered credential configuration (RFC 6749 §5.1; the metadata's `scope`). */
    scope: string;
  };
}

export interface CredentialResult extends IssuanceIds {
  response: { credentials: { credential: string }[] };
}

export interface OpenId4VciService {
  redeemCode(
    issuerId: string,
    body: unknown,
    /** Told why a KNOWN code was refused (ids and status only). */
    onRejected: (ids: IssuanceIds & { reason: string }) => void,
  ): Promise<TokenResult>;
  createNonce(issuerId: string): Promise<{ c_nonce: string }>;
  issueCredential(issuerId: string, accessToken: string, body: unknown): Promise<CredentialResult>;
}

export function createOpenId4VciService(
  db: Db,
  options: {
    publicBaseUrl: string;
    offers: CredentialOffersService;
    credentials: CredentialsService;
    now: () => Date;
  },
): OpenId4VciService {
  const { now, offers, credentials } = options;

  /** Uses up a nonce of this issuer; false if it is unknown, used or expired. */
  const consumeNonce = async (issuerId: string, nonce: string, at: Date): Promise<boolean> => {
    if (!SECRET_PATTERN.test(nonce)) return false;
    const deleted = await db
      .delete(issuanceNonces)
      .where(
        and(eq(issuanceNonces.nonceHash, hashSecret(nonce)), eq(issuanceNonces.issuerId, issuerId)),
      )
      .returning({ expiresAt: issuanceNonces.expiresAt });
    return deleted[0] !== undefined && deleted[0].expiresAt > at;
  };

  /** The offer and credential of a usable access token; 401 invalid_token otherwise. */
  const findToken = async (issuerId: string, accessToken: string, at: Date) => {
    if (!SECRET_PATTERN.test(accessToken)) throw invalidToken();
    const [row] = await db
      .select({
        tokenId: issuanceAccessTokens.id,
        offerId: credentialOffers.id,
        credentialId: credentialRecords.id,
        credentialType: credentialRecords.credentialType,
      })
      .from(issuanceAccessTokens)
      .innerJoin(credentialOffers, eq(credentialOffers.id, issuanceAccessTokens.offerId))
      .innerJoin(credentialRecords, eq(credentialRecords.id, credentialOffers.credentialId))
      .where(
        and(
          eq(issuanceAccessTokens.tokenHash, hashSecret(accessToken)),
          isNull(issuanceAccessTokens.usedAt),
          gt(issuanceAccessTokens.expiresAt, at),
          eq(credentialRecords.issuerId, issuerId),
          // Cancelling or replacing the offer, revoking or reissuing also ends its token
          isNull(credentialOffers.invalidatedAt),
          isNull(credentialOffers.redeemedAt),
        ),
      );
    if (!row) throw invalidToken();
    return row;
  };

  /** The one jwt proof of a credential request for the offered configuration. */
  const readCredentialRequest = (body: unknown, offeredType: string): string => {
    const parsed = credentialRequestSchema.safeParse(body);
    if (!parsed.success) throw invalidCredentialRequest('The credential request is malformed');
    const request = parsed.data;
    const configurationId = request.credential_configuration_id;
    if (request.credential_identifier !== undefined) {
      // §8.2: no credential_identifiers were returned, so only the configuration id may be used
      throw configurationId === undefined
        ? oauthBadRequest('unknown_credential_identifier', 'No credential identifiers are used')
        : invalidCredentialRequest('credential_identifier is not supported');
    }
    if (configurationId === undefined) {
      throw invalidCredentialRequest('credential_configuration_id is required');
    }
    if (configurationId !== offeredType) {
      throw oauthBadRequest(
        'unknown_credential_configuration',
        'The credential configuration is not the one that was offered',
      );
    }
    if (request.credential_response_encryption !== undefined) {
      throw oauthBadRequest(
        'invalid_encryption_parameters',
        'Encrypted credential responses are not supported',
      );
    }
    const proofs = request.proofs;
    if (!proofs) throw oauthBadRequest('invalid_proof', 'A key proof is required');
    if (Object.keys(proofs).length !== 1) {
      throw invalidCredentialRequest('proofs must contain exactly one proof type');
    }
    if (!proofs.jwt) throw oauthBadRequest('invalid_proof', 'Only the jwt proof type is supported');
    const [proof, ...others] = proofs.jwt;
    if (others.length > 0) throw invalidCredentialRequest('Exactly one key proof is supported');
    if (typeof proof !== 'string') {
      throw invalidCredentialRequest('The credential request is malformed');
    }
    return proof;
  };

  return {
    async redeemCode(issuerId, body, onRejected) {
      const parsed = tokenRequestSchema.safeParse(body ?? {});
      if (!parsed.success) throw invalidRequest('A parameter is repeated or malformed');
      const request = parsed.data;
      const code = request['pre-authorized_code'];
      if (!request.grant_type) throw invalidRequest('grant_type is required');
      if (request.grant_type !== PRE_AUTHORIZED_CODE_GRANT) {
        throw oauthBadRequest(
          'unsupported_grant_type',
          'Only the pre-authorized code grant is supported',
        );
      }
      if (!code) throw invalidRequest('pre-authorized_code is required');
      // §6.3: a transaction code the offer did not ask for. Checked first: the code stays usable
      if (request.tx_code) throw invalidRequest('A transaction code is not expected');
      if (request.authorization_details) {
        throw invalidRequest('authorization_details is not supported');
      }

      const invalidGrant = () =>
        oauthBadRequest(
          'invalid_grant',
          'The pre-authorized code is unknown, expired or already used',
        );
      if (!SECRET_PATTERN.test(code)) throw invalidGrant();

      const at = now();
      const accessToken = newSecret();
      const redeemed = await db.transaction(async (tx) => {
        // ONE conditional UPDATE: of several requests with the same code exactly one gets the row
        const [offer] = await tx
          .update(credentialOffers)
          .set({ codeRedeemedAt: at })
          .where(
            and(
              eq(credentialOffers.preAuthorizedCodeHash, hashPreAuthorizedCode(code)),
              isNull(credentialOffers.codeRedeemedAt),
              isNull(credentialOffers.redeemedAt),
              isNull(credentialOffers.invalidatedAt),
              gt(credentialOffers.expiresAt, at),
              exists(
                tx
                  .select({ one: sql`1` })
                  .from(credentialRecords)
                  .where(
                    and(
                      eq(credentialRecords.id, credentialOffers.credentialId),
                      eq(credentialRecords.issuerId, issuerId),
                      eq(credentialRecords.status, 'pending'),
                      gt(credentialRecords.expiresAt, at),
                    ),
                  ),
              ),
            ),
          )
          .returning({ offerId: credentialOffers.id, credentialId: credentialOffers.credentialId });
        if (!offer) return null;
        await tx.insert(issuanceAccessTokens).values({
          offerId: offer.offerId,
          tokenHash: hashSecret(accessToken),
          expiresAt: later(at, ACCESS_TOKEN_TTL_SECONDS),
          createdAt: at,
        });
        const [credential] = await tx
          .select({ type: credentialRecords.credentialType })
          .from(credentialRecords)
          .where(eq(credentialRecords.id, offer.credentialId));
        return { ...offer, scope: credential!.type };
      });

      if (!redeemed) {
        // The client gets the same answer for every reason; a known code is counted and logged
        const known = await offers.findOfferByCode(code);
        if (known && known.issuerId === issuerId) {
          await db
            .update(credentialOffers)
            .set({ failedAttempts: sql`${credentialOffers.failedAttempts} + 1` })
            .where(eq(credentialOffers.id, known.offerId));
          onRejected({
            offerId: known.offerId,
            credentialId: known.credentialId,
            reason: known.status === 'active' ? 'code_already_used' : known.status,
          });
        }
        throw invalidGrant();
      }
      const { scope, ...ids } = redeemed;
      return {
        ...ids,
        response: {
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: ACCESS_TOKEN_TTL_SECONDS,
          scope,
        },
      };
    },

    async createNonce(issuerId) {
      const [issuer] = await db
        .select({ id: issuers.id })
        .from(issuers)
        .where(eq(issuers.id, issuerId));
      if (!issuer) throw new OAuthError(404, 'invalid_request', 'Unknown credential issuer');
      const at = now();
      const nonce = newSecret();
      // The endpoint is public: drop expired nonces, so the table cannot grow without limit
      await db.delete(issuanceNonces).where(lte(issuanceNonces.expiresAt, at));
      await db.insert(issuanceNonces).values({
        nonceHash: hashSecret(nonce),
        issuerId,
        expiresAt: later(at, NONCE_TTL_SECONDS),
        createdAt: at,
      });
      return { c_nonce: nonce };
    },

    async issueCredential(issuerId, accessToken, body) {
      const at = now();
      const token = await findToken(issuerId, accessToken, at);
      const proof = readCredentialRequest(body, token.credentialType);
      const { holderKey, nonce } = await verifyJwtProof(proof, {
        audience: issuerIdentifier(options.publicBaseUrl, issuerId),
        now: at,
      });
      // Used up before signing, whatever happens next (§8.3.1.2: the wallet fetches a new one)
      if (!(await consumeNonce(issuerId, nonce, at))) {
        throw oauthBadRequest('invalid_nonce', 'The c_nonce is unknown, expired or already used');
      }

      try {
        const { sdJwt } = await credentials.signCredential(token.credentialId, holderKey, {
          // Same transaction as pending → valid: all of it happens, or none
          async inTransaction(tx, { signedAt, holderKeyThumbprint }) {
            const used = await tx
              .update(issuanceAccessTokens)
              .set({ usedAt: signedAt })
              .where(
                and(
                  eq(issuanceAccessTokens.id, token.tokenId),
                  isNull(issuanceAccessTokens.usedAt),
                  gt(issuanceAccessTokens.expiresAt, signedAt),
                ),
              )
              .returning({ id: issuanceAccessTokens.id });
            const redeemed = await tx
              .update(credentialOffers)
              .set({ redeemedAt: signedAt, redeemedWalletThumbprint: holderKeyThumbprint })
              .where(
                and(
                  eq(credentialOffers.id, token.offerId),
                  isNull(credentialOffers.redeemedAt),
                  isNull(credentialOffers.invalidatedAt), // cancelled or replaced meanwhile
                ),
              )
              .returning({ id: credentialOffers.id });
            if (used.length === 0 || redeemed.length === 0) throw invalidToken();
          },
        });
        return {
          offerId: token.offerId,
          credentialId: token.credentialId,
          response: { credentials: [{ credential: sdJwt }] },
        };
      } catch (err) {
        // Revoked, superseded, already signed or expired meanwhile: final for the wallet
        if (
          err instanceof AppError &&
          ['CREDENTIAL_NOT_PENDING', 'CREDENTIAL_EXPIRED'].includes(err.code)
        ) {
          throw requestDenied();
        }
        throw err;
      }
    },
  };
}
