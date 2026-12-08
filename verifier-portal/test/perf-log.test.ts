/**
 * The portal's NFR-07 display log (src/verify/perf-log.ts, Decision 067): P6 on the server's clock, never negative, the
 * reference only, at most MAX_TIMINGS kept, printed once per entry.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearDisplayTimings,
  displayTimingOf,
  displayTimings,
  displayTimingsExport,
  MAX_TIMINGS,
  recordDisplayTiming,
} from '../src/verify/perf-log.js';

const ID = '1a2b3c4d-0000-4000-8000-000000000001';
const COMPLETED = '2026-12-08T10:00:00.000Z';
const completedMs = Date.parse(COMPLETED);

afterEach(() => {
  clearDisplayTimings();
  vi.restoreAllMocks();
});

describe('displayTimingOf()', () => {
  it('drawn 1.5 s after completed_at by the server clock: the browser clock 30 s behind does not count', () => {
    // the browser says 30 s earlier; the offset (+30 s) puts it right
    const timing = displayTimingOf(
      { sessionId: ID, state: 'verified', completedAt: COMPLETED, offsetMs: 30_000.4 },
      completedMs - 30_000 + 1500,
    );
    expect(timing).toEqual({
      reference: '1a2b3c4d',
      state: 'verified',
      completedAt: COMPLETED,
      displayedAt: '2026-12-08T10:00:01.500Z',
      p6Ms: 1500,
      offsetMs: 30_000,
    });
  });

  it('an offset error larger than the delay reads as 0; no completed_at or a bad one: nothing', () => {
    expect(
      displayTimingOf(
        { sessionId: ID, state: 'rejected', completedAt: COMPLETED, offsetMs: 0 },
        completedMs - 80,
      )!.p6Ms,
    ).toBe(0);
    for (const completedAt of [null, 'not a time'])
      expect(
        displayTimingOf({ sessionId: ID, state: 'expired', completedAt, offsetMs: 0 }, completedMs),
      ).toBeNull();
    expect(
      displayTimingOf(
        { sessionId: ID, state: 'expired', completedAt: COMPLETED, offsetMs: Number.NaN },
        completedMs,
      ),
    ).toBeNull();
  });
});

describe('recordDisplayTiming()', () => {
  it('keeps and prints each entry; the export is versioned; at most MAX_TIMINGS, the oldest dropped', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const first = recordDisplayTiming(
      { sessionId: ID, state: 'verified', completedAt: COMPLETED, offsetMs: 0 },
      completedMs + 900,
    );
    expect(first).toMatchObject({ p6Ms: 900 });
    expect(info).toHaveBeenCalledWith('[NFR-07] P6 1a2b3c4d verified: 900 ms');
    expect(JSON.parse(displayTimingsExport())).toEqual({
      kind: 'univault-nfr07-portal',
      version: 1,
      timings: [first],
    });
    expect(
      recordDisplayTiming(
        { sessionId: ID, state: 'verified', completedAt: null, offsetMs: 0 },
        completedMs,
      ),
    ).toBeNull();
    for (let i = 1; i <= MAX_TIMINGS; i += 1)
      recordDisplayTiming(
        { sessionId: ID, state: 'verified', completedAt: COMPLETED, offsetMs: 0 },
        completedMs + 1000 + i,
      );
    const kept = displayTimings();
    expect(kept).toHaveLength(MAX_TIMINGS);
    expect(kept[0]!.p6Ms).toBe(1001); // the first (900) dropped
    // a copy: changing it changes nothing kept
    kept.length = 0;
    expect(displayTimings()).toHaveLength(MAX_TIMINGS);
  });
});
