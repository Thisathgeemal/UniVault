/**
 * The holder keys (src/security/keys.ts, Decision 027): P-256 generation, the kid, ES256
 * signatures (checked with Node's own crypto, an independent implementation), the installation key
 * created once, the paged public index, secure-store options and item sizes, deletion, the secure
 * randomness check, the Diagnostics self-test, and that private material never appears in
 * exports, return values, AsyncStorage, the index, logs or errors, or is reached by another file.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { p256 } from '@noble/curves/nist.js';
import {
  bytesToBase64Url,
  computeEcJwkThumbprint,
  createPresentation,
  verifyEs256,
  verifyKeyBinding,
  type HolderPublicJwk,
} from '@univault/crypto-core';
import * as SecureStore from 'expo-secure-store';
import { createPublicKey, generateKeyPairSync, sign as nodeSign, verify } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SecureRandomUnavailableError, secureRandomBytes } from '../src/lib/crypto-setup';
import {
  AUTH_PROOF_TTL_MS,
  AuthProof,
  endAuthProof,
  mintAuthProof,
} from '../src/security/auth-proof';
import { runKeySelfTest } from '../src/security/key-self-test';
import * as keys from '../src/security/keys';
import { SECURE_STORE_OPTIONS } from '../src/security/pin';
import { freshInstall, secureStore } from './setup-state';

const {
  createKey,
  deleteAllKeys,
  deleteKey,
  getInstallationKey,
  getPublicJwk,
  HolderKeyError,
  INDEX_PAGE_SIZE,
  inspectKeys,
  listKeys,
  MAX_INDEX_PAGES,
  sign,
  signJwt,
} = keys;

const KEY_PREFIX = 'univault.holderKey.';
const INDEX_PREFIX = 'univault.holderKeyIndex.';
const NAMES_PREFIX = 'univault.holderKeyNames.';
const setItem = SecureStore.setItemAsync as jest.Mock;
const getItem = SecureStore.getItemAsync as jest.Mock;
const deleteItem = SecureStore.deleteItemAsync as jest.Mock;

const utf8 = (text: string) => new TextEncoder().encode(text);
const fromB64 = (value: string) => new Uint8Array(Buffer.from(value, 'base64url'));
const stored = (prefix: string) => [...secureStore.keys()].filter((k) => k.startsWith(prefix));
const privateValues = () => stored(KEY_PREFIX).map((k) => secureStore.get(k)!);
const codeOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HolderKeyError);
  return (error as InstanceType<typeof HolderKeyError>).code;
};
/** Independent check with Node's crypto (JOSE's raw r || s encoding). */
async function nodeVerifies(kid: string, data: Uint8Array, signature: Uint8Array) {
  const jwk = await getPublicJwk(kid);
  const key = createPublicKey({ key: { ...jwk }, format: 'jwk' });
  return verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, signature);
}

beforeEach(async () => {
  await freshInstall();
});
afterEach(() => jest.restoreAllMocks());

