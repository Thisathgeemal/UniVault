/**
 * DPoP (RFC 9449) for one redemption: every request that uses the code or the access token carries a
 * fresh proof signed with the key of the credential being received, so a stolen token is useless without
 * that key. Proofs, tokens and nonces are in memory only, in this object, for one attempt; nothing here
 * logs or throws a value.
 */
import { bytesToBase64Url, sha256Hasher } from '@univault/crypto-core';
import { secureRandomBytes } from '../lib/crypto-setup';
import { signJwt, type HolderPublicJwk } from '../security/keys';
import { safeFetch, type SafeRequest, type SafeResponse } from './safe-fetch';

/** Section 4.2: at least 96 random bits. */
const JTI_BYTES = 16;

/** The authorization server's and the credential endpoint's nonces are different things (section 9). */
export type DpopServer = 'token' | 'credential';

export interface DpopSession {
  /**
   * Sends a POST with a proof (and, with a token, `Authorization: DPoP`). A use_dpop_nonce answer is
   * repeated once with the server's nonce and a new proof (sections 8 and 9).
   */
  post(
    server: DpopServer,
    url: string,
    request: Omit<SafeRequest, 'method'>,
    accessToken?: string,
  ): Promise<SafeResponse>;
  /** A nonce that came with another answer (OpenID4VCI section 7.2: the nonce endpoint's). */
  learn(server: DpopServer, response: SafeResponse): void;
}

/** The server asks for its nonce in the proof: in the OAuth error, or in the challenge (section 9). */
function asksForNonce(response: Extract<SafeResponse, { ok: true }>): boolean {
  if (response.status !== 400 && response.status !== 401) return false;
  if (/^DPoP\b.*\berror="use_dpop_nonce"/i.test(response.challenge ?? '')) return true;
  try {
    const body = JSON.parse(response.text) as { error?: unknown } | null;
    return body?.error === 'use_dpop_nonce';
  } catch {
    return false;
  }
}

export function createDpopSession(kid: string, key: HolderPublicJwk): DpopSession {
  const jwk = { kty: key.kty, crv: key.crv, x: key.x, y: key.y };
  const nonces = new Map<DpopServer, string>();

  const proofFor = (server: DpopServer, url: string, accessToken?: string) => {
    const nonce = nonces.get(server);
    return signJwt(
      kid,
      { typ: 'dpop+jwt', jwk },
      {
        jti: bytesToBase64Url(secureRandomBytes(JTI_BYTES)),
        htm: 'POST',
        htu: url.replace(/[?#].*$/, ''), // section 4.2: without query and fragment
        iat: Math.floor(Date.now() / 1000),
        ...(nonce === undefined ? {} : { nonce }),
        ...(accessToken === undefined ? {} : { ath: bytesToBase64Url(sha256Hasher(accessToken)) }),
      },
    );
  };

  const learn = (server: DpopServer, response: SafeResponse) => {
    if (response.ok && response.dpopNonce) nonces.set(server, response.dpopNonce);
  };

  return {
    learn,
    async post(server, url, request, accessToken) {
      for (let attempt = 1; ; attempt += 1) {
        const before = nonces.get(server);
        const headers = {
          ...request.headers,
          DPoP: await proofFor(server, url, accessToken),
          ...(accessToken === undefined ? {} : { Authorization: `DPoP ${accessToken}` }),
        };
        const response = await safeFetch(url, { ...request, method: 'POST', headers });
        learn(server, response);
        const renewed = nonces.get(server) !== before;
        if (attempt > 1 || !response.ok || !asksForNonce(response) || !renewed) return response;
      }
    },
  };
}
