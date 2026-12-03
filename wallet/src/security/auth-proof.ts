/**
 * The proof that the holder authorised ONE disclosure (Decision 048, docs/security/wallet-authentication.md §12).
 *
 * An AuthProof is made ONLY by authenticateForShare() (src/security/share-auth.ts), straight after a successful
 * biometric or PIN check made for that share, never from the app unlock and never from an earlier check. It names the
 * request's nonce, ends AUTH_PROOF_TTL_MS after it was made, and allows as many key-binding signatures as the request
 * has credential queries (one presentation each). The key manager (keys.ts signKeyBinding()) spends it; the share
 * ends it in a finally block, so whatever is left can never be used again.
 *
 * Type level: the class has a private constructor and a private member, so neither `new AuthProof()` nor an object
 * literal type-checks as one (test/share-auth.test.tsx has @ts-expect-error lines for both). Run time: only objects
 * registered here at minting count (a prototype trick or a copy is refused), checked again at every signature.
 *
 * mintAuthProof() is exported for share-auth.ts and tests ONLY: test/share-auth.test.tsx fails if any other file of
 * src/ or app/ imports it. Nothing here holds a secret: the nonce is the verifier's, and nothing is logged.
 */
import { constantTimeEqual } from './constant-time';

/** How long a proof may be used after the authentication that made it. */
export const AUTH_PROOF_TTL_MS = 30_000;

/** Why a proof was refused (reason codes only). */
export type AuthProofProblem = 'not-issued' | 'used' | 'expired' | 'wrong-nonce';

interface ProofState {
  remaining: number;
  ended: boolean;
}

/** The registry of minted proofs; a proof not in it is no proof. */
const issued = new WeakMap<AuthProof, ProofState>();

/** Constructing outside this module throws at run time too. */
const MINT = Symbol('mint');

export class AuthProof {
  private readonly brand: typeof MINT;

  private constructor(
    key: symbol,
    /** The nonce of the request this proof authorises (not a secret: the verifier made it). */
    readonly requestNonce: string,
    /** ms on the phone's clock. */
    readonly expiresAt: number,
  ) {
    if (key !== MINT) throw new Error('An AuthProof is made only by authenticateForShare()');
    this.brand = MINT;
  }

  /** True once every allowed signature is spent or the share has ended. */
  get used(): boolean {
    const state = issued.get(this);
    return !state || state.ended || state.remaining <= 0;
  }
}

type Constructor = new (key: symbol, nonce: string, expiresAt: number) => AuthProof;

/**
 * FOR share-auth.ts (and tests) ONLY: a fresh proof for `nonce`, allowing `signatures` key-binding signatures
 * (the request's number of credential queries) until now + AUTH_PROOF_TTL_MS.
 */
export function mintAuthProof({
  nonce,
  signatures,
  now,
}: {
  nonce: string;
  signatures: number;
  now: number;
}): AuthProof {
  const proof = new (AuthProof as unknown as Constructor)(MINT, nonce, now + AUTH_PROOF_TTL_MS);
  issued.set(proof, { remaining: Math.max(0, Math.floor(signatures)), ended: false });
  return proof;
}

const encode = (text: string) => new TextEncoder().encode(text);

/** Why `proof` may not authorise a signature for `nonce` now, or null when it may. Changes nothing. */
export function checkAuthProof(
  proof: unknown,
  nonce: string,
  now: number,
): AuthProofProblem | null {
  const state = proof instanceof AuthProof ? issued.get(proof) : undefined;
  if (!state) return 'not-issued';
  if (state.ended || state.remaining <= 0) return 'used';
  if (now >= (proof as AuthProof).expiresAt) return 'expired';
  if (!constantTimeEqual(encode((proof as AuthProof).requestNonce), encode(nonce)))
    return 'wrong-nonce';
  return null;
}

/** Spends one signature of `proof` (keys.ts signKeyBinding()); the reason when it may not be spent. */
export function spendAuthProof(
  proof: unknown,
  nonce: string,
  now: number,
): AuthProofProblem | null {
  const problem = checkAuthProof(proof, nonce, now);
  if (problem) return problem;
  issued.get(proof as AuthProof)!.remaining -= 1;
  return null;
}

/** Ends a proof (the share is over, however it ended): it can never be used again. */
export function endAuthProof(proof: unknown): void {
  const state = proof instanceof AuthProof ? issued.get(proof) : undefined;
  if (state) state.ended = true;
}
