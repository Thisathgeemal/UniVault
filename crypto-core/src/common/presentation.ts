/**
 * createPresentation(): THE builder of SD-JWT+KB presentations (RFC 9901 §4.3, §5, §7) – Node.js and React Native.
 * Decision 065. Every presentation and every key-binding JWT in UniVault is made here: the wallet's share flow, the
 * backend's tests and the evidence scripts all call it.
 *
 * The Jira signature `createPresentation(sdJwt, selectedDisclosures, holderKey, nonce, audience)` maps to one input
 * object: `{ sdJwt, select, signer, nonce, audience, issuedAt? }`. `holderKey` is a SIGNER, never a private key: the
 * wallet's key stays in its key manager (wallet/src/security/keys.ts), whose keyBindingSigner() signs only with the
 * AuthProof of this share (Decision 048). No private key ever enters crypto-core's universal entry; tests and scripts
 * make a signer from a JWK with `signerFromPrivateJwkForTesting()` of the Node.js entry.
 *
 * Rules:
 *   - the SD-JWT is parsed with processDisclosures() (RFC 9901 §7.1): every disclosure must be referenced by exactly
 *     one digest of the issuer JWT (decoys are fine); `_sd_alg` absent or sha-256 only
 *   - the selection is claim paths (`full_name`, `address.city`, `nationalities[1]`) or exact disclosure strings; an
 *     unknown one is an error, duplicates are removed, nothing outside the selection is added except the parent
 *     disclosures a nested or array selection needs (reported by createPresentationWithDetails()), and the
 *     disclosures keep their original encoding and order
 *   - cnf.jwk of the issuer JWT must be the signer's key (RFC 7638 thumbprint); alg ES256 only
 *   - nonce and audience: non-empty strings of at most MAX_PRESENTATION_PARAMETER_LENGTH characters
 *   - KB-JWT header exactly { typ: "kb+jwt", alg: "ES256" }, payload exactly { iat, aud, nonce, sd_hash }
 *
 * Errors are CreatePresentationError with a fixed code and a fixed message: nothing of the input (no claim, path,
 * disclosure, nonce) is ever quoted, and nothing is logged.
 */
import { HOLDER_KEY_ALG, KB_JWT_TYP, SD_HASH_ALG } from './constants.js';
import { base64UrlToBytes, bytesToBase64Url } from './base64url.js';
import { holderKeyOf, validateHolderPublicJwk, type HolderPublicJwk } from './holder-key.js';
import { computeEcJwkThumbprint } from './jwk-thumbprint.js';
import { PresentationError, sdHash } from './key-binding.js';
import { processDisclosures, type ProcessedDisclosure } from './sd-jwt-claims.js';

/** The longest nonce or audience accepted (characters). */
export const MAX_PRESENTATION_PARAMETER_LENGTH = 512;

const ES256_SIGNATURE_BYTES = 64;
const B64URL = /^[A-Za-z0-9_-]+$/;

export type CreatePresentationErrorCode =
  /** Not `<issuer JWT>~<disclosure>~…~` (a KB-JWT already attached counts as malformed), or a part cannot be read. */
  | 'MALFORMED_SDJWT'
  /** `_sd_alg` other than sha-256. */
  | 'UNSUPPORTED_SD_ALG'
  /** A disclosure of the SD-JWT, or one selected, that no digest of the issuer JWT references. */
  | 'DISCLOSURE_NOT_IN_SDJWT'
  /** A selected claim path the credential does not have. */
  | 'PRESENTATION_UNKNOWN_CLAIM'
  /** A selected claim path that exists but is not a disclosure of its own (always visible, or inside another one). */
  | 'PRESENTATION_NOT_DISCLOSABLE'
  /** `select` is not `{ claims: string[] }` or `{ disclosures: string[] }`. */
  | 'INVALID_SELECTION'
  /** The credential has no usable cnf.jwk. */
  | 'HOLDER_KEY_MISSING'
  /** cnf.jwk is not the signer's key. */
  | 'HOLDER_KEY_MISMATCH'
  /** The signer is not { alg, publicJwk, sign }, or its signature is not 64 bytes. */
  | 'INVALID_SIGNER'
  | 'UNSUPPORTED_ALG'
  | 'INVALID_NONCE'
  | 'INVALID_AUDIENCE'
  | 'INVALID_ISSUED_AT';

