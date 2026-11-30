/**
 * The receive flow (src/offers/receive-flow.ts) against a fake issuer: the happy path with its requests
 * and proof, every error, the new key deleted on every failure, nothing saved unverified, a lock at every
 * step, and no secret in the state, logs or storage. The screen: test/receive.test.tsx.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createHash, createPublicKey, verify } from 'node:crypto';
import * as appInfo from '../src/config/app-info';
import { loadIssuerKeys, loadIssuerPlan, localised } from '../src/offers/issuer-metadata';
import type { CredentialOffer } from '../src/offers/parse-offer';
import {
  abortReceiving,
  acceptOffer,
  endReceiving,
  getReceiveState,
  retryReceiving,
  startReceiving,
  subscribeReceive,
  type ReceiveProblem,
  type ReceiveState,
} from '../src/offers/receive-flow';
import { verifyReceivedCredential } from '../src/offers/verify-credential';
import * as keys from '../src/security/keys';
import * as vault from '../src/vault/vault';
import { VaultStoreError } from '../src/vault/errors';
import { secureStore } from './setup-state';
import { documentFiles, vaultFileNames } from './vault-helpers';
import {
  b64,
  CLAIMS,
  decodePart,
  FakeIssuer,
  ISSUER,
  ISSUER_NAME,
  issuerJwk,
  issueSdJwt,
  KID,
  METADATA,
  ORIGIN,
  otherRsa,
  SERVER,
  signAsIssuer,
  VC_ISSUER,
  VCT,
  type Endpoint,
  type FakeAnswer,
  type SdJwtOptions,
} from './receive-helpers';

// the minimum time of the progress screen is tested with the screen
jest.mock('../src/lib/timing', () => ({
  ...jest.requireActual<object>('../src/lib/timing'),
  PROCESSING_MIN_MS: 0,
}));

let issuer: FakeIssuer;
const realFetch = globalThis.fetch;
let states: string[] = [];

beforeEach(() => {
  issuer = new FakeIssuer();
  globalThis.fetch = issuer.fetch as unknown as typeof fetch;
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
  states = [];
  vault.openVault();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  jest.restoreAllMocks();
});

/** Waits until the flow stops at a state the holder sees. */
async function settled(): Promise<ReceiveState> {
  for (let i = 0; i < 500; i += 1) {
    const state = getReceiveState();
    if (state.step !== 'loading' && state.step !== 'working') return state;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the flow did not stop');
}
/** Lets everything that was started finish (after a lock the flow still cleans up). */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 600));

async function review(offer: CredentialOffer = issuer.offer) {
  startReceiving(offer);
  return settled();
}
async function receive() {
  expect((await review()).step).toBe('review');
  acceptOffer();
  return settled();
}
const credentialKeys = async () =>
  (await keys.listKeys()).filter((key) => key.purpose === 'credential');

/** Nothing is left: no new key (nor a private key item), no file, no secret in the session. */
async function expectNothingKept() {
  expect(await credentialKeys()).toEqual([]);
  expect([...secureStore.keys()].filter((k) => k.startsWith('univault.holderKey.'))).toHaveLength(
    1,
  );
  expect(vaultFileNames()).toEqual([]);
  expectNoSecrets();
}
function expectNoSecrets() {
  const places = JSON.stringify([
    getReceiveState(),
    [...secureStore.entries()],
    (AsyncStorage.setItem as jest.Mock).mock.calls,
    (AsyncStorage.multiSet as jest.Mock).mock.calls,
    documentFiles(),
  ]);
  for (const secret of issuer.secrets()) expect(places.includes(secret)).toBe(false);
}
async function expectProblem(reason: ReceiveProblem, canRetry = false) {
  expect(await receive()).toEqual({ step: 'error', reason, canRetry });
  if (!canRetry) await expectNothingKept();
}
const networkDown = (): never => {
  throw new TypeError('Network request failed');
};

