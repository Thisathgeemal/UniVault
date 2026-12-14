/**
 * Offline (docs/frontend/mobile-wallet.md section 27): useConnectivity(), isStale(), the banner, the stale
 * marker, the detail's texts, receiving blocked, and unlocking / listing / viewing with no network at all.
 * This file runs in the no-network mode (test/no-network.ts): any attempt to use the network fails a test.
 */
import NetInfo from '@react-native-community/netinfo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import * as LocalAuthentication from 'expo-local-authentication';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppState, Platform, StyleSheet, Text } from 'react-native';
import * as appInfo from '../src/config/app-info';
import { lastCheckedText, offlineText } from '../src/credentials/last-checked';
import * as refreshing from '../src/credentials/refresh-statuses';
import { isStale, mostRecentCheck, STATUS_STALE_AFTER_HOURS } from '../src/credentials/stale';
import type { BackendStatus } from '../src/credentials/status';
import { i18n } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { connectivityOf, useConnectivity, useNoNetwork } from '../src/lib/connectivity';
import { PREFERENCE_KEYS } from '../src/lib/preferences';
import { ROUTES } from '../src/navigation/routes';
import { setPendingOffer, getPendingOffer } from '../src/offers/pending-offer';
import * as receiveFlow from '../src/offers/receive-flow';
import { enableBiometricUnlock } from '../src/security/biometrics';
import { darkColors, lightColors } from '../src/theme';
import type { NewVaultRecord, StatusCache } from '../src/vault/record';
import * as vault from '../src/vault/vault';
import { blockNetwork, isNoNetworkTest, takeNetworkAttempts } from './no-network';
import { FakeIssuer, issueSdJwt } from './receive-helpers';
import { renderWithProviders } from './render';
import { osPrompt, TEST_PIN } from './setup-state';
import { newRecord } from './vault-helpers';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;
const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

const { mockSet } = jest.requireMock<{ mockSet: (state?: object) => void }>(
  '@react-native-community/netinfo',
);
const OFFLINE = { type: 'none', isConnected: false, isInternetReachable: false };
const goOffline = () => act(async () => mockSet(OFFLINE));
/** Wi-Fi without internet, as Android reports it; an issuer on that Wi-Fi may well answer. */
const LAN_ONLY = { isConnected: true, isInternetReachable: false };
const goLanOnly = () => act(async () => mockSet(LAN_ONLY));
const onAndroid = () => jest.replaceProperty(Platform, 'OS', 'android');
const goOnline = () => act(async () => mockSet());

afterEach(() => jest.restoreAllMocks());

async function stored(
  overrides: Partial<NewVaultRecord> = {},
  status: StatusCache | null = null,
): Promise<string> {
  vault.openVault();
  const id = await vault.put(
    await newRecord({
      sdJwt: issueSdJwt(
        { kty: 'EC' },
        { claims: { full_name: 'Zyx Offline Person', portrait: PHOTO } },
      ),
      credentialType: 'EmploymentCredential',
      ...overrides,
    }),
    status,
  );
  vault.closeVault();
  return id;
}
const checked = (value: StatusCache['value'], ago: number): StatusCache => ({
  value,
  checkedAt: new Date(Date.now() - ago - 5000).toISOString(),
});
const openList = async () => {
  await renderRouter(APP_DIR, { initialUrl: ROUTES.credentials });
  await screen.findByTestId('credentials-list', {}, SLOW);
};
const openDetail = async (id: string) => {
  await renderRouter(APP_DIR, { initialUrl: ROUTES.credential(id) });
  await screen.findByTestId('credential-detail-header', {}, SLOW);
};
const label = (id: string) =>
  screen.getByTestId(`credential-${id}`).props.accessibilityLabel as string;
const banner = (id: string) => screen.queryByTestId(id)?.props.accessibilityLabel as unknown;
async function typePin(u: ReturnType<typeof user>) {
  for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
}

