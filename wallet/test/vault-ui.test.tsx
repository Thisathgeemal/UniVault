/**
 * The vault in the app, on the REAL app/ tree: Credentials list and detail read it, the empty state,
 * the error card with Remove, nothing decrypted behind the lock screen (the vault closes, the screens
 * drop their data) and everything back after the unlock, a missing key → Recovery, the Diagnostics
 * card (hidden in production builds) and the Android backup plugin. The list itself (sections, cards,
 * states): credential-list.test.tsx.
 */
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StyleSheet } from 'react-native';
import DiagnosticsScreen from '../app/(tabs)/settings/diagnostics';
import appConfig from '../app.config';
import * as appInfo from '../src/config/app-info';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { ROUTES } from '../src/navigation/routes';
import * as keys from '../src/security/keys';
import { SECURE_ITEMS } from '../src/security/secure-items';
import { lightColors } from '../src/theme';
import * as devTools from '../src/vault/dev-tools';
import { VaultLockedError } from '../src/vault/errors';
import * as vault from '../src/vault/vault';
import { renderWithProviders } from './render';
import { secureStore, TEST_PIN } from './setup-state';
import { deleteRaw, newRecord, readRaw, SECRETS, vaultFileNames, writeRaw } from './vault-helpers';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const open = (initialUrl: string) => renderRouter(APP_DIR, { initialUrl });
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;

afterEach(() => jest.restoreAllMocks());

/** Stores records as if an earlier session had, then leaves the vault closed. */
async function stored(...overrides: Parameters<typeof newRecord>[0][]): Promise<string[]> {
  vault.openVault();
  const ids: string[] = [];
  for (const override of overrides) ids.push(await vault.put(await newRecord(override)));
  vault.closeVault();
  return ids;
}
const corrupt = (id: string) =>
  writeRaw(`${id}.json`, readRaw(`${id}.json`).replace('"ct":"', '"ct":"AAAA'));
async function typePin(u: ReturnType<typeof userEvent.setup>) {
  for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
}

