/**
 * Base64url of raw bytes – runs on Node.js and React Native (no Buffer, no atob/btoa).
 *
 * The same answers as the code of `@sd-jwt/core` for disclosures and signatures (test/base64url.test.ts compares
 * them), so every part of UniVault encodes JOSE values the same way. Decoding is our own: the library looks every
 * character up with indexOf(), which took most of the time of verifying a credential with a photo
 * (docs/testing/mobile-crypto-performance.md). The wallet uses both for JWK coordinates, JWS parts and its stored keys
 * (docs/security/holder-keys.md).
 */
import { uint8ArrayToBase64Url } from '@sd-jwt/core';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL = /^[A-Za-z0-9_-]*$/;
/** The value of a character code of the alphabet (nothing else is looked up: B64URL comes first). */
const VALUES = new Uint8Array(128);
for (let i = 0; i < ALPHABET.length; i += 1) VALUES[ALPHABET.charCodeAt(i)] = i;

/** Base64url without padding. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  return uint8ArrayToBase64Url(bytes);
}

/** Decodes unpadded base64url. The error never contains the input (it may be secret). */
export function base64UrlToBytes(value: string): Uint8Array {
  if (typeof value !== 'string' || !B64URL.test(value) || value.length % 4 === 1) {
    throw new Error('Not a Base64URL value');
  }
  const { length } = value;
  const bytes = new Uint8Array(Math.floor((length * 3) / 4));
  const whole = length - (length % 4);
  let next = 0;
  for (let i = 0; i < whole; i += 4) {
    const group =
      (VALUES[value.charCodeAt(i)]! << 18) |
      (VALUES[value.charCodeAt(i + 1)]! << 12) |
      (VALUES[value.charCodeAt(i + 2)]! << 6) |
      VALUES[value.charCodeAt(i + 3)]!;
    bytes[next] = group >> 16; // an element of a Uint8Array keeps the low 8 bits
    bytes[next + 1] = group >> 8;
    bytes[next + 2] = group;
    next += 3;
  }
  if (whole < length) {
    // 2 characters: 1 byte; 3 characters: 2 bytes. The bits left over are ignored, as the library does
    const third = whole + 2 < length ? VALUES[value.charCodeAt(whole + 2)]! : 0;
    const group =
      (VALUES[value.charCodeAt(whole)]! << 18) |
      (VALUES[value.charCodeAt(whole + 1)]! << 12) |
      (third << 6);
    bytes[next] = group >> 16;
    if (whole + 2 < length) bytes[next + 1] = group >> 8;
  }
  return bytes;
}
