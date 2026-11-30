/**
 * Checks a DPoP proof (RFC 9449 section 4.3): the client proves, for this one request, that it holds the
 * private key its access token is (or will be) bound to. The proof itself is never logged or stored. The
 * checks that need the database (nonce, replayed jti, the token's key) are in openid4vci.service.ts.
 *
 * Numbers in comments are the items of section 4.3.
 */
import { computeEcJwkThumbprint, sha256Hasher } from '@univault/crypto-core';
import { compactVerify, decodeProtectedHeader, importJWK } from 'jose';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { parseHolderPublicJwk, type HolderPublicJwk } from './credentials.service.js';

export const DPOP_TYP = 'dpop+jwt';
export const DPOP_ALG = 'ES256';
/** How far the proof's `iat` may be from the server's clock, both ways (section 11.1). */
export const DPOP_IAT_WINDOW_SECONDS = 60;
const MAX_PROOF_LENGTH = 4 * 1024;
/** Section 11.1: unnecessarily large values are refused (only a hash is stored anyway). */
const MAX_JTI_LENGTH = 256;

/** Any of these in the jwk means a private or symmetric key (7). */
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'];
/** Extensions that would change how the JWS is read. */
const FORBIDDEN_HEADERS = ['crit', 'b64'];
const COMPACT_JWS = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** Why a proof was refused: a fixed text, never a value from the request. */
export class DpopProofError extends Error {
  constructor(description: string) {
    super(description);
    this.name = 'DpopProofError';
  }
}

const payloadSchema = z.object({
  jti: z.string().min(1).max(MAX_JTI_LENGTH),
  htm: z.string(),
  htu: z.string(),
  iat: z.number(),
  ath: z.string().optional(),
  nonce: z.string().optional(),
});

export interface CheckedDpopProof {
  /** RFC 7638 thumbprint of the proof's key. */
  jkt: string;
  /** Identifies this proof for replay detection: hash of thumbprint and jti. */
  proofHash: string;
  /** From then on the proof is refused because of its iat. */
  acceptedUntil: Date;
  nonce: string | undefined;
}

export const hashBase64Url = (value: string): string =>
  Buffer.from(sha256Hasher(value)).toString('base64url');

/**
 * The URI after syntax- and scheme-based normalisation (9; RFC 3986 sections 6.2.2 and 6.2.3). Section
 * 4.2: without query and fragment; a proof that has one is refused, not trimmed. null = no such URI.
 */
function normalised(uri: string): string | null {
  if (/[?#\s]/.test(uri)) return null;
  try {
    return new URL(uri).href;
  } catch {
    return null;
  }
}

export async function verifyDpopProof(
  /** The DPoP header; Node joins repeated ones with ", ", which is no compact JWS (1, 2). */
  proof: string | undefined,
  expected: { uri: string; now: Date; accessToken?: string },
): Promise<CheckedDpopProof> {
  const refuse = (description: string) => new DpopProofError(description);
  if (!proof) throw refuse('A DPoP proof is required');
  if (proof.length > MAX_PROOF_LENGTH) throw refuse('The DPoP proof is too large');
  if (!COMPACT_JWS.test(proof)) throw refuse('The DPoP header must be one compact JWS');

  let header: Record<string, unknown>;
  try {
    header = decodeProtectedHeader(proof) as Record<string, unknown>;
  } catch {
    throw refuse('The DPoP header must be one compact JWS');
  }
  if (header.typ !== DPOP_TYP) throw refuse(`The DPoP proof typ must be ${DPOP_TYP}`); // 4
  if (header.alg !== DPOP_ALG) throw refuse(`The DPoP proof alg must be ${DPOP_ALG}`); // 5
  if (FORBIDDEN_HEADERS.some((name) => Object.hasOwn(header, name))) {
    throw refuse('The DPoP proof must not use extensions');
  }
  const { jwk } = header;
  if (typeof jwk === 'object' && jwk && PRIVATE_MEMBERS.some((name) => Object.hasOwn(jwk, name))) {
    throw refuse('The DPoP proof jwk must not contain a private key'); // 7
  }
  let key: HolderPublicJwk;
  try {
    key = parseHolderPublicJwk(jwk); // a P-256 point on the curve
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    throw refuse('The DPoP proof jwk must be a public EC P-256 key');
  }

  let payload: unknown;
  try {
    const verified = await compactVerify(proof, await importJWK({ ...key }, DPOP_ALG), {
      algorithms: [DPOP_ALG],
    });
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(verified.payload));
  } catch {
    throw refuse('The DPoP proof signature is not valid'); // 6
  }
  const claims = payloadSchema.safeParse(payload);
  if (!claims.success) throw refuse('The DPoP proof must have jti, htm, htu and iat'); // 3
  const { jti, htm, htu, iat, ath, nonce } = claims.data;

  if (htm !== 'POST') throw refuse('The DPoP proof htm does not match the request'); // 8
  const uri = normalised(htu);
  if (uri === null || uri !== normalised(expected.uri)) {
    throw refuse('The DPoP proof htu does not match the request'); // 9
  }
  if (Math.abs(iat - expected.now.getTime() / 1000) > DPOP_IAT_WINDOW_SECONDS) {
    throw refuse('The DPoP proof iat is too far from the current time'); // 11
  }
  if (expected.accessToken !== undefined && ath !== hashBase64Url(expected.accessToken)) {
    throw refuse('The DPoP proof ath does not match the access token'); // 12
  }

  const jkt = computeEcJwkThumbprint(key);
  return {
    jkt,
    proofHash: hashBase64Url(`${jkt}.${jti}`),
    acceptedUntil: new Date((iat + DPOP_IAT_WINDOW_SECONDS) * 1000),
    nonce,
  };
}
