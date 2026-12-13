/**
 * Status synchronisation on the REAL app/ tree: when it pulls (start, unlock, foreground, online, pull-to-refresh,
 * Check now), when the live channel is closed (lock, background, offline), the toast, the banner, History, and
 * that nothing is told twice. Without screens: test/status-sync.test.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  userEvent,
  waitFor,
  within,
} from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { join } from 'node:path';
import { AppState, Pressable, Text, type AppStateStatus } from 'react-native';
import { TOAST_ACTION_DURATION_MS, TOAST_QUEUE_LIMIT, useToast } from '../src/components';
import * as appInfo from '../src/config/app-info';
import { i18n } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { formatDateTime } from '../src/lib/format';
import { PREFERENCE_KEYS } from '../src/lib/preferences';
import { ROUTES } from '../src/navigation/routes';
import { useLock } from '../src/security/app-lock';
import { announcing } from '../src/status/announcing';
import type { StatusCache } from '../src/vault/record';
import * as vault from '../src/vault/vault';
import { renderWithProviders } from './render';
import { TEST_PIN } from './setup-state';
import { BANK, EMPLOYER, FakeSocket, installWorld, jti, StatusWorld } from './status-helpers';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const { mockSet } = jest.requireMock<{ mockSet: (state?: object) => void }>(
  '@react-native-community/netinfo',
);
const OFFLINE = { type: 'none', isConnected: false, isInternetReachable: false };
const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

let world: StatusWorld;
let uninstall: () => void;
beforeEach(() => {
  world = new StatusWorld();
  uninstall = installWorld(world);
  announcing.clear();
  jest.spyOn(appInfo, 'statusSyncEnabled').mockReturnValue(true);
});
afterEach(async () => {
  await cleanup(); // ends the sync before the guard of test/setup.ts looks
  uninstall();
  jest.restoreAllMocks();
});

async function stored(
  n: number,
  issuer: typeof EMPLOYER = EMPLOYER,
  status?: StatusCache | null,
): Promise<string> {
  vault.openVault();
  const id = await world.stored(n, issuer, status);
  vault.closeVault();
  return id;
}
async function appState(next: AppStateStatus) {
  const listeners = (AppState.addEventListener as jest.Mock).mock.calls
    .filter(([event]) => event === 'change')
    .map(([, listener]) => listener as (s: AppStateStatus) => void);
  await act(async () => {
    for (const listener of listeners) listener(next);
  });
}
const openApp = async (url: string = ROUTES.credentials) => {
  jest.spyOn(AppState, 'addEventListener');
  await renderRouter(APP_DIR, { initialUrl: url });
};
const openList = async () => {
  await openApp();
  await screen.findByTestId('credentials-list', {}, SLOW);
};
const pulled = (count: number) =>
  waitFor(() => expect(world.pulls.length).toBeGreaterThanOrEqual(count), SLOW);
const card = (id: string) => within(screen.getByTestId(`credential-${id}`));
const shows = (id: string, status: string) =>
  waitFor(() => expect(card(id).getByTestId(`status-${status}`)).toBeOnTheScreen(), SLOW);
/** The issuer's channel, subscribed. */
async function live(issuer: typeof EMPLOYER = EMPLOYER, accepted = 1): Promise<FakeSocket> {
  await waitFor(() => expect(FakeSocket.to(issuer)).toHaveLength(1), SLOW);
  const [socket] = FakeSocket.to(issuer);
  await act(async () => socket!.challenge());
  await waitFor(() => expect(socket!.sent).toHaveLength(1), SLOW);
  const before = world.pulls.length;
  await act(async () => socket!.subscribed(accepted));
  await pulled(before + 1);
  await act(async () => jest.advanceTimersByTime(10));
  return socket!;
}
const history = async () => {
  let entries: Awaited<ReturnType<typeof vault.history>> = [];
  await act(async () => {
    entries = await vault.history();
  });
  return entries;
};
/** Waits until the stored history is as expected. */
async function historyIs(expected: (entries: Awaited<ReturnType<typeof history>>) => boolean) {
  for (let i = 0; i < 100; i += 1) {
    if (expected(await history())) return;
    await act(async () => jest.advanceTimersByTime(20));
  }
  throw new Error('the history did not become as expected');
}
const toast = () => screen.findByTestId('toast-message', {}, SLOW);

