/**
 * What an issuer says about itself, read before the holder accepts and checked against the offer
 * (OpenID4VCI 1.0 §12.2 and §12.3, RFC 8414, SD-JWT VC section 4). Untrusted content: nothing is used
 * that was not checked here, and only for display after displayText().
 *
 * Stricter than the specification, on purpose: every endpoint must be on the issuer's own origin
 * (the holder sees and decides about that address only), so nothing secret is sent anywhere else.
 */
import type { IssuerPublicJwk } from '@univault/crypto-core';
import { z } from 'zod';
import { CREDENTIAL_TYPES, type CredentialTypeKey } from '../credentials/types';
import { displayText, PRE_AUTHORIZED_GRANT, type CredentialOffer } from './parse-offer';
import { checkUrl, safeFetch, type SafeRequest } from './safe-fetch';

/** Claim names in two languages for every claim of a KYC credential fit easily. */
const MAX_METADATA_BYTES = 64 * 1024;
export const MAX_CLAIMS = 100;

export type FetchOptions = Pick<SafeRequest, 'allowPrivateHttp' | 'signal' | 'fetchImpl'>;

/** network: worth another try. unsupported: this offer can never work with this wallet. */
export type MetadataProblem = 'network' | 'unsupported';

/** One text per language, as the issuer sent it. */
export type Localised = readonly { name: string; locale?: string | undefined }[];

export interface DescribedClaim {
  name: string;
  display: Localised;
}

/** Everything the flow needs from the issuer, checked. No secrets. */
export interface IssuerPlan {
  credentialIssuer: string;
  issuerHost: string;
  issuerDisplay: Localised;
  configurationId: string;
  type: CredentialTypeKey;
  vct: string;
  claims: DescribedClaim[];
  tokenEndpoint: string;
  nonceEndpoint: string;
  credentialEndpoint: string;
}

export type PlanResult = { ok: true; plan: IssuerPlan } | { ok: false; reason: MetadataProblem };

/** The text in the wallet's language, else the English one, else the first; '' if there is none. */
export function localised(texts: Localised, language: string): string {
  const inLanguage = (wanted: string) =>
    texts.find(({ locale }) => locale?.toLowerCase().split('-')[0] === wanted);
  const found = inLanguage(language) ?? inLanguage('en') ?? texts[0];
  return found ? displayText(found.name).trim() : '';
}

const text = z.string().min(1).max(2048);
const name = z.string().max(200);
const display = z.array(z.object({ name, locale: z.string().max(35).optional() })).max(50);

const configurationSchema = z.object({
  format: z.literal('dc+sd-jwt'),
  vct: text,
  cryptographic_binding_methods_supported: z.array(z.string()),
  credential_signing_alg_values_supported: z.array(z.unknown()).optional(),
  proof_types_supported: z.object({
    jwt: z.object({ proof_signing_alg_values_supported: z.array(z.string()) }),
  }),
  credential_metadata: z
    .object({
      claims: z
        .array(z.object({ path: z.array(z.unknown()).min(1), display: display.optional() }))
        .max(MAX_CLAIMS)
        .optional(),
    })
    .optional(),
});

const issuerSchema = z.object({
  credential_issuer: text,
  authorization_servers: z.array(text).min(1).optional(),
  credential_endpoint: text,
  nonce_endpoint: text,
  display: z
    .array(z.object({ name: name.optional(), locale: z.string().max(35).optional() }))
    .max(50)
    .optional(),
  credential_configurations_supported: z.record(z.string(), z.unknown()),
});

const statusSchema = z.object({ credential_issuer: text, univault_status_endpoint: text });

const eventsSchema = z.object({ credential_issuer: text, univault_events_endpoint: text });

const serverSchema = z.object({
  issuer: text,
  token_endpoint: text,
  grant_types_supported: z.array(z.string()).optional(),
  // §12.3: the default is false, and this wallet has no client_id
  'pre-authorized_grant_anonymous_access_supported': z.literal(true),
  // RFC 9449 section 5.1: this wallet takes sender-constrained tokens only
  dpop_signing_alg_values_supported: z.array(z.string()),
});

const jwtVcIssuerSchema = z.object({
  issuer: text,
  jwks_uri: text.optional(),
  jwks: z.unknown().optional(),
});

