/**
 * Wiping the wallet, and fresh-install detection (docs/security/wallet-authentication.md §10).
 *
 * The secure store can outlive the app's other data: the iOS Keychain survives uninstalling. A
 * random installationId in AsyncStorage (which does not survive) marks the installation. Missing at
 * start-up → a new installation: every UniVault secure-store item is deleted before anything is
 * read. It is not a secret, identifies nobody and is never sent anywhere.
 *
 * A reset forgets the installationId FIRST: if it is interrupted, the next start finds none and
 * finishes the wipe.
 */
import { bytesToHex } from '@noble/hashes/utils.js';
import * as SecureStore from 'expo-secure-store';
import { secureRandomBytes } from '../lib/crypto-setup';
import { clearSetupProgress, loadInstallationId, saveInstallationId } from '../lib/preferences';
import { wipe as wipeVault } from '../vault/vault';
import { deleteAllKeys } from './keys';
import { SECURE_ITEMS, SECURE_STORE_OPTIONS, secureStoreWorks } from './secure-items';

/** Deletes every UniVault secure-store item: all holder keys, then the fixed names. */
export async function wipeSecureStore(): Promise<boolean> {
  try {
    if (!(await deleteAllKeys())) return false;
    for (const key of Object.values(SECURE_ITEMS)) {
      await SecureStore.deleteItemAsync(key, SECURE_STORE_OPTIONS);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Back to a fresh install, keeping the language and appearance. Nothing is deleted while the
 * secure store is unavailable. Resolves false when something failed (run it again).
 */
export async function resetWallet(): Promise<boolean> {
  if (!(await secureStoreWorks())) return false;
  if (!(await clearSetupProgress())) return false; // includes the installationId
  try {
    await wipeVault(); // every vault file, then the vault key
    if (!(await wipeSecureStore())) return false;
    await saveInstallationId(bytesToHex(secureRandomBytes(16)));
    return true;
  } catch {
    return false;
  }
}

/**
 * At start-up, before the secure store is read: wipes it if this is a new installation. False =
 * could not be decided or finished now; nothing may be shown or set up (try again).
 */
export async function ensureInstallation(): Promise<boolean> {
  let id: string | null;
  try {
    id = await loadInstallationId();
  } catch {
    return false; // a failed read is not a missing id: never wipe on it
  }
  return id === null ? resetWallet() : true;
}