const MESSAGES: Record<CreatePresentationErrorCode, string> = {
  MALFORMED_SDJWT: 'The credential is not an SD-JWT without a key-binding JWT',
  UNSUPPORTED_SD_ALG: 'Only sha-256 disclosure digests are supported',
  DISCLOSURE_NOT_IN_SDJWT: 'A disclosure is not referenced by the issuer JWT',
  PRESENTATION_UNKNOWN_CLAIM: 'A selected claim is not in the credential',
  PRESENTATION_NOT_DISCLOSABLE: 'A selected claim is not selectively disclosable on its own',
  INVALID_SELECTION: 'select must be { claims: string[] } or { disclosures: string[] }',
  HOLDER_KEY_MISSING: 'The credential is not bound to a holder key',
  HOLDER_KEY_MISMATCH: 'The signer’s key is not the credential’s holder key',
  INVALID_SIGNER:
    'The signer must be { alg, publicJwk, sign } and return a 64-byte ES256 signature',
  UNSUPPORTED_ALG: 'Only ES256 is supported for key binding',
  INVALID_NONCE: `nonce must be a non-empty string of at most ${MAX_PRESENTATION_PARAMETER_LENGTH} characters`,
  INVALID_AUDIENCE: `audience must be a non-empty string of at most ${MAX_PRESENTATION_PARAMETER_LENGTH} characters`,
  INVALID_ISSUED_AT: 'issuedAt must be a positive whole number of seconds',
};

/** Fixed code, fixed message: never a value of the input. */
export class CreatePresentationError extends PresentationError {
  constructor(public readonly code: CreatePresentationErrorCode) {
    super(MESSAGES[code]);
    this.name = 'CreatePresentationError';
  }
}

/** The holder's side of key binding. The private key stays wherever `sign` keeps it. */
export interface HolderSigner {
  alg: typeof HOLDER_KEY_ALG;
  /** The public key; must be the credential's cnf.jwk (compared by RFC 7638 thumbprint). */
  publicJwk: HolderPublicJwk;
  /** ES256 over `data`: the raw 64 bytes r || s (JOSE). */
  sign: (data: Uint8Array) => Promise<Uint8Array> | Uint8Array;
}

/** Claim paths approved by the holder, or the exact disclosure strings of the SD-JWT. */
export type PresentationSelection =
  { claims: readonly string[] } | { disclosures: readonly string[] };

export interface CreatePresentationInput {
  /** The issued SD-JWT: `<issuer JWT>~<disclosure>~…~`, no KB-JWT. */
  sdJwt: string;
  select: PresentationSelection;
  signer: HolderSigner;
  nonce: string;
  audience: string;
  /** Seconds. Default: now. */
  issuedAt?: number;
}

export interface PresentationDetails {
  /** `<issuer JWT>~<d1>~…~<dn>~<KB-JWT>`. */
  presentation: string;
  /** The disclosures included, as encoded in the credential, in its order. */
  disclosures: string[];
  /** Claim paths of the parents added because a nested or array claim below them was selected. */
  addedParents: string[];
}

/** A claim path as written: `a.b`, `a[2]`, `a.b[0].c`. Names containing "." or "[" cannot be addressed. */
type Path = (string | number)[];

/** Parses a claim path; null when it is not one. */
export function parseClaimPath(text: string): Path | null {
  if (typeof text !== 'string' || text === '') return null;
  const path: Path = [];
  for (const segment of text.split('.')) {
    const match = /^([^[\]]+)((?:\[\d+\])*)$/.exec(segment);
    if (!match) return null;
    path.push(match[1]!);
    for (const index of match[2]!.matchAll(/\[(\d+)\]/g)) {
      const n = Number(index[1]);
      if (!Number.isSafeInteger(n)) return null;
      path.push(n);
    }
  }
  return path;
}

