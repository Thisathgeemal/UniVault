/**
 * verifyPresentation(): THE cryptographic and structural check of one SD-JWT+KB presentation (RFC 9901, SD-JWT VC) –
 * Node.js and React Native (Decision 066). The backend's verifyPresentationForSession() runs it first, then adds what
 * only the platform knows (which issuers it trusts, the status, the template, the time limit, storage).
 *
 * Three checks, each `passed`, `failed` or `not_checked` with one reason code from PRESENTATION_REASON_CODES (the same
 * codes as the backend's REASON_CODES; docs/verification/presentation-verification.md §4):
 *   issuer_signature      alg on the allow-list, no `crit`, the issuer's key from the caller's resolver (unknown issuer,
 *                         unknown key, revoked, alg / key type, validity window), the signature (verifySdJwtWith)
 *   credential_integrity  typ, RFC 9901 §7.1 disclosure processing (processDisclosures), no envelope claim disclosed,
 *                         vct, iat / nbf / exp with clock skew
 *   holder_binding        the KB-JWT (verifyKeyBinding): placement, cnf.jwk, typ, alg, signature, claims, sd_hash,
 *                         aud, nonce, freshness
 *
 * Rules (the backend's, unchanged):
 * - The three checks run independently, each where its input can be read. Each stops at its first failed sub-check;
 *   the later sub-checks are not_checked.
 * - Fail closed: an exception inside a check (also from the resolver) fails that check with `internal_error`.
 * - Untrusted claims are never returned: disclosedClaims, vct, issuer and statusReference only when issuer_signature
 *   AND credential_integrity passed.
 * - Never throws for a presentation, whatever it is. Throws PresentationError only for a caller's mistake (no
 *   resolver, options out of range). Nothing here logs.
 */
import { ISSUER_KEY_ALG, HOLDER_KEY_ALG, SD_JWT_VC_TYP } from './constants.js';
import { base64UrlToBytes } from './base64url.js';
import { computeEcJwkThumbprint } from './jwk-thumbprint.js';
import { PresentationError, verifyKeyBinding, type KeyBindingErrorCode } from './key-binding.js';
import { verifyRs256 } from './rs256.js';
import { processDisclosures, type ProcessDisclosureErrorCode } from './sd-jwt-claims.js';
import { verifySdJwtWith } from './sd-jwt-verifier.js';

// ---------------------------------------------------------------------------
// Vocabulary

export const PRESENTATION_CHECK_IDS = [
  'issuer_signature',
  'credential_integrity',
  'holder_binding',
] as const;
export type PresentationCheckId = (typeof PRESENTATION_CHECK_IDS)[number];
export type PresentationCheckStatus = 'passed' | 'failed' | 'not_checked';

/** The sub-checks of each check, in the order they are evaluated (the backend's SUB_CHECKS for these three). */
export const PRESENTATION_SUB_CHECKS = {
  issuer_signature: ['algorithm', 'issuer', 'issuer_key', 'signature'],
  credential_integrity: ['format', 'type', 'disclosures', 'vct', 'validity_period'],
  holder_binding: [
    'key_binding',
    'holder_key',
    'key_binding_header',
    'key_binding_signature',
    'key_binding_claims',
    'sd_hash',
    'audience',
    'nonce',
    'freshness',
  ],
} as const satisfies Record<PresentationCheckId, readonly string[]>;
type SubCheckId<C extends PresentationCheckId> = (typeof PRESENTATION_SUB_CHECKS)[C][number];

/** The reason codes these checks can give: a subset of the backend's REASON_CODES, with the same meaning. */
export const PRESENTATION_REASON_CODES = [
  'malformed_presentation',
  'malformed_credential',
  'unsupported_algorithm',
  'unknown_issuer',
  'unknown_issuer_key',
  'issuer_key_revoked',
  'issuer_key_not_active',
  'invalid_signature',
  'invalid_typ',
  'invalid_disclosure',
  'duplicate_disclosure',
  'missing_vct',
  'credential_expired',
  'credential_not_yet_valid',
  'invalid_issued_at',
  'key_binding_missing',
  'invalid_key_binding',
  'holder_key_missing',
  'wrong_key_binding_type',
  'invalid_key_binding_signature',
  'sd_hash_mismatch',
  'wrong_audience',
  'wrong_nonce',
  'key_binding_stale',
  'key_binding_from_future',
  'internal_error',
] as const;
export type PresentationReasonCode = (typeof PRESENTATION_REASON_CODES)[number];

