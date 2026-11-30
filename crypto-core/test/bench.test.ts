/** The benchmark: statistics, targets, the method, the correctness check of every operation, the report, `npm run bench`. */
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { describe, expect, it } from 'vitest';
import {
  assertCheck,
  CheckFailed,
  createOperations,
  DEFAULT_SETTINGS,
  describeTarget,
  EMPLOYMENT,
  evaluateTarget,
  fixtureCredential,
  FIXTURE_NOW,
  formatMs,
  formatReport,
  ISSUER_JWK,
  KYC,
  lastResult,
  median,
  percentile,
  portraitDisclosure,
  REPORT_FORMAT,
  RFC6979_HOLDER_JWK,
  rfc6979Secret,
  RFC9901_PRESENTATION,
  runOperations,
  settingsFor,
  statsOf,
  syntheticPortrait,
  TARGETS,
  type BenchmarkPlatform,
  type Operation,
  type OperationResult,
  type Progress,
  type UnavailableOperation,
} from '../src/bench/index.js';
import { computeEcJwkThumbprint, decodeDisclosures, verifySdJwt } from '../src/index.js';

describe('statistics', () => {
  it('median: odd, even, one, unsorted', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(median([10, 9, 100, 1])).toBe(9.5);
  });

  it('percentile by nearest rank', () => {
    const oneTo100 = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(percentile(oneTo100, 95)).toBe(95);
    expect(percentile(oneTo100, 100)).toBe(100);
    expect(percentile(oneTo100, 0)).toBe(1);
    expect(percentile([15, 20, 35, 40, 50], 30)).toBe(20);
    expect(percentile([15, 20, 35, 40, 50], 95)).toBe(50);
    expect(
      percentile(
        Array.from({ length: 30 }, (_, i) => i + 1),
        95,
      ),
    ).toBe(29);
    expect(percentile([5], 95)).toBe(5);
  });

  it('statsOf: all of them, the samples unchanged; nothing or no number is an error', () => {
    const samples = [4, 2, 8, 6];
    expect(statsOf(samples)).toEqual({ runs: 4, min: 2, median: 5, p95: 8, max: 8 });
    expect(samples).toEqual([4, 2, 8, 6]);
    expect(() => statsOf([])).toThrow(RangeError);
    expect(() => statsOf([1, Number.NaN])).toThrow(RangeError);
  });
});

describe('targets', () => {
  it.each([
    [100, { maxMs: 100 }, 'within'],
    [100.01, { maxMs: 100 }, 'over'],
    [0, { maxMs: 100 }, 'within'],
    [249.9, TARGETS.scryptPin, 'under'],
    [250, TARGETS.scryptPin, 'within'],
    [500, TARGETS.scryptPin, 'within'],
    [501, TARGETS.scryptPin, 'over'],
    [1e9, undefined, 'none'],
  ] as const)('%s ms against %j: %s', (ms, target, status) => {
    expect(evaluateTarget(ms, target)).toBe(status);
  });

  it('are the agreed ones', () => {
    expect(TARGETS).toEqual({
      verifyCredential: { maxMs: 300 },
      rs256Verify: { maxMs: 100 },
      kbJwtCreate: { maxMs: 50 },
      aesGcm40Kb: { maxMs: 50 },
      scryptPin: { minMs: 250, maxMs: 500 },
      sha256Disclosure: { maxMs: 1 },
    });
    expect(describeTarget(TARGETS.rs256Verify)).toBe('≤ 100 ms');
    expect(describeTarget(TARGETS.scryptPin)).toBe('250–500 ms');
    expect(describeTarget(undefined)).toBe('–');
  });
});

