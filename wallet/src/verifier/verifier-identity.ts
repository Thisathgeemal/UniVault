/**
 * Who a verifier is, as the platform vouches for it (Decision 039, docs/security/verifier-identity.md). Nothing a
 * request says about its sender is believed: the name, website and keys come only from the metadata that the
 * PLATFORM signed, and a request counts only if one of those keys signed it.
 *
 * The platform is the one this wallet was built for (EXPO_PUBLIC_API_BASE_URL), never one that a scanned code
 * names. Nothing here logs or stores; no result quotes an address, a token or an answer.
 */
import { verifyEs256Jwt, type EcPublicJwk } from '@univault/crypto-core';
import { z } from 'zod';
import { privateHttpOffersAllowed } from '../config/app-info';
import { getApiConfig } from '../config/env';
import { CLOCK_TOLERANCE_MS } from '../credentials/status';
import { displayText } from '../lib/display-text';
import { checkUrl, safeFetch, type SafeRequest } from '../offers/safe-fetch';

/** `typ` of the platform's statement about a verifier. */
export const VERIFIER_METADATA_TYP = 'univault-verifier+jwt';
/** `typ` of a request object (OpenID4VP 1.0 §5). */
export const REQUEST_OBJECT_TYP = 'oauth-authz-req+jwt';
/** `aud` of a request object (OpenID4VP 1.0 §5.8, static discovery). */
export const SELF_ISSUED_AUDIENCE = 'https://self-issued.me/v2';
/** Client identifier prefix of a request (OpenID4VP 1.0 §5.9.3, Decision 041). */
const CLIENT_ID_PREFIX = 'verifier_attestation:';
const API_PATH = '/api/v1';
const TOLERANCE_SECONDS = CLOCK_TOLERANCE_MS / 1000;
/** A statement for longer than this is not one of the platform's. */
const MAX_LIFETIME_SECONDS = 3600;

declare const verified: unique symbol;
/** Made by fetchVerifierIdentity() only: every member was signed by the platform. */
export interface VerifierIdentity {
  readonly [verified]: true;
  readonly verifierId: string;
  readonly displayName: string;
  readonly displayNameSi: string | null;
  readonly legalName: string;
  /** Host of its https website. */
  readonly host: string | null;
  readonly purpose: string | null;
  /** https. */
  readonly privacyPolicyUrl: string | null;
  /** UniVault has verified who it is. */
  readonly isVerified: boolean;
  readonly keys: readonly EcPublicJwk[];
}

export type IdentityProblem =
  /** The wallet has no usable platform address. */
  | 'not-configured'
  /** Not a verifier of this platform, or the platform does not know it. */
  | 'unknown-verifier'
  /** Worth another try. */
  | 'network'
  /** Whatever came is not the platform's statement about this verifier, or is out of date. */
  | 'invalid';

export type IdentityResult =
  { ok: true; identity: VerifierIdentity } | { ok: false; problem: IdentityProblem };

export interface IdentityOptions {
  signal?: AbortSignal | undefined;
  /** The phone's clock, ms since 1970. */
  now?: () => number;
}

const failed = (problem: IdentityProblem): IdentityResult => ({ ok: false, problem });

const keySchema = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().max(64),
  y: z.string().max(64),
  kid: z.string().min(1).max(64),
  alg: z.literal('ES256'),
  use: z.literal('sig'),
});
const jwksSchema = z.object({ keys: z.array(keySchema).max(10) });
const platformSchema = z.object({ platform: z.string(), jwks: jwksSchema });

const https = z
  .string()
  .max(200)
  .refine((url) => checkUrl(url, { allowPrivateHttp: false }).ok);
const seconds = z.number().int().positive().max(1e11);
const statementSchema = z.object({
  iss: z.string(),
  sub: z.string(),
  iat: seconds,
  exp: seconds,
  verifier_id: z.string(),
  display_name: z.string().max(120),
  display_name_si: z.string().max(120).nullable(),
  legal_name: z.string().max(200),
  website: https.nullable(),
  privacy_policy_url: https.nullable(),
  purpose: z.string().max(500).nullable(),
  verification_status: z.enum(['verified', 'unverified']),
  jwks: jwksSchema,
});

const shown = (text: string | null): string | null => (text && displayText(text).trim()) || null;

/** The platform this wallet belongs to, from its own configuration. */
function platformOf(): { platform: string; apiBaseUrl: string } | null {
  const { apiBaseUrl } = getApiConfig();
  if (!apiBaseUrl?.endsWith(API_PATH)) return null;
  return { platform: apiBaseUrl.slice(0, -API_PATH.length), apiBaseUrl };
}

type Loaded = { ok: true; text: string } | { ok: false; problem: IdentityProblem };
async function load(url: string, options: SafeRequest): Promise<Loaded> {
  const response = await safeFetch(url, options);
  if (!response.ok)
    return { ok: false, problem: response.reason === 'fetch-failed' ? 'network' : 'invalid' };
  if (response.status === 200) return { ok: true, text: response.text };
  return { ok: false, problem: response.status === 404 ? 'unknown-verifier' : 'network' };
}