describe('useConnectivity', () => {
  it.each([
    ['android', true, true, 'online'],
    ['android', true, null, 'online'],
    ['android', true, false, 'offline'], // connected, but the system finds no internet
    ['android', false, false, 'offline'],
    ['android', null, null, 'unknown'],
    ['ios', true, true, 'online'],
    // never checked there (our configuration): NetInfo says false although the phone is connected
    ['ios', true, false, 'online'],
    ['ios', false, false, 'offline'],
    ['ios', null, false, 'unknown'],
  ] as const)('%s, connected %s, internet %s: %s', (os, isConnected, reachable, expected) => {
    expect(connectivityOf({ isConnected, isInternetReachable: reachable } as never, os)).toBe(
      expected,
    );
  });

  function Probe() {
    return <Text testID="state">{useConnectivity()}</Text>;
  }

  it('follows the phone; several screens share one subscription, removed with the last', async () => {
    const add = NetInfo.addEventListener as jest.Mock;
    const { unmount } = await renderWithProviders(
      <>
        <Probe />
        <Text>{'x'}</Text>
      </>,
    );
    expect(screen.getByTestId('state')).toHaveTextContent('online');
    await goOffline();
    expect(screen.getByTestId('state')).toHaveTextContent('offline');
    await act(async () => mockSet({ isConnected: null }));
    expect(screen.getByTestId('state')).toHaveTextContent('unknown');
    await goOnline();
    expect(screen.getByTestId('state')).toHaveTextContent('online');
    expect(add).toHaveBeenCalledTimes(1);
    await act(async () => unmount());
    mockSet(OFFLINE); // nobody listens: nothing to update
  });

  it.each([
    [true, true, false],
    [true, false, false], // no internet found: a guess, not a reason to block
    [true, null, false],
    [null, null, false],
    [false, false, true],
  ] as const)('useNoNetwork: connected %s, internet %s: %s', async (connected, internet, none) => {
    onAndroid();
    function NoNetwork() {
      return <Text testID="none">{String(useNoNetwork())}</Text>;
    }
    await renderWithProviders(<NoNetwork />);
    await act(async () => mockSet({ isConnected: connected, isInternetReachable: internet }));
    expect(screen.getByTestId('none')).toHaveTextContent(String(none));
    await goOnline();
    expect(screen.getByTestId('none')).toHaveTextContent('false');
  });

  it('useNoNetwork notices the step from "no internet" to "no connection" (both are offline)', async () => {
    onAndroid();
    function Both() {
      return <Text testID="both">{`${useConnectivity()} ${useNoNetwork()}`}</Text>;
    }
    await renderWithProviders(<Both />);
    await goLanOnly();
    expect(screen.getByTestId('both')).toHaveTextContent('offline false');
    await goOffline();
    expect(screen.getByTestId('both')).toHaveTextContent('offline true');
    await goLanOnly();
    expect(screen.getByTestId('both')).toHaveTextContent('offline false');
  });

  it('two users of the hook: one subscription', async () => {
    await renderWithProviders(
      <>
        <Probe />
        <Probe />
      </>,
    );
    expect(NetInfo.addEventListener).toHaveBeenCalledTimes(1);
  });

  it('reads the state again when the app comes back; a failure is ignored', async () => {
    const listeners = jest.spyOn(AppState, 'addEventListener');
    await renderWithProviders(<Probe />);
    const refresh = NetInfo.refresh as jest.Mock;
    refresh.mockClear();
    refresh.mockRejectedValueOnce(new Error('native'));
    for (const state of ['inactive', 'active'] as const) {
      await act(async () => {
        for (const [type, listener] of listeners.mock.calls) if (type === 'change') listener(state);
      });
    }
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('state')).toHaveTextContent('online');
  });

  it('NetInfo’s own requests (to a Google address) are switched off before anything subscribes', () => {
    const source = readFileSync(join(__dirname, '../src/lib/connectivity.ts'), 'utf8');
    const configure = source.indexOf('NetInfo.configure({ reachabilityShouldRun: () => false })');
    expect(configure).toBeGreaterThan(0);
    expect(configure).toBeLessThan(source.indexOf('NetInfo.addEventListener'));
  });

  it('with that configuration the REAL NetInfo asks nobody, connected or not', async () => {
    const Reachability = jest.requireActual<{
      default: new (
        config: object,
        listener: () => void,
      ) => { update: (state: object) => void; currentState: () => unknown };
    }>('@react-native-community/netinfo/lib/commonjs/internal/internetReachability').default;
    const defaults = jest.requireActual<{ default: object }>(
      '@react-native-community/netinfo/lib/commonjs/internal/defaultConfiguration',
    ).default;
    const ours = new Reachability(
      { ...defaults, reachabilityShouldRun: () => false },
      () => undefined,
    );
    ours.update({ isConnected: true }); // as iOS reports it
    expect(ours.currentState()).toBe(false); // why connectivityOf() does not believe it there
    ours.update({ isConnected: false });
    expect(takeNetworkAttempts()).toEqual([]);
    // the default configuration would have asked
    const theirs = new Reachability(defaults, () => undefined);
    theirs.update({ isConnected: true });
    expect(takeNetworkAttempts()).toEqual([expect.stringContaining('generate_204')]);
    await act(async () => undefined); // its request has failed; now its retry is cancelled
    (theirs as unknown as { tearDown: () => void }).tearDown();
  });
});