describe('generation', () => {
  it('a P-256 key whose public point is on the curve and matches the stored private key', async () => {
    const { kid } = await createKey('credential');
    const jwk = await getPublicJwk(kid);
    expect(Object.keys(jwk).sort()).toEqual(['alg', 'crv', 'kid', 'kty', 'use', 'x', 'y']);
    expect(jwk).toMatchObject({ kty: 'EC', crv: 'P-256', kid, alg: 'ES256', use: 'sig' });
    const point = p256.Point.fromAffine({
      x: BigInt(`0x${Buffer.from(jwk.x, 'base64url').toString('hex')}`),
      y: BigInt(`0x${Buffer.from(jwk.y, 'base64url').toString('hex')}`),
    });
    expect(() => point.assertValidity()).not.toThrow();
    const secret = fromB64(secureStore.get(`${KEY_PREFIX}${kid}`)!);
    expect(secret).toHaveLength(32);
    expect(p256.utils.isValidSecretKey(secret)).toBe(true);
    expect(Buffer.from(p256.getPublicKey(secret, false).subarray(1, 33))).toEqual(
      Buffer.from(jwk.x, 'base64url'),
    );
  });

  it('kid = the RFC 7638 thumbprint (crypto-core); every key is different', async () => {
    const made = [await createKey('credential'), await createKey('credential')];
    expect(made[0]!.kid).not.toBe(made[1]!.kid);
    for (const { kid } of made) {
      expect(computeEcJwkThumbprint(await getPublicJwk(kid))).toBe(kid);
      expect(kid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(new Set(privateValues()).size).toBe(2);
  });

  it('getPublicJwk of an unknown kid fails', async () => {
    expect(await codeOf(getPublicJwk('nope'))).toBe('KEY_NOT_FOUND');
  });
});

describe('secure randomness', () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const replaceCrypto = (value: unknown) =>
    Object.defineProperty(globalThis, 'crypto', { value, configurable: true, writable: true });
  afterEach(() => {
    if (real) Object.defineProperty(globalThis, 'crypto', real);
    else delete (globalThis as { crypto?: unknown }).crypto;
  });

  it.each([
    ['crypto is missing', undefined],
    ['getRandomValues is missing', {}],
    [
      'getRandomValues was replaced after start-up (e.g. by Math.random)',
      { getRandomValues: (a: Uint8Array) => a.map(() => Math.floor(Math.random() * 256)) },
    ],
  ])('no key when %s', async (_name, value) => {
    replaceCrypto(value);
    expect(await codeOf(createKey('installation'))).toBe('RANDOMNESS_UNAVAILABLE');
    expect(await codeOf(createKey('credential'))).toBe('RANDOMNESS_UNAVAILABLE');
    expect(secureStore.size).toBe(0);
    expect(setItem).not.toHaveBeenCalled();
  });

  /** A fresh copy of crypto-setup that finds (and so trusts) the given source at start-up. */
  function setupWith(getRandomValues: unknown) {
    replaceCrypto({ getRandomValues });
    let module: typeof import('../src/lib/crypto-setup') | undefined;
    jest.isolateModules(() => {
      module = require('../src/lib/crypto-setup');
    });
    return module!;
  }

  it('a source that throws or does nothing is refused too', () => {
    const throws = setupWith(() => {
      throw new Error('native module missing');
    });
    expect(() => throws.secureRandomBytes(32)).toThrow('Secure randomness is not available');
    const stub = setupWith((array: Uint8Array) => array);
    expect(() => stub.secureRandomBytes(32)).toThrow('Secure randomness is not available');
  });

  it('never uses Math.random', async () => {
    const random = jest.spyOn(Math, 'random');
    await createKey('credential');
    expect(random).not.toHaveBeenCalled();
    expect(secureRandomBytes(48)).toHaveLength(48);
    expect(new SecureRandomUnavailableError().name).toBe('SecureRandomUnavailableError');
  });
});

describe('signing', () => {
  it('ES256: 64-byte r || s that Node verifies; another key or message does not', async () => {
    const a = await createKey('credential');
    const b = await createKey('credential');
    const data = utf8('hello');
    const signature = await sign(a.kid, data);
    expect(signature).toHaveLength(64);
    expect(await nodeVerifies(a.kid, data, signature)).toBe(true);
    expect(await nodeVerifies(b.kid, data, signature)).toBe(false);
    expect(await nodeVerifies(a.kid, utf8('hellp'), signature)).toBe(false);
    expect(verifyEs256(await getPublicJwk(a.kid), data, signature)).toBe(true);
    expect(verifyEs256(await getPublicJwk(b.kid), data, signature)).toBe(false);
  });

  it('verifyEs256 accepts signatures from Node and never throws', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' }) as HolderPublicJwk;
    for (let i = 0; i < 8; i++) {
      // Node gives high-S about half of the time
      const data = utf8(`message ${i}`);
      const signature = new Uint8Array(
        nodeSign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' }),
      );
      expect(verifyEs256(jwk, data, signature)).toBe(true);
    }
    expect(verifyEs256({ ...jwk, x: '!', y: '!' }, utf8('m'), new Uint8Array(64))).toBe(false);
    expect(verifyEs256(jwk, utf8('m'), new Uint8Array(3))).toBe(false);
  });

  it('signJwt: an OpenID4VCI-style proof, alg always ES256, payload kept', async () => {
    const { kid } = await createKey('credential');
    const jwk = await getPublicJwk(kid);
    const jwt = await signJwt(
      kid,
      { typ: 'openid4vci-proof+jwt', alg: 'none', jwk },
      { aud: 'https://issuer.example', nonce: 'n-1', iat: 1 },
    );
    const [h, p, s] = jwt.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      typ: 'openid4vci-proof+jwt',
      alg: 'ES256',
      jwk,
    });
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toEqual({
      aud: 'https://issuer.example',
      nonce: 'n-1',
      iat: 1,
    });
    expect(await nodeVerifies(kid, utf8(`${h}.${p}`), fromB64(s))).toBe(true);
    expect(h).not.toMatch(/=|\+|\//);
  });

  it('fails with fixed codes: unknown key, malformed kid, damaged item, unserialisable payload', async () => {
    const { kid } = await createKey('credential');
    expect(await codeOf(sign('A'.repeat(43), utf8('x')))).toBe('KEY_NOT_FOUND');
    getItem.mockClear();
    expect(await codeOf(sign('../univault.pinVerifier', utf8('x')))).toBe('KEY_NOT_FOUND');
    expect(getItem).not.toHaveBeenCalled(); // a kid can never name another item
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(await codeOf(signJwt(kid, {}, loop))).toBe('SIGN_FAILED');
    secureStore.set(`${KEY_PREFIX}${kid}`, 'not a key!');
    expect(await codeOf(sign(kid, utf8('x')))).toBe('SIGN_FAILED');
    secureStore.set(`${KEY_PREFIX}${kid}`, Buffer.alloc(32).toString('base64url')); // zero
    expect(await codeOf(sign(kid, utf8('x')))).toBe('SIGN_FAILED');
    getItem.mockRejectedValueOnce(new Error('keystore'));
    expect(await codeOf(sign(kid, utf8('x')))).toBe('STORE_FAILED');
  });

  it('reads private items only inside sign(), and overwrites the bytes afterwards', async () => {
    const { kid } = await createKey('credential');
    getItem.mockClear();
    await listKeys();
    await getPublicJwk(kid);
    await getInstallationKey();
    const read = () => getItem.mock.calls.map(([key]) => key as string);
    expect(read().some((key) => key.startsWith(KEY_PREFIX))).toBe(false);

    const wiped: Uint8Array[] = [];
    const fill = jest.spyOn(Uint8Array.prototype, 'fill').mockImplementation(function (
      this: Uint8Array,
      value,
    ) {
      for (let i = 0; i < this.length; i++) this[i] = value;
      wiped.push(this);
      return this;
    });
    await sign(kid, utf8('x'));
    fill.mockRestore();
    expect(read()).toContain(`${KEY_PREFIX}${kid}`);
    expect(wiped.some((a) => a.length === 32 && a.every((byte) => byte === 0))).toBe(true);
  });
});

