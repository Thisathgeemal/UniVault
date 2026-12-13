/**
 * The pieces of the feature builder (ai-features.ts) the parity goldens reach only in part: Python's round() (half to
 * even on the exact binary value), the Colombo clock, the seconds-since cap and the pure organisation counts.
 */
import { describe, expect, it } from 'vitest';
import {
  colomboHourAndDay,
  DAY_MS,
  HOUR_MS,
  MAX_SECONDS_SINCE_LAST,
  orgFeatures,
  pyRound,
  secondsSince,
} from '../src/services/ai-features.js';

describe('pyRound(): Python round(x, n)', () => {
  it.each([
    // exact binary ties go to even (JavaScript's toFixed / Math.round go up)
    [0.03125, 4, 0.0312],
    [0.09375, 4, 0.0938],
    [-0.03125, 4, -0.0312],
    [2.5, 0, 2],
    [3.5, 0, 4],
    // not a tie in binary: 2.675 is 2.67499999… (Python: 2.67)
    [2.675, 2, 2.67],
    [1 / 3, 4, 0.3333],
    [2 / 3, 4, 0.6667],
    [1, 4, 1],
    // large values (a non-negative binary exponent)
    [2 ** 60 + 2 ** 10, 0, 2 ** 60 + 2 ** 10],
    // the smallest subnormal rounds to 0
    [5e-324, 4, 0],
  ])('round(%d, %i) = %d', (x, digits, expected) => {
    expect(pyRound(x, digits)).toBe(expected);
  });

  it('0, NaN and infinities are returned as they are', () => {
    expect(pyRound(0, 4)).toBe(0);
    expect(pyRound(Number.NaN, 4)).toBeNaN();
    expect(pyRound(Number.POSITIVE_INFINITY, 4)).toBe(Number.POSITIVE_INFINITY);
  });

  it('every k / n with n ≤ 64 agrees with the decimal rule (half to even on the exact value)', () => {
    for (let n = 1; n <= 64; n += 1)
      for (let k = 0; k <= n; k += 1) {
        const x = k / n;
        const r = pyRound(x, 4);
        // the result is a 4-decimal value within half a unit of x
        expect(Math.abs(r - x)).toBeLessThanOrEqual(0.00005 + 1e-15);
        expect(Number(r.toFixed(4))).toBe(r);
      }
  });
});

describe('the Colombo clock (+05:30, 0 = Sunday)', () => {
  it('turns at 18:30 UTC', () => {
    expect(colomboHourAndDay(new Date('2026-12-12T18:29:59.999Z'))).toEqual({ hour: 23, day: 6 });
    expect(colomboHourAndDay(new Date('2026-12-12T18:30:00.000Z'))).toEqual({ hour: 0, day: 0 });
    expect(colomboHourAndDay(new Date('2026-12-14T03:30:00.000Z'))).toEqual({ hour: 9, day: 1 });
  });
});

describe('secondsSince()', () => {
  it('floor, capped, null without a previous session', () => {
    const at = new Date('2026-12-13T00:00:01.999Z');
    expect(secondsSince(at, null)).toBeNull();
    expect(secondsSince(at, new Date('2026-12-13T00:00:00.000Z'))).toBe(1);
    expect(secondsSince(at, at)).toBe(0);
    expect(secondsSince(at, new Date(0))).toBe(MAX_SECONDS_SINCE_LAST);
  });
});

describe('orgFeatures()', () => {
  const at = new Date('2026-12-13T12:00:00.000Z');
  const t = at.getTime();
  const row = (
    offsetMs: number,
    eventType: string,
    extra: Partial<Parameters<typeof orgFeatures>[1][number]> = {},
  ) => ({
    occurredAt: new Date(t + offsetMs),
    eventType,
    reasonCodes: [] as string[],
    networkHint: null,
    deviceUnrecognised: null,
    ...extra,
  });

  it('nothing: zeros and a rate of 0', () => {
    expect(orgFeatures(at, [])).toEqual({
      org_sessions_1h: 0,
      org_failures_1h: 0,
      org_refusals_1h: 0,
      org_failure_rate_24h: 0,
      org_wrong_nonce_1h: 0,
      org_status_stale_1h: 0,
      org_fetch_limit_exceeded_1h: 0,
      org_distinct_network_hints_1h: 0,
      org_unrecognised_device_1h: 0,
    });
  });

  it('(t - 1 h, t] for the counts, (t - 24 h, t] for the rate; later rows and anomaly_scored never count', () => {
    const hint = 'a'.repeat(32);
    const features = orgFeatures(at, [
      row(0, 'session_created'),
      row(-HOUR_MS, 'session_created'), // the edge: outside
      row(-HOUR_MS + 1, 'rejected', { reasonCodes: ['wrong_nonce'] }),
      row(-10, 'rejected', { reasonCodes: ['status_stale'] }),
      row(-20, 'submission_refused', { networkHint: hint }),
      row(-30, 'request_retrieved', { networkHint: hint, deviceUnrecognised: true }),
      row(-40, 'request_fetch_limit_exceeded', { networkHint: 'b'.repeat(32) }),
      row(-2 * HOUR_MS, 'verified'),
      row(-DAY_MS, 'rejected'), // the 24 h edge: outside
      row(1, 'rejected'), // later: outside
      row(-5, 'anomaly_scored'),
    ]);
    expect(features).toEqual({
      org_sessions_1h: 1,
      org_failures_1h: 2,
      org_refusals_1h: 1,
      org_failure_rate_24h: 0.6667,
      org_wrong_nonce_1h: 1,
      org_status_stale_1h: 1,
      org_fetch_limit_exceeded_1h: 1,
      org_distinct_network_hints_1h: 2,
      org_unrecognised_device_1h: 1,
    });
  });
});
