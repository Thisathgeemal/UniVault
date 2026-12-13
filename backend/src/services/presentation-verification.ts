/**
 * verifyPresentationForSession(): THE check of a wallet's answer to a verification request (OpenID4VP 1.0 with DCQL,
 * SD-JWT VC, RFC 9901). docs/verification/presentation-verification.md describes every check, sub-check and reason code.
 *
 * Two layers (Decision 066): checks 1–3 are crypto-core's verifyPresentation() (pure: the presentation, a key resolver,
 * the expected nonce and audience); this file adds the platform's part: the vp_token, the 5 s time limit, WHICH issuers
 * and keys are trusted (the resolver: the `issuers` view, key windows and compromise), the status, the template.
 *
 * Five checks, in this order, each `passed`, `failed` or `not_checked` with one reason code from REASON_CODES:
 *   1 issuer_signature      crypto-core: RS256 on the allow-list and no `crit`, the key the resolver gives for `iss` and
 *                           kid (here: a UniVault issuer, its RSA key active or retired after iat, never a compromised
 *                           one), the signature
 *   2 credential_integrity  crypto-core: well-formed, `typ` dc+sd-jwt, RFC 9901 disclosure processing (nested and array
 *                           elements, each referenced once, salts of 16+), no envelope claim disclosed, `vct`, iat / nbf /
 *                           exp with 60 s of clock skew
 *   3 holder_binding        crypto-core: the key-binding JWT, typ kb+jwt, signed by cnf.jwk, aud = the session's
 *                           client_id, nonce = the session's, iat 5 min old at most, sd_hash; then the platform's
 *                           sub-check holder_key_active: cnf.jwk was not deactivated by the issuer's recovery case
 *                           (Decision 086; holder_key_deactivated)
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
  computeEcJwkThumbprint,
  ISSUER_KEY_ALG,
  jsonDepthWithin,
  NEVER_DISCLOSED_CLAIMS,
  presentationWithinLimits,
  PRESENTATION_SUB_CHECKS,
  readUnverifiedPresentation,
  UNKNOWN_ISSUER,
  verifyPresentation,
  type IssuerKeyResolver,
  type IssuerPublicJwk,
  type PresentationLimits,
  type PresentationVerificationResult,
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
  // the first three are crypto-core's verifyPresentation() (Decision 066)
  ...PRESENTATION_SUB_CHECKS,
  // + the platform's own sub-check: the issuer did not deactivate the holder key (Decision 086). crypto-core stays pure:
  // which keys were deactivated is a fact of the platform, like which issuer keys are trusted
  holder_binding: [...PRESENTATION_SUB_CHECKS.holder_binding, 'holder_key_active'],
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
  'holder_key_deactivated',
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
// crypto-core's PRESENTATION_REASON_CODES are some of these, with the same meaning: its checks are assigned to Check
// below, so a code of its own would not compile.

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
  /**
   * `<issuer id>|<jti>` of the presented credential, ONLY when its issuer signature and integrity passed (Decision 071):
   * the input of the credential activity hash (credential-activity.ts). IN MEMORY ONLY: never stored, logged, returned
   * or put into an event (recordResult() and the event builder never read it). Absent otherwise. A NON-ENUMERABLE
   * property: JSON.stringify, spreads, Object.keys and equality checks never see it, so the credential id cannot leave
   * by serialising the result.
   */
  readonly credentialRef?: string;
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
   * Whether the ISSUER deactivated this holder key (RFC 7638 thumbprint of cnf.jwk) in a recovery case (Decision 086).
   * Asked only after holder_binding passed; throwing fails the check (internal_error). Absent: no key is deactivated
   * (unit tests of other checks); the service always passes it.
   */
  isHolderKeyDeactivated?: (issuerId: string, thumbprint: string) => Promise<boolean>;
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
export { NEVER_DISCLOSED_CLAIMS };
/** The depth rule of the limits: crypto-core's (also for the vp_token itself). */
export { jsonDepthWithin };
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
/** The limits crypto-core applies to each presentation (a presentation is never longer than its vp_token). */
const PRESENTATION_LIMITS: PresentationLimits = {
  maxLength: MAX_VP_TOKEN_LENGTH,
  maxDisclosures: MAX_DISCLOSURES,
  maxDepth: MAX_JSON_DEPTH,
};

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
    // one presentation beyond a limit makes the whole answer malformed, before any check (crypto-core's rule)
    if (!list.every((p) => presentationWithinLimits(p, PRESENTATION_LIMITS))) return null;
    queries.set(id, list);
  }
  return queries;
}

// ---------------------------------------------------------------------------
// The checks of one presentation

interface Evaluated {
  checks: Record<Exclude<CheckId, 'policy'>, Check>;
  statusEvidence: StatusEvidence | null;
  /** crypto-core's result: vct and disclosedClaims only for a trusted credential. */
  crypto: PresentationVerificationResult | null;
  issuerId: string | null;
  /** `<issuer id>|<jti>` when this presentation's signature and integrity passed and its jti is an id (Decision 071). */
  credentialRef: string | null;
}