describe('the method', () => {
  /** A clock that stands still except while an operation runs. */
  const harness = () => {
    let time = 0;
    const log: string[] = [];
    const work = (ms: number) => {
      time += ms;
    };
    return {
      log,
      work,
      options: {
        now: () => time,
        pause: async () => {
          log.push('pause');
          time += 1000; // never part of a sample
        },
      },
    };
  };
  const settings = {
    runs: { default: 3, scrypt: 2, keygen: 1 },
    warmup: { default: 2, scrypt: 1, keygen: 0 },
  };

  it('check, warm-up, timed runs, one after the other, a pause before each', async () => {
    const { log, work, options } = harness();
    const durations = [50, 40, 3, 1, 2];
    const progress: Progress[] = [];
    const results = await runOperations(
      [
        {
          id: 'a',
          label: 'A',
          target: { maxMs: 2 },
          check: () => void log.push('check'),
          run: () => {
            log.push('run');
            work(durations.shift()!);
            return 'result';
          },
        },
      ],
      { ...options, settings, onProgress: (p) => progress.push(p) },
    );
    expect(log.join(' ')).toBe('pause check pause run pause run pause run pause run pause run');
    expect(results).toEqual([
      {
        id: 'a',
        label: 'A',
        state: 'measured',
        stats: { runs: 3, min: 1, median: 2, p95: 3, max: 3 }, // the warm-up runs are not in it
        status: 'within',
        target: { maxMs: 2 },
      },
    ]);
    expect(progress.map(({ run, runs }) => `${run}/${runs}`)).toEqual(['0/3', '1/3', '2/3', '3/3']);
    expect(lastResult()).toBe('result');
  });

  it('promises are awaited; a batch is divided', async () => {
    const { work, options } = harness();
    let calls = 0;
    const results = await runOperations(
      [
        {
          id: 'b',
          label: 'B',
          batch: 10,
          runClass: 'keygen',
          check: () => undefined,
          run: async () => {
            await Promise.resolve();
            calls += 1;
            work(5);
          },
        },
      ],
      { ...options, settings },
    );
    expect(calls).toBe(10);
    expect(results![0]).toMatchObject({ stats: { runs: 1, median: 5 }, status: 'none' });
  });

  it('a failed check is not timed, and what is thrown is never quoted', async () => {
    const { options } = harness();
    let ran = false;
    const failing = (id: string, error: unknown): Operation => ({
      id,
      label: id,
      check: () => {
        throw error;
      },
      run: () => {
        ran = true;
      },
    });
    const operations: (Operation | UnavailableOperation)[] = [
      failing('check', new CheckFailed('vector')),
      failing('error', new TypeError('secret text')),
      failing('other', 'secret text'),
      { id: 'missing', label: 'missing', unavailable: 'not here' },
      {
        id: 'run',
        label: 'run',
        check: () => undefined,
        run: () => Promise.reject(new RangeError('x')),
      },
    ];
    const results = (await runOperations(operations, { ...options, settings }))!;
    expect(results.map((r) => [r.state, 'reason' in r ? r.reason : ''])).toEqual([
      ['failed', 'check failed: vector'],
      ['failed', 'TypeError'],
      ['failed', 'Error'],
      ['unavailable', 'not here'],
      ['failed', 'RangeError'],
    ]);
    expect(ran).toBe(false);
    expect(() => assertCheck(true, 'x')).not.toThrow();
    expect(() => assertCheck(false, 'x')).toThrow(CheckFailed);
  });

  it('can be cancelled between runs', async () => {
    const { options } = harness();
    let runs = 0;
    const operation = { id: 'a', label: 'A', check: () => undefined, run: () => (runs += 1) };
    const result = await runOperations([operation], {
      ...options,
      cancelled: () => runs >= 3,
    });
    expect(result).toBeNull();
    expect(runs).toBe(3);
  });

  it('settings: 30 / 5 / 10 by default; scrypt and key generation never more', () => {
    expect(DEFAULT_SETTINGS.runs).toEqual({ default: 30, scrypt: 5, keygen: 10 });
    expect(settingsFor(100).runs).toEqual({ default: 100, scrypt: 5, keygen: 10 });
    expect(settingsFor(1).runs).toEqual({ default: 1, scrypt: 1, keygen: 1 });
    for (const wrong of [0, -1, 1.5, Number.NaN]) expect(() => settingsFor(wrong)).toThrow();
  });
});

