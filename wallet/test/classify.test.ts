/**
 * THE classifier of scanned and pasted text (src/scan/classify.ts): every valid form (offer by value, offer by reference,
 * verification request), every reason of SCAN_INVALID_REASONS, the 4096-byte boundary, http only to the wallet's own
 * platform, and that nothing is fetched and no result repeats the text.
 */
import { randomBytes } from 'node:crypto';
import {
  classifyScannedCode,
  MAX_INPUT_BYTES,
  PRE_AUTHORIZED_GRANT,
  readOfferJson,
  readParams,
  SCAN_INVALID_REASONS,
  type ClassifyOptions,
  type ScannedCode,
} from '../src/scan/classify';

const CODE = randomBytes(32).toString('base64url');
const ISSUER = 'https://issuer.example.com/api/v1/issuers/employer-a';
const PLATFORM = 'http://192.168.1.20:4000';
const CLIENT_ID = `verifier_attestation:${PLATFORM}/api/v1/verifiers/agency-a`;
const REQUEST_URI = `${PLATFORM}/api/v1/verifications/${'H'.repeat(43)}/request`;
const DEV: ClassifyOptions = { allowPrivateHttp: true, platformOrigin: PLATFORM };
const PROD: ClassifyOptions = {
  allowPrivateHttp: false,
  platformOrigin: 'https://univault.example.com',
};

const offer = (overrides: Record<string, unknown> = {}) => ({
  credential_issuer: ISSUER,
  credential_configuration_ids: ['EmploymentCredential', 'EmploymentCredential'],
  grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE } },
  ...overrides,
});
const byValue = (value: unknown) =>
  `openid-credential-offer://?credential_offer=${encodeURIComponent(JSON.stringify(value))}`;
const byReference = (uri: string) =>
  `openid-credential-offer://?credential_offer_uri=${encodeURIComponent(uri)}`;
const request = (
  params: Record<string, string> = { client_id: CLIENT_ID, request_uri: REQUEST_URI },
) =>
  `openid4vp://?${Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')}`;
const classify = (raw: string, options = DEV) => classifyScannedCode(raw, options);
const reasonOf = (code: ScannedCode) => (code.kind === 'invalid' ? code.reason : code.kind);

const fetchSpy = jest.fn();
beforeEach(() => {
  fetchSpy.mockReset();
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
});
afterEach(() => expect(fetchSpy).not.toHaveBeenCalled()); // classification never fetches

describe('valid codes', () => {
  it('a credential offer by value: the offer, checked (configurations once each)', () => {
    expect(classify(byValue(offer()), PROD)).toEqual({
      kind: 'credential_offer',
      offer: {
        credentialIssuer: ISSUER,
        issuerHost: 'issuer.example.com',
        configurationIds: ['EmploymentCredential'],
        preAuthorizedCode: CODE,
      },
    });
  });

  it('a credential offer by reference: its address only (fetched after routing)', () => {
    expect(classify(byReference('https://issuer.example.com/offers/1'), PROD)).toEqual({
      kind: 'credential_offer',
      offerUri: 'https://issuer.example.com/offers/1',
    });
    // http to the private network in development builds, as before
    expect(classify(byReference('http://192.168.1.20:4000/o/1'))).toMatchObject({
      kind: 'credential_offer',
    });
  });

  it('a verification request: client_id and request_uri, in any case of the scheme, with spaces around', () => {
    const expected = { kind: 'verification_request', clientId: CLIENT_ID, requestUri: REQUEST_URI };
    expect(classify(request())).toEqual(expected);
    expect(classify(`  ${request().replace('openid4vp://?', 'OPENID4VP:///?')}\n`)).toEqual(
      expected,
    );
    expect(classify(`${request()}&request_uri_method=get&nonce=x`)).toEqual(expected);
  });

  it('a request_uri over https may point anywhere (the request screen then accepts the own platform only)', () => {
    const uri = 'https://verifier.example.com/r';
    expect(classify(request({ client_id: CLIENT_ID, request_uri: uri }), PROD)).toMatchObject({
      kind: 'verification_request',
      requestUri: uri,
    });
  });
});