export interface PresentationSubCheck {
  id: string;
  status: PresentationCheckStatus;
  reasonCode: PresentationReasonCode | null;
}
export interface PresentationCheck<Id extends PresentationCheckId = PresentationCheckId> {
  id: Id;
  status: PresentationCheckStatus;
  /** The reason of the first failed sub-check; null unless failed. */
  reasonCode: PresentationReasonCode | null;
  subChecks: PresentationSubCheck[];
}

/**
 * Claims SD-JWT VC (draft-ietf-oauth-sd-jwt-vc §3.2.2.2) forbids to disclose selectively: a verifier reads them from the
 * signed payload only. A disclosure of one at the top level is invalid_disclosure.
 */
export const NEVER_DISCLOSED_CLAIMS: readonly string[] = [
  'iss',
  'nbf',
  'exp',
  'cnf',
  'vct',
  'vct#integrity',
  'status',
];

// ---------------------------------------------------------------------------
// Input and output

/** The issuer's key for (iss, kid, alg), as the caller trusts it. */
export interface ResolvedIssuerKey {
  /** The issuer's public JWK (RS256: kty RSA, n, e, kid). Its kid must equal the header's. */
  publicJwk: Record<string, unknown>;
  /** The algorithm the key is for, if the caller knows it; another than the header's is unsupported_algorithm. */
  alg?: string;
  /** Seconds. A credential with an iat before it (minus the skew) is issuer_key_not_active. */
  validFrom?: number;
  /** Seconds: when the key stopped signing. A credential with an iat after it (plus the skew) is issuer_key_not_active. */
  validUntil?: number;
  /** Never trusted again (compromised): issuer_key_revoked, whatever the credential's iat. */
  revoked?: boolean;
}

/** The resolver's answer for an `iss` it does not trust at all: unknown_issuer (null = a known issuer without the key). */
export interface UnknownIssuer {
  unknownIssuer: true;
}
export const UNKNOWN_ISSUER: UnknownIssuer = Object.freeze({ unknownIssuer: true });
const isUnknownIssuer = (value: unknown): value is UnknownIssuer =>
  value !== null && typeof value === 'object' && (value as UnknownIssuer).unknownIssuer === true;

/**
 * The caller's trust: called once per presentation, after the algorithm passed, with the header's `iss`, its `kid`
 * (null when it has none or an empty one) and its `alg`. Answer UNKNOWN_ISSUER (unknown_issuer), null (unknown_issuer_key)
 * or the key. A kid of null never gets a key (a returned one is ignored). May throw: issuer_signature fails with
 * internal_error.
 */
export type IssuerKeyResolver = (
  iss: string,
  kid: string | null,
  alg: string,
) => Promise<ResolvedIssuerKey | UnknownIssuer | null> | ResolvedIssuerKey | UnknownIssuer | null;

export interface PresentationLimits {
  /** Characters of the presentation. */
  maxLength: number;
  /** Disclosures. */
  maxDisclosures: number;
  /** Nesting of arrays and objects in each decoded JWT part and disclosure. */
  maxDepth: number;
}

export interface VerifyPresentationOptions {
  /** Issuer signature algorithms. Default and only supported value: ['RS256'] (Decision 056). */
  allowedIssuerAlgs?: readonly string[];
  /** Key-binding JWT algorithms. Default and only supported value: ['ES256'] (Decision 007). */
  allowedHolderAlgs?: readonly string[];
  /** On every time comparison. Default 60. */
  clockSkewSeconds?: number;
  /** How old a KB-JWT may be. Default 300. */
  maxKeyBindingAgeSeconds?: number;
  /** Default { maxLength: 200 000, maxDisclosures: 64, maxDepth: 16 } (Decision 053). */
  limits?: Partial<PresentationLimits>;
  /** The issuer JWT's `typ`. Default ['dc+sd-jwt']. */
  acceptedTypHeaders?: readonly string[];
}

