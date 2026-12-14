/**
 * The holder's key pairs (Decision 027, docs/security/holder-keys.md).
 *
 * THE ONLY MODULE THAT TOUCHES PRIVATE KEYS. Nothing here returns, exports or logs private key
 * material: other code creates a key, reads its PUBLIC JWK and asks for signatures by kid.
 * (test/keys.test.ts checks the exports, the return values and that no other file reaches the
 * stored keys.)
 *
 * - ES256 / P-256 (@noble/curves). Randomness only from secureRandomBytes() (the getRandomValues
 *   set up by src/lib/crypto-setup, asserted before every generation; no fallback).
 * - kid = RFC 7638 thumbprint of the public key (crypto-core's computeEcJwkThumbprint).
 * - Storage (expo-secure-store, SECURE_STORE_OPTIONS: this device only, while unlocked, no OS
 *   prompt; authenticate() gates sensitive actions in the app):
 *     univault.holderKey.<kid>       the private scalar, 43 base64url characters, nothing else
 *     univault.holderKeyIndex.<n>    page n of the index, PUBLIC: { v, page, count, entries }
 *     univault.holderKeyNames.<n>    the kids of page n again, so that a wipe finds their private
 *                                    keys, and a missing page is noticed, without the page itself
 *   The index is paged because a secure-store item should stay under about 2 KB.
 * - ORDER OF WRITES, so that no kill between two writes leaves an unlisted private key:
 *     create: entry 'pending' → names → private key → entry 'active'
 *     delete: entry 'pending' → private key removed → entry removed → names
 *   A 'pending' entry is never listed or used; inspectKeys() (start-up) removes it with its private
 *   key.
 * - A damaged index is an error, never "no keys", and is never overwritten (Recovery screen).
 * - DISCLOSURE NEEDS A FRESH AUTHORISATION (Decision 048): a key-binding JWT (`typ` kb+jwt, the signature that
 *   discloses a credential to a verifier) is signed ONLY by signKeyBinding() with an AuthProof for the nonce inside
 *   it (src/security/auth-proof.ts, made by authenticateForShare() right after a biometric or PIN check for that
 *   share). sign() and signJwt() refuse such input (AUTH_REQUIRED), so neither the unlocked app nor any other caller
 *   can produce a presentation without it. The proof is checked before the private key is read. (The keys stay
 *   readable while the phone is unlocked: the live status channel signs its subscription proofs with them unattended,
 *   Decision 034, so they cannot be encrypted under a per-share secret; docs/security/holder-keys.md §12.)
 * - Private bytes exist only inside createKey() and the signing and are overwritten afterwards. Best
 *   effort: the secure store exchanges JS strings, which cannot be overwritten, and the garbage
 *   collector and noble's BigInt arithmetic may leave copies.
 * - Errors are HolderKeyErrors with a fixed message per code and no cause.
 */
import { p256 } from '@noble/curves/nist.js';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  computeEcJwkThumbprint,
  type HolderSigner,
} from '@univault/crypto-core';
import * as SecureStore from 'expo-secure-store';
import { secureRandomBytes } from '../lib/crypto-setup';
import { spendAuthProof, type AuthProof } from './auth-proof';
import {
  readSecureItem,
  SECURE_STORE_OPTIONS,
  SECURE_STORE_PREFIX,
  type SecureRead,
} from './secure-items';

const KEY_PREFIX = `${SECURE_STORE_PREFIX}holderKey.`;
const INDEX_PREFIX = `${SECURE_STORE_PREFIX}holderKeyIndex.`;
const NAMES_PREFIX = `${SECURE_STORE_PREFIX}holderKeyNames.`;
/** Entries per index page: 3 × about 350 bytes, about half of the 2 KB guidance. */
export const INDEX_PAGE_SIZE = 3;
/** At most 48 keys. A fixed limit, so a wipe and the start-up check can visit every page. */
export const MAX_INDEX_PAGES = 16;
/** Random input for one private key (FIPS 186-5 A.2.1: 384 bits for P-256). */
const SEED_BYTES = 48;

/**
 * installation: identifies this installation (setup, once); credential: one per received credential; recovery: the key
 * of a recovery request (Decision 091), deleted when the request ends.
 */
export type HolderKeyPurpose = 'installation' | 'credential' | 'recovery';

