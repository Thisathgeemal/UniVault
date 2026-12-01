/** Server clock offset and the ticking clock of countdowns (both portals). */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { measureClockOffset, timed, useNow } from '../src/index.js';

const NOW = new Date('2026-12-02T08:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('the server clock', () => {
  it('is compared with the middle of the request', () => {
    const at = NOW.getTime();
    expect(measureClockOffset('2026-12-02T08:01:00.000Z', at - 1000, at + 1000)).toBe(60_000);
    expect(measureClockOffset('2026-12-02T07:59:00.000Z', at, at)).toBe(-60_000);
  });

  it('timed() measures around the call, and passes a failure on', async () => {
    const answer = { serverTime: '2026-12-02T08:00:10.000Z', x: 1 };
    const result = await timed(async () => {
      vi.setSystemTime(NOW.getTime() + 2000);
      return Promise.resolve(answer);
    });
    expect(result).toEqual({ value: answer, offsetMs: 9000 });
    await expect(timed(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
  });
});

describe('useNow', () => {
  it('ticks, and stops when it is not used any more', () => {
    const { result, unmount } = renderHook(() => useNow());
    expect(result.current).toBe(NOW.getTime());
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current).toBe(NOW.getTime() + 3000);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
