/**
 * src/offers/parse-offer.ts: classification, every valid and invalid offer by value and by reference,
 * the URL and size rules, and that no result ever contains the code or the input.
 */
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  displayText,
  FETCH_TIMEOUT_MS,
  isPrivateHost,
  MAX_INPUT_BYTES,
  MAX_RESPONSE_BYTES,
  parseOffer,
  PRE_AUTHORIZED_GRANT,
  type OfferResult,
} from '../src/offers/parse-offer';
import { classifyScannedCode } from '../src/scan/classify';

const CODE = randomBytes(32).toString('base64url');
const ISSUER = 'https://issuer.example.lk/api/v1/issuers/employer-a';
const DEV = { allowPrivateHttp: true };
const PROD = { allowPrivateHttp: false };

const offer = (overrides: Record<string, unknown> = {}) => ({
  credential_issuer: ISSUER,
  credential_configuration_ids: ['EmploymentCredential'],
  grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE } },
  ...overrides,
});
const link = (value: unknown) =>
  `openid-credential-offer://?credential_offer=${encodeURIComponent(JSON.stringify(value))}`;
const byUri = (uri: string) =>
  `openid-credential-offer://?credential_offer_uri=${encodeURIComponent(uri)}`;
const reason = (result: OfferResult) => (result.ok ? 'ok' : result.reason);
const read = async (value: unknown, options = PROD) => parseOffer(link(value), options);

describe('classification (THE classifier, src/scan/classify.ts)', () => {
  const kindOf = (raw: string) => {
    const code = classifyScannedCode(raw, { allowPrivateHttp: true, platformOrigin: null });
    return code.kind === 'invalid' ? code.reason : code.kind;
  };
  it.each([
    ['openid-credential-offer://?credential_offer=x', 'offer_malformed'],
    ['  OPENID-Credential-Offer://?x=y ', 'offer_malformed'],
    ['openid4vp://?client_id=x', 'request_malformed'],
    ['openid://?request=x', 'request_scheme_unsupported'],
    ['haip://?x', 'request_scheme_unsupported'],
    ['eudi-openid4vp://x', 'request_scheme_unsupported'],
    ['mdoc-openid4vp://x', 'request_scheme_unsupported'],
    ['https://www.example.com/', 'not_univault_code'],
    ['https://x/?u=openid-credential-offer://', 'not_univault_code'],
    ['WIFI:S:home;T:WPA;P:secret;;', 'not_univault_code'],
    ['javascript:alert(1)', 'not_univault_code'],
    ['univault://credentials', 'not_univault_code'],
    ['openid-credential-offer:x', 'not_univault_code'],
    ['just text', 'not_univault_code'],
    ['', 'not_univault_code'],
  ])('%j → %s; parseOffer() calls none of them an offer', async (raw, kind) => {
    expect(kindOf(raw)).toBe(kind);
    if (!kind.startsWith('offer_')) expect(reason(await parseOffer(raw, DEV))).toBe('not-an-offer');
  });
});

describe('a parameter twice', () => {
  it('is a damaged offer', async () => {
    expect(reason(await parseOffer(`${link(offer())}&credential_offer=x`, DEV))).toBe('malformed');
  });
});

describe('a valid offer by value', () => {
  it('exactly what our backend produces (docs/api/credential-offers-api.md)', async () => {
    const value = offer({
      credential_issuer: 'http://192.168.1.20:4000/api/v1/issuers/employer-a',
    });
    expect(await read(value, DEV)).toEqual({
      ok: true,
      offer: {
        credentialIssuer: 'http://192.168.1.20:4000/api/v1/issuers/employer-a',
        issuerHost: '192.168.1.20:4000',
        configurationIds: ['EmploymentCredential'],
        preAuthorizedCode: CODE,
      },
    });
  });

  it('unknown members are ignored; repeated types are shown once; tx_code null counts as none', async () => {
    const value = offer({
      extra: { a: 1 },
      credential_configuration_ids: ['KYCCredential', 'KYCCredential', 'LibraryCard'],
      grants: {
        authorization_code: {},
        [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE, interval: 5, tx_code: null },
      },
    });
    expect(await read(value)).toMatchObject({
      ok: true,
      offer: {
        configurationIds: ['KYCCredential', 'LibraryCard'],
        issuerHost: 'issuer.example.lk',
      },
    });
  });

  it('form encoding: "+" is a space, "%2B" a plus; other parameters are ignored', async () => {
    const value = offer({ credential_configuration_ids: ['A B+C'] });
    const query = new URLSearchParams({ state: 'x', credential_offer: JSON.stringify(value) });
    expect(await parseOffer(`openid-credential-offer:///?${query.toString()}`, PROD)).toMatchObject(
      {
        ok: true,
        offer: { configurationIds: ['A B+C'] },
      },
    );
  });
});

