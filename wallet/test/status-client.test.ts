/**
 * The status client (src/status/status-client.ts, Decision 033) against a fake issuer: requests, every
 * check of the signed answer, chunks, and nothing in errors or logs. The real backend:
 * backend/test/wallet-receive.test.ts.
 */
import { generateKeyPairSync } from 'node:crypto';
import * as appInfo from '../src/config/app-info';
import * as cryptoSetup from '../src/lib/crypto-setup';
import {
  fetchStatuses,
  ISSUER_STATUSES,
  StatusError,
  type StatusOptions,
  type StatusProblem,
} from '../src/status/status-client';
import {
  b64,
  decodePart,
  FakeIssuer,
  ISSUER,
  issueSdJwt,
  KID,
  METADATA,
  otherRsa,
  signAsIssuer,
  VC_ISSUER,
  type Endpoint,
  type FakeAnswer,
} from './receive-helpers';

const id = (n: number) => `3b9f0f6e-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = (n: number) => Array.from({ length: n }, (_, i) => id(i + 1));
/** Seconds; the phone's clock in every test. */
const NOW = 1_796_000_000;
const HEADER = { alg: 'RS256', typ: 'univault-status+jwt', kid: KID };

let issuer: FakeIssuer;
const realFetch = globalThis.fetch;
/** What the issuer knows; anything else is unknown. */
let known: Record<string, string>;

const nonceOf = (body: string) => (JSON.parse(body) as { nonce: string }).nonce;
const asked = (body: string) => (JSON.parse(body) as { credentialIds: string[] }).credentialIds;
interface Change {
  header?: object;
  payload?: object;
  statuses?: (list: { credentialId: string; status: string }[]) => unknown;
  signWith?: typeof otherRsa.privateKey;
  token?: (token: string) => string;
}
/** The issuer's normal answer, changed as asked. */
const answer = (body: string, change: Change = {}): FakeAnswer => {
  const list = asked(body).map((credentialId) => ({
    credentialId,
    status: known[credentialId] ?? 'unknown',
  }));
  const token = signAsIssuer(
    { ...HEADER, ...change.header },
    {
      iss: ISSUER,
      iat: NOW,
      exp: NOW + 300,
      nonce: nonceOf(body),
      statuses: change.statuses ? change.statuses(list) : list,
      ...change.payload,
    },
    change.signWith,
  );
  return { text: change.token ? change.token(token) : token, type: 'application/jwt' };
};
const changed = (change: Change) => issuer.on('status', ({ body }) => answer(body, change));

const fetched = (list: string[] = ids(2), options: StatusOptions = {}, from = ISSUER) =>
  fetchStatuses(from, list, { now: () => NOW * 1000, ...options });
async function problem(result: Promise<unknown>): Promise<StatusProblem> {
  const error: unknown = await result.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StatusError);
  const { message, cause } = error as StatusError;
  expect(message).toBe('The credential statuses could not be checked');
  expect(cause).toBeUndefined();
  return (error as StatusError).problem;
}

beforeEach(() => {
  issuer = new FakeIssuer();
  globalThis.fetch = issuer.fetch as unknown as typeof fetch;
  known = { [id(1)]: 'valid' };
  issuer.on('status', ({ body }) => answer(body));
});
afterEach(() => {
  globalThis.fetch = realFetch;
  jest.restoreAllMocks();
});

describe('the request', () => {
  it('asks the advertised endpoint of the issuer for exactly these ids', async () => {
    await fetched();
    expect(issuer.calls.map((call) => call.endpoint)).toEqual(['issuer', 'vc', 'jwks', 'status']);
    const { request } = issuer.calls.at(-1)!;
    expect(request).toMatchObject({
      url: `${ISSUER}/status`,
      method: 'POST',
      headers: { Accept: 'application/jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonce: nonceOf(request.body), credentialIds: ids(2) }),
    });
    expect(nonceOf(request.body)).toMatch(/^[A-Za-z0-9_-]{22}$/); // 16 bytes
    // public: no code, token or proof
    expect(Object.keys(request.headers).sort()).toEqual(['Accept', 'Content-Type']);
    const [, init] = issuer.fetch.mock.calls.at(-1)!;
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', cache: 'no-store' });
  });

  it('every status, in the order asked for, with the issuer’s time', async () => {
    const list = ids(ISSUER_STATUSES.length);
    list.forEach((each, i) => (known[each] = ISSUER_STATUSES[i]!));
    changed({ statuses: (all) => [...all].reverse() });
    expect(await fetched(list)).toEqual({
      serverTime: new Date(NOW * 1000).toISOString(),
      statuses: list.map((credentialId, i) => ({ credentialId, status: ISSUER_STATUSES[i] })),
    });
  });

  it('50 ids are one request, 51 are two; keys and metadata are read once', async () => {
    await fetched(ids(50));
    expect(issuer.count('status')).toBe(1);
    known[id(51)] = 'revoked';
    let made = 0;
    issuer.on('status', ({ body }) => {
      made += 1;
      return answer(body, { payload: { iat: NOW - made } }); // the second one is older
    });
    const result = await fetched(ids(51));
    const sent = issuer.calls.filter((c) => c.endpoint === 'status').slice(1);
    expect(sent.map(({ request }) => asked(request.body))).toEqual([ids(50), [id(51)]]);
    // a nonce of its own for every request
    const all = issuer.calls.filter((c) => c.endpoint === 'status');
    expect(new Set(all.map(({ request }) => nonceOf(request.body))).size).toBe(3);
    expect(result.statuses.map((s) => s.credentialId)).toEqual(ids(51));
    expect(result.statuses.at(-1)).toEqual({ credentialId: id(51), status: 'revoked' });
    expect(result.serverTime).toBe(new Date((NOW - 2) * 1000).toISOString());
    expect(issuer.count('jwks')).toBe(2); // once per call
  });

  it('a problem in a later chunk: no statuses at all', async () => {
    issuer.on('status', ({ body }) =>
      asked(body).length === 50 ? answer(body) : { status: 503, json: {} },
    );
    expect(await problem(fetched(ids(51)))).toBe('unavailable');
  });

  it.each<[string, string[]]>([
    ['no ids', []],
    ['a malformed id', [id(1), 'not-a-uuid']],
    ['a repeated id', [id(1), id(1)]],
    ['a repeated id in another case', [id(1), id(1).toUpperCase()]],
  ])('%s: refused before anything is sent', async (_name, list) => {
    expect(await problem(fetched(list))).toBe('invalid-ids');
    expect(issuer.fetch).not.toHaveBeenCalled();
  });

  it('the real clock is used by default', async () => {
    const iat = Math.floor(Date.now() / 1000);
    changed({ payload: { iat, exp: iat + 300 } });
    const { serverTime } = await fetchStatuses(ISSUER, ids(1));
    expect(serverTime).toBe(new Date(iat * 1000).toISOString());
  });
});

describe('addresses and the network', () => {
  it('release builds: https only', async () => {
    jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(false);
    expect(await problem(fetched())).toBe('unsupported');
    expect(issuer.fetch).not.toHaveBeenCalled();
  });

  it.each(['http://shop.example/x', 'ftp://a.example', 'not a url', `${ISSUER}?a=b`])(
    'issuer %s → unsupported, nothing is sent',
    async (from) => {
      expect(await problem(fetched(ids(1), {}, from))).toBe('unsupported');
      expect(issuer.fetch).not.toHaveBeenCalled();
    },
  );

  it.each<[string, Endpoint, FakeAnswer, StatusProblem]>([
    [
      'metadata of another issuer',
      'issuer',
      { json: { ...METADATA, credential_issuer: `${ISSUER}/` } },
      'unsupported',
    ],
    [
      'no status endpoint',
      'issuer',
      { json: { ...METADATA, univault_status_endpoint: undefined } },
      'unsupported',
    ],
    [
      'a status endpoint elsewhere',
      'issuer',
      { json: { ...METADATA, univault_status_endpoint: 'http://192.168.1.99/status' } },
      'unsupported',
    ],
    ['metadata not available', 'issuer', { status: 500, json: {} }, 'network'],
    ['keys of another issuer', 'vc', { json: { ...VC_ISSUER, issuer: 'x' } }, 'unsupported'],
    ['keys not available', 'jwks', { status: 500, json: {} }, 'network'],
    ['429', 'status', { status: 429, json: {} }, 'rate-limited'],
    ['503', 'status', { status: 503, json: {} }, 'unavailable'],
    ['400', 'status', { status: 400, json: {} }, 'refused'],
    ['404', 'status', { status: 404, json: {} }, 'refused'],
    [
      'a proxy’s error page',
      'status',
      { status: 502, text: '<html>', type: 'text/html' },
      'network',
    ],
    ['200 as JSON', 'status', { json: { statuses: [] } }, 'network'],
    ['200 as HTML', 'status', { text: 'a.b.c', type: 'text/html' }, 'network'],
    [
      'an error as a JWT',
      'status',
      { status: 400, text: 'a.b.c', type: 'application/jwt' },
      'network',
    ],
    [
      'an answer of 17 KB',
      'status',
      { text: 'x'.repeat(17 * 1024), type: 'application/jwt' },
      'too-large',
    ],
  ])('%s', async (_name, endpoint, result, expected) => {
    issuer.on(endpoint, () => result);
    expect(await problem(fetched())).toBe(expected);
  });

  it('no connection, or the wallet is locked meanwhile', async () => {
    issuer.on('status', () => {
      throw new TypeError('Network request failed');
    });
    expect(await problem(fetched())).toBe('network');

    const controller = new AbortController();
    issuer.on('status', ({ body }) => {
      controller.abort();
      return new Promise((resolve) => setTimeout(() => resolve(answer(body)), 50));
    });
    expect(await problem(fetched(ids(1), { signal: controller.signal }))).toBe('network');
    expect(await problem(fetched(ids(1), { signal: controller.signal }))).toBe('network');
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
});

describe('the signed answer', () => {
  const part = (token: string, index: number, value: unknown) =>
    token
      .split('.')
      .map((segment, i) => (i === index ? b64(value) : segment))
      .join('.');
  const thief = generateKeyPairSync('rsa', { modulusLength: 2048 });

  it.each<[string, Change, StatusProblem]>([
    [
      'a tampered payload (revoked → valid)',
      {
        token: (token) => {
          const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as {
            statuses: { status: string }[];
          };
          payload.statuses[0]!.status = 'valid';
          return part(token, 1, { ...payload, extra: 1 });
        },
      },
      'bad-signature',
    ],
    [
      'a tampered header',
      { token: (token) => part(token, 0, { ...HEADER, x: 1 }) },
      'bad-signature',
    ],
    ['another key under the same kid', { signWith: thief.privateKey }, 'bad-signature'],
    ['a wrong kid', { header: { kid: 'other-key' } }, 'unknown-key'],
    ['no kid', { header: { kid: undefined } }, 'unknown-key'],
    ['alg none', { header: { alg: 'none' } }, 'malformed'],
    ['alg HS256', { header: { alg: 'HS256' } }, 'malformed'],
    ['the typ of a credential', { header: { typ: 'dc+sd-jwt' } }, 'malformed'],
    ['crit', { header: { crit: ['exp'] } }, 'malformed'],
    ['not a JWS', { token: () => 'hello' }, 'malformed'],
    ['a wrong issuer', { payload: { iss: `${ISSUER}-2` } }, 'wrong-issuer'],
    ['no issuer', { payload: { iss: undefined } }, 'malformed'],
    ['another nonce', { payload: { nonce: 'A'.repeat(22) } }, 'wrong-nonce'],
    ['no nonce', { payload: { nonce: undefined } }, 'wrong-nonce'],
    ['a nonce that is a list', { payload: { nonce: [] } }, 'wrong-nonce'],
    ['iat 601 s ago', { payload: { iat: NOW - 601, exp: NOW - 301 } }, 'expired'],
    ['exp 601 s ago', { payload: { iat: NOW, exp: NOW - 601 } }, 'expired'],
    ['iat 601 s ahead', { payload: { iat: NOW + 601, exp: NOW + 901 } }, 'from-future'],
    ['iat as text', { payload: { iat: String(NOW) } }, 'malformed'],
    ['no exp', { payload: { exp: undefined } }, 'malformed'],
    ['no statuses', { payload: { statuses: undefined } }, 'malformed'],
    [
      'a status that does not exist',
      { statuses: (list) => list.map((s) => ({ ...s, status: 'active' })) },
      'malformed',
    ],
    ['a missing id', { statuses: (list) => list.slice(1) }, 'missing-ids'],
    ['no ids', { statuses: () => [] }, 'missing-ids'],
    [
      'an id that was not asked for',
      { statuses: (list) => [...list, { credentialId: id(99), status: 'valid' }] },
      'unexpected-ids',
    ],
    [
      'another id instead',
      { statuses: (list) => [{ ...list[0]!, credentialId: id(99) }, list[1]] },
      'unexpected-ids',
    ],
    [
      'an id twice, with two statuses',
      { statuses: (list) => [...list, { ...list[0]!, status: 'revoked' }] },
      'unexpected-ids',
    ],
    [
      'an id in another case',
      { payload: { statuses: [{ credentialId: 'X', status: 'valid' }] } },
      'unexpected-ids',
    ],
  ])('%s → refused', async (_name, change, expected) => {
    changed(change);
    expect(await problem(fetched())).toBe(expected);
  });

  it('a replayed answer is refused: its nonce was for an earlier request', async () => {
    known = { [id(1)]: 'valid' };
    let recorded = '';
    issuer.on('status', ({ body }) => {
      const result = answer(body);
      recorded = result.text!;
      return result;
    });
    expect((await fetched(ids(1))).statuses[0]!.status).toBe('valid');
    known = { [id(1)]: 'revoked' }; // meanwhile
    issuer.on('status', () => ({ text: recorded, type: 'application/jwt' }));
    expect(await problem(fetched(ids(1)))).toBe('wrong-nonce');
    // and one answer cannot stand for two requests of the same call
    let first = '';
    issuer.on('status', ({ body }) => {
      first ||= answer(body).text!;
      return { text: first, type: 'application/jwt' };
    });
    expect(await problem(fetched(ids(51)))).toBe('wrong-nonce');
  });

  it.each([
    ['3 minutes slow', -180],
    ['3 minutes fast', 180],
    ['10 minutes slow', -600],
    ['10 minutes fast', 600],
  ])('a phone clock that is %s is accepted', async (_name, offset) => {
    const result = await fetched(ids(1), { now: () => (NOW + offset) * 1000 });
    expect(result.serverTime).toBe(new Date(NOW * 1000).toISOString()); // the issuer's time
  });

  it.each<[string, number, StatusProblem]>([
    ['20 minutes slow', -1200, 'from-future'],
    ['20 minutes fast', 1200, 'expired'],
  ])('a phone clock that is %s is refused', async (_name, offset, expected) => {
    expect(await problem(fetched(ids(1), { now: () => (NOW + offset) * 1000 }))).toBe(expected);
  });

  it('a credential presented as the answer is refused, whatever it contains', async () => {
    const credential = issueSdJwt({ kty: 'EC' }).split('~')[0]!;
    expect(decodePart(credential.split('.')[0]!).typ).toBe('dc+sd-jwt');
    for (const text of [credential, issueSdJwt({ kty: 'EC' })]) {
      issuer.on('status', () => ({ text, type: 'application/jwt' }));
      expect(await problem(fetched(ids(1)))).toBe('malformed');
    }
    // a credential with all the members of a right answer: only its typ is wrong
    changed({ header: { typ: 'dc+sd-jwt' } });
    expect(await problem(fetched(ids(1)))).toBe('malformed');
    changed({});
    await fetched(ids(1));
  });

  it('no random numbers: nothing is sent', async () => {
    jest.spyOn(cryptoSetup, 'secureRandomBytes').mockImplementation(() => {
      throw new Error('Secure randomness is not available');
    });
    await expect(fetched(ids(1))).rejects.toThrow('Secure randomness is not available');
    expect(issuer.count('status')).toBe(0);
  });

  it('an answer signed by the issuer’s other published key is accepted (rotation)', async () => {
    const jwk = otherRsa.publicKey.export({ format: 'jwk' });
    issuer.on('jwks', () => ({ json: { keys: [{ ...jwk, kid: 'new-key' }] } }));
    changed({ header: { kid: 'new-key' }, signWith: otherRsa.privateKey });
    expect((await fetched(ids(1))).statuses).toEqual([{ credentialId: id(1), status: 'valid' }]);
  });

  it('an additional member is ignored, and nothing but id and status is returned', async () => {
    changed({
      payload: { note: 'x' },
      statuses: (list) => list.map((s) => ({ ...s, reason: 'employment_ended' })),
    });
    expect((await fetched(ids(1))).statuses).toEqual([{ credentialId: id(1), status: 'valid' }]);
  });
});
