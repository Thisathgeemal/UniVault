/** Statistics of one operation's timed runs. All values in the unit of the samples (ms). */
export interface Stats {
  runs: number;
  min: number;
  median: number;
  p95: number;
  max: number;
}

/** The middle value; the mean of the two middle ones for an even count. */
export function median(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Nearest rank: the smallest sample that at least p % of the samples do not exceed. */
export function percentile(samples: readonly number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(rank, 1) - 1]!;
}

export function statsOf(samples: readonly number[]): Stats {
  if (samples.length === 0 || !samples.every(Number.isFinite)) {
    throw new RangeError('At least one finite sample is needed');
  }
  return {
    runs: samples.length,
    min: Math.min(...samples),
    median: median(samples),
    p95: percentile(samples, 95),
    max: Math.max(...samples),
  };
}
