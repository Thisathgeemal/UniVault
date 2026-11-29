/**
 * The state of the security data (src/onboarding/security-setup.ts), its detection
 * (src/security/secure-items.ts), fresh-install wipe and reset (src/security/wallet-reset.ts), and
 * what the app shows (StartupProblem), on the REAL app/ tree:
 * - no verifier / valid / damaged / unavailable are told apart; a new PIN is never offered while
 *   keys exist; a damaged index or a missing verifier → Recovery; unavailable → one retry, "Unlock
 *   your phone", nothing deleted;
 * - Reset wallet deletes every UniVault item and restarts onboarding (language, appearance kept);
 * - a missing installationId → wipe, then onboarding; an existing one, or an unreadable one → no wipe;
 * - every secure-store key has the prefix and is known to the wipe.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { renderRouter } from 'expo-router/testing-library';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as appInfo from '../src/config/app-info';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import * as cryptoSetup from '../src/lib/crypto-setup';
import { PREFERENCE_KEYS } from '../src/lib/preferences';
import { ROUTES } from '../src/navigation/routes';
import { createFirstPin, readSecurityStatus } from '../src/onboarding/security-setup';
import { createKey, listKeys } from '../src/security/keys';
import {
  PIN_VERIFIER_KEY,
  readPinVerifierState,
  SECURE_STORE_OPTIONS,
  verifyPin,
} from '../src/security/pin';
import {
  readSecureItem,
  SECURE_ITEMS,
  SECURE_STORE_PREFIX,
  secureStoreWorks,
} from '../src/security/secure-items';
import { ensureInstallation, resetWallet } from '../src/security/wallet-reset';
import { i18n } from '../src/i18n';
import {
  INSTALLATION_ID,
  freshInstall,
  secureStore,
  seedOnboardedWithoutSecurity,
  seedPinWithoutKey,
  TEST_PIN,
} from './setup-state';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const INDEX_0 = 'univault.holderKeyIndex.0';
const getItem = SecureStore.getItemAsync as jest.Mock;
const setItem = SecureStore.setItemAsync as jest.Mock;
const deleteItem = SecureStore.deleteItemAsync as jest.Mock;
const real = {
  get: getItem.getMockImplementation()!,
  set: setItem.getMockImplementation()!,
  del: deleteItem.getMockImplementation()!,
};
const asyncGet = AsyncStorage.getItem as jest.Mock;

afterEach(() => {
  getItem.mockImplementation(real.get);
  setItem.mockImplementation(real.set);
  deleteItem.mockImplementation(real.del);
  jest.restoreAllMocks();
});

/** Reading `key` always fails; everything else works (a damaged item). */
function unreadable(key: string, message = 'Could not decrypt the value') {
  getItem.mockImplementation(async (k: string, ...rest: unknown[]) => {
    if (k === key) throw new Error(message);
    return real.get(k, ...rest);
  });
}
/** The whole store fails (a locked phone). */
function storeDown() {
  const fail = async () => {
    throw new Error('User interaction is not allowed.');
  };
  getItem.mockImplementation(fail);
  setItem.mockImplementation(fail);
  deleteItem.mockImplementation(fail);
}
function storeUp() {
  getItem.mockImplementation(real.get);
  setItem.mockImplementation(real.set);
  deleteItem.mockImplementation(real.del);
}
const univaultItems = () => [...secureStore.keys()].filter((k) => k.startsWith('univault.'));
const open = (initialUrl: string = ROUTES.home) => renderRouter(APP_DIR, { initialUrl });
const deletedKeys = () => deleteItem.mock.calls.map(([key]) => key as string);