describe('invalid offers by value', () => {
  it.each<[string, unknown]>([
    ['no issuer', offer({ credential_issuer: undefined })],
    ['an issuer that is not text', offer({ credential_issuer: 5 })],
    ['no types', offer({ credential_configuration_ids: undefined })],
    ['an empty list of types', offer({ credential_configuration_ids: [] })],
    ['an empty type', offer({ credential_configuration_ids: [''] })],
    ['a type that is not text', offer({ credential_configuration_ids: [{}] })],
    ['11 types', offer({ credential_configuration_ids: Array(11).fill('A') })],
    ['no grants', offer({ grants: undefined })],
    ['empty grants', offer({ grants: {} })],
    ['grants that are a list', offer({ grants: [] })],
    ['an empty code', offer({ grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': '' } } })],
    ['no code', offer({ grants: { [PRE_AUTHORIZED_GRANT]: {} } })],
    [
      'a code that is not text',
      offer({ grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': 1 } } }),
    ],
    ['a grant that is not an object', offer({ grants: { [PRE_AUTHORIZED_GRANT]: 'x' } })],
    ['a list', []],
    ['null', null],
    ['text', 'x'],
  ])('%s → malformed', async (_name, value) => {
    expect(reason(await read(value))).toBe('malformed');
  });

  it.each([
    'openid-credential-offer://',
    'openid-credential-offer://?',
    'openid-credential-offer://?credential_offer',
    'openid-credential-offer://?=x',
    'openid-credential-offer://?other=1',
    'openid-credential-offer://?credential_offer=%7B',
    'openid-credential-offer://?credential_offer=%',
    'openid-credential-offer://host/?credential_offer=%7B%7D',
    `${link(offer())}&credential_offer=%7B%7D`,
    `${link(offer())}&credential_offer_uri=https%3A%2F%2Fissuer.example`,
  ])('%# malformed link', async (raw) => {
    expect(reason(await parseOffer(raw, DEV))).toBe('malformed');
  });

  it('11 types, 10 are fine', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `T${i}`);
    expect(reason(await read(offer({ credential_configuration_ids: ids })))).toBe('ok');
  });

  it.each([{}, { length: 6 }, 'x', false])('a tx_code (%j) → unsupported', async (tx_code) => {
    const grants = { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE, tx_code } };
    expect(reason(await read(offer({ grants })))).toBe('unsupported-tx-code');
  });

  it.each([{ authorization_code: {} }, { authorization_code: { issuer_state: 's' }, other: 1 }])(
    'only another grant → unsupported',
    async (grants) => {
      expect(reason(await read(offer({ grants })))).toBe('unsupported-grant');
    },
  );
});

describe('issuer address', () => {
  it.each<[string, string, string]>([
    // in production / in development
    ['https://issuer.example.lk', 'ok', 'ok'],
    ['https://issuer.example.lk:8443/a/b', 'ok', 'ok'],
    ['HTTPS://Issuer.Example.LK/a', 'ok', 'ok'],
    ['http://issuer.example.lk', 'insecure-issuer', 'insecure-issuer'],
    ['http://8.8.8.8:4000', 'insecure-issuer', 'insecure-issuer'],
    ['http://192.168.1.20.evil.example', 'insecure-issuer', 'insecure-issuer'],
    ['http://localhost.evil.example', 'insecure-issuer', 'insecure-issuer'],
    ['http://192.168.1.20:4000/api', 'insecure-issuer', 'ok'],
    ['http://localhost:4000', 'insecure-issuer', 'ok'],
    ['http://[::1]:4000', 'insecure-issuer', 'ok'],
    ['http://[2001:db8::1]', 'insecure-issuer', 'insecure-issuer'],
    ['https://user:pass@issuer.example', 'malformed', 'malformed'],
    ['https://issuer.example@evil.example', 'malformed', 'malformed'],
    ['https://issuer.example/#x', 'malformed', 'malformed'],
    ['https://issuer.example/?q=1', 'malformed', 'malformed'],
    ['https://issuer.example\\@evil.example', 'malformed', 'malformed'],
    ['https://issuer.example/a b', 'malformed', 'malformed'],
    [`https://issuer.ex${String.fromCodePoint(0x430)}mple`, 'malformed', 'malformed'], // Cyrillic a
    [`https://issuer.example/${String.fromCodePoint(0x202e)}gnp`, 'malformed', 'malformed'],
    ['https:issuer.example', 'malformed', 'malformed'],
    ['//issuer.example', 'malformed', 'malformed'],
    ['/api/v1', 'malformed', 'malformed'],
    ['ftp://issuer.example', 'malformed', 'malformed'],
    ['javascript:alert(1)', 'malformed', 'malformed'],
    ['https://', 'malformed', 'malformed'],
    ['https://issuer..example', 'malformed', 'malformed'],
    [`https://issuer.example/${'a'.repeat(2100)}`, 'malformed', 'malformed'],
  ])('%s: production %s, development %s', async (issuer, inProd, inDev) => {
    expect(reason(await read(offer({ credential_issuer: issuer }), PROD))).toBe(inProd);
    expect(reason(await read(offer({ credential_issuer: issuer }), DEV))).toBe(inDev);
  });

  it('private hosts', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.0.1',
      '169.254.1.1',
      '[::1]',
      '[fd12:3456::1]',
      '[fe80::1]',
    ])
      expect([host, isPrivateHost(host)]).toEqual([host, true]);
    for (const host of [
      '172.15.0.1',
      '172.32.0.1',
      '192.169.0.1',
      '11.0.0.1',
      '1.1.1.1',
      '10.0.0',
      '10.0.0.256',
      '010.0.0.1',
      '0x7f.0.0.1',
      '2130706433',
      '[2001:db8::1]',
      'example',
    ])
      expect([host, isPrivateHost(host)]).toEqual([host, false]);
  });
});

