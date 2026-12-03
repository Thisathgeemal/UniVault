/**
 * verifyPresentation(): THE check of a wallet's answer to a verification request (OpenID4VP 1.0 with DCQL, SD-JWT VC,
 * RFC 9901). docs/verification/presentation-verification.md describes every check, sub-check and reason code.
 *
 * Five checks, in this order, each `passed`, `failed` or `not_checked` with one reason code from REASON_CODES:
 *   1 issuer_signature      RS256 on the allow-list, `iss` = a UniVault issuer (the `issuers` view), its key by kid,
 *                           the signature (crypto-core verifySdJwt)
 *   2 credential_integrity  well-formed, `typ` dc+sd-jwt, every disclosure in `_sd` and none twice (crypto-core
 *                           validateDisclosures), `vct`, iat / nbf / exp with 60 s of clock skew
 *   3 holder_binding        the key-binding JWT (crypto-core verifyKeyBinding): typ kb+jwt, signed by cnf.jwk, aud =
 *                           the session's client_id, nonce = the session's, iat 5 min old at most, sd_hash
 *   4 revocation_status     the credential's status, looked up inside the backend (no request, no record, no log)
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
import type { VerificationTemplate } from '@univault/claims-validation/templates';
import {
  base64UrlToBytes,
  ISSUER_KEY_ALG,
  SD_JWT_VC_TYP,
  validateDisclosures,
  verifyKeyBinding,
  verifySdJwt,
  type DecodedDisclosure,
  type IssuerPublicJwk,
  type KeyBindingErrorCode,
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
  revocation_status: ['status'],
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

/** The lookups (database, in the backend). Each may throw: that fails its check (fail closed). */
export interface PresentationDeps {
  publicBaseUrl: string;
  /** A UniVault issuer (the `issuers` view: organisations with can_issue) by id; null if there is none. */
  findIssuer: (issuerId: string) => Promise<{ id: string } | null>;
  /** A published key (active or retired) of that issuer by kid; null if there is none. */
  findIssuerKey: (issuerId: string, kid: string) => Promise<IssuerPublicJwk | null>;
  /** The credential's status, internally: nothing an issuer can see is written. */
  lookupStatus: (issuerId: string, credentialId: string, at: Date) => Promise<LookedUpStatus>;
}

/** Issuer signatures UniVault accepts (CLIENT_METADATA's sd-jwt_alg_values). */
export const ISSUER_ALG_ALLOW_LIST: readonly string[] = [ISSUER_KEY_ALG];
export const CLOCK_SKEW_SECONDS = 60;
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

interface Evaluated {
  checks: Record<Exclude<CheckId, 'policy'>, Check>;
  parsed: Parsed | null;
  issuerId: string | null;
  disclosed: DecodedDisclosure[];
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
    if (typeof header.alg !== 'string' || !ISSUER_ALG_ALLOW_LIST.includes(header.alg))
      return sequence('issuer_signature', 'algorithm', 'unsupported_algorithm');
    if (!issuer) return sequence('issuer_signature', 'issuer', 'unknown_issuer');
    const jwk =
      typeof header.kid === 'string' ? await deps.findIssuerKey(issuer.id, header.kid) : null;
    if (!jwk) return sequence('issuer_signature', 'issuer_key', 'unknown_issuer_key');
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

function credentialIntegrity(
  parsed: Parsed | null,
  now: Date,
): { check: Check; disclosed: DecodedDisclosure[] } {
  let disclosed: DecodedDisclosure[] = [];
  const run = (): Check => {
    if (!parsed) return sequence('credential_integrity', 'format', 'malformed_credential');
    const { header, payload, disclosures } = parsed;
    if (header.typ !== SD_JWT_VC_TYP)
      return sequence('credential_integrity', 'type', 'invalid_typ');
    const validation = validateDisclosures(disclosures, payload);
    const error = validation.errors[0];
    if (error) {
      const duplicate =
        error.code === 'DUPLICATE_DISCLOSURE' || error.code === 'DUPLICATE_CLAIM_NAME';
      return sequence(
        'credential_integrity',
        'disclosures',
        duplicate ? 'duplicate_disclosure' : 'invalid_disclosure',
      );
    }
    // every digest of _sd at most once: two equal digests would let one disclosure count twice
    const sd = Array.isArray(payload._sd) ? payload._sd : [];
    if (new Set(sd).size !== sd.length)
      return sequence('credential_integrity', 'disclosures', 'duplicate_disclosure');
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
    disclosed = validation.disclosures;
    return sequence('credential_integrity', null);
  };
  try {
    return { check: run(), disclosed };
  } catch {
    /* v8 ignore next -- crypto-core reports, it does not throw, for anything a wallet can send */
    return { check: internalError('credential_integrity'), disclosed: [] };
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

async function revocationStatus(
  parsed: Parsed | null,
  issuerId: string | null,
  deps: PresentationDeps,
  now: Date,
): Promise<Check> {
  // Without an issuer there is nobody whose status could be asked
  if (!parsed || !issuerId) return notChecked('revocation_status');
  const { jti } = parsed.payload;
  if (typeof jti !== 'string' || !UUID.test(jti))
    return check('revocation_status', { status: 'credential_status_unknown' });
  let status: LookedUpStatus;
  try {
    status = await deps.lookupStatus(issuerId, jti, now);
  } catch {
    return check('revocation_status', { status: 'status_unavailable' });
  }
  return check('revocation_status', {
    // anything that is not a known status (a broken lookup) has no reason: not_checked, so never accepted
    status: status === 'valid' ? 'passed' : STATUS_REASONS[status],
  });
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
  const status = await guarded('revocation_status', () =>
    revocationStatus(parsed, issuerId, deps, context.now),
  );
  return {
    checks: {
      issuer_signature: signature,
      credential_integrity: integrity,
      holder_binding: binding,
      revocation_status: status,
    },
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

  const names = new Set(only!.disclosed.map((d) => d.name));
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
  const values = new Map(only!.disclosed.map((d) => [d.name, d.value]));
  results.claim_values = template.attributes.every(
    ({ path, expected }) =>
      expected === undefined || !values.has(path[0]) || values.get(path[0]) === expected,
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
  const signature = merged('issuer_signature');
  const integrity = merged('credential_integrity');
  const trusted = signature.status === 'passed' && integrity.status === 'passed';
  const policy = trusted
    ? await guarded('policy', () => policyOf(queries, evaluated, context.template))
    : notChecked('policy'); // claims that are not trusted are not compared with anything
  const checks = [
    signature,
    integrity,
    merged('holder_binding'),
    merged('revocation_status'),
    policy,
  ];
  const outcome = computeOutcome(checks);
  const [first] = evaluated;
  const disclosedClaims =
    outcome === 'accepted'
      ? Object.fromEntries(
          context.template.attributes.flatMap(({ path }) => {
            const disclosure = first!.disclosed.find((d) => d.name === path[0]);
            return disclosure ? [[path[0], disclosure.value]] : [];
          }),
        )
      : null;
  return {
    outcome,
    checks,
    disclosedClaims,
    credentialType: trusted ? (first!.parsed!.payload.vct as string) : null,
    issuerOrgId: first?.issuerId ?? null,
    firstFailureCode: outcome === 'accepted' ? null : (firstFailure(checks) ?? 'internal_error'),
  };
}