describe('when it asks', () => {
  it('at the start, and the list shows the answer', async () => {
    const id = await stored(1);
    world.statuses.set(jti(1), 'revoked');
    await openList();
    await shows(id, 'revoked');
    expect(world.pulls).toEqual([{ issuer: 'employer-a', ids: [jti(1)] }]);
  });

  it('only after the unlock', async () => {
    jest.spyOn(appInfo, 'lockOnAppStart').mockReturnValue(true);
    await stored(1);
    await openApp();
    await screen.findByTestId('pin-prompt', {}, SLOW);
    await act(async () => jest.advanceTimersByTime(3000));
    expect(world.paths).toEqual([]);
    expect(FakeSocket.all).toEqual([]);
    const u = user();
    for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
    await pulled(1);
    await waitFor(() => expect(FakeSocket.to(EMPLOYER)).toHaveLength(1), SLOW);
  });

  it('when the app comes back; the channel is closed meanwhile', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.lockDelay, '5m');
    await stored(1);
    await openList();
    const socket = await live();
    const before = world.pulls.length;
    await appState('inactive'); // the notification shade: still here
    expect(socket.closed).toBe(false);
    await appState('background');
    expect(socket.closed).toBe(true);
    expect(FakeSocket.open).toEqual([]);
    await act(async () => jest.advanceTimersByTime(5000)); // a short absence: not locked
    expect(world.pulls).toHaveLength(before); // nothing while away
    await appState('active');
    await pulled(before + 1);
    await waitFor(() => expect(FakeSocket.to(EMPLOYER)).toHaveLength(1), SLOW);
  });

  it('nothing while offline; again when there is a connection', async () => {
    await stored(1);
    mockSet(OFFLINE);
    await openList();
    await act(async () => jest.advanceTimersByTime(5000));
    expect(world.paths).toEqual([]);
    expect(FakeSocket.all).toEqual([]);
    await act(async () => mockSet());
    await pulled(1);
    const socket = await live();
    await act(async () => mockSet(OFFLINE));
    expect(socket.closed).toBe(true);
    const before = world.paths.length;
    await act(async () => jest.advanceTimersByTime(120_000));
    expect(world.paths).toHaveLength(before);
  });

  it('a lock closes the channel and ends the requests at once', async () => {
    await stored(1);
    await openApp(ROUTES.security);
    const socket = await live();
    const u = user();
    await u.press(await screen.findByTestId('lock-now', {}, SLOW));
    await screen.findByTestId('lock-screen', {}, SLOW);
    expect(socket.closed).toBe(true);
    const before = world.paths.length;
    await act(async () => socket.changed(jti(1)));
    await act(async () => jest.advanceTimersByTime(60_000));
    expect(world.paths).toHaveLength(before);
  });

  it('pull to refresh', async () => {
    const id = await stored(1);
    await openList();
    await live();
    const before = world.pulls.length;
    world.statuses.set(jti(1), 'superseded');
    await fireEvent(screen.getByTestId('credentials-list'), 'refresh');
    await pulled(before + 1);
    await shows(id, 'replaced');
    expect(await toast()).toHaveTextContent(
      'Your Employment credential from Alpha Works was replaced by a newer version',
    );
    expect(screen.queryByTestId('status-changes')).toBeNull();
  });

  it('a lost device (Decision 087): the old phone shows Deactivated, its sentence, and cannot share it', async () => {
    const id = await stored(1);
    await openApp(ROUTES.credential(id));
    await screen.findByTestId('credential-detail-header', {}, SLOW);
    await waitFor(() => expect(FakeSocket.to(EMPLOYER)).toHaveLength(1), SLOW);
    const [socket] = FakeSocket.to(EMPLOYER);
    await act(async () => socket!.challenge());
    await waitFor(() => expect(socket!.sent).toHaveLength(1), SLOW);
    world.statuses.set(jti(1), 'revoked');
    await act(async () => socket!.subscribed(0, 0, [jti(1)]));
    for (let i = 0; i < 5; i += 1) await act(async () => jest.advanceTimersByTime(10));
    await waitFor(
      () =>
        expect(screen.getByTestId('credential-detail-sentence')).toHaveTextContent(
          en.detail.status.deactivated,
        ),
      SLOW,
    );
    expect(en.detail.status.deactivated).toContain('Deactivated — this device was reported lost');
    expect(screen.getByTestId('status-deactivated')).toBeOnTheScreen();
    expect(await toast()).toHaveTextContent(
      'Your Employment credential from Alpha Works was revoked',
    );
    expect(await vault.get(id)).toMatchObject({
      status: { value: 'revoked', reason: 'device_lost' },
    });
    for (let i = 0; i < 5; i += 1) await act(async () => jest.advanceTimersByTime(10));
  });

  it('Check now: this credential only; its screen shows the answer', async () => {
    const id = await stored(1, EMPLOYER, null);
    await stored(2);
    await openApp(ROUTES.credential(id));
    await screen.findByTestId('credential-detail-header', {}, SLOW);
    await live(EMPLOYER, 2);
    world.statuses.set(jti(1), 'revoked');
    world.pulls.length = 0;
    const u = user();
    await u.press(screen.getByTestId('credential-detail-check'));
    await waitFor(
      () =>
        expect(screen.getByTestId('credential-detail-sentence')).toHaveTextContent(
          en.detail.status.revoked,
        ),
      SLOW,
    );
    expect(world.pulls).toEqual([{ issuer: 'employer-a', ids: [jti(1)] }]);
    expect(screen.getByTestId('credential-detail-checked')).toHaveTextContent(
      'Last checked just now',
    );
    expect(await toast()).toHaveTextContent(
      'Your Employment credential from Alpha Works was revoked',
    );
  });

  it('a check the holder asked for that fails says so; the last status and its age stay', async () => {
    const id = await stored(1, EMPLOYER, {
      value: 'valid',
      checkedAt: new Date(Date.now() - 2 * 3_600_000 - 5000).toISOString(),
    });
    world.override = () => ({ status: 503, json: {} });
    await openApp(ROUTES.credential(id));
    await screen.findByTestId('credential-detail-header', {}, SLOW);
    await act(async () => jest.advanceTimersByTime(100));
    expect(screen.queryByTestId('toast')).toBeNull(); // not for a check of the wallet's own
    const u = user();
    await u.press(screen.getByTestId('credential-detail-check'));
    expect(await toast()).toHaveTextContent(en.sync.failed);
    expect(screen.getByTestId('credential-detail-checked')).toHaveTextContent(
      'Last checked 2 hours ago',
    );
    expect(screen.getByTestId('status-valid')).toBeOnTheScreen();
  });
});

