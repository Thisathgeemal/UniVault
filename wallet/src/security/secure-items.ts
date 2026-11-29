/**
 * Every item the wallet keeps in the secure store, and how a read is classified.
 *
 * NAMES: every secure-store key starts with SECURE_STORE_PREFIX and is either in SECURE_ITEMS or a
 * holder key item (src/security/keys.ts). expo-secure-store cannot list its items, so a key that is
 * not findable from here or from the key index could never be wiped. A test checks it.
 *
 * READS: readSecureItem() tells three outcomes apart.
 *   ok           a value, or null: the store says there is no such item. (Android also answers null
 *                for an item it can no longer decrypt, and deletes it. So "absent" alone never
 *                means "fresh": src/onboarding/security-setup.ts also looks at the other items.)
 *   unavailable  the read fails AND the store as a whole does not work now (phone locked, keystore
 *                busy): nothing may be concluded, shown as damaged, or deleted.
 *   damaged      the read keeps failing although the store demonstrably works.
 * The store "works" if it can write, read back and delete a probe item with the same options. That
 * is a test of behaviour, not of error texts, which differ per platform and version. The one text
 * looked at is iOS's "User interaction is not allowed" (errSecInteractionNotAllowed: the phone is
 * locked), which always means unavailable. Doubt always ends in "unavailable".
 */
import * as SecureStore from 'expo-secure-store';
import { delay } from '../lib/timing';

export const SECURE_STORE_PREFIX = 'univault.';

/** The items with a fixed name. Add every new one here, or it is never wiped. */
export const SECURE_ITEMS = {
  pinVerifier: `${SECURE_STORE_PREFIX}pinVerifier`,
  pinAttempts: `${SECURE_STORE_PREFIX}pinAttempts`,
  biometricUnlockSecret: `${SECURE_STORE_PREFIX}biometricUnlockSecret`,
  biometricEnabled: `${SECURE_STORE_PREFIX}biometricEnabled`,
  /** The credential vault's AES-256 key (src/vault/vault.ts). */
  vaultKey: `${SECURE_STORE_PREFIX}vaultKey`,
  /** The highest version of the vault index that was saved (rollback protection, vault.ts). */
  vaultIndexVersion: `${SECURE_STORE_PREFIX}vaultIndexVersion`,
  /** Written and deleted again by secureStoreWorks(); holds no data. */
  probe: `${SECURE_STORE_PREFIX}probe`,
} as const;

/** Options for every secure-store call: this device only, while unlocked, no OS prompt. */
export const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  requireAuthentication: false,
};

export type SecureRead =
  { state: 'ok'; value: string | null } | { state: 'damaged' } | { state: 'unavailable' };

/** Pause before the one retry of a failed read. */
export const READ_RETRY_MS = 300;

const DEVICE_LOCKED = /interaction is not allowed/i;

/** Can the store write, read back and delete an item right now? */
export async function secureStoreWorks(): Promise<boolean> {
  try {
    await SecureStore.setItemAsync(SECURE_ITEMS.probe, 'probe', SECURE_STORE_OPTIONS);
    const value = await SecureStore.getItemAsync(SECURE_ITEMS.probe, SECURE_STORE_OPTIONS);
    await SecureStore.deleteItemAsync(SECURE_ITEMS.probe, SECURE_STORE_OPTIONS);
    return value === 'probe';
  } catch {
    return false;
  }
}

/** Reads an item: one retry, then the probe, then a last read (see above). Never rejects. */
export async function readSecureItem(key: string): Promise<SecureRead> {
  const read = async (): Promise<SecureRead> => ({
    state: 'ok',
    value: await SecureStore.getItemAsync(key, SECURE_STORE_OPTIONS),
  });
  try {
    return await read();
  } catch {
    await delay(READ_RETRY_MS);
  }
  try {
    return await read();
  } catch {
    if (!(await secureStoreWorks())) return { state: 'unavailable' };
  }
  try {
    return await read(); // the phone may have been unlocked between the failed read and the probe
  } catch (error) {
    return { state: DEVICE_LOCKED.test(String(error)) ? 'unavailable' : 'damaged' };
  }
}