describe('http request_uri: only to the wallet’s own platform (EXPO_PUBLIC_API_BASE_URL)', () => {
  const at = (uri: string, options = DEV) =>
    reasonOf(classify(request({ client_id: CLIENT_ID, request_uri: uri }), options));
  it.each([
    [REQUEST_URI, DEV, 'verification_request'],
    [REQUEST_URI.replace('192.168.1.20', '192.168.1.99'), DEV, 'request_uri_insecure'],
    [REQUEST_URI.replace(':4000', ':4001'), DEV, 'request_uri_insecure'],
    ['http://example.com/r', DEV, 'request_uri_insecure'],
    // no platform at all: no request can be checked (the request screen says so, Sprint 3 Issue 4)
    [REQUEST_URI, { ...DEV, platformOrigin: null }, 'wallet_not_configured'],
    ['https://verifier.example.com/r', { ...DEV, platformOrigin: null }, 'wallet_not_configured'],
    [REQUEST_URI, PROD, 'request_uri_insecure'],
    [REQUEST_URI, { ...DEV, platformOrigin: 'HTTP://192.168.1.20:4000' }, 'verification_request'],
  ] as const)('%s → %s', (uri, options, expected) => {
    expect(at(uri, options)).toBe(expected);
  });
});

describe('invalid codes: one fixed reason each', () => {
  it.each<[string, string, ClassifyOptions?]>([
    ['a plain https link', 'https://example.com/'],
    ['plain text', 'Hello from example.com'],
    ['a Wi-Fi code', 'WIFI:S:home;T:WPA;P:secret;;'],
    ['another app’s scheme', 'univault://credentials'],
    ['nothing', ''],
    ['an offer without a scheme’s //', 'openid-credential-offer:x'],
  ])('%s: not_univault_code', (_label, raw) => {
    expect(reasonOf(classify(raw))).toBe('not_univault_code');
  });

  it.each([
    ['openid://?request_uri=https%3A%2F%2Fexample.com%2Fr', 'request_scheme_unsupported'],
    ['haip://?x=1', 'request_scheme_unsupported'],
    ['mdoc-openid4vp://x', 'request_scheme_unsupported'],
    ['openid4vp://', 'request_malformed'],
    ['openid4vp://?=x', 'request_malformed'],
    ['openid4vp://?client_id=%E0%A4%A', 'request_malformed'],
    [request({ client_id: CLIENT_ID }), 'request_malformed'],
    [request({ request_uri: REQUEST_URI }), 'request_malformed'],
    [request({ client_id: '', request_uri: REQUEST_URI }), 'request_malformed'],
    [
      request({ client_id: `${CLIENT_ID}${'x'.repeat(2048)}`, request_uri: REQUEST_URI }),
      'request_malformed',
    ],
    [request({ client_id: CLIENT_ID, request_uri: 'urn:x' }), 'request_malformed'],
    [request({ client_id: CLIENT_ID, request: 'eyJ' }), 'request_by_value_unsupported'],
    [
      request({ client_id: CLIENT_ID, request_uri: REQUEST_URI, request: 'eyJ' }),
      'request_by_value_unsupported',
    ],
    [request({ client_id: CLIENT_ID, dcql_query: '{}' }), 'request_by_value_unsupported'],
    [request({ client_id: CLIENT_ID, response_type: 'vp_token' }), 'request_by_value_unsupported'],
    [
      request({ client_id: 'x509_hash:abc', request_uri: REQUEST_URI }),
      'request_client_unsupported',
    ],
    [
      request({ client_id: 'redirect_uri:https://example.com/r', request_uri: REQUEST_URI }),
      'request_client_unsupported',
    ],
    [`${request()}&request_uri_method=post`, 'request_uri_method_unsupported'],
    [`${request()}&request_uri_method=GET`, 'request_uri_method_unsupported'],
    [`${request()}&client_id=${encodeURIComponent(CLIENT_ID)}`, 'duplicate_parameter'],
    [`${request()}&request_uri=${encodeURIComponent(REQUEST_URI)}`, 'duplicate_parameter'],
  ])('%s → %s', (raw, reason) => {
    expect(reasonOf(classify(raw))).toBe(reason);
  });

  it.each<[string, string, ClassifyOptions]>([
    ['no parameters', 'openid-credential-offer://', DEV],
    ['a broken query', 'openid-credential-offer://?=x', DEV],
    ['neither value nor reference', 'openid-credential-offer://?x=1', DEV],
    [
      'both value and reference',
      `${byValue(offer())}&credential_offer_uri=https%3A%2F%2Fexample.com`,
      DEV,
    ],
    ['JSON that is not JSON', 'openid-credential-offer://?credential_offer=%7Boops', DEV],
    ['no configurations', byValue(offer({ credential_configuration_ids: [] })), DEV],
    ['an issuer with a query', byValue(offer({ credential_issuer: `${ISSUER}?x=1` })), DEV],
    ['an issuer that is no address', byValue(offer({ credential_issuer: 'urn:x' })), DEV],
    ['no grant at all', byValue(offer({ grants: {} })), DEV],
    ['a grant without a code', byValue(offer({ grants: { [PRE_AUTHORIZED_GRANT]: {} } })), DEV],
    ['a reference that is no address', byReference('urn:x'), DEV],
  ])('offer: %s → offer_malformed', (_label, raw, options) => {
    expect(reasonOf(classify(raw, options))).toBe('offer_malformed');
  });

  it('offer: the other reasons', () => {
    expect(
      reasonOf(classify(byValue(offer({ credential_issuer: 'http://issuer.example.com' })))),
    ).toBe('offer_insecure_issuer');
    expect(reasonOf(classify(byReference('http://192.168.1.20/o'), PROD))).toBe(
      'offer_insecure_issuer',
    );
    expect(reasonOf(classify(byValue(offer({ grants: { authorization_code: {} } }))))).toBe(
      'offer_unsupported_grant',
    );
    expect(
      reasonOf(
        classify(
          byValue(
            offer({
              grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE, tx_code: {} } },
            }),
          ),
        ),
      ),
    ).toBe('offer_unsupported_tx_code');
    expect(
      reasonOf(
        classify(
          byValue(
            offer({
              grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE, tx_code: null } },
            }),
          ),
        ),
      ),
    ).toBe('credential_offer');
    expect(reasonOf(classify(`${byValue(offer())}&credential_offer=x`))).toBe(
      'duplicate_parameter',
    );
  });
});