export interface HolderPublicJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
  kid: string;
  alg: 'ES256';
  use: 'sig';
}

/** Public metadata only. */
export interface HolderKeyInfo {
  kid: string;
  purpose: HolderKeyPurpose;
  publicJwk: HolderPublicJwk;
  /** ISO 8601 instant. */
  createdAt: string;
}

/** An index entry. 'pending' = being created or deleted: not usable, removed at start-up. */
interface Entry extends HolderKeyInfo {
  state: 'pending' | 'active';
}

const MESSAGES = {
  RANDOMNESS_UNAVAILABLE: 'Secure randomness is not available',
  KEY_NOT_FOUND: 'The key does not exist',
  INDEX_INVALID: 'The key index is damaged',
  INDEX_FULL: 'There are too many keys',
  STORE_FAILED: 'The secure store failed',
  SIGN_FAILED: 'The data could not be signed',
  AUTH_REQUIRED: 'The holder has not authorised this disclosure',
} as const;
export type HolderKeyErrorCode = keyof typeof MESSAGES;

/** The message is fixed per code: never key material, never a cause. */
export class HolderKeyError extends Error {
  constructor(readonly code: HolderKeyErrorCode) {
    super(MESSAGES[code]);
    this.name = 'HolderKeyError';
  }
}

const B64URL_32_BYTES = /^[A-Za-z0-9_-]{43}$/;

// ---------------------------------------------------------------------------------------------
// Secure store

async function readItem(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key, SECURE_STORE_OPTIONS);
  } catch {
    throw new HolderKeyError('STORE_FAILED');
  }
}

async function writeItem(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value, SECURE_STORE_OPTIONS);
  } catch {
    throw new HolderKeyError('STORE_FAILED');
  }
}

async function removeItem(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key, SECURE_STORE_OPTIONS);
  } catch {
    throw new HolderKeyError('STORE_FAILED');
  }
}

/** A read that can tell a damaged item from an unavailable store (start-up, wipe). */
async function inspectItem(key: string): Promise<string | null> {
  const read: SecureRead = await readSecureItem(key);
  if (read.state === 'ok') return read.value;
  throw new HolderKeyError(read.state === 'damaged' ? 'INDEX_INVALID' : 'STORE_FAILED');
}

/** One operation at a time: two keys created together must not overwrite each other's page. */
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task);
  queue = result.catch(() => undefined);
  return result;
}

// ---------------------------------------------------------------------------------------------
// Index (public data only)

function toPublicJwk(x: string, y: string): HolderPublicJwk {
  const kid = computeEcJwkThumbprint({ kty: 'EC', crv: 'P-256', x, y });
  return { kty: 'EC', crv: 'P-256', x, y, kid, alg: 'ES256', use: 'sig' };
}

/** Rebuilds an entry from its known members only; throws for anything malformed. */
function parseEntry(value: unknown): Entry {
  const { kid, purpose, publicJwk, createdAt, state } = value as Record<string, unknown>;
  const { x, y } = publicJwk as { x: string; y: string };
  const rebuilt = toPublicJwk(x, y); // throws unless x and y are base64url strings
  const valid =
    rebuilt.kid === kid &&
    (purpose === 'installation' || purpose === 'credential' || purpose === 'recovery') &&
    (state === 'pending' || state === 'active') &&
    !Number.isNaN(Date.parse(createdAt as string));
  if (!valid) throw new Error('entry');
  return {
    kid: rebuilt.kid,
    purpose: purpose as HolderKeyPurpose,
    publicJwk: rebuilt,
    createdAt: createdAt as string,
    state: state as Entry['state'],
  };
}

function parsePage(raw: string, n: number): Entry[] {
  const { v, page, count, entries } = JSON.parse(raw) as Record<string, unknown>;
  const parsed = (entries as unknown[]).map(parseEntry);
  if (v !== 1 || page !== n || count !== parsed.length) throw new Error('page');
  return parsed;
}

const writePage = (n: number, entries: readonly Entry[]) =>
  writeItem(
    `${INDEX_PREFIX}${n}`,
    JSON.stringify({ v: 1, page: n, count: entries.length, entries }),
  );

const writeNames = (n: number, entries: readonly Entry[]) =>
  writeItem(`${NAMES_PREFIX}${n}`, JSON.stringify(entries.map((entry) => entry.kid)));

