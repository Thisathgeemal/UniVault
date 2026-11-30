/**
 * THE METHOD, the same on a phone and on a PC. One operation after the other: its correctness check against known
 * values, warm-up runs, then N timed runs, with a pause between runs so that the user interface can draw.
 */
import { statsOf, type Stats } from './stats.js';
import { evaluateTarget, type Target, type TargetStatus } from './targets.js';

/** How often an operation is timed. */
export type RunClass = 'default' | 'scrypt' | 'keygen';

export interface Operation {
  id: string;
  label: string;
  runClass?: RunClass;
  /** Calls per sample (the sample is divided by it): for work shorter than the clock can measure. */
  batch?: number;
  target?: Target;
  /** Throws when the result is not the known one. */
  check: () => void | Promise<void>;
  run: () => unknown;
}

/** An operation this platform cannot run. */
export interface UnavailableOperation {
  id: string;
  label: string;
  unavailable: string;
}

export interface RunSettings {
  runs: Record<RunClass, number>;
  warmup: Record<RunClass, number>;
}

export const DEFAULT_SETTINGS: RunSettings = {
  runs: { default: 30, scrypt: 5, keygen: 10 },
  warmup: { default: 5, scrypt: 1, keygen: 2 },
};

/** N timed runs; scrypt and key generation at most as often as by default. */
export function settingsFor(runs: number): RunSettings {
  if (!Number.isInteger(runs) || runs < 1) throw new RangeError('runs must be 1 or more');
  const { runs: usual, warmup } = DEFAULT_SETTINGS;
  return {
    runs: {
      default: runs,
      scrypt: Math.min(runs, usual.scrypt),
      keygen: Math.min(runs, usual.keygen),
    },
    warmup,
  };
}

export type OperationResult = { id: string; label: string } & (
  | { state: 'measured'; stats: Stats; status: TargetStatus; target?: Target }
  /** The check failed, or the operation threw. */
  | { state: 'failed'; reason: string }
  | { state: 'unavailable'; reason: string }
);

export interface Progress {
  /** From 0. */
  operation: number;
  operations: number;
  id: string;
  /** Timed runs done. */
  run: number;
  runs: number;
}

export interface RunnerOptions {
  /** Milliseconds, monotonic. */
  now: () => number;
  /** Between runs: gives the user interface its turn. */
  pause: () => Promise<void>;
  settings?: RunSettings;
  onProgress?: (progress: Progress) => void;
  /** Asked between runs: true stops. */
  cancelled?: () => boolean;
}

/** A correctness check that did not hold; the text is a fixed one of ours. */
export class CheckFailed extends Error {
  constructor(what: string) {
    super(`check failed: ${what}`);
    this.name = 'CheckFailed';
  }
}

export function assertCheck(condition: boolean, what: string): void {
  if (!condition) throw new CheckFailed(what);
}

/** Never the message of an error that is not ours: it could quote data. */
const reasonOf = (error: unknown): string =>
  error instanceof CheckFailed ? error.message : error instanceof Error ? error.name : 'Error';

/** The last result, kept reachable so that no engine can leave the work out. */
let sink: unknown;
export const lastResult = (): unknown => sink;

/** null: cancelled. */
export async function runOperations(
  operations: readonly (Operation | UnavailableOperation)[],
  options: RunnerOptions,
): Promise<OperationResult[] | null> {
  const { now, pause, onProgress, cancelled = () => false } = options;
  const { runs, warmup } = options.settings ?? DEFAULT_SETTINGS;
  const results: OperationResult[] = [];

  for (const [index, operation] of operations.entries()) {
    const { id, label } = operation;
    if ('unavailable' in operation) {
      results.push({ id, label, state: 'unavailable', reason: operation.unavailable });
      continue;
    }
    const kind = operation.runClass ?? 'default';
    const batch = operation.batch ?? 1;
    const report = (run: number) =>
      onProgress?.({ operation: index, operations: operations.length, id, run, runs: runs[kind] });
    const timeOnce = async (): Promise<number> => {
      const started = now();
      for (let i = 0; i < batch; i += 1) {
        const result = operation.run();
        sink = result instanceof Promise ? await result : result; // awaiting costs time itself
      }
      return (now() - started) / batch;
    };
    try {
      report(0);
      await pause();
      await operation.check();
      const samples: number[] = [];
      for (let i = -warmup[kind]; i < runs[kind]; i += 1) {
        await pause();
        if (cancelled()) return null;
        const sample = await timeOnce();
        if (i < 0) continue;
        samples.push(sample);
        report(samples.length);
      }
      const stats = statsOf(samples);
      const { target } = operation;
      const status = evaluateTarget(stats.median, target);
      results.push({ id, label, state: 'measured', stats, status, ...(target ? { target } : {}) });
    } catch (error) {
      results.push({ id, label, state: 'failed', reason: reasonOf(error) });
    }
  }
  return results;
}
