/**
 * verifyPresentation(): THE check of a wallet's answer to a verification request (OpenID4VP 1.0 with DCQL, SD-JWT VC,
 * RFC 9901). docs/verification/presentation-verification.md describes every check, sub-check and reason code.
 *
 * Five checks, in this order, each `passed`, `failed` or `not_checked` with one reason code from REASON_CODES:
 *   1 issuer_signature      RS256 on the allow-list and no `crit`, `iss` = a UniVault issuer (the `issuers` view), its
 *                           RSA key by kid (active, or retired after iat; never a compromised one), the signature
 *                           (crypto-core verifySdJwt)
 *   2 credential_integrity  well-formed, `typ` dc+sd-jwt, RFC 9901 disclosure processing (crypto-core
 *                           processDisclosures: nested and array elements, each referenced once, salts of 16+), no
 *                           envelope claim disclosed, `vct`, iat / nbf / exp with 60 s of clock skew
 *   3 holder_binding        the key-binding JWT (crypto-core verifyKeyBinding): typ kb+jwt, signed by cnf.jwk, aud =
 *                           the session's client_id, nonce = the session's, iat 5 min old at most, sd_hash
 *   4 revocation_status     the credential's status, looked up inside the backend (no request, no record, no log),
 *                           checked at most the effective limit ago (STATUS_MAX_AGE_SECONDS, or the template's
 *                           stricter maxStatusAgeSeconds: Decisions 057, 060), not dated in the future; the evidence
 *                           (result, source, checkedAt, age, limit) is returned for the stored result (Decision 061)
 *   5 policy                the session's template: type, accepted issuer, one presentation, every required claim,
 *                           NO claim beyond the template (= one of its claim sets, Decision 047), expected values
 *
 * Rules:
 * - If 1 or 2 fails, the claims are not trusted: 5 is not_checked. 3 and 4 still run where their input can be read.
 * - Fail closed: an exception inside a check fails that check with `internal_error`.
 * - computeOutcome(): accepted ONLY if all five passed.
 * - Pure apart from the lookups passed in (deps). Nothing here logs; the result holds codes and, for an accepted
 *   answer only, the template's claims. Never a part of a token.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  effectiveStatusMaxAge,
  type VerificationTemplate,
} from '@univault/claims-validation/templates';
import {
  base64UrlToBytes,
  ISSUER_KEY_ALG,
  processDisclosures,
  SD_JWT_VC_TYP,
  verifyKeyBinding,
  verifySdJwt,
  type IssuerPublicJwk,
  type KeyBindingErrorCode,
  type ProcessDisclosureErrorCode,
} from '@univault/crypto-core/node';
import { issuerIdentifier } from '../lib/issuer-identifier.js';
import { hashBase64Url } from './dpop-proof.js';

export const CHECK_IDS = [
  'issuer_signature',
  'credential_integrity',
  'holder_binding',
  'revocation_status',
  'policy',
] as const;
export type CheckId = (typeof CHECK_IDS)[number];
export type CheckStatus = 'passed' | 'failed' | 'not_checked';

/** The sub-checks of each check, in the order they are evaluated. */
export const SUB_CHECKS = {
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
  revocation_status: ['status', 'status_fresh'],
  policy: [
    'presentations',
    'credential_type',
    'accepted_issuer',
    'required_claims',
    'no_extra_claims',
    'claim_values',
  ],
} as const satisfies Record<CheckId, readonly string[]>;
type SubCheckId<C extends CheckId> = (typeof SUB_CHECKS)[C][number];

/**
 * THE reason codes (a fixed whitelist; docs/verification/presentation-verification.md §4). Each fits the CHECK of
 * outcome_reason_code (migration 0018) and of verification_results (migration 0019).
 */
