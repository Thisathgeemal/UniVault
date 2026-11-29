/**
 * Base64url of raw bytes – runs on Node.js and React Native (no Buffer, no atob/btoa).
 *
 * The encoder and decoder are the ones `@sd-jwt/core` uses for disclosures and signatures, so
 * every part of UniVault encodes JOSE values the same way. The wallet uses them for JWK
 * coordinates, JWS parts and its stored keys (docs/security/holder-keys.md).
 */
import { base64UrlToUint8Array, uint8ArrayToBase64Url } from '@sd-jwt/core';

const B64URL = /^[A-Za-z0-9_-]*$/;

/** Base64url without padding. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  return uint8ArrayToBase64Url(bytes);
}

/** Decodes unpadded base64url. The error never contains the input (it may be secret). */
export function base64UrlToBytes(value: string): Uint8Array {
  if (typeof value !== 'string' || !B64URL.test(value) || value.length % 4 === 1) {
    throw new Error('Not a Base64URL value');
  }
  return base64UrlToUint8Array(value);
}