describe('isStale', () => {
  const NOW = Date.parse('2026-12-01T10:00:00Z');
  const FUTURE = '2027-10-12T00:00:00Z';
  const at = (value: BackendStatus, ago: number) => ({
    value,
    checkedAt: new Date(NOW - ago).toISOString(),
  });

  it('24 hours', () => expect(STATUS_STALE_AFTER_HOURS).toBe(24));

  it.each([
    ['just checked', at('valid', 0), false],
    ['exactly 24 h', at('valid', DAY), false],
    ['24 h and 1 ms', at('valid', DAY + 1), true],
    ['never checked', null, true],
    ['the issuer’s clock is ahead', at('valid', -10 * MINUTE), false],
    ['checked in the future (clock set back)', at('valid', -10 * MINUTE - 1), true],
    ['revoked, long ago', at('revoked', 400 * DAY), false],
    ['replaced, long ago', at('superseded', 400 * DAY), false],
    ['expired according to the issuer, long ago', at('expired', 400 * DAY), false],
  ] as const)('%s', (_name, status, expected) => {
    expect(isStale({ status, expiresAt: FUTURE }, NOW)).toBe(expected);
  });

  it('past its date: never stale, checked or not', () => {
    const expiresAt = new Date(NOW).toISOString(); // expired from this instant on
    expect(isStale({ status: at('valid', 5 * DAY), expiresAt }, NOW)).toBe(false);
    expect(isStale({ status: null, expiresAt }, NOW)).toBe(false);
    expect(isStale({ status: null, expiresAt }, NOW - 1)).toBe(true);
  });

  it('mostRecentCheck compares instants, not texts', () => {
    const on = (checkedAt: string) => ({ status: { checkedAt } });
    expect(mostRecentCheck([])).toBeNull();
    expect(mostRecentCheck([{ status: null }])).toBeNull();
    const later = '2026-11-30T09:00:00Z';
    expect(mostRecentCheck([on('2026-11-30T12:00:00+05:30'), { status: null }, on(later)])).toBe(
      later,
    );
    expect(mostRecentCheck([on(later), on('2026-11-30T12:00:00+05:30')])).toBe(later);
  });
});

describe('texts', () => {
  const NOW = Date.parse('2026-11-30T10:00:00Z');
  const iso = (ago: number) => new Date(NOW - ago).toISOString();
  it('the banner, with and without a check', () => {
    const t = i18n.getFixedT('en');
    expect(offlineText(t, iso(5 * MINUTE), NOW, 'en')).toBe(
      'You’re offline. Your credentials are still available. Status last checked 5 minutes ago.',
    );
    expect(offlineText(t, null, NOW, 'en')).toBe(
      'You’re offline. Your credentials are still available.',
    );
    expect(lastCheckedText(t, iso(0), NOW, 'en', 'ago')).toBe('just now');
    expect(lastCheckedText(t, iso(40 * DAY), NOW, 'en', 'ago')).toBe('on 21 Oct 2026');
  });
  it('Sinhala', () => {
    expect(offlineText(i18n.getFixedT('si'), iso(2 * HOUR), NOW, 'si')).toBe(
      `${si.offline.available} තත්ත්වය අවසන් වරට පරීක්ෂා කළේ පැය 2 කට පෙර.`,
    );
  });
});