describe('reading a secure-store item', () => {
  it('a value, or null for none', async () => {
    expect(await readSecureItem(PIN_VERIFIER_KEY)).toMatchObject({ state: 'ok' });
    expect(await readSecureItem('univault.none')).toEqual({ state: 'ok', value: null });
  });

  it('one failed read is retried', async () => {
    getItem.mockRejectedValueOnce(new Error('busy'));
    expect(await readSecureItem('univault.none')).toEqual({ state: 'ok', value: null });
    expect(getItem).toHaveBeenCalledTimes(2);
    expect(setItem).not.toHaveBeenCalled(); // no probe needed
  });

  it('keeps failing while the store works → damaged; the probe leaves nothing behind', async () => {
    const before = new Map(secureStore);
    unreadable(PIN_VERIFIER_KEY);
    expect(await readSecureItem(PIN_VERIFIER_KEY)).toEqual({ state: 'damaged' });
    expect(new Map(secureStore)).toEqual(before);
    expect(deletedKeys()).toEqual([SECURE_ITEMS.probe]);
    for (const [, , options] of setItem.mock.calls) expect(options).toEqual(SECURE_STORE_OPTIONS);
  });

  it('keeps failing and the store does not work → unavailable, nothing deleted', async () => {
    const before = new Map(secureStore);
    storeDown();
    expect(await readSecureItem(PIN_VERIFIER_KEY)).toEqual({ state: 'unavailable' });
    expect(new Map(secureStore)).toEqual(before);
  });

  it('a probe that reads back something else is a store that does not work', async () => {
    getItem.mockResolvedValue(null);
    expect(await secureStoreWorks()).toBe(false);
  });

  it('works again after the probe (the phone was just unlocked) → the value', async () => {
    getItem.mockRejectedValueOnce(new Error('locked')).mockRejectedValueOnce(new Error('locked'));
    expect(await readSecureItem(PIN_VERIFIER_KEY)).toMatchObject({ state: 'ok' });
  });

  it('iOS "User interaction is not allowed" is never damage', async () => {
    unreadable(PIN_VERIFIER_KEY, 'Caused by: User interaction is not allowed.');
    expect(await readSecureItem(PIN_VERIFIER_KEY)).toEqual({ state: 'unavailable' });
  });
});

describe('security status', () => {
  it('PIN verifier: none, valid, damaged (malformed or unreadable), unavailable', async () => {
    expect(await readPinVerifierState()).toBe('valid');
    secureStore.set(PIN_VERIFIER_KEY, '{"v":1}');
    expect(await readPinVerifierState()).toBe('damaged');
    unreadable(PIN_VERIFIER_KEY);
    expect(await readPinVerifierState()).toBe('damaged');
    storeDown();
    expect(await readPinVerifierState()).toBe('unavailable');
    storeUp();
    secureStore.delete(PIN_VERIFIER_KEY);
    expect(await readPinVerifierState()).toBe('none');
  });

  it('complete, key-missing and fresh', async () => {
    expect(await readSecurityStatus()).toBe('complete');
    await seedPinWithoutKey();
    expect(await readSecurityStatus()).toBe('key-missing');
    await seedOnboardedWithoutSecurity();
    expect(await readSecurityStatus()).toBe('fresh');
  });

  it('no verifier but keys (Android answers null for an item it cannot decrypt) → damaged', async () => {
    secureStore.delete(PIN_VERIFIER_KEY);
    expect(await readSecurityStatus()).toBe('damaged');
  });

  it('a verifier with only credential keys (the installation key is gone) → damaged', async () => {
    await seedPinWithoutKey();
    await createKey('credential');
    expect(await readSecurityStatus()).toBe('damaged');
  });

  it('damaged verifier, with and without keys; damaged index', async () => {
    secureStore.set(PIN_VERIFIER_KEY, 'x');
    expect(await readSecurityStatus()).toBe('damaged');
    await seedPinWithoutKey();
    secureStore.set(PIN_VERIFIER_KEY, 'x');
    expect(await readSecurityStatus()).toBe('damaged');
    await seedPinWithoutKey();
    await createKey('installation');
    secureStore.set(INDEX_0, '{');
    expect(await readSecurityStatus()).toBe('damaged');
  });

  it('unavailable wins: damaged verifier but an index that cannot be read now', async () => {
    secureStore.set(PIN_VERIFIER_KEY, 'x');
    const locked = 'User interaction is not allowed.';
    unreadable(INDEX_0, locked);
    expect(await readSecurityStatus()).toBe('unavailable');
  });

  it('createFirstPin writes only on a fresh wallet', async () => {
    const NEW = '903618';
    expect(await createFirstPin(NEW)).toBe('complete');
    expect(await verifyPin(TEST_PIN)).toBe(true);
    secureStore.delete(PIN_VERIFIER_KEY);
    expect(await createFirstPin(NEW)).toBe('damaged');
    expect(secureStore.has(PIN_VERIFIER_KEY)).toBe(false);
    storeDown();
    expect(await createFirstPin(NEW)).toBe('unavailable');
    storeUp();
    await seedOnboardedWithoutSecurity();
    expect(await createFirstPin(NEW)).toBe('fresh');
    expect(await verifyPin(NEW)).toBe(true);
  });
});

