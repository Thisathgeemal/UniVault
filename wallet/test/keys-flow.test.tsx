/**
 * The installation key in the app (Decision 027), on the REAL app/ tree: created behind "Securing
 * your PIN…" before the biometric step, never a PIN in front of existing keys, a plain error with Try again
 * when it fails, the gate closed without it, a PIN without a key finished only with the PIN, Reset
 * onboarding deleting every key, and the Diagnostics "Holder keys" card.
 */
import { screen, userEvent, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { renderRouter } from 'expo-router/testing-library';
import { join } from 'node:path';
import DiagnosticsScreen from '../app/(tabs)/settings/diagnostics';
import { en } from '../src/i18n/locales/en';
import { ROUTES } from '../src/navigation/routes';
import * as selfTest from '../src/security/key-self-test';
import * as keys from '../src/security/keys';
import { PIN_VERIFIER_KEY, verifyPin } from '../src/security/pin';
import * as setupFlow from '../src/security/setup-flow';
import { renderWithProviders } from './render';
import {
  secureStore,
  seedOnboardedWithoutSecurity,
  seedPinWithoutKey,
  TEST_PIN,
} from './setup-state';

const APP_DIR = join(__dirname, '..', 'app');
const NEW_PIN = '903618';
const SLOW = { timeout: 5000 };
const holderItems = () => [...secureStore.keys()].filter((k) => k.startsWith('univault.holderKey'));

afterEach(() => jest.restoreAllMocks());

async function typePin(pin: string, u: ReturnType<typeof userEvent.setup>) {
  for (const digit of pin) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
}

async function createPin(u: ReturnType<typeof userEvent.setup>) {
  await renderRouter(APP_DIR, { initialUrl: ROUTES.setupSecurity });
  await u.press(await screen.findByTestId('setup-start'));
  await typePin(NEW_PIN, u);
  await typePin(NEW_PIN, u);
}

describe('installation key in setup', () => {
  beforeEach(async () => {
    await seedOnboardedWithoutSecurity();
  });

  it('is created after the PIN is stored and before the biometric step, with nothing extra shown', async () => {
    const order: string[] = [];
    const set = SecureStore.setItemAsync as jest.Mock;
    const write = set.getMockImplementation()!;
    set.mockImplementation((key: string, ...rest: unknown[]) => {
      order.push(key.replace(/(holderKey\.).*/, '$1<kid>'));
      return write(key, ...rest) as Promise<void>;
    });
    const step = setupFlow.stepAfterPinCreated;
    jest.spyOn(setupFlow, 'stepAfterPinCreated').mockImplementation(async () => {
      order.push('biometric step');
      return step();
    });
    const u = userEvent.setup();
    await createPin(u);
    expect(await screen.findByText(en.setup.success.title, {}, SLOW)).toBeOnTheScreen();
    set.mockImplementation(write);
    expect(order).toEqual([
      PIN_VERIFIER_KEY,
      'univault.holderKeyIndex.0', // pending
      'univault.holderKeyNames.0',
      'univault.holderKey.<kid>',
      'univault.holderKeyIndex.0', // active
      'biometric step',
    ]);
    expect(screen.queryByText(/key/i)).toBeNull();
    await u.press(screen.getByTestId('setup-continue'));
    expect(await screen.findByTestId('credentials-screen')).toBeOnTheScreen();
    expect(await keys.listKeys()).toHaveLength(1);
  });

  it('keys that turn up before the PIN is saved: nothing written, Recovery instead', async () => {
    const u = userEvent.setup();
    await renderRouter(APP_DIR, { initialUrl: ROUTES.setupSecurity });
    await u.press(await screen.findByTestId('setup-start'));
    await typePin(NEW_PIN, u);
    const { kid } = await keys.createKey('credential');
    await typePin(NEW_PIN, u);
    expect(await screen.findByTestId('recovery-screen', {}, SLOW)).toBeOnTheScreen();
    expect(secureStore.has(PIN_VERIFIER_KEY)).toBe(false);
    expect((await keys.listKeys()).map((k) => k.kid)).toEqual([kid]);
  });

  it('a failure: plain error, the PIN kept, no way into the tabs; Try again finishes', async () => {
    jest
      .spyOn(keys, 'createKey')
      .mockRejectedValueOnce(new keys.HolderKeyError('RANDOMNESS_UNAVAILABLE'))
      .mockRejectedValueOnce(new keys.HolderKeyError('STORE_FAILED'));
    const u = userEvent.setup();
    await createPin(u);
    const button = await screen.findByTestId('setup-finish', {}, SLOW);
    expect(button).toHaveTextContent(en.common.tryAgain);
    expect(screen.getByTestId('setup-message')).toHaveTextContent(en.setup.notCompleted);
    expect(screen.queryByText(/randomness|key/i)).toBeNull(); // no technical detail
    expect(screen.queryByTestId('pin-pad')).toBeNull();
    expect(screen).toHavePathname(ROUTES.setupSecurity);
    expect(await verifyPin(NEW_PIN)).toBe(true);
    expect(await keys.getInstallationKey()).toBeNull();

    await u.press(button); // fails again: the same error
    await screen.findByTestId('setup-finish', {}, SLOW);
    expect(screen.getByTestId('setup-message')).toHaveTextContent(en.setup.notCompleted);

    await u.press(screen.getByTestId('setup-finish')); // no PIN asked: it was just created
    expect(await screen.findByText(en.setup.success.title, {}, SLOW)).toBeOnTheScreen();
    expect(await keys.getInstallationKey()).not.toBeNull();
    await u.press(screen.getByTestId('setup-continue'));
    expect(await screen.findByTestId('credentials-screen')).toBeOnTheScreen();
  });
});

describe('a PIN without an installation key', () => {
  beforeEach(async () => {
    await seedPinWithoutKey();
  });

  async function open(u: ReturnType<typeof userEvent.setup>) {
    await renderRouter(APP_DIR, { initialUrl: ROUTES.credentials });
    const button = await screen.findByTestId('setup-finish');
    expect(screen).toHavePathname(ROUTES.setupSecurity);
    await u.press(button);
    await screen.findByTestId('pin-prompt');
  }

  it('the gate opens setup, which offers no new PIN; the right PIN creates the key and opens the wallet', async () => {
    const u = userEvent.setup();
    await open(u);
    expect(screen.queryByTestId('setup-start')).toBeNull();
    await typePin(TEST_PIN, u);
    expect(await screen.findByTestId('credentials-screen', {}, SLOW)).toBeOnTheScreen();
    expect(await keys.getInstallationKey()).not.toBeNull();
    expect(await verifyPin(TEST_PIN)).toBe(true); // the same PIN
  });

  it('cancelling the PIN prompt creates nothing', async () => {
    const u = userEvent.setup();
    await open(u);
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await waitFor(() => expect(screen.queryByTestId('pin-prompt')).toBeNull());
    expect(screen.getByTestId('setup-finish')).toBeOnTheScreen();
    expect(holderItems()).toEqual([]);
  });

  it('a failure after the PIN keeps the gate closed; Try again needs no second PIN', async () => {
    const create = jest
      .spyOn(keys, 'createKey')
      .mockRejectedValueOnce(new keys.HolderKeyError('STORE_FAILED'))
      // "created", but not there when the gate checks
      .mockResolvedValueOnce({ kid: 'gone' });
    const u = userEvent.setup();
    await open(u);
    await typePin(TEST_PIN, u);
    await screen.findByText(en.common.tryAgain, {}, SLOW);
    await u.press(screen.getByTestId('setup-finish'));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2), SLOW);
    await screen.findByText(en.common.tryAgain, {}, SLOW);
    expect(screen).toHavePathname(ROUTES.setupSecurity);
    await u.press(screen.getByTestId('setup-finish'));
    expect(await screen.findByTestId('credentials-screen', {}, SLOW)).toBeOnTheScreen();
  });
});

