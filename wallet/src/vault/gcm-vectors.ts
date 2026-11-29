/**
 * Published AES-256-GCM test vectors: test cases 13–16 of D. McGrew and J. Viega, "The Galois/Counter
 * Mode of Operation (GCM)" (the specification submitted to NIST for SP 800-38D), Appendix B. All have
 * a 256-bit key and a 96-bit IV; case 16 has associated data. Hex.
 * Used by Jest (test/vault-cipher.test.ts) and by Diagnostics → Run vault self-test, where they run
 * through the phone's native implementation.
 */
export interface GcmVector {
  name: string;
  key: string;
  iv: string;
  plaintext: string;
  aad: string;
  ciphertext: string;
  tag: string;
}

const ZERO_KEY = '00'.repeat(32);
const KEY = 'feffe9928665731c6d6a8f9467308308'.repeat(2);
const IV = 'cafebabefacedbaddecaf888';
const PLAINTEXT =
  'd9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a72' +
  '1c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b391aafd255';
const CIPHERTEXT =
  '522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa' +
  '8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f662898015ad';

export const GCM_VECTORS: readonly GcmVector[] = [
  {
    name: 'GCM spec test case 13',
    key: ZERO_KEY,
    iv: '00'.repeat(12),
    plaintext: '',
    aad: '',
    ciphertext: '',
    tag: '530f8afbc74536b9a963b4f1c4cb738b',
  },
  {
    name: 'GCM spec test case 14',
    key: ZERO_KEY,
    iv: '00'.repeat(12),
    plaintext: '00'.repeat(16),
    aad: '',
    ciphertext: 'cea7403d4d606b6e074ec5d3baf39d18',
    tag: 'd0d1c8a799996bf0265b98b5d48ab919',
  },
  {
    name: 'GCM spec test case 15',
    key: KEY,
    iv: IV,
    plaintext: PLAINTEXT,
    aad: '',
    ciphertext: CIPHERTEXT,
    tag: 'b094dac5d93471bdec1a502270e3cc6c',
  },
  {
    name: 'GCM spec test case 16 (associated data)',
    key: KEY,
    iv: IV,
    plaintext: PLAINTEXT.slice(0, 120),
    aad: 'feedfacedeadbeeffeedfacedeadbeefabaddad2',
    ciphertext: CIPHERTEXT.slice(0, 120),
    tag: '76fc6ece0f4e1768cddf8853bb2d551b',
  },
];
