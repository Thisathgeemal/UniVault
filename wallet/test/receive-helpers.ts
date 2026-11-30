/**
 * A fake issuer behind a mocked fetch: metadata, token, nonce and credential endpoints that behave like
 * the backend (docs/api/openid4vci-api.md), DPoP checks included, with a real RSA key. A test changes one answer with `on()`.
 * backend/test/wallet-receive.test.ts runs the same wallet code against the real backend.
 */
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';
import type { CredentialOffer } from '../src/offers/parse-offer';
import { PRE_AUTHORIZED_GRANT } from '../src/offers/parse-offer';

export const ORIGIN = 'http://192.168.1.20:4000';
export const ISSUER = `${ORIGIN}/api/v1/issuers/employer-a`;
export const VCT = 'urn:univault:vct:EmploymentCredential:1';
export const ISSUER_NAME = 'Serendib Trading (Test)';

/** Invented values of the issued credential, searched for by the secrecy tests. */
export const CLAIMS: Record<string, unknown> = {
  full_name: 'Zyx Fixture Person',
  nic_number: '199912345678',
  employee_id: 'ZX-90001',
  employment_type: 'permanent',
  date_of_joining: '2024-03-01',
};

export const b64 = (value: unknown): string =>
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
export const decodePart = (part: string): Record<string, unknown> =>
  JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>;

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const otherRsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const KID = 'issuer-key-1';
export const issuerJwk = {
  ...(rsa.publicKey.export({ format: 'jwk' }) as { kty: 'RSA'; n: string; e: string }),
  kid: KID,
  alg: 'RS256' as const,
  use: 'sig' as const,
};

export interface SdJwtOptions {
  header?: object;
  payload?: object;
  claims?: Record<string, unknown>;
  signWith?: typeof rsa.privateKey;
}

/** An SD-JWT for this holder key, changed as asked. */
export function issueSdJwt(holderJwk: object, options: SdJwtOptions = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const disclosures = Object.entries(options.claims ?? CLAIMS).map(([name, value]) =>
    b64([randomBytes(16).toString('base64url'), name, value]),
  );
  const payload = {
    iss: ISSUER,
    issuer_name: ISSUER_NAME,
    vct: VCT,
    jti: '3b9f0f6e-0000-4000-8000-000000000001',
    iat: now,
    exp: now + 365 * 24 * 3600,
    cnf: { jwk: holderJwk },
    _sd_alg: 'sha-256',
    _sd: disclosures.map((d) => createHash('sha256').update(d).digest('base64url')),
    ...options.payload,
  };
  const header = { alg: 'RS256', typ: 'dc+sd-jwt', kid: KID, ...options.header };
  const input = `${b64(header)}.${b64(payload)}`;
  const signature = sign('sha256', Buffer.from(input), options.signWith ?? rsa.privateKey);
  return `${input}.${signature.toString('base64url')}~${disclosures.map((d) => `${d}~`).join('')}`;
}

/** A JWT of the issuer (signed status answers), or of another key. */
export function signAsIssuer(header: object, payload: object, key = rsa.privateKey): string {
  const input = `${b64(header)}.${b64(payload)}`;
  return `${input}.${sign('sha256', Buffer.from(input), key).toString('base64url')}`;
}

export interface FakeRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}
export interface FakeAnswer {
  status?: number;
  json?: unknown;
  text?: string;
  type?: string;
  headers?: Record<string, string>;
}
type Handler = (request: FakeRequest) => FakeAnswer | Promise<FakeAnswer>;

export type Endpoint =
  'issuer' | 'server' | 'vc' | 'jwks' | 'token' | 'nonce' | 'credential' | 'status';
const PATHS: Record<Endpoint, string> = {
  issuer: '/.well-known/openid-credential-issuer/api/v1/issuers/employer-a',
  server: '/.well-known/oauth-authorization-server/api/v1/issuers/employer-a',
  vc: '/.well-known/jwt-vc-issuer/api/v1/issuers/employer-a',
  jwks: '/api/v1/issuers/employer-a/keys',
  token: '/api/v1/issuers/employer-a/token',
  nonce: '/api/v1/issuers/employer-a/nonce',
  credential: '/api/v1/issuers/employer-a/credential',
  status: '/api/v1/issuers/employer-a/status',
};

const named = (en: string, si: string) => [
  { name: en, locale: 'en' },
  { name: si, locale: 'si' },
];

