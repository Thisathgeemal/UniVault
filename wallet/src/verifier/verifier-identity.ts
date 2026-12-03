/**
 * Who a verifier is, as the platform vouches for it (Decisions 039 and 041, docs/security/verifier-identity.md). Nothing
 * a request says about its sender is believed: the name, website and key come only from what the PLATFORM signed (the
 * attestation in the request's header, or the metadata), and a request counts only if that key signed it.
 *
 * The platform is the one this wallet was built for (EXPO_PUBLIC_API_BASE_URL), never one that a scanned code
 * names. Nothing here logs or stores; no result quotes an address, a token or an answer.
 */
import { base64UrlToBytes, verifyEs256Jwt, type EcPublicJwk } from '@univault/crypto-core';
import { z } from 'zod';
import { privateHttpOffersAllowed } from '../config/app-info';
import { getApiConfig } from '../config/env';
import { CLOCK_TOLERANCE_MS } from '../credentials/status';
import { displayText } from '../lib/display-text';
import { checkUrl, safeFetch, type SafeRequest } from '../offers/safe-fetch';

/** `typ` of the platform's statement about a verifier. */
export const VERIFIER_METADATA_TYP = 'univault-verifier+jwt';
/** `typ` of the platform's statement in the header of a request (OpenID4VP 1.0 §12). */
export const VERIFIER_ATTESTATION_TYP = 'verifier-attestation+jwt';
/** `typ` of a request object (OpenID4VP 1.0 §5). */
export const REQUEST_OBJECT_TYP = 'oauth-authz-req+jwt';
/** `aud` of a request object (OpenID4VP 1.0 §5.8, static discovery). */
export const SELF_ISSUED_AUDIENCE = 'https://self-issued.me/v2';
/** Client identifier prefix of a request (OpenID4VP 1.0 §5.9.3, Decision 041). */
export const CLIENT_ID_PREFIX = 'verifier_attestation:';
const API_PATH = '/api/v1';
const TOLERANCE_SECONDS = CLOCK_TOLERANCE_MS / 1000;
/** A statement for longer than this is not one of the platform's. */
const MAX_LIFETIME_SECONDS = 3600;

declare const verified: unique symbol;
/** Made by fetchVerifierIdentity() and verifyAttestedRequest() only: every member was signed by the platform. */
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

/**
 * Which check a verification request failed: a fixed code for developers (the request screen's Details, development
 * builds only). It names a check, never an address, a key, a token or a value.
 */
export type RequestCheck =
  /** EXPO_PUBLIC_API_BASE_URL is missing, the example value, or not <origin>/api/v1. */
  | 'wallet-api-base-url'
  /** The scanned client_id has no `verifier_attestation:` prefix. */
  | 'client-id-prefix'
  /** The scanned client_id is not a verifier of the wallet's platform (another host or port). */
  | 'client-id-platform'
  /** The request_uri is not on the wallet's platform (another host or port). */
  | 'request-uri-platform'
  | 'request-unreachable'
  /** safeFetch refused the answer (media type, size, redirect, …). */
  | 'request-fetch-refused'
  /** 4xx (except 429): expired, cancelled, answered or fetched too often. */
  | 'request-gone'
  | 'request-server-error'
  | 'attestation-missing'
  | 'platform-keys-unreachable'
  | 'platform-keys-invalid'
  /** The platform document names another platform: PUBLIC_BASE_URL is not the wallet's address. */
  | 'platform-keys-other-platform'
  /** The attestation's kid is not one of the platform's keys (stale or rotated platform key). */
  | 'attestation-key-unknown'
  | 'attestation-signature'
  | 'attestation-malformed'
  /** iss is not the wallet's platform. */
  | 'attestation-issuer'
  /** sub is not the scanned client_id without its prefix. */
  | 'attestation-subject'
  /** No name left that could be shown. */
  | 'attestation-profile'
  | 'attestation-time'
  /** Not signed by the key in the attestation's cnf. */
  | 'request-signature'
  | 'request-malformed'
  /** The request's client_id is not the scanned one. */
  | 'request-client-id'
  | 'request-time'
  /** redirect_uri, transaction_data, scope, request or request_uri. */
  | 'request-parameter-refused'
  | 'request-response-mode'
  /** nonce, state or response_uri missing or malformed. */
  | 'request-binding'
  /** The response_uri is not on the wallet's platform. */
  | 'response-uri-platform'
  | 'response-uri-not-attested'
  | 'dcql-unsupported'
  /** claim_sets that are not every combination of the optional claims (dcql.ts, Decision 047). */
  | 'dcql-claim-sets-unsupported';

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
const statementShape = {
  iss: z.string(),
  sub: z.string(),
  iat: seconds,
  exp: seconds,
};
const profileShape = {
  display_name: z.string().max(120),
  display_name_si: z.string().max(120).nullable(),
  legal_name: z.string().max(200),
  website: https.nullable(),
  privacy_policy_url: https.nullable(),
  purpose: z.string().max(500).nullable(),
  verification_status: z.enum(['verified', 'unverified']),
};
const statementSchema = z.object({
  ...statementShape,
  ...profileShape,
  verifier_id: z.string(),
  jwks: jwksSchema,
});
const attestationSchema = z.object({
  ...statementShape,
  ...profileShape,
  nbf: seconds.optional(),
  cnf: z.object({ jwk: keySchema }),
  redirect_uris: z.array(z.string()).min(1).max(5),
});
type Profile = z.infer<z.ZodObject<typeof profileShape>>;