describe('list', () => {
  it('the banner comes and goes with the connection; it says the most recent check', async () => {
    await stored({}, checked('valid', 3 * HOUR));
    await stored({}, checked('valid', 5 * MINUTE));
    await openList();
    expect(banner('credentials-offline')).toBeUndefined();
    await goOffline();
    expect(banner('credentials-offline')).toBe(
      'You’re offline. Your credentials are still available. Status last checked 5 minutes ago.',
    );
    expect(screen.getByTestId('credentials-offline')).toHaveStyle({
      backgroundColor: lightColors.statusExpiredBg,
    });
    await act(async () => mockSet({ isConnected: null })); // unknown counts as online
    expect(banner('credentials-offline')).toBeUndefined();
    await goOffline();
    await goOnline();
    expect(banner('credentials-offline')).toBeUndefined();
  });

  it('never checked: no "last checked" in the banner', async () => {
    await stored();
    mockSet(OFFLINE);
    await openList();
    expect(banner('credentials-offline')).toBe(en.offline.available);
  });

  it('an empty wallet: says what needs a connection instead', async () => {
    mockSet(OFFLINE);
    await openList();
    expect(banner('credentials-offline')).toBe(en.offline.needed);
    expect(screen.getByTestId('credentials-scan')).toBeEnabled();
  });

  it('a stale card keeps its badge and adds the marker, also spoken', async () => {
    const stale = await stored({}, checked('valid', DAY));
    const fresh = await stored({}, checked('valid', HOUR));
    const never = await stored();
    const revoked = await stored({}, checked('revoked', 30 * DAY));
    const expired = await stored(
      { expiresAt: '2025-01-01T00:00:00.000Z' },
      checked('valid', 30 * DAY),
    );
    await openList();
    for (const [id, status, marked] of [
      [stale, 'valid', true],
      [fresh, 'valid', false],
      [never, 'notChecked', true],
      [revoked, 'revoked', false],
      [expired, 'expired', false],
    ] as const) {
      const card = within(screen.getByTestId(`credential-${id}`));
      expect(
        within(card.getByTestId(`status-${status}`)).getByText(en.status[status]),
      ).toBeOnTheScreen();
      expect([status, card.queryByTestId('stale-marker') !== null]).toEqual([status, marked]);
      expect(label(id).includes('May be out of date')).toBe(marked);
    }
    const marker = within(screen.getByTestId(`credential-${stale}`)).getByTestId('stale-marker');
    expect(marker).toHaveStyle({ backgroundColor: lightColors.statusExpiredBg });
    expect(within(marker).getByText('May be out of date')).toHaveStyle({
      color: lightColors.statusExpiredText,
    });
    expect(
      within(marker).getAllByText(/./, { includeHiddenElements: true }).length,
    ).toBeGreaterThan(1); // an icon too
    expect(
      within(screen.getByTestId(`credential-${stale}`)).getByTestId('status-valid'),
    ).toHaveStyle({ backgroundColor: lightColors.statusValidBg });
  });

  it('becomes stale while it is on screen', async () => {
    const id = await stored({}, checked('valid', DAY - 2 * MINUTE));
    await openList();
    expect(label(id)).not.toContain(en.stale.marker);
    await act(async () => jest.advanceTimersByTime(3 * MINUTE));
    expect(label(id)).toContain(en.stale.marker);
  });
});

describe('detail', () => {
  const line = () => screen.queryByTestId('credential-detail-checked');

  it('offline and stale: banner, last check and what to do', async () => {
    const id = await stored({}, checked('valid', 2 * DAY));
    await openDetail(id);
    expect(banner('credential-detail-offline')).toBeUndefined();
    expect(line()).toHaveTextContent('Last checked 2 days ago');
    await goOffline();
    expect(banner('credential-detail-offline')).toBe(
      'You’re offline. Your credentials are still available. Status last checked 2 days ago.',
    );
    expect(line()).toHaveTextContent(
      'Last checked 2 days ago. Connect to the internet to check it again.',
    );
    expect(screen.getByTestId('status-valid')).toBeOnTheScreen();
    expect(screen.getByTestId('credential-detail-sentence')).toHaveTextContent(
      en.detail.status.valid,
    );
    await goOnline();
    expect(banner('credential-detail-offline')).toBeUndefined();
  });

  it('offline but fresh: no request to connect', async () => {
    const id = await stored({}, checked('valid', HOUR));
    await openDetail(id);
    await goOffline();
    expect(line()).toHaveTextContent('Last checked 1 hour ago');
    expect(screen.queryByText(/Connect to the internet/)).toBeNull();
  });

  it('never checked: says so, once', async () => {
    const id = await stored();
    await openDetail(id);
    await goOffline();
    expect(screen.getAllByText('The status hasn’t been checked yet.')).toHaveLength(1);
    expect(line()).toBeNull();
  });

  it('Check now is off while offline, and says why', async () => {
    const refresh = jest.spyOn(refreshing, 'refreshStatuses');
    const id = await stored({}, checked('valid', HOUR));
    const u = user();
    await openDetail(id);
    const button = screen.getByTestId('credential-detail-check');
    expect(button).toBeEnabled();
    expect(screen.queryByTestId('credential-detail-why')).toBeNull();
    await goOffline();
    expect(button).toBeDisabled();
    expect(screen.getByTestId('credential-detail-why')).toHaveTextContent('You’re offline');
    await u.press(button);
    expect(refresh).not.toHaveBeenCalled();
    await goOnline();
    expect(button).toBeEnabled();
  });
});