export const REASON_CODES = [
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
  'credential_revoked',
  'credential_superseded',
  'credential_status_unknown',
  'status_unavailable',
  'status_stale',
  'too_many_presentations',
  'unexpected_query',
  'wrong_vct',
  'issuer_not_accepted',
  'missing_claim',
  'extra_claim',
  'claim_value_not_accepted',
  'internal_error',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export interface SubCheck {
  id: string;
  status: CheckStatus;
  reasonCode: ReasonCode | null;
}
export interface Check {
  id: CheckId;
  status: CheckStatus;
  /** The reason of the first failed sub-check (null unless failed). */
  reasonCode: ReasonCode | null;
  subChecks: SubCheck[];
}

export type PresentationOutcome = 'accepted' | 'rejected';

export interface PresentationVerification {
  outcome: PresentationOutcome;
  /** Always the five checks, in CHECK_IDS order. */
  checks: Check[];
  /** The template's claims and their values: only when accepted, else null. */
  disclosedClaims: Record<string, unknown> | null;
  /** vct, once the credential's signature and integrity were checked; else null. */
  credentialType: string | null;
  /** The UniVault issuer that `iss` names (whether or not its signature held); null for an unknown one. */
  issuerOrgId: string | null;
  /** The reason of the first failed check in CHECK_IDS order; null when accepted. */
  firstFailureCode: ReasonCode | null;
  /** What the revocation_status check saw (Decision 061); null when it did not run (no UniVault issuer named). */
  status: StatusEvidence | null;
}

/** What the session says the answer must match. */
export interface PresentationContext {
  template: VerificationTemplate;
  /** The full client_id of the request (verifier_attestation:…): the KB-JWT's aud. */
  clientId: string;
  /** Hash of the nonce of the request that was handed out last (only the hash is stored). */
  nonceHash: string | null;
  now: Date;
}

/** Credential status as the backend's status service answers it for one issuer. */
export type LookedUpStatus = 'valid' | 'expired' | 'revoked' | 'superseded' | 'unknown';
/**
 * Where a status came from (Decision 057): `live` = read from the issuer's records now (UniVault's own lookup);
 * `cached` = an earlier answer kept by the verifier; `signed_list` = a signed status statement or list.
 */
export type StatusSource = 'live' | 'cached' | 'signed_list';
export interface StatusLookup {
  status: LookedUpStatus;
  source: StatusSource;
  /** When the status was true: for `live` the lookup itself; for the others when it was read or signed. */
  checkedAt: Date;
  /**
   * When the issuer last changed the status (issued, revoked, replaced), if known. Informational only: never stored,
   * never compared (a near-unique value per credential: storing it would let a verifier link sessions of one holder).
   */
  statusUpdatedAt?: Date | null;
}

/**
 * The status as the revocation_status check concluded it (Decision 061; migration 0023's CHECK lists them): `active` =
 * valid and fresh; `stale` = valid but older than the limit; `unavailable` = no usable answer (the lookup failed, or
 * answered nothing known, or its checkedAt is no time or in the future beyond the skew); `unknown` = the issuer has no
 * status for it. Only `active` passes.
 */
export type StatusResult =
  'active' | 'revoked' | 'superseded' | 'expired' | 'unknown' | 'unavailable' | 'stale';

/** The status evidence kept with a result: the verifier's own clock and codes, never a credential id. */
export interface StatusEvidence {
  result: StatusResult;
  /** null when no lookup answered (failed, or not made for a jti that is no id). */
  source: StatusSource | null;
  checkedAt: Date | null;
  /** now − checkedAt in whole seconds, rounded up (0 when checkedAt is at or after now); null without checkedAt. */
  ageSeconds: number | null;
  /** The limit applied: min(STATUS_MAX_AGE_SECONDS, the template's maxStatusAgeSeconds). */
  maxAgeSeconds: number;
}

/** An issuer's published key with what decides whether it may still be trusted (Decision 058). */
export interface IssuerKeyRecord {
  jwk: IssuerPublicJwk;
  /** null while active; for a retired key, when it stopped signing. */
  activeUntil: Date | null;
  /** Marked compromised (`npm run keys:compromise`): never trusted again, whatever a credential's iat. */
  compromised: boolean;
}

/** The lookups (database, in the backend). Each may throw: that fails its check (fail closed). */
export interface PresentationDeps {
  publicBaseUrl: string;
  /** A UniVault issuer (the `issuers` view: organisations with can_issue) by id; null if there is none. */
  findIssuer: (issuerId: string) => Promise<{ id: string } | null>;
  /** A published key (active, retired or compromised) of that issuer by kid; null if there is none. */
  findIssuerKey: (issuerId: string, kid: string) => Promise<IssuerKeyRecord | null>;
  /** The credential's status, internally: nothing an issuer can see is written. */
  lookupStatus: (issuerId: string, credentialId: string, at: Date) => Promise<StatusLookup>;
  /**
   * STATUS_MAX_AGE_SECONDS: the platform's limit on how old a status may be (default 300). A template may only make it
   * stricter (maxStatusAgeSeconds, Decision 060).
   */
  statusMaxAgeSeconds?: number;
  /** How long the status lookup may take before it counts as failed (status_unavailable); default STATUS_LOOKUP_TIMEOUT_MS. */
  statusLookupTimeoutMs?: number;
}

/** Issuer signatures UniVault accepts (CLIENT_METADATA's sd-jwt_alg_values). */
export const ISSUER_ALG_ALLOW_LIST: readonly string[] = [ISSUER_KEY_ALG];
/**
 * Clock skew allowed on every time comparison (credential iat / nbf / exp, KB-JWT iat, a retired key's end, a status's
 * checkedAt): 60 s, as RFC 9901 §7.3 leaves to the verifier. Phones' clocks are a few seconds off; one minute is far below
 * every lifetime it is applied to (5 min KB-JWT, 5 min status, a year of credential).
 */
export const CLOCK_SKEW_SECONDS = 60;
/** How old a status may be (Decision 057; the config's STATUS_MAX_AGE_SECONDS); a template may make it stricter. */
export const STATUS_MAX_AGE_SECONDS = 300;
/**
 * How long the status lookup may take (Decision 061): a lookup that has not answered by then is status_unavailable, well
 * inside VERIFICATION_TIMEOUT_MS, so a slow status source is reported as what it is and not as internal_error.
 */
export const STATUS_LOOKUP_TIMEOUT_MS = 2_000;
/**
 * Claims SD-JWT VC (draft-ietf-oauth-sd-jwt-vc §3.2.2.2) forbids to disclose selectively: the verifier must read them from
 * the signed payload itself.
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
/** How old a key-binding JWT may be. */
export const KEY_BINDING_MAX_AGE_SECONDS = 300;
/** Of one query; the DCQL answer form (OpenID4VP 1.0 §8.1) allows several. */
export const MAX_PRESENTATIONS = 10;
/**
 * Limits of what a wallet may send (presentation-verification.md §2.1). Anything beyond one of them is
 * malformed_presentation before any signature is checked, so a large or deeply nested answer costs no more than reading
 * it once. The body itself is capped at 256 KB by the route (RESPONSE_BODY_LIMIT).
 */
/** Characters of the vp_token (a credential with a 40 KB photo is about 60 000). */
export const MAX_VP_TOKEN_LENGTH = 200_000;
/** Query ids in one vp_token (UniVault's queries have one). */
export const MAX_QUERIES = 5;
/** Disclosures of one presented credential (the largest schema has fewer than 25 claims). */
export const MAX_DISCLOSURES = 64;
/** Nesting of arrays and objects in the vp_token and in each decoded JWT part and disclosure. */
export const MAX_JSON_DEPTH = 16;
/** How long checking one answer may take before it fails closed (internal_error). */
export const VERIFICATION_TIMEOUT_MS = 5_000;

const QUERY_ID = /^[A-Za-z0-9_-]{1,64}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISSUER_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

// ---------------------------------------------------------------------------
// Outcome

/** THE outcome rule: accepted only if each of the five checks is there exactly once and passed. */
export function computeOutcome(
  checks: readonly Pick<Check, 'id' | 'status'>[],
): PresentationOutcome {
  const complete =
    checks.length === CHECK_IDS.length &&
    CHECK_IDS.every((id) => checks.filter((check) => check.id === id).length === 1);
  return complete && checks.every((check) => check.status === 'passed') ? 'accepted' : 'rejected';
}

/** The first failure in CHECK_IDS order. */
const firstFailure = (checks: readonly Check[]): ReasonCode | null =>
  checks.find((check) => check.status === 'failed')?.reasonCode ?? null;

// ---------------------------------------------------------------------------
// Building checks

type Outcome<C extends CheckId> = Partial<Record<SubCheckId<C>, CheckStatus | ReasonCode>>;

/** A check from its sub-checks: a ReasonCode = failed with it; missing = not_checked. */
function check<C extends CheckId>(id: C, results: Outcome<C>): Check {
  const subChecks: SubCheck[] = SUB_CHECKS[id].map((sub: SubCheckId<C>) => {
    const result = results[sub];
    if (result === undefined || result === 'not_checked')
      return { id: sub, status: 'not_checked', reasonCode: null };
    if (result === 'passed') return { id: sub, status: 'passed', reasonCode: null };
    /* v8 ignore next -- 'failed' always comes with a reason code */
    if (result === 'failed') return { id: sub, status: 'failed', reasonCode: 'internal_error' };
    return { id: sub, status: 'failed', reasonCode: result as ReasonCode };
  });
  const failed = subChecks.find((sub) => sub.status === 'failed');
  const status: CheckStatus = failed
    ? 'failed'
    : subChecks.every((sub) => sub.status === 'passed')
      ? 'passed'
      : 'not_checked';
  return { id, status, reasonCode: failed?.reasonCode ?? null, subChecks };
}

/** Sub-checks in order: those before `failedAt` passed, it failed with `reason`, the rest were not checked. */
function sequence<C extends CheckId>(id: C, failedAt: SubCheckId<C> | null, reason?: ReasonCode) {
  const results: Outcome<C> = {};
  for (const sub of SUB_CHECKS[id] as readonly SubCheckId<C>[]) {
    if (sub === failedAt) {
      results[sub] = reason!;
      break;
    }
    results[sub] = 'passed';
  }
  return check(id, results);
}

const notChecked = (id: CheckId): Check => check(id, {});
const internalError = (id: CheckId): Check =>
  check(id, { [SUB_CHECKS[id][0]]: 'internal_error' } as Outcome<typeof id>);

/** Fail closed: whatever a check throws fails it. */
async function guarded(id: CheckId, run: () => Promise<Check> | Check): Promise<Check> {
  try {
    return await run();
  } catch {
    return internalError(id); // never the error's message: it could quote the token
  }
}

/**
 * Several presentations: per check, the worst one counts (failed > not_checked > passed), with the reason of the first
 * one that failed.
 */
function merge(all: readonly Check[]): Check {
  const failed = all.find((c) => c.status === 'failed');
  if (failed) return failed;
  return all.find((c) => c.status === 'not_checked') ?? all[0]!;
}

// ---------------------------------------------------------------------------
// Reading (never trusted by itself)

interface Parsed {
  token: string;
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  disclosures: string[];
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

/** `<issuer JWT>~<disclosure>~…~<KB-JWT>`: its parts, or null. */
function parsePresentation(token: string): Parsed | null {
  const parts = token.split('~');
  if (parts.length < 2) return null;
  const segments = (parts[0] ?? '').split('.');
  if (segments.length !== 3 || !segments.every((s) => B64URL.test(s))) return null;
  const header = parseObject(segments[0]!);
  const payload = parseObject(segments[1]!);
  if (!header || !payload) return null;
  return { token, header, payload, disclosures: parts.slice(1, -1) };
}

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
const decodedWithinDepth = (part: string): boolean => {
  if (!B64URL.test(part)) return true;
  try {
    return jsonDepthWithin(new TextDecoder().decode(base64UrlToBytes(part)), MAX_JSON_DEPTH);
  } catch {
    return true; // not decodable: credential_integrity / issuer_signature refuse it
  }
};

/** One presentation within the limits: disclosures and the nesting of every decoded part. */
function presentationWithinLimits(token: string): boolean {
  const parts = token.split('~');
  if (parts.length - 2 > MAX_DISCLOSURES) return false;
  const jwtParts = (parts[0] ?? '').split('.').slice(0, 2);
  const kbParts = (parts[parts.length - 1] ?? '').split('.').slice(0, 2);
  return [...jwtParts, ...parts.slice(1, -1), ...kbParts].every(decodedWithinDepth);
}

/** The DCQL answer (OpenID4VP 1.0 §8.1): { <query id>: [<presentation>, …] }, or null (also beyond a limit). */
function parseVpToken(vpToken: string): Map<string, string[]> | null {
  if (vpToken.length > MAX_VP_TOKEN_LENGTH || !jsonDepthWithin(vpToken, MAX_JSON_DEPTH))
    return null;
  let value: unknown;
  try {
    value = JSON.parse(vpToken);
  } catch {
    return null; // the parser's message would quote the text
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.length > MAX_QUERIES) return null;
  const queries = new Map<string, string[]>();
  for (const [id, list] of entries) {
    if (!QUERY_ID.test(id) || !Array.isArray(list) || list.length === 0) return null;
    if (list.length > MAX_PRESENTATIONS) return null;
    if (!list.every((p): p is string => typeof p === 'string' && p.length > 0)) return null;
    if (!list.every(presentationWithinLimits)) return null;
    queries.set(id, list);
  }
  return queries;
}

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

// ---------------------------------------------------------------------------
// The checks of one presentation

/** What the disclosures made of the payload (credential_integrity passed). */
interface Disclosed {
  /** The payload with every disclosure in place (RFC 9901 §7.1). */
  claims: Record<string, unknown>;
  /** Top-level claims with at least one disclosure (also one nested inside them): what the holder chose to show. */
  roots: Set<string>;
}

interface Evaluated {
  checks: Record<Exclude<CheckId, 'policy'>, Check>;
  statusEvidence: StatusEvidence | null;
  parsed: Parsed | null;
  issuerId: string | null;
  disclosed: Disclosed | null;
}

async function issuerSignature(
  parsed: Parsed | null,
  deps: PresentationDeps,
  now: Date,
): Promise<{ check: Check; issuerId: string | null }> {
  let issuerId: string | null = null;
  const result = await guarded('issuer_signature', async () => {
    if (!parsed) return sequence('issuer_signature', 'algorithm', 'malformed_credential');
    const { header, payload, token } = parsed;
    // iss must be exactly the identifier of a UniVault issuer. Resolved first, so that the status can be asked for
    // even when the algorithm is refused (check 4 runs where its input can be read)
    const iss = payload.iss;
    const prefix = issuerIdentifier(deps.publicBaseUrl, '');
    const candidate =
      typeof iss === 'string' && iss.startsWith(prefix) ? iss.slice(prefix.length) : '';
    const issuer =
      ISSUER_ID.test(candidate) && issuerIdentifier(deps.publicBaseUrl, candidate) === iss
        ? await deps.findIssuer(candidate)
        : null;
    issuerId = issuer?.id ?? null;
    // RS256 only (Decision 056): `none`, HS*, ES*, PS* and anything else are refused before a key is looked at. A
    // `crit` header names extensions UniVault does not implement: RFC 7515 §4.1.11 requires refusing the JWS
    if (typeof header.alg !== 'string' || !ISSUER_ALG_ALLOW_LIST.includes(header.alg))
      return sequence('issuer_signature', 'algorithm', 'unsupported_algorithm');
    if (header.crit !== undefined)
      return sequence('issuer_signature', 'algorithm', 'unsupported_algorithm');
    if (!issuer) return sequence('issuer_signature', 'issuer', 'unknown_issuer');
    const key =
      typeof header.kid === 'string' && header.kid !== ''
        ? await deps.findIssuerKey(issuer.id, header.kid)
        : null;
    if (!key) return sequence('issuer_signature', 'issuer_key', 'unknown_issuer_key');
    if (key.compromised) return sequence('issuer_signature', 'issuer_key', 'issuer_key_revoked');
    // The algorithm is bound to the key type: an RS256 header with an EC or oct key (alg confusion) is refused, and so is a
    // key that names another algorithm
    const { jwk } = key;
    if (jwk.kty !== 'RSA' || (jwk.alg !== undefined && jwk.alg !== header.alg))
      return sequence('issuer_signature', 'issuer_key', 'unsupported_algorithm');
    // A retired key signed only until it was retired: a credential issued after that is refused (Decision 058). Its
    // earlier credentials stay valid; a stolen key is handled by marking it compromised, not by this window (a thief
    // chooses iat)
    if (key.activeUntil !== null) {
      const { iat } = payload;
      const until = Math.floor(key.activeUntil.getTime() / 1000) + CLOCK_SKEW_SECONDS;
      if (!isTime(iat) || iat > until)
        return sequence('issuer_signature', 'issuer_key', 'issuer_key_not_active');
    }
    const verified = await verifySdJwt(token, jwk, {
      currentDate: Math.floor(now.getTime() / 1000),
      clockSkewSeconds: CLOCK_SKEW_SECONDS,
    });
    const passed = (name: string) =>
      verified.checks.some((c) => c.name === name && c.status === 'pass');
    return passed('signature') && passed('key_id')
      ? sequence('issuer_signature', null)
      : sequence('issuer_signature', 'signature', 'invalid_signature');
  });
  return { check: result, issuerId };
}

/** processDisclosures() codes that mean "the same thing twice"; every other one is invalid_disclosure. */
const DUPLICATE_CODES: ReadonlySet<ProcessDisclosureErrorCode> = new Set([
  'DUPLICATE_DISCLOSURE',
  'DUPLICATE_DIGEST',
  'DUPLICATE_CLAIM_NAME',
  'CLAIM_NAME_CONFLICT',
]);

function credentialIntegrity(
  parsed: Parsed | null,
  now: Date,
): { check: Check; disclosed: Disclosed | null } {
  let disclosed: Disclosed | null = null;
  const run = (): Check => {
    if (!parsed) return sequence('credential_integrity', 'format', 'malformed_credential');
    const { header, payload, disclosures } = parsed;
    if (header.typ !== SD_JWT_VC_TYP)
      return sequence('credential_integrity', 'type', 'invalid_typ');
    // RFC 9901 §7.1 in full (Decision 059): nested and array-element disclosures, decoys, each disclosure referenced
    // exactly once, no digest twice, no reserved name, no plain claim disclosed again, salts of MIN_SALT_LENGTH or more
    const processed = processDisclosures(disclosures, payload);
    const error = processed.errors[0];
    if (error)
      return sequence(
        'credential_integrity',
        'disclosures',
        DUPLICATE_CODES.has(error.code) ? 'duplicate_disclosure' : 'invalid_disclosure',
      );
    if (
      processed.disclosures.some(
        (d) => d.path.length === 1 && NEVER_DISCLOSED_CLAIMS.includes(d.name!),
      )
    )
      return sequence('credential_integrity', 'disclosures', 'invalid_disclosure');
    if (typeof payload.vct !== 'string' || payload.vct === '')
      return sequence('credential_integrity', 'vct', 'missing_vct');
    const at = Math.floor(now.getTime() / 1000);
    const { iat, nbf, exp } = payload;
    if (!isTime(iat) || iat > at + CLOCK_SKEW_SECONDS)
      return sequence('credential_integrity', 'validity_period', 'invalid_issued_at');
    if (nbf !== undefined && (!isTime(nbf) || nbf > at + CLOCK_SKEW_SECONDS))
      return sequence('credential_integrity', 'validity_period', 'credential_not_yet_valid');
    if (exp !== undefined && (!isTime(exp) || at - CLOCK_SKEW_SECONDS >= exp))
      return sequence('credential_integrity', 'validity_period', 'credential_expired');
    disclosed = {
      claims: processed.claims,
      roots: new Set(processed.disclosures.map((d) => String(d.path[0]))),
    };
    return sequence('credential_integrity', null);
  };
  try {
    return { check: run(), disclosed };
  } catch {
    /* v8 ignore next -- crypto-core reports, it does not throw, for anything a wallet can send */
    return { check: internalError('credential_integrity'), disclosed: null };
  }
}

/** Where verifyKeyBinding() stopped: the sub-check and its reason. */
const KEY_BINDING_FAILURES: Record<
  KeyBindingErrorCode,
  [SubCheckId<'holder_binding'>, ReasonCode]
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

/** Constant time; a hash of something else never matches. */
const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function holderBinding(token: string, context: PresentationContext): Check {
  try {
    // Only the hash of the nonce is stored: the KB-JWT's own nonce is given as the expected one if (and only if) its
    // hash is the session's. verifyKeyBinding() then checks it after the signature, as any other nonce.
    const kbPayload = parseObject(token.slice(token.lastIndexOf('~') + 1).split('.')[1] ?? '');
    const candidate = kbPayload?.nonce;
    const expectedNonce =
      typeof candidate === 'string' &&
      candidate !== '' &&
      context.nonceHash !== null &&
      sameHash(hashBase64Url(candidate), context.nonceHash)
        ? candidate
        : randomBytes(32).toString('base64url'); // matches no nonce
    const result = verifyKeyBinding(token, {
      expectedAud: context.clientId,
      expectedNonce,
      now: Math.floor(context.now.getTime() / 1000),
      maxAgeSeconds: KEY_BINDING_MAX_AGE_SECONDS,
      clockSkewSeconds: CLOCK_SKEW_SECONDS,
    });
    if (result.valid) return sequence('holder_binding', null);
    const [at, reason] = KEY_BINDING_FAILURES[result.error];
    return sequence('holder_binding', at, reason);
  } catch {
    return internalError('holder_binding');
  }
}

const STATUS_REASONS: Record<Exclude<LookedUpStatus, 'valid'>, ReasonCode> = {
  revoked: 'credential_revoked',
  superseded: 'credential_superseded',
  expired: 'credential_expired',
  unknown: 'credential_status_unknown',
};
const STATUS_RESULTS: Record<Exclude<LookedUpStatus, 'valid'>, StatusResult> = {
  revoked: 'revoked',
  superseded: 'superseded',
  expired: 'expired',
  unknown: 'unknown',
};
const isKnownStatus = (status: unknown): status is LookedUpStatus =>
  status === 'valid' || (typeof status === 'string' && Object.hasOwn(STATUS_REASONS, status));
const SOURCES: readonly unknown[] = ['live', 'cached', 'signed_list'] satisfies StatusSource[];

interface StatusOutcome {
  check: Check;
  evidence: StatusEvidence | null;
}

/**
 * THE status rules (presentation-verification.md §3.4; Decisions 057, 060, 061). All fail closed; no setting softens
 * them, and there is no soft-fail mode: only a `valid` status that is fresh passes.
 *
 *   lookup threw / timed out, or answered no known status or source           → status_unavailable
 *   checkedAt no time, or more than CLOCK_SKEW_SECONDS ahead (clock problem)  → status_unavailable
 *   revoked / superseded / expired                                            → credential_revoked / _superseded / _expired
 *   no status record (unknown, never signed, another issuer's; jti no id)     → credential_status_unknown
 *   valid, now − checkedAt > maxAgeSeconds                                    → status_stale (sub-check status_fresh)
 *   valid, within the limit                                                   → passed
 *
 * The clock is checked before the status: an answer dated in the future cannot be trusted for anything. A revoked or
 * superseded status is final, so its age does not matter; only `valid` needs to be fresh. Every source is held to the
 * same age (a `live` lookup is seconds old at most).
 */
async function revocationStatus(
  parsed: Parsed | null,
  issuerId: string | null,
  deps: PresentationDeps,
  now: Date,
  maxAgeSeconds: number,
): Promise<StatusOutcome> {
  // Without an issuer there is nobody whose status could be asked
  if (!parsed || !issuerId) return { check: notChecked('revocation_status'), evidence: null };
  const failed = (
    reason: ReasonCode,
    result: StatusResult,
    seen: Pick<StatusEvidence, 'source' | 'checkedAt' | 'ageSeconds'> = {
      source: null,
      checkedAt: null,
      ageSeconds: null,
    },
    at: SubCheckId<'revocation_status'> = 'status',
  ): StatusOutcome => ({
    check: sequence('revocation_status', at, reason),
    evidence: { result, ...seen, maxAgeSeconds },
  });
  const { jti } = parsed.payload;
  if (typeof jti !== 'string' || !UUID.test(jti))
    return failed('credential_status_unknown', 'unknown');
  let lookup: StatusLookup;
  let timer: NodeJS.Timeout | undefined;
  try {
    lookup = await Promise.race([
      deps.lookupStatus(issuerId, jti, now),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('status lookup timed out')),
          deps.statusLookupTimeoutMs ?? STATUS_LOOKUP_TIMEOUT_MS,
        );
      }),
    ]);
  } catch {
    return failed('status_unavailable', 'unavailable');
  } finally {
    clearTimeout(timer);
  }
  const checkedAtMs = lookup?.checkedAt instanceof Date ? lookup.checkedAt.getTime() : Number.NaN;
  if (
    !isKnownStatus(lookup?.status) ||
    !SOURCES.includes(lookup.source) ||
    !Number.isFinite(checkedAtMs)
  )
    return failed('status_unavailable', 'unavailable');
  const ageMs = now.getTime() - checkedAtMs;
  const seen = {
    source: lookup.source,
    checkedAt: new Date(checkedAtMs),
    ageSeconds: ageMs > 0 ? Math.ceil(ageMs / 1000) : 0,
  };
  if (ageMs < -CLOCK_SKEW_SECONDS * 1000) return failed('status_unavailable', 'unavailable', seen);
  if (lookup.status !== 'valid')
    return failed(STATUS_REASONS[lookup.status], STATUS_RESULTS[lookup.status], seen);
  if (ageMs > maxAgeSeconds * 1000) return failed('status_stale', 'stale', seen, 'status_fresh');
  return {
    check: sequence('revocation_status', null),
    evidence: { result: 'active', ...seen, maxAgeSeconds },
  };
}