export const METADATA = {
  credential_issuer: ISSUER,
  credential_endpoint: `${ISSUER}/credential`,
  nonce_endpoint: `${ISSUER}/nonce`,
  univault_status_endpoint: `${ISSUER}/status`,
  display: [{ name: ISSUER_NAME, locale: 'en' }],
  credential_configurations_supported: {
    EmploymentCredential: {
      format: 'dc+sd-jwt',
      scope: 'EmploymentCredential',
      vct: VCT,
      cryptographic_binding_methods_supported: ['jwk'],
      credential_signing_alg_values_supported: ['RS256'],
      proof_types_supported: { jwt: { proof_signing_alg_values_supported: ['ES256'] } },
      credential_metadata: {
        display: named('Employment credential', 'රැකියා අක්තපත්‍රය'),
        claims: [
          { path: ['full_name'], mandatory: true, display: named('Full name (meta)', 'සම්පූර්ණ නම') },
          { path: ['nic_number'], mandatory: false, display: named('NIC (meta)', 'හැඳුනුම්පත') },
          { path: ['employee_id'], mandatory: true, display: named('Employee ID (meta)', 'අංකය') },
          { path: ['employment_type'], mandatory: true, display: named('Type (meta)', 'වර්ගය') },
          { path: ['date_of_joining'], mandatory: true, display: named('Joined (meta)', 'දිනය') },
        ],
      },
    },
  },
};
export const SERVER = {
  issuer: ISSUER,
  token_endpoint: `${ISSUER}/token`,
  grant_types_supported: [PRE_AUTHORIZED_GRANT],
  'pre-authorized_grant_anonymous_access_supported': true,
  dpop_signing_alg_values_supported: ['ES256'],
};
export const VC_ISSUER = { issuer: ISSUER, jwks_uri: `${ISSUER}/keys` };

export class FakeIssuer {
  readonly code = randomBytes(32).toString('base64url');
  readonly accessToken = randomBytes(32).toString('base64url');
  readonly nonces: string[] = [];
  readonly proofs: string[] = [];
  readonly sdJwts: string[] = [];
  readonly dpopProofs: { endpoint: Endpoint; proof: string }[] = [];
  /** DPoP nonces the issuer gave out; with `requireDpopNonce` a proof needs the newest of its server. */
  readonly dpopNonces: string[] = [];
  requireDpopNonce = false;
  private readonly expectedNonce = new Map<Endpoint, string>();
  private readonly jtis = new Set<string>();
  /** Thumbprint-like identity of the key the token is bound to. */
  boundKey: string | null = null;
  readonly calls: { endpoint: Endpoint; request: FakeRequest }[] = [];
  private codeUsed = false;
  private readonly overrides = new Map<Endpoint, Handler>();

  readonly offer: CredentialOffer = {
    credentialIssuer: ISSUER,
    issuerHost: '192.168.1.20:4000',
    configurationIds: ['EmploymentCredential'],
    preAuthorizedCode: this.code,
  };

  /** Changes one endpoint's answer (undefined: back to normal). */
  on(endpoint: Endpoint, handler: Handler | undefined): void {
    if (handler) this.overrides.set(endpoint, handler);
    else this.overrides.delete(endpoint);
  }

  count(endpoint: Endpoint): number {
    return this.calls.filter((call) => call.endpoint === endpoint).length;
  }

  /** Every value that must stay in memory. */
  secrets(): string[] {
    return [
      this.code,
      this.accessToken,
      ...this.nonces,
      ...this.proofs,
      ...this.sdJwts,
      ...this.dpopNonces,
      ...this.dpopProofs.map(({ proof }) => proof),
    ];
  }

  /** A new DPoP nonce for the header of an answer. */
  giveDpopNonce(endpoint: 'token' | 'credential'): Record<string, string> {
    const nonce = randomBytes(16).toString('base64url');
    this.dpopNonces.push(nonce);
    this.expectedNonce.set(endpoint, nonce);
    return { 'dpop-nonce': nonce };
  }