describe('Credentials tab', () => {
  it('an empty vault: the empty state, no sample data', async () => {
    await open(ROUTES.credentials);
    expect(await screen.findByText(en.credentials.emptyTitle, {}, SLOW)).toBeOnTheScreen();
    expect(screen.queryByTestId('sample-notice')).toBeNull();
  });

  it('lists what is in the vault and opens the detail', async () => {
    const [a, b] = await stored({}, { holderDisplayName: 'Second Holder' });
    const u = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await open(ROUTES.credentials);
    expect(await screen.findByTestId(`credential-${a}`, {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByTestId(`credential-${a}`).props.accessibilityLabel).toContain(
      SECRETS.holder,
    );
    expect(screen.getByTestId(`credential-${b}`).props.accessibilityLabel).toContain(
      en.status.notChecked,
    );
    await u.press(screen.getByTestId(`credential-${a}`));
    expect(await screen.findByText(SECRETS.issuer, {}, SLOW)).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.credential(a!));
  });

  it('an unreadable credential: an error card in the revoked colours; the others work', async () => {
    const [good, bad] = await stored({}, {});
    corrupt(bad!);
    const u = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await open(ROUTES.credentials);
    const card = await screen.findByTestId(`unreadable-${bad}`, {}, SLOW);
    expect(flat(card.props.style).backgroundColor).toBe(lightColors.statusRevokedBg);
    expect(screen.getByText(en.credentials.unreadable.title)).toHaveStyle({
      color: lightColors.statusRevokedText,
    });
    expect(en.credentials.unreadable.title).toBe('This credential can’t be read');
    expect(screen.getByTestId(`credential-${good}`)).toBeOnTheScreen();

    await u.press(screen.getByTestId(`unreadable-${bad}-remove`));
    await u.press(screen.getByTestId(`unreadable-${bad}-dialog-cancel`));
    expect(vaultFileNames()).toContain(`${bad}.json`);
    await u.press(screen.getByTestId(`unreadable-${bad}-remove`));
    await u.press(screen.getByTestId(`unreadable-${bad}-dialog-confirm`));
    await screen.findByTestId('pin-prompt', {}, SLOW);
    await typePin(u);
    await waitFor(() => expect(screen.queryByTestId(`unreadable-${bad}`)).toBeNull(), SLOW);
    expect(vaultFileNames()).not.toContain(`${bad}.json`);
    expect(screen.getByTestId(`credential-${good}`)).toBeOnTheScreen();
  });

  it('a missing credential: an error card; nothing is deleted until Remove is confirmed', async () => {
    vault.openVault();
    const record = await newRecord();
    const gone = await vault.put(record);
    vault.closeVault();
    const [good] = await stored({});
    deleteRaw(`${gone}.json`);
    const hasKey = async () => (await keys.listKeys()).some((k) => k.kid === record.holderKid);
    const u = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await open(ROUTES.credentials);
    const card = await screen.findByTestId(`missing-${gone}`, {}, SLOW);
    expect(flat(card.props.style).backgroundColor).toBe(lightColors.statusRevokedBg);
    expect(screen.getByText('This credential is missing from this phone')).toBeOnTheScreen();
    expect(within(card).getByText(new RegExp(SECRETS.issuer.slice(0, 11)))).toBeOnTheScreen();
    expect(screen.getByTestId(`credential-${good}`)).toBeOnTheScreen();
    expect(await hasKey()).toBe(true);

    await u.press(screen.getByTestId(`missing-${gone}-remove`));
    expect(screen.getByText(en.credentials.missing.confirmMessage)).toBeOnTheScreen();
    await u.press(screen.getByTestId(`missing-${gone}-dialog-cancel`));
    expect(await hasKey()).toBe(true);
    await u.press(screen.getByTestId(`missing-${gone}-remove`));
    await u.press(screen.getByTestId(`missing-${gone}-dialog-confirm`));
    await screen.findByTestId('pin-prompt', {}, SLOW);
    await typePin(u);
    await waitFor(() => expect(screen.queryByTestId(`missing-${gone}`)).toBeNull(), SLOW);
    expect(await hasKey()).toBe(false);
  });

  it('a removal that fails says so and keeps the card', async () => {
    const [bad] = await stored({});
    corrupt(bad!);
    jest.spyOn(vault, 'remove').mockRejectedValueOnce(new Error('disk'));
    const u = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await open(ROUTES.credentials);
    await u.press(await screen.findByTestId(`unreadable-${bad}-remove`, {}, SLOW));
    await u.press(screen.getByTestId(`unreadable-${bad}-dialog-confirm`));
    await screen.findByTestId('pin-prompt', {}, SLOW);
    await typePin(u);
    expect(await screen.findByText(en.credentials.unreadable.removeFailed)).toBeOnTheScreen();
    expect(screen.getByTestId(`unreadable-${bad}`)).toBeOnTheScreen();
  });

  it('a store that fails: the error state, and Try again', async () => {
    const [id] = await stored({});
    const get = jest.requireMock<{ getItemAsync: jest.Mock }>('expo-secure-store').getItemAsync;
    const real = get.getMockImplementation()!;
    await open(ROUTES.settings);
    await screen.findByTestId('settings-screen');
    get.mockImplementation(async (key: string, ...rest: unknown[]) => {
      if (key === SECURE_ITEMS.vaultKey) throw new Error('keystore');
      return real(key, ...rest) as Promise<string | null>;
    });
    const u = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await u.press(screen.getByTestId('tab-credentials'));
    expect(await screen.findByTestId('credentials-failed', {}, SLOW)).toBeOnTheScreen();
    get.mockImplementation(real);
    await u.press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByTestId(`credential-${id}`, {}, SLOW)).toBeOnTheScreen();
  });
});