async function evaluate(
  token: string,
  context: PresentationContext,
  deps: PresentationDeps,
): Promise<Evaluated> {
  const parsed = parsePresentation(token);
  const { check: signature, issuerId } = await issuerSignature(parsed, deps, context.now);
  const { check: integrity, disclosed } = credentialIntegrity(parsed, context.now);
  const binding = holderBinding(token, context);
  const maxAgeSeconds = effectiveStatusMaxAge(
    deps.statusMaxAgeSeconds ?? STATUS_MAX_AGE_SECONDS,
    context.template,
  );
  let statusEvidence: StatusEvidence | null = null;
  const status = await guarded('revocation_status', async () => {
    const outcome = await revocationStatus(parsed, issuerId, deps, context.now, maxAgeSeconds);
    statusEvidence = outcome.evidence;
    return outcome.check;
  });
  // A check that threw (internal_error) had no usable status either: recorded as unavailable, never as active
  if (status.reasonCode === 'internal_error')
    statusEvidence = {
      result: 'unavailable',
      source: null,
      checkedAt: null,
      ageSeconds: null,
      maxAgeSeconds,
    };
  return {
    checks: {
      issuer_signature: signature,
      credential_integrity: integrity,
      holder_binding: binding,
      revocation_status: status,
    },
    statusEvidence,
    parsed,
    issuerId,
    disclosed,
  };
}

