/**
 * The crypto benchmark (src/benchmark, docs/testing/mobile-crypto-performance.md): the flag, every operation's check with
 * the wallet's own code, compatibility, environment, the screen, what is shared, the texts.
 */
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import {
  createOperations,
  DEFAULT_SETTINGS,
  EMPLOYMENT,
  formatReport,
  KYC,
  RFC6979_HOLDER_JWK,
  rfc6979Secret,
  type BenchmarkPlatform,
  type Operation,
  type OperationResult,
} from '@univault/crypto-core/bench';
import * as bench from '@univault/crypto-core/bench';
import * as expoCrypto from 'expo-crypto';
import { renderRouter } from 'expo-router/testing-library';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Platform, Share } from 'react-native';
import { BenchmarkScreen } from '../src/benchmark/BenchmarkScreen';
import {
  clockResolution,
  runCompatibilityChecks,
  SINHALA_SORTED,
} from '../src/benchmark/compatibility';
import * as environment from '../src/benchmark/environment';
import * as walletPlatformModule from '../src/benchmark/platform';
import { en as benchEn, registerBenchmarkTexts, si as benchSi } from '../src/benchmark/texts';
import * as appInfo from '../src/config/app-info';
import { i18n } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import * as cryptoSetup from '../src/lib/crypto-setup';
import { ROUTES } from '../src/navigation/routes';
import { DEFAULT_KDF_PARAMS, readPinParams } from '../src/security/pin';
import { renderWithProviders } from './render';
import { secureStore, TEST_PIN } from './setup-state';

// the real module, with settingsFor() replaceable: a whole run with one timed call each
jest.mock('@univault/crypto-core/bench', () => ({
  __esModule: true,
  ...jest.requireActual<object>('@univault/crypto-core/bench'),
}));

const APP_DIR = join(__dirname, '..', 'app');
const ONCE = {
  runs: { default: 1, scrypt: 1, keygen: 1 },
  warmup: { default: 0, scrypt: 0, keygen: 0 },
};
const SLOW = { timeout: 25_000 };
const dev = global as unknown as { __DEV__: boolean };
const { walletPlatform } = walletPlatformModule;

const setFlag = (value: string | undefined) => {
  if (value === undefined) delete process.env.EXPO_PUBLIC_CRYPTO_BENCHMARK;
  else process.env.EXPO_PUBLIC_CRYPTO_BENCHMARK = value;
};
beforeEach(() => {
  setFlag(undefined);
  registerBenchmarkTexts();
});
afterEach(() => {
  setFlag(undefined);
  dev.__DEV__ = true;
  jest.restoreAllMocks();
});