describe('size', () => {
  it('more than 4 KB is refused unread, counted in bytes', async () => {
    expect(reason(await parseOffer('7'.repeat(MAX_INPUT_BYTES + 1), DEV))).toBe('too-large');
    expect(reason(await parseOffer('7'.repeat(MAX_INPUT_BYTES), DEV))).toBe('not-an-offer');
    expect(reason(await parseOffer('ක'.repeat(MAX_INPUT_BYTES / 2), DEV))).toBe('too-large');
    const big = offer({ credential_configuration_ids: ['A'.repeat(250)], extra: 'x'.repeat(4096) });
    expect(reason(await read(big))).toBe('too-large');
  });
});

// ---------------------------------------------------------------------------------------------

const URI = 'https://issuer.example.lk/offers/1';
interface Fake {
  status?: number;
  type?: string | null;
  chunks?: (string | Uint8Array)[];
  url?: string;
  redirected?: boolean;
  length?: string;
  body?: null;
  cancel?: () => Promise<void>;
}
/** A minimal streaming response. */
function response(fake: Fake): Response {
  const chunks = (fake.chunks ?? [JSON.stringify(offer())]).map((chunk) =>
    typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk,
  );
  const headers: Record<string, string | null> = {
    'content-type': fake.type === undefined ? 'application/json; charset=utf-8' : fake.type,
    'content-length': fake.length ?? null,
  };
  return {
    status: fake.status ?? 200,
    url: fake.url ?? URI,
    redirected: fake.redirected ?? false,
    headers: { get: (name: string) => headers[name] ?? null },
    body:
      fake.body === null
        ? null
        : {
            getReader: () => ({
              read: async () =>
                chunks.length > 0 ? { done: false, value: chunks.shift() } : { done: true },
              cancel: fake.cancel ?? (async () => undefined),
            }),
          },
  } as unknown as Response;
}
const fetching = (fake: Fake) => jest.fn(async () => response(fake)) as unknown as jest.Mock;
const readUri = (fetchImpl: jest.Mock, uri = URI, options = PROD) =>
  parseOffer(byUri(uri), { ...options, fetchImpl: fetchImpl as unknown as typeof fetch });

