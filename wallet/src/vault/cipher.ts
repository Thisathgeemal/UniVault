/**
 * AES-256-GCM for the vault (Decision 028, docs/security/credential-vault.md): expo-crypto's
 * native implementation (iOS CryptoKit, Android javax.crypto), which is part of Expo Go.
 *
 * File format, JSON: { "v": 1, "alg": "A256GCM", "id", "iv", "ct" }, iv and ct (ciphertext followed
 * by the 16-byte tag) in base64url.
 * - Nonce: 12 bytes from secureRandomBytes() for EVERY encryption; never derived, never reused. The
 *   caller cannot choose it.
 * - Associated data: UTF-8 of `univault-vault|v1|<id>`, with the id the FILE NAME says, so a file
 *   renamed or swapped to another id does not decrypt.
 * Errors are vault errors with fixed messages (src/vault/errors.ts): never plaintext or key bytes.
 */
import { base64UrlToBytes, bytesToBase64Url } from '@univault/crypto-core';
import { aesDecryptAsync, AESEncryptionKey, aesEncryptAsync, AESSealedData } from 'expo-crypto';
import { secureRandomBytes } from '../lib/crypto-setup';
import { VaultRecordUnreadable } from './errors';

export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
const MIN_CT_BYTES = TAG_BYTES;

export interface Envelope {
  v: 1;
  alg: 'A256GCM';
  id: string;
  iv: string;
  ct: string;
}

/** The associated data of a file. */
export const associatedData = (id: string): Uint8Array =>
  new TextEncoder().encode(`univault-vault|v1|${id}`);

/** Padded standard base64: expo-crypto passes nonce and associated data to native code this way. */
function base64(bytes: Uint8Array): string {
  const text = bytesToBase64Url(bytes).replaceAll('-', '+').replaceAll('_', '/');
  return text.padEnd(Math.ceil(text.length / 4) * 4, '=');
}

/** Low level, exported for the known-answer tests and the benchmark: ciphertext || tag. Use seal() everywhere else. */
export async function gcmEncrypt(
  key: AESEncryptionKey,
  nonce: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const sealed = await aesEncryptAsync(plaintext, key, {
    nonce: { bytes: base64(nonce) },
    tagLength: TAG_BYTES,
    ...(aad.length > 0 ? { additionalData: base64(aad) } : {}),
  });
  return new Uint8Array(await sealed.ciphertext({ includeTag: true, encoding: 'bytes' }));
}

/** Low level: rejects when the tag does not match. Use open() everywhere else. */
export async function gcmDecrypt(
  key: AESEncryptionKey,
  nonce: Uint8Array,
  ciphertextWithTag: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const sealed = AESSealedData.fromParts(nonce, ciphertextWithTag, TAG_BYTES);
  return aesDecryptAsync(sealed, key, {
    output: 'bytes',
    ...(aad.length > 0 ? { additionalData: base64(aad) } : {}),
  });
}

/** Imports 32 raw key bytes; the caller overwrites them. */
export const importKey = (bytes: Uint8Array): Promise<AESEncryptionKey> =>
  AESEncryptionKey.import(bytes);

/** Encrypts `text` for the file `id` with a fresh random nonce; the file's content. */
export async function seal(key: AESEncryptionKey, id: string, text: string): Promise<string> {
  const nonce = secureRandomBytes(NONCE_BYTES);
  const ct = await gcmEncrypt(key, nonce, new TextEncoder().encode(text), associatedData(id));
  const envelope: Envelope = {
    v: 1,
    alg: 'A256GCM',
    id,
    iv: bytesToBase64Url(nonce),
    ct: bytesToBase64Url(ct),
  };
  return JSON.stringify(envelope);
}

/** Decrypts the content of the file `id`. Throws VaultRecordUnreadable for anything wrong with it. */
export async function open(key: AESEncryptionKey, id: string, content: string): Promise<string> {
  try {
    const { v, alg, id: inner, iv, ct } = JSON.parse(content) as Record<string, unknown>;
    if (v !== 1 || alg !== 'A256GCM' || inner !== id) throw new Error('envelope');
    const nonce = base64UrlToBytes(iv as string);
    const sealed = base64UrlToBytes(ct as string);
    if (nonce.length !== NONCE_BYTES || sealed.length < MIN_CT_BYTES) throw new Error('length');
    const plaintext = await gcmDecrypt(key, nonce, sealed, associatedData(id));
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new VaultRecordUnreadable();
  }
}
