/**
 * Sharing: the answer to a verification request (OpenID4VP 1.0 §8.1–§8.2, RFC 9901). docs/frontend/mobile-wallet.md §31.
 *
 *   claimsToShare()      which claims of a credential answer a query: every required claim and ONLY the optional ones
 *                        the holder turned on (Decision 047: off by default), checked to be one of the query's claim
 *                        sets (DCQL §6.4.1); disclosed claims only, never one more
 *   buildPresentation()  crypto-core's createPresentation() (Decision 065: ONLY those disclosures and a KB-JWT, typ kb+jwt,
 *                        ES256, iat now, aud = the request's whole client_id, its nonce, sd_hash) with the signer of
 *                        keys.ts keyBindingSigner(): the credential's own holder key through signKeyBinding(), which
 *                        REQUIRES the AuthProof of this share (Decision 048: made by authenticateForShare() for this
 *                        request's nonce, 30 s, single use). No key leaves keys.ts
 *   sendPresentation()   vp_token and state, form-encoded, to the attested response_uri; one more try after a failure of
 *                        the network only, never after an answer
 *
 * The presentation, the KB-JWT, the nonce and every value exist only in memory while this runs: nothing here logs,
 * stores or returns them (except the presentation to its caller, who sends and drops it). Without a fresh AuthProof
 * for the request's nonce nothing can be signed (Decision 048).
 */
import { createPresentation } from '@univault/crypto-core';
import { privateHttpOffersAllowed, walletHeader } from '../config/app-info';
import { safeFetch } from '../offers/safe-fetch';
import type { AuthProof } from '../security/auth-proof';
import { keyBindingSigner } from '../security/keys';
import { isClaimSet, optionalClaims, requiredClaims, type CredentialQuery } from './dcql';
import type { VerificationRequest } from './verification-request';

/**
 * How sending ended:
 *   accepted  the verifier took it (200) and says its check accepted it (`univault_outcome`, Decision 049)
 *   rejected  the verifier took it (200) and says its check did not accept it (never why)
 *   shared    the verifier took it (200) without a readable outcome: delivered, outcome unknown
 *   refused   the verifier refused it at once (4xx): expired, cancelled or already answered. Nothing was shared
 *   unknown   it may or may not have arrived (no answer after it was sent, a server error, or a refusal of the
 *             second try): the holder is not told it failed
 *   not-sent  it certainly did not leave the phone
 */
export type ShareOutcome = 'accepted' | 'rejected' | 'shared' | 'refused' | 'unknown' | 'not-sent';

/** The UniVault extension parameter of the verifier's 200 answer (Decision 049). */
export const HOLDER_OUTCOME_PARAMETER = 'univault_outcome';

/**
 * Reads the outcome from the verifier's 200 body, strictly: a JSON object whose `univault_outcome` is exactly
 * "accepted" or "rejected". Anything else (no body, not JSON, not an object, the member missing, another value or
 * type) is `shared`: delivered, outcome unknown. Other members are ignored. Never throws, never logs the body.
 */
export function holderOutcomeOf(text: string): 'accepted' | 'rejected' | 'shared' {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return 'shared';
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'shared';
  const outcome = (body as Record<string, unknown>)[HOLDER_OUTCOME_PARAMETER];
  return outcome === 'accepted' || outcome === 'rejected' ? outcome : 'shared';
}

/** Once, and once more after a failure of the network. */
export const SEND_ATTEMPTS = 2;

/**
 * The claims to disclose for a query: every required claim, and of the optional ones only those in `chosen` (the
 * holder's switches; default none) that the credential has. An optional claim the credential always shows (visible,
 * not a disclosure) goes anyway, so it counts. The combination must be exactly one of the query's claim sets (true by
 * construction, dcql.ts: every combination is listed), else null and nothing may be sent. null too when a required
 * claim is missing (the credential does not answer). Only disclosures are returned, in the request's order.
 */
export function claimsToShare(
  query: CredentialQuery,
  credential: { disclosed: ReadonlySet<string>; visible: ReadonlySet<string> },
  chosen: ReadonlySet<string> = new Set(),
): string[] | null {
  const has = (name: string) => credential.disclosed.has(name) || credential.visible.has(name);
  const required = requiredClaims(query);
  if (!required.every(has)) return null;
  const optional = optionalClaims(query).filter(
    (name) => credential.visible.has(name) || (chosen.has(name) && credential.disclosed.has(name)),
  );
  const names = query.claims
    .map(({ name }) => name)
    .filter((name) => required.includes(name) || optional.includes(name));
  if (!isClaimSet(query, names)) return null;
  return names.filter((name) => credential.disclosed.has(name));
}

export interface PresentationInput {
  /** The stored credential (issuer JWT and every disclosure, ending with "~"). */
  sdJwt: string;
  /** The key of its cnf. */
  holderKid: string;
  claimNames: readonly string[];
  clientId: string;
  nonce: string;
  /** ms; default now. Also the time the proof is checked at. */
  now?: number;
  /** The holder's authorisation of THIS share (authenticateForShare()); spent by the signature. */
  proof: AuthProof;
}

/**
 * The SD-JWT+KB to send. Throws (crypto-core's CreatePresentationError, HolderKeyError: AUTH_REQUIRED without a valid
 * proof for this nonce, KEY_NOT_FOUND) without quoting anything. Every check of crypto-core runs before the signer is
 * called, so a refused presentation spends nothing of the proof.
 */
export async function buildPresentation(input: PresentationInput): Promise<string> {
  const now = input.now ?? Date.now();
  return createPresentation({
    sdJwt: input.sdJwt,
    select: { claims: input.claimNames },
    signer: await keyBindingSigner(input.holderKid, input.proof, now),
    nonce: input.nonce,
    audience: input.clientId,
    issuedAt: Math.floor(now / 1000),
  });
}

/** OpenID4VP 1.0 §8.1: the DCQL answer, a LIST of presentations per credential query (here always one). */
export const vpTokenOf = (presentations: ReadonlyMap<string, string>): string =>
  JSON.stringify(
    Object.fromEntries(
      [...presentations].map(([queryId, presentation]) => [queryId, [presentation]]),
    ),
  );

/**
 * Sends the answer. Never throws and never repeats a request that got an answer: only one that got none (no response
 * at all, or the time limit) is sent once more. A refusal of that second try means the first one may have arrived.
 */
export async function sendPresentation(
  request: Pick<VerificationRequest, 'responseUri' | 'state'>,
  vpToken: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<ShareOutcome> {
  const form = new URLSearchParams({ vp_token: vpToken });
  if (request.state !== null) form.set('state', request.state);
  const body = form.toString();
  for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt += 1) {
    if (options.signal?.aborted) return attempt === 1 ? 'not-sent' : 'unknown';
    let answered = false; // the server's response came, whatever safeFetch then made of it
    const response = await safeFetch(request.responseUri, {
      allowPrivateHttp: privateHttpOffersAllowed(),
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...walletHeader() },
      body,
      maxBytes: 4096,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      onAnswer: () => {
        answered = true;
      },
    });
    if (response.ok) {
      if (response.status === 200) return holderOutcomeOf(response.text);
      const refused = response.status >= 400 && response.status < 500 && response.status !== 429;
      return refused && attempt === 1 ? 'refused' : 'unknown';
    }
    // the address was checked when the request was loaded; refused here = never sent
    if (response.reason === 'malformed' || response.reason === 'insecure-issuer') return 'not-sent';
    if (answered || response.reason === 'too-large') return 'unknown';
    // no answer at all: try once more (the verifier refuses a second answer, so nothing is shared twice)
  }
  return 'unknown';
}
