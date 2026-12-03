/**
 * Encryption at rest of the disclosed claims of an accepted verification (Decision 050,
 * docs/security/verification-data-encryption.md): AES-256-GCM with the key store's data key (VERIFICATION_DATA_KEY),
 * a random 96-bit IV per value and the session id as associated data, so a value moved to another session's row does
 * not decrypt. Stored as "v1.<kid>.<iv>.<ciphertext+tag>" (base64url; migration 0021 refuses anything else).
 *
 * Only verification-results.service.ts calls these (sealClaims() when a result is recorded, openClaims() in the result
 * endpoint, never in a list, the history or a status) and the data key rotation (data-key-rotation.ts, Decision 055),
 * which re-encrypts every value with the new key. Errors carry a fixed reason only, never a value or the key.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { DataKey } from '../keys/key-store.js';

export const DISCLOSURE_FORMAT_VERSION = 'v1';
const STORED = /^v1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{24,})$/;
const IV_BYTES = 12;

/** The kid a stored value names (not secret: it says which data key encrypted it); null for a malformed value. */
export const storedKid = (stored: string): string | null => STORED.exec(stored)?.[1] ?? null;
const TAG_BYTES = 16;

export type DisclosureCipherFailure = 'format' | 'kid' | 'authentication' | 'content';

/** A stored value that cannot be opened: the reason only. */
export class DisclosureCipherError extends Error {
  constructor(public readonly reason: DisclosureCipherFailure) {
    super(`The disclosed claims could not be decrypted (${reason})`);
    this.name = 'DisclosureCipherError';
  }
}

const aad = (sessionId: string) => Buffer.from(`univault-disclosures:${sessionId}`);

/** The claims of `sessionId`, encrypted for storage. */
export function sealClaims(
  claims: Record<string, unknown>,
  sessionId: string,
  dataKey: DataKey,
): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', dataKey.key, iv);
  cipher.setAAD(aad(sessionId));
  const sealed = Buffer.concat([
    cipher.update(JSON.stringify(claims), 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return [
    DISCLOSURE_FORMAT_VERSION,
    dataKey.kid,
    iv.toString('base64url'),
    sealed.toString('base64url'),
  ].join('.');
}

/** The claims of a stored value of `sessionId`. Throws DisclosureCipherError (format, kid, authentication, content). */
export function openClaims(
  stored: string,
  sessionId: string,
  dataKey: DataKey,
): Record<string, unknown> {
  const match = STORED.exec(stored);
  if (!match) throw new DisclosureCipherError('format');
  const [, kid, iv, body] = match as unknown as [string, string, string, string];
  if (kid !== dataKey.kid) throw new DisclosureCipherError('kid');
  // the pattern asks for at least 24 characters (18 bytes): always more than the tag
  const sealed = Buffer.from(body, 'base64url');
  let text: string;
  try {
    const decipher = createDecipheriv('aes-256-gcm', dataKey.key, Buffer.from(iv, 'base64url'), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(aad(sessionId));
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    text = Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new DisclosureCipherError('authentication');
  }
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new DisclosureCipherError('content');
  }
}
