/**
 * The Scan tab on the REAL app/ tree: the camera permission steps, when the camera runs (focused,
 * active, unlocked, nothing decoded yet), one code and then stop, torch, haptics, every problem, the
 * paste screen, the offer summary, and the pending offer: in memory only, cleared on lock / cancel /
 * leaving, never in logs, route params, storage or errors.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { useCameraPermissions } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { renderRouter } from 'expo-router/testing-library';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppState, Linking, type AppStateStatus } from 'react-native';
import * as appInfo from '../src/config/app-info';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { ROUTES } from '../src/navigation/routes';
import { permissionStep } from '../src/offers/camera-permission';
import * as parser from '../src/offers/parse-offer';
import { PRE_AUTHORIZED_GRANT } from '../src/offers/parse-offer';
import {
  clearPendingOffer,
  getPendingOffer,
  setPendingOffer,
  subscribePendingOffer,
  takePendingOffer,
} from '../src/offers/pending-offer';
import * as receiveFlow from '../src/offers/receive-flow';
import { isAuthActive } from '../src/security/auth-activity';
import { secureStore, TEST_PIN } from './setup-state';
import { documentFiles } from './vault-helpers';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const CODE = randomBytes(32).toString('base64url');
const ISSUER = 'http://192.168.1.20:4000/api/v1/issuers/employer-a';

const offer = (overrides: Record<string, unknown> = {}) => ({
  credential_issuer: ISSUER,
  credential_configuration_ids: ['EmploymentCredential', 'KYCCredential', 'LibraryCard'],
  grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE } },
  ...overrides,
});
const link = (value: unknown = offer()) =>
  `openid-credential-offer://?credential_offer=${encodeURIComponent(JSON.stringify(value))}`;

type Permission = { granted: boolean; status: string; canAskAgain: boolean };
const GRANTED = { granted: true, status: 'granted', canAskAgain: true };
const UNDETERMINED = { granted: false, status: 'undetermined', canAskAgain: true };
const DENIED = { granted: false, status: 'denied', canAskAgain: true };
const BLOCKED = { granted: false, status: 'denied', canAskAgain: false };
const request = jest.fn(async () => undefined as unknown);
const refresh = jest.fn(async () => undefined as unknown);
const allow = (permission: Permission | null) =>
  (useCameraPermissions as jest.Mock).mockReturnValue([permission, request, refresh]);

let appStateListeners: ((state: AppStateStatus) => void)[] = [];
beforeEach(() => {
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') appStateListeners.push(listener as (state: AppStateStatus) => void);
    return {
      remove: () => {
        appStateListeners = appStateListeners.filter((l) => l !== listener);
      },
    } as ReturnType<typeof AppState.addEventListener>;
  });
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
  allow(GRANTED);
});
afterEach(() => jest.restoreAllMocks());

const setAppState = (state: AppStateStatus) =>
  act(async () => appStateListeners.forEach((listener) => listener(state)));
const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
async function openScan() {
  const app = await renderRouter(APP_DIR, { initialUrl: ROUTES.scan });
  await screen.findByTestId('scan-screen');
  return app;
}
const camera = () => screen.queryByTestId('camera');
const detect = (data: string) =>
  act(async () => screen.getByTestId('camera').props.onBarcodeScanned({ data, type: 'qr' }));
async function lockNow(u: ReturnType<typeof user>) {
  await u.press(screen.getByTestId('tab-settings'));
  await u.press(await screen.findByTestId('settings-security'));
  await u.press(await screen.findByTestId('lock-now'));
  await screen.findByTestId('lock-screen');
}
async function unlock(u: ReturnType<typeof user>) {
  await u.press(screen.getByTestId('lock-unlock'));
  await screen.findByTestId('pin-prompt');
  for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
  await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull(), SLOW);
}

describe('camera permission', () => {
  it.each([
    [null, 'loading'],
    [UNDETERMINED, 'explain'],
    [DENIED, 'denied'],
    [BLOCKED, 'blocked'],
    [GRANTED, 'granted'],
  ] as const)('%j → %s', (permission, step) => {
    expect(permissionStep(permission)).toBe(step);
  });

  it('loading until it is known', async () => {
    allow(null);
    await openScan();
    expect(screen.getByTestId('scan-loading')).toBeOnTheScreen();
    expect(camera()).toBeNull();
  });

  it('never asked: explains first; Continue asks, as one of our own activities', async () => {
    allow(UNDETERMINED);
    const u = user();
    await openScan();
    expect(screen.getByTestId('scan-permission-explain')).toBeOnTheScreen();
    expect(screen.getByText(en.scan.permission.why)).toBeOnTheScreen();
    expect(en.scan.permission.why).toBe(
      'UniVault uses the camera only to scan QR codes from organisations. Nothing is recorded or saved.',
    );
    expect(request).not.toHaveBeenCalled();
    expect(camera()).toBeNull();
    // the system prompt may put the app in the background: that must not lock the wallet
    let during = false;
    request.mockImplementationOnce(async () => {
      during = isAuthActive();
    });
    await u.press(screen.getByRole('button', { name: en.scan.permission.continue }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(during).toBe(true);
    expect(isAuthActive()).toBe(false);
    expect(screen.getByTestId('scan-paste')).toBeOnTheScreen();
  });

  it('refused once: Try again asks again; a failing request is harmless', async () => {
    allow(DENIED);
    request.mockRejectedValueOnce(new Error('native'));
    refresh.mockRejectedValueOnce(new Error('native'));
    const u = user();
    await openScan();
    expect(screen.getByTestId('scan-permission-denied')).toBeOnTheScreen();
    await u.press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('scan-paste')).toBeOnTheScreen();
  });

  it('refused for good: Open settings; read again when the holder comes back', async () => {
    allow(BLOCKED);
    const open = jest.spyOn(Linking, 'openSettings').mockRejectedValueOnce(new Error('none'));
    const u = user();
    await openScan();
    expect(screen.getByTestId('scan-permission-blocked')).toBeOnTheScreen();
    expect(screen.getByTestId('scan-paste')).toBeOnTheScreen();
    await u.press(screen.getByRole('button', { name: en.scan.permission.openSettings }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
    const before = refresh.mock.calls.length;
    await setAppState('inactive');
    expect(refresh.mock.calls.length).toBe(before);
    await setAppState('active');
    expect(refresh.mock.calls.length).toBe(before + 1);
  });

  it('is asked for QR scanning only: no microphone', () => {
    const config = jest
      .requireActual<{ default: (c: unknown) => { plugins?: unknown[] } }>('../app.config')
      .default({ config: {} });
    expect(config.plugins).toContainEqual([
      'expo-camera',
      expect.objectContaining({ microphonePermission: false, recordAudioAndroid: false }),
    ]);
  });
});

describe('when the camera runs', () => {
  it('QR codes only, with a spoken viewfinder', async () => {
    await openScan();
    expect(camera()!.props.barcodeScannerSettings).toEqual({ barcodeTypes: ['qr'] });
    expect(screen.getByTestId('viewfinder').props.accessibilityLabel).toBe(
      'Camera viewfinder. Point at a QR code.',
    );
    expect(screen.getByText(en.scan.instruction)).toBeOnTheScreen();
  });

  it('stops on another tab and starts again', async () => {
    const u = user();
    await openScan();
    expect(camera()).not.toBeNull();
    await u.press(screen.getByTestId('tab-history'));
    expect(screen.queryByTestId('camera', { includeHiddenElements: true })).toBeNull();
    await u.press(screen.getByTestId('tab-scan'));
    expect(camera()).not.toBeNull();
  });

  it.each(['background', 'inactive'] as const)('stops when the app is %s', async (state) => {
    await openScan();
    await setAppState(state);
    expect(screen.queryByTestId('camera', { includeHiddenElements: true })).toBeNull();
  });

  it('stops when the wallet is locked, also while the tab stays focused', async () => {
    const u = user();
    await openScan();
    await setAppState('background');
    await setAppState('active'); // "Immediately": locked
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    expect(screen.queryByTestId('camera', { includeHiddenElements: true })).toBeNull();
    await waitFor(() => expect(screen.getByTestId('pin-prompt')).toBeOnTheScreen());
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await unlock(u);
    expect(camera()).not.toBeNull();
  });

  it('a camera that does not start: a plain message, Try again, and paste', async () => {
    const u = user();
    await openScan();
    await act(async () => screen.getByTestId('camera').props.onMountError({ message: 'x' }));
    expect(screen.getByText(en.scan.cameraFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('scan-paste')).toBeOnTheScreen();
    await u.press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(camera()).not.toBeNull();
  });

  it('the torch has a label and goes off after a code', async () => {
    const u = user();
    await openScan();
    expect(camera()!.props.enableTorch).toBe(false);
    await u.press(screen.getByRole('button', { name: en.scan.torchOn }));
    expect(camera()!.props.enableTorch).toBe(true);
    expect(screen.getByRole('button', { name: en.scan.torchOff })).toBeOnTheScreen();
    await detect('https://www.example.com/');
    await u.press(await screen.findByRole('button', { name: en.scan.again }));
    expect(camera()!.props.enableTorch).toBe(false);
  });
});

describe('one code, then stop', () => {
  it('the first code counts; the camera stops, the phone vibrates once, the summary opens', async () => {
    const parse = jest.spyOn(parser, 'parseOffer');
    (Haptics.notificationAsync as jest.Mock).mockRejectedValueOnce(new Error('none'));
    await openScan();
    const onCode = screen.getByTestId('camera').props.onBarcodeScanned;
    await act(async () => {
      for (let i = 0; i < 5; i++) onCode({ data: link(), type: 'qr' });
    });
    expect(await screen.findByTestId('offer-host')).toBeOnTheScreen();
    expect(parse).toHaveBeenCalledTimes(1);
    expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('camera', { includeHiddenElements: true })).toBeNull();
  });

  it('a code that cannot be used: stopped until "Scan again"', async () => {
    const u = user();
    await openScan();
    await detect('https://www.example.com/');
    expect(await screen.findByText(en.scan.problem['not-univault'])).toBeOnTheScreen();
    expect(camera()).toBeNull();
    expect(screen.queryByText(/example\.com/)).toBeNull(); // the scanned text is never shown
    await u.press(screen.getByRole('button', { name: en.scan.again }));
    expect(camera()).not.toBeNull();
  });

  it('… or until the holder comes back to the tab', async () => {
    const u = user();
    await openScan();
    await detect('text');
    await screen.findByTestId('scan-problem');
    await u.press(screen.getByTestId('tab-history'));
    await u.press(screen.getByTestId('tab-scan'));
    expect(camera()).not.toBeNull();
  });

  it.each([
    ['request-malformed', 'openid4vp://?client_id=x'],
    ['request-by-value', 'openid4vp://?client_id=x&request=eyJ'],
    ['request-not-supported', 'openid://?client_id=x&request_uri=https%3A%2F%2Fv.example%2Fr'],
    [
      'request-unsupported',
      'openid4vp://?client_id=x509_hash%3Aabc&request_uri=https%3A%2F%2Fv.example%2Fr',
    ],
    ['duplicate', 'openid4vp://?client_id=a&client_id=b&request_uri=https%3A%2F%2Fv.example%2Fr'],
    ['malformed', link({})],
    [
      'unsupported-tx-code',
      link(
        offer({ grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE, tx_code: {} } } }),
      ),
    ],
    ['unsupported-grant', link(offer({ grants: { authorization_code: {} } }))],
    ['insecure-issuer', link(offer({ credential_issuer: 'http://issuer.example.lk' }))],
    ['too-large', '7'.repeat(5000)],
    [
      'fetch-failed',
      'openid-credential-offer://?credential_offer_uri=https%3A%2F%2Fissuer.example%2Fo',
    ],
  ] as const)('%s: its own plain message', async (reason, data) => {
    const original = global.fetch;
    global.fetch = jest.fn(async () => {
      throw new Error(CODE);
    }) as unknown as typeof fetch;
    try {
      await openScan();
      await detect(data);
      expect(await screen.findByText(en.scan.problem[reason])).toBeOnTheScreen();
      expect(JSON.stringify(screen.toJSON())).not.toContain(CODE);
    } finally {
      global.fetch = original;
    }
  });

  it('release builds accept https issuers only', async () => {
    (appInfo.privateHttpOffersAllowed as jest.Mock).mockReturnValue(false);
    await openScan();
    await detect(link());
    expect(await screen.findByText(en.scan.problem['insecure-issuer'])).toBeOnTheScreen();
    jest.restoreAllMocks();
    expect(appInfo.privateHttpOffersAllowed()).toBe(__DEV__);
  });

  it('leaving while an offer is loading drops it', async () => {
    let finish: (result: parser.OfferResult) => void = () => undefined;
    let signal: AbortSignal | undefined;
    jest.spyOn(parser, 'parseOffer').mockImplementation((_raw, options) => {
      signal = options.signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const u = user();
    await openScan();
    await detect(link());
    expect(screen.getByTestId('scan-loading')).toBeOnTheScreen();
    await u.press(screen.getByTestId('tab-history'));
    expect(signal!.aborted).toBe(true);
    const value = {
      credentialIssuer: ISSUER,
      issuerHost: 'h',
      configurationIds: ['A'],
      preAuthorizedCode: CODE,
    };
    await act(async () => finish({ ok: true, offer: value }));
    expect(getPendingOffer()).toBeNull();
    expect(screen).toHavePathname(ROUTES.history);
  });
});

describe('offer summary', () => {
  async function openSummary() {
    const app = await openScan();
    await detect(link());
    await screen.findByTestId('offer-host');
    return app;
  }

  it('the host in large text, the full address, friendly types, the trust note', async () => {
    await openSummary();
    expect(screen).toHavePathname(ROUTES.offerSummary);
    expect(screen.getByTestId('offer-host')).toHaveTextContent('192.168.1.20:4000');
    expect(screen.getByTestId('offer-host').props.accessibilityRole).toBe('header');
    expect(screen.getByTestId('offer-url')).toHaveTextContent(ISSUER);
    expect(screen.getByText(en.credentialTypes.EmploymentCredential)).toBeOnTheScreen();
    expect(screen.getByText(en.credentialTypes.KYCCredential)).toBeOnTheScreen();
    expect(screen.getByText('LibraryCard')).toBeOnTheScreen();
    expect(
      screen.getByText('Only accept credentials from organisations you trust.'),
    ).toBeOnTheScreen();
  });

  it('Continue hands the offer over once and forgets it', async () => {
    const receive = jest.spyOn(receiveFlow, 'startReceiving').mockImplementation(() => undefined);
    const u = user();
    await openSummary();
    await u.press(screen.getByTestId('offer-continue'));
    expect(await screen.findByTestId('receive-screen')).toBeOnTheScreen();
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({ preAuthorizedCode: CODE }));
    expect(getPendingOffer()).toBeNull();
    await u.press(screen.getByRole('button', { name: en.scan.again }));
    expect(screen).toHavePathname(ROUTES.scan);
    expect(camera()).not.toBeNull();
  });

  it('Cancel forgets it and goes back to the scanner', async () => {
    const u = user();
    await openSummary();
    expect(getPendingOffer()).not.toBeNull();
    await u.press(screen.getByTestId('offer-cancel'));
    expect(screen).toHavePathname(ROUTES.scan);
    expect(getPendingOffer()).toBeNull();
    expect(camera()).not.toBeNull();
  });

  it('Back and another tab forget it too', async () => {
    const u = user();
    await openSummary();
    await u.press(screen.getByTestId('stack-header-back'));
    expect(getPendingOffer()).toBeNull();
    await detect(link());
    await screen.findByTestId('offer-host');
    await u.press(screen.getByTestId('tab-history'));
    expect(getPendingOffer()).toBeNull();
    await u.press(screen.getByTestId('tab-scan'));
    expect(await screen.findByTestId('offer-none')).toBeOnTheScreen();
    await u.press(screen.getByRole('button', { name: en.scan.again }));
    expect(screen).toHavePathname(ROUTES.scan);
  });

  it('a lock forgets it: nothing is left behind the lock screen or after it', async () => {
    const u = user();
    await openSummary();
    await setAppState('background');
    await setAppState('active');
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    expect(getPendingOffer()).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain('192.168.1.20');
    await u.press(await screen.findByTestId('pin-prompt-cancel'));
    await unlock(u);
    expect(screen.getByTestId('offer-none')).toBeOnTheScreen();
  });

  it('a deep link without an offer says so', async () => {
    await renderRouter(APP_DIR, { initialUrl: ROUTES.offerSummary });
    expect(await screen.findByTestId('offer-none')).toBeOnTheScreen();
  });

  it('unmounting the app forgets it', async () => {
    const { unmount } = await openSummary();
    await act(async () => unmount());
    expect(getPendingOffer()).toBeNull();
  });
});

describe('paste offer link', () => {
  async function openPaste(u: ReturnType<typeof user>) {
    const app = await openScan();
    await u.press(screen.getByTestId('scan-paste'));
    await screen.findByTestId('paste-screen');
    return app;
  }
  const input = () => screen.getByTestId('paste-input');
  const paste = (u: ReturnType<typeof user>, text: string) => u.paste(input(), text);

  it('goes through the same parser, clears the field and opens the summary; Back is the scanner', async () => {
    const u = user();
    await openPaste(u);
    expect(screen.getByTestId('paste-submit')).toBeDisabled();
    await paste(u, `  ${link()} `);
    await u.press(screen.getByTestId('paste-submit'));
    expect(await screen.findByTestId('offer-host')).toBeOnTheScreen();
    expect(screen.queryByTestId('paste-screen', { includeHiddenElements: true })).toBeNull();
    await u.press(screen.getByTestId('stack-header-back'));
    expect(screen).toHavePathname(ROUTES.scan);
  });

  it('a bad link: the message, an empty field; a new text removes the message', async () => {
    const u = user();
    await openPaste(u);
    await paste(u, 'https://www.example.com/');
    await u.press(screen.getByTestId('paste-submit'));
    expect(await screen.findByTestId('paste-problem')).toHaveTextContent(
      en.scan.problem['not-univault'],
    );
    expect(input().props.value).toBe('');
    await paste(u, link());
    expect(screen.queryByTestId('paste-problem')).toBeNull();
    await u.press(screen.getByTestId('paste-submit'));
    expect(await screen.findByTestId('offer-host')).toBeOnTheScreen();
  });

  it('no autocorrect, autofill or suggestions', async () => {
    const u = user();
    await openPaste(u);
    expect(input().props).toMatchObject({
      autoCorrect: false,
      autoCapitalize: 'none',
      autoComplete: 'off',
      spellCheck: false,
      importantForAutofill: 'no',
      accessibilityLabel: en.paste.label,
    });
  });

  it('the field is cleared on a lock and on another tab', async () => {
    const u = user();
    await openPaste(u);
    await paste(u, link());
    await lockNow(u);
    expect(JSON.stringify(screen.toJSON())).not.toContain(CODE);
    await unlock(u);
    await u.press(screen.getByTestId('tab-scan'));
    expect(input().props.value).toBe('');
    await paste(u, link());
    await setAppState('background');
    await setAppState('active');
    await screen.findByTestId('lock-screen');
    expect(JSON.stringify(screen.toJSON())).not.toContain(CODE);
  });
});

describe('clipboard', () => {
  const getString = Clipboard.getStringAsync as jest.Mock;
  const setString = Clipboard.setStringAsync as jest.Mock;
  const copied = (text: string) =>
    (Clipboard as unknown as { mockSet: (t: string) => void }).mockSet(text);
  const realGet = getString.getMockImplementation()!;
  afterEach(() => getString.mockImplementation(realGet));

  async function openPaste(u: ReturnType<typeof user>) {
    await openScan();
    await u.press(screen.getByTestId('scan-paste'));
    await screen.findByTestId('paste-screen');
  }
  const input = () => screen.getByTestId('paste-input');
  const tapPaste = (u: ReturnType<typeof user>) =>
    u.press(screen.getByTestId('paste-from-clipboard'));

  it('Paste reads it once; a valid offer is removed from it, with a toast', async () => {
    copied(link());
    const u = user();
    await openPaste(u);
    await tapPaste(u);
    expect(getString).toHaveBeenCalledTimes(1);
    expect(input().props.value).toBe(link());
    expect(setString).not.toHaveBeenCalled(); // not before it is a valid offer
    await u.press(screen.getByTestId('paste-submit'));
    expect(await screen.findByTestId('offer-host')).toBeOnTheScreen();
    expect(
      await screen.findByText('Copied link removed from the clipboard for your security.'),
    ).toBeOnTheScreen();
    expect(setString).toHaveBeenCalledWith('');
    expect(await realGet()).toBe('');
  });

  it('is never read automatically: scanner, paste screen, typing, submitting, returning, locking', async () => {
    copied(link());
    const u = user();
    await openPaste(u);
    await setAppState('inactive');
    await setAppState('active');
    await u.paste(input(), link()); // the keyboard's own paste
    await u.press(screen.getByTestId('paste-submit'));
    await screen.findByTestId('offer-host');
    await u.press(screen.getByTestId('offer-cancel'));
    await detect(link());
    await screen.findByTestId('offer-host');
    await lockNow(u);
    expect(getString).not.toHaveBeenCalled();
    expect(setString).not.toHaveBeenCalled();
    expect(await realGet()).toBe(link());
  });

  it.each<[string, string, (u: ReturnType<typeof user>) => Promise<void>]>([
    ['other text was copied meanwhile', 'offer', async () => copied('something else')],
    ['the pasted text was edited', 'offer', async (u) => u.type(input(), ' ')],
  ])('is left alone when %s', async (_name, _kind, before) => {
    copied(link());
    const u = user();
    await openPaste(u);
    await tapPaste(u);
    await before(u);
    await u.press(screen.getByTestId('paste-submit'));
    await screen.findByTestId('offer-host');
    expect(setString).not.toHaveBeenCalled();
    expect(screen.queryByText(en.paste.clipboardCleared)).toBeNull();
  });

  it('is left alone when the text is not a valid offer, and later typed text does not count as pasted', async () => {
    copied('https://www.example.com/');
    const u = user();
    await openPaste(u);
    await tapPaste(u);
    await u.press(screen.getByTestId('paste-submit'));
    await screen.findByTestId('paste-problem');
    expect(setString).not.toHaveBeenCalled();
    getString.mockClear();
    await u.paste(input(), link());
    await u.press(screen.getByTestId('paste-submit'));
    await screen.findByTestId('offer-host');
    expect(getString).not.toHaveBeenCalled();
  });

  it('empty or unreadable: a short message', async () => {
    const u = user();
    await openPaste(u);
    await tapPaste(u);
    expect(await screen.findByText(en.paste.empty)).toBeOnTheScreen();
    expect(input().props.value).toBe('');
    getString.mockRejectedValueOnce(new Error(CODE));
    await tapPaste(u);
    expect(input().props.value).toBe('');
  });

  it('a clipboard that cannot be cleared: no toast, no error', async () => {
    copied(link());
    const u = user();
    await openPaste(u);
    await tapPaste(u);
    setString.mockRejectedValueOnce(new Error('denied'));
    await u.press(screen.getByTestId('paste-submit'));
    await screen.findByTestId('offer-host');
    expect(screen.queryByText(en.paste.clipboardCleared)).toBeNull();
  });

  it('a read that ends after a lock does not fill the field', async () => {
    let finish: (text: string) => void = () => undefined;
    getString.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    const u = user();
    await openPaste(u);
    await tapPaste(u);
    await lockNow(u);
    await act(async () => finish(link()));
    await unlock(u);
    await u.press(screen.getByTestId('tab-scan'));
    expect(input().props.value).toBe('');
  });

  it('a very long text is refused as too large', async () => {
    copied('x'.repeat(20_000));
    const u = user();
    await openPaste(u);
    await tapPaste(u);
    expect(input().props.value.length).toBe(8192);
    await u.press(screen.getByTestId('paste-submit'));
    expect(await screen.findByText(en.scan.problem['too-large'])).toBeOnTheScreen();
  });

  it('only src/offers/clipboard.ts uses it; only the paste screen reads, only the detail screen, About and the recovery code copy', () => {
    const root = join(__dirname, '..');
    const files = ['src', 'app'].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => join(dir, file).replaceAll('\\', '/')),
    );
    const using = (text: RegExp) =>
      files.filter((file) => text.test(readFileSync(join(root, file), 'utf8')));
    expect(using(/from 'expo-clipboard'/)).toEqual(['src/offers/clipboard.ts']);
    expect(using(/offers\/clipboard'/).sort()).toEqual([
      'app/(tabs)/credentials/[id].tsx',
      'app/(tabs)/scan/paste.tsx',
      'app/(tabs)/settings/about.tsx',
      // the public recovery request code (Decision 091): never an offer
      'app/(tabs)/settings/recovery.tsx',
    ]);
    const call = (name: string) => using(new RegExp(`import \\{[^}]*${name}[^}]*\\}`));
    expect(call('readClipboardOnPaste')).toEqual(['app/(tabs)/scan/paste.tsx']);
    expect(call('copyText').sort()).toEqual([
      'app/(tabs)/credentials/[id].tsx',
      'app/(tabs)/settings/about.tsx',
      'app/(tabs)/settings/recovery.tsx',
    ]);
  });
});

describe('pending offer', () => {
  const value = {
    credentialIssuer: ISSUER,
    issuerHost: 'h',
    configurationIds: ['A'],
    preAuthorizedCode: CODE,
  };

  it('is taken once, and tells its listeners', () => {
    const listener = jest.fn();
    const unsubscribe = subscribePendingOffer(listener);
    setPendingOffer(value);
    expect(takePendingOffer()).toBe(value);
    expect(takePendingOffer()).toBeNull();
    clearPendingOffer();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    setPendingOffer(value);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('the code is never in logs, routes, AsyncStorage, the secure store, vault files or errors', async () => {
    const logged: string[] = [];
    for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
      const original = console[level];
      jest.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
        if (level === 'warn' || level === 'error') original(...args); // keeps the guard working
      });
    }
    // the receive flow cannot reach the organisation: it keeps the code in memory for Try again
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));
    const u = user();
    const app = await openScan();
    const routes: string[] = [];
    const snapshot = () =>
      routes.push(
        app.getPathnameWithParams(),
        JSON.stringify(app.getSearchParams()),
        JSON.stringify(app.getRouterState() ?? null),
      );
    await detect(link());
    await screen.findByTestId('offer-host');
    snapshot();
    const summary = JSON.stringify(screen.toJSON());
    await u.press(screen.getByTestId('offer-cancel'));
    await detect(link(offer({ credential_issuer: 'ftp://x' })));
    await screen.findByTestId('scan-problem');
    snapshot();
    const problem = JSON.stringify(screen.toJSON());
    await u.press(screen.getByTestId('scan-paste'));
    await u.paste(await screen.findByTestId('paste-input'), link());
    snapshot();
    await u.press(screen.getByTestId('paste-submit'));
    await screen.findByTestId('offer-host');
    await u.press(screen.getByTestId('offer-continue'));
    await screen.findByTestId('receive-error-network');
    snapshot();

    const keys = await AsyncStorage.getAllKeys();
    const haystacks = {
      logged: logged.join('\n'),
      routes: routes.join('\n'),
      summary,
      problem,
      receive: JSON.stringify(screen.toJSON()),
      asyncStorage: JSON.stringify(await AsyncStorage.multiGet(keys)),
      secureStore: JSON.stringify([...secureStore]),
      files: JSON.stringify(documentFiles()),
      memory: JSON.stringify([getPendingOffer(), receiveFlow.getReceiveState()]),
    };
    for (const [where, text] of Object.entries(haystacks)) {
      expect([where, text.includes(CODE)]).toEqual([where, false]);
    }
  });
});

describe('Sinhala', () => {
  it('every new string is marked for review', () => {
    const lines = readFileSync(join(__dirname, '../src/i18n/locales/si.ts'), 'utf8').split('\n');
    const texts = (value: unknown): string[] =>
      typeof value === 'string' ? [value] : Object.values(value as object).flatMap(texts);
    const { title: _title, ...scan } = si.scan;
    for (const text of texts([scan, si.paste, si.offer])) {
      const found = lines.flatMap((line, n) => (line.includes(`'${text}'`) ? [n] : []));
      const marked = found.some((n) =>
        /needs native-speaker review/.test(`${lines[n - 1]}${lines[n - 2]}`),
      );
      expect([text, marked]).toEqual([text, true]);
    }
  });
});
