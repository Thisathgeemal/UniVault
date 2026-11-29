/**
 * Diagnostics → "Holder keys" (development builds only): creates a temporary key, signs a test
 * message, verifies it with the PUBLIC key, checks that a changed message fails, and deletes the
 * temporary key again whatever happened. Reports pass / fail and a fixed error code only.
 */
import { p256 } from '@noble/curves/nist.js';
import { base64UrlToBytes } from '@univault/crypto-core';
import { createKey, deleteKey, getPublicJwk, HolderKeyError, sign } from './keys';

export interface KeySelfTestResult {
  pass: boolean;
  durationMs: number;
  /** A HolderKeyError code, VERIFY_FAILED, CLEANUP_FAILED or ERROR; null on pass. */
  failure: string | null;
}

/** ES256 verification against a public JWK (raw r || s; high-S signatures are valid in JOSE). */
export function verifyEs256(
  jwk: { x: string; y: string },
  data: Uint8Array,
  signature: Uint8Array,
): boolean {
  try {
    const point = new Uint8Array(65);
    point[0] = 0x04; // uncompressed: 0x04 || X || Y
    point.set(base64UrlToBytes(jwk.x), 1);
    point.set(base64UrlToBytes(jwk.y), 33);
    return p256.verify(signature, data, point, { prehash: true, format: 'compact', lowS: false });
  } catch {
    return false;
  }
}

/** The fixed code of a failure, never its message. */
const failureCode = (error: unknown): string =>
  error instanceof HolderKeyError ? error.code : 'ERROR';

export async function runKeySelfTest(now: () => number = Date.now): Promise<KeySelfTestResult> {
  const started = now();
  const utf8 = new TextEncoder();
  const message = utf8.encode('UniVault holder key self-test');
  const changed = utf8.encode('UniVault holder key self-test, changed');
  let kid: string | null = null;
  let failure: string | null = null;
  try {
    kid = (await createKey('credential')).kid;
    const jwk = await getPublicJwk(kid);
    const signature = await sign(kid, message);
    const ok = verifyEs256(jwk, message, signature) && !verifyEs256(jwk, changed, signature);
    if (!ok) failure = 'VERIFY_FAILED';
  } catch (error) {
    failure = failureCode(error);
  }
  try {
    if (kid !== null) await deleteKey(kid);
  } catch {
    failure ??= 'CLEANUP_FAILED';
  }
  return { pass: failure === null, durationMs: now() - started, failure };
}