/** A lifetime that a statement or request of the platform may have, and not over or to come (± 10 minutes). */
function inTime({ iat, exp }: { iat: number; exp: number }, at: number): boolean {
  return (
    iat <= at + TOLERANCE_SECONDS &&
    exp >= at - TOLERANCE_SECONDS &&
    exp > iat &&
    exp - iat <= MAX_LIFETIME_SECONDS
  );
}

const shown = (text: string | null): string | null => (text && displayText(text).trim()) || null;

/** The platform this wallet belongs to, from its own configuration. */
function platformOf(): { platform: string; apiBaseUrl: string } | null {
  const { apiBaseUrl } = getApiConfig();
  if (!apiBaseUrl?.endsWith(API_PATH)) return null;
  return { platform: apiBaseUrl.slice(0, -API_PATH.length), apiBaseUrl };
}

/** The platform's own address, as it is compared with others; null without a usable one. */
export function ownPlatform(): { origin: string } | null {
  const own = platformOf();
  if (!own) return null;
  const address = checkUrl(own.platform, { allowPrivateHttp: privateHttpOffersAllowed() });
  return address.ok && address.path === '' ? { origin: address.origin } : null;
}

/** The identifier is exactly <platform>/api/v1/verifiers/<id>: no other origin is ever asked. */
function idOf(verifierId: string, apiBaseUrl: string): string | null {
  const prefix = `${apiBaseUrl}/verifiers/`;
  const id = verifierId.startsWith(prefix) ? verifierId.slice(prefix.length) : '';
  return /^[a-z0-9-]{3,40}$/.test(id) ? id : null;
}

/** null when no name is left that could be shown. */
function identityOf(
  verifierId: string,
  profile: Profile,
  keys: readonly EcPublicJwk[],
): VerifierIdentity | null {
  const displayName = shown(profile.display_name);
  const legalName = shown(profile.legal_name);
  if (!displayName || !legalName) return null;
  const identity: Omit<VerifierIdentity, typeof verified> = {
    verifierId,
    displayName,
    displayNameSi: shown(profile.display_name_si),
    legalName,
    host: profile.website === null ? null : new URL(profile.website).host,
    purpose: shown(profile.purpose),
    privacyPolicyUrl: profile.privacy_policy_url,
    isVerified: profile.verification_status === 'verified',
    keys,
  };
  return identity as VerifierIdentity;
}

type Loaded = { ok: true; text: string } | { ok: false; problem: IdentityProblem };
async function load(url: string, options: SafeRequest): Promise<Loaded> {
  const response = await safeFetch(url, options);
  if (!response.ok)
    return { ok: false, problem: response.reason === 'fetch-failed' ? 'network' : 'invalid' };
  if (response.status === 200) return { ok: true, text: response.text };
  return { ok: false, problem: response.status === 404 ? 'unknown-verifier' : 'network' };
}

/**
 * The platform's public keys are kept IN MEMORY between checks for this long (phone clock), so that a second scan
 * fetches only its request. A key the cache does not know (a rotated platform key) fetches them once more: see
 * withPlatformKeys(). Public data only; gone when the app ends. A clock that went backwards fetches again.
 */
export const PLATFORM_KEYS_TTL_MS = 60 * 60 * 1000;
let cachedKeys: { platform: string; keys: EcPublicJwk[]; at: number } | null = null;