describe('a live change', () => {
  it('the badge and the toast come from the signed status; View opens the credential; no banner', async () => {
    const id = await stored(1);
    await openList();
    const socket = await live();
    world.statuses.set(jti(1), 'revoked');
    await act(async () => socket.changed(jti(1)));
    expect(await toast()).toHaveTextContent(
      'Your Employment credential from Alpha Works was revoked',
    );
    await shows(id, 'revoked');
    expect(screen.queryByTestId('status-changes')).toBeNull();
    const u = user();
    await u.press(screen.getByTestId('toast-action'));
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen).toHavePathname(ROUTES.credential(id));
    await historyIs(([change]) => change!.seen);
    await u.press(await screen.findByTestId('stack-header-back', {}, SLOW));
    await screen.findByTestId('credentials-list', {}, SLOW);
    expect(screen.queryByTestId('status-changes')).toBeNull(); // told once
  });

  it('a second message about the same change: no second toast', async () => {
    await stored(1);
    await openList();
    const socket = await live();
    world.statuses.set(jti(1), 'revoked');
    await act(async () => socket.changed(jti(1)));
    await toast();
    await user().press(screen.getByTestId('toast-dismiss'));
    const before = world.pulls.length;
    await act(async () => socket.changed(jti(1)));
    await pulled(before + 1);
    await act(async () => jest.advanceTimersByTime(100));
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('an expiry is no news: no toast, no banner, but an entry in History', async () => {
    await stored(1);
    await openList();
    const socket = await live();
    world.statuses.set(jti(1), 'expired');
    await act(async () => socket.changed(jti(1)));
    await historyIs((entries) => entries.length === 1);
    await act(async () => jest.advanceTimersByTime(100));
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen.queryByTestId('status-changes')).toBeNull();
  });

  it('Sinhala', async () => {
    await stored(1, BANK);
    await openList();
    const socket = await live(BANK);
    await act(async () => void (await i18n.changeLanguage('si')));
    const [again] = FakeSocket.to(BANK);
    if (again !== socket) await live(BANK); // the texts are part of the sync's effect
    world.statuses.set(jti(1), 'superseded');
    await act(async () => FakeSocket.to(BANK)[0]!.changed(jti(1)));
    expect(await toast()).toHaveTextContent(
      si.sync.toast.replaced
        .replace('{{organisation}}', BANK.name)
        .replace('{{type}}', si.credentialTypes.KYCCredential),
    );
    expect(screen.getByTestId('toast-action')).toHaveTextContent(si.sync.view);
  });
});

