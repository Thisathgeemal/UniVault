/**
 * Runtime setup for the crypto libraries on Hermes (React Native's JavaScript engine).
 * Imported FIRST by index.ts, before any crypto import (see the SD-JWT spike,
 * docs/spikes/sd-jwt/README.md §5, limitations L3–L5).
 *
 * What @univault/crypto-core (→ @sd-jwt/core, @owf/identity-common, @noble/hashes) needs:
 *
 * | Global                    | Hermes (Expo SDK 58)  | Here                                |
 * | ------------------------- | --------------------- | ----------------------------------- |
 * | crypto.getRandomValues    | missing               | polyfilled from expo-crypto (native) |
 * | TextEncoder / TextDecoder | built in              | checked (throws if missing)          |
 * | BigInt                    | built in              | checked (@noble/curves, ES256 later) |
 *
 * Base64: @sd-jwt/core and @owf/identity-common have their own base64url code (no atob, btoa
 * or Buffer; checked in node_modules on 27 Nov 2026), so no base64 polyfill is needed.
 * crypto.subtle (WebCrypto) is NOT provided and must not be relied on: hashing is pure JS
 * (@noble/hashes, via crypto-core's sha256Hasher).
 */
import { getRandomValues } from 'expo-crypto';

type RandomValues = <T extends ArrayBufferView | null>(array: T) => T;

interface CryptoGlobal {
  crypto?: { getRandomValues?: RandomValues };
}

/** The functions installed here. */
const polyfills = new WeakSet<RandomValues>();

/** Installs crypto.getRandomValues from expo-crypto when the engine has none. */
export function installGetRandomValues(target: CryptoGlobal = globalThis as CryptoGlobal): void {
  target.crypto ??= {};
  if (typeof target.crypto.getRandomValues !== 'function') {
    target.crypto.getRandomValues = ((array: ArrayBufferView | null) => {
      if (array === null) return array;
      // expo-crypto fills integer typed arrays (max 65 536 bytes, like the Web Crypto API)
      return getRandomValues(array as Uint8Array);
    }) as RandomValues;
    polyfills.add(target.crypto.getRandomValues);
  }
}

/** The globals the crypto libraries need, with whether this runtime has them. */
export function runtimeCapabilities(): Record<string, boolean> {
  const g = globalThis as Record<string, unknown> & CryptoGlobal;
  return {
    getRandomValues: typeof g.crypto?.getRandomValues === 'function',
    TextEncoder: typeof g.TextEncoder === 'function',
    TextDecoder: typeof g.TextDecoder === 'function',
    BigInt: typeof g.BigInt === 'function',
  };
}

/** Throws a clear error at start-up instead of an obscure one deep inside a library. */
export function assertCryptoRuntime(): void {
  const missing = Object.entries(runtimeCapabilities())
    .filter(([, available]) => !available)
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`UniVault crypto setup: this JavaScript engine lacks ${missing.join(', ')}`);
  }
}

installGetRandomValues();
assertCryptoRuntime();

/** The secure source installed (or found) at start-up; anything else is not trusted. */
const trustedGetRandomValues = (globalThis as CryptoGlobal).crypto?.getRandomValues;

/** Where the random numbers come from now (Diagnostics → Crypto benchmark). */
export function randomSource(): 'expo-crypto' | 'engine' | 'replaced' | 'missing' {
  const { crypto } = globalThis as CryptoGlobal;
  if (typeof crypto?.getRandomValues !== 'function') return 'missing';
  if (crypto.getRandomValues !== trustedGetRandomValues) return 'replaced';
  return polyfills.has(crypto.getRandomValues) ? 'expo-crypto' : 'engine';
}

/** Thrown instead of ever generating a key from weak randomness. */
export class SecureRandomUnavailableError extends Error {
  constructor() {
    super('Secure randomness is not available');
    this.name = 'SecureRandomUnavailableError';
  }
}

/**
 * Random bytes for key generation from crypto.getRandomValues. Fails loudly when the function is
 * missing, is not the one set up at start-up (something replaced it), throws, or leaves the array
 * empty (a stub). There is no fallback: never Math.random.
 */
export function secureRandomBytes(length: number): Uint8Array {
  const { crypto } = globalThis as CryptoGlobal;
  if (
    typeof crypto?.getRandomValues !== 'function' ||
    crypto.getRandomValues !== trustedGetRandomValues
  ) {
    throw new SecureRandomUnavailableError();
  }
  const bytes = new Uint8Array(length);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    throw new SecureRandomUnavailableError();
  }
  // a whole key's worth of zeros cannot come from a working CSPRNG
  if (bytes.every((byte) => byte === 0)) throw new SecureRandomUnavailableError();
  return bytes;
}
