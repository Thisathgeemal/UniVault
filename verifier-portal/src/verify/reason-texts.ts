/**
 * THE words for the reason codes of a checked presentation (verifyPresentationForSession(), docs/verification/presentation-verification.md
 * §4): every code of the backend's REASON_CODES, grouped by the check it belongs to (a code that more than one check
 * uses is under the first of them), in English and Sinhala (`reasons.*` in the locales). Used by the result page, the
 * live screen and the history timeline, so one code reads the same everywhere. An unknown code gets the generic words.
 * A new backend code needs a line here and its words in both locales (test/reason-texts.test.ts fails otherwise).
 */
import type { TFunction } from 'i18next';

/** The five checks in their fixed order (the backend's CHECK_IDS). */
export const CHECK_IDS = [
  'issuer_signature',
  'credential_integrity',
  'holder_binding',
  'revocation_status',
  'policy',
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

/** The sub-checks of each check, in order (the backend's SUB_CHECKS). */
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
    'holder_key_active', // the platform's sub-check (Decision 086)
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
export type SubCheckId = (typeof SUB_CHECKS)[CheckId][number];

/** Every reason code, once, under its check; `any` = a check that threw (fail closed). */
export const REASON_GROUPS = {
  issuer_signature: [
    'malformed_presentation',
    'malformed_credential',
    'unsupported_algorithm',
    'unknown_issuer',
    'unknown_issuer_key',
    'issuer_key_revoked',
    'issuer_key_not_active',
    'invalid_signature',
  ],
  credential_integrity: [
    'invalid_typ',
    'invalid_disclosure',
    'duplicate_disclosure',
    'missing_vct',
    'credential_expired',
    'credential_not_yet_valid',
    'invalid_issued_at',
  ],
  holder_binding: [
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
  ],
  revocation_status: [
    'credential_revoked',
    'credential_superseded',
    'credential_status_unknown',
    'status_unavailable',
    'status_stale',
  ],
  policy: [
    'too_many_presentations',
    'unexpected_query',
    'wrong_vct',
    'issuer_not_accepted',
    'missing_claim',
    'extra_claim',
    'claim_value_not_accepted',
  ],
  any: ['internal_error'],
} as const;
export type ReasonGroup = keyof typeof REASON_GROUPS;
export type ReasonCode = (typeof REASON_GROUPS)[ReasonGroup][number];

const GROUP_OF = new Map<string, ReasonGroup>(
  (Object.entries(REASON_GROUPS) as [ReasonGroup, readonly string[]][]).flatMap(([group, codes]) =>
    codes.map((code) => [code, group] as const),
  ),
);
/** Every code the portal has words for (the backend's REASON_CODES; a test compares). */
export const REASON_CODES: readonly ReasonCode[] = [...GROUP_OF.keys()] as ReasonCode[];

/** The translation key of a code's words; `reasons.generic` for an unknown or missing code. */
export function reasonTextKey(code: string | null | undefined): string {
  const group = code ? GROUP_OF.get(code) : undefined;
  return group ? `reasons.${group}.${code}` : 'reasons.generic';
}

/** A code in plain words (the current language). */
export const reasonText = (t: TFunction, code: string | null | undefined): string =>
  t(reasonTextKey(code) as never);