/** The kids quoted anywhere in a page or names item, however damaged the JSON is. */
const kidsIn = (raw: string): string[] =>
  [...raw.matchAll(/"([A-Za-z0-9_-]{43})"/g)].map((match) => match[1]!);

/**
 * The index pages. INDEX_INVALID for an unparseable page, a wrong page number or count, a kid
 * listed twice, a page whose names item exists without it, and (with `inspect`, which visits every
 * possible page) a page after a missing one.
 */
async function readPages(inspect = false): Promise<Entry[][]> {
  const read = inspect ? inspectItem : readItem;
  const pages: Entry[][] = [];
  for (let n = 0; n < MAX_INDEX_PAGES; n++) {
    const raw = await read(`${INDEX_PREFIX}${n}`);
    const names = await read(`${NAMES_PREFIX}${n}`);
    if (raw === null && names === null) {
      if (inspect) continue;
      break;
    }
    if (raw === null || n !== pages.length) throw new HolderKeyError('INDEX_INVALID');
    try {
      pages.push(parsePage(raw, n));
    } catch {
      throw new HolderKeyError('INDEX_INVALID');
    }
  }
  const kids = pages.flat().map((entry) => entry.kid);
  if (new Set(kids).size !== kids.length) throw new HolderKeyError('INDEX_INVALID');
  return pages;
}

/** The public metadata of usable keys, oldest first. */
const activeKeys = (pages: Entry[][]): HolderKeyInfo[] =>
  pages
    .flat()
    .filter((entry) => entry.state === 'active')
    .map(({ kid, purpose, publicJwk, createdAt }) => ({ kid, purpose, publicJwk, createdAt }))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

/** Removes a private key, then its (pending) entry, then its name. */
async function removeEntry(n: number, page: readonly Entry[], kid: string): Promise<Entry[]> {
  const rest = page.filter((entry) => entry.kid !== kid);
  await removeItem(`${KEY_PREFIX}${kid}`);
  await writePage(n, rest);
  await writeNames(n, rest);
  return rest;
}

// ---------------------------------------------------------------------------------------------
// API

/** A new pair: the public JWK and the private scalar encoded for the secure store. */
function generate(): { publicJwk: HolderPublicJwk; encoded: string } {
  let seed: Uint8Array;
  try {
    seed = secureRandomBytes(SEED_BYTES);
  } catch {
    throw new HolderKeyError('RANDOMNESS_UNAVAILABLE');
  }
  const secret = p256.utils.randomSecretKey(seed); // reduced to 1 … n-1 without bias
  try {
    const point = p256.getPublicKey(secret, false); // 0x04 || X || Y
    const x = bytesToBase64Url(point.subarray(1, 33));
    const y = bytesToBase64Url(point.subarray(33, 65));
    return { publicJwk: toPublicJwk(x, y), encoded: bytesToBase64Url(secret) };
  } finally {
    seed.fill(0);
    secret.fill(0);
  }
}

/**
 * Creates a key pair and returns its kid. There is only ever one installation key: asking for it
 * again returns the existing kid. Each received credential gets its own 'credential' key.
 */
export function createKey(purpose: HolderKeyPurpose): Promise<{ kid: string }> {
  return exclusive(async () => {
    const pages = await readPages();
    if (purpose === 'installation') {
      const existing = activeKeys(pages).find((key) => key.purpose === 'installation');
      if (existing) return { kid: existing.kid };
    }
    const free = pages.findIndex((page) => page.length < INDEX_PAGE_SIZE);
    const n = free === -1 ? pages.length : free;
    if (n >= MAX_INDEX_PAGES) throw new HolderKeyError('INDEX_FULL');

    const { publicJwk, encoded } = generate();
    const { kid } = publicJwk;
    const others = pages[n] ?? [];
    const entry = { kid, purpose, publicJwk, createdAt: new Date().toISOString() };
    const page: Entry[] = [...others, { ...entry, state: 'pending' }];
    try {
      await writePage(n, page);
      await writeNames(n, page);
      await writeItem(`${KEY_PREFIX}${kid}`, encoded);
      await writePage(n, [...others, { ...entry, state: 'active' }]);
    } catch (error) {
      // at once if possible, otherwise at the next start (the entry is still 'pending')
      await removeEntry(n, page, kid).catch(() => undefined);
      throw error;
    }
    return { kid };
  });
}