export interface VerifyPresentationInput {
  /** `<issuer JWT>~<disclosure>~…~<KB-JWT>`, as received. */
  presentation: string;
  resolveIssuerKey: IssuerKeyResolver;
  /** The nonce of the request. An empty one fails holder_binding (internal_error), it never matches. */
  expectedNonce: string;
  /** The KB-JWT's aud (OpenID4VP: the whole client_id). Empty: as expectedNonce. */
  expectedAudience: string;
  /** Seconds since the epoch. Default: the current time. */
  now?: number;
  options?: VerifyPresentationOptions;
}

export interface PresentationVerificationResult {
  /** True only if all three checks passed. Says nothing of status or of what a verifier asked for. */
  valid: boolean;
  checks: { [Id in PresentationCheckId]: PresentationCheck<Id> };
  /** The signed iss and kid: only when issuer_signature passed. */
  issuer?: { iss: string; kid: string };
  /** Only when issuer_signature and credential_integrity passed. */
  vct?: string;
  /** RFC 7638 thumbprint of cnf.jwk: only when the credential is trusted and holder_binding passed. */
  holderKeyThumbprint?: string;
  /**
   * The top-level claims the holder disclosed (each with at least one disclosure, also one nested inside it), with
   * their processed values (nested disclosures in place). Only when issuer_signature and credential_integrity passed:
   * untrusted claims are never returned.
   */
  disclosedClaims?: Record<string, unknown>;
  /** The credential's `status` claim, for the caller's status check: only when the credential is trusted. */
  statusReference?: unknown;
}

export const DEFAULT_PRESENTATION_LIMITS: Readonly<PresentationLimits> = Object.freeze({
  maxLength: 200_000,
  maxDisclosures: 64,
  maxDepth: 16,
});
export const DEFAULT_CLOCK_SKEW_SECONDS = 60;
export const DEFAULT_KEY_BINDING_MAX_AGE_SECONDS = 300;

const SUPPORTED_ISSUER_ALGS: readonly string[] = [ISSUER_KEY_ALG];
const SUPPORTED_HOLDER_ALGS: readonly string[] = [HOLDER_KEY_ALG];
/** The key type each issuer algorithm needs (alg confusion: an RS256 header with an EC or oct key is refused). */
const KEY_TYPE: Readonly<Record<string, string>> = { [ISSUER_KEY_ALG]: 'RSA' };

/** RSA arithmetic: pure JavaScript everywhere (verifyRs256), OpenSSL on Node.js (src/node/presentation-verifier.ts). */
export type Rs256Verify = (
  publicJwk: Record<string, unknown>,
  data: Uint8Array,
  signature: Uint8Array,
) => boolean;

// ---------------------------------------------------------------------------
// Reading (never trusted by itself)

const B64URL = /^[A-Za-z0-9_-]+$/;

/**
 * Whether JSON text nests arrays and objects at most `max` deep. One pass over the text (brackets inside strings do not
 * count), before JSON.parse: a deeply nested text is refused without building it.
 */
export function jsonDepthWithin(text: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c)
        i += 1; // backslash: skip the escaped character
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) inString = true;
    else if (c === 0x5b || c === 0x7b) {
      depth += 1;
      if (depth > max) return false;
    } else if (c === 0x5d || c === 0x7d) depth -= 1;
  }
  return true;
}

/** A base64url part decoded as text, for the depth limit; a part that is not base64url is left to the checks. */
const decodedWithinDepth = (part: string, max: number): boolean => {
  if (!B64URL.test(part)) return true;
  try {
    return jsonDepthWithin(new TextDecoder().decode(base64UrlToBytes(part)), max);
  } catch {
    return true; // not decodable: credential_integrity / issuer_signature refuse it
  }
};

/**
 * One presentation within the limits: its length, its disclosures and the nesting of every decoded part. Beyond one, a
 * presentation is malformed_presentation before any signature is checked.
 */
export function presentationWithinLimits(
  presentation: string,
  limits: PresentationLimits = DEFAULT_PRESENTATION_LIMITS,
): boolean {
  if (presentation.length > limits.maxLength) return false;
  const parts = presentation.split('~');
  if (parts.length - 2 > limits.maxDisclosures) return false;
  const jwtParts = (parts[0] ?? '').split('.').slice(0, 2);
  const kbParts = (parts[parts.length - 1] ?? '').split('.').slice(0, 2);
  return [...jwtParts, ...parts.slice(1, -1), ...kbParts].every((part) =>
    decodedWithinDepth(part, limits.maxDepth),
  );
}