describe('Recovery', () => {
  const damages: [string, () => void][] = [
    ['a malformed verifier', () => secureStore.set(PIN_VERIFIER_KEY, 'x')],
    ['an unreadable verifier', () => unreadable(PIN_VERIFIER_KEY)],
    ['a missing verifier', () => secureStore.delete(PIN_VERIFIER_KEY)],
    ['a malformed index', () => secureStore.set(INDEX_0, '{')],
    ['a missing index page', () => secureStore.delete(INDEX_0)],
  ];

  it.each(damages)('%s: the Recovery screen, never a new PIN', async (_name, damage) => {
    damage();
    await open(ROUTES.setupSecurity); // a deep link to setup does not get past it
    expect(await screen.findByTestId('recovery-screen', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(en.startup.damaged.body)).toBeOnTheScreen();
    expect(screen.queryByTestId('setup-start')).toBeNull();
    expect(screen.queryByTestId('credentials-screen')).toBeNull();
    // the single action
    expect(screen.getAllByRole('button').map((b) => b.props.testID)).toEqual(['recovery-reset']);
  });

  it('says exactly what the holder has to do', () => {
    expect(en.startup.damaged.body).toBe(
      'UniVault’s security data is damaged. To protect your credentials, the wallet needs to be reset. You’ll set up a new PIN and ask the organisations to issue your credentials again.',
    );
    expect(en.startup.unavailable.body).toBe('Unlock your phone and try again.');
  });

  it('also when onboarding is not done', async () => {
    await AsyncStorage.removeItem(PREFERENCE_KEYS.onboardingCompleted);
    secureStore.delete(PIN_VERIFIER_KEY);
    await open();
    expect(await screen.findByTestId('recovery-screen', {}, SLOW)).toBeOnTheScreen();
  });

  it('Reset wallet: asks, deletes everything with the prefix, keeps language and appearance, opens onboarding', async () => {
    for (let i = 0; i < 3; i++) await createKey('credential');
    for (const key of Object.values(SECURE_ITEMS)) secureStore.set(key, 'x'); // verifier damaged too
    await AsyncStorage.setItem(PREFERENCE_KEYS.language, 'en');
    await AsyncStorage.setItem(PREFERENCE_KEYS.appearance, 'dark');
    secureStore.set('other-app-data', 'kept');
    const u = userEvent.setup();
    await open();
    await u.press(await screen.findByTestId('recovery-reset', {}, SLOW));
    expect(screen.getByText(en.startup.damaged.confirmMessage)).toBeOnTheScreen();
    expect(univaultItems()).not.toEqual([]); // not before the confirmation
    await u.press(screen.getByTestId('recovery-dialog-confirm'));

    expect(await screen.findByTestId('onboarding-language', {}, SLOW)).toBeOnTheScreen();
    expect(univaultItems()).toEqual([]);
    expect(secureStore.get('other-app-data')).toBe('kept');
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.onboardingCompleted)).toBeNull();
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.privacyAcknowledgedAt)).toBeNull();
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.language)).toBe('en');
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.appearance)).toBe('dark');
    const id = await AsyncStorage.getItem(PREFERENCE_KEYS.installationId);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(id).not.toBe(INSTALLATION_ID);
  });

  it('Cancel deletes nothing', async () => {
    secureStore.set(PIN_VERIFIER_KEY, 'x');
    const before = new Map(secureStore);
    const u = userEvent.setup();
    await open();
    await u.press(await screen.findByTestId('recovery-reset', {}, SLOW));
    await u.press(screen.getByTestId('recovery-dialog-cancel'));
    expect(new Map(secureStore)).toEqual(before);
    expect(screen.getByTestId('recovery-screen')).toBeOnTheScreen();
  });

  it('a failed reset says so and can be repeated', async () => {
    secureStore.set(PIN_VERIFIER_KEY, 'x');
    const u = userEvent.setup();
    await open();
    await u.press(await screen.findByTestId('recovery-reset', {}, SLOW));
    storeDown();
    await u.press(screen.getByTestId('recovery-dialog-confirm'));
    expect(await screen.findByTestId('recovery-failed', {}, SLOW)).toBeOnTheScreen();
    expect(secureStore.get(PIN_VERIFIER_KEY)).toBe('x');
    storeUp();
    await u.press(screen.getByTestId('recovery-reset'));
    await u.press(screen.getByTestId('recovery-dialog-confirm'));
    expect(await screen.findByTestId('onboarding-language', {}, SLOW)).toBeOnTheScreen();
  });

  it('in Sinhala', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.language, 'si');
    secureStore.set(PIN_VERIFIER_KEY, 'x');
    await open();
    expect(await screen.findByText(si.startup.damaged.body, {}, SLOW)).toBeOnTheScreen();
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  });

  it('damage found while setup completes: Recovery', async () => {
    await seedPinWithoutKey();
    const u = userEvent.setup();
    await open();
    await u.press(await screen.findByTestId('setup-finish', {}, SLOW));
    await screen.findByTestId('pin-prompt');
    for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
    await screen.findByTestId('setup-saving', {}, SLOW);
    secureStore.delete(PIN_VERIFIER_KEY);
    expect(await screen.findByTestId('recovery-screen', {}, SLOW)).toBeOnTheScreen();
  });
});

