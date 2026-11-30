/**
 * The Credentials tab on the REAL app/ tree: summary line, "Needs attention", a section per
 * organisation, the cards and their labels, replaced cards, the empty state, pull-to-refresh, that only
 * index summaries are read, dark mode, large text and Sinhala.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppState, StyleSheet } from 'react-native';
import { CredentialCard, CredentialSectionHeader, EmptyState } from '../src/components';
import * as refreshing from '../src/credentials/refresh-statuses';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { PREFERENCE_KEYS } from '../src/lib/preferences';
import { ROUTES } from '../src/navigation/routes';
import { darkColors, lightColors, MIN_TOUCH_TARGET } from '../src/theme';
import * as cipher from '../src/vault/cipher';
import { addMixedSamples } from '../src/vault/dev-tools';
import type { NewVaultRecord, StatusCache } from '../src/vault/record';
import * as vault from '../src/vault/vault';
import { renderWithProviders } from './render';
import { newRecord, readRaw, writeRaw } from './vault-helpers';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const open = () => renderRouter(APP_DIR, { initialUrl: ROUTES.credentials });
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;
const list = () => screen.findByTestId('credentials-list', {}, SLOW);
const spinning = () => screen.getByTestId('credentials-list').props.refreshing as boolean;
const label = (id: string) =>
  screen.getByTestId(`credential-${id}`).props.accessibilityLabel as string;

afterEach(() => jest.restoreAllMocks());

const BANK = { id: 'https://bank.example/issuers/b', name: 'Beta Bank' };
const EMPLOYER = { id: 'https://work.example/issuers/a', name: 'Alpha Works' };

/** Stores as if an earlier session had, then leaves the vault closed. */
async function stored(
  ...records: [Partial<NewVaultRecord>, (StatusCache | null)?][]
): Promise<string[]> {
  vault.openVault();
  const ids: string[] = [];
  for (const [overrides, status] of records) {
    ids.push(await vault.put(await newRecord(overrides), status ?? null));
  }
  vault.closeVault();
  return ids;
}
/** A status checked that long ago (real time, so a little longer once it is shown). */
const checked = (value: StatusCache['value'], ago: number): StatusCache => ({
  value,
  checkedAt: new Date(Date.now() - ago - 5000).toISOString(),
});
const corrupt = (id: string) =>
  writeRaw(`${id}.json`, readRaw(`${id}.json`).replace('"ct":"', '"ct":"AAAA'));

/** Every test id in the list that matches, in the order on screen. */
const order = (pattern: RegExp) =>
  screen.getAllByTestId(pattern).map((element) => element.props.testID as string);

describe('sections', () => {
  it('summary, Needs attention first, then one section per organisation by name', async () => {
    const [bank, employer, bad, second] = await stored(
      [{ issuer: BANK }],
      [{ issuer: EMPLOYER }],
      [{ issuer: BANK }],
      [{ issuer: BANK, receivedAt: '2026-11-30T08:00:00.000Z' }],
    );
    corrupt(bad!);
    await open();
    await list();
    expect(screen.getByTestId('credentials-summary')).toHaveTextContent(
      '3 credentials from 2 organisations',
    );
    expect(order(/^(section-.*|credential-[0-9a-f]+|unreadable-[0-9a-f]+)$/)).toEqual([
      'section-needs-attention',
      `unreadable-${bad}`,
      `section-${EMPLOYER.id}`,
      `credential-${employer}`,
      `section-${BANK.id}`,
      `credential-${second}`, // the newest first
      `credential-${bank}`,
    ]);
  });

  it('a section header: name (h3), host (caption, text-muted), count; one spoken heading', async () => {
    await stored([{ issuer: BANK }], [{ issuer: BANK }]);
    await open();
    await list();
    const header = screen.getByRole('header', { name: 'Beta Bank, bank.example, 2 credentials' });
    expect(within(header).getByText('Beta Bank')).toHaveStyle({ fontSize: 16 });
    for (const caption of ['bank.example', '2 credentials']) {
      expect(within(header).getByText(caption)).toHaveStyle({
        fontSize: 12,
        color: lightColors.textMuted,
      });
    }
    expect(screen.getByTestId('credentials-summary')).toHaveTextContent(
      '2 credentials from 1 organisation',
    );
  });

  it('one credential: singular words', async () => {
    await stored([{ issuer: BANK }]);
    await open();
    await list();
    expect(screen.getByTestId('credentials-summary')).toHaveTextContent(
      '1 credential from 1 organisation',
    );
    expect(screen.getByRole('header', { name: /, 1 credential$/ })).toBeOnTheScreen();
  });

  it('only entries that need attention: no summary line, no empty state', async () => {
    const [bad] = await stored([{}]);
    corrupt(bad!);
    await open();
    await list();
    expect(
      screen.getByRole('header', { name: `${en.credentials.needsAttention}, 1 credential` }),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('credentials-summary')).toBeNull();
    expect(screen.queryByTestId('credentials-empty')).toBeNull();
  });

  it('a long list is complete', async () => {
    const ids = await stored(...Array.from({ length: 12 }, () => [{ issuer: BANK }] as [object]));
    await open();
    await list();
    expect(order(/^credential-[0-9a-f]+$/).sort()).toEqual(
      ids.map((id) => `credential-${id}`).sort(),
    );
  });

  it('padded and at most 560 pt wide, like every screen', async () => {
    await stored([{}]);
    await open();
    expect(flat((await list()).props.contentContainerStyle)).toMatchObject({
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 24,
      maxWidth: 560,
      alignSelf: 'center',
    });
  });
});