function parseObject(segment: string): Record<string, unknown> | null {
  try {
    if (!B64URL.test(segment)) return null;
    const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment)));
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The parts of a presentation, NOT VERIFIED. */
export interface UnverifiedPresentation {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  /** The parts between the issuer JWT and the KB-JWT, as received. */
  disclosures: string[];
}

/**
 * `<issuer JWT>~<disclosure>~…~<KB-JWT>` read WITHOUT any check: null if it cannot be read. For a caller that must look
 * something up before it can trust anything (the backend: the status of the `jti` an `iss` names). Never believe it.
 */
export function readUnverifiedPresentation(presentation: string): UnverifiedPresentation | null {
  const parts = presentation.split('~');
  if (parts.length < 2) return null;
  const segments = (parts[0] ?? '').split('.');
  if (segments.length !== 3 || !segments.every((s) => B64URL.test(s))) return null;
  const header = parseObject(segments[0]!);
  const payload = parseObject(segments[1]!);
  if (!header || !payload) return null;
  return { header, payload, disclosures: parts.slice(1, -1) };
}

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

// ---------------------------------------------------------------------------
// Building checks

type Outcome<C extends PresentationCheckId> = Partial<
  Record<SubCheckId<C>, PresentationCheckStatus | PresentationReasonCode>
>;

/** A check from its sub-checks: a reason code = failed with it; missing = not_checked. */
function check<C extends PresentationCheckId>(id: C, results: Outcome<C>): PresentationCheck<C> {
  const subChecks: PresentationSubCheck[] = PRESENTATION_SUB_CHECKS[id].map(
    (sub: SubCheckId<C>) => {
      const result = results[sub];
      if (result === undefined || result === 'not_checked')
        return { id: sub, status: 'not_checked', reasonCode: null };
      if (result === 'passed') return { id: sub, status: 'passed', reasonCode: null };
      return { id: sub, status: 'failed', reasonCode: result as PresentationReasonCode };
    },
  );
  const failed = subChecks.find((sub) => sub.status === 'failed');
  const status: PresentationCheckStatus = failed
    ? 'failed'
    : subChecks.every((sub) => sub.status === 'passed')
      ? 'passed'
      : 'not_checked';
  return { id, status, reasonCode: failed?.reasonCode ?? null, subChecks };
}

/** Sub-checks in order: those before `failedAt` passed, it failed with `reason`, the rest were not checked. */
function sequence<C extends PresentationCheckId>(
  id: C,
  failedAt: SubCheckId<C> | null,
  reason?: PresentationReasonCode,
): PresentationCheck<C> {
  const results: Outcome<C> = {};
  for (const sub of PRESENTATION_SUB_CHECKS[id] as readonly SubCheckId<C>[]) {
    if (sub === failedAt) {
      results[sub] = reason!;
      break;
    }
    results[sub] = 'passed';
  }
  return check(id, results);
}

const notChecked = <C extends PresentationCheckId>(id: C): PresentationCheck<C> => check(id, {});

/** Failed at its first sub-check with internal_error: what an exception inside a check becomes (never its message). */
export function internalErrorCheck<C extends PresentationCheckId>(id: C): PresentationCheck<C> {
  return check(id, { [PRESENTATION_SUB_CHECKS[id][0]]: 'internal_error' } as Outcome<C>);
}

// ---------------------------------------------------------------------------
// The three checks

interface Settings {
  issuerAlgs: readonly string[];
  skew: number;
  maxKeyBindingAge: number;
  limits: PresentationLimits;
  typs: readonly string[];
}

