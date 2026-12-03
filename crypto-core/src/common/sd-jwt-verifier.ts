/**
 * SD-JWT credential verification (issuer signature + integrity) – Node.js and React Native.
 *
 * verifySdJwt() answers: "Was this credential issued by this issuer, and has
 * anything been changed since?" (FR-VER-02, NFR-01). It runs every check and
 * reports each outcome separately, so the verifier portal can show a checklist.
 * It never throws for a bad token – it returns a result with `valid: false`.
 *
 * ONE verifier for the backend, the portals and the wallet (Decision 030): every check is here.
 * Only the RSA arithmetic differs: OpenSSL on Node.js (src/node/sd-jwt-verifier.ts), verifyRs256()
 * everywhere else. test/sd-jwt-verifier-universal.test.ts checks that both give the same result.
 *
 * The holder key (cnf) is checked here: that a credential is bound to a key, and to the expected one. That the
 * presenter HAS that key is verifyKeyBinding() (key-binding.ts). Revocation status and request policy are the
 * verifier's (Sprint 3).
 */
import { base64urlDecode, Disclosure, getClaims } from '@sd-jwt/core';
import { base64UrlToBytes } from './base64url.js';
import { ISSUER_KEY_ALG, SD_HASH_ALG, SD_JWT_VC_TYP, type IssuerPublicJwk } from './constants.js';
import { isStrictlyDecoded } from './disclosure-json.js';
import { validateDisclosures, type DisclosureErrorCode } from './disclosures.js';
import { sha256Hasher } from './hash.js';
import {
  holderKeyOf,
  sameHolderJwk,
  validateHolderPublicJwk,
  type HolderPublicJwk,
} from './holder-key.js';
import { computeEcJwkThumbprint } from './jwk-thumbprint.js';
import { verifyRs256 } from './rs256.js';

export type CheckName =
  | 'format'
  | 'algorithm'
  | 'key_id'
  | 'signature'
  | 'disclosures'
  | 'expiry'
  | 'not_before'
  | 'holder_binding'
  | 'holder_match';

export type CheckStatus = 'pass' | 'fail' | 'skipped';

export type VerificationErrorCode =
  | 'MALFORMED_TOKEN'
  | 'UNSUPPORTED_ALGORITHM'
  | 'KEY_ID_MISMATCH'
  | 'INVALID_SIGNATURE'
  | DisclosureErrorCode
  | 'EXPIRED'
  | 'NOT_YET_VALID'
  | 'HOLDER_BINDING_MISSING'
  | 'INVALID_HOLDER_KEY'
  | 'HOLDER_MISMATCH';

export interface VerificationCheck {
  name: CheckName;
  status: CheckStatus;
  /** Short human-readable explanation (shown in the verifier portal). */
  detail: string;
  code?: VerificationErrorCode;
}

export interface SdJwtVerificationResult {
  /** True only if no check failed. */
  valid: boolean;
  checks: VerificationCheck[];
  /** Codes of the failed checks, for logs and anomaly detection. */
  errors: VerificationErrorCode[];
  header?: Record<string, unknown>;
  /** Signed payload (visible claims + `_sd`). Untrusted unless `valid`. */
  payload?: Record<string, unknown>;
  /** The minimal public key of cnf, if it has a usable one. Untrusted unless `valid`. */
  holderJwk?: HolderPublicJwk;
  /** Visible + disclosed claims. Present only when `valid`. */
  claims?: Record<string, unknown>;
  disclosedClaimNames: string[];
  undisclosedCount: number;
  /** True if a key-binding JWT is attached (verified by verifyKeyBinding(), not here). */
  hasKeyBinding: boolean;
}

export interface VerifySdJwtOptions {
  /** "Now" in seconds since epoch. Default: current time. */
  currentDate?: number;
  /** Allowed clock difference for exp / nbf, in seconds. Default 60. */
  clockSkewSeconds?: number;
  /** Set false to skip exp / nbf checks (e.g. inspecting an old credential). Default true. */
  checkTime?: boolean;
  /**
   * The credential must be bound to a holder key (cnf). Default: true for typ dc+sd-jwt. This is the verifier's
   * policy; it never depends on whether a key-binding JWT was sent (RFC 9901 §7.3 step 1).
   */
  requireHolderBinding?: boolean;
  /** The holder key it must be bound to (the wallet: the key it made). Throws if it is not a valid key. */
  expectedHolderJwk?: object;
  /** The same as an RFC 7638 thumbprint. */
  expectedHolderThumbprint?: string;
}

const B64URL = /^[A-Za-z0-9_-]+$/;

function parseJsonSegment(segment: string): Record<string, unknown> {
  if (!B64URL.test(segment)) throw new Error('not Base64URL');
  const value: unknown = JSON.parse(base64urlDecode(segment));
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('not a JSON object');
  }
  return value as Record<string, unknown>;
}

