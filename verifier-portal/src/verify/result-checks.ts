/**
 * The rules of the result page that are not drawing (verifier-portal.md §6.6): the five checks in their fixed order,
 * and when a result may be shown as Accepted (defence in depth against an inconsistent answer).
 */
import type { ResultCheck, StatusResult, VerificationResult } from '../api/results.js';
import { CHECK_IDS } from './reason-texts.js';

/** The five checks in the fixed order; one the payload lacks is "not checked". */
export function orderedChecks(checks: readonly ResultCheck[]): ResultCheck[] {
  return CHECK_IDS.map(
    (id) =>
      checks.find((c) => c.id === id) ?? {
        id,
        status: 'not_checked',
        reasonCode: null,
        subChecks: [],
      },
  );
}

/** Defence in depth: accepted only if the backend says so AND each of the five checks is there once and passed. */
export function isAccepted(result: Pick<VerificationResult, 'outcome' | 'checks'>): boolean {
  return (
    result.outcome === 'accepted' &&
    result.checks.length === CHECK_IDS.length &&
    CHECK_IDS.every((id) => {
      const matching = result.checks.filter((c) => c.id === id);
      return matching.length === 1 && matching[0]!.status === 'passed';
    })
  );
}

/** The reason codes that say what the status was (the first failure was the revocation check's). */
const STATUS_OF_REASON: Readonly<Record<string, StatusResult>> = {
  credential_revoked: 'revoked',
  credential_superseded: 'superseded',
  credential_status_unknown: 'unknown',
  status_unavailable: 'unavailable',
  status_stale: 'stale',
};

/**
 * The status at the time of verification, as far as the history's own data tell it (the history never carries the
 * status evidence: that is the result endpoint's, Decision 061): a verified session had an active, fresh status (every
 * check passed); a rejected one whose first failure was the status says which. Anything else (another check failed
 * first; `credential_expired` is also the integrity check's) is null: the result page has the details.
 */
export function statusAtOutcome(
  state: string,
  reasonCode: string | null | undefined,
): StatusResult | null {
  if (state === 'verified') return 'active';
  if (state === 'rejected' && reasonCode && Object.hasOwn(STATUS_OF_REASON, reasonCode))
    return STATUS_OF_REASON[reasonCode]!;
  return null;
}