/** Forgets the cached platform keys (tests; the next check fetches them). */
export function clearPlatformKeysCache(): void {
  cachedKeys = null;
}

type PlatformKeys =
  | { ok: true; keys: EcPublicJwk[]; cached: boolean }
  | { ok: false; problem: IdentityProblem; check: RequestCheck };
async function platformKeys(
  platform: string,
  options: SafeRequest,
  { now, fresh = false }: { now: number; fresh?: boolean },
): Promise<PlatformKeys> {
  const age = cachedKeys ? now - cachedKeys.at : -1;
  if (!fresh && cachedKeys?.platform === platform && age >= 0 && age < PLATFORM_KEYS_TTL_MS)
    return { ok: true, keys: cachedKeys.keys, cached: true };
  const loaded = await load(`${platform}/.well-known/univault-platform`, options);
  if (!loaded.ok) {
    return loaded.problem === 'network'
      ? { ok: false, problem: 'network', check: 'platform-keys-unreachable' }
      : { ok: false, problem: 'invalid', check: 'platform-keys-invalid' };
  }
  let document: z.infer<typeof platformSchema>;
  try {
    document = platformSchema.parse(JSON.parse(loaded.text));
  } catch {
    // the parser's message would quote the text
    return { ok: false, problem: 'invalid', check: 'platform-keys-invalid' };
  }
  if (document.platform !== platform)
    return { ok: false, problem: 'invalid', check: 'platform-keys-other-platform' };
  cachedKeys = { platform, keys: document.jwks.keys, at: now };
  return { ok: true, keys: document.jwks.keys, cached: false };
}

/**
 * Verifies a statement of the platform with its keys: cached ones first; if they do not know its kid (the platform
 * rotated its key), fetched again once. Anything else (a bad signature, a malformed token) is not retried.
 */
async function withPlatformKeys(
  token: string,
  typ: string,
  platform: string,
  options: SafeRequest,
  now: number,
): Promise<
  | { ok: true; result: ReturnType<typeof verifyEs256Jwt> }
  | { ok: false; problem: IdentityProblem; check: RequestCheck }
> {
  const keys = await platformKeys(platform, options, { now });
  if (!keys.ok) return keys;
  const result = verifyEs256Jwt(token, keys.keys, typ);
  if (result.valid || result.error !== 'KEY_ID_MISMATCH' || !keys.cached)
    return { ok: true, result };
  const fresh = await platformKeys(platform, options, { now, fresh: true });
  if (!fresh.ok) return fresh;
  return { ok: true, result: verifyEs256Jwt(token, fresh.keys, typ) };
}

/** What the platform says about this verifier (its identifier, e.g. the client_id of a request). Never throws. */
export async function fetchVerifierIdentity(
  verifierId: string,
  { signal, now = Date.now }: IdentityOptions = {},
): Promise<IdentityResult> {
  const own = platformOf();
  if (!own) return failed('not-configured');
  const id = idOf(verifierId, own.apiBaseUrl);
  if (!id) return failed('unknown-verifier');
  if (!ownPlatform()) return failed('not-configured');

  const options: SafeRequest = { allowPrivateHttp: privateHttpOffersAllowed(), signal };
  const at = now();
  const keys = await platformKeys(own.platform, options, { now: at });
  if (!keys.ok) return failed(keys.problem);
  const loaded = await load(
    `${own.platform}/.well-known/univault-verifier${API_PATH}/verifiers/${id}`,
    { ...options, accept: 'jwt' },
  );
  if (!loaded.ok) return failed(loaded.problem);
  let jwt = verifyEs256Jwt(loaded.text, keys.keys, VERIFIER_METADATA_TYP);
  if (!jwt.valid && jwt.error === 'KEY_ID_MISMATCH' && keys.cached) {
    // a rotated platform key: fetch the keys once more
    const fresh = await platformKeys(own.platform, options, { now: at, fresh: true });
    if (!fresh.ok) return failed(fresh.problem);
    jwt = verifyEs256Jwt(loaded.text, fresh.keys, VERIFIER_METADATA_TYP);
  }
  if (!jwt.valid) return failed('invalid');
  const parsed = statementSchema.safeParse(jwt.payload);
  if (!parsed.success) return failed('invalid');
  const statement = parsed.data;
  if (statement.iss !== own.platform) return failed('invalid');
  if (statement.sub !== verifierId || statement.verifier_id !== verifierId)
    return failed('invalid');
  if (!inTime(statement, now() / 1000)) return failed('invalid');
  const identity = identityOf(verifierId, statement, statement.jwks.keys);
  return identity ? { ok: true, identity } : failed('invalid');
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
  if (!inTime(parsed.data, now() / 1000)) return { ok: false, problem: 'expired' };
  return { ok: true, payload: jwt.payload };
}

