/**
 * The proof of a status subscription (Decision 034, docs/api/status-events-api.md): the wallet shows that it
 * holds the key a credential is bound to. Never logged or stored. Why a proof is refused is not told to
 * anybody: the answer for an invalid proof, another key and an unknown credential is the same.
 */
import { computeEcJwkThumbprint } from '@univault/crypto-core';
import { compactVerify, decodeProtectedHeader, importJWK } from 'jose';
import { z } from 'zod';
import { parseHolderPublicJwk } from '../services/credentials.service.js';

/** Its own typ: a key proof, DPoP proof or key-binding JWT of the same key is no subscription. */
export const SUBSCRIBE_TYP = 'univault-subscribe+jwt';
const ALG = 'ES256';
/**
 * How far the proof's `iat` may be from the server's clock, both ways. Generous: the nonce of this connection
 * proves that the proof is fresh; a phone's clock may be wrong.
 */
const IAT_WINDOW_SECONDS = 600;
const MAX_PROOF_LENGTH = 2 * 1024;
/** Headers that name a key in another way than `jwk`, or that change how the JWS is read. */
const FORBIDDEN_HEADERS = ['kid', 'x5c', 'x5u', 'x5t', 'x5t#S256', 'jku', 'crit', 'b64'];

const entrySchema = z.object({
  credentialId: z.uuid().toLowerCase(),
  proof: z.string().max(MAX_PROOF_LENGTH),
});
const claimsSchema = z.object({
  aud: z.string(),
  credential_id: z.string(),
  nonce: z.string(),
  iat: z.number(),
});

export interface CheckedSubscription {
  credentialId: string;
  /** RFC 7638 thumbprint of the key that signed the proof. */
  thumbprint: string;
}

/** One entry of a subscribe message; null = refused, for whatever reason. Never throws. */
export async function verifySubscription(
  entry: unknown,
  expected: { audience: string; nonce: string; now: Date },
): Promise<CheckedSubscription | null> {
  const parsed = entrySchema.safeParse(entry);
  if (!parsed.success) return null;
  const { credentialId, proof } = parsed.data;
  try {
    const header = decodeProtectedHeader(proof) as Record<string, unknown>;
    if (header.typ !== SUBSCRIBE_TYP || header.alg !== ALG) return null;
    if (FORBIDDEN_HEADERS.some((name) => Object.hasOwn(header, name))) return null;
    const key = parseHolderPublicJwk(header.jwk); // P-256, on the curve, no private member
    const verified = await compactVerify(proof, await importJWK({ ...key }, ALG), {
      algorithms: [ALG],
    });
    const claims = claimsSchema.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(verified.payload)),
    );
    const right =
      claims.aud === expected.audience &&
      claims.nonce === expected.nonce &&
      claims.credential_id.toLowerCase() === credentialId &&
      Math.abs(claims.iat - expected.now.getTime() / 1000) <= IAT_WINDOW_SECONDS;
    return right ? { credentialId, thumbprint: computeEcJwkThumbprint(key) } : null;
  } catch {
    return null;
  }
}