describe('the flag', () => {
  it.each([undefined, '', 'false', '1', 'TRUE'])('%p is off', (value) => {
    setFlag(value);
    expect(appInfo.cryptoBenchmarkEnabled()).toBe(false);
  });
  it('only "true" is on', () => {
    setFlag('true');
    expect(appInfo.cryptoBenchmarkEnabled()).toBe(true);
  });

  it('off: no link in Diagnostics, and the path leads to Settings', async () => {
    await renderRouter(APP_DIR, { initialUrl: ROUTES.diagnostics });
    await screen.findByTestId('crypto-check');
    expect(screen.queryByTestId('crypto-benchmark-link')).toBeNull();
  });
  it('off: the route itself goes to Settings', async () => {
    await renderRouter(APP_DIR, { initialUrl: ROUTES.cryptoBenchmark });
    expect(await screen.findByTestId('settings-screen')).toBeOnTheScreen();
    expect(screen.queryByTestId('crypto-benchmark-screen')).toBeNull();
  });
  it('off in production mode: no Diagnostics in Settings', async () => {
    dev.__DEV__ = false;
    await renderRouter(APP_DIR, { initialUrl: ROUTES.settings });
    await screen.findByTestId('settings-screen');
    expect(screen.queryByTestId('diagnostics-link')).toBeNull();
  });

  it('on in production mode: Settings → Diagnostics → the benchmark, and no other developer tool', async () => {
    setFlag('true');
    dev.__DEV__ = false;
    const user = userEvent.setup();
    await renderRouter(APP_DIR, { initialUrl: ROUTES.settings });
    await user.press(await screen.findByTestId('diagnostics-link'));
    const link = await screen.findByTestId('crypto-benchmark-link');
    for (const id of ['crypto-check', 'vault-card', 'reset-onboarding', 'holder-keys']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    expect(screen.queryByTestId('ui-kit-link')).toBeNull();
    await user.press(link);
    expect(await screen.findByTestId('crypto-benchmark-screen')).toBeOnTheScreen();
    expect(screen.queryByTestId('benchmark-dev-warning')).toBeNull();
    expect(screen).toHavePathname(ROUTES.cryptoBenchmark);
  });

  it('Metro: without the flag its files do not exist and its entry is refused; with it both are there', () => {
    const ask = (flag: string | undefined) => {
      const env: Record<string, string | undefined> = { ...process.env, EXPO_NO_DOTENV: '1' };
      delete env.EXPO_PUBLIC_CRYPTO_BENCHMARK;
      if (flag !== undefined) env.EXPO_PUBLIC_CRYPTO_BENCHMARK = flag;
      const script = `
        const path = require('node:path');
        const { resolver } = require('./metro.config.js');
        const files = ['src/benchmark/platform.ts', 'app/(tabs)/settings/crypto-benchmark.tsx', '../crypto-core/dist/bench/index.js', 'app/(tabs)/settings/about.tsx', '../crypto-core/dist/index.js'];
        const blocked = files.map((f) => resolver.blockList.some((r) => r.test(path.resolve(f))));
        let refused = false;
        try { resolver.resolveRequest({ resolveRequest: () => ({}) }, '@univault/crypto-core/bench', 'android'); } catch (e) { refused = /only with EXPO_PUBLIC/.test(e.message); }
        console.log(JSON.stringify({ blocked, refused }));`;
      const out = execFileSync(process.execPath, ['-e', script], {
        cwd: join(__dirname, '..'),
        env: env as NodeJS.ProcessEnv,
        encoding: 'utf8',
        timeout: 60_000,
      });
      return JSON.parse(out.trim().split('\n').at(-1)!) as { blocked: boolean[]; refused: boolean };
    };
    const off = { blocked: [true, true, true, false, false], refused: true };
    expect(ask(undefined)).toEqual(off);
    expect(ask('false')).toEqual(off);
    expect(ask('true').blocked).toEqual([false, false, false, false, false]);
    expect(ask('true').refused).toBe(false);
  }, 120_000);

  it('only the route file imports the benchmark, and nothing else imports the bench entry', () => {
    const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');
    for (const file of [
      'app/(tabs)/settings/diagnostics.tsx',
      'app/(tabs)/settings/index.tsx',
      'src/config/app-info.ts',
      'src/security/pin.ts',
    ]) {
      expect(read(file)).not.toMatch(/from '.*(\/benchmark\/|crypto-core\/bench)/);
    }
    // its type only: erased before bundling
    expect(read('src/i18n/index.ts')).toContain(
      "import type { en as benchmark } from '../benchmark/texts'",
    );
  });
});

describe('the operations with the wallet’s own code', () => {
  let platform: BenchmarkPlatform;
  beforeEach(async () => {
    platform = await walletPlatform();
  });
  const ids = [
    'sha256-native-disclosure',
    'sha256-native-40kb',
    'salt',
    'rs256-verify-2048',
    'es256-keygen',
    'kb-jwt-create',
    'kb-jwt-verify',
    'aes-gcm-encrypt-40kb',
    'aes-gcm-decrypt-40kb',
    'vault-seal-40kb',
    'vault-open-40kb',
    'scrypt-pin',
    'verify-received-employment',
    'verify-received-kyc',
  ];
  it.each(ids)('%s: its check passes, and it runs', async (id) => {
    const operation = createOperations(platform).find((o) => o.id === id) as Operation;
    await operation.check();
    expect(await operation.run()).toBeTruthy();
  });

  it('the PIN hash has the parameters of the stored verifier, else the default ones', async () => {
    const stored = JSON.parse(secureStore.get('univault.pinVerifier')!) as {
      params: typeof DEFAULT_KDF_PARAMS;
    };
    expect(await readPinParams()).toEqual(stored.params);
    expect(platform.pinParams).toEqual(stored.params);
    secureStore.delete('univault.pinVerifier');
    expect(await readPinParams()).toBeNull();
    expect((await walletPlatform()).pinParams).toEqual(DEFAULT_KDF_PARAMS);
  });

  it('the PC baseline hashes with the wallet’s default parameters', () => {
    const source = readFileSync(
      join(__dirname, '../../crypto-core/bench/node-platform.mjs'),
      'utf8',
    );
    expect(DEFAULT_KDF_PARAMS).toEqual({ N: 2 ** 12, r: 8, p: 1, dkLen: 32 });
    expect(source).toContain('const PIN_PARAMS = { N: 2 ** 12, r: 8, p: 1, dkLen: 32 };');
  });

  it('stores nothing', async () => {
    const before = [...secureStore.entries()];
    for (const id of ['es256-keygen', 'vault-seal-40kb', 'scrypt-pin']) {
      const operation = createOperations(platform).find((o) => o.id === id) as Operation;
      await operation.check();
      await operation.run();
    }
    expect([...secureStore.entries()]).toEqual(before);
  });
});

describe('compatibility', () => {
  beforeEach(() => {
    let time = 0; // Jest's own clock has whole milliseconds
    jest.spyOn(environment, 'now').mockImplementation(() => (time += 0.01));
  });
  const check = async (id: string, platform?: BenchmarkPlatform) =>
    (await runCompatibilityChecks(platform ?? (await walletPlatform()))).find((c) => c.id === id)!;

  it('every check passes here when the random numbers come from expo-crypto', async () => {
    jest.spyOn(cryptoSetup, 'randomSource').mockReturnValue('expo-crypto');
    const results = await runCompatibilityChecks(await walletPlatform());
    expect(results.filter(({ pass }) => !pass)).toEqual([]);
    expect(results.map(({ id }) => id)).toEqual(Object.keys(benchEn.compat));
  });

  it.each(['engine', 'replaced', 'missing'] as const)(
    'random numbers: %s fails',
    async (source) => {
      jest.spyOn(cryptoSetup, 'randomSource').mockReturnValue(source);
      expect(await check('random')).toMatchObject({ pass: false, detail: `source: ${source}` });
    },
  );

  it('an error fails its check only, and only its name is in the report', async () => {
    jest.spyOn(cryptoSetup, 'randomSource').mockImplementation(() => {
      throw new TypeError('secret');
    });
    expect(await check('random')).toMatchObject({ pass: false, detail: 'TypeError' });
    expect(await check('bigint')).toMatchObject({ pass: true });
    jest.spyOn(cryptoSetup, 'randomSource').mockImplementation(() => {
      throw 'secret';
    });
    expect(await check('random')).toMatchObject({ pass: false, detail: 'Error' });
  });

  it('what the platform lacks, or does wrongly', async () => {
    const real = await walletPlatform();
    const missing = { unavailable: 'not here' };
    const without = { ...real, aesGcm: missing, nativeSha256: missing };
    expect(await check('aes', without)).toMatchObject({ pass: false, detail: 'not here' });
    expect(await check('sha256', without)).toMatchObject({ pass: false, detail: 'not here' });
    const wrong = { ...real, nativeSha256: async () => new Uint8Array(32) };
    expect(await check('sha256', wrong)).toMatchObject({ pass: false });
  });

  it('a text decoder that is not strict, and an engine that cannot sort Sinhala, fail', async () => {
    const decode = jest.spyOn(TextDecoder.prototype, 'decode').mockReturnValue('x');
    expect(await check('text')).toMatchObject({
      pass: false,
      detail: 'Sinhala to UTF-8: yes; round trip: no; fatal mode: no',
    });
    decode.mockRestore();
    jest.spyOn(Intl, 'Collator').mockImplementation(
      () =>
        ({
          compare: () => 0,
          resolvedOptions: () => ({ locale: 'en' }),
        }) as unknown as Intl.Collator,
    );
    expect(await check('collator')).toMatchObject({ pass: false, detail: 'locale used: en' });
  });

  it('the Sinhala list is in the order of its letters', () => {
    expect([...SINHALA_SORTED].sort()).toEqual(SINHALA_SORTED); // these initials are in code point order
    expect(new Set(SINHALA_SORTED).size).toBe(9);
  });

  it('the resolution of a clock', async () => {
    let time = 0;
    let calls = 0;
    expect(clockResolution(() => (time += ++calls % 3 === 0 ? 0.25 : 0), 5)).toBe(0.25);
    expect(clockResolution(() => 7, 1)).toBe(Infinity);
    jest.spyOn(environment, 'hasPerformanceNow').mockReturnValue(false);
    expect(await check('clock')).toMatchObject({ pass: false });
  });
});

describe('where the random numbers come from', () => {
  const g = globalThis as { crypto?: { getRandomValues?: unknown } };
  const original = g.crypto!.getRandomValues;
  afterEach(() => {
    Object.defineProperty(g.crypto, 'getRandomValues', {
      value: original,
      configurable: true,
      writable: true,
    });
  });
  const replace = (value: unknown) =>
    Object.defineProperty(g.crypto, 'getRandomValues', {
      value,
      configurable: true,
      writable: true,
    });

  it('replaced after the start, or missing', () => {
    replace(() => undefined);
    expect(cryptoSetup.randomSource()).toBe('replaced');
    replace(undefined);
    expect(cryptoSetup.randomSource()).toBe('missing');
  });

  it('expo-crypto when this file installed it at the start; the engine’s own otherwise', () => {
    const fresh = () => {
      let source = '';
      jest.isolateModules(() => {
        source = (require('../src/lib/crypto-setup') as typeof cryptoSetup).randomSource();
      });
      return source;
    };
    replace(undefined);
    expect(fresh()).toBe('expo-crypto');
    replace(() => undefined);
    expect(fresh()).toBe('engine');
  });
});

describe('the environment', () => {
  it('names what is measured, never the phone’s own name', () => {
    const values = environment.readEnvironment();
    expect(Object.keys(values)).toEqual([
      'Device',
      'System',
      'App',
      'Expo SDK',
      'React Native',
      'Engine',
      '__DEV__',
      'Minified',
      'Clock',
      'Battery saver',
    ]);
    expect(values).toMatchObject({ 'Expo SDK': '58.0.0', __DEV__: 'true', Minified: 'false' });
    expect(values['React Native']).toMatch(/^\d+\.\d+\.\d+$/);
    const source = readFileSync(join(__dirname, '../src/benchmark/environment.ts'), 'utf8');
    expect(source).not.toMatch(/deviceName/);
  });

  const withPlatform = (os: string, constants: object, run: () => void) => {
    const { OS } = Platform;
    const original = Object.getOwnPropertyDescriptor(Platform, 'constants');
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true, writable: true });
    Object.defineProperty(Platform, 'constants', { value: constants, configurable: true });
    try {
      run();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: OS, configurable: true, writable: true });
      if (original) Object.defineProperty(Platform, 'constants', original);
      else delete (Platform as unknown as Record<string, unknown>).constants;
    }
  };
  const reactNativeVersion = { major: 0, minor: 88, patch: 1 };

  it('Android: maker, model and release; unknown ones are asked for', () => {
    const constants = { Manufacturer: 'Maker', Model: 'M-1', Release: '16', reactNativeVersion };
    withPlatform('android', constants, () => {
      expect(environment.deviceModel()).toBe('Maker M-1');
      expect(environment.readEnvironment().System).toMatch(/^Android, API level .* \(16\)$/);
    });
    withPlatform('android', { reactNativeVersion }, () => {
      expect(environment.deviceModel()).toBe('Android device (add the model by hand)');
      expect(environment.readEnvironment().System).not.toContain('(');
    });
  });
  it('iOS does not say its model', () => {
    withPlatform('ios', { reactNativeVersion }, () => {
      expect(environment.deviceModel()).toBe('Apple device (add the model by hand)');
      expect(environment.readEnvironment().System).toMatch(/^iOS/);
    });
  });

  it('the engine', () => {
    const g = globalThis as { HermesInternal?: unknown };
    expect(environment.engineVersion()).toBe('not Hermes');
    g.HermesInternal = {
      getRuntimeProperties: () => ({ 'OSS Release Version': '0.16', 'Bytecode Version': 98 }),
    };
    expect(environment.engineVersion()).toBe('Hermes 0.16, bytecode 98');
    g.HermesInternal = {};
    expect(environment.engineVersion()).toBe('Hermes version unknown');
    delete g.HermesInternal;
  });

  it('minified code has short function names; Expo Go or an own build', () => {
    expect(environment.isMinified({ name: 'n' })).toBe(true);
    expect(environment.isMinified()).toBe(false);
    jest.spyOn(appInfo, 'isExpoGo').mockReturnValue(true);
    expect(environment.readEnvironment().App).toContain('Expo Go');
    jest.spyOn(appInfo, 'isExpoGo').mockReturnValue(false);
    expect(environment.readEnvironment().App).toContain('own build');
  });

  it('the clock without performance.now()', () => {
    const original = globalThis.performance;
    Object.defineProperty(globalThis, 'performance', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      expect(environment.hasPerformanceNow()).toBe(false);
      expect(Math.abs(environment.now() - Date.now())).toBeLessThan(1000);
      expect(environment.readEnvironment().Clock).toMatch(/^Date\.now\(\)/);
    } finally {
      Object.defineProperty(globalThis, 'performance', {
        value: original,
        configurable: true,
        writable: true,
      });
    }
  });
});

