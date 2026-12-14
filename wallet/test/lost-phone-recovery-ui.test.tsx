/**
 * The recovery screens on the REAL app/ tree (Decision 091; mobile-wallet.md §33): the Settings row and the onboarding
 * link, the explanation, the owner's PIN before a request, the code (large, spelled for screen readers, Copy, QR,
 * expiry), the waiting list, Restore with ONE PIN for the batch, a failure with Try again, the confirmation with the
 * old key's switch-off time and the link to the credential, Cancel, and the expired state. The flow itself:
 * test/lost-phone-recovery.test.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { renderRouter } from 'expo-router/testing-library';
import { join } from 'node:path';
import * as appInfo from '../src/config/app-info';
import { en } from '../src/i18n/locales/en';
import { formatDate } from '../src/lib/format';
import { PREFERENCE_KEYS } from '../src/lib/preferences';
import { ROUTES } from '../src/navigation/routes';
import { getRecoveryState } from '../src/recovery/recovery';
import { spokenCode } from '../src/recovery/use-recovery';
import * as vault from '../src/vault/vault';
import { CODE, FakeMailbox, PLATFORM_API } from './recovery-helpers';
import { freshInstall, TEST_PIN } from './setup-state';

jest.mock('../src/lib/timing', () => ({
  ...jest.requireActual<object>('../src/lib/timing'),
  PROCESSING_MIN_MS: 0,
}));

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const realFetch = globalThis.fetch;
const ORIGINAL_API = process.env.EXPO_PUBLIC_API_BASE_URL;
let mailbox: FakeMailbox;

beforeEach(() => {
  process.env.EXPO_PUBLIC_API_BASE_URL = PLATFORM_API;
  mailbox = new FakeMailbox();
  globalThis.fetch = mailbox.fetch as unknown as typeof fetch;
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (ORIGINAL_API === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
  else process.env.EXPO_PUBLIC_API_BASE_URL = ORIGINAL_API;
  jest.restoreAllMocks();
});

const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
type User = ReturnType<typeof user>;

async function enterPin(u: User) {
  await screen.findByTestId('pin-prompt', {}, SLOW);
  for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
}

/** Pull to refresh on the recovery screen. */
async function pull() {
  const scroll = screen.getByTestId('recovery-screen-scroll');
  await act(async () => {
    await (scroll.props.refreshControl.props.onRefresh as () => Promise<void> | void)();
  });
}

/** The screen with a request made through it (explanation → PIN → code). */
async function withRequest(u: User) {
  await renderRouter(APP_DIR, { initialUrl: ROUTES.recovery });
  await u.press(await screen.findByTestId('recovery-start', {}, SLOW));
  await enterPin(u);
  await screen.findByTestId('recovery-code', {}, SLOW);
}

describe('entry points', () => {
  it('Settings → "Recover credentials from a lost phone" opens the explanation', async () => {
    const u = user();
    await renderRouter(APP_DIR, { initialUrl: ROUTES.settings });
    await u.press(await screen.findByTestId('settings-recovery'));
    expect(await screen.findByTestId('recovery-explain')).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.recovery);
    expect(screen.getByText(en.recovery.explain.title)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: en.recovery.start })).toBeOnTheScreen();
    expect(mailbox.requests).toEqual([]); // opening it sends nothing
  });

  it('a holder who chose "Restoring after losing a phone?" lands on the recovery screen once after setup', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.recoveryIntent, 'true');
    await renderRouter(APP_DIR, { initialUrl: ROUTES.credentials });
    await waitFor(() => expect(screen).toHavePathname(ROUTES.recovery), SLOW);
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.recoveryIntent)).toBeNull();
  });
});

describe('onboarding', () => {
  it('"Restoring after losing a phone?" explains, and Continue keeps the wish and goes back to the steps', async () => {
    const u = user();
    await freshInstall();
    await renderRouter(APP_DIR, { initialUrl: ROUTES.onboardingWelcome });
    await u.press(await screen.findByTestId('onboarding-restoring', {}, SLOW));
    expect(await screen.findByTestId('onboarding-recovery-screen')).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.onboardingRecovery);
    expect(screen.getByText(en.onboarding.recovery.first)).toBeOnTheScreen();
    await u.press(screen.getByTestId('onboarding-recovery-continue'));
    await screen.findByTestId('onboarding-welcome');
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.recoveryIntent)).toBe('true');
    expect(mailbox.requests).toEqual([]); // nothing is sent before the wallet is set up
  });
});

describe('opening the screen', () => {
  it('a request that cannot be read shows an error with Try again, never a new request', async () => {
    const u = user();
    const read = jest.spyOn(vault, 'recoveryRequest').mockRejectedValue(new Error('locked'));
    await renderRouter(APP_DIR, { initialUrl: ROUTES.recovery });
    expect(await screen.findByTestId('recovery-load-failed', {}, SLOW)).toHaveTextContent(
      en.recovery.loadFailed,
      { exact: false },
    );
    expect(screen.queryByTestId('recovery-start')).toBeNull();
    read.mockRestore();
    await u.press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByTestId('recovery-explain')).toBeOnTheScreen();
  });
});

