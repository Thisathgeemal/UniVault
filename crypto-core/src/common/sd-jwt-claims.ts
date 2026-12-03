/**
 * processDisclosures(): the full disclosure processing of RFC 9901 §7.1 for a VERIFIER – Node.js and React Native.
 *
 * validateDisclosures() (disclosures.ts) checks UniVault's own flat credentials: object-property disclosures of the
 * top-level `_sd`. A verifier must also handle what RFC 9901 allows elsewhere, and refuse what it forbids:
 *
 *   - object-property disclosures [salt, name, value] referenced from an `_sd` array at ANY level, also inside a
 *     disclosed value (recursive / nested disclosures, §4.2.6);
 *   - array-element disclosures [salt, value] referenced from an array element {"...": digest} (§4.2.4);
 *   - decoy digests (§4.2.5): digests nobody discloses are allowed (they hide how many claims there are);
 *   - refused: a disclosure that is not base64url JSON of the right shape, a salt shorter than MIN_SALT_LENGTH, a
 *     claim name `_sd`, `...` or `_sd_alg`, the same disclosure twice, a digest that appears twice anywhere, a
 *     disclosure referenced by no digest (or of the wrong kind for where it is referenced), a disclosed name that is
 *     already a claim of the same object, `_sd` that is not an array of strings, a `{"...": …}` element with other
 *     members, `_sd_alg` other than absent / "sha-256", `_sd_alg` below the top level.
 *
 * Each disclosure is referenced exactly once: the walk replaces a digest by its value, and a second reference of the
 * same digest is a duplicate. Returns every error (the first one counts for the verdict), the processed claims (`_sd`
 * and `_sd_alg` removed, undisclosed array elements dropped) and, for each disclosure, where it was found.
 *
 * Never throws for anything a sender can put in a token. The issuer's signature is NOT checked here.
 */
import { SD_HASH_ALG } from './constants.js';
import { decodeDisclosureJson } from './disclosure-json.js';
import { disclosureDigest } from './disclosures.js';

/**
 * Shortest salt accepted (characters). RFC 9901 §9.3 asks for 128 bits of entropy; UniVault's issuer makes 22
 * base64url characters (16 random bytes). 16 characters leaves room for other encodings without accepting guessable
 * salts.
 */
export const MIN_SALT_LENGTH = 16;

export type ProcessDisclosureErrorCode =
  | 'MALFORMED_DISCLOSURE'
  | 'SALT_TOO_SHORT'
  | 'RESERVED_CLAIM_NAME'
  | 'DUPLICATE_DISCLOSURE'
  | 'DUPLICATE_DIGEST'
  | 'DUPLICATE_CLAIM_NAME'
  | 'CLAIM_NAME_CONFLICT'
  | 'DISCLOSURE_NOT_IN_SD'
  | 'WRONG_DISCLOSURE_KIND'
  | 'INVALID_SD_STRUCTURE'
  | 'UNSUPPORTED_HASH_ALGORITHM';

export interface ProcessDisclosureError {
  /** Position of the disclosure in the input; -1 for the payload or the set. */
  index: number;
  code: ProcessDisclosureErrorCode;
}

export interface ProcessedDisclosure {
  index: number;
  kind: 'property' | 'array_element';
  /** The claim name (property disclosures only). */
  name?: string;
  /** The processed value (nested disclosures inside it resolved). */
  value: unknown;
  digest: string;
  /** Where it was found: object keys and array positions from the top level; path[0] is the top-level claim. */
  path: (string | number)[];
}

export interface ProcessedClaims {
  valid: boolean;
  errors: ProcessDisclosureError[];
  /** The payload with every disclosure in place (also when invalid: what could be processed). */
  claims: Record<string, unknown>;
  /** In the order the walk found them (top-level first). */
  disclosures: ProcessedDisclosure[];
  /** Digests no disclosure matched (decoys or claims not disclosed). */
  undisclosedCount: number;
}

const RESERVED = new Set(['_sd', '...', '_sd_alg']);
const B64URL = /^[A-Za-z0-9_-]+$/;

interface Decoded {
  index: number;
  digest: string;
  kind: 'property' | 'array_element';
  name?: string;
  value: unknown;
  used: boolean;
}

/** A member as data: `__proto__` from JSON stays an own member, never the object's prototype. */
const put = (target: Record<string, unknown>, key: string, value: unknown) =>
  void Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
const samePath = (a: readonly (string | number)[], b: readonly (string | number)[]) =>
  a.length === b.length && a.every((part, i) => part === b[i]);

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** One disclosure, or the reason it is refused. */
function decode(encoded: unknown, index: number): Decoded | ProcessDisclosureErrorCode {
  if (typeof encoded !== 'string' || !B64URL.test(encoded)) return 'MALFORMED_DISCLOSURE';
  let value: unknown;
  try {
    const json = decodeDisclosureJson(encoded);
    if (!json.strict) return 'MALFORMED_DISCLOSURE'; // a verifier reads UTF-8 only
    value = json.value;
  } catch {
    return 'MALFORMED_DISCLOSURE';
  }
  if (!Array.isArray(value) || (value.length !== 2 && value.length !== 3))
    return 'MALFORMED_DISCLOSURE';
  const [salt] = value as unknown[];
  if (typeof salt !== 'string') return 'MALFORMED_DISCLOSURE';
  if (salt.length < MIN_SALT_LENGTH) return 'SALT_TOO_SHORT';
  const digest = disclosureDigest(encoded);
  if (value.length === 2)
    return { index, digest, kind: 'array_element', value: value[1], used: false };
  const [, name, claim] = value as [string, unknown, unknown];
  if (typeof name !== 'string' || name === '') return 'MALFORMED_DISCLOSURE';
  if (RESERVED.has(name)) return 'RESERVED_CLAIM_NAME';
  return { index, digest, kind: 'property', name, value: claim, used: false };
}