const measured = (id: string, over: object = {}): OperationResult =>
  ({
    id,
    label: id,
    state: 'measured',
    stats: { runs: 10, min: 1, median: 2, p95: 3, max: 4 },
    status: 'none',
    ...over,
  }) as OperationResult;

describe('the screen', () => {
  it('a whole real run: every operation is measured and shown, and the share text holds nothing secret', async () => {
    jest.spyOn(bench, 'settingsFor').mockReturnValue(ONCE);
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const user = userEvent.setup();
    await renderWithProviders(<BenchmarkScreen />);
    expect(screen.getByTestId('benchmark-dev-warning')).toBeOnTheScreen();
    expect(screen.queryByTestId('benchmark-share')).toBeNull();
    await user.press(screen.getByTestId('benchmark-run'));
    await screen.findByTestId('benchmark-results', {}, SLOW);
    for (const id of Object.keys(benchEn.ops)) {
      expect(screen.getByTestId(`result-${id}`)).toHaveTextContent(/Median \d/);
    }
    for (const id of Object.keys(benchEn.compat)) {
      expect(screen.getByTestId(`compat-${id}`)).toBeOnTheScreen();
    }
    expect(screen.getByTestId('benchmark-environment')).toBeOnTheScreen();
    await user.press(screen.getByTestId('benchmark-share'));
    const text = (share.mock.calls[0]![0] as { message: string }).message;
    const json = JSON.parse(/```json\n(.+)\n```/.exec(text)![1]!) as { results: OperationResult[] };
    expect(json.results.map(({ state }) => state)).not.toContain('failed');
    expect(json.results).toHaveLength(Object.keys(benchEn.ops).length);
    const verifier = JSON.parse(secureStore.get('univault.pinVerifier')!) as {
      salt: string;
      hash: string;
    };
    for (const secret of [
      TEST_PIN,
      verifier.salt,
      verifier.hash,
      Buffer.from(rfc6979Secret()).toString('hex'),
      RFC6979_HOLDER_JWK.x,
      'Benchmark Test Holder',
      ...EMPLOYMENT.disclosures,
      ...KYC.disclosures,
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/[A-Za-z0-9_-]{40,}/);
  }, 60_000);

  it('progress, then Cancel: nothing of that run appears', async () => {
    let finish: (results: OperationResult[] | null) => void = () => undefined;
    const run = jest.spyOn(bench, 'runOperations').mockImplementation((_operations, options) => {
      options.onProgress?.({ operation: 2, operations: 26, id: 'salt', run: 4, runs: 30 });
      return new Promise((resolve) => (finish = resolve));
    });
    const user = userEvent.setup();
    await renderWithProviders(<BenchmarkScreen />);
    await user.press(screen.getByTestId('benchmark-runs-100'));
    await user.press(screen.getByTestId('benchmark-run'));
    await waitFor(() =>
      expect(screen.getByTestId('benchmark-progress')).toHaveTextContent(
        'Operation 3 of 26: Salt (4 of 30)',
      ),
    );
    const options = run.mock.calls[0]![1];
    expect(options.settings!.runs).toEqual({ default: 100, scrypt: 5, keygen: 10 });
    expect(options.cancelled!()).toBe(false);
    await user.press(screen.getByTestId('benchmark-runs-10')); // not while it runs
    expect(screen.getByTestId('benchmark-runs-100')).toBeChecked();
    await user.press(screen.getByTestId('benchmark-cancel'));
    expect(options.cancelled!()).toBe(true);
    await act(async () => {
      options.onProgress!({ operation: 3, operations: 26, id: 'salt', run: 0, runs: 30 });
      finish([measured('salt')]);
    });
    expect(screen.queryByTestId('benchmark-progress')).toBeNull();
    expect(screen.queryByTestId('benchmark-results')).toBeNull();
  });

  it('leaving the screen stops the run', async () => {
    const run = jest
      .spyOn(bench, 'runOperations')
      .mockImplementation(() => new Promise(() => undefined));
    const user = userEvent.setup();
    const { unmount } = await renderWithProviders(<BenchmarkScreen />);
    await user.press(screen.getByTestId('benchmark-run'));
    await waitFor(() => expect(run).toHaveBeenCalled());
    await unmount();
    expect(run.mock.calls[0]![1].cancelled!()).toBe(true);
  });

  it('each kind of result: within, over, under, no target, failed, not available', async () => {
    jest
      .spyOn(bench, 'runOperations')
      .mockResolvedValue([
        measured('salt'),
        measured('rs256-verify-2048', { status: 'within', target: { maxMs: 100 } }),
        measured('kb-jwt-create', { status: 'over', target: { maxMs: 1 } }),
        measured('scrypt-pin', { status: 'under', target: { minMs: 250, maxMs: 500 } }),
        { id: 'es256-sign', label: 'x', state: 'failed', reason: 'check failed: vector' },
        { id: 'sha256-native-40kb', label: 'x', state: 'unavailable', reason: 'not here' },
      ]);
    const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('no'));
    const user = userEvent.setup();
    await renderWithProviders(<BenchmarkScreen />);
    await user.press(screen.getByTestId('benchmark-run'));
    await screen.findByTestId('benchmark-results', {}, SLOW);
    const row = (id: string) => screen.getByTestId(`result-${id}`);
    expect(row('salt')).toHaveTextContent(
      'SaltMedian 2.00 ms, p95 3.00 ms (min 1.00, max 4.00, 10 runs)',
    );
    expect(row('rs256-verify-2048')).toHaveTextContent(/Within target.*Target: ≤ 100 ms/);
    expect(row('kb-jwt-create')).toHaveTextContent(/Over target/);
    expect(row('scrypt-pin')).toHaveTextContent(/Faster than intended.*250–500 ms/);
    expect(row('es256-sign')).toHaveTextContent(/Failed: check failed: vector/);
    expect(row('sha256-native-40kb')).toHaveTextContent(/Not available: not here/);
    await user.press(screen.getByTestId('benchmark-share'));
    expect(share).toHaveBeenCalled();
    expect(await screen.findByText(benchEn.shareFailed)).toBeOnTheScreen();
  });

  it('a benchmark that cannot start says so', async () => {
    jest.spyOn(walletPlatformModule, 'walletPlatform').mockRejectedValue(new Error('secret'));
    const user = userEvent.setup();
    await renderWithProviders(<BenchmarkScreen />);
    await user.press(screen.getByTestId('benchmark-run'));
    expect(await screen.findByTestId('benchmark-failed')).toHaveTextContent(benchEn.failedToStart);
  });

  it('a failure after Cancel is not shown', async () => {
    let fail: (error: Error) => void = () => undefined;
    const start = jest
      .spyOn(walletPlatformModule, 'walletPlatform')
      .mockImplementation(() => new Promise((_resolve, reject) => (fail = reject)));
    const user = userEvent.setup();
    await renderWithProviders(<BenchmarkScreen />);
    await user.press(screen.getByTestId('benchmark-run'));
    expect(screen.getByTestId('benchmark-progress')).toHaveTextContent(benchEn.preparing);
    await waitFor(() => expect(start).toHaveBeenCalled());
    await user.press(screen.getByTestId('benchmark-cancel'));
    await act(async () => fail(new Error('x')));
    expect(screen.queryByTestId('benchmark-failed')).toBeNull();
  });

  it('in Sinhala', async () => {
    await i18n.changeLanguage('si');
    await renderWithProviders(<BenchmarkScreen />);
    expect(screen.getByText(benchSi.intro)).toBeOnTheScreen();
    expect(screen.getByText('වාර 30')).toBeOnTheScreen();
  });
});