describe('what changed while away', () => {
  it('a banner: the text, View opens the credential, and it never comes back', async () => {
    const id = await stored(1);
    world.statuses.set(jti(1), 'revoked');
    await openList();
    expect(await screen.findByTestId('status-changes-text', {}, SLOW)).toHaveTextContent(
      'Since your last visit: 1 credential was revoked',
    );
    expect(screen.queryByTestId('toast')).toBeNull();
    const u = user();
    await u.press(screen.getByRole('button', { name: 'View' }));
    expect(screen).toHavePathname(ROUTES.credential(id));
    await u.press(await screen.findByTestId('stack-header-back', {}, SLOW));
    await screen.findByTestId('credentials-list', {}, SLOW);
    await waitFor(() => expect(screen.queryByTestId('status-changes')).toBeNull(), SLOW);
    await fireEvent(screen.getByTestId('credentials-list'), 'refresh');
    await act(async () => jest.advanceTimersByTime(500));
    expect(screen.queryByTestId('status-changes')).toBeNull();
  });

  it('several: counted by kind; View history; stays until it is dismissed, also over a restart', async () => {
    await stored(1);
    await stored(2, BANK);
    await stored(3);
    world.statuses.set(jti(1), 'revoked');
    world.statuses.set(jti(2), 'revoked');
    world.statuses.set(jti(3), 'superseded');
    await openList();
    await waitFor(
      () =>
        expect(screen.getByTestId('status-changes-text')).toHaveTextContent(
          'Since your last visit: 2 credentials were revoked, 1 credential was replaced by a newer version',
        ),
      SLOW,
    );
    expect(screen.getByTestId('status-changes-view')).toHaveTextContent('View history');
    expect((await history()).every((c) => !c.seen)).toBe(true); // shown is not yet told
    const u = user();
    await u.press(screen.getByTestId('status-changes-dismiss'));
    await waitFor(() => expect(screen.queryByTestId('status-changes')).toBeNull(), SLOW);
    await historyIs((entries) => entries.every((c) => c.seen));
  });

  it('View history', async () => {
    await stored(1);
    await stored(2);
    world.statuses.set(jti(1), 'superseded');
    world.statuses.set(jti(2), 'superseded');
    await openList();
    expect(await screen.findByTestId('status-changes-text', {}, SLOW)).toHaveTextContent(
      'Since your last visit: 2 credentials were replaced by a newer version',
    );
    await user().press(screen.getByTestId('status-changes-view'));
    expect(screen).toHavePathname(ROUTES.history);
  });

  it('a credential that was removed is no news any more', async () => {
    const id = await stored(1);
    world.statuses.set(jti(1), 'revoked');
    await openList();
    await screen.findByTestId('status-changes', {}, SLOW);
    await act(async () => vault.remove(id));
    await fireEvent(screen.getByTestId('credentials-list'), 'refresh');
    await historyIs((entries) => entries.every((c) => c.seen));
    await act(async () => jest.advanceTimersByTime(500));
  });

  it('a toast that a lock prevented is told by the banner next time', async () => {
    await stored(1);
    await openApp(ROUTES.security);
    const socket = await live();
    world.statuses.set(jti(1), 'revoked');
    jest.spyOn(vault, 'markSeen').mockRejectedValue(new vault.VaultLockedError());
    await act(async () => socket.changed(jti(1)));
    await toast();
    const u = user();
    await u.press(screen.getByTestId('lock-now'));
    await screen.findByTestId('lock-screen', {}, SLOW);
    expect(screen.queryByTestId('toast')).toBeNull(); // nothing of a credential over the lock screen
    expect(announcing.has((await unseen())!)).toBe(false);
  });
  const unseen = async () => {
    vault.openVault();
    const [change] = await history();
    vault.closeVault();
    return change!.seen ? undefined : change!.id;
  };
});