describe('installation key', () => {
  it('is created once: later and simultaneous requests return the same kid', async () => {
    expect(await getInstallationKey()).toBeNull();
    const [a, b] = await Promise.all([createKey('installation'), createKey('installation')]);
    const c = await createKey('installation');
    expect(new Set([a.kid, b.kid, c.kid]).size).toBe(1);
    expect(stored(KEY_PREFIX)).toHaveLength(1);
    expect(await getInstallationKey()).toMatchObject({ kid: a.kid, purpose: 'installation' });
  });

  it('is not used for credentials: each credential key is its own', async () => {
    const installation = await createKey('installation');
    const credential = await createKey('credential');
    expect(credential.kid).not.toBe(installation.kid);
    expect((await listKeys()).map((k) => k.purpose)).toEqual(['installation', 'credential']);
  });
});

describe('storage', () => {
  it('one item per private key, a paged index and its names, all this-device-only', async () => {
    await createKey('installation');
    for (let i = 0; i < INDEX_PAGE_SIZE; i++) await createKey('credential');
    expect(stored(KEY_PREFIX)).toHaveLength(4);
    expect(stored(INDEX_PREFIX)).toEqual([`${INDEX_PREFIX}0`, `${INDEX_PREFIX}1`]);
    expect(await listKeys()).toHaveLength(4);
    await sign((await listKeys())[0]!.kid, utf8('x'));
    await deleteKey((await listKeys())[0]!.kid);
    for (const mock of [setItem, getItem, deleteItem]) {
      expect(mock).toHaveBeenCalled();
      for (const call of mock.mock.calls) expect(call.at(-1)).toEqual(SECURE_STORE_OPTIONS);
    }
    expect(SECURE_STORE_OPTIONS).toEqual({
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      requireAuthentication: false,
    });
    for (const key of secureStore.keys()) expect(key).toMatch(/^[A-Za-z0-9._-]+$/);
  });

  it('every item stays well below the 2 KB guidance, however many keys there are', async () => {
    await createKey('installation');
    for (let i = 0; i < 9; i++) await createKey('credential');
    const sizes = (prefix: string) =>
      stored(prefix).map((key) => Buffer.byteLength(secureStore.get(key)!));
    expect(sizes(KEY_PREFIX)).toEqual(Array(10).fill(43));
    expect(sizes(INDEX_PREFIX)).toHaveLength(4);
    // full pages measured at about 1.1 KB: docs/security/holder-keys.md §4
    expect(Math.max(...sizes(INDEX_PREFIX))).toBeLessThanOrEqual(1150);
    expect(Math.max(...sizes(NAMES_PREFIX))).toBeLessThanOrEqual(150);
  });

  it('nothing in AsyncStorage', async () => {
    const before = (AsyncStorage.setItem as jest.Mock).mock.calls.length;
    await createKey('installation');
    await runKeySelfTest();
    expect((AsyncStorage.setItem as jest.Mock).mock.calls).toHaveLength(before);
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
  });

  it('the index holds exactly { kid, purpose, publicJwk, createdAt, state }', async () => {
    await createKey('installation');
    const page = JSON.parse(secureStore.get(`${INDEX_PREFIX}0`)!) as {
      entries: Record<string, object>[];
    };
    expect(page).toMatchObject({ v: 1, page: 0, count: 1 });
    const entry = page.entries[0]!;
    expect(Object.keys(entry).sort()).toEqual([
      'createdAt',
      'kid',
      'publicJwk',
      'purpose',
      'state',
    ]);
    expect(entry.state).toBe('active');
    expect(Object.keys(entry.publicJwk!)).not.toContain('d');
    for (const secret of privateValues()) expect(JSON.stringify(page)).not.toContain(secret);
  });

  it('a free place is reused; unknown members of a stored entry are dropped', async () => {
    const made = [];
    for (let i = 0; i < 4; i++) made.push(await createKey('credential'));
    await deleteKey(made[0]!.kid);
    await createKey('credential');
    expect(stored(INDEX_PREFIX)).toHaveLength(2);
    expect(JSON.parse(secureStore.get(`${INDEX_PREFIX}0`)!).entries).toHaveLength(INDEX_PAGE_SIZE);
    const page = JSON.parse(secureStore.get(`${INDEX_PREFIX}1`)!);
    page.entries[0].publicJwk.d = 'SECRET';
    page.entries[0].extra = 'SECRET';
    secureStore.set(`${INDEX_PREFIX}1`, JSON.stringify(page));
    expect(JSON.stringify(await listKeys())).not.toContain('SECRET');
  });

  it.each([
    ['not JSON', () => '{'],
    ['not a list', () => '{}'],
    ['an empty entry', () => '{"v":1,"page":0,"count":1,"entries":[null]}'],
    ['a wrong count', (raw: string) => raw.replace('"count":1', '"count":2')],
    ['a wrong page number', (raw: string) => raw.replace('"page":0', '"page":1')],
    ['an unknown version', (raw: string) => raw.replace('"v":1', '"v":2')],
    ['an unknown state', (raw: string) => raw.replace('"active"', '"maybe"')],
    ['a wrong kid', (raw: string) => raw.replace(/"kid":"[^"]+"/, `"kid":"${'A'.repeat(43)}"`)],
    ['an unknown purpose', (raw: string) => raw.replace('"installation"', '"other"')],
    ['a bad date', (raw: string) => raw.replace(/"createdAt":"[^"]+"/, '"createdAt":"soon"')],
  ])('a damaged index (%s) is an error and is never overwritten', async (_name, damage) => {
    await createKey('installation');
    const damaged = damage(secureStore.get(`${INDEX_PREFIX}0`)!);
    secureStore.set(`${INDEX_PREFIX}0`, damaged);
    expect(await codeOf(listKeys())).toBe('INDEX_INVALID');
    expect(await codeOf(createKey('credential'))).toBe('INDEX_INVALID');
    expect(await codeOf(createKey('installation'))).toBe('INDEX_INVALID');
    expect(await inspectKeys()).toEqual({ state: 'damaged' });
    expect(secureStore.get(`${INDEX_PREFIX}0`)).toBe(damaged);
    expect(stored(KEY_PREFIX)).toHaveLength(1);
  });

  it.each([1, 2, 3, 4])(
    'a failed write (number %i of 4) leaves no private key, and the next request works',
    async (failing) => {
      const write = setItem.getMockImplementation()!;
      for (let i = 1; i < failing; i++) setItem.mockImplementationOnce(write);
      setItem.mockRejectedValueOnce(new Error('keystore'));
      expect(await codeOf(createKey('installation'))).toBe('STORE_FAILED');
      expect(stored(KEY_PREFIX)).toEqual([]);
      expect(await listKeys()).toEqual([]);
      await createKey('installation');
      expect(await getInstallationKey()).not.toBeNull();
      expect(stored(KEY_PREFIX)).toHaveLength(1);
    },
  );

  it('a limit of keys: an error, nothing written', async () => {
    const page = (n: number) => {
      const entries = Array.from({ length: INDEX_PAGE_SIZE }, () => {
        const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({
          format: 'jwk',
        }) as { x: string; y: string };
        const kid = computeEcJwkThumbprint({ kty: 'EC', crv: 'P-256', ...jwk });
        return {
          kid,
          purpose: 'credential',
          publicJwk: jwk,
          createdAt: '2026-11-29T08:00:00.000Z',
          state: 'active',
        };
      });
      return { v: 1, page: n, count: entries.length, entries };
    };
    for (let n = 0; n < MAX_INDEX_PAGES; n++) {
      secureStore.set(`${INDEX_PREFIX}${n}`, JSON.stringify(page(n)));
    }
    expect(await listKeys()).toHaveLength(48);
    expect(await codeOf(createKey('credential'))).toBe('INDEX_FULL');
    expect(setItem).not.toHaveBeenCalled();
  });
});

describe('deletion', () => {
  it('deleteKey removes the private key and the index entry only of that key', async () => {
    const a = await createKey('credential');
    const b = await createKey('credential');
    await deleteKey(a.kid);
    expect(stored(KEY_PREFIX)).toEqual([`${KEY_PREFIX}${b.kid}`]);
    expect((await listKeys()).map((k) => k.kid)).toEqual([b.kid]);
    expect(await codeOf(sign(a.kid, utf8('x')))).toBe('KEY_NOT_FOUND');
    await expect(deleteKey(a.kid)).resolves.toBeUndefined(); // already gone
    deleteItem.mockRejectedValueOnce(new Error('keystore'));
    expect(await codeOf(deleteKey(b.kid))).toBe('STORE_FAILED');
    expect(await listKeys()).toEqual([]); // pending: not usable any more
    expect(stored(KEY_PREFIX)).toHaveLength(1);
    await deleteKey(b.kid); // can be tried again
    expect(stored(KEY_PREFIX)).toEqual([]);
  });

  it('deleteAllKeys removes every key and every index page', async () => {
    await createKey('installation');
    for (let i = 0; i < 4; i++) await createKey('credential');
    secureStore.set('univault.other', 'kept');
    expect(await deleteAllKeys()).toBe(true);
    expect([...secureStore.keys()]).toEqual(['univault.other']);
    expect(await listKeys()).toEqual([]);
    expect(await deleteAllKeys()).toBe(true); // nothing left to do
  });

  it('deleteAllKeys also works on a damaged index, and can be repeated after a failure', async () => {
    await createKey('installation');
    secureStore.set(`${INDEX_PREFIX}0`, secureStore.get(`${INDEX_PREFIX}0`)!.slice(0, -5));
    deleteItem.mockRejectedValueOnce(new Error('keystore'));
    expect(await deleteAllKeys()).toBe(false);
    expect(stored(INDEX_PREFIX)).toHaveLength(1);
    expect(await deleteAllKeys()).toBe(true);
    expect(secureStore.size).toBe(0);
  });
});

describe('killed between two writes (docs/security/holder-keys.md §4)', () => {
  /** The process dies after `n` writes / deletes: every later one never happens. */
  async function killedAfter(n: number, task: () => Promise<unknown>) {
    const write = setItem.getMockImplementation()!;
    const remove = deleteItem.getMockImplementation()!;
    let left = n;
    const step =
      (real: (...args: unknown[]) => Promise<void>) =>
      async (...args: unknown[]) => {
        if (left-- <= 0) throw new Error('killed');
        return real(...args);
      };
    setItem.mockImplementation(step(write));
    deleteItem.mockImplementation(step(remove));
    const finished = await task().then(
      () => true,
      () => false,
    );
    setItem.mockImplementation(write);
    deleteItem.mockImplementation(remove);
    return finished;
  }
  /** Every stored private key belongs to a listed key, and the other way round. */
  async function expectNoOrphans() {
    const listed = (await listKeys()).map((k) => `${KEY_PREFIX}${k.kid}`);
    expect(stored(KEY_PREFIX).sort()).toEqual(listed.sort());
  }

  it.each([0, 1, 2, 3])(
    'create, killed after %i writes: the start-up check cleans up',
    async (n) => {
      const { kid } = await createKey('installation');
      expect(await killedAfter(n, () => createKey('credential'))).toBe(false);
      const pending = secureStore.get(`${INDEX_PREFIX}0`)!.includes('"pending"');
      expect(pending).toBe(n > 0);
      expect((await listKeys()).map((k) => k.kid)).toEqual([kid]); // a pending key is never usable
      expect(await inspectKeys()).toMatchObject({ state: 'ok', keys: [{ kid }] });
      await expectNoOrphans();
      expect(stored(KEY_PREFIX)).toHaveLength(1);
      expect(secureStore.get(`${INDEX_PREFIX}0`)).not.toContain('pending');
    },
  );

  it('create with every write done is complete', async () => {
    expect(await killedAfter(4, () => createKey('credential'))).toBe(true);
    await expectNoOrphans();
  });

  it('a pending installation key does not count: the next request makes a new one', async () => {
    await killedAfter(3, () => createKey('installation'));
    expect(await getInstallationKey()).toBeNull();
    await createKey('installation');
    await inspectKeys();
    await expectNoOrphans();
    expect(await listKeys()).toHaveLength(1);
  });

  it.each([1, 2, 3])('delete, killed after %i steps: finished at the next start', async (n) => {
    await createKey('installation');
    const { kid } = await createKey('credential');
    expect(await killedAfter(n, () => deleteKey(kid))).toBe(false);
    expect((await listKeys()).map((k) => k.purpose)).toEqual(['installation']);
    await inspectKeys();
    await expectNoOrphans();
    expect(stored(KEY_PREFIX)).toHaveLength(1);
  });

  it('a clean-up that fails leaves the entry pending for the next start', async () => {
    await killedAfter(3, () => createKey('credential'));
    deleteItem.mockRejectedValueOnce(new Error('keystore'));
    expect(await inspectKeys()).toEqual({ state: 'ok', keys: [] });
    expect(stored(KEY_PREFIX)).toHaveLength(1);
    expect(await inspectKeys()).toEqual({ state: 'ok', keys: [] });
    expect(stored(KEY_PREFIX)).toEqual([]);
  });

  it('a killed wipe is finished by the next one', async () => {
    for (let i = 0; i < 4; i++) await createKey('credential');
    for (const n of [1, 2, 3]) {
      expect(
        await killedAfter(n, async () => {
          if (!(await deleteAllKeys())) throw new Error('not done');
        }),
      ).toBe(false);
    }
    expect(await deleteAllKeys()).toBe(true);
    expect(secureStore.size).toBe(0);
  });
});

describe('damaged index', () => {
  async function fourKeys() {
    await createKey('installation');
    for (let i = 0; i < INDEX_PAGE_SIZE; i++) await createKey('credential');
  }

  it.each([0, 1])(
    'a missing page (%i) is damage, also the last one; nothing is overwritten',
    async (n) => {
      await fourKeys();
      secureStore.delete(`${INDEX_PREFIX}${n}`);
      expect(await inspectKeys()).toEqual({ state: 'damaged' });
      expect(await codeOf(createKey('credential'))).toBe('INDEX_INVALID');
      expect(secureStore.has(`${INDEX_PREFIX}${n}`)).toBe(false);
      // and the wipe still finds every private key
      expect(await deleteAllKeys()).toBe(true);
      expect(secureStore.size).toBe(0);
    },
  );

  it('a page after a gap, and a kid listed twice', async () => {
    await fourKeys();
    secureStore.delete(`${INDEX_PREFIX}0`);
    secureStore.delete(`${NAMES_PREFIX}0`);
    expect(await inspectKeys()).toEqual({ state: 'damaged' });
    await deleteAllKeys();
    await createKey('credential');
    const page = JSON.parse(secureStore.get(`${INDEX_PREFIX}0`)!);
    page.entries.push(page.entries[0]);
    page.count = 2;
    secureStore.set(`${INDEX_PREFIX}0`, JSON.stringify(page));
    expect(await inspectKeys()).toEqual({ state: 'damaged' });
  });

  it('a page that can never be read while the store works is damage; the wipe deletes it', async () => {
    await fourKeys();
    const read = getItem.getMockImplementation()!;
    getItem.mockImplementation(async (key: string, ...rest: unknown[]) => {
      if (key === `${INDEX_PREFIX}0` && secureStore.has(key)) throw new Error('Could not decrypt');
      return read(key, ...rest);
    });
    expect(await inspectKeys()).toEqual({ state: 'damaged' });
    expect(await deleteAllKeys()).toBe(true);
    getItem.mockImplementation(read);
    expect(secureStore.size).toBe(0);
  });

  it('a store that is unavailable is not damage, and is not wiped', async () => {
    await fourKeys();
    const before = new Map(secureStore);
    const read = getItem.getMockImplementation()!;
    const write = setItem.getMockImplementation()!;
    getItem.mockRejectedValue(new Error('User interaction is not allowed.'));
    setItem.mockRejectedValue(new Error('User interaction is not allowed.'));
    expect(await inspectKeys()).toEqual({ state: 'unavailable' });
    expect(await deleteAllKeys()).toBe(false);
    getItem.mockImplementation(read);
    setItem.mockImplementation(write);
    expect(new Map(secureStore)).toEqual(before);
    expect(await inspectKeys()).toMatchObject({ state: 'ok' });
  });
});

describe('private material never leaves', () => {
  /** Every string and byte array inside a value, and every property name. */
  function contents(value: unknown, names: string[] = [], texts: string[] = []) {
    if (value instanceof Uint8Array) {
      texts.push(Buffer.from(value).toString('base64url'), Buffer.from(value).toString('hex'));
    } else if (value instanceof Error) {
      texts.push(String(value), value.stack ?? '');
      expect(value.cause).toBeUndefined();
      contents({ ...value }, names, texts);
    } else if (typeof value === 'object' && value !== null) {
      for (const [name, inner] of Object.entries(value)) {
        names.push(name);
        contents(inner, names, texts);
      }
    } else {
      texts.push(String(value));
    }
    return { names, texts };
  }

  it('the module exports only the documented API', () => {
    expect(Object.keys(keys).sort()).toEqual([
      'HolderKeyError',
      'INDEX_PAGE_SIZE',
      'MAX_INDEX_PAGES',
      'createKey',
      'deleteAllKeys',
      'deleteKey',
      'getInstallationKey',
      'getPublicJwk',
      'inspectKeys',
      'keyBindingSigner',
      'listKeys',
      'sign',
      'signJwt',
      'signKeyBinding',
    ]);
    expect(Object.keys(keys).join(' ')).not.toMatch(/private|secret|export|import/i);
  });

  it('no return value, log or error contains a "d" member or the private key', async () => {
    const logged: string[] = [];
    for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
      jest.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    }
    const installation = await createKey('installation');
    const credential = await createKey('credential');
    const secrets = privateValues();
    expect(secrets).toHaveLength(2);

    const results: unknown[] = [
      installation,
      credential,
      await listKeys(),
      await getPublicJwk(credential.kid),
      await getInstallationKey(),
      await inspectKeys(),
      await sign(credential.kid, utf8('x')),
      await signJwt(credential.kid, { typ: 'openid4vci-proof+jwt' }, { nonce: 'n' }),
      await runKeySelfTest(),
      // the store's own errors (which could quote a value) never pass through
      ...(await Promise.all([
        ...[() => sign(credential.kid, utf8('x')), () => listKeys()].map((call) => {
          getItem.mockRejectedValueOnce(new Error(`boom ${secrets.join()}`));
          return call().catch((e: unknown) => e);
        }),
      ])),
    ];
    setItem.mockImplementationOnce(async (_key: string, value: string) => {
      throw new Error(`could not store ${value}`);
    });
    results.push(await createKey('credential').catch((e: unknown) => e));
    results.push(await deleteKey(credential.kid), await deleteAllKeys());

    const { names, texts } = contents(results);
    expect(names).not.toContain('d');
    const everything = [...texts, ...logged].join('\n');
    for (const secret of secrets) {
      expect(everything.includes(secret)).toBe(false);
      expect(everything.includes(Buffer.from(secret, 'base64url').toString('hex'))).toBe(false);
    }
    expect(logged).toEqual([]);
  });

  it('no other file names the stored keys or generates / signs with P-256', () => {
    const root = join(__dirname, '..');
    const files = ['src', 'app'].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => join(dir, file).replaceAll('\\', '/')),
    );
    expect(files).toContain('src/security/keys.ts');
    const offenders = files.filter(
      (file) =>
        file !== 'src/security/keys.ts' &&
        /univault\.holderKey|randomSecretKey|p256\.(sign|keygen|getPublicKey|utils)/.test(
          readFileSync(join(root, file), 'utf8'),
        ),
    );
    expect(offenders).toEqual([]);
  });
});

