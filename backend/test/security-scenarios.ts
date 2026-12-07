/**
 * Shared by the backend's presentation security suites (docs/testing/security-test-plan.md):
 * security-presentation-engine.test.ts (layer 2) and security-presentation-http.test.ts (layer 3).
 *
 * The attacks themselves are crypto-core's test/security-mutations.ts (one definition for all three layers); here are
 * the backend's verdicts: what a rejected result, a refused submission and the stored evidence must look like.
 */
import { asc, eq } from 'drizzle-orm';
import { expect } from 'vitest';
import { verificationEvents } from '../src/db/schema.js';
import {
  CHECK_IDS,
  type CheckStatus,
  type PresentationVerification,
  type ReasonCode,
} from '../src/services/presentation-verification.js';
import { failedReasonCodes } from '../src/services/verification-events.js';
import type { VerificationWorld } from './verification-world.js';

export * from '../../crypto-core/test/security-mutations.js';

export const P = 'passed' as const;
export const F = 'failed' as const;
export const N = 'not_checked' as const;

/** The first failure: check, sub-check, reason code. */
export type FirstFailure = [check: string, subCheck: string, reason: ReasonCode];

interface CheckLike {
  id: string;
  status: CheckStatus;
  reasonCode: string | null;
  subChecks: { id: string; status: CheckStatus; reasonCode: string | null }[];
}
const firstFailureOf = (checks: readonly CheckLike[]) => {
  const failed = checks.find((c) => c.status === 'failed');
  return failed
    ? [failed.id, failed.subChecks.find((s) => s.status === 'failed')?.id, failed.reasonCode]
    : null;
};

/**
 * LAYER 2 verdict of verifyPresentationForSession(): rejected, the exact first failure, all five statuses (CHECK_IDS
 * order), no claim to store, and the codes its `rejected` event carries (failedReasonCodes(), Decision 062) starting
 * with the session's reason.
 */
export function expectEngineRejected(
  result: PresentationVerification,
  first: FirstFailure,
  statuses: CheckStatus[],
) {
  expect(result.outcome).toBe('rejected');
  expect(firstFailureOf(result.checks)).toEqual(first);
  expect(result.firstFailureCode).toBe(first[2]);
  expect(result.checks.map((c) => c.id)).toEqual([...CHECK_IDS]);
  expect(result.checks.map((c) => c.status)).toEqual(statuses);
  expect(result.disclosedClaims).toBeNull(); // recordResult() stores claims of accepted results only
  expect(failedReasonCodes(result.checks)[0]).toBe(first[2]);
}

export const eventsOf = (world: VerificationWorld, sessionId: string) =>
  world.t.database.db
    .select()
    .from(verificationEvents)
    .where(eq(verificationEvents.sessionId, sessionId))
    .orderBy(asc(verificationEvents.chainSeq));

/** What the OpenID4VP response endpoint answers for a refused submission (one text for every refusal). */
export const NOT_AVAILABLE = {
  error: 'invalid_request',
  error_description: 'This request is not available',
};

/**
 * LAYER 3 verdict of a rejected presentation, through the real response endpoint: 200 `{ univault_outcome: 'rejected' }`
 * (never why, Decision 049), the session `rejected` with the reason, the stored result (outcome, first failure with
 * its sub-check, five statuses), NO disclosure row, and the `rejected` verification event with the reason first.
 */
export async function expectHttpRejected(
  world: VerificationWorld,
  sessionId: string,
  res: { status: number; body: unknown; text: string },
  first: FirstFailure,
  statuses: CheckStatus[],
) {
  expect([res.status, res.body]).toEqual([200, { univault_outcome: 'rejected' }]);
  expect(res.text).not.toContain(first[2]);
  expect(await world.sessionRow(sessionId)).toMatchObject({
    status: 'rejected',
    outcomeReasonCode: first[2],
  });
  const stored = (await world.resultRow(sessionId))!;
  expect(stored).toMatchObject({ outcome: 'rejected', firstFailureCode: first[2] });
  expect(firstFailureOf(stored.checks)).toEqual(first);
  expect(stored.checks.map((c) => c.status)).toEqual(statuses);
  expect(await world.disclosureRow(sessionId)).toBeUndefined();
  const event = (await eventsOf(world, sessionId)).at(-1)!;
  expect(event).toMatchObject({ eventType: 'rejected', outcome: 'rejected' });
  expect(event.reasonCodes[0]).toBe(first[2]);
  // every failed check's code, each once (recordEvent() keeps a code once)
  expect(event.reasonCodes).toEqual([...new Set(failedReasonCodes(stored.checks))]);
}

/** Everything a refused submission must leave as it was. */
export async function snapshotOf(world: VerificationWorld, sessionId: string) {
  return {
    session: await world.sessionRow(sessionId),
    result: await world.resultRow(sessionId),
    disclosure: await world.disclosureRow(sessionId),
    events: (await eventsOf(world, sessionId)).length,
  };
}

/**
 * LAYER 3 verdict of a refused submission: 400 with the one refusal text, the session, its result and its disclosures
 * as they were, and exactly one new event: `submission_refused` with the refusal code.
 */
export async function expectHttpRefused(
  world: VerificationWorld,
  sessionId: string,
  res: { status: number; body: unknown },
  before: Awaited<ReturnType<typeof snapshotOf>>,
  refusal: 'session_closed' | 'unknown_state',
) {
  expect([res.status, res.body]).toEqual([400, NOT_AVAILABLE]);
  const after = await snapshotOf(world, sessionId);
  expect(after.session).toEqual(before.session);
  expect(after.result).toEqual(before.result);
  expect(after.disclosure).toEqual(before.disclosure);
  const events = await eventsOf(world, sessionId);
  expect(events).toHaveLength(before.events + 1);
  expect(events.at(-1)).toMatchObject({
    eventType: 'submission_refused',
    outcome: 'refused',
    reasonCodes: [refusal],
  });
}