// ---------------------------------------------------------------------------
// Policy

function policyOf(
  queries: Map<string, string[]>,
  evaluated: readonly Evaluated[],
  template: VerificationTemplate,
): Check {
  const queryId = template.id; // toDcqlQuery(): one credential query, named after the template
  const results: Outcome<'policy'> = {};
  const unexpected = [...queries.keys()].some((id) => id !== queryId);
  // parseVpToken() lets no query go without a presentation: an answer without this template's query has another one
  results.presentations = unexpected
    ? 'unexpected_query'
    : queries.get(queryId)!.length > 1
      ? 'too_many_presentations'
      : 'passed';
  if (results.presentations !== 'passed') return check('policy', results);

  const [only] = evaluated;
  const payload = only!.parsed!.payload;
  results.credential_type = template.credentialTypes.includes(payload.vct as string)
    ? 'passed'
    : 'wrong_vct';
  if (results.credential_type !== 'passed') return check('policy', results);
  results.accepted_issuer =
    template.acceptedIssuers === 'any' || template.acceptedIssuers.includes(only!.issuerId!)
      ? 'passed'
      : 'issuer_not_accepted';
  if (results.accepted_issuer !== 'passed') return check('policy', results);

  const { claims, roots: names } = only!.disclosed!;
  const asked = new Set(template.attributes.map(({ path }) => path[0]));
  results.required_claims = template.attributes
    .filter((a) => a.required)
    .every(({ path }) => names.has(path[0]))
    ? 'passed'
    : 'missing_claim';
  if (results.required_claims !== 'passed') return check('policy', results);
  // Over-disclosure: more than was asked for is refused (the extra values are never kept)
  // Optional claims (Decision 047): with every required claim and nothing beyond the template, the presented claims
  // ARE one of the query's claim_sets: toDcqlQuery() lists every combination of optional claims, each once. So
  // "matches exactly one claim set" needs no sub-check and no reason code of its own (presentation-verification.md §3.5).
  results.no_extra_claims = [...names].every((name) => asked.has(name)) ? 'passed' : 'extra_claim';
  if (results.no_extra_claims !== 'passed') return check('policy', results);
  results.claim_values = template.attributes.every(
    ({ path, expected }) =>
      expected === undefined || !names.has(path[0]) || claims[path[0]] === expected,
  )
    ? 'passed'
    : 'claim_value_not_accepted';
  return check('policy', results);
}