describe('Reset onboarding', () => {
  async function reset(u: ReturnType<typeof userEvent.setup>) {
    await keys.createKey('credential');
    expect(holderItems()).toHaveLength(4); // 2 keys, 1 page, 1 names item
    await renderRouter(APP_DIR, { initialUrl: ROUTES.diagnostics });
    await u.press(await screen.findByTestId('reset-onboarding-button'));
    await u.press(screen.getByTestId('reset-onboarding-dialog-confirm'));
  }

  it('deletes every key and the index', async () => {
    await reset(userEvent.setup());
    expect(await screen.findByTestId('onboarding-language')).toBeOnTheScreen();
    expect(holderItems()).toEqual([]);
  });

  it('a key that cannot be deleted: not reset, can be tried again', async () => {
    const remove = SecureStore.deleteItemAsync as jest.Mock;
    const real = remove.getMockImplementation()!;
    remove.mockImplementation(async (key: string) => {
      if (key.startsWith('univault.holderKey.')) throw new Error('keystore');
      await real(key);
    });
    await reset(userEvent.setup());
    expect(await screen.findByText(en.diagnostics.resetFailed)).toBeOnTheScreen();
    remove.mockImplementation(real);
    expect(holderItems()).toHaveLength(4);
    expect(await keys.deleteAllKeys()).toBe(true);
  });
});