describe('Credential detail', () => {
  it('an unknown id is not found', async () => {
    await open(ROUTES.credential('f'.repeat(32)));
    expect(await screen.findByText(en.credentials.notFoundTitle, {}, SLOW)).toBeOnTheScreen();
  });

  it('an unreadable credential says so and goes back to the list', async () => {
    const [bad] = await stored({});
    corrupt(bad!);
    const u = userEvent.setup();
    await open(ROUTES.credential(bad!));
    expect(await screen.findByText(en.credentials.unreadable.message, {}, SLOW)).toBeOnTheScreen();
    await u.press(screen.getByRole('button', { name: en.credentials.backToList }));
    expect(screen).toHavePathname(ROUTES.credentials);
  });

  it('a failing store is not "damaged"', async () => {
    const [id] = await stored({});
    jest.spyOn(vault, 'get').mockRejectedValue(new Error('disk'));
    await open(ROUTES.credential(id!));
    expect(await screen.findByText(en.credentials.loadFailed, {}, SLOW)).toBeOnTheScreen();
  });
});

describe('locking', () => {
  it('locked at start: nothing is decrypted or in the tree; everything after the unlock', async () => {
    const [id] = await stored({});
    jest.spyOn(appInfo, 'lockOnAppStart').mockReturnValue(true);
    const u = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await open(ROUTES.credentials);
    await screen.findByTestId('pin-prompt', {}, SLOW);
    await expect(vault.list()).rejects.toThrow(VaultLockedError);
    expect(JSON.stringify(screen.toJSON())).not.toContain(SECRETS.holder);
    await typePin(u);
    expect(await screen.findByTestId(`credential-${id}`, {}, SLOW)).toBeOnTheScreen();
  });

  it('every lock closes the vault, clears the cache and empties the mounted screens', async () => {
    const [id] = await stored({});
    const u = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await open(ROUTES.credentials);
    await u.press(await screen.findByTestId(`credential-${id}`, {}, SLOW));
    await screen.findByText(SECRETS.issuer, {}, SLOW);
    await u.press(screen.getByTestId('tab-settings'));
    await u.press(await screen.findByTestId('settings-security'));
    await u.press(await screen.findByTestId('lock-now'));
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    await expect(vault.get(id!)).rejects.toThrow(VaultLockedError);
    const hidden = JSON.stringify(screen.toJSON());
    for (const secret of [SECRETS.holder, SECRETS.issuer]) expect(hidden).not.toContain(secret);

    await u.press(screen.getByTestId('lock-unlock'));
    await screen.findByTestId('pin-prompt');
    await typePin(u);
    await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull(), SLOW);
    await u.press(screen.getByTestId('tab-credentials'));
    expect(await screen.findByText(SECRETS.issuer, {}, SLOW)).toBeOnTheScreen();
  });

  it('unmounting the app closes the vault', async () => {
    const [id] = await stored({});
    const { unmount } = await open(ROUTES.credentials);
    await screen.findByTestId(`credential-${id}`, {}, SLOW);
    await act(async () => unmount());
    await expect(vault.list()).rejects.toThrow(VaultLockedError);
  });
});

describe('a missing vault key', () => {
  it('at start: Recovery', async () => {
    await stored({});
    secureStore.delete(SECURE_ITEMS.vaultKey);
    await open(ROUTES.credentials);
    expect(await screen.findByTestId('recovery-screen', {}, SLOW)).toBeOnTheScreen();
  });

  it('noticed while the app is open: Recovery', async () => {
    await stored({});
    const u = userEvent.setup();
    await open(ROUTES.settings);
    await screen.findByTestId('settings-screen');
    secureStore.delete(SECURE_ITEMS.vaultKey);
    await u.press(screen.getByTestId('tab-credentials'));
    expect(await screen.findByTestId('recovery-screen', {}, SLOW)).toBeOnTheScreen();
  });

  it('Reset wallet then deletes the files and opens onboarding', async () => {
    await stored({}, {});
    secureStore.delete(SECURE_ITEMS.vaultKey);
    const u = userEvent.setup();
    await open(ROUTES.credentials);
    await u.press(await screen.findByTestId('recovery-reset', {}, SLOW));
    await u.press(screen.getByTestId('recovery-dialog-confirm'));
    expect(await screen.findByTestId('onboarding-language', {}, SLOW)).toBeOnTheScreen();
    expect(vaultFileNames()).toEqual([]);
  });
});