describe('texts', () => {
  type Tree = { [key: string]: string | Tree };
  const leaves = (tree: Tree, prefix = ''): [string, string][] =>
    Object.entries(tree).flatMap(([key, value]): [string, string][] =>
      typeof value === 'string' ? [[`${prefix}${key}`, value]] : leaves(value, `${prefix}${key}.`),
    );
  it('Sinhala has the same keys and placeholders, in Sinhala script', () => {
    const [english, sinhala] = [leaves(benchEn), leaves(benchSi)];
    expect(sinhala.map(([key]) => key)).toEqual(english.map(([key]) => key));
    const placeholders = (text: string) => (text.match(/{{\w+}}/g) ?? []).sort();
    english.forEach(([key, text], i) => {
      expect([key, /[඀-෿]/.test(sinhala[i]![1])]).toEqual([key, true]);
      expect([key, placeholders(sinhala[i]![1])]).toEqual([key, placeholders(text)]);
    });
  });
  it('name every operation; the report has English labels of its own', async () => {
    const ids = createOperations(await walletPlatform()).map(({ id }) => id);
    expect(Object.keys(benchEn.ops)).toEqual(ids);
    expect(en.diagnostics.benchmarkTitle).toBe('Crypto benchmark');
    const text = formatReport({
      date: 'now',
      environment: {},
      settings: DEFAULT_SETTINGS,
      results: [],
      compatibility: [],
    });
    expect(text).toContain('# UniVault crypto benchmark');
  });
  it('native SHA-256 is asked of expo-crypto', async () => {
    const digest = jest.spyOn(expoCrypto, 'digest');
    const platform = await walletPlatform();
    if ('unavailable' in platform.nativeSha256) throw new Error('missing');
    const hash = await platform.nativeSha256(new Uint8Array([1]));
    expect(hash).toHaveLength(32);
    expect(digest).toHaveBeenCalledWith('SHA-256', new Uint8Array([1]));
  });
});