describe('creating a request', () => {
  it('asks for THIS wallet’s PIN first; cancelling creates nothing', async () => {
    const u = user();
    await renderRouter(APP_DIR, { initialUrl: ROUTES.recovery });
    await u.press(await screen.findByTestId('recovery-start', {}, SLOW));
    await screen.findByTestId('pin-prompt', {}, SLOW);
    await u.press(screen.getByRole('button', { name: /cancel/i }));
    expect(await screen.findByTestId('recovery-start-problem')).toHaveTextContent(
      en.recovery.authFailed.cancelled,
    );
    expect(mailbox.requests).toEqual([]);
  });

  it('shows the code large, spelled for screen readers, with Copy, a QR code and its expiry', async () => {
    const u = user();
    await withRequest(u);
    const code = screen.getByTestId('recovery-code');
    expect(code).toHaveTextContent(CODE);
    expect(code.props.accessibilityLabel).toBe(`Recovery code: ${spokenCode(CODE)}`);
    expect(spokenCode(CODE)).toBe('R Q, 7 K 3 M, 9 Q X 2');
    expect(screen.getByLabelText(en.recovery.qrLabel)).toBeOnTheScreen();
    expect(screen.getByText(en.recovery.giveCode)).toBeOnTheScreen();
    expect(screen.getByTestId('recovery-expiry')).toHaveTextContent(
      `The code works until ${formatDate(mailbox.expiresAt, 'en')}.`,
    );
    expect(screen.getByTestId('recovery-no-items')).toBeOnTheScreen();
    await u.press(screen.getByTestId('recovery-copy'));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(CODE);
  });

  it('a failure to reach UniVault is said in words, and nothing is kept', async () => {
    const u = user();
    mailbox.createAnswer = 'offline';
    await renderRouter(APP_DIR, { initialUrl: ROUTES.recovery });
    await u.press(await screen.findByTestId('recovery-start', {}, SLOW));
    await enterPin(u);
    expect(await screen.findByTestId('recovery-start-problem')).toHaveTextContent(
      en.recovery.problems.network,
    );
    expect(getRecoveryState().record).toBeNull();
  });
});