describe('the fixtures', () => {
  it.each([
    ['Employment', EMPLOYMENT, 'employment-credential.v1.schema.json'],
    ['KYC', KYC, 'kyc-credential.v1.schema.json'],
  ] as const)(
    '%s: every disclosable claim of its schema, a 40 KB portrait, valid',
    async (_n, f, file) => {
      const schema = JSON.parse(
        readFileSync(new URL(`../../docs/schemas/${file}`, import.meta.url), 'utf8'),
      ) as { 'x-univault': { vct: string; selectivelyDisclosable: string[] } };
      expect(f.claimNames).toEqual(schema['x-univault'].selectivelyDisclosable);
      expect(f.vct).toBe(schema['x-univault'].vct);
      const result = await verifySdJwt(fixtureCredential(f), ISSUER_JWK, {
        currentDate: FIXTURE_NOW,
        expectedHolderJwk: RFC6979_HOLDER_JWK,
      });
      expect(result.errors).toEqual([]);
      expect(result.claims).toMatchObject({ full_name: 'Benchmark Test Holder' });
      expect(String(result.claims!.portrait)).toMatch(
        /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/,
      );
      expect(result.claims!.portrait).toHaveLength(54_639); // maxLength in the schema
    },
  );

  it('the portrait is the same every time, and its disclosure decodes', () => {
    expect(syntheticPortrait()).toBe(syntheticPortrait());
    const token = fixtureCredential(EMPLOYMENT);
    expect(token).toContain(portraitDisclosure(EMPLOYMENT.portraitSalt));
    expect(decodeDisclosures(token).valid).toBe(true);
  });

  it('only public keys of the issuer', () => {
    const source = readFileSync(new URL('../src/bench/fixtures.ts', import.meta.url), 'utf8');
    expect(Object.keys(ISSUER_JWK).sort()).toEqual(['alg', 'e', 'kid', 'kty', 'n', 'use']);
    expect(source).not.toMatch(/PRIVATE KEY|\b(d|p|q|dp|dq|qi):/);
  });
});

const bytes = (buffer: Uint8Array) => new Uint8Array(buffer);
const published = JSON.parse(
  readFileSync(new URL('./vectors/rsa_signature_2048_sha256_test.json', import.meta.url), 'utf8'),
) as {
  testGroups: {
    keyJwk?: { n: string; e: string; kty: string };
    tests: { msg: string; sig: string; result: string }[];
  }[];
};
const group = published.testGroups.find((g) => g.keyJwk)!;

