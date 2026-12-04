/**
 * The wallet's header for a verifier's verification events (Decision 063, mobile-wallet.md §30.3): `UniVault-Wallet:
 * <android|ios>/<x.y.z>` on the request_uri fetch and on the response POST (a presentation or a decline), nothing
 * else identifying, and on no other request (the platform keys, offers and statuses go without it).
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import * as appInfo from '../src/config/app-info';
import { WALLET_HEADER, walletHeader } from '../src/config/app-info';
import { sendPresentation } from '../src/verifier/share';
import { loadVerificationRequest, sendDecline } from '../src/verifier/verification-request';
import {
  CLIENT_ID,
  PLATFORM,
  REQUEST_URI,
  RESPONSE_URI,
  RequestWorld,
  STATE,
} from './request-helpers';

const NOW = 1_796_000_000;
const realFetch = globalThis.fetch;
let world: RequestWorld;
/** Every request: its address and its headers (lower-case names). */
let seen: { url: string; headers: Record<string, string> }[];

beforeEach(() => {
  process.env.EXPO_PUBLIC_API_BASE_URL = `${PLATFORM}/api/v1`;
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
  world = new RequestWorld({ at: NOW });
  seen = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    seen.push({ url, headers: Object.fromEntries(new Headers(init.headers).entries()) });
    return world.fetch(url, init);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  jest.restoreAllMocks();
});

const expected = () => `${Platform.OS}/${Constants.expoConfig!.version}`;

describe('walletHeader()', () => {
  it('the platform and the app version, nothing else', () => {
    expect(walletHeader()).toEqual({ [WALLET_HEADER]: expected() });
    expect(expected()).toMatch(/^(android|ios)\/\d+\.\d+\.\d+$/);
  });

  it.each([
    ['android', 'android'],
    ['ios', 'ios'],
    ['web', 'unknown'],
    ['windows', 'unknown'],
  ])('Platform.OS %s → %s', (os, platform) => {
    jest.replaceProperty(Platform, 'OS', os as typeof Platform.OS);
    expect(walletHeader()[WALLET_HEADER]).toBe(`${platform}/${Constants.expoConfig!.version}`);
  });

  it.each([['1.2'], ['1.2.3-beta'], [''], [undefined]])(
    'a version that is not x.y.z (%j) is sent as 0.0.0',
    (version) => {
      jest.replaceProperty(Constants, 'expoConfig', {
        ...Constants.expoConfig!,
        version: version as string,
      });
      expect(walletHeader()[WALLET_HEADER]).toBe(`${Platform.OS}/0.0.0`);
    },
  );
});

describe('sent with the verification calls only', () => {
  it('the request_uri fetch carries it; the platform keys fetch does not', async () => {
    const result = await loadVerificationRequest(
      { clientId: CLIENT_ID, requestUri: REQUEST_URI },
      { now: () => NOW * 1000 },
    );
    expect(result.ok).toBe(true);
    const request = seen.find((r) => r.url === REQUEST_URI)!;
    expect(request.headers['univault-wallet']).toBe(expected());
    // nothing else that could identify the phone or the holder
    expect(Object.keys(request.headers).sort()).toEqual(['accept', 'univault-wallet']);
    const others = seen.filter((r) => r.url !== REQUEST_URI);
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((r) => !('univault-wallet' in r.headers))).toBe(true);
  });

  it('the decline carries it', async () => {
    world.answers[RESPONSE_URI] = { text: '{}' };
    expect(await sendDecline({ responseUri: RESPONSE_URI, state: STATE })).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
      'univault-wallet': expected(),
    });
  });

  it('the presentation carries it, on a repetition too', async () => {
    const headers: Record<string, string>[] = [];
    let calls = 0;
    const fetchImpl = jest.fn(async (_url: string, init: RequestInit = {}) => {
      headers.push(Object.fromEntries(new Headers(init.headers).entries()));
      calls += 1;
      if (calls === 1) throw new TypeError('Network request failed'); // no answer: tried once more
      return new Response('{"univault_outcome":"accepted"}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    expect(
      await sendPresentation({ responseUri: RESPONSE_URI, state: STATE }, '{"q":["p"]}', {
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).toBe('accepted');
    expect(headers).toHaveLength(2);
    for (const sent of headers)
      expect(sent).toEqual({
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
        'univault-wallet': expected(),
      });
  });
});
