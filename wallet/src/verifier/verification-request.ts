/**
 * Fetches and checks a verification request (OpenID4VP 1.0, Decision 041, docs/security/verifier-identity.md).
 * THE way from a scanned link to something that may be shown: every member of the result was signed by the
 * verifier, whose key the platform attests. Anything else is a problem without a name.
 *
 * Nothing is fetched from an address outside the wallet's own platform, so a code cannot make the phone contact
 * anybody. Nothing here logs or stores; no result quotes an address, a token or an answer. Never throws.
 */
import { z } from 'zod';
import { privateHttpOffersAllowed, walletHeader } from '../config/app-info';
import { checkUrl, safeFetch } from '../offers/safe-fetch';
import { readDcql, type CredentialQuery } from './dcql';
import type { RequestLink } from './parse-request';
import { readPurpose, type RequestPurpose } from './purpose';
import {
  CLIENT_ID_PREFIX,
  ownPlatform,
  verifyAttestedRequest,
  type IdentityOptions,
  type RequestCheck,
  type VerifierIdentity,
} from './verifier-identity';

export type { RequestCheck } from './verifier-identity';

export interface VerificationRequest {
  identity: VerifierIdentity;
  queries: readonly CredentialQuery[];
  /**
   * Which template's purpose (signed by the verifier: `univault_purpose`); the words are the wallet's own (purpose.ts).
   * null: the request names none, or a malformed one.
   */
  purpose: RequestPurpose | null;
  /** With its prefix: the audience of the answer. */
  clientId: string;
  nonce: string;
  state: string | null;
  responseUri: string;
  /** When it ends, on the PHONE's clock (ms): it is signed when it is fetched, so only its lifetime counts. */
  endsAt: number;
}

export type RequestProblem =
  | 'not-configured'
  /** Worth another try. */
  | 'network'
  /** Expired, cancelled, answered or fetched too often. */
  | 'ended'
  /** Not signed as it must be, or not by whom it says. */
  | 'untrusted'
  /** Genuine, but not something this wallet can answer. */
  | 'unsupported';

export type RequestResult =
  | { ok: true; request: VerificationRequest }
  /** `check`: which check failed, for developers only (never in a release build's screen). */
  | { ok: false; problem: RequestProblem; check: RequestCheck };

const failed = (problem: RequestProblem, check: RequestCheck): RequestResult => ({
  ok: false,
  problem,
  check,
});

/** OpenID4VP 1.0 §5.2: ASCII URL-safe characters. */
const urlSafe = (min: number) => z.string().regex(new RegExp(`^[A-Za-z0-9._~-]{${min},512}$`));
const bindingSchema = z.object({
  response_uri: z.string(),
  nonce: urlSafe(16),
  state: urlSafe(1).optional(),
});

/** Parameters that must not be there: §8.2 (redirect_uri), §5 (transaction_data), §5.1 (scope). */
const REFUSED = ['redirect_uri', 'transaction_data', 'scope', 'request', 'request_uri'];

/** UniVault's credentials are signed with RS256, presentations with ES256 (§5.1, B.3.4). */
const algorithms = (needed: string) =>
  z
    .array(z.string())
    .refine((list) => list.includes(needed))
    .optional();
const modeSchema = z.object({
  response_type: z.literal('vp_token'),
  response_mode: z.literal('direct_post'),
  client_metadata: z.object({
    vp_formats_supported: z.object({
      'dc+sd-jwt': z.object({
        'sd-jwt_alg_values': algorithms('RS256'),
        'kb-jwt_alg_values': algorithms('ES256'),
      }),
    }),
  }),
});

/** OpenID4VP 1.0 §8.5: the holder said no. */
export const DECLINE_ERROR = 'access_denied';

/**
 * Tells the verifier that the holder declined (OpenID4VP 1.0 §8.2 and §8.5): `error=access_denied` and the request's
 * state, form-encoded, to the response_uri that the platform attested (on the wallet's own platform, checked when the
 * request was loaded). Nothing else: no claim, no credential, no nonce. True when the verifier took it; never throws,
 * so that a failure of the network never keeps the holder on the screen.
 */
export async function sendDecline(
  request: Pick<VerificationRequest, 'responseUri' | 'state'>,
): Promise<boolean> {
  const form = new URLSearchParams({ error: DECLINE_ERROR });
  if (request.state !== null) form.set('state', request.state);
  try {
    const response = await safeFetch(request.responseUri, {
      allowPrivateHttp: privateHttpOffersAllowed(),
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...walletHeader() },
      body: form.toString(),
      maxBytes: 4096,
    });
    return response.ok && response.status === 200;
  } catch {
    return false; // nothing of it is shown or logged
  }
}

export async function loadVerificationRequest(
  link: RequestLink,
  { signal, now = Date.now }: IdentityOptions = {},
): Promise<RequestResult> {
  const own = ownPlatform();
  if (!own) return failed('not-configured', 'wallet-api-base-url');
  const options = { allowPrivateHttp: privateHttpOffersAllowed(), signal };
  const onPlatform = (url: string) => {
    const address = checkUrl(url, options);
    return address.ok && address.origin === own.origin;
  };
  // before anything is sent
  if (!link.clientId.startsWith(CLIENT_ID_PREFIX)) return failed('untrusted', 'client-id-prefix');
  if (!onPlatform(link.requestUri)) return failed('untrusted', 'request-uri-platform');

  const response = await safeFetch(link.requestUri, {
    ...options,
    accept: 'oauth-authz-req+jwt',
    headers: walletHeader(),
  });
  if (!response.ok) {
    return response.reason === 'fetch-failed'
      ? failed('network', 'request-unreachable')
      : failed('untrusted', 'request-fetch-refused');
  }
  if (response.status !== 200) {
    const gone = response.status >= 400 && response.status < 500 && response.status !== 429;
    return gone ? failed('ended', 'request-gone') : failed('network', 'request-server-error');
  }
  const receivedAt = now();
  const checked = await verifyAttestedRequest(response.text, link.clientId, { signal, now });
  if (!checked.ok) return failed(checked.problem, checked.check);
  const { identity, payload, responseUris, lifetimeSeconds } = checked;

  if (REFUSED.some((name) => Object.hasOwn(payload, name)))
    return failed('unsupported', 'request-parameter-refused');
  if (!modeSchema.safeParse(payload).success) return failed('unsupported', 'request-response-mode');
  const binding = bindingSchema.safeParse(payload);
  if (!binding.success) return failed('untrusted', 'request-binding');
  const { response_uri: responseUri, nonce, state } = binding.data;
  // the answer goes to the platform, and exactly where the platform attested
  if (!onPlatform(responseUri)) return failed('untrusted', 'response-uri-platform');
  if (!responseUris.includes(responseUri)) return failed('untrusted', 'response-uri-not-attested');
  const dcql = readDcql(payload.dcql_query);
  if (!dcql.ok) return failed('unsupported', dcql.problem);
  const { queries } = dcql;

  return {
    ok: true,
    request: {
      identity,
      queries,
      purpose: readPurpose(payload),
      clientId: link.clientId,
      nonce,
      state: state ?? null,
      responseUri,
      endsAt: receivedAt + lifetimeSeconds * 1000,
    },
  };
}