// ---------------------------------------------------------------------------

/**
 * Checks a vp_token (the DCQL answer form: a JSON object of query ids, each with presentations) against the session.
 * Never throws: anything unexpected is a failed check.
 */
/** A rejection before any check could finish: the first check failed with `reason`, the others not checked. */
function rejectedBefore(
  first: Check,
  reason: ReasonCode,
  second: Check = notChecked('credential_integrity'),
): PresentationVerification {
  return {
    outcome: 'rejected',
    checks: [
      first,
      second,
      notChecked('holder_binding'),
      notChecked('revocation_status'),
      notChecked('policy'),
    ],
    disclosedClaims: null,
    credentialType: null,
    issuerOrgId: null,
    firstFailureCode: reason,
    status: null,
  };
}

/**
 * verifyPresentation() with a time limit (presentation-verification.md §2.2): when it has not finished after
 * `timeoutMs`, the answer is rejected with internal_error (fail closed) and the late result is ignored. A check cannot
 * be stopped half-way in JavaScript: the lookups it is waiting for still finish, and their result is dropped.
 */
export async function verifyPresentationWithin(
  vpToken: string,
  context: PresentationContext,
  deps: PresentationDeps,
  timeoutMs: number = VERIFICATION_TIMEOUT_MS,
): Promise<PresentationVerification> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<PresentationVerification>((resolve) => {
    timer = setTimeout(
      () => resolve(rejectedBefore(internalError('issuer_signature'), 'internal_error')),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([verifyPresentation(vpToken, context, deps), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyPresentation(
  vpToken: string,
  context: PresentationContext,
  deps: PresentationDeps,
): Promise<PresentationVerification> {
  const queries = parseVpToken(vpToken);
  if (!queries)
    return rejectedBefore(
      check('issuer_signature', { algorithm: 'malformed_presentation' }),
      'malformed_presentation',
      check('credential_integrity', { format: 'malformed_presentation' }),
    );
  const evaluated: Evaluated[] = [];
  for (const token of [...queries.values()].flat())
    evaluated.push(await evaluate(token, context, deps));

  const merged = (id: Exclude<CheckId, 'policy'>) => merge(evaluated.map((e) => e.checks[id]));
  const revocation = merged('revocation_status');
  const signature = merged('issuer_signature');
  const integrity = merged('credential_integrity');
  const trusted = signature.status === 'passed' && integrity.status === 'passed';
  const policy = trusted
    ? await guarded('policy', () => policyOf(queries, evaluated, context.template))
    : notChecked('policy'); // claims that are not trusted are not compared with anything
  const checks = [signature, integrity, merged('holder_binding'), revocation, policy];
  const outcome = computeOutcome(checks);
  const [first] = evaluated;
  const disclosedClaims =
    outcome === 'accepted'
      ? Object.fromEntries(
          context.template.attributes.flatMap(({ path }) =>
            first!.disclosed!.roots.has(path[0])
              ? [[path[0], first!.disclosed!.claims[path[0]]]]
              : [],
          ),
        )
      : null;
  return {
    outcome,
    checks,
    disclosedClaims,
    credentialType: trusted ? (first!.parsed!.payload.vct as string) : null,
    issuerOrgId: first?.issuerId ?? null,
    firstFailureCode: outcome === 'accepted' ? null : (firstFailure(checks) ?? 'internal_error'),
    // the evidence of the presentation whose status check is the one that counts (the worst, merge())
    status:
      evaluated.find((e) => e.checks.revocation_status === revocation)?.statusEvidence ?? null,
  };
}
