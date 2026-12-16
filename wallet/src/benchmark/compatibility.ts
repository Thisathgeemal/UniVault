/** Pass / fail: what the wallet's cryptography and lists need from the engine and the native modules of this phone. */
import { base64UrlToBytes, bytesToBase64Url } from '@univault/crypto-core';
import {
  BASE64URL_VECTORS,
  SHA256_VECTORS,
  type BenchmarkPlatform,
  type CompatibilityResult,
} from '@univault/crypto-core/bench';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { randomSource, secureRandomBytes } from '../lib/crypto-setup';
import { GCM_VECTORS } from '../vault/gcm-vectors';
import { hasPerformanceNow, now } from './environment';

type Outcome = { pass: boolean; detail: string };
interface Check {
  id: CompatibilityId;
  /** The check's English name in the technical report (the screen shows t(`compat.<id>`)). */
  reportName: string;
  run: () => Outcome | Promise<Outcome>;
}
export type CompatibilityId =
  'random' | 'bigint' | 'text' | 'base64' | 'collator' | 'clock' | 'aes' | 'sha256';

/** In the order of the Sinhala alphabet: independent vowels, then ka, ga, na, ma, la, sa. */
export const SINHALA_SORTED = ['අමර', 'ඉන්දු', 'උදය', 'කමල්', 'ගයාන්', 'නිමල්', 'මාලා', 'ලහිරු', 'සුනිල්'];

const checkRandom = (): Outcome => {
  const source = randomSource();
  const [a, b] = [bytesToHex(secureRandomBytes(32)), bytesToHex(secureRandomBytes(32))];
  return { pass: source === 'expo-crypto' && a !== b, detail: `source: ${source}` };
};

const checkBigInt = (): Outcome => {
  const p = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n; // P-256
  let power = 1n;
  let base = 2n;
  for (let e = p - 1n; e > 0n; e >>= 1n) {
    if (e & 1n) power = (power * base) % p;
    base = (base * base) % p;
  }
  const pass = power === 1n && BigInt('0xff') === 255n && -7n % 3n === -1n;
  return { pass, detail: '2^(p-1) mod p = 1 for the P-256 prime' };
};

const checkText = (): Outcome => {
  const bytes = new TextEncoder().encode('ශ්‍රී');
  const same = new TextDecoder().decode(bytes) === 'ශ්‍රී';
  const utf8 = bytesToHex(bytes) === 'e0b781e0b78ae2808de0b6bbe0b793';
  let strict = false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xff]));
  } catch {
    strict = true;
  }
  const word = (value: boolean) => (value ? 'yes' : 'no');
  return {
    pass: same && utf8 && strict,
    detail: `Sinhala to UTF-8: ${word(utf8)}; round trip: ${word(same)}; fatal mode: ${word(strict)}`,
  };
};

const checkBase64 = (): Outcome => {
  const pass = BASE64URL_VECTORS.every(
    ({ hex, text }) =>
      bytesToBase64Url(hexToBytes(hex)) === text && bytesToHex(base64UrlToBytes(text)) === hex,
  );
  const g = globalThis as { atob?: unknown; btoa?: unknown };
  const builtIn = typeof g.atob === 'function' && typeof g.btoa === 'function';
  return {
    pass,
    detail: `own helper (RFC 4648); atob and btoa: ${builtIn ? 'there' : 'missing'}, not used`,
  };
};

const checkCollator = (): Outcome => {
  const collator = new Intl.Collator('si');
  const shuffled = [4, 1, 8, 0, 6, 2, 7, 3, 5].map((i) => SINHALA_SORTED[i]!);
  const sorted = shuffled.sort(collator.compare);
  return {
    pass: sorted.join() === SINHALA_SORTED.join(),
    detail: `locale used: ${collator.resolvedOptions().locale}`,
  };
};

/** The smallest step the clock was seen to make; Infinity for one that stands still. */
export function clockResolution(clock: () => number = now, steps = 50): number {
  let smallest = Infinity;
  for (let i = 0; i < steps; i += 1) {
    const start = clock();
    let next = clock();
    for (let tries = 0; next === start && tries < 100_000; tries += 1) next = clock();
    if (!(next > start)) return Infinity;
    smallest = Math.min(smallest, next - start);
  }
  return smallest;
}
const checkClock = (): Outcome => {
  const step = clockResolution();
  return {
    pass: hasPerformanceNow() && step <= 0.1,
    detail: `${hasPerformanceNow() ? 'performance.now()' : 'Date.now()'}, smallest step ${step.toFixed(4)} ms`,
  };
};

export async function runCompatibilityChecks(
  platform: Pick<BenchmarkPlatform, 'aesGcm' | 'nativeSha256'>,
): Promise<CompatibilityResult[]> {
  const checks: Check[] = [
    { id: 'random', reportName: 'crypto.getRandomValues from expo-crypto', run: checkRandom },
    { id: 'bigint', reportName: 'BigInt arithmetic', run: checkBigInt },
    { id: 'text', reportName: 'TextEncoder and TextDecoder', run: checkText },
    { id: 'base64', reportName: 'Base64URL', run: checkBase64 },
    { id: 'collator', reportName: "Intl.Collator('si')", run: checkCollator },
    { id: 'clock', reportName: 'performance.now() resolution', run: checkClock },
    {
      id: 'aes',
      reportName: 'Native AES-256-GCM',
      run: async () => {
        const { aesGcm } = platform;
        if ('unavailable' in aesGcm) return { pass: false, detail: aesGcm.unavailable };
        const { key, iv, plaintext, aad, ciphertext, tag } = GCM_VECTORS[3]!;
        const sealed = await aesGcm.encrypt(
          hexToBytes(key),
          hexToBytes(iv),
          hexToBytes(plaintext),
          hexToBytes(aad),
        );
        return { pass: bytesToHex(sealed) === ciphertext + tag, detail: 'GCM test case 16' };
      },
    },
    {
      id: 'sha256',
      reportName: 'Native SHA-256',
      run: async () => {
        const { nativeSha256 } = platform;
        if ('unavailable' in nativeSha256) return { pass: false, detail: nativeSha256.unavailable };
        const { text, hex } = SHA256_VECTORS[1]!;
        const hash = await nativeSha256(new TextEncoder().encode(text));
        return { pass: bytesToHex(hash) === hex, detail: 'FIPS 180-4 "abc"' };
      },
    },
  ];
  const results: CompatibilityResult[] = [];
  for (const { id, reportName: label, run } of checks) {
    try {
      results.push({ id, label, ...(await run()) });
    } catch (error) {
      // the name only: a message could quote data
      const name = error instanceof Error ? error.name : 'Error';
      results.push({ id, label, pass: false, detail: name });
    }
  }
  return results;
}