function failResult(checks: VerificationCheck[], hasKeyBinding = false): SdJwtVerificationResult {
  return {
    valid: false,
    checks,
    errors: checks.flatMap((c) => (c.status === 'fail' && c.code ? [c.code] : [])),
    disclosedClaimNames: [],
    undisclosedCount: 0,
    hasKeyBinding,
  };
}

/** The issuer key as the verifier needs it: its kid (if known) and how to check a signature. */
export interface IssuerSignatureKey {
  /** undefined: the key has no kid, so the header's kid is not compared. */
  kid: string | undefined;
  /** RS256 over `data`. May throw: that counts as an invalid signature. */
  verify: (data: Uint8Array, signature: Uint8Array) => boolean;
}

/**
 * Verifies an SD-JWT credential or presentation against the issuer's published JWK.
 *
 * @param token     compact SD-JWT: `<JWT>~<disclosure>~…~[<KB-JWT>]`
 * @param publicKey the issuer's published JWK (its kid must match the header's)
 */
export function verifySdJwt(
  token: string,
  publicKey: IssuerPublicJwk,
  options: VerifySdJwtOptions = {},
): Promise<SdJwtVerificationResult> {
  return verifySdJwtWith(
    token,
    {
      kid: String(publicKey.kid),
      verify: (data, signature) => verifyRs256(publicKey, data, signature),
    },
    options,
  );
}