/** The path back as text (`a.b[0]`). */
export const formatClaimPath = (path: readonly (string | number)[]): string =>
  path
    .map((part, i) => (typeof part === 'number' ? `[${part}]` : i === 0 ? part : `.${part}`))
    .join('');

const samePath = (a: readonly (string | number)[], b: readonly (string | number)[]) =>
  a.length === b.length && a.every((part, i) => part === b[i]);
const isPrefix = (prefix: readonly (string | number)[], path: readonly (string | number)[]) =>
  prefix.length < path.length && prefix.every((part, i) => part === path[i]);

function readPayload(jwt: string): Record<string, unknown> | null {
  const segments = jwt.split('.');
  if (segments.length !== 3 || !segments.every((s) => B64URL.test(s))) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlToBytes(segments[1]!)));
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

interface ParsedSdJwt {
  jwt: string;
  payload: Record<string, unknown>;
  /** As in the credential, in its order. */
  encoded: string[];
  /** Index (into `encoded`) → where it sits. */
  processed: Map<number, ProcessedDisclosure>;
}

function parseSdJwt(sdJwt: unknown): ParsedSdJwt {
  const fail = (code: CreatePresentationErrorCode) => new CreatePresentationError(code);
  if (typeof sdJwt !== 'string' || !sdJwt.endsWith('~')) throw fail('MALFORMED_SDJWT');
  const [jwt = '', ...encoded] = sdJwt.split('~').slice(0, -1);
  const payload = readPayload(jwt);
  if (!payload || !encoded.every((d) => B64URL.test(d))) throw fail('MALFORMED_SDJWT');
  if (payload._sd_alg !== undefined && payload._sd_alg !== SD_HASH_ALG) {
    throw fail('UNSUPPORTED_SD_ALG');
  }
  const result = processDisclosures(encoded, payload);
  if (!result.valid) {
    throw fail(
      result.errors.some((e) => e.code === 'DISCLOSURE_NOT_IN_SD')
        ? 'DISCLOSURE_NOT_IN_SDJWT'
        : 'MALFORMED_SDJWT',
    );
  }
  return {
    jwt,
    payload,
    encoded,
    processed: new Map(result.disclosures.map((d) => [d.index, d])),
  };
}

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

/** The indexes of the selected disclosures (duplicates removed). */
function selectedIndexes(parsed: ParsedSdJwt, select: unknown): Set<number> {
  const fail = (code: CreatePresentationErrorCode) => new CreatePresentationError(code);
  if (typeof select !== 'object' || select === null) throw fail('INVALID_SELECTION');
  const hasClaims = Object.hasOwn(select, 'claims');
  const hasDisclosures = Object.hasOwn(select, 'disclosures');
  if (hasClaims === hasDisclosures) throw fail('INVALID_SELECTION');
  const chosen = new Set<number>();
  if (hasDisclosures) {
    const list = (select as { disclosures: unknown }).disclosures;
    if (!isStringList(list)) throw fail('INVALID_SELECTION');
    for (const disclosure of list) {
      const index = parsed.encoded.indexOf(disclosure);
      if (index < 0) throw fail('DISCLOSURE_NOT_IN_SDJWT');
      chosen.add(index);
    }
    return chosen;
  }
  const list = (select as { claims: unknown }).claims;
  if (!isStringList(list)) throw fail('INVALID_SELECTION');
  const all = [...parsed.processed.values()];
  for (const text of list) {
    const path = parseClaimPath(text);
    if (!path) throw fail('PRESENTATION_UNKNOWN_CLAIM');
    const exact = all.find((d) => samePath(d.path, path));
    if (exact) {
      chosen.add(exact.index);
      continue;
    }
    throw fail(
      claimExists(parsed, path) ? 'PRESENTATION_NOT_DISCLOSABLE' : 'PRESENTATION_UNKNOWN_CLAIM',
    );
  }
  return chosen;
}

/** Whether a path points at something in the credential with every disclosure in place. */
function claimExists(parsed: ParsedSdJwt, path: Path): boolean {
  let value: unknown = processDisclosures(parsed.encoded, parsed.payload).claims;
  for (const part of path) {
    if (typeof part === 'number') {
      if (!Array.isArray(value) || part >= value.length) return false;
      value = value[part];
    } else {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
      if (!Object.hasOwn(value, part)) return false;
      value = (value as Record<string, unknown>)[part];
    }
  }
  return true;
}