describe('a rolled-back index', () => {
  it('Recovery as soon as it can be seen (after the unlock), also at the next start', async () => {
    const [first] = await stored({});
    const old = readRaw('index.json');
    await stored({});
    writeRaw('index.json', old);
    jest.spyOn(appInfo, 'lockOnAppStart').mockReturnValue(true);
    const u = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await open(ROUTES.credentials);
    await screen.findByTestId('pin-prompt', {}, SLOW); // nothing is decrypted before the PIN
    await typePin(u);
    expect(await screen.findByTestId('recovery-screen', {}, SLOW)).toBeOnTheScreen();
    expect(screen.queryByTestId(`credential-${first}`)).toBeNull();
    await expect(vault.list()).rejects.toThrow(VaultLockedError); // the app is gone behind it
    expect(secureStore.get(SECURE_ITEMS.vaultIndexVersion)).toBe('2');

    await u.press(screen.getByTestId('recovery-reset'));
    await u.press(screen.getByTestId('recovery-dialog-confirm'));
    expect(await screen.findByTestId('onboarding-language', {}, SLOW)).toBeOnTheScreen();
    expect(vaultFileNames()).toEqual([]);
    expect(secureStore.has(SECURE_ITEMS.vaultIndexVersion)).toBe(false);
  });
});

describe('Sinhala review markers', () => {
  it('every vault string in si.ts is marked for review', () => {
    const lines = readFileSync(join(__dirname, '../src/i18n/locales/si.ts'), 'utf8').split('\n');
    const marker = /\/\/ needs native-speaker review/;
    const names = [
      ...Object.keys(si.diagnostics).filter((name) => name.startsWith('vault')),
      ...Object.keys(si.credentials.missing),
      ...Object.keys(si.credentials.unreadable),
      'loadFailed',
    ];
    for (const name of names) {
      const at = lines.flatMap((line, n) =>
        new RegExp(`^ {4,6}${name}:`).test(line) && marker.test(lines[n - 1]!) ? [n] : [],
      );
      expect([name, at.length > 0]).toEqual([name, true]);
    }
    for (const text of [si.onboarding.security.offline, si.onboarding.privacyDetails.onPhone]) {
      const n = lines.findIndex((line) => line.includes(text));
      expect(marker.test(lines[n - 1]! + lines[n - 2]!)).toBe(true);
    }
  });
});