  /** The proof's problem as the backend would answer it, or null. */
  private checkDpop(
    endpoint: 'token' | 'credential',
    { url, headers }: FakeRequest,
  ): FakeAnswer | null {
    const status = endpoint === 'token' ? 400 : 401;
    const refused = { status, json: { error: 'invalid_dpop_proof' } };
    const [h, p, s] = (headers.DPoP ?? '').split('.');
    if (!h || !p || !s) return refused;
    const { typ, alg, jwk } = decodePart(h) as {
      typ: string;
      alg: string;
      jwk: Record<string, string>;
    };
    const { jti, htm, htu, iat, ath, nonce } = decodePart(p) as Record<string, never>;
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    const signed = verify(
      'sha256',
      Buffer.from(`${h}.${p}`),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(s, 'base64url'),
    );
    const token = createHash('sha256').update(this.accessToken).digest('base64url');
    const good =
      signed &&
      typ === 'dpop+jwt' &&
      alg === 'ES256' &&
      Object.keys(jwk).sort().join() === 'crv,kty,x,y' &&
      htm === 'POST' &&
      htu === url &&
      Math.abs(Number(iat) - Date.now() / 1000) < 60 &&
      String(jti).length >= 16 &&
      !this.jtis.has(String(jti)) &&
      (endpoint === 'token' ? ath === undefined : ath === token);
    if (!good) return refused;
    if (this.requireDpopNonce && (!nonce || nonce !== this.expectedNonce.get(endpoint))) {
      return { status, json: { error: 'use_dpop_nonce' }, headers: this.giveDpopNonce(endpoint) };
    }
    this.jtis.add(String(jti));
    const identity = JSON.stringify(jwk);
    if (endpoint === 'token') this.boundKey = identity;
    else if (identity !== this.boundKey) return { status, json: { error: 'invalid_token' } };
    return null;
  }

  /** The normal answers. */
  readonly normal: Record<Endpoint, Handler> = {
    issuer: () => ({ json: METADATA }),
    server: () => ({ json: SERVER }),
    vc: () => ({ json: VC_ISSUER }),
    jwks: () => ({ json: { keys: [issuerJwk] }, type: 'application/jwk-set+json' }),
    token: (request) => {
      const problem = this.checkDpop('token', request);
      if (problem) return problem;
      const { body } = request;
      const form = new URLSearchParams(body);
      const known =
        form.get('grant_type') === PRE_AUTHORIZED_GRANT &&
        form.get('pre-authorized_code') === this.code;
      if (!known || this.codeUsed) return { status: 400, json: { error: 'invalid_grant' } };
      this.codeUsed = true;
      return { json: { access_token: this.accessToken, token_type: 'DPoP', expires_in: 300 } };
    },
    nonce: () => {
      this.nonces.push(randomBytes(32).toString('base64url'));
      return {
        json: { c_nonce: this.nonces.at(-1) },
        ...(this.requireDpopNonce ? { headers: this.giveDpopNonce('credential') } : {}),
      };
    },
    credential: (request) => {
      const problem =
        request.headers.Authorization === `DPoP ${this.accessToken}`
          ? this.checkDpop('credential', request)
          : { status: 401, json: { error: 'invalid_token' } };
      return problem ?? this.credential(request);
    },
    status: () => ({ status: 404, json: {} }), // test/status-client.test.ts answers it
  };

  /** Issues a credential for the key of the proof, changed as asked. */
  credential({ body }: FakeRequest, options: SdJwtOptions = {}): FakeAnswer {
    const jwt = (JSON.parse(body) as { proofs: { jwt: [string] } }).proofs.jwt[0];
    const sdJwt = issueSdJwt(decodePart(jwt.split('.')[0]!).jwk as object, options);
    this.sdJwts.push(sdJwt);
    return { json: { credentials: [{ credential: sdJwt }] } };
  }

  /** The mocked fetch. */
  readonly fetch = jest.fn(async (url: string, init: RequestInit = {}): Promise<Response> => {
    const path = url.startsWith(ORIGIN) ? url.slice(ORIGIN.length) : '';
    const endpoint = (Object.keys(PATHS) as Endpoint[]).find((name) => PATHS[name] === path);
    if (!endpoint) throw new Error(`unexpected request to ${url}`);
    const request: FakeRequest = {
      url,
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      body: String(init.body ?? ''),
    };
    this.calls.push({ endpoint, request });
    if (request.headers.DPoP) this.dpopProofs.push({ endpoint, proof: request.headers.DPoP });
    if (endpoint === 'credential') {
      const { proofs } = JSON.parse(request.body) as { proofs: { jwt: string[] } };
      this.proofs.push(...proofs.jwt);
    }
    const answer = await (this.overrides.get(endpoint) ?? this.normal[endpoint])(request);
    const bytes = new TextEncoder().encode(answer.text ?? JSON.stringify(answer.json));
    let sent = false;
    return {
      status: answer.status ?? 200,
      url,
      redirected: false,
      headers: {
        get: (name: string) =>
          name === 'content-type'
            ? (answer.type ?? 'application/json; charset=utf-8')
            : (answer.headers?.[name] ?? null),
      },
      body: {
        getReader: () => ({
          read: async () => {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: bytes };
          },
          cancel: async () => undefined,
        }),
      },
    } as unknown as Response;
  });
}