describe('cards', () => {
  it('the label: type, organisation, holder, status, expiry, last check; a press opens the detail', async () => {
    const [id] = await stored([
      { issuer: BANK, expiresAt: '2099-10-12T00:00:00.000Z', holderDisplayName: 'Some Holder' },
      checked('valid', 5 * MINUTE),
    ]);
    const u = userEvent.setup();
    await open();
    await list();
    expect(label(id!)).toBe(
      'KYC credential, issued by Beta Bank, holder Some Holder, status Valid, Expires 12 Oct 2099, Checked 5 minutes ago',
    );
    const card = screen.getByTestId(`credential-${id}`);
    expect(card.props.accessibilityRole).toBe('button');
    expect(within(card).getByText('Checked 5 minutes ago')).toBeOnTheScreen();
    await u.press(card);
    expect(await screen.findByTestId('credential-detail-header', {}, SLOW)).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.credential(id!));
  });

  it('never checked: that badge, and no last-checked text', async () => {
    const [id] = await stored([{}]);
    await open();
    await list();
    expect(screen.getByTestId('status-notChecked')).toBeOnTheScreen();
    expect(label(id!)).toContain(`status ${en.status.notChecked}`);
    expect(label(id!)).not.toContain('Checked');
  });

  it('cached valid but past its date: Expired, offline, with "Expired on"', async () => {
    const [id] = await stored([
      { expiresAt: '2025-10-12T00:00:00.000Z' },
      checked('valid', 2 * DAY),
    ]);
    await open();
    await list();
    expect(screen.getByTestId('status-expired')).toBeOnTheScreen();
    expect(label(id!)).toMatch(/status Expired, Expired on 12 Oct 2025, Checked 2 days ago$/);
  });

  it('revoked and past its date: still Revoked, but "Expired on" (it does not expire any more)', async () => {
    const [id] = await stored([{ expiresAt: '2025-10-12T00:00:00.000Z' }, checked('revoked', DAY)]);
    await open();
    await list();
    expect(label(id!)).toContain('status Revoked, Expired on 12 Oct 2025');
  });

  it('replaced: dimmed with tokens (no opacity), labelled, last in its section', async () => {
    const [replaced, valid] = await stored(
      [{ issuer: BANK, receivedAt: '2026-11-30T08:00:00.000Z' }, checked('superseded', MINUTE)],
      [{ issuer: BANK }, checked('valid', MINUTE)],
    );
    await open();
    await list();
    expect(order(/^credential-[0-9a-f]+$/)).toEqual([
      `credential-${valid}`,
      `credential-${replaced}`,
    ]);
    const card = screen.getByTestId(`credential-${replaced}`);
    expect(card).toHaveStyle({ backgroundColor: lightColors.surfaceSunken });
    expect(flat(card.props.style).opacity).toBeUndefined();
    expect(within(card).getByText(en.credentialCard.replacedBy)).toHaveStyle({
      color: lightColors.textMuted,
    });
    expect(label(replaced!)).toContain('status Replaced, Replaced by a newer version, Expires');
    expect(screen.getByTestId(`credential-${valid}`)).toHaveStyle({
      backgroundColor: lightColors.brand,
    });
    expect(within(screen.getByTestId(`credential-${valid}`)).queryByText(/Replaced/)).toBeNull();
  });

  it('becomes Expired while it is on screen, and the last check grows older', async () => {
    const [id] = await stored([
      { expiresAt: new Date(Date.now() + 3 * MINUTE).toISOString() },
      checked('valid', 0),
    ]);
    await open();
    await list();
    expect(label(id!)).toContain('status Valid');
    expect(label(id!)).toContain('Checked just now');
    await act(async () => jest.advanceTimersByTime(4 * MINUTE));
    expect(label(id!)).toContain('status Expired');
    expect(label(id!)).toContain('Checked 4 minutes ago');
  });

  it('the clock stands still in the background and is read again on the way back', async () => {
    const listeners = jest.spyOn(AppState, 'addEventListener');
    const [id] = await stored([{}, checked('valid', 0)]);
    await open();
    await list();
    const change = (state: 'inactive' | 'active') =>
      act(async () => {
        for (const [type, listener] of listeners.mock.calls) {
          if (type === 'change') listener(state);
        }
      });
    await change('inactive');
    await act(async () => jest.advanceTimersByTime(2 * MINUTE));
    await change('active');
    await list();
    expect(label(id!)).toContain('Checked 2 minutes ago');
  });
});

