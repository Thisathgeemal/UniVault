import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * wallet-receive.test.ts and wallet-sync.test.ts load the wallet's source and so need its dependencies. They are OPTIONAL for
 * the backend: without them the test is skipped and vitest.config.ts prints this message.
 */
export const WALLET_NOT_INSTALLED =
  'wallet dependencies not installed – run npm install in wallet/ to include this test';

export const walletInstalled = [
  '@noble/curves',
  '@univault/crypto-core',
  'expo-crypto',
  'expo-file-system',
  'expo-secure-store',
  'zod',
].every((name) =>
  existsSync(fileURLToPath(new URL(`../../wallet/node_modules/${name}`, import.meta.url))),
);