export type KeyInspection =
  { state: 'ok'; keys: HolderKeyInfo[] } | { state: 'damaged' } | { state: 'unavailable' };

/**
 * The start-up check: visits every possible index page, tells a damaged index from a store that is
 * unavailable now, and removes what an interrupted create or delete left 'pending' (what cannot be
 * removed stays pending, unusable, for the next time). Never rejects.
 */
export function inspectKeys(): Promise<KeyInspection> {
  return exclusive(async () => {
    try {
      const pages = await readPages(true);
      for (const [n, page] of pages.entries()) {
        let rest = page;
        for (const entry of page) {
          if (entry.state === 'pending') {
            rest = await removeEntry(n, rest, entry.kid).catch(() => rest);
          }
        }
      }
      return { state: 'ok', keys: activeKeys(pages) };
    } catch (error) {
      const damaged = error instanceof HolderKeyError && error.code === 'INDEX_INVALID';
      return { state: damaged ? 'damaged' : 'unavailable' };
    }
  });
}

/** Public metadata of every usable key, oldest first. */
export async function listKeys(): Promise<HolderKeyInfo[]> {
  return activeKeys(await exclusive(() => readPages()));
}

/** The public JWK { kty, crv, x, y, kid, alg, use }. */
export async function getPublicJwk(kid: string): Promise<HolderPublicJwk> {
  const key = (await listKeys()).find((k) => k.kid === kid);
  if (!key) throw new HolderKeyError('KEY_NOT_FOUND');
  return key.publicJwk;
}

/** The wallet installation's key, or null before setup created it. */
export async function getInstallationKey(): Promise<HolderKeyInfo | null> {
  return (await listKeys()).find((key) => key.purpose === 'installation') ?? null;
}

/** The JOSE header and payload of a compact JWS signing input, or null when `data` is not one. */
function jwsParts(data: Uint8Array): { header: unknown; payload: unknown } | null {
  try {
    const parts = new TextDecoder().decode(data).split('.');
    if (parts.length !== 2) return null;
    const json = (part: string) =>
      JSON.parse(new TextDecoder().decode(base64UrlToBytes(part))) as unknown;
    return { header: json(parts[0]!), payload: json(parts[1]!) };
  } catch {
    return null;
  }
}

/** A key-binding JWT's typ (RFC 9901 §4.3), in any letter case: what discloses a credential. */
const isKeyBindingHeader = (header: unknown): boolean =>
  typeof header === 'object' &&
  header !== null &&
  typeof (header as { typ?: unknown }).typ === 'string' &&
  (header as { typ: string }).typ.toLowerCase() === 'kb+jwt';

/** The JWS signing input of a key-binding JWT? (The header alone decides; a bad payload is still refused.) */
function isKeyBindingInput(data: Uint8Array): boolean {
  const text = new TextDecoder().decode(data);
  const dot = text.indexOf('.');
  if (dot < 0) return false;
  try {
    return isKeyBindingHeader(
      JSON.parse(new TextDecoder().decode(base64UrlToBytes(text.slice(0, dot)))) as unknown,
    );
  } catch {
    return false;
  }
}

async function signWith(kid: string, data: Uint8Array): Promise<Uint8Array> {
  const stored = B64URL_32_BYTES.test(kid) ? await readItem(`${KEY_PREFIX}${kid}`) : null;
  if (stored === null) throw new HolderKeyError('KEY_NOT_FOUND');
  let secret: Uint8Array | null = null;
  try {
    secret = base64UrlToBytes(stored);
    return p256.sign(data, secret, { prehash: true, format: 'compact' });
  } catch {
    throw new HolderKeyError('SIGN_FAILED');
  } finally {
    secret?.fill(0);
  }
}

/**
 * ES256 (ECDSA P-256, SHA-256): the raw 64-byte r || s signature JOSE uses. Never for a key-binding JWT
 * (AUTH_REQUIRED, before the key is read): that is signKeyBinding() with an AuthProof.
 */
export async function sign(kid: string, data: Uint8Array): Promise<Uint8Array> {
  if (isKeyBindingInput(data)) throw new HolderKeyError('AUTH_REQUIRED');
  return signWith(kid, data);
}