describe('empty wallet', () => {
  it('illustration, text and one primary button, which opens the Scan tab', async () => {
    const u = userEvent.setup();
    await open();
    expect(await screen.findByText('Your wallet is empty', {}, SLOW)).toBeOnTheScreen();
    expect(
      screen.getByText(
        'When an organisation gives you a credential, scan its QR code to add it here.',
      ),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('empty-illustration')).toHaveStyle({
      backgroundColor: lightColors.brandSoft,
    });
    expect(screen.queryByTestId('illustration-empty-wallet')).toBeNull(); // decorative
    expect(
      screen.getByTestId('illustration-empty-wallet', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('credentials-summary')).toBeNull();
    const button = screen.getByRole('button', { name: 'Scan a QR code' });
    expect(button).toHaveStyle({ backgroundColor: lightColors.accent });
    await u.press(button);
    expect(await screen.findByTestId('scan-screen', {}, SLOW)).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.scan);
  });

  it('EmptyState works with neither icon nor illustration', async () => {
    await renderWithProviders(<EmptyState title="T" message="M" testID="plain" />);
    expect(within(screen.getByTestId('plain')).getByText('M')).toBeOnTheScreen();
    expect(screen.queryByTestId('empty-illustration')).toBeNull();
  });
});

describe('pull to refresh', () => {
  it('calls refreshStatuses() once, then reads the vault again', async () => {
    const [first] = await stored([{ issuer: BANK }]);
    const calls: string[] = [];
    await open();
    await list();
    const refresh = jest.spyOn(refreshing, 'refreshStatuses').mockImplementation(async () => {
      calls.push('statuses');
      return { asked: true, changes: [], problems: [] };
    });
    const second = await vault.put(await newRecord({ issuer: EMPLOYER }));
    expect(screen.queryByTestId(`credential-${second}`)).toBeNull();
    await fireEvent(await list(), 'refresh');
    expect(await screen.findByTestId(`credential-${second}`, {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByTestId(`credential-${first}`)).toBeOnTheScreen();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['statuses']);
    await waitFor(() => expect(spinning()).toBe(false), SLOW);
  });

  it('shows the spinner until the statuses and the vault are read', async () => {
    await stored([{}]);
    await open();
    await list();
    let finish: () => void = () => undefined;
    jest.spyOn(refreshing, 'refreshStatuses').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ asked: true, changes: [], problems: [] });
        }),
    );
    await fireEvent(await list(), 'refresh');
    expect(spinning()).toBe(true);
    await act(async () => finish());
    await waitFor(() => expect(spinning()).toBe(false), SLOW);
  });

  it('also works on the empty wallet', async () => {
    await open();
    await screen.findByTestId('credentials-empty', {}, SLOW);
    const id = await vault.put(await newRecord());
    await fireEvent(await list(), 'refresh');
    expect(await screen.findByTestId(`credential-${id}`, {}, SLOW)).toBeOnTheScreen();
  });
});

describe('data', () => {
  it('only index summaries are read: no vault.get, and only the index is decrypted', async () => {
    const ids = await stored([{ issuer: BANK }], [{ issuer: EMPLOYER }]);
    const get = jest.spyOn(vault, 'get');
    const decrypt = jest.spyOn(cipher, 'open');
    await open();
    await list();
    await fireEvent(await list(), 'refresh');
    for (const id of ids) expect(screen.getByTestId(`credential-${id}`)).toBeOnTheScreen();
    await waitFor(() => expect(decrypt.mock.calls.length).toBeGreaterThanOrEqual(2), SLOW);
    expect(get).not.toHaveBeenCalled();
    expect(new Set(decrypt.mock.calls.map(([, id]) => id))).toEqual(new Set(['index']));
  });
});