describe('an offer by reference', () => {
  afterEach(() => jest.useRealTimers());

  it('is fetched once, without cookies, cache or redirects, and then checked like any other', async () => {
    const fetchImpl = fetching({});
    expect(await readUri(fetchImpl)).toMatchObject({
      ok: true,
      offer: { preAuthorizedCode: CODE },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      URI,
      expect.objectContaining({
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: { Accept: 'application/json' },
      }),
    );
    expect(reason(await readUri(fetching({ chunks: ['{}'] })))).toBe('malformed');
    expect(reason(await readUri(fetching({ chunks: ['not json'] })))).toBe('malformed');
    const tx = { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE, tx_code: {} } };
    const chunks = [JSON.stringify(offer({ grants: tx }))];
    expect(reason(await readUri(fetching({ chunks })))).toBe('unsupported-tx-code');
  });

  it('uses the global fetch by default', async () => {
    const original = global.fetch;
    global.fetch = fetching({}) as unknown as typeof fetch;
    try {
      expect(reason(await parseOffer(byUri(URI), PROD))).toBe('ok');
    } finally {
      global.fetch = original;
    }
  });

  it.each(['http://issuer.example.lk/o', 'http://192.168.1.20:4000/o', 'http://localhost/o'])(
    'never over http in production: %s',
    async (uri) => {
      const fetchImpl = fetching({});
      expect(reason(await readUri(fetchImpl, uri, PROD))).toBe('insecure-issuer');
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it('http to a private address in development only; to the internet never', async () => {
    const uri = 'http://192.168.1.20:4000/o';
    const value = offer({ credential_issuer: 'http://192.168.1.20:4000/i' });
    const fetchImpl = fetching({ url: uri, chunks: [JSON.stringify(value)] });
    expect(reason(await readUri(fetchImpl, uri, DEV))).toBe('ok');
    const other = fetching({});
    expect(reason(await readUri(other, 'http://issuer.example.lk/o', DEV))).toBe('insecure-issuer');
    expect(reason(await readUri(other, 'file:///etc/passwd', DEV))).toBe('malformed');
    expect(reason(await readUri(other, 'https://u:p@issuer.example/o', DEV))).toBe('malformed');
    expect(other).not.toHaveBeenCalled();
  });

  it.each<[string, Fake]>([
    ['a redirect to another host', { url: 'https://evil.example/offers/1' }],
    ['a redirect to another port', { url: 'https://issuer.example.lk:8443/offers/1' }],
    ['a redirect to http', { url: 'http://issuer.example.lk/offers/1' }],
    ['a redirect to something else', { url: 'about:blank' }],
    ['any redirect that is reported', { redirected: true }],
    ['404', { status: 404 }],
    ['302', { status: 302 }],
    ['204', { status: 204 }],
    ['HTML', { type: 'text/html' }],
    ['text that only mentions JSON', { type: 'text/plain; application/json' }],
    ['no content type', { type: null }],
    ['no body', { body: null }],
  ])('%s → fetch failed', async (_name, fake) => {
    expect(reason(await readUri(fetching(fake)))).toBe('fetch-failed');
  });

  it('a +json type is JSON; a response without a url is accepted', async () => {
    expect(reason(await readUri(fetching({ type: 'application/offer+json', url: '' })))).toBe('ok');
  });

  it('more than 16 KB is refused, declared or not', async () => {
    const length = String(MAX_RESPONSE_BYTES + 1);
    expect(reason(await readUri(fetching({ length })))).toBe('too-large');
    const cancel = jest.fn(async () => {
      throw new Error('already closed');
    });
    const half = new Uint8Array(MAX_RESPONSE_BYTES / 2 + 1);
    expect(reason(await readUri(fetching({ chunks: [half, half, half], cancel })))).toBe(
      'too-large',
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    const padded = JSON.stringify(offer()).padEnd(MAX_RESPONSE_BYTES);
    expect(reason(await readUri(fetching({ chunks: [padded] })))).toBe('ok');
  });

  it('a network error (its message may quote the address)', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new Error(`could not load ${URI} ${CODE}`);
    });
    const result = await readUri(fetchImpl);
    expect(result).toEqual({ ok: false, reason: 'fetch-failed' });
  });

  it.each(['connecting', 'reading the body'])(
    '10 seconds while %s → fetch failed',
    async (phase) => {
      jest.useFakeTimers();
      let signal: AbortSignal | undefined;
      const never = new Promise<never>(() => undefined);
      const fetchImpl = jest.fn(async (_uri: string, init: RequestInit) => {
        signal = init.signal!;
        if (phase === 'connecting') return never;
        const hanging = response({});
        return { ...hanging, body: { getReader: () => ({ read: () => never }) } };
      });
      const result = readUri(fetchImpl as unknown as jest.Mock);
      await jest.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS - 1);
      expect(signal!.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(await result).toEqual({ ok: false, reason: 'fetch-failed' });
      expect(signal!.aborted).toBe(true);
      expect(FETCH_TIMEOUT_MS).toBe(10_000);
    },
  );

  it('is aborted from outside, also before it starts', async () => {
    const controller = new AbortController();
    const fetchImpl = jest.fn(() => new Promise<never>(() => undefined));
    const options = {
      ...PROD,
      signal: controller.signal,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    };
    const running = parseOffer(byUri(URI), options);
    controller.abort();
    expect(await running).toEqual({ ok: false, reason: 'fetch-failed' });
    expect(reason(await parseOffer(byUri(URI), options))).toBe('fetch-failed');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('secrets and untrusted text', () => {
  it('a refused offer gives a reason only: no code, no input', async () => {
    const inputs = [
      link(offer({ credential_issuer: 'ftp://x' })),
      link(
        offer({ grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE, tx_code: {} } } }),
      ),
      `${link(offer())}%`,
      `openid-credential-offer://?credential_offer=${CODE}`,
      `text ${CODE}`,
    ];
    for (const input of inputs) {
      const result = await parseOffer(input, PROD);
      expect(Object.keys(result).sort()).toEqual(['ok', 'reason']);
      expect(JSON.stringify(result)).not.toContain(CODE);
    }
  });

  it('text from an offer is shown without invisible or reordering characters', () => {
    const hidden = [
      0x00, 0x0a, 0x7f, 0x9f, 0xad, 0x61c, 0x200b, 0x200f, 0x2028, 0x202e, 0x2066, 0xfeff,
    ];
    const text = `A${String.fromCodePoint(...hidden)}B`;
    expect(displayText(text)).toBe('AB');
    expect(displayText('Library card – අක්තපත්‍රය'.normalize())).toContain('Library card – අ');
  });

  it('nothing opens a scanned address, and only parse-offer.ts and parse-request.ts read scanned text', () => {
    const root = join(__dirname, '..');
    const files = ['src', 'app'].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => join(dir, file).replaceAll('\\', '/')),
    );
    const code = (file: string) => readFileSync(join(root, file), 'utf8');
    const matching = (pattern: RegExp) => files.filter((file) => pattern.test(code(file)));
    // only the privacy policy of a verifier: an https address the platform signed, after a confirmation
    expect(matching(/openURL|expo-web-browser|WebView/)).toEqual([
      'src/components/VerifierIdentityCard.tsx',
    ]);
    // untrusted JSON is read by the offer parser, the issuer metadata reader, the status client, the live channel and the verification request only
    // (purpose.ts: the univault_purpose claim of a request whose signature verification-request.ts has checked)
    expect(matching(/from 'zod'|JSON\.parse\(.*offer/i).sort()).toEqual([
      'src/offers/issuer-metadata.ts',
      'src/scan/classify.ts',
      'src/status/live-channel.ts',
      'src/status/status-client.ts',
      'src/verifier/dcql.ts',
      'src/verifier/purpose.ts',
      'src/verifier/verification-request.ts',
      'src/verifier/verifier-identity.ts',
    ]);
    // and fetched by safe-fetch.ts only (api-client.ts: our own backend, Diagnostics)
    expect(matching(/(\bfetch|fetchImpl)\(|\?\? fetch\b/).sort()).toEqual([
      'src/offers/safe-fetch.ts',
      'src/services/api-client.ts',
    ]);
    expect(matching(/parseOffer\(/).sort()).toEqual([
      'src/offers/parse-offer.ts',
      'src/offers/use-offer-reader.ts',
      // an offer from the platform's answer to a signed recovery poll (Decision 091): the same classifier and parser
      'src/recovery/recovery.ts',
    ]);
    // every scanned or pasted string goes through THE classifier first (the reader); the two adapters use it too
    expect(matching(/classifyScannedCode\(/).sort()).toEqual([
      'src/offers/parse-offer.ts',
      'src/offers/use-offer-reader.ts',
      'src/scan/classify.ts',
      'src/verifier/parse-request.ts',
    ]);
    expect(matching(/parseRequestLink\(/).sort()).toEqual(['src/verifier/parse-request.ts']);
    expect(matching(/onBarcodeScanned/)).toEqual(['src/offers/Viewfinder.tsx']);
  });
});