describe('Diagnostics: Holder keys', () => {
  it('shows public facts only: count, shortened kid, algorithm, date', async () => {
    const installation = (await keys.getInstallationKey())!;
    await renderWithProviders(<DiagnosticsScreen />);
    expect(await screen.findByTestId('holder-keys-count')).toHaveTextContent('1');
    const { kid } = installation;
    expect(screen.getByTestId('holder-keys-kid')).toHaveTextContent(
      `${kid.slice(0, 8)}…${kid.slice(-4)}`,
    );
    expect(screen.getByTestId('holder-keys-algorithm')).toHaveTextContent('ES256 (P-256)');
    expect(screen.getByTestId('holder-keys-created')).toHaveTextContent(/\d{4}/);
    expect(screen.getByTestId('holder-keys-result').props.accessibilityLabel).toBe(
      en.diagnostics.notRun,
    );
    const shown = JSON.stringify(screen.toJSON());
    expect(shown).not.toContain(secureStore.get(`univault.holderKey.${kid}`));
    expect(shown).not.toContain(kid);
  });

  it('the self-test passes and leaves the same keys', async () => {
    const before = new Map(secureStore);
    const u = userEvent.setup();
    await renderWithProviders(<DiagnosticsScreen />);
    await u.press(await screen.findByRole('button', { name: en.diagnostics.keysRun }));
    await waitFor(() =>
      expect(screen.getByTestId('holder-keys-result').props.accessibilityLabel).toBe(
        en.diagnostics.pass,
      ),
    );
    expect(await screen.findByRole('button', { name: en.diagnostics.keysRun })).toBeOnTheScreen();
    expect(new Map(secureStore)).toEqual(before);
    expect(screen.getByTestId('holder-keys-count')).toHaveTextContent('1');
  });

  it('a failed self-test shows its code; keys that can no longer be read are reported', async () => {
    jest.spyOn(selfTest, 'runKeySelfTest').mockImplementation(async () => {
      secureStore.set('univault.holderKeyIndex.0', '{');
      return { pass: false, durationMs: 4, failure: 'VERIFY_FAILED' };
    });
    const u = userEvent.setup();
    await renderWithProviders(<DiagnosticsScreen />);
    await u.press(await screen.findByTestId('run-key-self-test'));
    expect(await screen.findByText('Reason: VERIFY_FAILED')).toBeOnTheScreen();
    expect(await screen.findByTestId('holder-keys-unreadable')).toBeOnTheScreen();
  });

  it('no keys', async () => {
    await keys.deleteAllKeys();
    await renderWithProviders(<DiagnosticsScreen />);
    expect(await screen.findByTestId('holder-keys-count')).toHaveTextContent('0');
    expect(screen.getByTestId('holder-keys-kid')).toHaveTextContent(en.diagnostics.keysNone);
  });

  it('an index that cannot be read when the screen opens', async () => {
    secureStore.set('univault.holderKeyIndex.0', '{');
    await renderWithProviders(<DiagnosticsScreen />);
    expect(await screen.findByTestId('holder-keys-unreadable')).toHaveTextContent(
      en.diagnostics.keysUnreadable,
    );
  });
});