export type AttestedRequest =
  | {
      ok: true;
      identity: VerifierIdentity;
      payload: Record<string, unknown>;
      /** The addresses the platform attested for the answer. */
      responseUris: readonly string[];
      lifetimeSeconds: number;
    }
  | {
      ok: false;
      problem: 'not-configured' | 'network' | 'untrusted' | 'ended';
      check: RequestCheck;
    };

const REQUEST_CHECKS = {
  'not-signed-by-verifier': 'request-signature',
  malformed: 'request-malformed',
  'wrong-client': 'request-client-id',
  expired: 'request-time',
} as const satisfies Record<Extract<RequestResult, { ok: false }>['problem'], RequestCheck>;

/** The attestation in the header of a request: nothing is believed yet. */
function attestationOf(token: string): string | null {
  try {
    const bytes = base64UrlToBytes(token.split('.')[0]!);
    const header: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const { jwt } = header as { jwt?: unknown };
    return typeof jwt === 'string' ? jwt : null;
  } catch {
    return null; // the parser's message would quote the text
  }
}

/**
 * A request object with a verifier attestation (OpenID4VP 1.0 §5.9.3 and §12): the platform's key signed the
 * attestation, its `sub` is the scanned client_id without the prefix, and the key in its `cnf` signed the request, which
 * names the same client_id. Never throws.
 */
export async function verifyAttestedRequest(
  token: string,
  clientId: string,
  { signal, now = Date.now }: IdentityOptions = {},
): Promise<AttestedRequest> {
  const refused = (
    problem: 'not-configured' | 'network' | 'untrusted' | 'ended',
    check: RequestCheck,
  ) => ({ ok: false, problem, check }) as const;
  const own = platformOf();
  if (!own || !ownPlatform()) return refused('not-configured', 'wallet-api-base-url');
  if (!clientId.startsWith(CLIENT_ID_PREFIX)) return refused('untrusted', 'client-id-prefix');
  const verifierId = clientId.slice(CLIENT_ID_PREFIX.length);
  if (!idOf(verifierId, own.apiBaseUrl)) return refused('untrusted', 'client-id-platform');
  const attestation = attestationOf(token);
  if (attestation === null) return refused('untrusted', 'attestation-missing');

  const keys = await withPlatformKeys(
    attestation,
    VERIFIER_ATTESTATION_TYP,
    own.platform,
    { allowPrivateHttp: privateHttpOffersAllowed(), signal },
    now(),
  );
  if (!keys.ok) return refused(keys.problem === 'network' ? 'network' : 'untrusted', keys.check);
  const statement = keys.result;
  if (!statement.valid) {
    const check =
      statement.error === 'KEY_ID_MISMATCH'
        ? 'attestation-key-unknown'
        : statement.error === 'INVALID_SIGNATURE'
          ? 'attestation-signature'
          : 'attestation-malformed';
    return refused('untrusted', check);
  }
  const parsed = attestationSchema.safeParse(statement.payload);
  if (!parsed.success) return refused('untrusted', 'attestation-malformed');
  const { iss, sub, nbf, cnf, redirect_uris: responseUris } = parsed.data;
  if (iss !== own.platform) return refused('untrusted', 'attestation-issuer');
  if (sub !== verifierId) return refused('untrusted', 'attestation-subject');
  const identity = identityOf(verifierId, parsed.data, [cnf.jwk]);
  if (!identity) return refused('untrusted', 'attestation-profile');
  const request = verifyRequestObject(token, identity, now);
  if (!request.ok) {
    const problem = request.problem === 'expired' ? 'ended' : 'untrusted';
    return refused(problem, REQUEST_CHECKS[request.problem]);
  }
  const at = now() / 1000;
  if (!inTime(parsed.data, at) || (nbf ?? 0) > at + TOLERANCE_SECONDS)
    return refused('ended', 'attestation-time');
  const { iat, exp } = request.payload as { iat: number; exp: number };
  return { ok: true, identity, payload: request.payload, responseUris, lifetimeSeconds: exp - iat };
}