describe('happy path', () => {
  it('metadata → token → nonce → proof → credential → verified → vault', async () => {
    const unsubscribe = subscribeReceive(() => states.push(getReceiveState().step));
    const reviewed = await review();
    expect(reviewed).toMatchObject({
      step: 'review',
      plan: {
        credentialIssuer: ISSUER,
        issuerHost: '192.168.1.20:4000',
        issuerDisplay: [{ name: ISSUER_NAME, locale: 'en' }],
        configurationId: 'EmploymentCredential',
        type: 'EmploymentCredential',
        vct: VCT,
      },
    });
    expect(issuer.calls.map((c) => c.endpoint)).toEqual(['issuer', 'server']);
    expect(await credentialKeys()).toEqual([]); // nothing is created before the holder accepts

    const before = Date.now();
    acceptOffer();
    const done = await settled();
    unsubscribe();
    expect(states).toEqual(['loading', 'review', 'working', 'success']);
    expect(issuer.calls.map((c) => c.endpoint)).toEqual([
      'issuer',
      'server',
      'vc',
      'jwks',
      'token',
      'nonce',
      'credential',
    ]);

    // one key of its own, kept
    const [key, ...others] = await credentialKeys();
    expect(others).toEqual([]);
    const { kty, crv, x, y } = key!.publicJwk;

    // the token request
    const request = (endpoint: Endpoint) =>
      issuer.calls.find((c) => c.endpoint === endpoint)!.request;
    expect(request('token')).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    expect([...new URLSearchParams(request('token').body)]).toEqual([
      ['grant_type', 'urn:ietf:params:oauth:grant-type:pre-authorized_code'],
      ['pre-authorized_code', issuer.code],
    ]);
    expect(request('nonce')).toMatchObject({ method: 'POST', body: '' });
    expect(request('nonce').headers.Authorization).toBeUndefined();

    // the credential request and its proof
    expect(request('credential').headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: `DPoP ${issuer.accessToken}`,
    });
    const body = JSON.parse(request('credential').body) as Record<string, unknown>;
    expect(body).toEqual({
      credential_configuration_id: 'EmploymentCredential',
      proofs: { jwt: [expect.any(String)] },
    });
    const [h, p, s] = issuer.proofs[0]!.split('.') as [string, string, string];
    expect(decodePart(h)).toEqual({
      typ: 'openid4vci-proof+jwt',
      alg: 'ES256',
      jwk: { kty, crv, x, y },
    });
    const { iat, ...rest } = decodePart(p);
    expect(rest).toEqual({ aud: ISSUER, nonce: issuer.nonces[0] });
    expect(Math.abs(Number(iat) * 1000 - before)).toBeLessThan(5000);
    const publicKey = createPublicKey({ key: { kty, crv, x, y }, format: 'jwk' });
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);

    // stored, with the status the issuer has just signed
    if (done.step !== 'success') throw new Error(done.step);
    const stored = await vault.get(done.received.vaultId);
    expect(stored).toMatchObject({
      sdJwt: issuer.sdJwts[0],
      holderKid: key!.kid,
      credentialId: '3b9f0f6e-0000-4000-8000-000000000001',
      credentialType: 'EmploymentCredential',
      issuer: { id: ISSUER, name: ISSUER_NAME },
      holderDisplayName: CLAIMS.full_name,
      status: { value: 'valid', checkedAt: expect.any(String) },
    });
    expect(Date.parse(stored!.status!.checkedAt)).toBeGreaterThanOrEqual(before);
    expect(done.received.disclosed).toEqual(
      Object.entries(CLAIMS).map(([name, value]) => ({ name, value })),
    );
    expectNoSecrets();
  });

  it('a second credential gets a key of its own', async () => {
    await receive();
    issuer = new FakeIssuer();
    globalThis.fetch = issuer.fetch as unknown as typeof fetch;
    await receive();
    expect(await credentialKeys()).toHaveLength(2);
    expect(await vault.list()).toHaveLength(2);
  });

  it('without a signed issuer name and full name: the metadata name, then the host, and a dash', async () => {
    issuer.on('credential', (r) =>
      issuer.credential(r, { payload: { issuer_name: 7 }, claims: { employee_id: 'A-1' } }),
    );
    let done = await receive();
    if (done.step !== 'success') throw new Error(done.step);
    expect(await vault.get(done.received.vaultId)).toMatchObject({
      issuer: { name: ISSUER_NAME },
      holderDisplayName: '–',
    });
    issuer = new FakeIssuer();
    globalThis.fetch = issuer.fetch as unknown as typeof fetch;
    issuer.on('issuer', () => ({ json: { ...METADATA, display: undefined } }));
    issuer.on('credential', (r) => issuer.credential(r, { payload: { issuer_name: '' } }));
    done = await receive();
    if (done.step !== 'success') throw new Error(done.step);
    expect((await vault.get(done.received.vaultId))!.issuer.name).toBe('192.168.1.20:4000');
  });
});