async function platformKeys(
  platform: string,
  options: SafeRequest,
): Promise<{ ok: true; keys: EcPublicJwk[] } | { ok: false; problem: IdentityProblem }> {
  const loaded = await load(`${platform}/.well-known/univault-platform`, options);
  if (!loaded.ok)
    return { ok: false, problem: loaded.problem === 'network' ? 'network' : 'invalid' };
  try {
    const document = platformSchema.parse(JSON.parse(loaded.text));
    if (document.platform === platform) return { ok: true, keys: document.jwks.keys };
  } catch {
    // the parser's message would quote the text
  }
  return { ok: false, problem: 'invalid' };
}

/** What the platform says about this verifier (its identifier, e.g. the client_id of a request). Never throws. */
export async function fetchVerifierIdentity(
  verifierId: string,
  { signal, now = Date.now }: IdentityOptions = {},
): Promise<IdentityResult> {
  const own = platformOf();
  if (!own) return failed('not-configured');
  // exactly <platform>/api/v1/verifiers/<id>: no other origin is ever asked
  const prefix = `${own.apiBaseUrl}/verifiers/`;
  const id = verifierId.startsWith(prefix) ? verifierId.slice(prefix.length) : '';
  if (!/^[a-z0-9-]{3,40}$/.test(id)) return failed('unknown-verifier');

  const options: SafeRequest = { allowPrivateHttp: privateHttpOffersAllowed(), signal };
  const address = checkUrl(own.platform, options);
  if (!address.ok || address.path !== '') return failed('not-configured');

  const keys = await platformKeys(own.platform, options);
  if (!keys.ok) return failed(keys.problem);
  const loaded = await load(
    `${own.platform}/.well-known/univault-verifier${API_PATH}/verifiers/${id}`,
    { ...options, accept: 'jwt' },
  );
  if (!loaded.ok) return failed(loaded.problem);

  const jwt = verifyEs256Jwt(loaded.text, keys.keys, VERIFIER_METADATA_TYP);
  if (!jwt.valid) return failed('invalid');
  const parsed = statementSchema.safeParse(jwt.payload);
  if (!parsed.success) return failed('invalid');
  const statement = parsed.data;
  if (statement.iss !== own.platform) return failed('invalid');
  if (statement.sub !== verifierId || statement.verifier_id !== verifierId)
    return failed('invalid');
  const at = now() / 1000;
  if (
    statement.iat > at + TOLERANCE_SECONDS ||
    statement.exp < at - TOLERANCE_SECONDS ||
    statement.exp - statement.iat > MAX_LIFETIME_SECONDS
  )
    return failed('invalid');
  const displayName = shown(statement.display_name);
  const legalName = shown(statement.legal_name);
  if (!displayName || !legalName) return failed('invalid');

  const identity: Omit<VerifierIdentity, typeof verified> = {
    verifierId,
    displayName,
    displayNameSi: shown(statement.display_name_si),
    legalName,
    host: statement.website === null ? null : new URL(statement.website).host,
    purpose: shown(statement.purpose),
    privacyPolicyUrl: statement.privacy_policy_url,
    isVerified: statement.verification_status === 'verified',
    keys: statement.jwks.keys,
  };
  return { ok: true, identity: identity as VerifierIdentity };
}

export type RequestResult =
  | { ok: true; payload: Record<string, unknown> }
  /** Not signed by this verifier, or not a request object. */
  | { ok: false; problem: 'not-signed-by-verifier' | 'malformed' | 'wrong-client' | 'expired' };

const requestSchema = z.object({
  client_id: z.string(),
  aud: z.literal(SELF_ISSUED_AUDIENCE),
  iat: seconds,
  exp: seconds,
});

/**
 * A signed request object (OpenID4VP 1.0 §5): the kid must be one of this verifier's keys, and the request its own.
 * Never throws. The nonce, response address and the query are the caller's to check.
 */
export function verifyRequestObject(
  token: string,
  identity: VerifierIdentity,
  now: () => number = Date.now,
): RequestResult {
  const jwt = verifyEs256Jwt(token, identity.keys, REQUEST_OBJECT_TYP);
  if (!jwt.valid) {
    const signer = jwt.error === 'KEY_ID_MISMATCH' || jwt.error === 'INVALID_SIGNATURE';
    return { ok: false, problem: signer ? 'not-signed-by-verifier' : 'malformed' };
  }
  const parsed = requestSchema.safeParse(jwt.payload);
  if (!parsed.success) return { ok: false, problem: 'malformed' };
  if (parsed.data.client_id !== `${CLIENT_ID_PREFIX}${identity.verifierId}`)
    return { ok: false, problem: 'wrong-client' };
  const at = now() / 1000;
  if (parsed.data.exp < at - TOLERANCE_SECONDS || parsed.data.iat > at + TOLERANCE_SECONDS)
    return { ok: false, problem: 'expired' };
  return { ok: true, payload: jwt.payload };
}
