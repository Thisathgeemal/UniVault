/**
 * The activity check of a verification result (Decision 088): the result endpoint's `anomaly` (docs/ai/integration.md §7)
 * read into one of four states. It is ADVISORY (Decision 069): nothing here is ever read by the outcome, the checks or the
 * shared details, and a malformed payload never breaks the page (it is shown as "unavailable").
 *
 *   normal       scored, below the threshold
 *   suspicious   scored, at or above the threshold
 *   not_scored   a check was attempted without a score (the reason in words), or the payload could not be read
 *   not_checked  no anomaly at all: a result from before scoring was enabled (migration 0028)
 */
import { z } from 'zod';

const unit = z.number().min(0).max(1);
const scored = z.object({
  status: z.literal('scored'),
  label: z.enum(['normal', 'suspicious']),
  score: unit,
  threshold: unit,
  modelVersion: z.string().min(1).max(64).nullable(),
  reasons: z.array(z.string().max(64)).max(5).nullable().default([]),
});
const notScored = z.object({
  status: z.literal('not_scored'),
  notScoredReason: z.string().max(64).nullable(),
});

export type ActivityCheck =
  | {
      state: 'normal' | 'suspicious';
      score: number;
      threshold: number;
      modelVersion: string | null;
      reasons: readonly string[];
    }
  | { state: 'not_scored'; reason: string | null }
  | { state: 'not_checked' };
export type ActivityState = ActivityCheck['state'];

/** The Not Scored reasons the portal has words for (the backend's list, integration.md §3); others: generic words. */
export const NOT_SCORED_REASONS = [
  'timeout',
  'unavailable',
  'unauthorized',
  'server_error',
  'invalid_response',
  'invalid_request',
  'circuit_open',
  'disabled',
  'queue_full',
  'error',
] as const;

/** The result endpoint's `anomaly` (any shape) as an activity check. */
export function activityCheckOf(anomaly: unknown): ActivityCheck {
  if (anomaly === null || anomaly === undefined) return { state: 'not_checked' };
  const score = scored.safeParse(anomaly);
  if (score.success) {
    const { label, threshold, modelVersion, reasons } = score.data;
    // the label is the backend's score >= threshold: a payload that disagrees is not used
    if (score.data.score >= threshold !== (label === 'suspicious'))
      return { state: 'not_scored', reason: 'invalid_response' };
    return {
      state: label,
      score: score.data.score,
      threshold,
      modelVersion,
      reasons: reasons ?? [],
    };
  }
  const missing = notScored.safeParse(anomaly);
  if (missing.success) return { state: 'not_scored', reason: missing.data.notScoredReason };
  return { state: 'not_scored', reason: 'invalid_response' };
}

/** A score or threshold with two decimals: "0.81" (never a percentage). */
export const formatScore = (value: number): string => value.toFixed(2);

/** The translation key of a Not Scored reason. */
export const notScoredReasonKey = (reason: string | null): string =>
  reason && (NOT_SCORED_REASONS as readonly string[]).includes(reason)
    ? `activity.notScoredReasons.${reason}`
    : 'activity.notScoredReasons.generic';
