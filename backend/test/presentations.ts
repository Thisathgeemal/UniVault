/**
 * Presentations for the backend's tests (Decision 065). A valid presentation is made ONLY by crypto-core's
 * createPresentation(), as the wallet makes it. `forgeKeyBindingJwt()` is the ATTACKER's tool: a KB-JWT over any text,
 * signed by any key, checked by nothing. It exists for the negative tests (createPresentation() refuses to make such a
 * thing: a foreign or doubled disclosure, another key than cnf, sd_hash over other disclosures) and is never used for a
 * presentation a test expects to be accepted.
 */
import { createHash } from 'node:crypto';
import {
  createPresentation,
  type CreatePresentationInput,
  type HolderSigner,
} from '@univault/crypto-core';

export interface TestHolderKey {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  /** ES256, raw r || s. */
  sign: (data: Uint8Array) => Uint8Array;
}

/** What createPresentation() is given: the public key and a sign function, never the private key. */
export const signerOf = (holder: TestHolderKey): HolderSigner => ({
  alg: 'ES256',
  publicJwk: { kty: 'EC', crv: 'P-256', x: holder.jwk.x, y: holder.jwk.y },
  sign: holder.sign,
});

export interface PresentTo {
  audience: string;
  nonce: string;
  /** Seconds. */
  issuedAt: number;
}

/** createPresentation() of the claim paths `claims`, signed by `holder`. */
export const presentClaims = (
  sdJwt: string,
  claims: readonly string[],
  holder: TestHolderKey,
  to: PresentTo,
  over: Partial<CreatePresentationInput> = {},
): Promise<string> =>
  createPresentation({
    sdJwt,
    select: { claims },
    signer: signerOf(holder),
    ...to,
    ...over,
  });

/** The presentation without its KB-JWT: `<issuer JWT>~<disclosures>~`. */
export const withoutKb = (presentation: string): string =>
  presentation.slice(0, presentation.lastIndexOf('~') + 1);

/**
 * ATTACKS ONLY: a key-binding JWT over `presentation` (any text) with any header and payload members, signed with
 * `sign`. Nothing is checked: this is what a forger can make, never what a wallet sends.
 */
export function forgeKeyBindingJwt(
  presentation: string,
  sign: (data: Uint8Array) => Uint8Array,
  claims: { aud: string; nonce: string; iat: number } & Record<string, unknown>,
  header: Record<string, unknown> = { typ: 'kb+jwt', alg: 'ES256' },
): string {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = {
    sd_hash: createHash('sha256').update(presentation, 'ascii').digest('base64url'),
    ...claims,
  };
  const input = `${b64(header)}.${b64(payload)}`;
  return `${input}.${Buffer.from(sign(new TextEncoder().encode(input))).toString('base64url')}`;
}
