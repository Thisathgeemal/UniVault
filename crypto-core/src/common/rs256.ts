/**
 * RS256 (RSASSA-PKCS1-v1_5 with SHA-256) verification in pure JavaScript – runs on Node.js and
 * React Native (Decision 030). Hermes has no WebCrypto and Expo Go has no native RSA.
 *
 * The primitive is `micro-rsa-dsa-dh` (by the author of the noble libraries; not audited). It
 * follows RFC 8017 §8.2.2: the expected encoding is built and compared as a whole, so there is
 * no lenient ASN.1 parsing. Only VERIFICATION is used: every input is public, so the timing of
 * JavaScript big integers reveals nothing. Never use that library for signing or decryption.
 *
 * Our own limits, which the library leaves to its caller: a modulus of 2048 to 4096 bits and the
 * exponent 65537 (what generateIssuerKeys() makes).
 */
import { PKCS1_SHA256 } from 'micro-rsa-dsa-dh/rsa.js';
import { base64UrlToBytes } from './base64url.js';

/** The members of an RSA public JWK that verification needs. */
export interface RsaPublicKeyInput {
  kty: string;
  n: string;
  e: string;
}

const MIN_MODULUS_BYTES = 256;
const MAX_MODULUS_BYTES = 512;
/** 65537 in Base64URL. */
const EXPONENT = 'AQAB';

const toBigInt = (bytes: Uint8Array): bigint =>
  BigInt(`0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`);

/** True only for a valid signature by an acceptable key. Never throws. */
export function verifyRs256(
  key: RsaPublicKeyInput,
  data: Uint8Array,
  signature: Uint8Array,
): boolean {
  try {
    if (key.kty !== 'RSA' || key.e !== EXPONENT) return false;
    if (key.n.length > Math.ceil((MAX_MODULUS_BYTES * 4) / 3)) return false;
    const modulus = base64UrlToBytes(key.n);
    // no leading zero byte (RFC 7518 §6.3.1.1) and the top bit set: a full 2048 to 4096 bits
    if (modulus.length < MIN_MODULUS_BYTES || modulus[0]! < 0x80) return false;
    return PKCS1_SHA256.verify({ n: toBigInt(modulus), e: 65537n }, data, signature);
  } catch {
    return false;
  }
}