const jwksSchema = z.object({ keys: z.array(z.unknown()).max(50) });
const keySchema = z.object({
  kty: z.literal('RSA'),
  kid: text,
  n: text,
  e: text,
  alg: z.literal('RS256').optional(),
  use: z.literal('sig').optional(),
});

class MetadataError extends Error {
  constructor(readonly reason: MetadataProblem) {
    super(reason);
  }
}
const unsupported = () => new MetadataError('unsupported');

/** A JSON document; 'network' unless it arrived with status 200. */
async function load(url: string, options: FetchOptions): Promise<unknown> {
  const response = await safeFetch(url, { ...options, maxBytes: MAX_METADATA_BYTES });
  if (!response.ok)
    throw new MetadataError(response.reason === 'fetch-failed' ? 'network' : 'unsupported');
  if (response.status !== 200) throw new MetadataError('network');
  try {
    return JSON.parse(response.text);
  } catch {
    throw unsupported(); // the parser's message would quote the text
  }
}

/** The well-known string goes between host and path (§12.2.2, RFC 8414 §3.1, SD-JWT VC §4.1). */
function wellKnown(document: string, identifier: string, options: FetchOptions): string {
  const address = checkUrl(identifier, options);
  if (!address.ok || address.path.includes('?')) throw unsupported();
  return `${address.origin}/.well-known/${document}${address.path.replace(/\/$/, '')}`;
}

function read<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw unsupported();
  return parsed.data;
}

const problem = (error: unknown): { ok: false; reason: MetadataProblem } => ({
  ok: false,
  reason: error instanceof MetadataError ? error.reason : 'unsupported',
});

/** Reads and checks the issuer's and its authorization server's metadata for this offer. */
export async function loadIssuerPlan(
  offer: CredentialOffer,
  options: FetchOptions,
): Promise<PlanResult> {
  const { credentialIssuer, configurationIds } = offer;
  try {
    const url = wellKnown('openid-credential-issuer', credentialIssuer, options);
    const issuer = read(issuerSchema, await load(url, options));
    // §12.2.4: compared as a plain string; otherwise the document must not be used
    if (issuer.credential_issuer !== credentialIssuer) throw unsupported();

    const origin = checkUrl(credentialIssuer, options);
    const ownEndpoint = (endpoint: string): string => {
      const address = checkUrl(endpoint, options);
      if (!address.ok || !origin.ok || address.origin !== origin.origin) throw unsupported();
      return endpoint;
    };
    const credentialEndpoint = ownEndpoint(issuer.credential_endpoint);
    const nonceEndpoint = ownEndpoint(issuer.nonce_endpoint);

    // one credential at a time: the one offered, of a type this wallet can keep
    const [configurationId, ...others] = configurationIds;
    const configurations = issuer.credential_configurations_supported;
    if (configurationId === undefined || others.length > 0) throw unsupported();
    if (!Object.hasOwn(configurations, configurationId)) throw unsupported();
    const type = CREDENTIAL_TYPES.find((known) => known === configurationId);
    if (!type) throw unsupported();
    const configuration = read(configurationSchema, configurations[configurationId]);
    const signing = configuration.credential_signing_alg_values_supported;
    if (
      !configuration.cryptographic_binding_methods_supported.includes('jwk') ||
      !configuration.proof_types_supported.jwt.proof_signing_alg_values_supported.includes(
        'ES256',
      ) ||
      (signing && !signing.includes('RS256'))
    ) {
      throw unsupported();
    }

    // §12.2.4: without authorization_servers the issuer is its own authorization server
    const servers = issuer.authorization_servers ?? [credentialIssuer];
    if (servers.length !== 1) throw unsupported(); // the offer would have to choose one
    const serverUrl = wellKnown('oauth-authorization-server', ownEndpoint(servers[0]!), options);
    const server = read(serverSchema, await load(serverUrl, options));
    if (server.issuer !== servers[0]) throw unsupported(); // RFC 8414 §3.3
    if (!server.dpop_signing_alg_values_supported.includes('ES256')) throw unsupported();
    if (
      server.grant_types_supported &&
      !server.grant_types_supported.includes(PRE_AUTHORIZED_GRANT)
    )
      throw unsupported();

    return {
      ok: true,
      plan: {
        credentialIssuer,
        issuerHost: offer.issuerHost,
        issuerDisplay: (issuer.display ?? []).flatMap((entry) =>
          entry.name ? [{ name: entry.name, locale: entry.locale }] : [],
        ),
        configurationId,
        type,
        vct: configuration.vct,
        claims: (configuration.credential_metadata?.claims ?? []).flatMap((claim) =>
          typeof claim.path[0] === 'string' && claim.path.length === 1
            ? [{ name: claim.path[0], display: claim.display ?? [] }]
            : [],
        ),
        tokenEndpoint: ownEndpoint(server.token_endpoint),
        nonceEndpoint,
        credentialEndpoint,
      },
    };
  } catch (error) {
    return problem(error);
  }
}