/**
 * The UniVault issuer `iss` names (the `issuers` view), read from the UNVERIFIED payload: the status of its `jti` is
 * asked for even when the signature fails (check 4 runs where its input can be read). Its key is trusted only through
 * the resolver below, and only for that issuer.
 */
async function issuerNamed(
  payload: Record<string, unknown> | undefined,
  deps: PresentationDeps,
): Promise<{ id: string } | null> {
  if (!payload) return null;
  const iss = payload.iss;
  const prefix = issuerIdentifier(deps.publicBaseUrl, '');
  const candidate =
    typeof iss === 'string' && iss.startsWith(prefix) ? iss.slice(prefix.length) : '';
  return ISSUER_ID.test(candidate) && issuerIdentifier(deps.publicBaseUrl, candidate) === iss
    ? await deps.findIssuer(candidate)
    : null;
}

/**
 * The resolver crypto-core asks for the issuer's key (Decision 058): an `iss` that is no UniVault issuer is unknown; a
 * key by kid, active or retired (validUntil = retired_at: a credential issued after it is refused), a compromised one
 * revoked whatever the iat.
 */
const resolverFor =
  (issuer: { id: string } | null, deps: PresentationDeps): IssuerKeyResolver =>
  async (_iss, kid) => {
    if (!issuer) return UNKNOWN_ISSUER;
    if (kid === null) return null;
    const key = await deps.findIssuerKey(issuer.id, kid);
    if (!key) return null;
    return {
      publicJwk: key.jwk as unknown as Record<string, unknown>,
      revoked: key.compromised,
      ...(key.activeUntil !== null
        ? { validUntil: Math.floor(key.activeUntil.getTime() / 1000) }
        : {}),
    };
  };

/** Constant time; a hash of something else never matches. */
const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Only the hash of the nonce is stored: the KB-JWT's own nonce is the expected one if (and only if) its hash is the
 * session's. crypto-core then checks it after the signature, as any other nonce.
 */
