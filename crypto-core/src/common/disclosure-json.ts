/**
 * Internal (not exported from the package): the JSON inside an encoded disclosure, decoded once and reused.
 *
 * `@sd-jwt/core` decodes disclosures strictly: text that is not UTF-8 is refused. Our own decoding is lenient there.
 * A disclosure that only the lenient reading accepts is remembered, so that code which reuses a decoded disclosure
 * can let the library decide about it as before.
 */
import { base64UrlToBytes } from './base64url.js';

const STRICT = { fatal: true, ignoreBOM: true } as const;
const LENIENT = { fatal: false, ignoreBOM: true } as const;

export interface DisclosureJson {
  value: unknown;
  /** The text was valid UTF-8. */
  strict: boolean;
}

/** Throws for anything that is not base64url of JSON. */
export function decodeDisclosureJson(encoded: string): DisclosureJson {
  const bytes = base64UrlToBytes(encoded);
  let text: string;
  let strict = true;
  try {
    text = new TextDecoder('utf-8', STRICT).decode(bytes);
  } catch {
    strict = false;
    text = new TextDecoder('utf-8', LENIENT).decode(bytes);
  }
  return { value: JSON.parse(text), strict };
}

const lenient = new WeakSet<object>();

export const rememberLenient = (disclosure: object): void => void lenient.add(disclosure);

/** False: only the lenient reading accepted it. */
export const isStrictlyDecoded = (disclosure: object): boolean => !lenient.has(disclosure);