export type StatusEndpointResult =
  { ok: true; endpoint: string } | { ok: false; reason: MetadataProblem };

/**
 * Where this issuer answers for the statuses of its credentials: UniVault's own metadata parameter
 * (docs/api/status-api.md). Other issuers do not have it: 'unsupported'.
 */
export async function loadStatusEndpoint(
  credentialIssuer: string,
  options: FetchOptions,
): Promise<StatusEndpointResult> {
  try {
    const url = wellKnown('openid-credential-issuer', credentialIssuer, options);
    const issuer = read(statusSchema, await load(url, options));
    if (issuer.credential_issuer !== credentialIssuer) throw unsupported();
    const endpoint = issuer.univault_status_endpoint;
    const address = checkUrl(endpoint, options);
    const own = checkUrl(credentialIssuer, options);
    if (!address.ok || !own.ok || address.origin !== own.origin) throw unsupported();
    return { ok: true, endpoint };
  } catch (error) {
    return problem(error);
  }
}

/**
 * Where this issuer tells an open wallet that a status changed (docs/api/status-events-api.md): a WebSocket on
 * the issuer's own origin, wss exactly when the issuer is https.
 */
export async function loadEventsEndpoint(
  credentialIssuer: string,
  options: FetchOptions,
): Promise<StatusEndpointResult> {
  try {
    const url = wellKnown('openid-credential-issuer', credentialIssuer, options);
    const issuer = read(eventsSchema, await load(url, options));
    if (issuer.credential_issuer !== credentialIssuer) throw unsupported();
    const endpoint = issuer.univault_events_endpoint;
    if (!/^wss?:\/\//i.test(endpoint)) throw unsupported();
    const address = checkUrl(endpoint.replace(/^ws/i, 'http'), options);
    const own = checkUrl(credentialIssuer, options);
    if (!address.ok || !own.ok || address.origin !== own.origin) throw unsupported();
    return { ok: true, endpoint };
  } catch (error) {
    return problem(error);
  }
}

export type KeysResult =
  { ok: true; keys: IssuerPublicJwk[] } | { ok: false; reason: MetadataProblem };

/** The issuer's RS256 keys, found through jwt-vc-issuer (never through the received credential). */
export async function loadIssuerKeys(
  plan: Pick<IssuerPlan, 'credentialIssuer'>,
  options: FetchOptions,
): Promise<KeysResult> {
  try {
    const url = wellKnown('jwt-vc-issuer', plan.credentialIssuer, options);
    const metadata = read(jwtVcIssuerSchema, await load(url, options));
    if (metadata.issuer !== plan.credentialIssuer) throw unsupported();
    // exactly one of the two (SD-JWT VC section 4.2)
    if ((metadata.jwks_uri === undefined) === (metadata.jwks === undefined)) throw unsupported();
    let jwks = metadata.jwks;
    if (metadata.jwks_uri !== undefined) {
      const address = checkUrl(metadata.jwks_uri, options);
      const own = checkUrl(plan.credentialIssuer, options);
      if (!address.ok || !own.ok || address.origin !== own.origin) throw unsupported();
      jwks = await load(metadata.jwks_uri, options);
    }
    const keys = read(jwksSchema, jwks).keys.flatMap((key): IssuerPublicJwk[] => {
      const parsed = keySchema.safeParse(key);
      if (!parsed.success) return []; // a key for something else
      const { kid, n, e } = parsed.data;
      return [{ kty: 'RSA', kid, n, e, alg: 'RS256', use: 'sig' }];
    });
    if (keys.length === 0) throw unsupported();
    return { ok: true, keys };
  } catch (error) {
    return problem(error);
  }
}