describe('dark mode, large text, Sinhala', () => {
  async function mixed() {
    vault.openVault();
    await addMixedSamples();
    vault.closeVault();
  }

  it('dark: cards, dimmed card and headers take the dark colours', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.appearance, 'dark');
    await mixed();
    await open();
    await list();
    expect(screen.getByTestId('credentials-screen')).toHaveStyle({
      backgroundColor: darkColors.bg,
    });
    const cards = screen.getAllByTestId(/^credential-[0-9a-f]+$/);
    const colours = cards.map((card) => flat(card.props.style).backgroundColor);
    expect(colours).toContain(darkColors.brand);
    expect(colours).toContain(darkColors.surfaceSunken);
    const heading = screen.getByRole('header', { name: /^UniVault Demo Bank, / });
    expect(within(heading).getByText('UniVault Demo Bank')).toHaveStyle({ color: darkColors.text });
    expect(within(heading).getByText('demo-bank.example')).toHaveStyle({
      color: darkColors.textMuted,
    });
  });

  it('large text: cards and headers grow; only organisation names are ever cut off, and spoken in full', async () => {
    const name = 'A very long organisation name that goes on '.repeat(5).trim();
    await renderWithProviders(
      <>
        <CredentialSectionHeader
          testID="header"
          title={name}
          host="host.example"
          count="1 credential"
        />
        <CredentialCard
          testID="card"
          issuerName={name}
          typeLabel="Employment credential"
          holderName="A holder with quite a long name"
          expiresAt="2027-10-12T00:00:00Z"
          status="replaced"
          lastChecked="Checked 2 days ago"
          onPress={() => undefined}
        />
      </>,
    );
    for (const id of ['header', 'card']) {
      const element = screen.getByTestId(id);
      expect(element.props.accessibilityLabel).toContain(name);
      const style = flat(element.props.style);
      expect([style.height, style.maxHeight]).toEqual([undefined, undefined]);
      for (const text of within(element).getAllByText(/./, { includeHiddenElements: true })) {
        expect([text.props.children, text.props.numberOfLines]).toEqual([
          text.props.children,
          text.props.children === name ? 2 : undefined,
        ]);
        // icons do not scale (they repeat the word next to them); every text does
        const isIcon = flat(text.props.style).fontFamily === 'ionicons';
        expect([text.props.children, text.props.allowFontScaling !== false]).toEqual([
          text.props.children,
          !isIcon,
        ]);
      }
    }
    expect(flat(screen.getByTestId('card').props.style).minHeight).toBe(MIN_TOUCH_TARGET);
  });

  it('Sinhala: summary, headings and cards', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.language, 'si');
    await mixed();
    await open();
    await list();
    expect(screen.getByTestId('credentials-summary')).toHaveTextContent(
      'ආයතන 2 ක් වෙතින් අක්තපත්‍ර 5 ක්',
    );
    expect(screen.getByText(si.credentials.needsAttention)).toBeOnTheScreen();
    expect(screen.getByText(si.credentialCard.replacedBy)).toBeOnTheScreen();
  });

  it('every new Sinhala string is marked for review', () => {
    const lines = readFileSync(join(__dirname, '../src/i18n/locales/si.ts'), 'utf8').split('\n');
    const texts = [
      si.credentialCard.replacedBy,
      ...Object.values(si.lastChecked),
      si.credentials.emptyTitle,
      si.credentials.emptyMessage,
      si.credentials.scanQr,
      si.credentials.summary,
      si.credentials.credentialCount_one,
      si.credentials.organisationCount_one,
      si.credentials.needsAttention,
      si.diagnostics.vaultMixed,
      si.diagnostics.vaultMixedAdded,
    ];
    for (const text of texts) {
      const at = lines.flatMap((line, n) => (line.includes(`'${text}'`) ? [n] : []));
      expect([text, at.length > 0]).toEqual([text, true]);
      const marked = at.filter((n) =>
        /\/\/ needs native-speaker review/.test(lines[n - 1]! + lines[n - 2]!),
      );
      expect([text, marked.length > 0]).toEqual([text, true]);
    }
  });
});
