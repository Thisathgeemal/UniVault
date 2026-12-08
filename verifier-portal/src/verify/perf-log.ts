/**
 * The portal's NFR-07 display log (DEVELOPMENT ONLY, Decision 067; docs/testing/performance/nfr-07-measurement-plan.md):
 * P6 = how long after the server completed a session the live screen showed its final state.
 *
 *   p6Ms = displayedAt − completedAt, with displayedAt = Date.now() + the server clock offset the status poll measured
 *          (`measureClockOffset()`: half a round trip at most), so a wrong PC clock does not count. It contains up to one
 *          polling interval (STATUS_POLL_MS, 2 s, Decision 042).
 *
 * Recorded only when THIS screen saw the change from a running to a final state (not for a session opened after it ended).
 * Kept in memory only (at most MAX_TIMINGS; gone with the page), printed to the console and copied by the hidden "Copy
 * timings" button. An entry holds the 8-character reference (as shown on screen), the final state, the two instants, the
 * duration and the offset: never a claim, outcome reason, staff member or QR content.
 */
export interface DisplayTiming {
  /** The session id's first 8 characters (the reference the portal shows). */
  reference: string;
  state: string;
  /** The server's completed_at (ISO). */
  completedAt: string;
  /** When the final state was drawn, on the server's clock (ISO). */
  displayedAt: string;
  p6Ms: number;
  offsetMs: number;
}

export const MAX_TIMINGS = 200;
const timings: DisplayTiming[] = [];

/** The entry for a final state drawn now; null without a usable completed_at. */
export function displayTimingOf(
  input: { sessionId: string; state: string; completedAt: string | null; offsetMs: number },
  nowMs: number,
): DisplayTiming | null {
  const completed = input.completedAt === null ? Number.NaN : Date.parse(input.completedAt);
  if (!Number.isFinite(completed) || !Number.isFinite(input.offsetMs)) return null;
  const displayed = nowMs + input.offsetMs;
  return {
    reference: input.sessionId.slice(0, 8),
    state: input.state,
    completedAt: new Date(completed).toISOString(),
    displayedAt: new Date(displayed).toISOString(),
    // never negative: a clock offset error larger than the delay reads as 0
    p6Ms: Math.max(0, Math.round(displayed - completed)),
    offsetMs: Math.round(input.offsetMs),
  };
}

/** Records (dev only) and prints the entry; returns it, or null when nothing was recorded. */
export function recordDisplayTiming(
  input: Parameters<typeof displayTimingOf>[0],
  nowMs: number = Date.now(),
): DisplayTiming | null {
  if (!import.meta.env.DEV) return null;
  const timing = displayTimingOf(input, nowMs);
  if (!timing) return null;
  timings.push(timing);
  if (timings.length > MAX_TIMINGS) timings.splice(0, timings.length - MAX_TIMINGS);
  console.info(`[NFR-07] P6 ${timing.reference} ${timing.state}: ${timing.p6Ms} ms`);
  return timing;
}

export const displayTimings = (): DisplayTiming[] => [...timings];

/** What "Copy timings" copies (perf-results/portal/*.json for npm run perf:report). */
export const displayTimingsExport = (): string =>
  JSON.stringify({ kind: 'univault-nfr07-portal', version: 1, timings }, null, 2);

/** Tests only. */
export function clearDisplayTimings(): void {
  timings.length = 0;
}