async function issuerSignature(
  token: string,
  parsed: UnverifiedPresentation | null,
  resolve: IssuerKeyResolver,
  now: number,
  settings: Settings,
  rs256: Rs256Verify,
): Promise<PresentationCheck<'issuer_signature'>> {
  if (!parsed) return sequence('issuer_signature', 'algorithm', 'malformed_credential');
  const { header, payload } = parsed;
  // Only the allowed algorithms (Decision 056): `none`, HS*, ES*, PS* and anything else are refused before a key is
  // looked at. A `crit` header names extensions nobody here implements: RFC 7515 §4.1.11 requires refusing the JWS
  const { alg } = header;
  if (typeof alg !== 'string' || !settings.issuerAlgs.includes(alg))
    return sequence('issuer_signature', 'algorithm', 'unsupported_algorithm');
  if (header.crit !== undefined)
    return sequence('issuer_signature', 'algorithm', 'unsupported_algorithm');
  const { iss } = payload;
  if (typeof iss !== 'string' || iss === '')
    return sequence('issuer_signature', 'issuer', 'unknown_issuer');
  const kid = typeof header.kid === 'string' && header.kid !== '' ? header.kid : null;
  const resolved = await resolve(iss, kid, alg);
  if (isUnknownIssuer(resolved)) return sequence('issuer_signature', 'issuer', 'unknown_issuer');
  if (!resolved || kid === null)
    return sequence('issuer_signature', 'issuer_key', 'unknown_issuer_key');
  const key = resolved as ResolvedIssuerKey;
  const jwk = key.publicJwk;
  if (jwk === null || typeof jwk !== 'object') throw new TypeError('resolver: no publicJwk'); // → internal_error
  if (key.revoked === true) return sequence('issuer_signature', 'issuer_key', 'issuer_key_revoked');
  // The algorithm is bound to the key type, and to the key's own alg if it names one
  if (
    jwk.kty !== KEY_TYPE[alg] ||
    (jwk.alg !== undefined && jwk.alg !== alg) ||
    (key.alg !== undefined && key.alg !== alg)
  )
    return sequence('issuer_signature', 'issuer_key', 'unsupported_algorithm');
  // The key's validity window (Decision 058): a credential issued outside it is refused. A stolen key is handled by
  // `revoked`, not by this window (a thief chooses iat)
  if (key.validUntil !== undefined || key.validFrom !== undefined) {
    const { iat } = payload;
    if (
      !isTime(iat) ||
      (key.validUntil !== undefined && iat > key.validUntil + settings.skew) ||
      (key.validFrom !== undefined && iat < key.validFrom - settings.skew)
    )
      return sequence('issuer_signature', 'issuer_key', 'issuer_key_not_active');
  }
  const verified = await verifySdJwtWith(
    token,
    {
      kid: typeof jwk.kid === 'string' ? jwk.kid : undefined, // no kid: not compared, so the signature fails below
      verify: (data, signature) => rs256(jwk, data, signature),
    },
    { currentDate: now, clockSkewSeconds: settings.skew },
  );
  const passed = (name: string) =>
    verified.checks.some((c) => c.name === name && c.status === 'pass');
  return passed('signature') && passed('key_id')
    ? sequence('issuer_signature', null)
    : sequence('issuer_signature', 'signature', 'invalid_signature');
}

/** processDisclosures() codes that mean "the same thing twice"; every other one is invalid_disclosure. */
const DUPLICATE_CODES: ReadonlySet<ProcessDisclosureErrorCode> = new Set([
  'DUPLICATE_DISCLOSURE',
  'DUPLICATE_DIGEST',
  'DUPLICATE_CLAIM_NAME',
  'CLAIM_NAME_CONFLICT',
]);