describe('size', () => {
  const padded = (length: number) => {
    const base = `${request()}&x=`;
    return base + 'y'.repeat(length - base.length);
  };
  it('4096 bytes are read; one more is refused unread (UTF-16 length and UTF-8 bytes)', () => {
    expect(padded(MAX_INPUT_BYTES)).toHaveLength(4096);
    expect(reasonOf(classify(padded(MAX_INPUT_BYTES)))).toBe('verification_request');
    expect(reasonOf(classify(padded(MAX_INPUT_BYTES + 1)))).toBe('too_large');
    // fewer characters, more bytes: Sinhala letters are 3 bytes each
    expect(reasonOf(classify(`${request()}&x=${'ක'.repeat(1400)}`))).toBe('too_large');
    expect(reasonOf(classify('7'.repeat(100_000)))).toBe('too_large');
  });
});

describe('what a result may hold', () => {
  it('never the text of a refused code (only a reason), and only fixed reasons', () => {
    const inputs = [
      'https://example.com/secret-path',
      request({ client_id: CLIENT_ID, request: 'eyJsecret' }),
      `${request()}&request_uri_method=post`,
      byValue(offer({ grants: { authorization_code: { secret: CODE } } })),
    ];
    for (const raw of inputs) {
      const code = classify(raw);
      expect(code.kind).toBe('invalid');
      expect(Object.keys(code)).toEqual(['kind', 'reason']);
      expect(SCAN_INVALID_REASONS).toContain((code as { reason: string }).reason);
      expect(JSON.stringify(code)).not.toMatch(/secret|example\.com|eyJ/);
    }
  });

  it('readParams(): a name twice, or a malformed pair', () => {
    expect(readParams('a=1&b=2')).toEqual({
      ok: true,
      params: new Map([
        ['a', '1'],
        ['b', '2'],
      ]),
    });
    expect(readParams('a=1&a=2')).toEqual({ ok: false, reason: 'duplicate' });
    expect(readParams('a')).toEqual({ ok: false, reason: 'malformed' });
    expect(readParams('a=%E0%A4%A')).toEqual({ ok: false, reason: 'malformed' });
  });

  it('readOfferJson(): what a fetched offer is read with', () => {
    expect(readOfferJson(JSON.stringify(offer()), PROD)).toMatchObject({ ok: true });
    expect(readOfferJson('{oops', PROD)).toEqual({ ok: false, reason: 'offer_malformed' });
  });
});