/** Node.js, and a stand-in for the wallet's verification (the wallet's own is tested there and in the script). */
function platform(over: Partial<BenchmarkPlatform> = {}): BenchmarkPlatform {
  return {
    randomBytes: (length) => bytes(randomBytes(length)),
    nativeSha256: async (data) => bytes(createHash('sha256').update(data).digest()),
    aesGcm: {
      encrypt: async (key, nonce, plaintext, aad) => {
        const c = createCipheriv('aes-256-gcm', key, nonce).setAAD(aad);
        return bytes(Buffer.concat([c.update(plaintext), c.final(), c.getAuthTag()]));
      },
      decrypt: async (key, nonce, sealed, aad) => {
        const d = createDecipheriv('aes-256-gcm', key, nonce).setAAD(aad);
        d.setAuthTag(sealed.subarray(-16));
        return bytes(Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]));
      },
    },
    vaultFile: {
      seal: async (text) => `sealed:${text}`,
      open: async (content) => content.slice('sealed:'.length),
    },
    scrypt: (password, salt, params) => scryptAsync(password, salt, params),
    pinHash: () => scryptAsync('throwaway', 'salt', { N: 16, r: 1, p: 1, dkLen: 32 }),
    pinParams: { N: 4096, r: 8, p: 1, dkLen: 32 },
    verifyReceived: async (token, expected) => {
      const result = await verifySdJwt(token, expected.keys[0]!, {
        currentDate: expected.now,
        expectedHolderThumbprint: expected.holderKey.kid,
      });
      if (!result.valid || result.payload!.iss !== expected.issuer) return null;
      return {
        credentialId: String(result.payload!.jti),
        disclosed: result.disclosedClaimNames.map((name) => ({ name })),
      };
    },
    rs256Key: group.keyJwk!,
    rs256Vectors: group.tests
      .slice(0, 6)
      .map(({ msg, sig, result }) => ({ msg, sig, valid: result === 'valid' })),
    gcmVectors: [
      {
        key: '00'.repeat(32),
        iv: '00'.repeat(12),
        plaintext: '00'.repeat(16),
        aad: '',
        ciphertext: 'cea7403d4d606b6e074ec5d3baf39d18',
        tag: 'd0d1c8a799996bf0265b98b5d48ab919',
      },
    ],
    ...over,
  };
}
const IDS = [
  'sha256-js-disclosure',
  'sha256-js-40kb',
  'sha256-native-disclosure',
  'sha256-native-40kb',
  'base64url-encode-40kb',
  'base64url-decode-40kb',
  'salt',
  'decode-employment',
  'disclosures-employment',
  'decode-kyc',
  'disclosures-kyc',
  'rs256-verify-2048',
  'rs256-verify-3072',
  'es256-keygen',
  'es256-sign',
  'es256-verify',
  'presentation',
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
const operationOf = (id: string, over: Partial<BenchmarkPlatform> = {}) =>
  createOperations(platform(over)).find((o) => o.id === id) as Operation;

describe('the operations', () => {
  it('are these', () => {
    expect(createOperations(platform()).map(({ id }) => id)).toEqual(IDS);
  });

  it.each(IDS)('%s: its check passes, and it runs', async (id) => {
    const operation = operationOf(id);
    await operation.check();
    expect(await operation.run()).toBeTruthy();
  });

  it('what a platform does not have is listed as unavailable', () => {
    const missing = { unavailable: 'not here' };
    const operations = createOperations(
      platform({ nativeSha256: missing, aesGcm: missing, vaultFile: missing }),
    );
    expect(operations.filter((o) => 'unavailable' in o).map(({ id }) => id)).toEqual([
      'sha256-native-disclosure',
      'sha256-native-40kb',
      'aes-gcm-encrypt-40kb',
      'aes-gcm-decrypt-40kb',
      'vault-seal-40kb',
      'vault-open-40kb',
    ]);
  });

  it.each<[string, string, Partial<BenchmarkPlatform>]>([
    ['sha256-native-40kb', 'a wrong hash', { nativeSha256: async () => new Uint8Array(32) }],
    ['salt', 'a random source that repeats', { randomBytes: (n) => new Uint8Array(n) }],
    [
      'rs256-verify-2048',
      'a wrong vector',
      { rs256Vectors: [{ valid: true, msg: '', sig: '00' }] },
    ],
    [
      'aes-gcm-encrypt-40kb',
      'a wrong cipher',
      {
        aesGcm: { encrypt: async () => new Uint8Array(16), decrypt: async () => new Uint8Array(0) },
      },
    ],
    [
      'vault-open-40kb',
      'a file that changes',
      { vaultFile: { seal: async (t) => t, open: async () => '' } },
    ],
    ['scrypt-pin', 'a wrong KDF', { scrypt: async () => new Uint8Array(64) }],
    ['verify-received-kyc', 'a wallet that refuses all', { verifyReceived: async () => null }],
    [
      'verify-received-employment',
      'a wallet that accepts all',
      {
        verifyReceived: async () => ({
          credentialId: 'x',
          disclosed: EMPLOYMENT.claimNames.map((name) => ({ name })),
        }),
      },
    ],
  ])('%s: %s fails the check', async (id, _what, over) => {
    await expect((async () => operationOf(id, over).check())()).rejects.toThrow(CheckFailed);
  });
});

describe('the report', () => {
  const results: OperationResult[] = [
    {
      id: 'a',
      label: 'A | b',
      state: 'measured',
      stats: { runs: 30, min: 0.0012, median: 0.5, p95: 12.34, max: 250.4 },
      status: 'over',
      target: { maxMs: 0.4 },
    },
    { id: 'b', label: 'B', state: 'unavailable', reason: 'not here' },
  ];
  const report = {
    date: '2026-11-30T00:00:00.000Z',
    environment: { Device: 'Test\nphone' },
    settings: DEFAULT_SETTINGS,
    results,
    compatibility: [{ id: 'c', label: 'C', pass: false, detail: 'missing' }],
  };

  it('a table per part and a JSON block with the same data', () => {
    const text = formatReport(report);
    expect(text).toContain('| Device | Test phone |');
    expect(text).toContain('| A / b | 30 | 0.0012 | 0.50 | 12.3 | 250 | ≤ 0.4 ms | OVER |');
    expect(text).toContain('| B | – | – | – | – | – | – | unavailable: not here |');
    expect(text).toContain('| C | FAIL | missing |');
    const json = JSON.parse(/```json\n(.+)\n```/.exec(text)![1]!) as Record<string, unknown>;
    expect(json).toEqual({ format: REPORT_FORMAT, version: 1, ...report });
    expect(formatReport({ ...report, compatibility: [] })).not.toContain('## Compatibility');
  });

  it('numbers', () => {
    expect([0.00123, 0.1, 9.999, 10, 99.94, 100, 1234.5].map(formatMs)).toEqual([
      '0.0012',
      '0.10',
      '10.00',
      '10.0',
      '99.9',
      '100',
      '1235',
    ]);
  });

  it('nothing of the fixtures or keys is in a report of a whole run', async () => {
    const run = (await runOperations(createOperations(platform()), {
      now: () => performance.now(),
      pause: async () => undefined,
      settings: {
        runs: { default: 1, scrypt: 1, keygen: 1 },
        warmup: { default: 0, scrypt: 0, keygen: 0 },
      },
    }))!;
    expect(run.filter(({ state }) => state !== 'measured')).toEqual([]);
    const text = formatReport({ ...report, results: run });
    const secrets = [
      Buffer.from(rfc6979Secret()).toString('hex'),
      Buffer.from(rfc6979Secret()).toString('base64url'),
      RFC6979_HOLDER_JWK.x,
      computeEcJwkThumbprint(RFC6979_HOLDER_JWK),
      ISSUER_JWK.kid,
      EMPLOYMENT.portraitSalt,
      RFC9901_PRESENTATION,
      'Benchmark Test Holder',
      ...EMPLOYMENT.disclosures,
      ...KYC.disclosures,
    ];
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/[A-Za-z0-9_-]{40,}/); // no key, token, hash or salt at all
  });
});

describe('npm run bench', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const node = (args: string[]) =>
    execFileSync(process.execPath, args, {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 110_000,
    });

  it('runs in plain Node.js, with the wallet’s own verification: every check passes', () => {
    node(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json']);
    const text = node([
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      'bench/bench.mjs',
      '--runs',
      '1',
    ]);
    const json = JSON.parse(/```json\n(.+)\n```/.exec(text)![1]!) as { results: OperationResult[] };
    expect(json.results.map(({ id }) => id)).toEqual(IDS);
    const states = new Map(json.results.map(({ id, state }) => [id, state]));
    for (const id of IDS) {
      expect([id, states.get(id)]).toEqual([
        id,
        id.startsWith('vault-') ? 'unavailable' : 'measured',
      ]);
    }
  }, 120_000);

  it('refuses a number of runs that is none', () => {
    expect(() => node(['bench/bench.mjs', '--runs', '0'])).toThrow();
  }, 60_000);
});