describe('secure store unavailable', () => {
  it('"Unlock your phone and try again": nothing deleted; afterwards the wallet opens LOCKED', async () => {
    jest.spyOn(appInfo, 'lockOnAppStart').mockReturnValue(true);
    const before = new Map(secureStore);
    storeDown();
    const u = userEvent.setup();
    await open(ROUTES.credentials);
    expect(await screen.findByTestId('unavailable-screen', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(en.startup.unavailable.body)).toBeOnTheScreen();
    expect(screen.queryByTestId('recovery-reset')).toBeNull();
    await u.press(screen.getByTestId('unavailable-retry')); // still locked
    await waitFor(() => expect(screen.getByTestId('unavailable-retry')).toBeEnabled(), SLOW);
    expect(new Map(secureStore)).toEqual(before);
    expect(deleteItem.mock.calls.filter(([key]) => key !== SECURE_ITEMS.probe)).toEqual([]);

    storeUp();
    await u.press(screen.getByTestId('unavailable-retry'));
    expect(await screen.findByTestId('lock-screen', {}, SLOW)).toBeOnTheScreen();
    expect(new Map(secureStore)).toEqual(before);
  });

  it('a lock screen whose PIN verifier is gone shows Recovery instead of staying locked', async () => {
    jest.spyOn(appInfo, 'lockOnAppStart').mockReturnValue(true);
    const u = userEvent.setup();
    await open(ROUTES.credentials);
    await u.press(await screen.findByTestId('pin-prompt-cancel'));
    secureStore.delete(PIN_VERIFIER_KEY);
    await u.press(await screen.findByTestId('lock-unlock'));
    expect(await screen.findByTestId('recovery-screen', {}, SLOW)).toBeOnTheScreen();
  });
});

describe('fresh-install detection', () => {
  it('a missing installationId: the old secure-store items are wiped, then onboarding', async () => {
    await createKey('credential');
    secureStore.set(SECURE_ITEMS.biometricEnabled, 'true');
    await AsyncStorage.removeItem(PREFERENCE_KEYS.installationId); // onboarding flags still there
    await open(ROUTES.credentials);
    expect(await screen.findByTestId('onboarding-language', {}, SLOW)).toBeOnTheScreen();
    expect(univaultItems()).toEqual([]);
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.installationId)).toMatch(/^[0-9a-f]{32}$/);
  });

  it('a damaged left-over is wiped too, without Recovery', async () => {
    secureStore.set(INDEX_0, '{"damaged');
    await AsyncStorage.clear();
    await open();
    expect(await screen.findByTestId('onboarding-language', {}, SLOW)).toBeOnTheScreen();
    expect(univaultItems()).toEqual([]);
  });

  it('an existing installationId: no wipe', async () => {
    const before = new Map(secureStore);
    await open();
    expect(await screen.findByTestId('credentials-screen')).toBeOnTheScreen();
    expect(new Map(secureStore)).toEqual(before);
    expect(deleteItem).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.installationId)).toBe(INSTALLATION_ID);
  });

  it('the first start of a fresh install gets one installationId, kept by the next start', async () => {
    await freshInstall();
    expect(await ensureInstallation()).toBe(true);
    const id = await AsyncStorage.getItem(PREFERENCE_KEYS.installationId);
    expect(await ensureInstallation()).toBe(true);
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.installationId)).toBe(id);
  });

  it('an installationId that cannot be READ is not a missing one: no wipe', async () => {
    const before = new Map(secureStore);
    asyncGet.mockRejectedValueOnce(new Error('disk'));
    expect(await ensureInstallation()).toBe(false);
    expect(new Map(secureStore)).toEqual(before);
  });

  it('while the secure store is unavailable nothing is wiped and no installationId is created', async () => {
    const before = new Map(secureStore);
    await AsyncStorage.removeItem(PREFERENCE_KEYS.installationId);
    storeDown();
    await open();
    expect(await screen.findByTestId('unavailable-screen', {}, SLOW)).toBeOnTheScreen();
    expect(new Map(secureStore)).toEqual(before);
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.installationId)).toBeNull();
  });

  it('an interrupted reset is finished at the next start', async () => {
    deleteItem.mockImplementation(async (key: string, ...rest: unknown[]) => {
      if (key === SECURE_ITEMS.pinVerifier) throw new Error('keystore');
      return real.del(key, ...rest);
    });
    expect(await resetWallet()).toBe(false);
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.installationId)).toBeNull();
    expect(secureStore.has(PIN_VERIFIER_KEY)).toBe(true);
    storeUp();
    expect(await ensureInstallation()).toBe(true);
    expect(univaultItems()).toEqual([]);
  });

  it('without an installationId saved, the reset is not done', async () => {
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    expect(await resetWallet()).toBe(false);
    (AsyncStorage.multiRemove as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    expect(await resetWallet()).toBe(false);
    jest.spyOn(cryptoSetup, 'secureRandomBytes').mockImplementationOnce(() => {
      throw new Error('no randomness');
    });
    expect(await resetWallet()).toBe(false);
    expect(await resetWallet()).toBe(true);
  });

  it('a failure of the key wipe is a failure of the reset', async () => {
    deleteItem.mockImplementation(async (key: string, ...rest: unknown[]) => {
      if (key.startsWith('univault.holderKey.')) throw new Error('keystore');
      return real.del(key, ...rest);
    });
    expect(await resetWallet()).toBe(false);
    expect(await listKeys()).toHaveLength(1);
  });
});

describe('secure-store names', () => {
  it('every secure-store key starts with the prefix, and no file writes a name of its own', () => {
    for (const key of Object.values(SECURE_ITEMS))
      expect(key.startsWith(SECURE_STORE_PREFIX)).toBe(true);
    const root = join(__dirname, '..');
    const files = ['src', 'app'].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => join(dir, file).replaceAll('\\', '/')),
    );
    const using = files.filter((file) =>
      readFileSync(join(root, file), 'utf8').includes("from 'expo-secure-store'"),
    );
    // a new file here must use SECURE_ITEMS (or keys.ts), so that the wipe knows its items
    expect(using.sort()).toEqual([
      'src/security/biometrics.ts',
      'src/security/keys.ts',
      'src/security/pin.ts',
      'src/security/secure-items.ts',
      'src/security/wallet-reset.ts',
      'src/vault/vault.ts',
    ]);
    for (const file of using) {
      const code = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      const literals = code.match(/['"`]univault\.[^'"`]*['"`]/g) ?? [];
      expect([file, literals]).toEqual([
        file,
        file === 'src/security/secure-items.ts' ? ["'univault.'"] : [],
      ]);
    }
  });
});
