/**
 * A synthetic portrait of exactly the largest size the schemas allow (40 KB of image data, Decision 020), from a fixed
 * pseudo-random sequence: not a picture of anybody. Made when needed, so that it is not in the repository twice.
 */
import { bytesToBase64Url } from '../common/base64url.js';

export const PORTRAIT_BYTES = 40 * 1024;

/** The same bytes on every engine (xorshift32). Not random: for sizes only. */
export function syntheticBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = 0x5eed1234;
  for (let i = 0; i < length; i += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bytes[i] = state & 0xff;
  }
  return bytes;
}

/** `data:image/jpeg;base64,…`, 54,639 characters. */
export function syntheticPortrait(): string {
  const bytes = syntheticBytes(PORTRAIT_BYTES);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]); // how a JPEG starts
  const text = bytesToBase64Url(bytes).replaceAll('-', '+').replaceAll('_', '/');
  return `data:image/jpeg;base64,${text.padEnd(Math.ceil(text.length / 4) * 4, '=')}`;
}

/** The portrait's disclosure, exactly as the issuer encoded (and digested) it. */
export function portraitDisclosure(salt: string): string {
  const json = JSON.stringify([salt, 'portrait', syntheticPortrait()]);
  return bytesToBase64Url(new TextEncoder().encode(json));
}