function expectedNonceOf(token: string, context: PresentationContext): string {
  const kbPayload = parseObject(token.slice(token.lastIndexOf('~') + 1).split('.')[1] ?? '');
  const candidate = kbPayload?.nonce;
  return typeof candidate === 'string' &&
    candidate !== '' &&
    context.nonceHash !== null &&
    sameHash(hashBase64Url(candidate), context.nonceHash)
    ? candidate
    : randomBytes(32).toString('base64url'); // matches no nonce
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
  payload: Record<string, unknown> | undefined,
  issuerId: string | null,
  deps: PresentationDeps,
  now: Date,
  maxAgeSeconds: number,
): Promise<StatusOutcome> {
  // Without an issuer there is nobody whose status could be asked
  if (!payload || !issuerId) return { check: notChecked('revocation_status'), evidence: null };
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
  const { jti } = payload;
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

/**
 * holder_binding with the platform's sub-check holder_key_active appended (Decision 086). Asked ONLY when crypto-core's
 * holder binding passed (the KB-JWT was signed with cnf.jwk) and the issuer did not revoke or replace the credential
 * (`ask`); otherwise not_checked: the check keeps crypto-core's verdict, and a revoked credential fails with
 * credential_revoked alone, so a verifier never learns that a device was reported lost (Decision 087). A key deactivated by the issuer `iss` names fails it with
 * holder_key_deactivated; without a UniVault issuer no deactivation can exist (passed); a lookup that throws fails it
 * with internal_error (fail closed).
 */
async function keyActive(
  binding: Check,
  ask: boolean,
  payload: Record<string, unknown> | undefined,
  issuerId: string | null,
  deps: PresentationDeps,
): Promise<Check> {
  const results = Object.fromEntries(
    binding.subChecks.map((sub) => [sub.id, sub.status === 'failed' ? sub.reasonCode : sub.status]),
  ) as Outcome<'holder_binding'>;
  if (binding.status === 'passed' && ask) {
    if (issuerId === null) {
      results.holder_key_active = 'passed';
    } else {
      try {
        const jwk = (payload?.cnf as { jwk?: unknown } | undefined)?.jwk;
        const thumbprint = computeEcJwkThumbprint(
          jwk as Parameters<typeof computeEcJwkThumbprint>[0],
        );
        const deactivated = (await deps.isHolderKeyDeactivated?.(issuerId, thumbprint)) ?? false;
        results.holder_key_active = deactivated ? 'holder_key_deactivated' : 'passed';
      } catch {
        results.holder_key_active = 'internal_error';
      }
    }
  }
  return check('holder_binding', results);
}

async function evaluate(
  token: string,
  context: PresentationContext,
  deps: PresentationDeps,
): Promise<Evaluated> {
  const payload = readUnverifiedPresentation(token)?.payload;
  // B: which issuer `iss` names. A lookup that throws fails issuer_signature (fail closed), with no issuer for the status
  let issuer: { id: string } | null = null;
  let issuerLookupFailed = false;
  try {
    issuer = await issuerNamed(payload, deps);
  } catch {
    issuerLookupFailed = true;
  }
  const issuerId = issuer?.id ?? null;
  // A: the cryptographic checks (crypto-core), with this platform's trust in issuer keys
  let crypto: PresentationVerificationResult | null = null;
  let signature: Check, integrity: Check, binding: Check;
  try {
    crypto = await verifyPresentation({
      presentation: token,
      resolveIssuerKey: resolverFor(issuer, deps),
      expectedNonce: expectedNonceOf(token, context),
      expectedAudience: context.clientId,
      now: Math.floor(context.now.getTime() / 1000),
      options: {
        allowedIssuerAlgs: ISSUER_ALG_ALLOW_LIST,
        clockSkewSeconds: CLOCK_SKEW_SECONDS,
        maxKeyBindingAgeSeconds: KEY_BINDING_MAX_AGE_SECONDS,
        limits: PRESENTATION_LIMITS,
      },
    });
    ({
      issuer_signature: signature,
      credential_integrity: integrity,
      holder_binding: binding,
    } = crypto.checks);
  } catch {
    // crypto-core throws only for a caller's mistake, never for a presentation: fail closed all the same
    crypto = null;
    signature = internalError('issuer_signature');
    integrity = internalError('credential_integrity');
    binding = internalError('holder_binding');
  }
  if (issuerLookupFailed) signature = internalError('issuer_signature');
  // B: the status
  const maxAgeSeconds = effectiveStatusMaxAge(
    deps.statusMaxAgeSeconds ?? STATUS_MAX_AGE_SECONDS,
    context.template,
  );
  let statusEvidence: StatusEvidence | null = null;
  const status = await guarded('revocation_status', async () => {
    const outcome = await revocationStatus(payload, issuerId, deps, context.now, maxAgeSeconds);
    statusEvidence = outcome.evidence;
    return outcome.check;
  });
  // B: the holder key is still active (Decision 086), not asked about a credential the issuer revoked or replaced: a
  // recovered credential is revoked, and a verifier sees credential_revoked, never why (Decision 087)
  const statusFinal =
    status.reasonCode === 'credential_revoked' || status.reasonCode === 'credential_superseded';
  binding = await keyActive(binding, !statusFinal, payload, issuerId, deps);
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
    crypto,
    issuerId,
    credentialRef:
      issuerId &&
      signature.status === 'passed' &&
      integrity.status === 'passed' &&
      typeof payload?.jti === 'string' &&
      UUID.test(payload.jti)
        ? `${issuerId}|${payload.jti}` // credential-activity.ts credentialRefOf()
        : null,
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
  // policy runs only for a trusted credential: crypto-core gave vct and the disclosed claims
  const { vct, disclosedClaims: claims } = only!
    .crypto! as Required<PresentationVerificationResult>;
  results.credential_type = template.credentialTypes.includes(vct) ? 'passed' : 'wrong_vct';
  if (results.credential_type !== 'passed') return check('policy', results);
  results.accepted_issuer =
    template.acceptedIssuers === 'any' || template.acceptedIssuers.includes(only!.issuerId!)
      ? 'passed'
      : 'issuer_not_accepted';
  if (results.accepted_issuer !== 'passed') return check('policy', results);

  const names = new Set(Object.keys(claims));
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
 * THE check of a session's answer, with a time limit (presentation-verification.md §2.2): when it has not finished
 * after `timeoutMs`, the answer is rejected with internal_error (fail closed) and the late result is ignored. A check
 * cannot be stopped half-way in JavaScript: the lookups it is waiting for still finish, and their result is dropped.
 * Never throws: anything unexpected is a failed check.
 */
export async function verifyPresentationForSession(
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
    return await Promise.race([checkAnswer(vpToken, context, deps), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The answer's checks, without the time limit. */
async function checkAnswer(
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
            Object.hasOwn(first!.crypto!.disclosedClaims!, path[0])
              ? [[path[0], first!.crypto!.disclosedClaims![path[0]]]]
              : [],
          ),
        )
      : null;
  const result: PresentationVerification = {
    outcome,
    checks,
    disclosedClaims,
    credentialType: trusted ? first!.crypto!.vct! : null,
    issuerOrgId: first?.issuerId ?? null,
    firstFailureCode: outcome === 'accepted' ? null : (firstFailure(checks) ?? 'internal_error'),
    // the evidence of the presentation whose status check is the one that counts (the worst, merge())
    status:
      evaluated.find((e) => e.checks.revocation_status === revocation)?.statusEvidence ?? null,
  };
  if (trusted && first!.credentialRef)
    Object.defineProperty(result, 'credentialRef', {
      value: first!.credentialRef,
      enumerable: false,
    });
  return result;
}