describe('metadata', () => {
  const employment = METADATA.credential_configurations_supported.EmploymentCredential;
  const withConfiguration = (change: object) => ({
    ...METADATA,
    credential_configurations_supported: { EmploymentCredential: { ...employment, ...change } },
  });

  it.each<[string, Endpoint, () => FakeAnswer]>([
    [
      'another issuer',
      'issuer',
      () => ({ json: { ...METADATA, credential_issuer: `${ISSUER}/` } }),
    ],
    ['not JSON', 'issuer', () => ({ text: '{' })],
    ['an array', 'issuer', () => ({ json: [] })],
    ['too large', 'issuer', () => ({ text: JSON.stringify({ x: 'y'.repeat(70_000) }) })],
    ['no nonce endpoint', 'issuer', () => ({ json: { ...METADATA, nonce_endpoint: undefined } })],
    [
      'a credential endpoint elsewhere',
      'issuer',
      () => ({ json: { ...METADATA, credential_endpoint: 'http://192.168.1.99/c' } }),
    ],
    [
      'a nonce endpoint elsewhere',
      'issuer',
      () => ({ json: { ...METADATA, nonce_endpoint: 'http://192.168.1.20:4001/n' } }),
    ],
    [
      'the offered configuration is missing',
      'issuer',
      () => ({ json: { ...METADATA, credential_configurations_supported: {} } }),
    ],
    ['another format', 'issuer', () => ({ json: withConfiguration({ format: 'mso_mdoc' }) })],
    [
      'no key binding by jwk',
      'issuer',
      () => ({ json: withConfiguration({ cryptographic_binding_methods_supported: ['did:key'] }) }),
    ],
    [
      'no ES256 proofs',
      'issuer',
      () => ({
        json: withConfiguration({
          proof_types_supported: { jwt: { proof_signing_alg_values_supported: ['EdDSA'] } },
        }),
      }),
    ],
    ['no jwt proofs', 'issuer', () => ({ json: withConfiguration({ proof_types_supported: {} }) })],
    [
      'another signature algorithm',
      'issuer',
      () => ({ json: withConfiguration({ credential_signing_alg_values_supported: ['ES256'] }) }),
    ],
    [
      'two authorization servers',
      'issuer',
      () => ({ json: { ...METADATA, authorization_servers: [ISSUER, `${ORIGIN}/x`] } }),
    ],
    [
      'an authorization server elsewhere',
      'issuer',
      () => ({ json: { ...METADATA, authorization_servers: ['http://192.168.1.99/as'] } }),
    ],
    [
      'an authorization server that is not an address',
      'issuer',
      () => ({ json: { ...METADATA, authorization_servers: ['as'] } }),
    ],
    ['another authorization server', 'server', () => ({ json: { ...SERVER, issuer: ORIGIN } })],
    [
      'no anonymous access',
      'server',
      () => ({ json: { ...SERVER, 'pre-authorized_grant_anonymous_access_supported': false } }),
    ],
    [
      'no DPoP',
      'server',
      () => ({ json: { ...SERVER, dpop_signing_alg_values_supported: undefined } }),
    ],
    [
      'DPoP with other algorithms only',
      'server',
      () => ({ json: { ...SERVER, dpop_signing_alg_values_supported: ['EdDSA'] } }),
    ],
    [
      'no pre-authorised grant',
      'server',
      () => ({ json: { ...SERVER, grant_types_supported: ['authorization_code'] } }),
    ],
    [
      'a token endpoint elsewhere',
      'server',
      () => ({ json: { ...SERVER, token_endpoint: 'http://192.168.1.99/t' } }),
    ],
  ])('%s → unsupported, the code is not used', async (_name, endpoint, answer) => {
    issuer.on(endpoint, answer);
    expect(await review()).toEqual({ step: 'error', reason: 'unsupported', canRetry: false });
    expect(issuer.count('token')).toBe(0);
    retryReceiving(); // nothing to retry
    acceptOffer();
    expect(getReceiveState().step).toBe('error');
    await expectNothingKept();
  });

  it.each([
    ['several configurations', ['EmploymentCredential', 'KYCCredential']],
    ['none', []],
    ['an unknown type', ['DegreeCredential']],
  ])('%s offered → unsupported', async (_name, configurationIds) => {
    issuer.on('issuer', () => ({
      json: {
        ...METADATA,
        credential_configurations_supported: {
          ...METADATA.credential_configurations_supported,
          DegreeCredential: employment,
        },
      },
    }));
    expect(await review({ ...issuer.offer, configurationIds })).toMatchObject({
      reason: 'unsupported',
    });
  });

  it('an issuer identifier with a query cannot have a well-known address', async () => {
    const credentialIssuer = `${ISSUER}?x=1`;
    expect(await review({ ...issuer.offer, credentialIssuer })).toMatchObject({
      reason: 'unsupported',
    });
    expect(issuer.fetch).not.toHaveBeenCalled();
  });

  it.each<[string, Endpoint, () => FakeAnswer]>([
    ['no connection', 'issuer', networkDown],
    ['404', 'issuer', () => ({ status: 404, json: {} })],
    ['500', 'server', () => ({ status: 500, json: {} })],
    ['not a JSON response', 'issuer', () => ({ text: '<html>', type: 'text/html' })],
  ])('%s → network; Try again reads it again', async (_name, endpoint, answer) => {
    issuer.on(endpoint, answer);
    expect(await review()).toEqual({ step: 'error', reason: 'network', canRetry: true });
    issuer.on(endpoint, undefined);
    retryReceiving();
    expect((await settled()).step).toBe('review');
    acceptOffer();
    expect((await settled()).step).toBe('success');
  });

  it('optional members may be missing', async () => {
    issuer.on('issuer', () => ({
      json: {
        ...withConfiguration({
          credential_signing_alg_values_supported: undefined,
          credential_metadata: undefined,
        }),
        authorization_servers: [ISSUER],
        display: [{ locale: 'en' }],
      },
    }));
    issuer.on('server', () => ({ json: { ...SERVER, grant_types_supported: undefined } }));
    const state = await review();
    expect(state).toMatchObject({ step: 'review', plan: { claims: [], issuerDisplay: [] } });
  });

  it('nested claim paths and claims without a name are handled', async () => {
    const claims = [{ path: ['a'] }, { path: ['b', 'c'] }, { path: [null] }];
    issuer.on('issuer', () => ({ json: withConfiguration({ credential_metadata: { claims } }) }));
    expect(await review()).toMatchObject({ plan: { claims: [{ name: 'a', display: [] }] } });
  });

  it('a trailing slash of the identifier is not part of the well-known address', async () => {
    const fetchImpl = jest.fn(async () => Promise.reject(new Error('offline')));
    await loadIssuerPlan(
      { ...issuer.offer, credentialIssuer: `${ORIGIN}/tenant/` },
      { allowPrivateHttp: true, fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      `${ORIGIN}/.well-known/openid-credential-issuer/tenant`,
      expect.objectContaining({ redirect: 'error' }),
    );
  });

  it('http is refused in a release build', async () => {
    jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(false);
    expect(await review()).toMatchObject({ reason: 'unsupported' });
    expect(issuer.fetch).not.toHaveBeenCalled();
  });

  it('localised(): the language, else English, else the first, without hidden characters', () => {
    const texts = [{ name: 'A' }, { name: 'B', locale: 'en-GB' }, { name: 'C', locale: 'si' }];
    expect(localised(texts, 'si')).toBe('C');
    expect(localised(texts, 'ta')).toBe('B');
    expect(localised([{ name: 'A' }], 'si')).toBe('A');
    expect(localised([{ name: ` ${String.fromCodePoint(0x202e)}x ` }], 'en')).toBe('x');
    expect(localised([], 'en')).toBe('');
  });
});

describe('issuer keys (read before the code is used)', () => {
  it.each<[string, Endpoint, () => FakeAnswer]>([
    ['another issuer', 'vc', () => ({ json: { ...VC_ISSUER, issuer: ORIGIN } })],
    ['neither jwks nor jwks_uri', 'vc', () => ({ json: { issuer: ISSUER } })],
    ['both', 'vc', () => ({ json: { ...VC_ISSUER, jwks: { keys: [issuerJwk] } } })],
    [
      'keys elsewhere',
      'vc',
      () => ({ json: { issuer: ISSUER, jwks_uri: 'http://192.168.1.99/k' } }),
    ],
    ['no keys', 'jwks', () => ({ json: { keys: [] } })],
    [
      'only keys for something else',
      'jwks',
      () => ({
        json: {
          keys: [
            { kty: 'EC', kid: KID },
            { ...issuerJwk, use: 'enc' },
          ],
        },
      }),
    ],
  ])('%s → unsupported, the code is not used', async (_name, endpoint, answer) => {
    issuer.on(endpoint, answer);
    await expectProblem('unsupported');
    expect(issuer.count('token')).toBe(0);
  });

  it('cannot be reached → network, with a retry that works', async () => {
    issuer.on('jwks', networkDown);
    await expectProblem('network', true);
    expect(issuer.count('token')).toBe(0);
    issuer.on('jwks', undefined);
    retryReceiving();
    expect((await settled()).step).toBe('success');
  });

  it('inline keys work too', async () => {
    issuer.on('vc', () => ({ json: { issuer: ISSUER, jwks: { keys: [issuerJwk] } } }));
    expect((await receive()).step).toBe('success');
    expect(issuer.count('jwks')).toBe(0);
  });

  it('an unusable identifier', async () => {
    const plan = (await review()) as Extract<ReceiveState, { step: 'review' }>;
    const result = await loadIssuerKeys(
      { ...plan.plan, credentialIssuer: 'x' },
      { allowPrivateHttp: true },
    );
    expect(result).toEqual({ ok: false, reason: 'unsupported' });
  });
});

describe('token request', () => {
  it('invalid_grant (expired, used, cancelled) → used', async () => {
    issuer.on('token', () => ({ status: 400, json: { error: 'invalid_grant' } }));
    await expectProblem('used');
    expect(issuer.count('nonce')).toBe(0);
  });

  it.each<[string, FakeAnswer]>([
    ['another error', { status: 400, json: { error: 'invalid_request' } }],
    ['an error that is not an object', { status: 400, json: null }],
    ['no token', { json: { token_type: 'DPoP' } }],
    [
      'a token that is not a header value',
      { json: { access_token: 'a\r\nb', token_type: 'DPoP' } },
    ],
    // RFC 9449 section 5: not bound to the key, so not used
    ['a bearer token', { json: { access_token: 'abc', token_type: 'Bearer' } }],
    ['no token type', { json: { access_token: 'abc' } }],
    ['a refused DPoP proof', { status: 400, json: { error: 'invalid_dpop_proof' } }],
    ['not JSON', { text: 'x' }],
  ])('%s → failed', async (_name, answer) => {
    issuer.on('token', () => answer);
    await expectProblem('failed');
    expect(issuer.count('credential')).toBe(0);
  });

  it.each<[string, () => FakeAnswer]>([
    ['no connection', networkDown],
    ['429', () => ({ status: 429, json: {} })],
    ['503', () => ({ status: 503, json: {} })],
  ])('%s → network; the retry starts at the token step with a new key', async (_name, answer) => {
    issuer.on('token', answer);
    await expectProblem('network', true);
    expect(await credentialKeys()).toEqual([]);
    issuer.on('token', undefined);
    retryReceiving();
    expect((await settled()).step).toBe('success');
    expect(issuer.count('issuer')).toBe(1); // the metadata is not read again
    expect(issuer.count('token')).toBe(2);
    expect(await credentialKeys()).toHaveLength(1);
  });

  it('a retry after the code was used all the same → used', async () => {
    issuer.on('token', (r) => {
      void issuer.normal.token(r); // redeemed, but the answer is lost
      return networkDown();
    });
    await expectProblem('network', true);
    issuer.on('token', undefined);
    retryReceiving();
    expect(await settled()).toMatchObject({ reason: 'used', canRetry: false });
    await expectNothingKept();
  });

  it('no new key can be made → failed, the code is not used', async () => {
    jest.spyOn(keys, 'createKey').mockRejectedValueOnce(new keys.HolderKeyError('STORE_FAILED'));
    await expectProblem('failed');
    expect(issuer.count('token')).toBe(0);
  });
});

describe('DPoP (RFC 9449)', () => {
  const parts = (proof: string) => {
    const [header, payload] = proof.split('.') as [string, string];
    return { header: decodePart(header), payload: decodePart(payload) };
  };
  const proofsAt = (endpoint: Endpoint) =>
    issuer.dpopProofs.filter((sent) => sent.endpoint === endpoint).map(({ proof }) => parts(proof));

  it('token and credential requests carry a proof of the credential’s own key; the nonce request none', async () => {
    const before = Date.now() / 1000;
    expect((await receive()).step).toBe('success');
    expect(issuer.dpopProofs.map(({ endpoint }) => endpoint)).toEqual(['token', 'credential']);
    const [key] = await credentialKeys();
    const { kty, crv, x, y } = key!.publicJwk;
    for (const [endpoint, url] of [
      ['token', `${ISSUER}/token`],
      ['credential', `${ISSUER}/credential`],
    ] as const) {
      const [{ header, payload }] = proofsAt(endpoint) as [ReturnType<typeof parts>];
      expect(header).toEqual({ typ: 'dpop+jwt', alg: 'ES256', jwk: { kty, crv, x, y } });
      expect(payload).toEqual({
        jti: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
        htm: 'POST',
        htu: url,
        iat: expect.any(Number),
        ...(endpoint === 'credential'
          ? { ath: createHash('sha256').update(issuer.accessToken).digest('base64url') }
          : {}),
      });
      expect(Math.abs(Number(payload.iat) - before)).toBeLessThan(5);
    }
    // the key proof uses the same key, and so does the credential
    expect(parts(issuer.proofs[0]!).header.jwk).toEqual({ kty, crv, x, y });
    const jtis = issuer.dpopProofs.map(({ proof }) => parts(proof).payload.jti);
    expect(new Set(jtis).size).toBe(jtis.length);
    expect(issuer.calls.find((c) => c.endpoint === 'nonce')!.request.headers.DPoP).toBeUndefined();
    expectNoSecrets();
  });

  it('use_dpop_nonce at the token endpoint: once more with the nonce, a new jti, the same key and code', async () => {
    issuer.requireDpopNonce = true;
    expect((await receive()).step).toBe('success');
    expect(issuer.calls.map((c) => c.endpoint)).toEqual([
      'issuer',
      'server',
      'vc',
      'jwks',
      'token',
      'token',
      'nonce', // its DPoP nonce (OpenID4VCI §7.2) saves the credential request a round trip
      'credential',
    ]);
    const [first, second] = proofsAt('token') as [
      ReturnType<typeof parts>,
      ReturnType<typeof parts>,
    ];
    expect(first.payload.nonce).toBeUndefined();
    expect(second.payload.nonce).toBe(issuer.dpopNonces[0]);
    expect(second.payload.jti).not.toBe(first.payload.jti);
    expect(second.header).toEqual(first.header);
    const bodies = issuer.calls.filter((c) => c.endpoint === 'token').map((c) => c.request.body);
    expect(bodies[0]).toBe(bodies[1]);
    expect(proofsAt('credential')[0]!.payload.nonce).toBe(issuer.dpopNonces[1]);
    expect(await credentialKeys()).toHaveLength(1);
    expectNoSecrets();
  });

  it.each(['body', 'challenge'])(
    'use_dpop_nonce at the credential endpoint (in the %s): once more, the c_nonce is not asked for again',
    async (where) => {
      let asked = 0;
      let nonce = '';
      issuer.on('credential', (request) => {
        asked += 1;
        if (asked > 1) return issuer.normal.credential(request);
        const headers = issuer.giveDpopNonce('credential');
        nonce = headers['dpop-nonce']!;
        return where === 'body'
          ? { status: 401, json: { error: 'use_dpop_nonce' }, headers }
          : {
              status: 401,
              text: 'null',
              headers: {
                ...headers,
                'www-authenticate': 'DPoP error="use_dpop_nonce", algs="ES256"',
              },
            };
      });
      expect((await receive()).step).toBe('success');
      const [first, second] = proofsAt('credential');
      expect(first!.payload.nonce).toBeUndefined();
      expect(second!.payload.nonce).toBe(nonce);
      expect(second!.payload.ath).toBe(first!.payload.ath);
      expect(issuer.nonces).toHaveLength(1);
    },
  );

  it.each<['token' | 'credential', ReceiveProblem]>([
    ['token', 'failed'],
    ['credential', 'failed'],
  ])('%s: use_dpop_nonce again and again → %s after one retry', async (endpoint, reason) => {
    issuer.on(endpoint, () => ({
      status: endpoint === 'token' ? 400 : 401,
      json: { error: 'use_dpop_nonce' },
      headers: issuer.giveDpopNonce(endpoint),
    }));
    await expectProblem(reason);
    expect(issuer.count(endpoint)).toBe(2);
  });

  it.each<[string, Record<string, string>]>([
    ['without a nonce', {}],
    ['with a malformed nonce', { 'dpop-nonce': 'two nonces' }],
    ['with a huge nonce', { 'dpop-nonce': 'x'.repeat(513) }],
    ['with an empty nonce', { 'dpop-nonce': '' }],
  ])('use_dpop_nonce %s: no retry', async (_name, headers) => {
    issuer.on('token', () => ({ status: 400, json: { error: 'use_dpop_nonce' }, headers }));
    await expectProblem('failed');
    expect(issuer.count('token')).toBe(1);
  });

  it('the same nonce again is no reason to repeat', async () => {
    issuer.on('token', () => ({
      status: 400,
      json: { error: 'use_dpop_nonce' },
      headers: { 'dpop-nonce': 'same' },
    }));
    await expectProblem('failed');
    expect(issuer.count('token')).toBe(2); // none → "same" (repeated) → "same"
  });

  it('a use_dpop_nonce that is not an error status, or an unreadable answer, is not followed', async () => {
    issuer.on('token', () => ({
      json: { error: 'use_dpop_nonce' },
      headers: { 'dpop-nonce': 'n' },
    }));
    await expectProblem('failed');
    expect(issuer.count('token')).toBe(1);
    issuer.on('token', () => ({ status: 400, text: '{', headers: { 'dpop-nonce': 'n' } }));
    await expectProblem('failed');
    expect(issuer.count('token')).toBe(2);
  });

  it('a nonce that comes with a success is used for the next request of that server', async () => {
    issuer.on('nonce', async (request) => ({
      ...(await issuer.normal.nonce(request)),
      headers: { 'dpop-nonce': 'from-the-nonce-endpoint' },
    }));
    expect((await receive()).step).toBe('success');
    expect(proofsAt('token')[0]!.payload.nonce).toBeUndefined(); // section 9: another server's
    expect(proofsAt('credential')[0]!.payload.nonce).toBe('from-the-nonce-endpoint');
  });

  it('the retry after invalid_nonce has a new DPoP proof, too', async () => {
    let refused = 0;
    issuer.on('credential', (r) => {
      refused += 1;
      return refused === 1
        ? { status: 400, json: { error: 'invalid_nonce' } }
        : issuer.normal.credential(r);
    });
    expect((await receive()).step).toBe('success');
    const [first, second] = proofsAt('credential');
    expect(second!.payload.jti).not.toBe(first!.payload.jti);
  });

  it('the query of an endpoint is not part of htu', async () => {
    issuer.on('server', () => ({ json: { ...SERVER, token_endpoint: `${ISSUER}/token?x=1` } }));
    await review();
    acceptOffer();
    await settled(); // the fake issuer does not know that address; the proof is what counts
    expect(issuer.fetch.mock.calls.at(-1)![0]).toBe(`${ISSUER}/token?x=1`);
    const { headers } = issuer.fetch.mock.calls.at(-1)![1] as { headers: Record<string, string> };
    expect(parts(headers.DPoP!).payload.htu).toBe(`${ISSUER}/token`);
  });

  it('a lock during the nonce retry: the key is deleted, nothing is saved', async () => {
    issuer.requireDpopNonce = true;
    let calls = 0;
    issuer.on('token', async (request) => {
      calls += 1;
      const answer = await issuer.normal.token(request);
      if (calls === 1) {
        vault.closeVault();
        abortReceiving();
      }
      return answer;
    });
    await review();
    acceptOffer();
    expect(await settled()).toMatchObject({ reason: 'interrupted' });
    await quiet();
    expect(calls).toBe(1); // the retry was not sent
    vault.openVault();
    await expectNothingKept();
  });
});

describe('after the code was used there is no retry', () => {
  it.each<[string, Endpoint, () => FakeAnswer, ReceiveProblem]>([
    ['nonce: connection lost', 'nonce', networkDown, 'lost'],
    ['nonce: refused', 'nonce', () => ({ status: 500, json: {} }), 'failed'],
    ['nonce: missing', 'nonce', () => ({ json: {} }), 'failed'],
    ['credential: connection lost', 'credential', networkDown, 'lost'],
    [
      'credential: denied',
      'credential',
      () => ({ status: 400, json: { error: 'credential_request_denied' } }),
      'failed',
    ],
    [
      'credential: token refused',
      'credential',
      () => ({ status: 401, json: { error: 'invalid_token' } }),
      'failed',
    ],
    [
      'credential: 503',
      'credential',
      () => ({ status: 503, json: { error: 'temporarily_unavailable' } }),
      'failed',
    ],
    [
      'credential: too large',
      'credential',
      () => ({ text: JSON.stringify({ x: 'y'.repeat(300_000) }) }),
      'lost',
    ],
    ['credential: none', 'credential', () => ({ json: { credentials: [] } }), 'unverified'],
    [
      'credential: two',
      'credential',
      () => ({ json: { credentials: [{ credential: 'a' }, { credential: 'b' }] } }),
      'unverified',
    ],
    [
      'credential: not a string',
      'credential',
      () => ({ json: { credentials: [{ credential: {} }] } }),
      'unverified',
    ],
    ['credential: null', 'credential', () => ({ json: { credentials: [null] } }), 'unverified'],
    [
      'credential: not an array',
      'credential',
      () => ({ json: { credentials: 'x' } }),
      'unverified',
    ],
  ])('%s', async (_name, endpoint, answer, reason) => {
    issuer.on(endpoint, answer);
    await expectProblem(reason);
    retryReceiving();
    expect(getReceiveState()).toMatchObject({ step: 'error', reason });
    expect(issuer.count('token')).toBe(1);
  });

  it.each(['invalid_proof', 'invalid_nonce'])('%s: once more with a fresh nonce', async (error) => {
    let refused = 0;
    issuer.on('credential', (r) => {
      refused += 1;
      return refused === 1 ? { status: 400, json: { error } } : issuer.normal.credential(r);
    });
    expect((await receive()).step).toBe('success');
    expect(issuer.nonces).toHaveLength(2);
    const used = issuer.proofs.map((proof) => decodePart(proof.split('.')[1]!).nonce);
    expect(used).toEqual(issuer.nonces);
    expect(issuer.count('token')).toBe(1);
  });

  it.each(['invalid_proof', 'invalid_nonce'])('%s twice → failed', async (error) => {
    issuer.on('credential', () => ({ status: 400, json: { error } }));
    await expectProblem('failed');
    expect(issuer.count('credential')).toBe(2);
  });

  it('the vault cannot store it → not-saved', async () => {
    jest.spyOn(vault, 'put').mockRejectedValueOnce(new VaultStoreError());
    await expectProblem('not-saved');
  });
});

describe('a lost credential response (Decision 032)', () => {
  /** The issuer handles the request, but its answer does not arrive. */
  const loseAnswers = (times: number) => {
    let lost = 0;
    issuer.on('credential', async (request) => {
      const answer = await issuer.normal.credential(request);
      lost += 1;
      return lost <= times ? networkDown() : answer;
    });
  };
  const payloads = (proofs: string[]) => proofs.map((proof) => decodePart(proof.split('.')[1]!));

  it('is asked for once more: fresh nonce and proofs, the same key and token; then stored once', async () => {
    issuer.requireDpopNonce = true;
    loseAnswers(1);
    expect((await receive()).step).toBe('success');
    expect(issuer.calls.map((c) => c.endpoint).slice(-4)).toEqual([
      'nonce',
      'credential',
      'nonce',
      'credential',
    ]);
    expect(issuer.sdJwts).toHaveLength(2);
    const [first, second] = payloads(issuer.proofs);
    expect([first!.nonce, second!.nonce]).toEqual(issuer.nonces);
    const heads = issuer.proofs.map((proof) => proof.split('.')[0]);
    expect(heads[0]).toBe(heads[1]); // the same key
    const dpop = issuer.dpopProofs.filter((sent) => sent.endpoint === 'credential');
    const [one, two] = payloads(dpop.map(({ proof }) => proof));
    expect(two!.jti).not.toBe(one!.jti);
    expect(two!.nonce).not.toBe(one!.nonce);
    expect(two!.ath).toBe(one!.ath);
    const tokens = issuer.calls
      .filter((c) => c.endpoint === 'credential')
      .map((c) => c.request.headers.Authorization);
    expect(new Set(tokens)).toEqual(new Set([`DPoP ${issuer.accessToken}`]));
    expect(issuer.count('token')).toBe(2); // use_dpop_nonce, then the one that counted
    // one credential, one key: the copy that arrived
    expect(await vault.list()).toHaveLength(1);
    const [item] = await vault.list();
    expect((await vault.get(item!.id))!.sdJwt).toBe(issuer.sdJwts[1]);
    expect(await credentialKeys()).toHaveLength(1);
    expectNoSecrets();
  });

  it('lost again: the existing message, nothing kept, no third request', async () => {
    loseAnswers(2);
    await expectProblem('lost');
    expect(issuer.count('credential')).toBe(2);
  });

  it('an answer that is not JSON (a proxy’s error page) counts as lost', async () => {
    let calls = 0;
    issuer.on('credential', async (request) => {
      calls += 1;
      return calls === 1
        ? { status: 502, text: '<html>', type: 'text/html' }
        : issuer.normal.credential(request);
    });
    expect((await receive()).step).toBe('success');
  });

  it.each<[string, () => FakeAnswer]>([
    ['refused', () => ({ status: 400, json: { error: 'credential_request_denied' } })],
    ['used up', () => ({ status: 401, json: { error: 'invalid_token' } })],
  ])('the repetition is %s → failed', async (_name, answer) => {
    let calls = 0;
    issuer.on('credential', () => {
      calls += 1;
      return calls === 1 ? networkDown() : answer();
    });
    await expectProblem('failed');
    expect(calls).toBe(2);
  });

  it('a lost answer and a refused nonce are counted apart', async () => {
    let calls = 0;
    issuer.on('credential', async (request) => {
      calls += 1;
      if (calls === 1) return { status: 400, json: { error: 'invalid_nonce' } };
      if (calls === 2) return networkDown();
      return issuer.normal.credential(request);
    });
    expect((await receive()).step).toBe('success');
    expect(calls).toBe(3);
  });

  it('the nonce request before the repetition fails: the existing message', async () => {
    loseAnswers(1);
    let asked = 0;
    issuer.on('nonce', (request) => {
      asked += 1;
      return asked === 1 ? issuer.normal.nonce(request) : networkDown();
    });
    await expectProblem('lost');
    expect(issuer.count('credential')).toBe(1);
  });

  it('no repetition once the token has expired', async () => {
    issuer.on('token', async (request) => {
      const answer = await issuer.normal.token(request);
      return { json: { ...(answer.json as object), expires_in: 0 } };
    });
    loseAnswers(1);
    await expectProblem('lost');
    expect(issuer.count('credential')).toBe(1);
  });

  it('an issuer that does not say how long the token lives is asked again', async () => {
    issuer.on('token', async (request) => {
      const answer = await issuer.normal.token(request);
      return { json: { ...(answer.json as object), expires_in: undefined } };
    });
    loseAnswers(1);
    expect((await receive()).step).toBe('success');
  });

  it.each(['while it is lost', 'during the pause'])('a lock %s: no repetition', async (when) => {
    const lockNow = () => {
      vault.closeVault();
      abortReceiving();
    };
    issuer.on('credential', async () => {
      if (when === 'while it is lost') lockNow();
      else setTimeout(lockNow, 5);
      return networkDown();
    });
    await review();
    acceptOffer();
    expect(await settled()).toMatchObject({ reason: 'interrupted' });
    await quiet();
    expect(issuer.count('credential')).toBe(1);
    vault.openVault();
    await expectNothingKept();
  });
});

describe('verification before saving', () => {
  const kept = async (options: SdJwtOptions, change: (sdJwt: string) => string = (s) => s) => {
    const put = jest.spyOn(vault, 'put');
    issuer.on('credential', (r) => {
      const answer = issuer.credential(r, options);
      const { credentials } = answer.json as { credentials: [{ credential: string }] };
      return { json: { credentials: [{ credential: change(credentials[0].credential) }] } };
    });
    await expectProblem('unverified');
    expect(put).not.toHaveBeenCalled();
  };
  const now = () => Math.floor(Date.now() / 1000);
  const jwt = (sdJwt: string) => sdJwt.split('~')[0]!;
  const replace = (sdJwt: string, index: number, part: string) => {
    const parts = jwt(sdJwt).split('.');
    parts[index] = part;
    return [parts.join('.'), ...sdJwt.split('~').slice(1)].join('~');
  };

  it.each<[string, SdJwtOptions]>([
    ['signed by another key', { signWith: otherRsa.privateKey }],
    ['a kid the issuer does not publish', { header: { kid: 'other' } }],
    ['no kid', { header: { kid: undefined } }],
    ['another algorithm', { header: { alg: 'RS512' } }],
    ['alg none', { header: { alg: 'none' } }],
    ['another typ', { header: { typ: 'JWT' } }],
    ['no typ', { header: { typ: undefined } }],
    // a whole credential, signed by the issuer: only its typ is wrong (Decision 033)
    ['the typ of a status answer', { header: { typ: 'univault-status+jwt' } }],
    ['a critical extension', { header: { crit: ['x'] } }],
    ['another iss', { payload: { iss: `${ISSUER}x` } }],
    ['another vct', { payload: { vct: 'urn:univault:vct:KYCCredential:1' } }],
    ['no cnf', { payload: { cnf: undefined } }],
    ['cnf without a jwk', { payload: { cnf: { kid: 'x' } } }],
    [
      'another holder key',
      { payload: { cnf: { jwk: { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' } } } },
    ],
    ['no id', { payload: { jti: undefined } }],
    ['no iat', { payload: { iat: 'now' } }],
    ['no exp', { payload: { exp: undefined } }],
    ['an impossible exp', { payload: { exp: 1e300 } }],
    ['expired', { payload: { exp: Math.floor(Date.now() / 1000) - 120 } }],
    ['expired a moment ago', { payload: { exp: Math.floor(Date.now() / 1000) - 5 } }],
    ['not valid yet', { payload: { nbf: Math.floor(Date.now() / 1000) + 600 } }],
    ['from the future', { payload: { iat: Math.floor(Date.now() / 1000) + 600 } }],
    ['another disclosure hash', { payload: { _sd_alg: 'md5' } }],
    ['no digests', { payload: { _sd: [] } }],
  ])('%s', async (_name, options) => kept(options));

  it.each<[string, (sdJwt: string) => string]>([
    [
      'a changed payload',
      (s) => replace(s, 1, b64({ ...decodePart(jwt(s).split('.')[1]!), jti: 'z' })),
    ],
    [
      'a changed signature',
      (s) =>
        replace(
          s,
          2,
          jwt(s)
            .split('.')[2]!
            .replace(/^./, (c) => (c === 'A' ? 'B' : 'A')),
        ),
    ],
    [
      'a changed disclosure',
      (s) => s.replace(/~[^~]+~/, `~${b64(['salt', 'full_name', 'Mallory'])}~`),
    ],
    ['an added disclosure', (s) => `${s}${b64(['salt', 'role', 'admin'])}~`],
    ['a key-binding JWT attached', (s) => `${s}a.b.c`],
    ['only the JWT', jwt],
    ['not an SD-JWT', () => 'hello~'],
    [
      'a status answer of the same issuer and key',
      () => {
        const iat = Math.floor(Date.now() / 1000);
        const payload = { iss: ISSUER, iat, exp: iat + 300, nonce: 'A'.repeat(22), statuses: [] };
        return `${signAsIssuer({ alg: 'RS256', typ: 'univault-status+jwt', kid: KID }, payload)}~`;
      },
    ],
    ['a header that is not an object', () => `${b64('null')}.${b64({})}.x~`],
    ['empty', () => ''],
  ])('%s', async (_name, change) => kept({}, change));

  it('a verifier that fails unexpectedly counts as refused', async () => {
    const holderKey = {} as keys.HolderPublicJwk;
    const expected = { issuer: ISSUER, vct: VCT, keys: [issuerJwk], holderKey, now: now() };
    const broken = new Proxy(issuerJwk, {
      get: (target, member) => {
        if (member === 'n') throw new Error('boom');
        return Reflect.get(target, member) as unknown;
      },
    });
    const token = issueSdJwt({});
    expect(await verifyReceivedCredential(token, { ...expected, keys: [broken] })).toBeNull();
  });
});

describe('lock and leaving', () => {
  const lock = () => {
    vault.closeVault(); // as VaultLockBridge and PendingOfferLock do
    abortReceiving();
  };

  it.each<Endpoint>(['vc', 'jwks', 'token', 'nonce', 'credential'])(
    'a lock during the %s request: the key is deleted, nothing is saved',
    async (endpoint) => {
      await review();
      issuer.on(endpoint, async (r) => {
        const answer = await issuer.normal[endpoint](r);
        lock();
        return answer;
      });
      acceptOffer();
      expect(await settled()).toEqual({ step: 'error', reason: 'interrupted', canRetry: false });
      await quiet();
      expect(getReceiveState()).toMatchObject({ reason: 'interrupted' });
      vault.openVault();
      await expectNothingKept();
    },
  );

  it('a lock just before saving: nothing is saved', async () => {
    await review();
    const real = vault.put;
    jest.spyOn(vault, 'put').mockImplementationOnce((...args) => {
      lock();
      return real(...args);
    });
    acceptOffer();
    expect(await settled()).toMatchObject({ reason: 'interrupted' });
    await quiet();
    vault.openVault();
    await expectNothingKept();
  });

  it('a lock in the instant of saving: saved, with its key, and no false message', async () => {
    await review();
    const real = vault.put;
    jest.spyOn(vault, 'put').mockImplementationOnce(async (...args) => {
      const id = await real(...args);
      lock();
      return id;
    });
    acceptOffer();
    // locked in the instant of saving: no message, and nothing to wait for on the screen
    for (let i = 0; i < 500 && getReceiveState().step !== 'none'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(getReceiveState()).toEqual({ step: 'none' });
    vault.openVault();
    expect(await vault.list()).toHaveLength(1);
    expect(await credentialKeys()).toHaveLength(1);
  });

  it('the vault itself says so: put() after its write survives a lock, before it does not', async () => {
    await receive();
    const [item] = await vault.list();
    const stored = (await vault.get(item!.id))!;
    const { status: _status, v: _v, ...record } = stored;
    const running = vault.put({ ...record, credentialId: 'other' });
    vault.closeVault();
    await expect(running).rejects.toThrow();
    vault.openVault();
    expect(await vault.list()).toHaveLength(1);
  });

  it('a lock while loading, at the review, on an error and on the success screen: forgotten', async () => {
    startReceiving(issuer.offer);
    lock();
    expect(getReceiveState()).toEqual({ step: 'none' });
    await quiet();
    expect(getReceiveState()).toEqual({ step: 'none' });
    vault.openVault();

    await review();
    lock();
    expect(getReceiveState()).toEqual({ step: 'none' });
    acceptOffer();
    expect(getReceiveState()).toEqual({ step: 'none' });
    vault.openVault();

    await receive();
    expect(getReceiveState().step).toBe('success');
    lock();
    expect(getReceiveState()).toEqual({ step: 'none' });
  });

  it('decline: everything is forgotten, nothing was sent', async () => {
    await review();
    endReceiving();
    expect(getReceiveState()).toEqual({ step: 'none' });
    acceptOffer();
    retryReceiving();
    await quiet();
    expect(issuer.calls.map((c) => c.endpoint)).toEqual(['issuer', 'server']);
    await expectNothingKept();
  });

  it('a new offer replaces the one before', async () => {
    startReceiving({ ...issuer.offer, preAuthorizedCode: 'old' });
    expect((await review()).step).toBe('review');
    acceptOffer();
    expect((await settled()).step).toBe('success');
  });

  it('a key that cannot be deleted at once does not hide the problem', async () => {
    issuer.on('credential', networkDown);
    jest.spyOn(keys, 'deleteKey').mockRejectedValueOnce(new keys.HolderKeyError('STORE_FAILED'));
    expect(await receive()).toMatchObject({ reason: 'lost' });
  });
});

it('nothing is logged, whatever happens', async () => {
  const spies = (['log', 'info', 'debug', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(console, level).mockImplementation(() => undefined),
  );
  await receive();
  issuer.on('credential', () => ({ status: 400, json: { error: issuer.accessToken } }));
  await receive();
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
});