describe('receiving', () => {
  it('offer summary, no connection: readable, but Continue is off until there is one', async () => {
    const issuer = new FakeIssuer();
    const start = jest.spyOn(receiveFlow, 'startReceiving').mockImplementation(() => undefined);
    await renderRouter(APP_DIR, { initialUrl: ROUTES.scan });
    await screen.findByTestId('scan-screen', {}, SLOW);
    await goOffline();
    await act(async () => setPendingOffer(issuer.offer));
    const u = user();
    await u.press(screen.getByTestId('scan-paste'));
    await u.press(await screen.findByTestId('stack-header-back'));
    const { router } = jest.requireActual<typeof import('expo-router')>('expo-router');
    await act(async () => router.push(ROUTES.offerSummary));
    expect(await screen.findByTestId('offer-host')).toHaveTextContent('192.168.1.20:4000');
    expect(banner('offer-offline')).toBe('You need an internet connection to add a credential.');
    const go = screen.getByTestId('offer-continue');
    expect(go).toBeDisabled();
    await u.press(go);
    expect(start).not.toHaveBeenCalled();
    expect(getPendingOffer()).not.toBeNull(); // still there
    await goOnline();
    expect(banner('offer-offline')).toBeUndefined();
    await u.press(screen.getByTestId('offer-continue'));
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('review, no connection: Accept is off; nothing is asked or created', async () => {
    const issuer = new FakeIssuer();
    const accept = jest.spyOn(receiveFlow, 'acceptOffer');
    const real = globalThis.fetch;
    globalThis.fetch = issuer.fetch as never; // the metadata arrives, then the connection goes
    await renderRouter(APP_DIR, { initialUrl: ROUTES.receiveCredential });
    await act(async () => receiveFlow.startReceiving(issuer.offer));
    await screen.findByTestId('receive-accept', {}, SLOW);
    globalThis.fetch = real;
    const u = user();
    await goOffline();
    expect(banner('receive-offline')).toBe(en.offline.needed);
    expect(screen.getByTestId('receive-accept')).toBeDisabled();
    await u.press(screen.getByTestId('receive-accept'));
    expect(screen.queryByTestId('pin-prompt')).toBeNull();
    expect(accept).not.toHaveBeenCalled();
    expect(screen.getByTestId('receive-decline')).toBeEnabled();
    await goOnline();
    expect(screen.getByTestId('receive-accept')).toBeEnabled();
  });

  it('connected without internet: the list says offline, but Continue and Accept work', async () => {
    onAndroid();
    const issuer = new FakeIssuer();
    const start = jest.spyOn(receiveFlow, 'startReceiving').mockImplementation(() => undefined);
    mockSet(LAN_ONLY);
    await renderRouter(APP_DIR, { initialUrl: ROUTES.credentials });
    expect(await screen.findByTestId('credentials-offline', {}, SLOW)).toBeOnTheScreen();
    const { router } = jest.requireActual<typeof import('expo-router')>('expo-router');
    await act(async () => {
      setPendingOffer(issuer.offer);
      router.navigate(ROUTES.offerSummary);
    });
    const go = await screen.findByTestId('offer-continue');
    expect(go).toBeEnabled();
    expect(banner('offer-offline')).toBeUndefined();
    await user().press(go);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('review, connected without internet: Accept is on and asks for authentication', async () => {
    onAndroid();
    const issuer = new FakeIssuer();
    const real = globalThis.fetch;
    globalThis.fetch = issuer.fetch as never; // the issuer is on the same network
    mockSet(LAN_ONLY);
    await renderRouter(APP_DIR, { initialUrl: ROUTES.receiveCredential });
    await act(async () => receiveFlow.startReceiving(issuer.offer));
    const accept = await screen.findByTestId('receive-accept', {}, SLOW);
    globalThis.fetch = real;
    expect(accept).toBeEnabled();
    expect(banner('receive-offline')).toBeUndefined();
    await user().press(accept);
    expect(await screen.findByTestId('pin-prompt', {}, SLOW)).toBeOnTheScreen();
  });

  it('connected, but the issuer cannot be reached: the existing message and Try again', async () => {
    onAndroid();
    const issuer = new FakeIssuer();
    mockSet(LAN_ONLY);
    await renderRouter(APP_DIR, { initialUrl: ROUTES.receiveCredential });
    await act(async () => receiveFlow.startReceiving(issuer.offer));
    expect(await screen.findByTestId('receive-error-network', {}, SLOW)).toBeOnTheScreen();
    expect(
      screen.getByText('Couldn’t reach the organisation. Check your connection and try again.'),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: en.common.tryAgain })).toBeEnabled();
    expect(takeNetworkAttempts()).toEqual([expect.stringContaining('openid-credential-issuer')]);
  });

  it('the scanner says so too, and still works', async () => {
    const { useCameraPermissions } = jest.requireMock<{ useCameraPermissions: jest.Mock }>(
      'expo-camera',
    );
    useCameraPermissions.mockReturnValue([
      { granted: true, status: 'granted', canAskAgain: true },
      async () => undefined,
      async () => undefined,
    ]);
    mockSet(OFFLINE);
    await renderRouter(APP_DIR, { initialUrl: ROUTES.scan });
    expect(await screen.findByTestId('scan-offline', {}, SLOW)).toBeOnTheScreen();
    expect(banner('scan-offline')).toBe(en.offline.needed);
    expect(screen.getByTestId('scan-torch')).toBeEnabled();
    expect(screen.getByTestId('scan-paste')).toBeEnabled();
    await goLanOnly();
    expect(banner('scan-offline')).toBeUndefined();
  });
});

describe('the whole way offline: unlock, list, detail, photo', () => {
  async function viewEverything(u: ReturnType<typeof user>, id: string) {
    await screen.findByTestId('credentials-list', {}, SLOW);
    expect(banner('credentials-offline')).toContain('You’re offline');
    await u.press(screen.getByTestId(`credential-${id}`));
    await screen.findByTestId('credential-detail-header', {}, SLOW);
    expect(screen.getByLabelText('Full name, Zyx Offline Person')).toBeOnTheScreen();
    await u.press(screen.getByTestId('claim-portrait-photo'));
    expect(screen.getByTestId('photo-full').props.source).toEqual({ uri: PHOTO });
    await u.press(screen.getByTestId('photo-close'));
  }

  it('with the PIN, and again after Lock now', async () => {
    const id = await stored({}, checked('valid', 2 * DAY));
    mockSet(OFFLINE);
    jest.spyOn(appInfo, 'lockOnAppStart').mockReturnValue(true);
    const u = user();
    await renderRouter(APP_DIR, { initialUrl: ROUTES.credentials });
    await screen.findByTestId('pin-prompt', {}, SLOW);
    await typePin(u);
    await viewEverything(u, id);
    await u.press(screen.getByTestId('tab-settings'));
    await u.press(await screen.findByTestId('settings-security'));
    await u.press(await screen.findByTestId('lock-now'));
    await screen.findByTestId('lock-screen');
    await u.press(screen.getByTestId('lock-unlock'));
    await screen.findByTestId('pin-prompt');
    await typePin(u);
    await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull(), SLOW);
    await u.press(screen.getByTestId('tab-credentials'));
    await screen.findByTestId('credential-detail-header', {}, SLOW);
    expect(takeNetworkAttempts()).toEqual([]);
  });

  it('with the fingerprint', async () => {
    const LA = LocalAuthentication as jest.Mocked<typeof LocalAuthentication>;
    LA.hasHardwareAsync.mockResolvedValue(true);
    LA.isEnrolledAsync.mockResolvedValue(true);
    LA.supportedAuthenticationTypesAsync.mockResolvedValue([
      LocalAuthentication.AuthenticationType.FINGERPRINT,
    ]);
    LA.getEnrolledLevelAsync.mockResolvedValue(LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG);
    try {
      expect(await enableBiometricUnlock('Turn on')).toEqual({ ok: true });
      osPrompt.set('success');
      const id = await stored({}, checked('valid', 2 * DAY));
      mockSet(OFFLINE);
      jest.spyOn(appInfo, 'lockOnAppStart').mockReturnValue(true);
      const u = user();
      await renderRouter(APP_DIR, { initialUrl: ROUTES.credentials });
      await viewEverything(u, id);
      expect(takeNetworkAttempts()).toEqual([]);
    } finally {
      LA.hasHardwareAsync.mockResolvedValue(false);
      LA.isEnrolledAsync.mockResolvedValue(false);
      LA.supportedAuthenticationTypesAsync.mockResolvedValue([]);
      LA.getEnrolledLevelAsync.mockResolvedValue(0 as never);
    }
  });
});

describe('no-network audit', () => {
  const root = join(__dirname, '..');
  const files = ['src', 'app'].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => join(dir, file).replaceAll('\\', '/')),
  );
  const code = (file: string) =>
    readFileSync(join(root, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '');
  const using = (pattern: RegExp) => files.filter((file) => pattern.test(code(file))).sort();

  it('the test mode catches fetch, XMLHttpRequest, WebSocket and EventSource', async () => {
    expect(isNoNetworkTest(expect.getState().testPath)).toBe(true);
    expect(isNoNetworkTest('x/receive.test.tsx')).toBe(false);
    expect(isNoNetworkTest(undefined)).toBe(false);
    const undo = blockNetwork();
    await expect(fetch('https://a.example')).rejects.toThrow('Network request failed');
    const Socket = globalThis.WebSocket;
    expect(() => new Socket('wss://a.example')).toThrow('Network request failed');
    const Source = (globalThis as unknown as { EventSource: new (url: string) => unknown })
      .EventSource;
    expect(() => new Source('https://a.example')).toThrow('Network request failed');
    const Request = globalThis.XMLHttpRequest;
    expect(() => new Request()).toThrow('Network request failed');
    undo();
    expect(takeNetworkAttempts()).toEqual([
      'fetch https://a.example',
      'WebSocket',
      'EventSource',
      'XMLHttpRequest',
    ]);
  });

  it('the status sync is on in the app and asks nobody while offline: list, detail, pull-to-refresh', async () => {
    jest.spyOn(appInfo, 'statusSyncEnabled').mockReturnValue(true);
    const id = await stored(
      { credentialId: '3b9f0f6e-0000-4000-8000-000000000001' },
      checked('valid', HOUR),
    );
    mockSet(OFFLINE);
    await openList();
    await fireEvent(screen.getByTestId('credentials-list'), 'refresh');
    await act(async () => jest.advanceTimersByTime(60_000));
    await user().press(screen.getByTestId(`credential-${id}`));
    await screen.findByTestId('credential-detail-header', {}, SLOW);
    await act(async () => jest.advanceTimersByTime(60_000));
    expect(takeNetworkAttempts()).toEqual([]);
  });

  it('only two files can fetch: the offer flow’s safeFetch and Diagnostics’ health check', () => {
    expect(using(/\bfetch\s*\(|=\s*fetch\b|\?\?\s*fetch\b/)).toEqual([
      'src/offers/safe-fetch.ts',
      'src/services/api-client.ts',
    ]);
    expect(using(/XMLHttpRequest|EventSource|WebView|expo\/fetch/)).toEqual([]);
    // the privacy policy of a verifier, after a confirmation (https only)
    expect(using(/Linking\.openURL/)).toEqual(['src/components/VerifierIdentityCard.tsx']);
    expect(using(/new WebSocket/)).toEqual(['src/status/live-channel.ts']);
  });

  it('and only the receive flow, the status client, the recovery mailbox and the developer screen use them', () => {
    expect(using(/from '[^']*safe-fetch'/)).toEqual([
      'src/offers/dpop.ts',
      'src/offers/issuer-metadata.ts',
      'src/offers/parse-offer.ts',
      'src/offers/receive-flow.ts',
      'src/recovery/mailbox.ts', // the signed recovery request mailbox (Decision 091)
      'src/scan/classify.ts', // checkUrl() only: the classifier's URL rules
      'src/status/status-client.ts',
      'src/verifier/share.ts', // the answer to a request (sharing)
      'src/verifier/verification-request.ts',
      'src/verifier/verifier-identity.ts',
    ]);
    // one caller each: who asks for statuses, and who holds the live channel (src/status)
    expect(using(/\bfetchStatuses\(/)).toEqual([
      'src/credentials/refresh-statuses.ts',
      'src/status/status-client.ts',
    ]);
    expect(using(/openLiveChannel\(/)).toEqual([
      'src/status/live-channel.ts',
      'src/status/sync.ts',
    ]);
    expect(using(/from '[^']*api-client'/)).toEqual(['app/(tabs)/settings/diagnostics.tsx']);
    // what the list, the detail and unlocking take from the offer code is pure text handling
    for (const file of files.filter((f) =>
      /^(src\/(credentials|vault|security|components)|app\/\(tabs\)\/credentials)\//.test(f),
    )) {
      const imports = [
        ...code(file).matchAll(/import (?:type )?\{([^}]*)\} from '[^']*offers\/([^']+)'/g),
      ];
      for (const [, names, module] of imports) {
        const used = names!
          .split(',')
          .map((n) => n.trim())
          .filter(Boolean);
        expect([
          file,
          module,
          used.filter((n) => !['displayText', 'copyText', 'PendingOfferLock'].includes(n)),
        ]).toEqual([file, module, []]);
      }
    }
  });

  it('pictures come only from the credential; drawings are code; fonts and icons are in the app', () => {
    expect(using(/<Image\b/)).toEqual([
      'src/components/ClaimRow.tsx',
      'src/components/PhotoView.tsx',
    ]);
    expect(using(/source=\{\{\s*uri\b/)).toEqual([
      'src/components/ClaimRow.tsx',
      'src/components/PhotoView.tsx',
    ]);
    expect(using(/<(?:Svg)?Image\b[^>]*href|xlinkHref|SvgUri/)).toEqual([]);
    expect(using(/useFonts|loadAsync/)).toEqual(['app/_layout.tsx']);
    const fonts = [...code('app/_layout.tsx').matchAll(/from '(@expo-google-fonts\/[^']+)'/g)];
    expect(fonts).toHaveLength(5); // npm packages bundled by Metro, not addresses
    expect(using(/uri:\s*['"`]https?:/)).toEqual([]);
  });

  it('no package that calls home is installed (updates, analytics, crash reports)', () => {
    const { dependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(
      Object.keys(dependencies).filter((name) =>
        /updates|sentry|analytics|insights|firebase|amplitude|segment|notifications/i.test(name),
      ),
    ).toEqual([]);
    expect(dependencies['@react-native-community/netinfo']).toBe('12.0.1'); // exactly
  });
});

describe('dark mode, large text, Sinhala', () => {
  it('dark: banner and marker in the dark expired colours', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.appearance, 'dark');
    await stored();
    mockSet(OFFLINE);
    await openList();
    for (const id of ['credentials-offline', 'stale-marker']) {
      expect(screen.getByTestId(id)).toHaveStyle({ backgroundColor: darkColors.statusExpiredBg });
    }
  });

  it('large text: banner and marker wrap, nothing has a fixed height', async () => {
    await stored();
    mockSet(OFFLINE);
    await openList();
    for (const id of ['credentials-offline', 'stale-marker']) {
      const style = flat(screen.getByTestId(id).props.style);
      expect([style.height, style.maxHeight]).toEqual([undefined, undefined]);
      for (const text of within(screen.getByTestId(id)).getAllByText(/./)) {
        expect(text.props.numberOfLines).toBeUndefined();
      }
    }
  });

  it('Sinhala', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.language, 'si');
    await stored();
    mockSet(OFFLINE);
    await openList();
    expect(banner('credentials-offline')).toBe(si.offline.available);
    expect(screen.getByText(si.stale.marker)).toBeOnTheScreen();
  });

  it('every new Sinhala string is marked for review', () => {
    const lines = readFileSync(join(__dirname, '../src/i18n/locales/si.ts'), 'utf8').split('\n');
    for (const text of [
      ...Object.values(si.ago),
      si.stale.marker,
      si.offline.you,
      si.offline.available,
      si.offline.needed,
      si.detail.connect,
    ]) {
      const marked = lines.some(
        (found, n) =>
          found.includes(`'${text}'`) &&
          /needs native-speaker review/.test(`${lines[n - 1]}${lines[n - 2]}`),
      );
      expect([text, marked]).toEqual([text, true]);
    }
  });
});
