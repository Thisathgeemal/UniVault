/**
 * The scheduled purge of verification disclosures (Decision 054, disclosure-purge.ts): runs every interval with fake
 * timers, never two runs at once, a failure is logged by class and retried at the next interval, stop() ends the timer
 * and waits for a run in progress. The purge itself (expired rows go, live rows stay) is tested in verification-results.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db/client.js';
import { startDisclosurePurge } from '../src/services/disclosure-purge.js';

const MINUTE = 60_000;
const db = {} as Db;
const quietLogger = () => ({ info: vi.fn(), warn: vi.fn() });

afterEach(() => {
  vi.useRealTimers();
});

describe('the timer', () => {
  it('runs every interval (60 minutes by default in the config), not before', async () => {
    vi.useFakeTimers();
    const purge = vi.fn(async () => 0);
    const job = startDisclosurePurge({ db, intervalMinutes: 60, logger: quietLogger(), purge });
    await vi.advanceTimersByTimeAsync(59 * MINUTE);
    expect(purge).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(purge).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120 * MINUTE);
    expect(purge).toHaveBeenCalledTimes(3);
    await job.stop();
  });

  it('passes the injected clock and logs the number deleted (never an id)', async () => {
    vi.useFakeTimers();
    const at = new Date('2026-12-04T10:00:00.000Z');
    const purge = vi.fn(async () => 3);
    const logger = quietLogger();
    const job = startDisclosurePurge({ db, intervalMinutes: 5, logger, purge, now: () => at });
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(purge).toHaveBeenCalledWith(db, at);
    expect(logger.info).toHaveBeenCalledWith(
      { purged: 3 },
      'Expired verification disclosures deleted',
    );
    await job.stop();
  });

  it('nothing deleted: nothing logged', async () => {
    vi.useFakeTimers();
    const logger = quietLogger();
    const job = startDisclosurePurge({ db, intervalMinutes: 1, logger, purge: async () => 0 });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(logger.info).not.toHaveBeenCalled();
    await job.stop();
  });

  it('a run still going when the next is due is not doubled', async () => {
    vi.useFakeTimers();
    let finish!: (n: number) => void;
    const purge = vi.fn(() => new Promise<number>((resolve) => (finish = resolve)));
    const job = startDisclosurePurge({ db, intervalMinutes: 1, logger: quietLogger(), purge });
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(purge).toHaveBeenCalledTimes(1);
    finish(0);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(purge).toHaveBeenCalledTimes(2);
    finish(0);
    await job.stop();
  });

  it('a failure is logged by its class only and tried again at the next interval', async () => {
    vi.useFakeTimers();
    const logger = quietLogger();
    const purge = vi
      .fn<(db: Db, at: Date) => Promise<number>>()
      .mockRejectedValueOnce(new TypeError('connection lost: secret detail'))
      .mockResolvedValue(1);
    const job = startDisclosurePurge({ db, intervalMinutes: 1, logger, purge });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(logger.warn).toHaveBeenCalledWith(
      { errorClass: 'TypeError' },
      expect.stringContaining('tried again at the next interval'),
    );
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('secret detail');
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(purge).toHaveBeenCalledTimes(2);
    expect(logger.info).toHaveBeenCalledWith({ purged: 1 }, expect.any(String));
    await job.stop();
  });

  it('a thrown non-Error is logged by its type', async () => {
    const logger = quietLogger();
    const job = startDisclosurePurge({
      db,
      intervalMinutes: 60,
      logger,
      purge: () => Promise.reject('just a string' as unknown as Error),
    });
    expect(await job.runOnce()).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith({ errorClass: 'string' }, expect.any(String));
    await job.stop();
  });

  it('stop(): no more runs, and it waits for the run in progress', async () => {
    vi.useFakeTimers();
    let finish!: (n: number) => void;
    const purge = vi.fn(() => new Promise<number>((resolve) => (finish = resolve)));
    const job = startDisclosurePurge({ db, intervalMinutes: 1, logger: quietLogger(), purge });
    await vi.advanceTimersByTimeAsync(MINUTE);
    let stopped = false;
    const stopping = job.stop().then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    finish(0);
    await stopping;
    expect(stopped).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(purge).toHaveBeenCalledTimes(1);
  });

  it('without an injected purge it runs the real one (here on a database that fails): logged, never thrown', async () => {
    const logger = quietLogger();
    const job = startDisclosurePurge({ db, intervalMinutes: 60, logger });
    expect(await job.runOnce()).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith({ errorClass: 'TypeError' }, expect.any(String));
    await job.stop();
  });

  it('the timer never keeps the process alive (unref)', async () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    const job = startDisclosurePurge({
      db,
      intervalMinutes: 60,
      logger: quietLogger(),
      purge: async () => 0,
    });
    const timer = spy.mock.results[0]!.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(false);
    spy.mockRestore();
    await job.stop();
  });
});