describe('History', () => {
  it('an entry per change; its page: type, organisation, new status, time; View credential', async () => {
    const id = await stored(1);
    world.statuses.set(jti(1), 'revoked');
    await openList();
    await shows(id, 'revoked');
    const [change] = await history();
    const u = user();
    await u.press(screen.getByTestId('tab-history'));
    const row = await screen.findByTestId(`history-${change!.id}`, {}, SLOW);
    expect(row.props.accessibilityLabel).toBe(
      `Status changed: Revoked, Employment credential · Alpha Works · ${formatDateTime(change!.at, 'en')}`,
    );
    await u.press(row);
    expect(screen).toHavePathname(ROUTES.historyEntry(change!.id));
    const page = within(await screen.findByTestId('history-change', {}, SLOW));
    for (const text of [
      'Employment credential',
      'Alpha Works',
      'Revoked',
      formatDateTime(change!.at, 'en'),
    ]) {
      expect(page.getByText(text)).toBeOnTheScreen();
    }
    await u.press(screen.getByTestId('history-view-credential'));
    expect(screen).toHavePathname(ROUTES.credential(id));
  });

  it('in a release build: the changes without samples', async () => {
    jest.spyOn(appInfo, 'sampleDataEnabled').mockReturnValue(false);
    await stored(1);
    world.statuses.set(jti(1), 'superseded');
    await openApp(ROUTES.history);
    expect(await screen.findByTestId('history-changes', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText('Status changed: Replaced')).toBeOnTheScreen();
    expect(screen.queryByTestId('history-sample-history-1')).toBeNull();
  });

  it('sharings: who, which credential, when, how it ended; the page lists the claim NAMES only', async () => {
    jest.spyOn(appInfo, 'sampleDataEnabled').mockReturnValue(false);
    vault.openVault();
    const at = '2026-12-03T05:00:00.000Z';
    const shared = await vault.recordShare({
      verifierName: 'Zyx Verifier',
      verifierNameSi: null,
      at,
      credentialTypes: ['EmploymentCredential'],
      claimNames: ['full_name', 'designation'],
      result: 'shared',
    });
    await vault.recordShare({
      verifierName: 'Zyx Other',
      verifierNameSi: null,
      at,
      credentialTypes: ['KYCCredential'],
      claimNames: [],
      result: 'unknown',
    });
    vault.closeVault();
    await openApp(ROUTES.history);
    const list = within(await screen.findByTestId('history-shares', {}, SLOW));
    expect(list.getByText('Shared with Zyx Verifier')).toBeOnTheScreen();
    expect(list.getByText('Maybe shared with Zyx Other')).toBeOnTheScreen();
    const u = user();
    await u.press(screen.getByTestId(`history-${shared.id}`));
    expect(screen).toHavePathname(ROUTES.historyEntry(shared.id));
    const page = within(await screen.findByTestId('history-share', {}, SLOW));
    for (const text of [
      'Zyx Verifier',
      'Employment credential',
      formatDateTime(at, 'en'),
      en.history.shares.results.shared, // delivered, outcome unknown (Decision 049)
    ])
      expect(page.getByText(text)).toBeOnTheScreen();
    expect(screen.getByTestId('history-claim-full_name')).toBeOnTheScreen();
    expect(screen.getByTestId('history-claim-designation')).toBeOnTheScreen();
    expect(screen.getByText(en.history.shares.namesOnly)).toBeOnTheScreen();
  });

  async function shareOf(entry: Partial<Parameters<typeof vault.recordShare>[0]> = {}) {
    vault.openVault();
    const record = await vault.recordShare({
      verifierName: 'Zyx Verifier',
      verifierNameSi: 'සයික්ස් සත්‍යාපකයා',
      at: '2026-12-02T05:00:00.000Z',
      credentialTypes: ['EmploymentCredential'],
      claimNames: [],
      result: 'failed',
      ...entry,
    });
    vault.closeVault();
    return record;
  }

  it('sharings in Sinhala: the Sinhala name in the list and on the page; no details: no list of names', async () => {
    jest.spyOn(appInfo, 'sampleDataEnabled').mockReturnValue(false);
    const share = await shareOf();
    await openApp(ROUTES.history);
    await screen.findByTestId('history-shares', {}, SLOW);
    await act(async () => void (await i18n.changeLanguage('si')));
    const list = within(screen.getByTestId('history-shares'));
    expect(list.getByText('සයික්ස් සත්‍යාපකයා සමඟ බෙදා නොගත්තා')).toBeOnTheScreen();
    await user().press(screen.getByTestId(`history-${share.id}`));
    const page = within(await screen.findByTestId('history-share', {}, SLOW));
    expect(page.getByText('සයික්ස් සත්‍යාපකයා')).toBeOnTheScreen();
    expect(page.getByText(si.history.shares.results.failed)).toBeOnTheScreen();
    expect(screen.queryByTestId('history-share-claims')).toBeNull();
    await act(async () => void (await i18n.changeLanguage('en')));
  });

  it('a sharing’s page in a language the wallet does not have: English labels, the verifier’s own name', async () => {
    jest.spyOn(appInfo, 'sampleDataEnabled').mockReturnValue(false);
    const share = await shareOf({
      verifierNameSi: null,
      claimNames: ['full_name'],
      result: 'shared',
    });
    await openApp(ROUTES.historyEntry(share.id));
    await screen.findByTestId('history-share', {}, SLOW);
    await act(async () => void (await i18n.changeLanguage('de')));
    const page = within(screen.getByTestId('history-share'));
    expect(page.getByText('Zyx Verifier')).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('history-share-claims')).getByText('Full name'),
    ).toBeOnTheScreen();
    await act(async () => void (await i18n.changeLanguage('en')));
  });

  it('an entry that is not in the history (neither a sharing nor a change): not found, back to the list', async () => {
    jest.spyOn(appInfo, 'sampleDataEnabled').mockReturnValue(false);
    await shareOf();
    await openApp(ROUTES.historyEntry('not-an-entry'));
    expect(await screen.findByText(en.history.notFoundTitle, {}, SLOW)).toBeOnTheScreen();
    await user().press(screen.getByRole('button', { name: en.history.backToList }));
    expect(screen).toHavePathname(ROUTES.history);
  });

  it('cannot be opened: an error with a retry', async () => {
    jest.spyOn(vault, 'history').mockRejectedValueOnce(new vault.VaultStoreError());
    await openApp(ROUTES.history);
    await screen.findByTestId('history-failed', {}, SLOW);
    await user().press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByTestId('history-sample-history-1', {}, SLOW)).toBeOnTheScreen();
  });
});