describe('waiting, restoring and the confirmation', () => {
  it('opened → approved → Restore (ONE PIN) → "… restored. Your old phone’s key was switched off on …" → the credential', async () => {
    const u = user();
    const item = mailbox.add('Serendib Trading');
    await withRequest(u);
    await waitFor(() =>
      expect(screen.getByTestId(`recovery-item-state-${item.itemId}`)).toHaveTextContent(
        en.recovery.itemStates.opened,
        { exact: false },
      ),
    );

    mailbox.approve(item);
    // pull to refresh
    await pull();
    await waitFor(() =>
      expect(screen.getByTestId(`recovery-item-state-${item.itemId}`)).toHaveTextContent(
        en.recovery.itemStates.ready,
        { exact: false },
      ),
    );

    await u.press(screen.getByTestId('recovery-restore'));
    await enterPin(u);
    const confirmation = await screen.findByTestId(
      `recovery-confirmation-${item.itemId}`,
      {},
      SLOW,
    );
    expect(
      within(confirmation).getByText(
        'Employment credential (Serendib Trading) restored. Your old phone’s key was switched off on 14 Dec 2026, 10:42.',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('recovery-finish')).toBeOnTheScreen();
    await u.press(within(confirmation).getByRole('button', { name: en.recovery.openCredential }));
    const vaultId = getRecoveryState().record!.items[0]!.vaultId!;
    await waitFor(() => expect(screen).toHavePathname(ROUTES.credential(vaultId)));
  });

  it('a credential that could not be restored says why, and Try again restores it with a fresh offer', async () => {
    const u = user();
    const item = mailbox.add('Lanka Bank');
    await withRequest(u);
    const failing = mailbox.approve(item);
    failing.on('token', () => ({ status: 400, json: { error: 'invalid_grant' } }));
    await pull();
    await u.press(await screen.findByTestId('recovery-restore'));
    await enterPin(u);
    expect(
      await screen.findByTestId(`recovery-item-failed-${item.itemId}`, {}, SLOW),
    ).toHaveTextContent(en.recovery.failures.used);
    mailbox.approve(item);
    await u.press(screen.getByTestId('recovery-retry'));
    await enterPin(u);
    expect(
      await screen.findByTestId(`recovery-confirmation-${item.itemId}`, {}, SLOW),
    ).toBeOnTheScreen();
  });

  it('offline: the last known list stays with "could not check"', async () => {
    const u = user();
    const item = mailbox.add('Serendib Trading');
    await withRequest(u);
    await screen.findByTestId(`recovery-item-${item.itemId}`);
    mailbox.pollAnswer = 'offline';
    await pull();
    expect(await screen.findByTestId('recovery-check-failed')).toBeOnTheScreen();
    expect(screen.getByTestId(`recovery-item-${item.itemId}`)).toBeOnTheScreen();
  });
});

describe('restoring: more', () => {
  it('cancelling the PIN of Restore restores nothing and says why', async () => {
    const u = user();
    const item = mailbox.add('Serendib Trading');
    await withRequest(u);
    mailbox.approve(item);
    await pull();
    await u.press(await screen.findByTestId('recovery-restore'));
    const prompt = await screen.findByTestId('pin-prompt', {}, SLOW);
    await u.press(within(prompt).getByRole('button', { name: /cancel/i }));
    expect(await screen.findByTestId('toast-message')).toHaveTextContent(
      en.recovery.authFailed.cancelled,
    );
    expect(screen.getByTestId('recovery-restore')).toBeOnTheScreen();
    expect(getRecoveryState().results).toEqual({});
  });

  it('a restored organisation links to its credential, and Finish ends the request', async () => {
    const u = user();
    const item = mailbox.add('Serendib Trading');
    await withRequest(u);
    mailbox.approve(item);
    await pull();
    await u.press(await screen.findByTestId('recovery-restore'));
    await enterPin(u);
    await screen.findByTestId(`recovery-confirmation-${item.itemId}`, {}, SLOW);
    expect(screen.getByTestId(`recovery-item-open-${item.itemId}`)).toBeOnTheScreen();
    await u.press(screen.getByTestId('recovery-finish'));
    expect(await screen.findByTestId('recovery-ended-fulfilled')).toBeOnTheScreen();
    expect(screen.getByText(en.recovery.ended.fulfilled)).toBeOnTheScreen();
    await u.press(screen.getByTestId(`recovery-item-open-${item.itemId}`));
    const vaultId = getRecoveryState().record!.items[0]!.vaultId!;
    await waitFor(() => expect(screen).toHavePathname(ROUTES.credential(vaultId)));
  });
});

describe('ending', () => {
  it('Cancel → Cancel in the dialog keeps the request', async () => {
    const u = user();
    await withRequest(u);
    await u.press(screen.getByTestId('recovery-cancel'));
    const dialog = await screen.findByTestId('recovery-cancel-dialog');
    await u.press(within(dialog).getByRole('button', { name: en.common.cancel }));
    await waitFor(() => expect(screen.queryByTestId('recovery-cancel-dialog')).toBeNull());
    expect(screen.getByTestId('recovery-code')).toBeOnTheScreen();
    expect(getRecoveryState().record).toMatchObject({ status: 'open' });
  });

  it('Cancel asks first, then the code stops working and a new one can be made', async () => {
    const u = user();
    await withRequest(u);
    await u.press(screen.getByTestId('recovery-cancel'));
    const dialog = await screen.findByTestId('recovery-cancel-dialog');
    expect(within(dialog).getByText(en.recovery.cancelMessage)).toBeOnTheScreen();
    await u.press(within(dialog).getByRole('button', { name: en.recovery.cancelConfirm }));
    await screen.findByTestId('recovery-ended-cancelled');
    expect(screen.getByText(en.recovery.ended.cancelled)).toBeOnTheScreen();
    expect(screen.queryByTestId('recovery-code')).toBeNull();
    await u.press(screen.getByTestId('recovery-start-again'));
    expect(await screen.findByTestId('recovery-explain')).toBeOnTheScreen();
  });

  it('an expired request says so', async () => {
    const u = user();
    await withRequest(u);
    mailbox.pollAnswer = 404;
    await pull();
    await screen.findByTestId('recovery-ended-expired');
    expect(screen.getByText(en.recovery.ended.expired)).toBeOnTheScreen();
  });
});

describe('History', () => {
  it('a restored credential is listed as "Restored", with the organisation (names only)', async () => {
    const u = user();
    const item = mailbox.add('Serendib Trading');
    await withRequest(u);
    mailbox.approve(item);
    await pull();
    await u.press(await screen.findByTestId('recovery-restore'));
    await enterPin(u);
    await screen.findByTestId(`recovery-confirmation-${item.itemId}`, {}, SLOW);
    const [entry] = (await vault.activity()).filter((e) => e.kind === 'recovery');
    expect(entry).toBeDefined();
    await u.press(screen.getByTestId('tab-history'));
    const row = await screen.findByTestId(`history-${entry!.id}`, {}, SLOW);
    expect(within(row).getByText(en.history.badges.restored)).toBeOnTheScreen();
    await u.press(row);
    expect(await screen.findByText(en.history.detail.explain.restored)).toBeOnTheScreen();
    expect(screen.getByText(en.history.detail.organisationTitle)).toBeOnTheScreen();
    expect(screen.queryByText(en.history.detail.purposeTitle)).toBeNull();
    expect(screen.getAllByText('Serendib Trading').length).toBeGreaterThan(0);
  });
});