/**
 * Processes the disclosures of an SD-JWT against its (signature-checked) payload. `encodedDisclosures` are the parts
 * between the issuer JWT and the KB-JWT, exactly as received.
 */
export function processDisclosures(
  encodedDisclosures: readonly string[],
  payload: Record<string, unknown>,
): ProcessedClaims {
  const errors: ProcessDisclosureError[] = [];
  const fail = (code: ProcessDisclosureErrorCode, index = -1) => void errors.push({ index, code });
  const found: ProcessedDisclosure[] = [];
  let undisclosed = 0;

  if (payload._sd_alg !== undefined && payload._sd_alg !== SD_HASH_ALG)
    fail('UNSUPPORTED_HASH_ALGORITHM');

  const byDigest = new Map<string, Decoded>();
  encodedDisclosures.forEach((encoded, index) => {
    const decoded = decode(encoded, index);
    if (typeof decoded === 'string') return fail(decoded, index);
    if (byDigest.has(decoded.digest)) return fail('DUPLICATE_DISCLOSURE', index);
    byDigest.set(decoded.digest, decoded);
  });

  const seenDigests = new Set<string>();
  /** A digest of the payload or of a disclosed value; null = undisclosed (decoy), or refused. */
  const take = (digest: string, kind: Decoded['kind']): Decoded | null => {
    if (seenDigests.has(digest)) {
      fail('DUPLICATE_DIGEST', byDigest.get(digest)?.index ?? -1);
      return null;
    }
    seenDigests.add(digest);
    const disclosure = byDigest.get(digest);
    if (!disclosure) {
      undisclosed += 1;
      return null;
    }
    if (disclosure.kind !== kind) {
      fail('WRONG_DISCLOSURE_KIND', disclosure.index);
      return null;
    }
    disclosure.used = true;
    return disclosure;
  };

  const walk = (value: unknown, path: (string | number)[], top: boolean): unknown => {
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      value.forEach((element, position) => {
        if (isObject(element) && Object.hasOwn(element, '...')) {
          const digest = element['...'];
          if (Object.keys(element).length !== 1 || typeof digest !== 'string') {
            fail('INVALID_SD_STRUCTURE');
            return;
          }
          const disclosure = take(digest, 'array_element');
          if (!disclosure) return; // undisclosed: the element is not there
          const at = [...path, out.length];
          const processed = walk(disclosure.value, at, false);
          found.push({
            index: disclosure.index,
            kind: 'array_element',
            value: processed,
            digest,
            path: at,
          });
          out.push(processed);
          return;
        }
        out.push(walk(element, [...path, position], false));
      });
      return out;
    }
    if (!isObject(value)) return value;
    if (!top && Object.hasOwn(value, '_sd_alg')) fail('INVALID_SD_STRUCTURE');
    const out: Record<string, unknown> = {};
    for (const [key, member] of Object.entries(value)) {
      if (key === '_sd' || key === '_sd_alg') continue;
      put(out, key, walk(member, [...path, key], false));
    }
    if (Object.hasOwn(value, '_sd')) {
      const sd = value._sd;
      if (!Array.isArray(sd) || !sd.every((d): d is string => typeof d === 'string')) {
        fail('INVALID_SD_STRUCTURE');
        return out;
      }
      for (const digest of sd) {
        const disclosure = take(digest, 'property');
        if (!disclosure) continue;
        const name = disclosure.name!;
        if (Object.hasOwn(out, name)) {
          // a plain claim of this object, or one disclosed already
          const fromDisclosure = found.some(
            (d) => d.kind === 'property' && d.name === name && samePath(d.path.slice(0, -1), path),
          );
          fail(fromDisclosure ? 'DUPLICATE_CLAIM_NAME' : 'CLAIM_NAME_CONFLICT', disclosure.index);
          continue;
        }
        const at = [...path, name];
        const processed = walk(disclosure.value, at, false);
        found.push({
          index: disclosure.index,
          kind: 'property',
          name,
          value: processed,
          digest,
          path: at,
        });
        put(out, name, processed);
      }
    }
    return out;
  };

  const claims = walk(payload, [], true) as Record<string, unknown>;
  for (const disclosure of byDigest.values())
    if (!disclosure.used && !errors.some((e) => e.index === disclosure.index))
      fail('DISCLOSURE_NOT_IN_SD', disclosure.index);

  return {
    valid: errors.length === 0,
    errors,
    claims,
    disclosures: found,
    undisclosedCount: undisclosed,
  };
}