/**
 * Signs the signing input of a key-binding JWT (`typ` kb+jwt): ONLY with an AuthProof for the nonce in its payload,
 * unexpired and not used up; one signature is spent from it (Decision 048). Refused (AUTH_REQUIRED) before the
 * private key is read; anything that is not a key-binding JWT is SIGN_FAILED.
 */
export async function signKeyBinding(
  kid: string,
  data: Uint8Array,
  proof: AuthProof,
  now: number = Date.now(),
): Promise<Uint8Array> {
  const parts = jwsParts(data);
  const nonce =
    parts && typeof parts.payload === 'object' && parts.payload !== null
      ? (parts.payload as { nonce?: unknown }).nonce
      : undefined;
  if (!parts || !isKeyBindingHeader(parts.header) || typeof nonce !== 'string')
    throw new HolderKeyError('SIGN_FAILED');
  if (spendAuthProof(proof, nonce, now) !== null) throw new HolderKeyError('AUTH_REQUIRED');
  return signWith(kid, data);
}

/**
 * THE holder signer for crypto-core's createPresentation() (Decision 065): the credential key's public JWK and a sign()
 * that is signKeyBinding() with this share's AuthProof. crypto-core gets a function, never the key: the private key
 * stays in this module, and every signature still needs the proof (Decision 048).
 */
export async function keyBindingSigner(
  kid: string,
  proof: AuthProof,
  now: number = Date.now(),
): Promise<HolderSigner> {
  const publicJwk = await getPublicJwk(kid);
  return { alg: 'ES256', publicJwk, sign: (data) => signKeyBinding(kid, data, proof, now) };
}

/**
 * A compact JWS over `payload`, for the OpenID4VCI proof (`typ: openid4vci-proof+jwt`, `jwk`), DPoP proofs and the
 * live channel's subscription proofs. `alg` is always ES256; the caller chooses the other header members (no kid is
 * added: a proof may not carry both jwk and kid). Never a key-binding JWT (AUTH_REQUIRED): signKeyBinding().
 */
export async function signJwt(
  kid: string,
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
): Promise<string> {
  if (isKeyBindingHeader(header)) throw new HolderKeyError('AUTH_REQUIRED');
  const utf8 = new TextEncoder();
  const encode = (value: unknown) => bytesToBase64Url(utf8.encode(JSON.stringify(value)));
  let input: string;
  try {
    input = `${encode({ ...header, alg: 'ES256' })}.${encode(payload)}`;
  } catch {
    throw new HolderKeyError('SIGN_FAILED');
  }
  return `${input}.${bytesToBase64Url(await signWith(kid, utf8.encode(input)))}`;
}

/**
 * Deletes a key and its index entry (an unknown kid is not an error). Once it is marked 'pending'
 * it is no longer listed; a failure after that is finished by a repeat or the next start.
 */
export function deleteKey(kid: string): Promise<void> {
  return exclusive(async () => {
    const pages = await readPages();
    for (const [n, page] of pages.entries()) {
      if (!page.some((entry) => entry.kid === kid)) continue;
      const marked = page.map((entry) =>
        entry.kid === kid ? { ...entry, state: 'pending' as const } : entry,
      );
      await writePage(n, marked);
      await removeEntry(n, marked, kid);
    }
  });
}

/**
 * Deletes every key and the index (a wallet wipe): visits every possible page, also after gaps, and
 * finds the kids in damaged pages and in the names items. Resolves false when the store failed;
 * what is left is found again by the next call.
 */
export function deleteAllKeys(): Promise<boolean> {
  /** '' for an item that is permanently unreadable: it can still be deleted. */
  const readForWipe = async (key: string): Promise<string> => {
    const read = await readSecureItem(key);
    if (read.state === 'unavailable') throw new HolderKeyError('STORE_FAILED');
    return (read.state === 'ok' ? read.value : null) ?? '';
  };
  return exclusive(async () => {
    try {
      for (let n = 0; n < MAX_INDEX_PAGES; n++) {
        const page = await readForWipe(`${INDEX_PREFIX}${n}`);
        const names = await readForWipe(`${NAMES_PREFIX}${n}`);
        for (const kid of new Set(kidsIn(page + names))) await removeItem(`${KEY_PREFIX}${kid}`);
        await removeItem(`${INDEX_PREFIX}${n}`);
        await removeItem(`${NAMES_PREFIX}${n}`);
      }
      return true;
    } catch {
      return false;
    }
  });
}