describe('Diagnostics: Vault', () => {
  async function openCard() {
    await open(ROUTES.diagnostics);
    expect(await screen.findByTestId('vault-count', {}, SLOW)).toHaveTextContent('0');
    return userEvent.setup();
  }
  const idle = () => waitFor(() => expect(screen.getByTestId('vault-add')).toBeEnabled(), SLOW);

  it('add a sample, show the ciphertext, corrupt it', async () => {
    const u = await openCard();
    await u.press(screen.getByTestId('vault-raw'));
    expect(await screen.findByText(en.diagnostics.vaultEmpty, {}, SLOW)).toBeOnTheScreen();
    await idle();
    await u.press(screen.getByTestId('vault-add'));
    await waitFor(() => expect(screen.getByTestId('vault-count')).toHaveTextContent('1'), SLOW);
    await idle();
    await u.press(screen.getByTestId('vault-raw'));
    const raw = await screen.findByTestId('vault-raw-content', {}, SLOW);
    expect(raw).toHaveTextContent(/"alg":"A256GCM"/);
    expect(raw).not.toHaveTextContent(/Diagnostics/);
    await idle();
    await u.press(screen.getByTestId('vault-corrupt'));
    await waitFor(
      () => expect(screen.getByTestId('vault-unreadable')).toHaveTextContent('1'),
      SLOW,
    );
    await idle();
  });

  it('add mixed samples: six credentials, one unreadable, all in the list', async () => {
    const u = await openCard();
    await u.press(screen.getByTestId('vault-mixed'));
    await waitFor(() => expect(screen.getByTestId('vault-count')).toHaveTextContent('6'), SLOW);
    expect(screen.getByTestId('vault-unreadable')).toHaveTextContent('1');
    expect(screen.getByText(en.diagnostics.vaultMixedAdded)).toBeOnTheScreen();
    await idle();
    await u.press(screen.getByTestId('tab-credentials'));
    expect(await screen.findByTestId('credentials-summary', {}, SLOW)).toHaveTextContent(
      '5 credentials from 2 organisations',
    );
    for (const status of ['valid', 'expired', 'revoked', 'replaced', 'notChecked']) {
      expect(screen.getByTestId(`status-${status}`)).toBeOnTheScreen();
    }
  });

  it('the self-test: Pass, nothing left behind', async () => {
    const u = await openCard();
    await u.press(screen.getByTestId('vault-self-test'));
    await waitFor(
      () =>
        expect(screen.getByTestId('vault-result').props.accessibilityLabel).toBe(
          en.diagnostics.pass,
        ),
      SLOW,
    );
    await idle();
    expect(screen.getByTestId('vault-count')).toHaveTextContent('0');
  });

  it('a failed self-test shows its code; an error shows a plain message; an empty vault says so', async () => {
    const u = await openCard();
    jest
      .spyOn(devTools, 'runVaultSelfTest')
      .mockResolvedValueOnce({ pass: false, durationMs: 1, failure: 'TAMPER' });
    await u.press(screen.getByTestId('vault-self-test'));
    expect(await screen.findByText('Reason: TAMPER', {}, SLOW)).toBeOnTheScreen();
    await idle();
    jest.spyOn(devTools, 'addSampleCredential').mockRejectedValueOnce(new Error('secret'));
    await u.press(screen.getByTestId('vault-add'));
    expect(await screen.findByText(en.diagnostics.vaultFailed, {}, SLOW)).toBeOnTheScreen();
    await idle();
    await u.press(screen.getByTestId('vault-corrupt'));
    await idle();
    expect(vaultFileNames()).toEqual([]);
  });

  it('is hidden in production builds', async () => {
    jest.spyOn(appInfo, 'diagnosticsEnabled').mockReturnValue(false);
    await renderWithProviders(<DiagnosticsScreen />);
    expect(screen.getByText(en.diagnostics.unavailable)).toBeOnTheScreen();
    for (const id of ['vault-card', 'vault-add', 'vault-mixed', 'vault-raw', 'vault-corrupt']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    const source = readFileSync(join(APP_DIR, '(tabs)/settings/diagnostics.tsx'), 'utf8');
    expect(source).toContain('if (!__DEV__ || !diagnosticsEnabled())');
  });
});

describe('Android backup exclusion (development and release builds)', () => {
  const plugin = jest.requireActual<{
    ATTRIBUTES: Record<string, string>;
    FILES: Record<string, string>;
    writeRules: (dir: string) => void;
  }>('../plugins/with-no-android-backup');

  it('the app config uses it instead of expo-secure-store’s own rules', () => {
    const config = appConfig({ config: {} } as never);
    expect(config.plugins).toContainEqual(['expo-secure-store', { configureAndroidBackup: false }]);
    expect(config.plugins).toContain('./plugins/with-no-android-backup.js');
    expect(config.android?.allowBackup).toBe(false);
  });

  it('excludes every domain from cloud backup and device transfer', () => {
    expect(plugin.ATTRIBUTES).toEqual({
      'android:allowBackup': 'false',
      'android:fullBackupContent': '@xml/univault_backup_rules',
      'android:dataExtractionRules': '@xml/univault_data_extraction_rules',
    });
    const domains = ['root', 'file', 'database', 'sharedpref', 'external'];
    const { univault_backup_rules: old, univault_data_extraction_rules: current } = plugin.FILES;
    for (const domain of domains) {
      const rule = `<exclude domain="${domain}" path="."/>`;
      expect(old!.split(rule)).toHaveLength(2);
      expect(current!.split(rule)).toHaveLength(3); // cloud-backup and device-transfer
    }
    expect(old! + current!).not.toContain('<include');
  });

  it('writes the rule files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'univault-backup-'));
    try {
      plugin.writeRules(join(dir, 'xml'));
      for (const name of Object.keys(plugin.FILES)) {
        expect(existsSync(join(dir, 'xml', `${name}.xml`))).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
