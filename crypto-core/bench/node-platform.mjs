// The benchmark on Node.js: node:crypto stands in for the phone's native code, the PIN hash is the same JavaScript,
// and the credential check is the WALLET'S OWN file (TypeScript, loaded with Node's type stripping: Node 22.18+).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import { cpus } from 'node:os';
import { scryptAsync } from '@noble/hashes/scrypt.js';

const CRYPTO_CORE = new URL('../dist/index.js', import.meta.url).href;
const wallet = (path) => new URL(`../../wallet/src/${path}`, import.meta.url).href;

// The wallet's imports have no extension (Metro), and its crypto-core is this one
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@univault/crypto-core') return { url: CRYPTO_CORE, shortCircuit: true };
    const fromWallet = context.parentURL?.includes('/wallet/src/');
    const bare = fromWallet && specifier.startsWith('.') && !/\.[a-z]+$/.test(specifier);
    return next(bare ? `${specifier}.ts` : specifier, context);
  },
});

const { verifyReceivedCredential } = await import(wallet('offers/verify-credential.ts'));
const { RS256_KEY, RS256_VECTORS } = await import(wallet('fixtures/rs256-vectors.ts'));
const { GCM_VECTORS } = await import(wallet('vault/gcm-vectors.ts'));

/** The wallet's DEFAULT_KDF_PARAMS (a wallet test compares them). */
const PIN_PARAMS = { N: 2 ** 12, r: 8, p: 1, dkLen: 32 };
const TAG_BYTES = 16;
const bytes = (buffer) => new Uint8Array(buffer);

export const nodePlatform = {
  randomBytes: (length) => bytes(randomBytes(length)),
  nativeSha256: async (data) => bytes(createHash('sha256').update(data).digest()),
  aesGcm: {
    encrypt: async (key, nonce, plaintext, aad) => {
      const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(aad);
      return bytes(Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]));
    },
    decrypt: async (key, nonce, sealed, aad) => {
      const end = sealed.length - TAG_BYTES;
      const decipher = createDecipheriv('aes-256-gcm', key, nonce).setAAD(aad);
      decipher.setAuthTag(sealed.subarray(end));
      return bytes(Buffer.concat([decipher.update(sealed.subarray(0, end)), decipher.final()]));
    },
  },
  vaultFile: { unavailable: 'expo-crypto and the vault are on the phone only' },
  scrypt: (password, salt, params) => scryptAsync(password, salt, params),
  pinHash: () =>
    scryptAsync(randomBytes(3).toString('hex'), randomBytes(16), { ...PIN_PARAMS, asyncTick: 10 }),
  pinParams: PIN_PARAMS,
  verifyReceived: verifyReceivedCredential,
  rs256Key: RS256_KEY,
  rs256Vectors: RS256_VECTORS,
  gcmVectors: GCM_VECTORS,
};

export const nodeEnvironment = () => ({
  Device: `PC, ${cpus()[0]?.model.trim() ?? 'unknown CPU'}`,
  System: `${process.platform} ${process.arch}`,
  Engine: `Node.js ${process.version} (V8 ${process.versions.v8})`,
});
