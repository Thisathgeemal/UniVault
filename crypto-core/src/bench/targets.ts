/**
 * Targets for the median on the holder's phone (NFR-07, performance; the reasoning is in
 * docs/testing/mobile-crypto-performance.md section 3). Change them here only.
 */
export interface Target {
  /** Median, ms. */
  maxMs: number;
  /** Set when too fast is wrong too: the PIN hash must cost somebody who guesses. */
  minMs?: number;
}

export type TargetStatus = 'within' | 'over' | 'under' | 'none';

export const TARGETS = {
  /** The holder waits for it while a credential is added. */
  verifyCredential: { maxMs: 300 },
  /** The largest part of it that cannot be split. */
  rs256Verify: { maxMs: 100 },
  /** Part of sharing, after the fingerprint. */
  kbJwtCreate: { maxMs: 50 },
  /** One vault file. */
  aesGcm40Kb: { maxMs: 50 },
  /** Slow on purpose, but not annoying (Decision 025). */
  scryptPin: { minMs: 250, maxMs: 500 },
  /** A credential has up to 16 of them. */
  sha256Disclosure: { maxMs: 1 },
} as const satisfies Record<string, Target>;

export function evaluateTarget(medianMs: number, target: Target | undefined): TargetStatus {
  if (!target) return 'none';
  if (medianMs > target.maxMs) return 'over';
  if (target.minMs !== undefined && medianMs < target.minMs) return 'under';
  return 'within';
}

export function describeTarget(target: Target | undefined): string {
  if (!target) return '–';
  return target.minMs === undefined ? `≤ ${target.maxMs} ms` : `${target.minMs}–${target.maxMs} ms`;
}