function credentialIntegrity(
  parsed: UnverifiedPresentation | null,
  now: number,
  settings: Settings,
): { check: PresentationCheck<'credential_integrity'>; disclosed?: Record<string, unknown> } {
  if (!parsed) return { check: sequence('credential_integrity', 'format', 'malformed_credential') };
  const { header, payload, disclosures } = parsed;
  if (typeof header.typ !== 'string' || !settings.typs.includes(header.typ))
    return { check: sequence('credential_integrity', 'type', 'invalid_typ') };
  // RFC 9901 §7.1 in full (Decision 059): nested and array-element disclosures, decoys, each disclosure referenced
  // exactly once, no digest twice, no reserved name, no plain claim disclosed again, salts of MIN_SALT_LENGTH or more
  const processed = processDisclosures(disclosures, payload);
  const error = processed.errors[0];
  if (error)
    return {
      check: sequence(
        'credential_integrity',
        'disclosures',
        DUPLICATE_CODES.has(error.code) ? 'duplicate_disclosure' : 'invalid_disclosure',
      ),
    };
  if (
    processed.disclosures.some(
      (d) => d.path.length === 1 && NEVER_DISCLOSED_CLAIMS.includes(d.name!),
    )
  )
    return { check: sequence('credential_integrity', 'disclosures', 'invalid_disclosure') };
  if (typeof payload.vct !== 'string' || payload.vct === '')
    return { check: sequence('credential_integrity', 'vct', 'missing_vct') };
  const { iat, nbf, exp } = payload;
  if (!isTime(iat) || iat > now + settings.skew)
    return { check: sequence('credential_integrity', 'validity_period', 'invalid_issued_at') };
  if (nbf !== undefined && (!isTime(nbf) || nbf > now + settings.skew))
    return {
      check: sequence('credential_integrity', 'validity_period', 'credential_not_yet_valid'),
    };
  if (exp !== undefined && (!isTime(exp) || now - settings.skew >= exp))
    return { check: sequence('credential_integrity', 'validity_period', 'credential_expired') };
  // what the holder chose to show: every top-level claim with a disclosure (also one nested inside it)
  const disclosed: Record<string, unknown> = {};
  for (const root of new Set(processed.disclosures.map((d) => String(d.path[0]))))
    Object.defineProperty(disclosed, root, {
      value: processed.claims[root],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return { check: sequence('credential_integrity', null), disclosed };
}

/** Where verifyKeyBinding() stopped: the sub-check and its reason. */
const KEY_BINDING_FAILURES: Record<
  KeyBindingErrorCode,
  [SubCheckId<'holder_binding'>, PresentationReasonCode]
> = {
  MALFORMED_TOKEN: ['key_binding', 'invalid_key_binding'],
  KEY_BINDING_MISSING: ['key_binding', 'key_binding_missing'],
  INVALID_HOLDER_KEY: ['holder_key', 'holder_key_missing'],
  UNSUPPORTED_ALGORITHM: ['key_binding_header', 'unsupported_algorithm'],
  WRONG_TYPE: ['key_binding_header', 'wrong_key_binding_type'],
  INVALID_SIGNATURE: ['key_binding_signature', 'invalid_key_binding_signature'],
  MALFORMED_CLAIMS: ['key_binding_claims', 'invalid_key_binding'],
  SD_HASH_MISMATCH: ['sd_hash', 'sd_hash_mismatch'],
  WRONG_AUDIENCE: ['audience', 'wrong_audience'],
  WRONG_NONCE: ['nonce', 'wrong_nonce'],
  FROM_FUTURE: ['freshness', 'key_binding_from_future'],
  STALE: ['freshness', 'key_binding_stale'],
};

function holderBinding(
  token: string,
  input: VerifyPresentationInput,
  now: number,
  settings: Settings,
): { check: PresentationCheck<'holder_binding'>; thumbprint?: string } {
  const result = verifyKeyBinding(token, {
    expectedAud: input.expectedAudience,
    expectedNonce: input.expectedNonce,
    now,
    maxAgeSeconds: settings.maxKeyBindingAge,
    clockSkewSeconds: settings.skew,
  });
  if (!result.valid) {
    const [at, reason] = KEY_BINDING_FAILURES[result.error];
    return { check: sequence('holder_binding', at, reason) };
  }
  return {
    check: sequence('holder_binding', null),
    thumbprint: computeEcJwkThumbprint(result.holderJwk),
  };
}

// ---------------------------------------------------------------------------

const nonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;
const algList = (value: unknown, supported: readonly string[]): value is readonly string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((alg) => typeof alg === 'string' && supported.includes(alg));

/** The caller's mistakes: thrown, never a result. */
function settingsOf(input: VerifyPresentationInput): Settings {
  if (input === null || typeof input !== 'object')
    throw new PresentationError('verifyPresentation() needs an input object');
  if (typeof input.resolveIssuerKey !== 'function')
    throw new PresentationError('resolveIssuerKey must be a function');
  if (typeof input.expectedNonce !== 'string' || typeof input.expectedAudience !== 'string')
    throw new PresentationError('expectedNonce and expectedAudience must be strings');
  if (input.now !== undefined && !nonNegative(input.now))
    throw new PresentationError('now must be seconds since the epoch');
  const options = input.options ?? {};
  const issuerAlgs = options.allowedIssuerAlgs ?? SUPPORTED_ISSUER_ALGS;
  if (!algList(issuerAlgs, SUPPORTED_ISSUER_ALGS))
    throw new PresentationError('allowedIssuerAlgs: only RS256 is supported');
  const holderAlgs = options.allowedHolderAlgs ?? SUPPORTED_HOLDER_ALGS;
  if (!algList(holderAlgs, SUPPORTED_HOLDER_ALGS))
    throw new PresentationError('allowedHolderAlgs: only ES256 is supported');
  const skew = options.clockSkewSeconds ?? DEFAULT_CLOCK_SKEW_SECONDS;
  const maxKeyBindingAge = options.maxKeyBindingAgeSeconds ?? DEFAULT_KEY_BINDING_MAX_AGE_SECONDS;
  if (!nonNegative(skew) || !nonNegative(maxKeyBindingAge))
    throw new PresentationError('clockSkewSeconds and maxKeyBindingAgeSeconds must be ≥ 0');
  const limits = { ...DEFAULT_PRESENTATION_LIMITS, ...options.limits };
  if (![limits.maxLength, limits.maxDisclosures, limits.maxDepth].every(positiveInteger))
    throw new PresentationError('limits must be positive integers');
  const typs = options.acceptedTypHeaders ?? [SD_JWT_VC_TYP];
  if (
    !Array.isArray(typs) ||
    typs.length === 0 ||
    !typs.every((t) => typeof t === 'string' && t !== '')
  )
    throw new PresentationError('acceptedTypHeaders must be non-empty strings');
  return { issuerAlgs, skew, maxKeyBindingAge, limits, typs };
}

/** verifyPresentation() with the RSA arithmetic passed in (the entries choose it). */
export async function verifyPresentationWith(
  input: VerifyPresentationInput,
  rs256: Rs256Verify,
): Promise<PresentationVerificationResult> {
  const settings = settingsOf(input);
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const token = input.presentation;

  // Beyond a limit (or no text at all): malformed_presentation before anything is decoded or checked
  if (
    typeof token !== 'string' ||
    token === '' ||
    !presentationWithinLimits(token, settings.limits)
  )
    return {
      valid: false,
      checks: {
        issuer_signature: check('issuer_signature', { algorithm: 'malformed_presentation' }),
        credential_integrity: check('credential_integrity', { format: 'malformed_presentation' }),
        holder_binding: notChecked('holder_binding'),
      },
    };

  const parsed = readUnverifiedPresentation(token);
  let signature: PresentationCheck<'issuer_signature'>;
  try {
    signature = await issuerSignature(token, parsed, input.resolveIssuerKey, now, settings, rs256);
  } catch {
    signature = internalErrorCheck('issuer_signature'); // never the error's message: it could quote the token
  }
  let integrity: ReturnType<typeof credentialIntegrity>;
  try {
    integrity = credentialIntegrity(parsed, now, settings);
  } catch {
    /* v8 ignore next -- processDisclosures() reports, it does not throw, for anything a sender can make */
    integrity = { check: internalErrorCheck('credential_integrity') };
  }
  let binding: ReturnType<typeof holderBinding>;
  try {
    binding = holderBinding(token, input, now, settings);
  } catch {
    binding = { check: internalErrorCheck('holder_binding') }; // e.g. an empty expected nonce or audience
  }

  const result: PresentationVerificationResult = {
    valid:
      signature.status === 'passed' &&
      integrity.check.status === 'passed' &&
      binding.check.status === 'passed',
    checks: {
      issuer_signature: signature,
      credential_integrity: integrity.check,
      holder_binding: binding.check,
    },
  };
  // Only what the issuer signed AND what passed integrity is ever handed out
  if (signature.status === 'passed') {
    const { header, payload } = parsed!;
    result.issuer = { iss: payload.iss as string, kid: header.kid as string };
  }
  if (signature.status === 'passed' && integrity.check.status === 'passed') {
    const { payload } = parsed!;
    result.vct = payload.vct as string;
    result.disclosedClaims = integrity.disclosed!;
    if (payload.status !== undefined) result.statusReference = payload.status;
    if (binding.thumbprint !== undefined) result.holderKeyThumbprint = binding.thumbprint;
  }
  return result;
}

/**
 * THE check of one presentation (see the top of this file). The RSA arithmetic is pure JavaScript here (the wallet,
 * React Native); `@univault/crypto-core/node` exports the same function with OpenSSL, as it does for verifySdJwt().
 */
export function verifyPresentation(
  input: VerifyPresentationInput,
): Promise<PresentationVerificationResult> {
  return verifyPresentationWith(input, (jwk, data, signature) =>
    verifyRs256(jwk as { kty: string; n: string; e: string }, data, signature),
  );
}
