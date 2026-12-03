/**
 * Verification requests (OpenID4VP 1.0, Decision 041): the scanned link, the fetch, the platform's attestation, the
 * verifier's signature, every claim that must hold, DCQL, and which credentials answer.
 */
import * as appInfo from '../src/config/app-info';
import {
  answers,
  isClaimSet,
  optionalClaims,
  parseDcql,
  readDcql,
  requiredClaims,
  typeOfVct,
} from '../src/verifier/dcql';
import { parseRequestLink } from '../src/verifier/parse-request';
import { loadVerificationRequest, sendDecline } from '../src/verifier/verification-request';
import {
  clearPlatformKeysCache,
  fetchVerifierIdentity,
  PLATFORM_KEYS_TTL_MS,
  verifyAttestedRequest,
} from '../src/verifier/verifier-identity';
import {
  CLIENT_ID,
  dcql,
  EMPLOYMENT,
  jws,
  KYC,
  link,
  newKey,
  NONCE,
  optionalDcql,
  PLATFORM,
  PLATFORM_URL,
  platformKey,
  REQUEST_URI,
  requestObject,
  RequestWorld,
  RESPONSE_URI,
  STATE,
  strangerKey,
  VERIFIER_ID,
  type Changes,
} from './request-helpers';

const DEV = { allowPrivateHttp: true };
const LINK = { clientId: CLIENT_ID, requestUri: REQUEST_URI };
const REQUEST_TYPE = 'application/oauth-authz-req+jwt';
const NOW = 1_796_000_000;
const now = () => NOW * 1000;
const realFetch = globalThis.fetch;
let world: RequestWorld;

beforeEach(() => {
  process.env.EXPO_PUBLIC_API_BASE_URL = `${PLATFORM}/api/v1`;
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
  world = new RequestWorld({ at: NOW });
  globalThis.fetch = world.fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  jest.restoreAllMocks();
});
const load = (over: Partial<typeof LINK> = {}) =>
  loadVerificationRequest({ ...LINK, ...over }, { now });
const problem = async (changes?: Changes) => {
  if (changes) world.change({ at: NOW, ...changes });
  const result = await load();
  return result.ok ? 'ok' : result.problem;
};