describe('formatDateTime', () => {
  it('date and time in Sri Lanka; never throws', () => {
    expect(formatDateTime('2026-11-30T06:30:00Z', 'en')).toBe('30 Nov 2026, 12:00');
    expect(formatDateTime('2026-11-30T06:30:00Z', 'si')).toMatch(/2026/);
    expect(formatDateTime('soon', 'en')).toBe('soon');
    jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new RangeError('no data');
    });
    expect(formatDateTime('2026-11-30T06:30:00Z', 'en')).toBe('2026-11-30 06:30 UTC');
  });
});

describe('toast with an action', () => {
  const pressed = jest.fn();
  const shown = jest.fn();
  function Shower({ count = 1 }: { count?: number }) {
    const { show, dismissSensitive } = useToast();
    const { lock } = useLock();
    return (
      <>
        <Pressable
          testID="show"
          onPress={() => {
            for (let i = 1; i <= count; i += 1)
              show({
                message: `Secret ${i}`,
                sensitive: true,
                action: { label: 'Go', onPress: pressed },
                onShown: () => shown(i),
              });
            show({ message: 'Plain' });
          }}
        >
          <Text>show</Text>
        </Pressable>
        <Pressable testID="clear" onPress={dismissSensitive}>
          <Text>clear</Text>
        </Pressable>
        <Pressable testID="lock" onPress={() => lock('manual')}>
          <Text>lock</Text>
        </Pressable>
      </>
    );
  }
  const press = (id: string) => fireEvent.press(screen.getByTestId(id));

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('stays 8 s, calls onShown once when its turn comes, and the action once', async () => {
    await renderWithProviders(<Shower count={2} />);
    await press('show');
    expect(screen.getByTestId('toast-message')).toHaveTextContent('Secret 1');
    expect(shown.mock.calls).toEqual([[1]]);
    await act(async () => jest.advanceTimersByTime(TOAST_ACTION_DURATION_MS - 1));
    expect(screen.getByTestId('toast-message')).toHaveTextContent('Secret 1');
    await act(async () => jest.advanceTimersByTime(1));
    expect(screen.getByTestId('toast-message')).toHaveTextContent('Secret 2');
    expect(shown.mock.calls).toEqual([[1], [2]]);
    const action = screen.getByRole('button', { name: 'Go' });
    await fireEvent.press(action);
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('toast-message')).toHaveTextContent('Plain');
    expect(screen.queryByTestId('toast-action')).toBeNull();
  });

  it('dismissSensitive() drops the shown and the waiting ones, and only those', async () => {
    await renderWithProviders(<Shower count={TOAST_QUEUE_LIMIT - 1} />);
    await press('show');
    await press('clear');
    expect(screen.getByTestId('toast-message')).toHaveTextContent('Plain');
    expect(shown.mock.calls).toEqual([[1]]);
  });
});
