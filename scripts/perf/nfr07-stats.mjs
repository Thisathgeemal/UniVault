/**
 * The statistics of the NFR-07 report (docs/testing/performance/nfr-07-measurement-plan.md §7), plain and tested
 * (nfr07-stats.test.mjs with known inputs and outputs):
 *
 *   n, mean, median (middle value, or the mean of the two middle ones), p95 (NEAREST RANK, as the other UniVault benchmarks:
 *   the ⌈0.95·n⌉-th smallest value), min, max, the sample standard deviation (n − 1) and the 95 % confidence interval of the
 *   mean: mean ± t·s/√n, with Student's t for n < 30 (two-sided, df = n − 1) and 1.96 from 30 on.
 */

/** Two-sided 95 % critical values of Student's t, df 1–29. */
const T95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145,
  2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048,
  2.045,
];

/** The critical value for n observations (df = n − 1); null below 2. */
export function tCritical(n) {
  if (!Number.isInteger(n) || n < 2) return null;
  return n < 30 ? T95[n - 2] : 1.96;
}

/** The q-quantile by nearest rank of SORTED values (q in (0, 1]); null for none. */
export function nearestRank(sorted, q) {
  if (sorted.length === 0) return null;
  const rank = Math.ceil(q * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/** Every statistic of the plan; numbers that cannot exist (sd of one value) are null. Non-numbers are left out. */
export function summarize(values) {
  const xs = values
    .filter((v) => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a - b);
  const n = xs.length;
  if (n === 0)
    return {
      n: 0,
      mean: null,
      median: null,
      p95: null,
      min: null,
      max: null,
      sd: null,
      ciLow: null,
      ciHigh: null,
    };
  const mean = xs.reduce((s, x) => s + x, 0) / n;
  const middle = Math.floor(n / 2);
  const median = n % 2 ? xs[middle] : (xs[middle - 1] + xs[middle]) / 2;
  const sd = n > 1 ? Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : null;
  const t = tCritical(n);
  const half = sd !== null && t !== null ? (t * sd) / Math.sqrt(n) : null;
  return {
    n,
    mean,
    median,
    p95: nearestRank(xs, 0.95),
    min: xs[0],
    max: xs[n - 1],
    sd,
    ciLow: half === null ? null : mean - half,
    ciHigh: half === null ? null : mean + half,
  };
}

/** The per-run sum of fields; null when any of them is missing in that run (never a sum of medians). */
export function perRunSum(run, fields) {
  let sum = 0;
  for (const field of fields) {
    const v = run[field];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    sum += v;
  }
  return sum;
}

/** The quartiles for a box plot (linear interpolation, the usual Tukey box), whiskers at 1.5 IQR; null for none. */
export function boxStats(values) {
  const xs = values
    .filter((v) => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const at = (q) => {
    const pos = (xs.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo);
  };
  const q1 = at(0.25);
  const q3 = at(0.75);
  const iqr = q3 - q1;
  const inside = xs.filter((x) => x >= q1 - 1.5 * iqr && x <= q3 + 1.5 * iqr);
  return {
    q1,
    median: at(0.5),
    q3,
    whiskerLow: inside[0],
    whiskerHigh: inside[inside.length - 1],
    outliers: xs.filter((x) => x < inside[0] || x > inside[inside.length - 1]),
  };
}

/** Equal-width bins over [min, max] (at least 1 bin); `count` per bin. */
export function histogram(values, binCount = 20) {
  const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (xs.length === 0) return [];
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  const bins = max === min ? 1 : binCount;
  const width = max === min ? 1 : (max - min) / bins;
  const out = Array.from({ length: bins }, (_, i) => ({
    from: min + i * width,
    to: min + (i + 1) * width,
    count: 0,
  }));
  for (const x of xs) out[Math.min(bins - 1, Math.floor((x - min) / width))].count += 1;
  return out;
}