/** Adds the disclosures that contain a selected one (its parents); returns the parents that were added. */
function withParents(parsed: ParsedSdJwt, chosen: Set<number>): number[] {
  const added: number[] = [];
  const all = [...parsed.processed.values()];
  for (const index of [...chosen]) {
    const own = parsed.processed.get(index)!;
    for (const parent of all) {
      if (isPrefix(parent.path, own.path) && !chosen.has(parent.index)) {
        chosen.add(parent.index);
        added.push(parent.index);
      }
    }
  }
  return added;
}

function checkSigner(signer: unknown, payload: Record<string, unknown>): HolderSigner {
  const fail = (code: CreatePresentationErrorCode) => new CreatePresentationError(code);
  if (
    typeof signer !== 'object' ||
    signer === null ||
    typeof (signer as HolderSigner).sign !== 'function'
  ) {
    throw fail('INVALID_SIGNER');
  }
  const { alg, publicJwk } = signer as HolderSigner;
  if (alg !== HOLDER_KEY_ALG) throw fail('UNSUPPORTED_ALG');
  let signerJwk: HolderPublicJwk;
  try {
    signerJwk = validateHolderPublicJwk(publicJwk);
  } catch {
    throw fail('INVALID_SIGNER');
  }
  const holder = holderKeyOf(payload);
  if (holder.state !== 'valid') throw fail('HOLDER_KEY_MISSING');
  if (computeEcJwkThumbprint(holder.jwk) !== computeEcJwkThumbprint(signerJwk)) {
    throw fail('HOLDER_KEY_MISMATCH');
  }
  return signer as HolderSigner;
}

const isParameter = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= MAX_PRESENTATION_PARAMETER_LENGTH;

/**
 * createPresentation() with what was included: the disclosures and the parents added for nested or array claims.
 * Every check happens before the signer is called, so a refused input never spends a signature.
 */
export async function createPresentationWithDetails(
  input: CreatePresentationInput,
): Promise<PresentationDetails> {
  if (typeof input !== 'object' || input === null) {
    throw new CreatePresentationError('MALFORMED_SDJWT');
  }
  const parsed = parseSdJwt(input.sdJwt);
  const chosen = selectedIndexes(parsed, input.select);
  const parents = withParents(parsed, chosen);
  const signer = checkSigner(input.signer, parsed.payload);
  if (!isParameter(input.nonce)) throw new CreatePresentationError('INVALID_NONCE');
  if (!isParameter(input.audience)) throw new CreatePresentationError('INVALID_AUDIENCE');
  const iat = input.issuedAt ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(iat) || iat <= 0) {
    throw new CreatePresentationError('INVALID_ISSUED_AT');
  }

  const disclosures = parsed.encoded.filter((_, index) => chosen.has(index));
  const shown = [parsed.jwt, ...disclosures, ''].join('~');
  const utf8 = new TextEncoder();
  const encode = (value: object) => bytesToBase64Url(utf8.encode(JSON.stringify(value)));
  const signed =
    `${encode({ typ: KB_JWT_TYP, alg: HOLDER_KEY_ALG })}.` +
    encode({ iat, aud: input.audience, nonce: input.nonce, sd_hash: sdHash(shown) });
  const signature = await signer.sign(utf8.encode(signed));
  if (!(signature instanceof Uint8Array) || signature.length !== ES256_SIGNATURE_BYTES) {
    throw new CreatePresentationError('INVALID_SIGNER');
  }
  return {
    presentation: `${shown}${signed}.${bytesToBase64Url(signature)}`,
    disclosures,
    addedParents: parents
      .sort((a, b) => a - b)
      .map((index) => formatClaimPath(parsed.processed.get(index)!.path)),
  };
}

/** The SD-JWT+KB to send: `<issuer JWT>~<d1>~…~<dn>~<KB-JWT>`. See the module comment for the rules. */
export async function createPresentation(input: CreatePresentationInput): Promise<string> {
  return (await createPresentationWithDetails(input)).presentation;
}
