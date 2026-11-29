/**
 * Checks an OpenID4VCI key proof of type `jwt` (OpenID4VCI 1.0 Appendix F.1, checks of F.4): the
 * wallet proves that it holds the private key the credential will be bound to. The proof itself is
 * never logged or stored. The nonce is returned, not checked here: consuming it needs the database.
 */
import { compactVerify, decodeProtectedHeader, importJWK } from 'jose';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { oauthBadRequest } from '../lib/oauth-error.js';
import { parseHolderPublicJwk, type HolderPublicJwk } from './credentials.service.js';

export const PROOF_TYP = 'openid4vci-proof+jwt';
export const PROOF_ALG = 'ES256';
/** How far the proof's `iat` may be from the server's clock, both ways. */
export const PROOF_IAT_WINDOW_SECONDS = 60;
const MAX_PROOF_LENGTH = 8 * 1024;

const invalidProof = (description: string) => oauthBadRequest('invalid_proof', description);

/** Headers that name a key in another way than `jwk`, or that change how the JWS is read. */
const FORBIDDEN_HEADERS = ['kid', 'x5c', 'x5u', 'x5t', 'x5t#S256', 'jku', 'crit', 'b64'] as const;

const payloadSchema = z.object({
  aud: z.string(),
  iat: z.number(),
  nonce: z.string().min(1),
});

export interface CheckedProof {
  holderKey: HolderPublicJwk;
  nonce: string;
}

export async function verifyJwtProof(
  proof: string,
  expected: { audience: string; now: Date },
): Promise<CheckedProof> {
  if (proof.length > MAX_PROOF_LENGTH) throw invalidProof('The key proof is too large');

  let header: Record<string, unknown>;
  try {
    header = decodeProtectedHeader(proof) as Record<string, unknown>;
  } catch {
    throw invalidProof('The key proof is not a compact JWS');
  }
  if (header.typ !== PROOF_TYP) throw invalidProof(`The proof typ must be ${PROOF_TYP}`);
  if (header.alg !== PROOF_ALG) throw invalidProof(`The proof alg must be ${PROOF_ALG}`);
  if (FORBIDDEN_HEADERS.some((name) => Object.hasOwn(header, name))) {
    throw invalidProof('The proof must name its key with jwk only, without extensions');
  }

  let holderKey: HolderPublicJwk;
  try {
    holderKey = parseHolderPublicJwk(header.jwk); // P-256, on the curve, no private member
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    throw invalidProof('The proof jwk must be a public EC P-256 key');
  }

  let payload: unknown;
  try {
    const key = await importJWK({ ...holderKey }, PROOF_ALG);
    const verified = await compactVerify(proof, key, { algorithms: [PROOF_ALG] });
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(verified.payload));
  } catch {
    throw invalidProof('The proof signature is not valid');
  }

  const claims = payloadSchema.safeParse(payload);
  if (!claims.success) throw invalidProof('The proof must have aud, iat and nonce');
  const { aud, iat, nonce } = claims.data;
  // F.1: no client_id was used at the token endpoint (anonymous access), so no iss
  if (Object.hasOwn(payload as object, 'iss')) {
    throw invalidProof('The proof must not have iss (anonymous access)');
  }
  if (aud !== expected.audience) {
    throw invalidProof('The proof aud must be the credential issuer identifier');
  }
  if (Math.abs(iat - expected.now.getTime() / 1000) > PROOF_IAT_WINDOW_SECONDS) {
    throw invalidProof('The proof iat is too far from the current time');
  }
  return { holderKey, nonce };
}
