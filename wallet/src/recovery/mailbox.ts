/**
 * THE client of the recovery request mailbox (Decision 091; docs/api/recovery-requests-api.md): the wallet's own
 * platform (EXPO_PUBLIC_API_BASE_URL) only, through safeFetch().
 *
 *   createRequest(kid)    POST /wallet/recovery-requests { request_public_jwk } → id, code, expiry
 *   pollRequest(record)   GET  /wallet/recovery-requests/:id with a proof of the request key
 *   cancelRequest(record) POST /wallet/recovery-requests/:id/cancel with a proof
 *
 * The proof is a DPoP-style JWS (RFC 9449 shape: typ dpop+jwt, the public jwk, jti, htm, htu, iat) signed by the
 * request key, fresh for every call. The answer's offers go to the caller in memory; nothing here stores, logs or
 * throws a value (results are reason codes).
 */
import { bytesToBase64Url } from '@univault/crypto-core';
import { privateHttpOffersAllowed } from '../config/app-info';
import { getApiConfig } from '../config/env';
import { secureRandomBytes } from '../lib/crypto-setup';
import { safeFetch, type SafeResponse } from '../offers/safe-fetch';
import { getPublicJwk, signJwt } from '../security/keys';
import { readPollAnswer, REQUEST_CODE, type PollAnswer, type RequestStatus } from './record';

export type MailboxProblem =
  /** No API address is configured in this build. */
  | 'not-configured'
  /** No answer (offline, the platform down, a time-out, 429 / 5xx). */
  | 'network'
  /** The request is not known (any more): expired, or never existed. */
  | 'not-found'
  /** Refused or not understood: the proof (the clock), or an answer that is not what the API promises. */
  | 'failed';

export type MailboxResult<T> = ({ ok: true } & T) | { ok: false; reason: MailboxProblem };

const PATH = '/wallet/recovery-requests';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const base = (): string | null => getApiConfig().apiBaseUrl;
const requestOptions = (signal?: AbortSignal) => ({
  allowPrivateHttp: privateHttpOffersAllowed(),
  ...(signal ? { signal } : {}),
});

/** The fixed problem of a response that is not a 200. */
function problemOf(response: SafeResponse): MailboxProblem {
  if (!response.ok) return response.reason === 'fetch-failed' ? 'network' : 'failed';
  if (response.status === 404) return 'not-found';
  if (response.status === 429 || response.status >= 500) return 'network';
  return 'failed';
}

function json(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A proof of the request key for one call (htu without query or fragment). */
async function proof(kid: string, htm: 'GET' | 'POST', htu: string): Promise<string> {
  const { kty, crv, x, y } = await getPublicJwk(kid);
  return signJwt(
    kid,
    { typ: 'dpop+jwt', jwk: { kty, crv, x, y } },
    {
      jti: bytesToBase64Url(secureRandomBytes(16)),
      htm,
      htu,
      iat: Math.floor(Date.now() / 1000),
    },
  );
}

/** Starts a request for the key `kid` (purpose 'recovery'). */
export async function createRequest(
  kid: string,
  signal?: AbortSignal,
): Promise<MailboxResult<{ requestId: string; publicCode: string; expiresAt: string }>> {
  const root = base();
  if (!root) return { ok: false, reason: 'not-configured' };
  const { kty, crv, x, y } = await getPublicJwk(kid);
  const response = await safeFetch(`${root}${PATH}`, {
    ...requestOptions(signal),
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_public_jwk: { kty, crv, x, y } }),
  });
  if (!response.ok || response.status !== 201) return { ok: false, reason: problemOf(response) };
  const body = json(response.text);
  const { id, public_code: code, expires_at: expiresAt } = body ?? {};
  if (
    typeof id !== 'string' ||
    !UUID.test(id) ||
    typeof code !== 'string' ||
    !REQUEST_CODE.test(code) ||
    typeof expiresAt !== 'string' ||
    Number.isNaN(Date.parse(expiresAt))
  )
    return { ok: false, reason: 'failed' };
  return { ok: true, requestId: id, publicCode: code, expiresAt };
}

/** The request's items, with their offers (memory only). */
export async function pollRequest(
  record: { requestId: string; kid: string },
  signal?: AbortSignal,
): Promise<MailboxResult<{ answer: PollAnswer }>> {
  const root = base();
  if (!root) return { ok: false, reason: 'not-configured' };
  const url = `${root}${PATH}/${record.requestId}`;
  const response = await safeFetch(url, {
    ...requestOptions(signal),
    method: 'GET',
    headers: { DPoP: await proof(record.kid, 'GET', url) },
  });
  if (!response.ok || response.status !== 200) return { ok: false, reason: problemOf(response) };
  const answer = readPollAnswer(response.text);
  return answer ? { ok: true, answer } : { ok: false, reason: 'failed' };
}

/** Closes the request on the platform: 'fulfilled' if something was restored, else 'cancelled'. */
export async function cancelRequest(
  record: { requestId: string; kid: string },
  signal?: AbortSignal,
): Promise<MailboxResult<{ status: RequestStatus }>> {
  const root = base();
  if (!root) return { ok: false, reason: 'not-configured' };
  const url = `${root}${PATH}/${record.requestId}/cancel`;
  const response = await safeFetch(url, {
    ...requestOptions(signal),
    method: 'POST',
    headers: { DPoP: await proof(record.kid, 'POST', url) },
  });
  if (!response.ok || response.status !== 200) return { ok: false, reason: problemOf(response) };
  const status = json(response.text)?.status;
  return status === 'fulfilled' ||
    status === 'cancelled' ||
    status === 'expired' ||
    status === 'open'
    ? { ok: true, status }
    : { ok: false, reason: 'failed' };
}
