/**
 * Diagnostics → "Signature check (RS256)" (DEVELOPMENT BUILDS ONLY): published test signatures through
 * crypto-core's verifyRs256(), the code behind every received credential (Decision 030), and the average
 * time of one verification on this phone.
 */
import { verifyRs256 } from '@univault/crypto-core';
import { hexToBytes } from '@noble/hashes/utils.js';
import { RS256_KEY, RS256_VECTORS } from '../fixtures/rs256-vectors';
import { yieldToUi } from './timing';

/** Each vector is verified this often, for a steadier average. */
export const RS256_ROUNDS = 5;

export interface Rs256CheckResult {
  pass: boolean;
  /** Vectors with the expected answer in every round. */
  passed: number;
  total: number;
  /** Milliseconds per verification, one decimal. */
  averageMs: number;
}

export async function runRs256Check(
  now: () => number = () => performance.now(),
): Promise<Rs256CheckResult> {
  if (!__DEV__) throw new Error('Development builds only');
  let passed = 0;
  let elapsed = 0;
  for (const { valid, msg, sig } of RS256_VECTORS) {
    await yieldToUi(); // the spinner appears, and the screen stays usable
    const data = hexToBytes(msg);
    const signature = hexToBytes(sig);
    let expected = true;
    for (let round = 0; round < RS256_ROUNDS; round += 1) {
      const started = now();
      const result = verifyRs256(RS256_KEY, data, signature);
      elapsed += now() - started;
      if (result !== valid) expected = false;
    }
    if (expected) passed += 1;
  }
  const total = RS256_VECTORS.length;
  const averageMs = Math.round((elapsed / (total * RS256_ROUNDS)) * 10) / 10;
  return { pass: passed === total, passed, total, averageMs };
}
