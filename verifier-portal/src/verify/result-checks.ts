/**
 * The rules of the result page that are not drawing (verifier-portal.md §6.6): the five checks in their fixed order,
 * and when a result may be shown as Accepted (defence in depth against an inconsistent answer).
 */
import type { ResultCheck, VerificationResult } from '../api/results.js';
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