// ---------------------------------------------------------------------------
describe('sendDecline (OpenID4VP 1.0 §8.5)', () => {
  it('posts access_denied and the state, form-encoded, to the response_uri; true when taken', async () => {
    world.answers[RESPONSE_URI] = { text: '{}' };
    expect(await sendDecline({ responseUri: RESPONSE_URI, state: STATE })).toBe(true);
    expect(world.posted).toEqual([
      {
        url: RESPONSE_URI,
        type: 'application/x-www-form-urlencoded',
        body: `error=access_denied&state=${STATE}`,
      },
    ]);
  });

  it('without a state: the error alone', async () => {
    world.answers[RESPONSE_URI] = { text: '{}' };
    expect(await sendDecline({ responseUri: RESPONSE_URI, state: null })).toBe(true);
    expect(world.posted[0]!.body).toBe('error=access_denied');
  });

  it('refused, no connection, or a fetch that throws: false, never an exception', async () => {
    world.answers[RESPONSE_URI] = {
      status: 400,
      text: '{"error":"invalid_request","error_description":"This request is not available"}',
    };
    expect(await sendDecline({ responseUri: RESPONSE_URI, state: STATE })).toBe(false);
    world.answers[RESPONSE_URI] = new TypeError('Network request failed');
    expect(await sendDecline({ responseUri: RESPONSE_URI, state: STATE })).toBe(false);
    jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockImplementation(() => {
      throw new Error('broken');
    });
    expect(await sendDecline({ responseUri: RESPONSE_URI, state: STATE })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('parseRequestLink', () => {
  const reason = (raw: string, options = DEV) => {
    const result = parseRequestLink(raw, options);
    return result.ok ? result.link : result.reason;
  };
  const uri = (request_uri: string) => link({ client_id: CLIENT_ID, request_uri });

  it('a link by reference with a verifier attestation', () => {
    expect(reason(link())).toEqual(LINK);
    expect(reason(`  ${link().replace('openid4vp://?', 'OPENID4VP:///?')}\n`)).toEqual(LINK);
    // §5: other parameters are ignored, only the signed request counts; request_uri_method may be "get" (the default)
    expect(reason(`${link()}&request_uri_method=get&nonce=x`)).toEqual(LINK);
    // POST (§5.10, with a wallet_nonce) is not supported: refused rather than silently fetched with GET
    expect(reason(`${link()}&request_uri_method=post`)).toBe('request-unsupported');
  });

  it.each([
    ['no parameters', 'openid4vp://'],
    ['a broken query', 'openid4vp://?=x'],
    ['bad escaping', 'openid4vp://?client_id=%E0%A4%A'],
    ['no client_id', link({ request_uri: REQUEST_URI })],
    ['an empty client_id', link({ client_id: '', request_uri: REQUEST_URI })],
    [
      'a huge client_id',
      link({ client_id: `verifier_attestation:${'x'.repeat(2048)}`, request_uri: REQUEST_URI }),
    ],
    ['no request_uri', link({ client_id: CLIENT_ID })],
    ['a name twice', `${link()}&client_id=x`],
    ['a request_uri that is no address', uri('urn:x')],
    ['user info in the request_uri', uri('https://a@b.example/r')],
  ])('%s is malformed', (_label, raw) => {
    expect(reason(raw)).toBe('request-malformed');
  });

  it.each<[string, Record<string, string>]>([
    ['request', { client_id: CLIENT_ID, request: 'eyJ' }],
    [
      'request next to request_uri',
      { client_id: CLIENT_ID, request_uri: REQUEST_URI, request: 'eyJ' },
    ],
    ['dcql_query', { client_id: CLIENT_ID, dcql_query: '{}' }],
    ['response_type', { client_id: CLIENT_ID, response_type: 'vp_token' }],
  ])('a request by value (%s) is refused', (_label, params) => {
    expect(reason(link(params))).toBe('request-by-value');
  });

  it.each([
    'redirect_uri:https://x.example/r',
    'x509_hash:abc',
    'x509_san_dns:x.example',
    'decentralized_identifier:did:x',
    'openid_federation:https://x.example',
    'origin:https://x.example',
    VERIFIER_ID,
    'example-client',
    'VERIFIER_ATTESTATION:x',
  ])('the client identifier %s is not supported', (client_id) => {
    expect(reason(link({ client_id, request_uri: REQUEST_URI }))).toBe('request-unsupported');
  });

  it.each(['openid://?x=1', 'haip://?x=1', 'mdoc-openid4vp://?x=1'])('%s: not supported', (raw) => {
    expect(reason(raw)).toBe('request-unsupported');
  });

  it('anything that is not a request link: an offer, a name twice, a wallet without a platform', () => {
    expect(
      reason('openid-credential-offer://?credential_offer_uri=https%3A%2F%2Fexample.com%2Fo'),
    ).toBe('request-unsupported');
    expect(reason(`${link()}&client_id=x`)).toBe('request-malformed');
    process.env.EXPO_PUBLIC_API_BASE_URL = '';
    expect(reason(link())).toBe('request-unsupported');
  });

  it('too large, before anything is read', () => {
    expect(reason(`${link()}&x=${'7'.repeat(5000)}`)).toBe('too-large');
    expect(reason(`${link()}&x=${'ක'.repeat(1400)}`)).toBe('too-large');
  });

  it('https; http only to the wallet’s own platform (EXPO_PUBLIC_API_BASE_URL), never to another address', () => {
    expect(reason(link())).toEqual(LINK); // the platform is http://192.168.1.20:4000 here
    expect(reason(uri('http://192.168.1.99:4000/api/v1/verifications/x/request'))).toBe(
      'request-insecure',
    );
    expect(reason(uri('http://192.168.1.20:4001/r'))).toBe('request-insecure');
    expect(reason(uri('http://shop.example/r'))).toBe('request-insecure');
    expect(reason(uri('https://shop.example/r'), { allowPrivateHttp: false })).toMatchObject({
      requestUri: 'https://shop.example/r',
    });
  });
});

// ---------------------------------------------------------------------------
describe('loadVerificationRequest', () => {
  it('a genuine request: who asks, for what, and what the answer needs', async () => {
    expect(await load()).toEqual({
      ok: true,
      request: {
        identity: expect.objectContaining({
          verifierId: VERIFIER_ID,
          displayName: 'Lanka Talent Bridge (Demo)',
          host: 'lanka-talent-bridge.example',
          purpose: 'To check where you work before a job interview.',
          isVerified: true,
        }),
        queries: parseDcql(dcql()),
        purpose: { templateId: 'employment-verification', version: 1 },
        clientId: CLIENT_ID,
        nonce: NONCE,
        state: STATE,
        responseUri: RESPONSE_URI,
        endsAt: (NOW + 300) * 1000,
      },
    });
    expect(world.asked).toEqual([
      { url: REQUEST_URI, method: 'GET', accept: 'application/oauth-authz-req+jwt' },
      { url: PLATFORM_URL, method: 'GET', accept: 'application/json' },
    ]);
  });

  it('uses the real clock, and state is optional', async () => {
    world.change({ payload: { state: undefined } });
    const result = await loadVerificationRequest(LINK);
    expect(result.ok && result.request.state).toBeNull();
    expect((await verifyAttestedRequest(requestObject(), CLIENT_ID)).ok).toBe(true);
  });

  it('the countdown does not depend on the phone’s clock being right', async () => {
    const late = () => (NOW + 400) * 1000; // by the phone's clock the request would be over
    const result = await loadVerificationRequest(LINK, { now: late });
    expect(result.ok && result.request.endsAt).toBe((NOW + 400 + 300) * 1000);
  });

  const SHOP = `${PLATFORM}/api/v1/verifiers/shop-a`;
  const EVIL = 'https://evil.example/r';
  const OTHER_PORT = 'http://192.168.1.20:4001/r';
  it.each<[string, Changes]>([
    ['signed by another key', { requestBy: strangerKey }],
    [
      'signed by another key under the attested kid',
      { requestBy: strangerKey, header: { kid: requestKid() } },
    ],
    ['an attestation of another platform key', { attestedBy: strangerKey }],
    [
      'an attestation of a stranger under the platform’s kid',
      { attestedBy: strangerKey, attestationHeader: { kid: platformKey.jwk.kid } },
    ],
    [
      'a key that attests itself',
      {
        attestedBy: strangerKey,
        requestBy: strangerKey,
        attestation: { cnf: { jwk: strangerKey.jwk } },
      },
    ],
    ['no attestation', { header: { jwt: undefined } }],
    ['an attestation that is no text', { header: { jwt: 1 } }],
    ['another typ of the request', { header: { typ: 'JWT' } }],
    ['another typ of the attestation', { attestationHeader: { typ: 'univault-verifier+jwt' } }],
    ['an attestation for another verifier', { attestation: { sub: SHOP } }],
    ['an attestation with the prefix in sub', { attestation: { sub: CLIENT_ID } }],
    ['an attestation by another issuer', { attestation: { iss: 'https://evil.example' } }],
    ['an attestation without a key', { attestation: { cnf: {} } }],
    ['an attestation without addresses', { attestation: { redirect_uris: [] } }],
    ['an attestation without a name', { attestation: { display_name: '' } }],
    ['an http website', { attestation: { website: 'http://x.example/' } }],
    [
      'another client_id in the request',
      { payload: { client_id: `verifier_attestation:${SHOP}` } },
    ],
    ['a client_id without its prefix', { payload: { client_id: VERIFIER_ID } }],
    ['another audience', { payload: { aud: 'https://x.example' } }],
    ['no nonce', { payload: { nonce: undefined } }],
    ['a short nonce', { payload: { nonce: 'short' } }],
    ['a nonce with other characters', { payload: { nonce: `${NONCE} <b>` } }],
    ['a state with other characters', { payload: { state: 'a b' } }],
    ['no response_uri', { payload: { response_uri: undefined } }],
    [
      'a response_uri on another host',
      { payload: { response_uri: EVIL }, attestation: { redirect_uris: [EVIL] } },
    ],
    [
      'a response_uri on another port',
      { payload: { response_uri: OTHER_PORT }, attestation: { redirect_uris: [OTHER_PORT] } },
    ],
    ['a response_uri that was not attested', { payload: { response_uri: `${RESPONSE_URI}x` } }],
  ])('%s is not trusted', async (_label, changes) => {
    expect(await problem(changes)).toBe('untrusted');
  });
  it.each<[string, Changes]>([
    ['request-signature', { requestBy: strangerKey }],
    ['request-signature', { requestBy: strangerKey, header: { kid: requestKid() } }],
    ['attestation-key-unknown', { attestedBy: strangerKey }],
    [
      'attestation-signature',
      { attestedBy: strangerKey, attestationHeader: { kid: platformKey.jwk.kid } },
    ],
    ['attestation-missing', { header: { jwt: undefined } }],
    ['request-malformed', { header: { typ: 'JWT' } }],
    ['attestation-malformed', { attestationHeader: { typ: 'univault-verifier+jwt' } }],
    ['attestation-malformed', { attestation: { cnf: {} } }],
    ['attestation-subject', { attestation: { sub: SHOP } }],
    ['attestation-issuer', { attestation: { iss: 'https://evil.example' } }],
    ['attestation-profile', { attestation: { display_name: '' } }],
    ['request-client-id', { payload: { client_id: `verifier_attestation:${SHOP}` } }],
    ['request-malformed', { payload: { aud: 'https://x.example' } }],
    ['request-time', { payload: { iat: NOW - 1000, exp: NOW - 700 } }],
    ['attestation-time', { attestation: { iat: NOW - 1000, exp: NOW - 700 } }],
    ['request-binding', { payload: { nonce: 'short' } }],
    [
      'response-uri-platform',
      { payload: { response_uri: EVIL }, attestation: { redirect_uris: [EVIL] } },
    ],
    ['response-uri-not-attested', { payload: { response_uri: `${RESPONSE_URI}x` } }],
    ['request-parameter-refused', { payload: { scope: 'x' } }],
    ['request-response-mode', { payload: { response_mode: 'fragment' } }],
    ['dcql-unsupported', { payload: { dcql_query: undefined } }],
    [
      'dcql-claim-sets-unsupported',
      {
        payload: {
          dcql_query: {
            credentials: [
              {
                ...optionalDcql().credentials[0],
                // alternatives: designation, or work_location, never both and never neither
                claim_sets: [
                  ['full_name', 'employee_id', 'designation'],
                  ['full_name', 'employee_id', 'work_location'],
                ],
              },
            ],
          },
        },
      },
    ],
  ])('names the failed check: %s', async (expected, changes) => {
    world.change({ at: NOW, ...changes });
    const result = await load();
    expect(result.ok ? 'ok' : result.check).toBe(expected);
  });

  it('names the failed check of the fetch and of the platform keys', async () => {
    const check = async () => {
      const result = await load();
      return result.ok ? 'ok' : result.check;
    };
    world.answers[REQUEST_URI] = new TypeError('Network request failed');
    expect(await check()).toBe('request-unreachable');
    world.answers[REQUEST_URI] = { text: 'x'.repeat(20_000), type: REQUEST_TYPE };
    expect(await check()).toBe('request-fetch-refused');
    world.answers[REQUEST_URI] = { status: 404 };
    expect(await check()).toBe('request-gone');
    world.answers[REQUEST_URI] = { status: 503 };
    expect(await check()).toBe('request-server-error');
    world.change({ at: NOW });
    world.answers[PLATFORM_URL] = new TypeError('Network request failed');
    expect(await check()).toBe('platform-keys-unreachable');
    world.answers[PLATFORM_URL] = { text: 'not json' };
    expect(await check()).toBe('platform-keys-invalid');
    world.answers[PLATFORM_URL] = { status: 500 };
    expect(await check()).toBe('platform-keys-unreachable');
    world.answers[PLATFORM_URL] = { status: 404 };
    expect(await check()).toBe('platform-keys-invalid');
    // PUBLIC_BASE_URL of the backend is not the wallet's address
    world.answers[PLATFORM_URL] = {
      text: JSON.stringify({ platform: 'http://192.168.1.99:4000', jwks: { keys: [] } }),
    };
    expect(await check()).toBe('platform-keys-other-platform');
  });

  function requestKid() {
    const [head] = requestObject({ at: NOW }).split('.');
    return (JSON.parse(Buffer.from(head!, 'base64url').toString()) as { kid: string }).kid;
  }

  it('a request whose payload was changed on the way, and no JWS at all, are not trusted', async () => {
    const [head, , signature] = requestObject({ at: NOW }).split('.');
    const more = requestObject({ at: NOW, payload: { dcql_query: dcql(['nic_number']) } });
    const texts = [
      [head, more.split('.')[1], signature].join('.'),
      '',
      'x',
      'a.b.c',
      `${Buffer.from('[]').toString('base64url')}.a.b`,
      `${Buffer.from('null').toString('base64url')}.a.b`,
    ];
    for (const text of texts) {
      world.answers[REQUEST_URI] = { text, type: REQUEST_TYPE };
      expect(await problem()).toBe('untrusted');
    }
  });

  it.each<[string, Changes]>([
    ['the request is over', { payload: { iat: NOW - 1000, exp: NOW - 700 } }],
    ['the request is of the future', { payload: { iat: NOW + 700, exp: NOW + 1000 } }],
    ['the attestation is over', { attestation: { iat: NOW - 1000, exp: NOW - 700 } }],
    ['the attestation is of the future', { attestation: { iat: NOW + 700, exp: NOW + 1000 } }],
    ['the attestation counts later', { attestation: { nbf: NOW + 700 } }],
    ['it lives too long', { payload: { exp: NOW + 7200 } }],
    ['it ends before it begins', { payload: { exp: NOW - 1 } }],
  ])('%s: ended', async (_label, changes) => {
    expect(await problem(changes)).toBe('ended');
  });

  it('ten minutes of tolerance for clocks', async () => {
    expect(await problem({ at: NOW - 890 })).toBe('ok'); // over for 590 s
    expect(await problem({ at: NOW - 910 })).toBe('ended');
    expect(await problem({ at: NOW + 590 })).toBe('ok');
    expect(await problem({ at: NOW + 610 })).toBe('ended');
  });

  const formats = (vp_formats_supported: object) => ({ client_metadata: { vp_formats_supported } });
  it.each<[string, object]>([
    ['response_mode direct_post.jwt', { response_mode: 'direct_post.jwt' }],
    ['response_mode fragment', { response_mode: 'fragment' }],
    ['no response_mode', { response_mode: undefined }],
    ['another response_type', { response_type: 'vp_token id_token' }],
    ['a redirect_uri as well', { redirect_uri: RESPONSE_URI }],
    ['transaction data', { transaction_data: ['x'] }],
    ['a scope', { scope: 'x' }],
    ['no client_metadata', { client_metadata: undefined }],
    ['a verifier that cannot read SD-JWT VC', formats({ mso_mdoc: {} })],
    [
      'a verifier that cannot check RS256',
      formats({ 'dc+sd-jwt': { 'sd-jwt_alg_values': ['ES256'] } }),
    ],
    ['no query', { dcql_query: undefined }],
    [
      'a query for another format',
      { dcql_query: { credentials: [{ ...dcql().credentials[0], format: 'mso_mdoc' }] } },
    ],
    ['a query for an unknown type', { dcql_query: dcql(['x'], 'https://x.example/pid') }],
  ])('%s: not supported', async (_label, payload) => {
    expect(await problem({ payload })).toBe('unsupported');
  });

  it('algorithms that are not named are no obstacle', async () => {
    expect(await problem({ payload: formats({ 'dc+sd-jwt': {} }) })).toBe('ok');
  });

  it('nothing is sent to an address outside the wallet’s platform', async () => {
    const refused = (check: string) => ({ ok: false, problem: 'untrusted', check });
    expect(await load({ requestUri: EVIL })).toEqual(refused('request-uri-platform'));
    expect(await load({ requestUri: OTHER_PORT })).toEqual(refused('request-uri-platform'));
    expect(await load({ clientId: 'redirect_uri:https://evil.example' })).toEqual(
      refused('client-id-prefix'),
    );
    expect(world.asked).toEqual([]);
    // a verifier of another platform: no key is asked for
    const elsewhere = 'verifier_attestation:https://evil.example/api/v1/verifiers/agency-a';
    expect(await load({ clientId: elsewhere })).toEqual(refused('client-id-platform'));
    expect(world.asked.map((a) => a.url)).toEqual([REQUEST_URI]);
  });

  it.each(['', 'https://x.example/other', `${PLATFORM}/sub/api/v1`])(
    'without a usable platform of its own ("%s"): says so, and asks nobody',
    async (base) => {
      process.env.EXPO_PUBLIC_API_BASE_URL = base;
      const refused = { ok: false, problem: 'not-configured', check: 'wallet-api-base-url' };
      expect(await load()).toEqual(refused);
      expect(await verifyAttestedRequest(requestObject(), CLIENT_ID)).toEqual(refused);
      expect(world.asked).toEqual([]);
    },
  );

  it.each([
    [404, 'ended'],
    [400, 'ended'],
    [410, 'ended'],
    [429, 'network'],
    [500, 'network'],
    [503, 'network'],
  ])('answer %d → %s', async (status, expected) => {
    world.answers[REQUEST_URI] = { status };
    expect(await problem()).toBe(expected);
  });

  it('no connection, another media type, too much, or no platform keys', async () => {
    world.answers[REQUEST_URI] = new TypeError('Network request failed');
    expect(await problem()).toBe('network');
    world.answers[REQUEST_URI] = { text: requestObject({ at: NOW }), type: 'application/jwt' };
    expect(await problem()).toBe('network');
    world.answers[REQUEST_URI] = { text: 'x'.repeat(20_000), type: REQUEST_TYPE };
    expect(await problem()).toBe('untrusted');
    world.change({ at: NOW });
    world.answers[PLATFORM_URL] = new TypeError('Network request failed');
    expect(await problem()).toBe('network');
    world.answers[PLATFORM_URL] = {
      text: JSON.stringify({ platform: 'https://x.example', jwks: { keys: [] } }),
    };
    expect(await problem()).toBe('untrusted');
  });

  it('verifyAttestedRequest by itself: no token, no prefix, no attestation', async () => {
    const check = async (token: string, clientId = CLIENT_ID) =>
      (await verifyAttestedRequest(token, clientId, { now })) as { problem?: string };
    expect((await check('')).problem).toBe('untrusted');
    expect((await check(requestObject({ at: NOW }), VERIFIER_ID)).problem).toBe('untrusted');
    const bare = jws({ alg: 'ES256', typ: 'oauth-authz-req+jwt' }, {}, strangerKey.privateKey);
    expect((await check(bare)).problem).toBe('untrusted');
  });
});

// ---------------------------------------------------------------------------
describe('the platform keys are cached in memory (1 hour), refreshed on an unknown kid', () => {
  const KEYS = { url: PLATFORM_URL, method: 'GET', accept: 'application/json' };
  const REQUEST = { url: REQUEST_URI, method: 'GET', accept: 'application/oauth-authz-req+jwt' };
  const at = (ms: number) => () => NOW * 1000 + ms;
  const loadAt = (ms: number) => loadVerificationRequest(LINK, { now: at(ms) });
  /** The platform publishes this key from now on (a rotation). */
  const publish = (key: { jwk: object }) => {
    world.answers[PLATFORM_URL] = {
      text: JSON.stringify({ platform: PLATFORM, jwks: { keys: [key.jwk] } }),
    };
  };

  it('a second request within the hour fetches only the request', async () => {
    expect((await loadAt(0)).ok).toBe(true);
    // a new request, made just before the hour is over
    world.change({ at: NOW + (PLATFORM_KEYS_TTL_MS - 1000) / 1000 });
    expect((await loadAt(PLATFORM_KEYS_TTL_MS - 1000)).ok).toBe(true);
    expect(world.asked).toEqual([REQUEST, KEYS, REQUEST]);
  });

  it('after an hour, or with a clock that went backwards, they are fetched again', async () => {
    await loadAt(0);
    await loadAt(PLATFORM_KEYS_TTL_MS);
    expect(world.asked).toEqual([REQUEST, KEYS, REQUEST, KEYS]);
    await loadAt(PLATFORM_KEYS_TTL_MS - 60_000); // earlier than the fetch just made
    expect(world.asked.filter((a) => a.url === PLATFORM_URL)).toHaveLength(3);
  });

  it('a rotated platform key (unknown kid): fetched again once, and the request is trusted', async () => {
    await loadAt(0);
    const rotated = newKey();
    publish(rotated);
    world.change({ at: NOW, attestedBy: rotated });
    expect((await loadAt(1000)).ok).toBe(true);
    expect(world.asked).toEqual([REQUEST, KEYS, REQUEST, KEYS]);
    // and the new keys are the cached ones now
    await loadAt(2000);
    expect(world.asked.filter((a) => a.url === PLATFORM_URL)).toHaveLength(2);
  });

  it('a kid the platform does not have even after the refresh: untrusted, with ONE refresh only', async () => {
    await loadAt(0);
    world.change({ at: NOW, attestedBy: strangerKey });
    expect(await loadAt(1000)).toMatchObject({
      ok: false,
      problem: 'untrusted',
      check: 'attestation-key-unknown',
    });
    expect(world.asked.filter((a) => a.url === PLATFORM_URL)).toHaveLength(2);
  });

  it('a known kid with a bad signature is not a reason to fetch again', async () => {
    await loadAt(0);
    world.change({
      at: NOW,
      attestedBy: strangerKey,
      attestationHeader: { kid: platformKey.jwk.kid },
    });
    expect(await loadAt(1000)).toMatchObject({ ok: false, check: 'attestation-signature' });
    expect(world.asked.filter((a) => a.url === PLATFORM_URL)).toHaveLength(1);
  });

  it('the refresh fails: no connection says network', async () => {
    await loadAt(0);
    world.change({ at: NOW, attestedBy: newKey() });
    world.answers[PLATFORM_URL] = new TypeError('Network request failed');
    expect(await loadAt(1000)).toMatchObject({ ok: false, problem: 'network' });
  });

  it('a failed fetch is not cached; another platform is not served from the cache', async () => {
    world.answers[PLATFORM_URL] = new TypeError('Network request failed');
    expect((await loadAt(0)).ok).toBe(false);
    publish(platformKey);
    expect((await loadAt(1000)).ok).toBe(true);
    expect(world.asked.filter((a) => a.url === PLATFORM_URL)).toHaveLength(2);
    // a wallet configured for another platform never uses this platform's cached keys
    const OTHER = 'http://192.168.1.21:4000';
    process.env.EXPO_PUBLIC_API_BASE_URL = `${OTHER}/api/v1`;
    await fetchVerifierIdentity(`${OTHER}/api/v1/verifiers/agency-a`, { now: at(2000) });
    expect(world.asked.at(-1)!.url).toBe(`${OTHER}/.well-known/univault-platform`);
  });

  it('clearPlatformKeysCache() forgets them', async () => {
    await loadAt(0);
    clearPlatformKeysCache();
    await loadAt(1000);
    expect(world.asked.filter((a) => a.url === PLATFORM_URL)).toHaveLength(2);
  });

  describe('fetchVerifierIdentity (the signed metadata) uses the same cache', () => {
    const METADATA_URL = `${PLATFORM}/.well-known/univault-verifier/api/v1/verifiers/agency-a`;
    const metadata = (by: { jwk: { kid: string }; privateKey: Parameters<typeof jws>[2] }) =>
      jws(
        { alg: 'ES256', typ: 'univault-verifier+jwt', kid: by.jwk.kid },
        {
          iss: PLATFORM,
          sub: VERIFIER_ID,
          verifier_id: VERIFIER_ID,
          iat: NOW,
          exp: NOW + 900,
          display_name: 'Lanka Talent Bridge (Demo)',
          display_name_si: null,
          legal_name: 'Lanka Talent Bridge (Private) Limited',
          website: null,
          privacy_policy_url: null,
          purpose: null,
          verification_status: 'verified',
          jwks: { keys: [] },
        },
        by.privateKey,
      );
    const fetchAt = (ms: number) => fetchVerifierIdentity(VERIFIER_ID, { now: at(ms) });

    it('cached keys; a rotation fetches them once more; a failed refresh is a problem', async () => {
      world.answers[METADATA_URL] = { text: metadata(platformKey), type: 'application/jwt' };
      expect((await fetchAt(0)).ok).toBe(true);
      expect((await fetchAt(1000)).ok).toBe(true);
      expect(world.asked.filter((a) => a.url === PLATFORM_URL)).toHaveLength(1);
      const rotated = newKey();
      publish(rotated);
      world.answers[METADATA_URL] = { text: metadata(rotated), type: 'application/jwt' };
      expect((await fetchAt(2000)).ok).toBe(true);
      expect(world.asked.filter((a) => a.url === PLATFORM_URL)).toHaveLength(2);
      world.answers[METADATA_URL] = { text: metadata(newKey()), type: 'application/jwt' };
      world.answers[PLATFORM_URL] = new TypeError('Network request failed');
      expect(await fetchAt(3000)).toEqual({ ok: false, problem: 'network' });
    });
  });
});

// ---------------------------------------------------------------------------
describe('parseDcql', () => {
  const query: Record<string, unknown> = dcql().credentials[0]!;
  const read = (changes: object) => parseDcql({ credentials: [{ ...query, ...changes }] });
  const withIds = (...names: string[]) => names.map((name) => ({ id: name[0], path: [name] }));

  it('all claims are required without claim_sets', () => {
    const names = ['full_name', 'employee_id', 'designation'];
    expect(parseDcql(dcql())).toEqual([
      {
        id: 'employment-verification',
        vcts: [EMPLOYMENT],
        types: ['EmploymentCredential'],
        claims: names.map((name) => ({ name, required: true })),
        sets: [names],
      },
    ]);
  });

  it('claim_sets: required is what is in every set, optional the rest; a claim in none is not asked for', () => {
    const claims = withIds('full_name', 'email', 'occupation', 'nationality');
    const [query] = read({
      claims,
      claim_sets: [['f', 'e', 'o'], ['f', 'e'], ['f', 'o'], ['f']],
    })!;
    expect(query).toMatchObject({
      claims: [
        { name: 'full_name', required: true },
        { name: 'email', required: false },
        { name: 'occupation', required: false },
      ],
      sets: [
        ['full_name', 'email', 'occupation'],
        ['full_name', 'email'],
        ['full_name', 'occupation'],
        ['full_name'],
      ],
    });
    expect(requiredClaims(query!)).toEqual(['full_name']);
    expect(optionalClaims(query!)).toEqual(['email', 'occupation']);
  });

  it("KYC v2's query (Decision 047): five required, the nationality optional", () => {
    const required = [
      'full_name',
      'id_document_type',
      'id_document_number',
      'date_of_birth',
      'permanent_address',
    ];
    const [query] = parseDcql(optionalDcql(required, ['nationality'], KYC))!;
    expect(requiredClaims(query!)).toEqual(required);
    expect(optionalClaims(query!)).toEqual(['nationality']);
    expect(query!.sets).toHaveLength(2);
  });

  it('claim_sets in any order are supported, as long as every combination is there once', () => {
    expect(
      read({ claims: withIds('full_name', 'email'), claim_sets: [['f'], ['e', 'f']] }),
    ).not.toBeNull();
    // three optional claims: 8 sets
    expect(
      parseDcql(optionalDcql(['full_name'], ['email', 'occupation', 'nationality'])),
    ).not.toBeNull();
  });

  it('without claim_sets every claim is required and the one set is all of them', () => {
    const [query] = parseDcql(dcql())!;
    expect(optionalClaims(query!)).toEqual([]);
    expect(isClaimSet(query!, ['designation', 'full_name', 'employee_id'])).toBe(true);
    expect(isClaimSet(query!, ['full_name', 'employee_id'])).toBe(false);
  });

  it('isClaimSet: exactly one listed set, in any order, no claim twice', () => {
    const [query] = parseDcql(optionalDcql())!;
    expect(isClaimSet(query!, ['employee_id', 'full_name'])).toBe(true);
    expect(isClaimSet(query!, ['full_name', 'employee_id', 'work_location'])).toBe(true);
    expect(isClaimSet(query!, ['full_name'])).toBe(false);
    expect(isClaimSet(query!, ['full_name', 'employee_id', 'department'])).toBe(false);
    expect(isClaimSet(query!, ['full_name', 'employee_id', 'employee_id'])).toBe(false);
  });

  it.each<[string, string[][]]>([
    [
      'alternatives (one of two, never both)',
      [
        ['f', 'e'],
        ['f', 'o'],
      ],
    ],
    ['a combination left out', [['f', 'e', 'o'], ['f', 'e'], ['f']]],
    ['a set twice', [['f', 'e'], ['f'], ['f']]],
    ['a claim twice in a set', [['f', 'e', 'e'], ['f']]],
    ['two optional claims only ever together', [['f', 'e', 'o'], ['f']]],
  ])(
    'claim_sets that are not every combination are refused with their own code: %s',
    (_label, sets) => {
      const value = {
        credentials: [
          { ...query, claims: withIds('full_name', 'email', 'occupation'), claim_sets: sets },
        ],
      };
      expect(readDcql(value)).toEqual({ ok: false, problem: 'dcql-claim-sets-unsupported' });
      expect(parseDcql(value)).toBeNull();
    },
  );

  it.each<[string, object]>([
    ['claim_sets without ids', { claim_sets: [['a']] }],
    ['a set that names no claim', { claims: withIds('a'), claim_sets: [['b']] }],
  ])('malformed claim_sets: %s, the claim-sets code', (_label, changes) => {
    expect(readDcql({ credentials: [{ ...query, ...changes }] })).toEqual({
      ok: false,
      problem: 'dcql-claim-sets-unsupported',
    });
  });

  it('any other refusal is dcql-unsupported', () => {
    expect(readDcql(undefined)).toEqual({ ok: false, problem: 'dcql-unsupported' });
    expect(readDcql({ credentials: [query, query] })).toEqual({
      ok: false,
      problem: 'dcql-unsupported',
    });
    expect(
      readDcql({ credentials: [{ ...query, claims: [{ path: ['a'] }, { path: ['a'] }] }] }),
    ).toEqual({ ok: false, problem: 'dcql-unsupported' });
  });

  it('no claims; several types and queries; unknown members', () => {
    expect(read({ claims: undefined })![0]).toMatchObject({ claims: [], sets: [[]] });
    expect(read({ meta: { vct_values: [KYC, EMPLOYMENT] } })![0]!.types).toEqual([
      'KYCCredential',
      'EmploymentCredential',
    ]);
    expect(parseDcql({ credentials: [query, { ...query, id: 'b' }], later: 1 })).toHaveLength(2);
    expect(
      read({ multiple: false, require_cryptographic_holder_binding: true, later: 1 }),
    ).not.toBeNull();
  });

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['a text', '{}'],
    ['no credentials', { credentials: [] }],
    ['too many', { credentials: Array.from({ length: 6 }, (_, i) => ({ ...query, id: `q${i}` })) }],
    ['the same id twice', { credentials: [query, query] }],
    ['credential_sets', { credentials: [query], credential_sets: [] }],
  ])('refuses %s', (_label, value) => {
    expect(parseDcql(value)).toBeNull();
  });

  it.each<[string, object]>([
    ['an id with other characters', { id: 'a.b' }],
    ['another format', { format: 'vc+sd-jwt' }],
    ['no types', { meta: { vct_values: [] } }],
    ['no meta', { meta: undefined }],
    ['one unknown type among known ones', { meta: { vct_values: [EMPLOYMENT, 'urn:x'] } }],
    ['trusted_authorities', { trusted_authorities: [] }],
    ['values', { claims: [{ path: ['full_name'], values: ['X'] }] }],
    ['a part of a claim', { claims: [{ path: ['permanent_address', 'city'] }] }],
    ['an element of a list', { claims: [{ path: ['x', null] }] }],
    ['an empty path', { claims: [{ path: [] }] }],
    ['no claims in claims', { claims: [] }],
    ['a claim twice', { claims: [{ path: ['a'] }, { path: ['a'] }] }],
    ['a claim id twice', { claims: [...withIds('ab'), ...withIds('ac')] }],
    ['claim_sets without ids', { claim_sets: [['a']] }],
    ['a set that names no claim', { claims: withIds('a'), claim_sets: [['b']] }],
    ['an empty set', { claims: withIds('a'), claim_sets: [[]] }],
    ['claim_sets without claims', { claims: undefined, claim_sets: [['a']] }],
    ['too many claims', { claims: Array.from({ length: 31 }, (_, i) => ({ path: [`c${i}`] })) }],
  ])('refuses %s', (_label, changes) => {
    expect(read(changes)).toBeNull();
  });

  it('knows the types by their whole vct', () => {
    expect(typeOfVct(KYC)).toBe('KYCCredential');
    expect(typeOfVct(`${KYC}0`)).toBeNull();
    expect(typeOfVct('urn:univault:vct:KYCCredential:2')).toBeNull();
  });
});

describe('answers', () => {
  const [query] = parseDcql(dcql())!;
  const credential = (vct: unknown, ...claims: string[]) => ({ vct, claims: new Set(claims) });
  const ALL = ['full_name', 'employee_id', 'designation'];

  it('the type and every claim of one set', () => {
    expect(answers(query!, credential(EMPLOYMENT, ...ALL, 'x'))).toBe(true);
    expect(answers(query!, credential(EMPLOYMENT, 'full_name', 'employee_id'))).toBe(false);
    expect(answers(query!, credential(KYC, ...ALL))).toBe(false);
    expect(answers(query!, credential(undefined, ...ALL))).toBe(false);
  });

  it('with claim_sets, the smallest set is enough', () => {
    const claims = [
      { id: 'f', path: ['full_name'] },
      { id: 'w', path: ['work_email'] },
    ];
    const claim_sets = [['f', 'w'], ['f']];
    const [optional] = parseDcql({
      credentials: [{ ...dcql().credentials[0], claims, claim_sets }],
    })!;
    expect(answers(optional!, credential(EMPLOYMENT, 'full_name'))).toBe(true);
    expect(answers(optional!, credential(EMPLOYMENT, 'work_email'))).toBe(false);
  });

  it('missing optional claims still match; a missing required claim does not (Decision 047)', () => {
    const [query] = parseDcql(optionalDcql())!;
    expect(answers(query!, credential(EMPLOYMENT, 'full_name', 'employee_id'))).toBe(true);
    expect(answers(query!, credential(EMPLOYMENT, 'full_name', 'employee_id', 'designation'))).toBe(
      true,
    );
    expect(
      answers(query!, credential(EMPLOYMENT, 'full_name', 'designation', 'work_location')),
    ).toBe(false);
    expect(answers(query!, credential(KYC, 'full_name', 'employee_id'))).toBe(false);
  });
});
