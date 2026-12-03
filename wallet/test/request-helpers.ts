/**
 * A fake platform and verifier behind a mocked fetch, with real ES256 keys: the platform's keys and a signed
 * verification request with its attestation (Decision 041). A test changes one part with `world.change()`.
 * backend/test/wallet-verifier.test.ts runs the same wallet code against the real backend.
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

export const PLATFORM = 'http://192.168.1.20:4000';
export const VERIFIER_ID = `${PLATFORM}/api/v1/verifiers/agency-a`;
export const CLIENT_ID = `verifier_attestation:${VERIFIER_ID}`;
export const PLATFORM_URL = `${PLATFORM}/.well-known/univault-platform`;
export const REQUEST_URI = `${PLATFORM}/api/v1/verifications/${'H'.repeat(43)}/request`;
export const RESPONSE_URI = `${PLATFORM}/api/v1/verifications/${'H'.repeat(43)}/response`;
/** Searched for by the secrecy test. */
export const NONCE = 'Nonce-fixture-0123456789-0123456789-0123456';
export const STATE = 'State-fixture-0123456789-0123456789-0123456';
export const EMPLOYMENT = 'urn:univault:vct:EmploymentCredential:1';
export const KYC = 'urn:univault:vct:KYCCredential:1';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
export function newKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const kid = createHash('sha256')
    .update(JSON.stringify({ crv: 'P-256', kty: 'EC', x, y }))
    .digest('base64url');
  return { privateKey, jwk: { kty: 'EC', crv: 'P-256', x, y, kid, alg: 'ES256', use: 'sig' } };
}
export type Key = ReturnType<typeof newKey>;
export const platformKey = newKey();
export const verifierKey = newKey();
export const strangerKey = newKey();

export function jws(header: object, payload: unknown, by: KeyObject): string {
  const input = `${b64(header)}.${b64(payload)}`;
  const signature = sign('sha256', Buffer.from(input), { key: by, dsaEncoding: 'ieee-p1363' });
  return `${input}.${signature.toString('base64url')}`;
}

export const dcql = (
  claims: string[] = ['full_name', 'employee_id', 'designation'],
  vct = EMPLOYMENT,
) => ({
  credentials: [
    {
      id: 'employment-verification',
      format: 'dc+sd-jwt',
      meta: { vct_values: [vct] },
      claims: claims.map((name) => ({ path: [name] })),
    },
  ],
});

/**
 * Optional claims as UniVault's templates ask for them (Decision 047): every combination of the optional claims, the
 * largest first. Default: full_name and employee_id required; designation and work_location optional.
 */
export const optionalDcql = (
  required: string[] = ['full_name', 'employee_id'],
  optional: string[] = ['designation', 'work_location'],
  vct = EMPLOYMENT,
) => {
  const combinations = optional
    .reduce<string[][]>((sets, name) => sets.flatMap((set) => [[...set, name], set]), [[]])
    .sort((a, b) => b.length - a.length);
  return {
    credentials: [
      {
        id: 'employment-verification',
        format: 'dc+sd-jwt',
        meta: { vct_values: [vct] },
        claims: [...required, ...optional].map((name) => ({ id: name, path: [name] })),
        claim_sets: combinations.map((set) => [...required, ...set]),
      },
    ],
  };
};

export const link = (
  params: Record<string, string> = { client_id: CLIENT_ID, request_uri: REQUEST_URI },
) =>
  `openid4vp://?${Object.entries(params)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&')}`;

export interface Changes {
  payload?: object;
  header?: object;
  attestation?: object;
  attestationHeader?: object;
  requestBy?: Key;
  attestedBy?: Key;
  /** Seconds. */
  at?: number;
}
export function requestObject(changes: Changes = {}): string {
  const at = changes.at ?? Math.floor(Date.now() / 1000);
  const attestedBy = changes.attestedBy ?? platformKey;
  const requestBy = changes.requestBy ?? verifierKey;
  const attestation = jws(
    {
      alg: 'ES256',
      typ: 'verifier-attestation+jwt',
      kid: attestedBy.jwk.kid,
      ...changes.attestationHeader,
    },
    {
      iss: PLATFORM,
      sub: VERIFIER_ID,
      iat: at,
      exp: at + 300,
      cnf: { jwk: verifierKey.jwk },
      redirect_uris: [RESPONSE_URI],
      display_name: 'Lanka Talent Bridge (Demo)',
      display_name_si: 'ලංකා ටැලන්ට් බ්‍රිජ්',
      legal_name: 'Lanka Talent Bridge (Private) Limited',
      website: 'https://lanka-talent-bridge.example/',
      privacy_policy_url: 'https://lanka-talent-bridge.example/privacy',
      purpose: 'To check where you work before a job interview.',
      verification_status: 'verified',
      ...changes.attestation,
    },
    attestedBy.privateKey,
  );
  return jws(
    {
      alg: 'ES256',
      typ: 'oauth-authz-req+jwt',
      kid: requestBy.jwk.kid,
      jwt: attestation,
      ...changes.header,
    },
    {
      response_type: 'vp_token',
      response_mode: 'direct_post',
      response_uri: RESPONSE_URI,
      nonce: NONCE,
      state: STATE,
      dcql_query: dcql(),
      univault_purpose: { template_id: 'employment-verification', version: 1 },
      client_metadata: {
        vp_formats_supported: {
          'dc+sd-jwt': { 'sd-jwt_alg_values': ['RS256'], 'kb-jwt_alg_values': ['ES256'] },
        },
      },
      client_id: CLIENT_ID,
      aud: 'https://self-issued.me/v2',
      iat: at,
      exp: at + 300,
      ...changes.payload,
    },
    requestBy.privateKey,
  );
}

export interface Answer {
  text?: string;
  status?: number;
  type?: string;
}
/** Answers by address; anything else is 404. */
export class RequestWorld {
  answers: Record<string, Answer | Error | Promise<Answer>> = {
    [PLATFORM_URL]: {
      text: JSON.stringify({ platform: PLATFORM, jwks: { keys: [platformKey.jwk] } }),
    },
  };
  readonly asked: { url: string; method: string; accept: string | null }[] = [];
  /** Bodies of POST requests (the decline). */
  readonly posted: { url: string; body: string; type: string | null }[] = [];

  constructor(changes: Changes = {}) {
    this.change(changes);
  }
  change(changes: Changes) {
    this.answers[REQUEST_URI] = {
      text: requestObject(changes),
      type: 'application/oauth-authz-req+jwt',
    };
  }
  readonly fetch = (async (url: string, init: RequestInit) => {
    const accept = new Headers(init.headers).get('accept');
    this.asked.push({ url, method: init.method ?? 'GET', accept });
    if (init.method === 'POST')
      this.posted.push({
        url,
        body: typeof init.body === 'string' ? init.body : '',
        type: new Headers(init.headers).get('content-type'),
      });
    const answer = await (this.answers[url] ?? { status: 404 });
    if (answer instanceof Error) throw answer;
    return new Response(answer.text ?? '{}', {
      status: answer.status ?? 200,
      headers: { 'Content-Type': answer.type ?? 'application/json' },
    });
  }) as unknown as typeof fetch;
}
