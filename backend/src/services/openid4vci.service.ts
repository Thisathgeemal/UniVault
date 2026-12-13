/**
 * Wallet issuance: OpenID4VCI 1.0, pre-authorised code flow (Decisions 010, 011, 029).
 *
 *   redeemCode()       code + DPoP proof → access token bound to its key (§6, single use)
 *   createNonce()      –                 → c_nonce and a DPoP nonce      (§7)
 *   issueCredential()  token + DPoP proof + key proof, all of ONE key → signed SD-JWT (§8); again with
 *                      the same token and key: the same credential signed again (Decision 032)
 *
 * DPoP: RFC 9449, Decision 031. Only SHA-256 hashes of codes, tokens, nonces and used proofs are stored.
 * Codes, tokens, nonces, proofs and the SD-JWT are never logged. Signing is signCredential() and
 * redeliver() (credentials.service.ts) and nothing else.
 */
import { randomBytes } from 'node:crypto';
import { computeEcJwkThumbprint } from '@univault/crypto-core';
import { and, eq, exists, gt, isNull, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import {
  credentialOffers,
  credentialRecords,
  issuanceAccessTokens,
  issuanceDpopNonces,
  issuanceDpopProofs,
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
import {
  isHolderKeyDeactivated,
  type CredentialsService,
  type Executor,
  type HolderPublicJwk,
} from './credentials.service.js';
import {
  DPOP_ALG,
  DpopProofError,
  hashBase64Url,
  verifyDpopProof,
  type CheckedDpopProof,
} from './dpop-proof.js';

export const ACCESS_TOKEN_TTL_SECONDS = 300;
export const NONCE_TTL_SECONDS = 300;
export const DPOP_NONCE_TTL_SECONDS = 300;
/** How often the credential is delivered with one access token (migration 0011). */
export const MAX_DELIVERIES = 3;
const SECRET_BYTES = 32; // 256 bits
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const newSecret = () => randomBytes(SECRET_BYTES).toString('base64url');
const hashSecret = hashBase64Url;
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

/** RFC 9449 §7.1: the challenge of the credential endpoint. */
export const dpopChallenge = (error?: string, description?: string) =>
  'DPoP ' +
  [
    ...(error ? [`error="${error}"`] : []),
    ...(description ? [`error_description="${description}"`] : []),
    `algs="${DPOP_ALG}"`,
  ].join(', ');
const refusedToken = (description: string) =>
  new OAuthError(401, 'invalid_token', description, dpopChallenge('invalid_token', description));
export const invalidToken = () =>
  refusedToken('The access token is missing, unknown, expired or already used');
/** RFC 9449 §7.2: a DPoP-bound token must not be accepted as a bearer token. */
export const bearerRefused = () =>
  refusedToken('The access token is DPoP-bound: use the DPoP scheme with a DPoP proof');
const requestDenied = () =>
  oauthBadRequest('credential_request_denied', 'This credential can no longer be issued');
const invalidRequest = (description: string) => oauthBadRequest('invalid_request', description);
const invalidCredentialRequest = (description: string) =>
  oauthBadRequest('invalid_credential_request', description);
/** A key deactivated by a recovery case (Decision 086): the wallet must make a new key and start again. */
export const deactivatedKeyProof = () =>
  oauthBadRequest('invalid_proof', 'This key was deactivated: the wallet must use a new key');

/** Log context: ids only. */
export interface IssuanceIds {
  offerId: string;
  credentialId: string;
}

export interface TokenResult extends IssuanceIds {
  response: {
    access_token: string;
    token_type: 'DPoP';
    expires_in: number;
    /** The offered credential configuration (RFC 6749 §5.1; the metadata's `scope`). */
    scope: string;
  };
}

export interface CredentialResult extends IssuanceIds {
  /** 1 = the first delivery. */
  delivery: number;
  response: { credentials: { credential: string }[] };
}

export interface OpenId4VciService {
  redeemCode(
    issuerId: string,
    /** The DPoP header. */
    dpop: string | undefined,
    body: unknown,
    /** Told why a KNOWN code was refused (ids and status only). */
    onRejected: (ids: IssuanceIds & { reason: string }) => void,
  ): Promise<TokenResult>;
  createNonce(issuerId: string): Promise<{ response: { c_nonce: string }; dpopNonce: string }>;
  issueCredential(
    issuerId: string,
    accessToken: string,
    /** The DPoP header. */
    dpop: string | undefined,
    body: unknown,
  ): Promise<CredentialResult>;
}

export function createOpenId4VciService(
  db: Db,
  options: {
    publicBaseUrl: string;
    offers: CredentialOffersService;
    credentials: CredentialsService;
    now: () => Date;
    /**
     * Inside the transaction of the FIRST delivery (pending → valid): the recovery service records a redeemed
     * replacement and completes its case (Decision 085). It throws only to undo the delivery.
     */
    onFirstDelivery?: (tx: Executor, credentialId: string, at: Date) => Promise<void>;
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

  /** A new DPoP nonce of this issuer (null: there is no such issuer). Also drops expired ones. */
  const createDpopNonce = async (issuerId: string, at: Date): Promise<string | null> => {
    const [issuer] = await db
      .select({ id: issuers.id })
      .from(issuers)
      .where(eq(issuers.id, issuerId));
    if (!issuer) return null;
    const nonce = newSecret();
    await db.delete(issuanceDpopNonces).where(lte(issuanceDpopNonces.expiresAt, at));
    await db.insert(issuanceDpopNonces).values({
      nonceHash: hashSecret(nonce),
      issuerId,
      expiresAt: later(at, DPOP_NONCE_TTL_SECONDS),
      createdAt: at,
    });
    return nonce;
  };

  const knowsDpopNonce = async (issuerId: string, nonce: string | undefined, at: Date) => {
    if (nonce === undefined || !SECRET_PATTERN.test(nonce)) return false;
    const [row] = await db
      .select({ hash: issuanceDpopNonces.nonceHash })
      .from(issuanceDpopNonces)
      .where(
        and(
          eq(issuanceDpopNonces.nonceHash, hashSecret(nonce)),
          eq(issuanceDpopNonces.issuerId, issuerId),
          gt(issuanceDpopNonces.expiresAt, at),
        ),
      );
    return row !== undefined;
  };

  /** Marks a proof as used; false if it was used before (RFC 9449 §11.1). One atomic statement. */
  const consumeDpopProof = async (proof: CheckedDpopProof, at: Date): Promise<boolean> => {
    await db.delete(issuanceDpopProofs).where(lte(issuanceDpopProofs.expiresAt, at));
    const inserted = await db
      .insert(issuanceDpopProofs)
      .values({
        proofHash: proof.proofHash,
        expiresAt: later(proof.acceptedUntil, 1), // accepted at its last instant, too
        createdAt: at,
      })
      .onConflictDoNothing()
      .returning({ hash: issuanceDpopProofs.proofHash });
    return inserted.length === 1;
  };

  /**
   * Accepts the DPoP proof of one request, once: checks, the token's key, the server's nonce, replay. The
   * last two write, so they come after everything that an anonymous caller can fail. Errors as the
   * endpoint needs them: 400 at the token endpoint (RFC 9449 §5, §8), 401 with a challenge at the
   * credential endpoint (§7.1, §9).
   */
  const acceptDpop = async (
    issuerId: string,
    header: string | undefined,
    at: Date,
    request:
      | { endpoint: 'token' }
      | { endpoint: 'credential'; accessToken: string; boundTo: string | null },
  ): Promise<CheckedDpopProof> => {
    const protectedResource = request.endpoint === 'credential';
    const refused = (error: string, description: string, nonce?: string) =>
      new OAuthError(
        protectedResource ? 401 : 400,
        error,
        description,
        protectedResource ? dpopChallenge(error, description) : undefined,
        nonce,
      );
    let proof: CheckedDpopProof;
    try {
      proof = await verifyDpopProof(header, {
        uri: `${issuerIdentifier(options.publicBaseUrl, issuerId)}/${request.endpoint}`,
        now: at,
        ...(protectedResource ? { accessToken: request.accessToken } : {}),
      });
    } catch (err) {
      if (!(err instanceof DpopProofError)) throw err;
      throw refused('invalid_dpop_proof', err.message);
    }
    if (protectedResource && proof.jkt !== request.boundTo) {
      throw refusedToken('The access token is bound to another key');
    }
    if (!(await knowsDpopNonce(issuerId, proof.nonce, at))) {
      const nonce = await createDpopNonce(issuerId, at);
      if (nonce === null) throw refused('invalid_request', 'Unknown credential issuer');
      throw refused('use_dpop_nonce', 'The DPoP proof must have the nonce of DPoP-Nonce', nonce);
    }
    if (!(await consumeDpopProof(proof, at))) {
      throw refused('invalid_dpop_proof', 'The DPoP proof was already used');
    }
    return proof;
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
        dpopJkt: issuanceAccessTokens.dpopJkt,
        deliveries: issuanceAccessTokens.deliveries,
      })
      .from(issuanceAccessTokens)
      .innerJoin(credentialOffers, eq(credentialOffers.id, issuanceAccessTokens.offerId))
      .innerJoin(credentialRecords, eq(credentialRecords.id, credentialOffers.credentialId))
      .where(
        and(
          eq(issuanceAccessTokens.tokenHash, hashSecret(accessToken)),
          lt(issuanceAccessTokens.deliveries, MAX_DELIVERIES),
          gt(issuanceAccessTokens.expiresAt, at),
          eq(credentialRecords.issuerId, issuerId),
          // Cancelling or replacing the offer, revoking or reissuing also ends its token
          isNull(credentialOffers.invalidatedAt),
          // Redeemed exactly when the credential was delivered with this token
          sql`(${credentialOffers.redeemedAt} is null) = (${issuanceAccessTokens.deliveries} = 0)`,
        ),
      );
    if (!row) throw invalidToken();
    return row;
  };

  type UsableToken = Awaited<ReturnType<typeof findToken>>;

  /** The first delivery: signs, and in the same transaction uses the token and redeems the offer. */
  const deliver = async (token: UsableToken, holderKey: HolderPublicJwk) => {
    try {
      const { sdJwt } = await credentials.signCredential(token.credentialId, holderKey, {
        // Same transaction as pending → valid: all of it happens, or none
        async inTransaction(tx, { signedAt, holderKeyThumbprint }) {
          const used = await tx
            .update(issuanceAccessTokens)
            .set({ usedAt: signedAt, deliveries: 1 })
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
          await options.onFirstDelivery?.(tx, token.credentialId, signedAt);
        },
      });
      return sdJwt;
    } catch (err) {
      if (err instanceof AppError && err.code === 'CREDENTIAL_NOT_PENDING') return null;
      throw err;
    }
  };

  /** A further delivery, counted by ONE conditional UPDATE: never more than MAX_DELIVERIES. */
  const redeliver = async (
    token: UsableToken,
    holderKey: HolderPublicJwk,
  ): Promise<[sdJwt: string, delivery: number]> => {
    let delivery = 0;
    const { sdJwt } = await credentials.redeliver(token.credentialId, holderKey, {
      async inTransaction(tx, { deliveredAt }) {
        const [counted] = await tx
          .update(issuanceAccessTokens)
          .set({ deliveries: sql`${issuanceAccessTokens.deliveries} + 1` })
          .where(
            and(
              eq(issuanceAccessTokens.id, token.tokenId),
              gt(issuanceAccessTokens.deliveries, 0),
              lt(issuanceAccessTokens.deliveries, MAX_DELIVERIES),
              gt(issuanceAccessTokens.expiresAt, deliveredAt),
            ),
          )
          .returning({ deliveries: issuanceAccessTokens.deliveries });
        if (!counted) throw invalidToken();
        delivery = counted.deliveries;
      },
    });
    return [sdJwt, delivery];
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
    async redeemCode(issuerId, dpop, body, onRejected) {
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
      // Before the code is looked at: a request without a valid proof leaves it usable
      const { jkt } = await acceptDpop(issuerId, dpop, at, { endpoint: 'token' });
      // The token's key becomes the credential's key: a deactivated one (Decision 086) must not use up the code
      if (await isHolderKeyDeactivated(db, jkt)) {
        throw oauthBadRequest(
          'invalid_dpop_proof',
          'This key was deactivated: the wallet must use a new key',
        );
      }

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
          dpopJkt: jkt,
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
          token_type: 'DPoP',
          expires_in: ACCESS_TOKEN_TTL_SECONDS,
          scope,
        },
      };
    },

    async createNonce(issuerId) {
      const at = now();
      // §7.2: the DPoP nonce comes along, which saves the wallet a round trip
      const dpopNonce = await createDpopNonce(issuerId, at);
      if (!dpopNonce) throw new OAuthError(404, 'invalid_request', 'Unknown credential issuer');
      const nonce = newSecret();
      // The endpoint is public: drop expired nonces, so the table cannot grow without limit
      await db.delete(issuanceNonces).where(lte(issuanceNonces.expiresAt, at));
      await db.insert(issuanceNonces).values({
        nonceHash: hashSecret(nonce),
        issuerId,
        expiresAt: later(at, NONCE_TTL_SECONDS),
        createdAt: at,
      });
      return { response: { c_nonce: nonce }, dpopNonce };
    },

    async issueCredential(issuerId, accessToken, dpop, body) {
      const at = now();
      const token = await findToken(issuerId, accessToken, at);
      const { jkt } = await acceptDpop(issuerId, dpop, at, {
        endpoint: 'credential',
        accessToken,
        boundTo: token.dpopJkt,
      });
      const proof = readCredentialRequest(body, token.credentialType);
      const { holderKey, nonce } = await verifyJwtProof(proof, {
        audience: issuerIdentifier(options.publicBaseUrl, issuerId),
        now: at,
      });
      // UniVault rule, stricter than RFC 9449 and OpenID4VCI (Decision 031): the credential is bound to
      // the key that redeemed the offer, and to no other
      if (computeEcJwkThumbprint(holderKey) !== jkt) {
        throw oauthBadRequest('invalid_proof', 'The key proof must use the key of the DPoP proof');
      }
      // A key deactivated by a recovery case is never bound again (Decision 086). Before the c_nonce is used up: a
      // refused key costs the wallet nothing but a new key
      if (await isHolderKeyDeactivated(db, jkt)) throw deactivatedKeyProof();
      // Used up before signing, whatever happens next (§8.3.1.2: the wallet fetches a new one)
      if (!(await consumeNonce(issuerId, nonce, at))) {
        throw oauthBadRequest('invalid_nonce', 'The c_nonce is unknown, expired or already used');
      }

      const ids = { offerId: token.offerId, credentialId: token.credentialId };
      const answer = (sdJwt: string, delivery: number): CredentialResult => ({
        ...ids,
        delivery,
        response: { credentials: [{ credential: sdJwt }] },
      });
      try {
        if (token.deliveries > 0) return answer(...(await redeliver(token, holderKey)));
        const sdJwt = await deliver(token, holderKey);
        if (sdJwt !== null) return answer(sdJwt, 1);
        // Not pending any more. If this token's own first request has just been answered (the wallet
        // gave up waiting and asked again), this is a re-delivery; otherwise it is final
        const current = await findToken(issuerId, accessToken, at);
        if (current.deliveries === 0) throw requestDenied();
        return answer(...(await redeliver(current, holderKey)));
      } catch (err) {
        // Revoked, superseded or expired meanwhile: final for the wallet
        if (
          err instanceof AppError &&
          ['CREDENTIAL_EXPIRED', 'CREDENTIAL_NOT_REDELIVERABLE'].includes(err.code)
        ) {
          throw requestDenied();
        }
        // deactivated between the check above and the signing transaction
        if (err instanceof AppError && err.code === 'HOLDER_KEY_DEACTIVATED')
          throw deactivatedKeyProof();
        throw err;
      }
    },
  };
}