describe('self-test (Diagnostics)', () => {
  const clock = () => {
    let t = 0;
    return () => (t += 7);
  };

  it('passes and removes its temporary key', async () => {
    await createKey('installation');
    const before = new Map(secureStore);
    expect(await runKeySelfTest(clock())).toEqual({ pass: true, durationMs: 7, failure: null });
    expect(new Map(secureStore)).toEqual(before);
    expect(await runKeySelfTest()).toMatchObject({ pass: true });
  });

  it('cleans up after a failed step and reports only a code', async () => {
    await createKey('installation');
    const before = new Map(secureStore);
    jest.spyOn(keys, 'sign').mockRejectedValueOnce(new HolderKeyError('SIGN_FAILED'));
    expect(await runKeySelfTest(clock())).toMatchObject({ pass: false, failure: 'SIGN_FAILED' });
    jest.spyOn(keys, 'sign').mockResolvedValueOnce(new Uint8Array(64).fill(1));
    expect(await runKeySelfTest(clock())).toMatchObject({ pass: false, failure: 'VERIFY_FAILED' });
    expect(new Map(secureStore)).toEqual(before);
  });

  it('reports a failed generation, an unexpected error and a failed clean-up', async () => {
    jest.spyOn(keys, 'createKey').mockRejectedValueOnce(new Error('secret detail'));
    expect(await runKeySelfTest(clock())).toEqual({ pass: false, durationMs: 7, failure: 'ERROR' });
    jest.spyOn(keys, 'deleteKey').mockRejectedValue(new HolderKeyError('STORE_FAILED'));
    expect(await runKeySelfTest(clock())).toMatchObject({ failure: 'CLEANUP_FAILED' });
    jest.spyOn(keys, 'sign').mockRejectedValueOnce(new HolderKeyError('SIGN_FAILED'));
    expect(await runKeySelfTest(clock())).toMatchObject({ failure: 'SIGN_FAILED' }); // first cause
  });
});

