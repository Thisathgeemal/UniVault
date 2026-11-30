/**
 * The benchmark's operations on the phone (@univault/crypto-core/bench holds the list and the method): native SHA-256
 * and AES-GCM of expo-crypto, the vault's own cipher, the PIN hash with the parameters in use and the function that
 * checks every received credential. Only throwaway keys and synthetic data; nothing is stored.
 */
import { scryptAsync } from '@noble/hashes/scrypt.js';
import type { BenchmarkPlatform } from '@univault/crypto-core/bench';
import { type AESEncryptionKey, CryptoDigestAlgorithm, digest } from 'expo-crypto';
import { RS256_KEY, RS256_VECTORS } from '../fixtures/rs256-vectors';
import { secureRandomBytes } from '../lib/crypto-setup';
import { verifyReceivedCredential } from '../offers/verify-credential';
import { DEFAULT_KDF_PARAMS, measurePinHashing, readPinParams } from '../security/pin';
import { gcmDecrypt, gcmEncrypt, importKey, open, seal } from '../vault/cipher';
import { GCM_VECTORS } from '../vault/gcm-vectors';

/** The vault imports its key once as well. */
const imported = new WeakMap<Uint8Array, Promise<AESEncryptionKey>>();
function keyOf(bytes: Uint8Array): Promise<AESEncryptionKey> {
  const known = imported.get(bytes);
  if (known) return known;
  const key = importKey(bytes);
  imported.set(bytes, key);
  return key;
}

const FILE_ID = 'benchmark';

export async function walletPlatform(): Promise<BenchmarkPlatform> {
  const fileKey = secureRandomBytes(32);
  const pinParams = (await readPinParams()) ?? DEFAULT_KDF_PARAMS;
  return {
    randomBytes: secureRandomBytes,
    nativeSha256: async (data) =>
      new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, data as Uint8Array<ArrayBuffer>)),
    aesGcm: {
      encrypt: async (key, nonce, plaintext, aad) =>
        gcmEncrypt(await keyOf(key), nonce, plaintext, aad),
      decrypt: async (key, nonce, sealed, aad) => gcmDecrypt(await keyOf(key), nonce, sealed, aad),
    },
    vaultFile: {
      seal: async (text) => seal(await keyOf(fileKey), FILE_ID, text),
      open: async (content) => open(await keyOf(fileKey), FILE_ID, content),
    },
    scrypt: (password, salt, params) => scryptAsync(password, salt, params),
    pinHash: () => measurePinHashing(pinParams),
    pinParams,
    verifyReceived: verifyReceivedCredential,
    rs256Key: RS256_KEY,
    rs256Vectors: RS256_VECTORS,
    gcmVectors: GCM_VECTORS,
  };
}