/** verifySdJwt() with the RSA arithmetic passed in. */
export async function verifySdJwtWith(
  token: string,
  key: IssuerSignatureKey,
  options: VerifySdJwtOptions = {},
): Promise<SdJwtVerificationResult> {
  const checks: VerificationCheck[] = [];
  const add = (
    name: CheckName,
    status: CheckStatus,
    detail: string,
    code?: VerificationErrorCode,
  ) => checks.push(code ? { name, status, detail, code } : { name, status, detail });

  const expectedJwk =
    options.expectedHolderJwk && validateHolderPublicJwk(options.expectedHolderJwk);

  // 1. Format: split into issuer JWT, disclosures and optional KB-JWT; decode header/payload
  const parts = typeof token === 'string' ? token.split('~') : [];
  const jwt = parts[0] ?? '';
  const segments = jwt.split('.');
  const kbJwt = parts.length > 1 ? (parts[parts.length - 1] ?? '') : '';
  const hasKeyBinding = kbJwt !== '';
  const encodedDisclosures = parts.slice(1, parts.length - 1).filter((d) => d !== '');

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    if (parts.length < 2) throw new Error('missing "~" separator');
    if (segments.length !== 3 || !segments[2] || !B64URL.test(segments[2])) {
      throw new Error('issuer JWT must have three Base64URL parts');
    }
    header = parseJsonSegment(segments[0] ?? '');
    payload = parseJsonSegment(segments[1] ?? '');
  } catch (e) {
    add('format', 'fail', `Malformed SD-JWT: ${(e as Error).message}`, 'MALFORMED_TOKEN');
    return failResult(checks, hasKeyBinding);
  }
  add('format', 'pass', `Issuer JWT with ${encodedDisclosures.length} disclosure(s)`);

  // 2. Algorithm: only RS256 is accepted for issuer signatures (rejects "none", HS256, …)
  const algorithmOk = header.alg === ISSUER_KEY_ALG;
  if (algorithmOk) add('algorithm', 'pass', 'RS256');
  else
    add(
      'algorithm',
      'fail',
      `Issuer algorithm must be RS256, got "${String(header.alg)}"`,
      'UNSUPPORTED_ALGORITHM',
    );

  // 3. Key ID: header kid must match the JWK we verify with
  if (key.kid === undefined)
    add('key_id', 'skipped', 'Public key given as KeyObject – no kid to compare');
  else if (header.kid === key.kid) add('key_id', 'pass', 'Header kid matches issuer key');
  else
    add(
      'key_id',
      'fail',
      `Header kid "${String(header.kid)}" does not match issuer key "${key.kid}"`,
      'KEY_ID_MISMATCH',
    );

  // 4. Signature: RS256 over the exact "<header>.<payload>" bytes
  let signatureOk = false;
  if (algorithmOk) {
    try {
      signatureOk = key.verify(
        new TextEncoder().encode(`${segments[0]}.${segments[1]}`),
        base64UrlToBytes(segments[2]!),
      );
    } catch {
      signatureOk = false;
    }
    if (signatureOk) add('signature', 'pass', 'RS256 signature valid for the issuer key');
    else
      add(
        'signature',
        'fail',
        'Signature does not match – credential modified or not signed by this issuer',
        'INVALID_SIGNATURE',
      );
  } else {
    add('signature', 'fail', 'Not verified: unsupported algorithm', 'INVALID_SIGNATURE');
  }

  // 5. Disclosures: decoded and checked against _sd by validateDisclosures()
  const disclosureResult = validateDisclosures(encodedDisclosures, payload);
  const firstError = disclosureResult.errors[0];
  if (!firstError) {
    add('disclosures', 'pass', `${encodedDisclosures.length} disclosure(s) match _sd digests`);
  } else {
    const more =
      disclosureResult.errors.length > 1 ? ` (+${disclosureResult.errors.length - 1} more)` : '';
    add('disclosures', 'fail', `${firstError.message}${more}`, firstError.code);
  }

  // 6–7. Validity period
  const checkTime = options.checkTime ?? true;
  const now = options.currentDate ?? Math.floor(Date.now() / 1000);
  const skew = options.clockSkewSeconds ?? 60;
  if (!checkTime) {
    add('expiry', 'skipped', 'Time checks disabled');
    add('not_before', 'skipped', 'Time checks disabled');
  } else {
    if (typeof payload.exp !== 'number') add('expiry', 'skipped', 'No exp claim');
    else if (now - skew >= payload.exp)
      add('expiry', 'fail', `Expired at ${new Date(payload.exp * 1000).toISOString()}`, 'EXPIRED');
    else add('expiry', 'pass', `Valid until ${new Date(payload.exp * 1000).toISOString()}`);

    if (typeof payload.nbf !== 'number') add('not_before', 'skipped', 'No nbf claim');
    else if (now + skew < payload.nbf)
      add(
        'not_before',
        'fail',
        `Not valid before ${new Date(payload.nbf * 1000).toISOString()}`,
        'NOT_YET_VALID',
      );
    else add('not_before', 'pass', 'Already valid');
  }

  // 8–9. Holder key: read from the signed payload only, so a disclosure can never supply it
  const holder = holderKeyOf(payload);
  const required = options.requireHolderBinding ?? header.typ === SD_JWT_VC_TYP;
  if (holder.state === 'valid') {
    add('holder_binding', 'pass', 'Bound to a holder key (cnf)');
  } else if (holder.state === 'invalid') {
    const detail = `The holder key in cnf is not usable: ${holder.reason}`;
    add('holder_binding', 'fail', detail, 'INVALID_HOLDER_KEY');
  } else if (required) {
    add('holder_binding', 'fail', 'Not bound to a holder key (no cnf)', 'HOLDER_BINDING_MISSING');
  } else {
    add('holder_binding', 'skipped', 'Not bound to a holder key, and not required');
  }
  const { expectedHolderThumbprint: thumbprint } = options;
  if (!expectedJwk && thumbprint === undefined) {
    add('holder_match', 'skipped', 'No expected holder key given');
  } else if (
    holder.state === 'valid' &&
    (!expectedJwk || sameHolderJwk(holder.jwk, expectedJwk)) &&
    (thumbprint === undefined || computeEcJwkThumbprint(holder.jwk) === thumbprint)
  ) {
    add('holder_match', 'pass', 'Bound to the expected holder key');
  } else {
    add('holder_match', 'fail', 'Not bound to the expected holder key', 'HOLDER_MISMATCH');
  }

  const valid = checks.every((c) => c.status !== 'fail');
  const result: SdJwtVerificationResult = {
    valid,
    checks,
    errors: checks.flatMap((c) => (c.status === 'fail' && c.code ? [c.code] : [])),
    header,
    payload,
    disclosedClaimNames: disclosureResult.disclosures.map((d) => d.name),
    undisclosedCount: disclosureResult.undisclosedDigests.length,
    hasKeyBinding,
    ...(holder.state === 'valid' ? { holderJwk: holder.jwk } : {}),
  };
  if (valid) {
    // decoded and hashed above: not a second time (a portrait is 73 KB of Base64URL)
    const disclosures = disclosureResult.disclosures.map((d) =>
      isStrictlyDecoded(d)
        ? Disclosure.fromArray([d.salt, d.name, d.value], { digest: d.digest, encoded: d.encoded })
        : Disclosure.fromEncodeSync(d.encoded, { hasher: sha256Hasher, alg: SD_HASH_ALG }),
    );
    try {
      result.claims = await getClaims<Record<string, unknown>>(payload, disclosures, sha256Hasher);
    } catch {
      // defence in depth: the checks above refuse what the library refuses, so this is not reached; if it were, the
      // promise "never throws for a bad token" still holds
      /* v8 ignore next 3 */
      add('disclosures', 'fail', 'The disclosures cannot be processed', 'MALFORMED_DISCLOSURE');
      result.valid = false;
      result.errors = [...result.errors, 'MALFORMED_DISCLOSURE'];
    }
  }
  return result;
}