describe('key-binding JWT (RFC 9901, for presentations): only with an AuthProof (Decision 048)', () => {
  const part = (value: object) => bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  const kbInput = (payload: object = { nonce: 'n-1', aud: 'a', iat: 1 }, typ = 'kb+jwt') =>
    new TextEncoder().encode(`${part({ typ, alg: 'ES256' })}.${part(payload)}`);
  const NOW = 1_796_000_000_000;
  const proof = (nonce = 'n-1', signatures = 1) => mintAuthProof({ nonce, signatures, now: NOW });

  it('crypto-core gets a signer, never a key: createPresentation() with keyBindingSigner() verifies against the credential’s cnf', async () => {
    const { kid } = await keys.createKey('credential');
    const { kty, crv, x, y } = await keys.getPublicJwk(kid);
    const sdJwt = `${part({ alg: 'RS256' })}.${part({ cnf: { jwk: { kty, crv, x, y } } })}.AAAA~`;
    const authorised = proof('n-1', 2);
    const present = async (signer: Awaited<ReturnType<typeof keys.keyBindingSigner>>) =>
      createPresentation({
        sdJwt,
        select: { claims: [] },
        signer,
        nonce: 'n-1',
        audience: 'https://verifier.example',
        issuedAt: 1_796_000_000,
      });
    const signer = await keys.keyBindingSigner(kid, authorised, NOW);
    // the public key and a function: nothing private
    expect(Object.keys(signer).sort()).toEqual(['alg', 'publicJwk', 'sign']);
    expect(signer).toMatchObject({ alg: 'ES256', publicJwk: { kty, crv, x, y } });
    for (const secret of privateValues()) expect(JSON.stringify(signer)).not.toContain(secret);
    expect(signer.publicJwk).not.toHaveProperty('d');
    const presentation = await present(signer);
    const policy = {
      expectedAud: 'https://verifier.example',
      expectedNonce: 'n-1',
      now: 1_796_000_010,
      maxAgeSeconds: 60,
    };
    expect(verifyKeyBinding(presentation, policy)).toMatchObject({
      valid: true,
      holderJwk: { x, y },
    });
    // another credential's key: crypto-core refuses before signing, nothing of the proof is spent
    const other = await keys.createKey('credential');
    await expect(
      present(await keys.keyBindingSigner(other.kid, authorised, NOW)),
    ).rejects.toMatchObject({
      code: 'HOLDER_KEY_MISMATCH',
    });
    expect(authorised.used).toBe(false);
    // forced through signKeyBinding() with the other key, the signature does not verify
    const shown = presentation.slice(0, presentation.lastIndexOf('~') + 1);
    const signingInput = presentation.slice(shown.length, presentation.lastIndexOf('.'));
    const wrong = await keys.signKeyBinding(other.kid, utf8(signingInput), authorised, NOW);
    expect(verifyKeyBinding(`${shown}${signingInput}.${bytesToBase64Url(wrong)}`, policy)).toEqual({
      valid: false,
      error: 'INVALID_SIGNATURE',
    });
    // both signatures spent: a third is refused, by the signer too
    expect(authorised.used).toBe(true);
    await expect(keys.signKeyBinding(kid, kbInput(), authorised, NOW)).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
    });
    await expect(present(signer)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  });

  it('keyBindingSigner(): an unknown kid is KEY_NOT_FOUND; its sign() needs the proof for the nonce it signs', async () => {
    expect(await codeOf(keys.keyBindingSigner('nope', proof(), NOW))).toBe('KEY_NOT_FOUND');
    const { kid } = await keys.createKey('credential');
    const signer = await keys.keyBindingSigner(kid, proof('another-nonce'), NOW);
    expect(await codeOf(Promise.resolve(signer.sign(kbInput())))).toBe('AUTH_REQUIRED');
    // not a key-binding JWT: refused, as signKeyBinding() refuses it
    expect(await codeOf(Promise.resolve(signer.sign(utf8('plain.text'))))).toBe('SIGN_FAILED');
    // without `now` it checks the proof at the real clock: a proof minted now signs, one from NOW has expired
    const fresh = mintAuthProof({ nonce: 'n-1', signatures: 1, now: Date.now() });
    expect((await (await keys.keyBindingSigner(kid, fresh)).sign(kbInput())).length).toBe(64);
    const old = await keys.keyBindingSigner(kid, proof());
    expect(await codeOf(Promise.resolve(old.sign(kbInput())))).toBe('AUTH_REQUIRED');
  });

  it('the unlocked app alone cannot sign one: sign() and signJwt() refuse kb+jwt in any letter case, before the key is read', async () => {
    const { kid } = await keys.createKey('credential');
    getItem.mockClear();
    for (const typ of ['kb+jwt', 'KB+JWT', 'Kb+Jwt']) {
      await expect(keys.sign(kid, kbInput(undefined, typ))).rejects.toMatchObject({
        code: 'AUTH_REQUIRED',
        message: 'The holder has not authorised this disclosure',
      });
      await expect(keys.signJwt(kid, { typ }, { nonce: 'n-1' })).rejects.toMatchObject({
        code: 'AUTH_REQUIRED',
      });
    }
    // a kb+jwt header with a payload that is not JSON is still refused
    const broken = new TextEncoder().encode(`${part({ typ: 'kb+jwt' })}.@@@`);
    await expect(keys.sign(kid, broken)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(getItem).not.toHaveBeenCalledWith(`univault.holderKey.${kid}`, expect.anything());
    // other signatures go on as before (receiving, DPoP, the live channel, the self-test)
    await expect(keys.signJwt(kid, { typ: 'dpop+jwt' }, { nonce: 'n' })).resolves.toMatch(/\./);
    await expect(keys.sign(kid, new TextEncoder().encode('not a jws'))).resolves.toHaveLength(64);
    await expect(keys.sign(kid, new TextEncoder().encode('@@.@@'))).resolves.toHaveLength(64);
  });

  it('signKeyBinding(): a proof is required (type and run time), for the same nonce, unexpired and unused', async () => {
    const { kid } = await keys.createKey('credential');
    const refused = (call: Promise<unknown>) =>
      expect(call).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    // @ts-expect-error: no proof, no signature
    await refused(keys.signKeyBinding(kid, kbInput()));
    const fake = { requestNonce: 'n-1', expiresAt: NOW + 1000, used: false };
    // @ts-expect-error: an object literal is not an AuthProof (private members)
    await refused(keys.signKeyBinding(kid, kbInput(), fake, NOW));
    // a prototype trick has the shape but was never minted
    const forged = Object.assign(Object.create(AuthProof.prototype) as object, {
      requestNonce: 'n-1',
      expiresAt: NOW + 1000,
    });
    await refused(keys.signKeyBinding(kid, kbInput(), forged as never, NOW));
    await refused(keys.signKeyBinding(kid, kbInput(), proof('another-nonce'), NOW));
    await refused(keys.signKeyBinding(kid, kbInput(), proof(), NOW + AUTH_PROOF_TTL_MS));
    const ended = proof();
    endAuthProof(ended);
    await refused(keys.signKeyBinding(kid, kbInput(), ended, NOW));
    // single use
    const once = proof();
    await expect(
      keys.signKeyBinding(kid, kbInput(), once, NOW + AUTH_PROOF_TTL_MS - 1),
    ).resolves.toHaveLength(64);
    await refused(keys.signKeyBinding(kid, kbInput(), once, NOW));
    // a refused proof is not spent by the refusal: the right nonce still works once
    const kept = proof();
    await refused(keys.signKeyBinding(kid, kbInput({ nonce: 'other' }), kept, NOW));
    await expect(keys.signKeyBinding(kid, kbInput(), kept, NOW)).resolves.toHaveLength(64);
  });

  it('signKeyBinding() signs key-binding JWTs only: anything else is SIGN_FAILED and spends nothing', async () => {
    const { kid } = await keys.createKey('credential');
    const authorised = proof();
    for (const data of [
      new TextEncoder().encode('not a jws'),
      new TextEncoder().encode(`${part({ typ: 'kb+jwt' })}.@@@`),
      kbInput({ nonce: 'n-1' }, 'dpop+jwt'),
      kbInput({ aud: 'a' }),
      new TextEncoder().encode(`${part({ typ: 'kb+jwt' })}.${part({ nonce: 'n-1' })}.extra`),
      new TextEncoder().encode(
        `${part({ typ: 'kb+jwt' })}.${bytesToBase64Url(new TextEncoder().encode('null'))}`,
      ),
    ]) {
      await expect(keys.signKeyBinding(kid, data, authorised, NOW)).rejects.toMatchObject({
        code: 'SIGN_FAILED',
      });
    }
    expect(authorised.used).toBe(false);
  });
});
