/**
 * Credential detail on the REAL app/ tree: sections, status sentences, masking (re-masked on leaving and
 * on lock), copying, the photo, technical details, Remove, locked → nothing, nothing but the id in the
 * route, loading and error states, accessibility, dark mode, large text, Sinhala.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as crypto from '@univault/crypto-core';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { renderRouter } from 'expo-router/testing-library';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BackHandler, StyleSheet } from 'react-native';
import { ClaimRow } from '../src/components';
import * as refreshing from '../src/credentials/refresh-statuses';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { PREFERENCE_KEYS } from '../src/lib/preferences';
import { ROUTES } from '../src/navigation/routes';
import * as appLock from '../src/security/app-lock';
import * as keys from '../src/security/keys';
import { darkColors, lightColors } from '../src/theme';
import type { NewVaultRecord, StatusCache } from '../src/vault/record';
import * as vault from '../src/vault/vault';
import { issueSdJwt } from './receive-helpers';
import { renderWithProviders } from './render';
import { TEST_PIN } from './setup-state';
import { newRecord, readRaw, vaultFileNames, writeRaw } from './vault-helpers';

jest.mock('@univault/crypto-core', () => ({
  __esModule: true,
  ...jest.requireActual<object>('@univault/crypto-core'),
}));

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const DAY = 24 * 60 * 60_000;
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;
const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

const NIC = '199912345678';
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const CREDENTIAL_ID = '3b9f0f6e-0000-4000-8000-000000000001';
const CLAIMS = {
  full_name: 'Zyx Detail Person',
  nic_number: NIC,
  employee_id: 'ZX-90001',
  portrait: PHOTO,
};

afterEach(() => jest.restoreAllMocks());

/** A credential with a real SD-JWT, stored as if by an earlier session. */
async function stored(
  overrides: Partial<NewVaultRecord> = {},
  status: StatusCache | null = null,
  claims: Record<string, unknown> = CLAIMS,
): Promise<string> {
  vault.openVault();
  const id = await vault.put(
    await newRecord({
      sdJwt: issueSdJwt({ kty: 'EC' }, { claims }),
      credentialType: 'EmploymentCredential',
      credentialId: CREDENTIAL_ID,
      issuer: { id: 'https://work.example/issuers/a', name: 'Alpha Works' },
      holderDisplayName: 'Zyx Detail Person',
      ...overrides,
    }),
    status,
  );
  vault.closeVault();
  return id;
}
const checked = (value: StatusCache['value'], ago = 2 * DAY): StatusCache => ({
  value,
  checkedAt: new Date(Date.now() - ago - 5000).toISOString(),
});
const open = (id: string) => renderRouter(APP_DIR, { initialUrl: ROUTES.credential(id) });
async function openReady(id: string) {
  const app = await open(id);
  await screen.findByTestId('credential-detail-header', {}, SLOW);
  return app;
}
const nic = () => screen.getByTestId('claim-nic_number-text');
async function typePin(u: ReturnType<typeof user>) {
  for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
}

/** The PIN prompt that Remove opens, answered. */
async function authenticated(u: ReturnType<typeof user>) {
  await screen.findByTestId('pin-prompt', {}, SLOW);
  await typePin(u);
}

/** Locks the wallet from outside, like "Lock now"; call before the app is opened. */
function lockControl(): () => void {
  let lockNow: () => void = () => undefined;
  const real = appLock.useLock;
  jest.spyOn(appLock, 'useLock').mockImplementation(() => {
    const value = real();
    lockNow = () => value.lock('manual');
    return value;
  });
  return () => lockNow();
}

describe('sections', () => {
  it('header card: type, organisation, web address, badge, on navy', async () => {
    const id = await stored();
    await openReady(id);
    const header = screen.getByTestId('credential-detail-header');
    expect(header).toHaveStyle({ backgroundColor: lightColors.brand });
    for (const text of ['Employment credential', 'Alpha Works', 'work.example']) {
      expect(within(header).getByText(text)).toBeOnTheScreen();
    }
    expect(within(header).getByTestId('status-notChecked')).toBeOnTheScreen();
  });

  it('always shown, chosen by the holder, and the stored labels', async () => {
    const id = await stored({
      claimLabels: [{ name: 'employee_id', en: 'Staff number (issuer)', si: 'අංකය' }],
    });
    await openReady(id);
    const always = within(screen.getByTestId('credential-detail-always'));
    expect(always.getByRole('header', { name: 'Always shown to verifiers' })).toBeOnTheScreen();
    expect(always.getByLabelText('Issuer, Serendib Trading (Test)')).toBeOnTheScreen();
    expect(always.getByLabelText('Credential ID, 3b9f0f6e…0001')).toBeOnTheScreen();
    const choose = within(screen.getByTestId('credential-detail-choose'));
    expect(choose.getByRole('header', { name: 'You choose what to share' })).toBeOnTheScreen();
    expect(choose.getByLabelText('Full name, Zyx Detail Person')).toBeOnTheScreen();
    expect(choose.getByLabelText('Staff number (issuer), ZX-90001')).toBeOnTheScreen();
    expect(always.queryByText('Zyx Detail Person')).toBeNull();
  });

  it('technical details are collapsed; pressing the title opens and closes them', async () => {
    const id = await stored();
    const u = user();
    await openReady(id);
    const toggle = screen.getByRole('button', { name: en.detail.technical });
    expect(toggle).toBeCollapsed();
    expect(screen.queryByText('dc+sd-jwt')).toBeNull();
    await u.press(toggle);
    expect(toggle).toBeExpanded();
    expect(screen.getByLabelText('Format, dc+sd-jwt')).toBeOnTheScreen();
    expect(screen.getByLabelText('Signature algorithm, RS256')).toBeOnTheScreen();
    await u.press(toggle);
    expect(screen.queryByText('dc+sd-jwt')).toBeNull();
  });
});

describe('status', () => {
  const PAST = '2025-10-12T00:00:00.000Z';
  it.each([
    ['valid', {}, checked('valid'), 'Valid. Verifiers will accept it.'],
    ['expired', { expiresAt: PAST }, checked('valid'), 'This credential expired on 12 Oct 2025.'],
    [
      'revoked',
      {},
      checked('revoked'),
      'The organisation has cancelled this credential. Verifiers will reject it.',
    ],
    ['replaced', {}, checked('superseded'), 'A newer version of this credential exists.'],
    ['notChecked', {}, null, 'The status hasn’t been checked yet.'],
  ] as const)('%s', async (status, overrides, cache, sentence) => {
    const id = await stored(overrides, cache);
    await openReady(id);
    expect(screen.getByTestId('credential-detail-sentence')).toHaveTextContent(sentence);
    expect(screen.getByTestId(`status-${status}`)).toBeOnTheScreen();
    const last = screen.queryByTestId('credential-detail-checked');
    if (cache) expect(last).toHaveTextContent('Last checked 2 days ago');
    else expect(last).toBeNull();
  });

  it('Check now: disabled, with the reason, until the status task', async () => {
    expect(refreshing.statusChecksAvailable()).toBe(false);
    const id = await stored();
    const refresh = jest.spyOn(refreshing, 'refreshStatuses');
    const u = user();
    await openReady(id);
    const button = screen.getByRole('button', { name: 'Check now' });
    expect(button).toBeDisabled();
    expect(screen.getByText('Status checks are coming soon')).toBeOnTheScreen();
    await u.press(button);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('Check now, once it exists: asks for this credential and reads it again', async () => {
    jest.spyOn(refreshing, 'statusChecksAvailable').mockReturnValue(true);
    const refresh = jest.spyOn(refreshing, 'refreshStatuses').mockResolvedValue(undefined);
    const id = await stored();
    const u = user();
    await openReady(id);
    expect(screen.queryByText('Status checks are coming soon')).toBeNull();
    const get = jest.spyOn(vault, 'get');
    await u.press(screen.getByTestId('credential-detail-check'));
    await waitFor(() => expect(get).toHaveBeenCalledWith(id), SLOW);
    expect(refresh).toHaveBeenCalledWith(id);
    await waitFor(() => expect(screen.getByTestId('credential-detail-check')).toBeEnabled(), SLOW);
  });

  it('left while checking: nothing is shown or read for the screen that is gone', async () => {
    jest.spyOn(refreshing, 'statusChecksAvailable').mockReturnValue(true);
    let finish: () => void = () => undefined;
    jest
      .spyOn(refreshing, 'refreshStatuses')
      .mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const id = await stored();
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('credential-detail-check'));
    await u.press(screen.getByTestId('tab-settings'));
    await screen.findByTestId('settings-screen');
    await act(async () => finish());
    await act(async () => jest.advanceTimersByTime(1000));
    expect(JSON.stringify(screen.toJSON())).not.toContain('ZX-90001');
  });
});

describe('ID numbers', () => {
  it('hidden and announced as hidden; Show and Hide are labelled', async () => {
    const id = await stored();
    const u = user();
    await openReady(id);
    expect(nic().props.accessibilityLabel).toBe('NIC number, hidden');
    expect(screen.getByText('••••••5678')).toBeOnTheScreen();
    expect(JSON.stringify(screen.toJSON())).not.toContain(NIC);
    await u.press(screen.getByRole('button', { name: 'Show NIC number' }));
    expect(nic().props.accessibilityLabel).toBe(`NIC number, ${NIC}`);
    expect(screen.getByText(NIC)).toBeOnTheScreen();
    await u.press(screen.getByRole('button', { name: 'Hide NIC number' }));
    expect(screen.queryByText(NIC)).toBeNull();
  });

  it('hidden again after leaving the screen; the data is gone meanwhile, also from the cache', async () => {
    const id = await stored();
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('claim-nic_number-toggle'));
    const forget = jest.spyOn(vault, 'forget');
    await u.press(screen.getByTestId('tab-settings'));
    await screen.findByTestId('settings-screen');
    const hidden = JSON.stringify(screen.toJSON());
    for (const text of [NIC, 'ZX-90001', PHOTO]) expect(hidden).not.toContain(text);
    expect(forget).toHaveBeenCalledWith(id);
    const decrypt = jest.spyOn(vault, 'get');
    await u.press(screen.getByTestId('tab-credentials'));
    await screen.findByTestId('credential-detail-header', {}, SLOW);
    expect(decrypt).toHaveBeenCalledWith(id);
    expect(screen.queryByText(NIC)).toBeNull();
    expect(nic().props.accessibilityLabel).toBe('NIC number, hidden');
  });

  it('hidden again after a lock; nothing of the credential is in the tree while locked', async () => {
    const id = await stored();
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('claim-nic_number-toggle'));
    await u.press(screen.getByTestId('claim-portrait-photo'));
    await u.press(screen.getByTestId('tab-settings'));
    await u.press(await screen.findByTestId('settings-security'));
    await u.press(await screen.findByTestId('lock-now'));
    await screen.findByTestId('lock-screen');
    const locked = JSON.stringify(screen.toJSON());
    for (const text of [NIC, 'ZX-90001', 'Zyx Detail Person', PHOTO, 'Alpha Works'])
      expect(locked).not.toContain(text);
    await u.press(screen.getByTestId('lock-unlock'));
    await screen.findByTestId('pin-prompt');
    await typePin(u);
    await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull(), SLOW);
    await u.press(screen.getByTestId('tab-credentials'));
    await screen.findByTestId('credential-detail-header', {}, SLOW);
    expect(nic().props.accessibilityLabel).toBe('NIC number, hidden');
    expect(screen.queryByTestId('photo-view')).toBeNull();
  });
});

describe('locked', () => {
  it('a lock while the screen is open empties it at once', async () => {
    const id = await stored();
    const lockNow = lockControl();
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('claim-nic_number-toggle'));
    await act(async () => lockNow());
    expect(screen.getByTestId('lock-screen')).toBeOnTheScreen();
    expect(
      screen.queryByTestId('credential-detail-loading', { includeHiddenElements: true }),
    ).toBeNull(); // not even a skeleton
    const locked = JSON.stringify(screen.toJSON());
    for (const text of [NIC, 'ZX-90001', PHOTO]) expect(locked).not.toContain(text);
  });

  it('a credential that finishes decoding after the lock is not shown', async () => {
    const id = await stored();
    const lockNow = lockControl();
    const decode = crypto.decodeSdJwt;
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const spy = jest.spyOn(crypto, 'decodeSdJwt').mockImplementation(async (sdJwt) => {
      await gate;
      return decode(sdJwt);
    });
    await open(id);
    await waitFor(() => expect(spy).toHaveBeenCalled(), SLOW);
    await act(async () => lockNow());
    await act(async () => finish());
    await act(async () => jest.advanceTimersByTime(500));
    expect(JSON.stringify(screen.toJSON())).not.toContain('ZX-90001');
  });
});

describe('copy', () => {
  it('only the credential ID can be copied, in full', async () => {
    const id = await stored();
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('credential-detail-technical-toggle'));
    expect(screen.getAllByTestId(/-copy$/).map((b) => b.props.testID as string)).toEqual([
      'claim-jti-copy',
    ]);
    for (const text of within(screen.getByTestId('credential-detail-screen')).getAllByText(/./)) {
      expect([text.props.children, text.props.selectable ?? false]).toEqual([
        text.props.children,
        false,
      ]);
    }
    await u.press(screen.getByRole('button', { name: 'Copy Credential ID' }));
    expect(Clipboard.setStringAsync).toHaveBeenCalledTimes(1);
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(CREDENTIAL_ID);
    expect(await screen.findByText('Credential ID copied')).toBeOnTheScreen();
    expect(Clipboard.getStringAsync).not.toHaveBeenCalled(); // never read
  });

  it.each(['rejects', 'answers false'])('a clipboard that %s: says so', async (how) => {
    const set = Clipboard.setStringAsync as jest.Mock;
    if (how === 'rejects') set.mockRejectedValueOnce(new Error('x'));
    else set.mockResolvedValueOnce(false);
    const id = await stored();
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('claim-jti-copy'));
    expect(await screen.findByText(en.detail.copyFailed)).toBeOnTheScreen();
  });
});

describe('photo', () => {
  it('a rounded thumbnail with a description; a tap opens it, Close closes it', async () => {
    const id = await stored();
    const u = user();
    await openReady(id);
    const thumbnail = screen.getByTestId('claim-portrait-thumbnail', {
      includeHiddenElements: true,
    });
    expect(thumbnail.props.source).toEqual({ uri: PHOTO });
    expect(flat(thumbnail.props.style)).toMatchObject({ width: 96, height: 96, borderRadius: 10 });
    await u.press(screen.getByRole('imagebutton', { name: 'Photo of Zyx Detail Person' }));
    const view = screen.getByTestId('photo-view');
    expect(within(view).getByLabelText('Photo of Zyx Detail Person')).toBeOnTheScreen();
    expect(screen.getByTestId('photo-full').props).toMatchObject({
      source: { uri: PHOTO },
      resizeMode: 'contain',
    });
    expect(screen.queryByLabelText('Full name, Zyx Detail Person')).toBeNull(); // behind it
    await u.press(screen.getByRole('button', { name: 'Close photo' }));
    expect(screen.queryByTestId('photo-view')).toBeNull();
    expect(screen.getByLabelText('Full name, Zyx Detail Person')).toBeOnTheScreen();
  });

  it('Android back closes the photo and stays on the screen', async () => {
    const id = await stored();
    const u = user();
    const add = jest.spyOn(BackHandler, 'addEventListener');
    await openReady(id);
    await u.press(screen.getByTestId('claim-portrait-photo'));
    const handler = add.mock.calls.at(-1)![1] as () => boolean;
    await act(async () => expect(handler()).toBe(true));
    expect(screen.queryByTestId('photo-view')).toBeNull();
    expect(screen).toHavePathname(ROUTES.credential(id));
  });

  it('is not a Modal (that would be above the lock screen)', () => {
    const source = readFileSync(join(__dirname, '../src/components/PhotoView.tsx'), 'utf8');
    expect(source).not.toMatch(/import[^;]*\bModal\b/);
  });

  it('a photo row without handlers does not fail', async () => {
    const u = user();
    await renderWithProviders(
      <ClaimRow field={{ name: 'p', label: 'P', lines: [], photo: PHOTO, copy: 'x' }} />,
    );
    await u.press(screen.getByTestId('claim-p-photo'));
    expect(screen.queryByTestId('claim-p-copy')).toBeNull(); // nobody to copy it
  });
});

describe('Remove', () => {
  it('asks, then deletes the record and its holder key, with a toast, back in the list', async () => {
    const record = await newRecord();
    const id = await stored({ holderKid: record.holderKid });
    const hasKey = async () => (await keys.listKeys()).some((k) => k.kid === record.holderKid);
    const u = user();
    await openReady(id);
    const button = screen.getByRole('button', { name: 'Remove credential' });
    expect(button).toHaveStyle({ backgroundColor: lightColors.statusRevoked });
    await u.press(button);
    expect(screen.getByText('Remove this credential from your wallet?')).toBeOnTheScreen();
    expect(
      screen.getByText(
        'The organisation will still consider it valid – ask them to cancel it if you no longer need it.',
      ),
    ).toBeOnTheScreen();
    await u.press(screen.getByTestId('credential-detail-dialog-cancel'));
    expect(vaultFileNames()).toContain(`${id}.json`);
    expect(await hasKey()).toBe(true);

    await u.press(button);
    await u.press(screen.getByTestId('credential-detail-dialog-confirm'));
    await authenticated(u);
    expect(await screen.findByText('Credential removed', {}, SLOW)).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.credentials);
    expect(vaultFileNames()).not.toContain(`${id}.json`);
    expect(await hasKey()).toBe(false);
    expect(await screen.findByTestId('credentials-empty', {}, SLOW)).toBeOnTheScreen();
  });

  it('a removal that fails says so and stays', async () => {
    const id = await stored();
    jest.spyOn(vault, 'remove').mockRejectedValueOnce(new Error('disk'));
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('credential-detail-remove'));
    await u.press(screen.getByTestId('credential-detail-dialog-confirm'));
    await authenticated(u);
    expect(await screen.findByText(en.credentials.unreadable.removeFailed)).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.credential(id));
    expect(screen.queryByTestId('credential-detail-dialog')).toBeNull();
  });

  it('asks for authentication first, with the reason; cancelled: nothing is deleted', async () => {
    const record = await newRecord();
    const id = await stored({ holderKid: record.holderKid });
    const remove = jest.spyOn(vault, 'remove');
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('credential-detail-remove'));
    await u.press(screen.getByTestId('credential-detail-dialog-confirm'));
    await screen.findByTestId('pin-prompt', {}, SLOW);
    expect(screen.queryByTestId('credential-detail-dialog')).toBeNull(); // closed before the prompt
    expect(screen.getByTestId('pin-prompt-reason')).toHaveTextContent('Remove credential');
    expect(remove).not.toHaveBeenCalled();
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await waitFor(() => expect(screen.getByTestId('credential-detail-remove')).toBeEnabled(), SLOW);
    expect(remove).not.toHaveBeenCalled();
    expect(vaultFileNames()).toContain(`${id}.json`);
    expect((await keys.listKeys()).some((k) => k.kid === record.holderKid)).toBe(true);
    expect(screen).toHavePathname(ROUTES.credential(id));
    expect(screen.queryByText('Credential removed')).toBeNull();
  });

  it('a wrong PIN deletes nothing', async () => {
    const id = await stored();
    const remove = jest.spyOn(vault, 'remove');
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('credential-detail-remove'));
    await u.press(screen.getByTestId('credential-detail-dialog-confirm'));
    await screen.findByTestId('pin-prompt', {}, SLOW);
    for (const digit of [...TEST_PIN].reverse())
      await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
    expect(await screen.findByText(en.auth.wrong, { exact: false }, SLOW)).toBeOnTheScreen();
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    expect(remove).not.toHaveBeenCalled();
    expect(vaultFileNames()).toContain(`${id}.json`);
  });

  it.each(['before the prompt', 'during the prompt'])(
    'a lock %s: nothing is deleted',
    async (when) => {
      const lock = lockControl();
      const id = await stored();
      const remove = jest.spyOn(vault, 'remove');
      const u = user();
      await openReady(id);
      await u.press(screen.getByTestId('credential-detail-remove'));
      await u.press(screen.getByTestId('credential-detail-dialog-confirm'));
      if (when === 'during the prompt') {
        await screen.findByTestId('pin-prompt', {}, SLOW);
        await act(async () => lock());
        await typePin(u);
      } else {
        await act(async () => lock());
      }
      await act(async () => jest.advanceTimersByTime(2000));
      expect(remove).not.toHaveBeenCalled();
      expect(vaultFileNames()).toContain(`${id}.json`);
    },
  );

  it('only useRemoveCredential() calls vault.remove() (and the developer tools)', () => {
    const root = join(__dirname, '..');
    const callers = ['src', 'app']
      .flatMap((dir) =>
        readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
          .filter((file) => /\.tsx?$/.test(file))
          .map((file) => join(dir, file).replaceAll('\\', '/')),
      )
      .filter((file) => /vault\.(remove|delete)\(/.test(readFileSync(join(root, file), 'utf8')));
    expect(callers.sort()).toEqual([
      'src/credentials/use-remove-credential.ts',
      'src/vault/dev-tools.ts',
    ]);
  });

  it('Show for an ID number asks for nothing', async () => {
    const id = await stored();
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('claim-nic_number-toggle'));
    expect(screen.queryByTestId('pin-prompt')).toBeNull();
    expect(screen.getByText(NIC)).toBeOnTheScreen();
  });

  it('a cancelled credential: does not claim that it is still valid', async () => {
    const id = await stored({}, checked('revoked'));
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('credential-detail-remove'));
    expect(screen.queryByText(en.detail.removeMessage)).toBeNull();
    expect(screen.getByText(en.credentials.unreadable.confirmMessage)).toBeOnTheScreen();
  });
});

describe('states', () => {
  it('a skeleton while it is read: busy, and without any data', async () => {
    const id = await stored();
    let finish: () => void = () => undefined;
    const real = vault.get;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    jest.spyOn(vault, 'get').mockImplementation(async (wanted) => {
      await gate;
      return real(wanted);
    });
    await open(id);
    const skeleton = await screen.findByTestId('credential-detail-loading', {}, SLOW);
    expect(skeleton.props.accessibilityLabel).toBe(en.common.loading);
    expect(skeleton).toBeBusy();
    expect(within(skeleton).queryAllByText(/./)).toEqual([]);
    await act(async () => finish());
    await screen.findByTestId('credential-detail-header', {}, SLOW);
  });

  const deep = () => {
    let value: unknown = 'x';
    for (let i = 0; i < 3000; i += 1) value = [value];
    return issueSdJwt({ kty: 'EC' }, { claims: { deep: value } });
  };
  it.each([
    ['garbage', () => 'not-an-sd-jwt'],
    ['absurdly nested', deep],
  ])('an SD-JWT that cannot be decoded (%s): the unreadable card with Remove', async (_n, bad) => {
    const id = await stored({ sdJwt: bad() });
    const u = user();
    await open(id);
    await screen.findByTestId('credential-detail-unreadable', {}, SLOW);
    expect(screen.getByText(en.credentials.unreadable.title)).toBeOnTheScreen();
    expect(JSON.stringify(screen.toJSON())).not.toContain('not-an-sd-jwt');
    await u.press(screen.getByTestId('credential-detail-unreadable-remove'));
    await u.press(screen.getByTestId('credential-detail-unreadable-dialog-confirm'));
    await authenticated(u);
    expect(await screen.findByText('Credential removed', {}, SLOW)).toBeOnTheScreen();
    expect(vaultFileNames()).not.toContain(`${id}.json`);
  });

  it('a failing store: the error state, and Try again', async () => {
    const id = await stored();
    jest.spyOn(vault, 'get').mockRejectedValueOnce(new Error('disk'));
    const u = user();
    await open(id);
    await screen.findByTestId('credential-detail-failed', {}, SLOW);
    await u.press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByTestId('credential-detail-header', {}, SLOW)).toBeOnTheScreen();
  });

  it('a damaged file: the unreadable card and Back', async () => {
    const id = await stored();
    writeRaw(`${id}.json`, readRaw(`${id}.json`).replace('"ct":"', '"ct":"AAAA'));
    const u = user();
    await open(id);
    await screen.findByTestId('credential-detail-unreadable', {}, SLOW);
    await u.press(screen.getByRole('button', { name: en.credentials.backToList }));
    expect(screen).toHavePathname(ROUTES.credentials);
  });

  it('only the id is in the route', async () => {
    const id = await stored();
    const u = user();
    const app = await openReady(id);
    await u.press(screen.getByTestId('claim-nic_number-toggle'));
    const route = JSON.stringify([
      app.getPathnameWithParams(),
      app.getSearchParams(),
      app.getRouterState() ?? null,
    ]);
    expect(app.getSearchParams()).toEqual({ id });
    for (const text of [NIC, 'ZX-90001', 'Zyx Detail Person', CREDENTIAL_ID, PHOTO])
      expect(route).not.toContain(text);
  });
});

describe('dark mode, large text, Sinhala', () => {
  it('dark', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.appearance, 'dark');
    const id = await stored();
    await openReady(id);
    expect(screen.getByTestId('credential-detail-header')).toHaveStyle({
      backgroundColor: darkColors.brand,
    });
    expect(screen.getByText('ZX-90001')).toHaveStyle({ color: darkColors.text });
    expect(screen.getByText('Employee ID')).toHaveStyle({ color: darkColors.textMuted });
  });

  it('large text: labels and values wrap, nothing is cut off or has a fixed height', async () => {
    const id = await stored({}, checked('valid'), {
      ...CLAIMS,
      designation: 'Long title '.repeat(12),
    });
    const u = user();
    await openReady(id);
    await u.press(screen.getByTestId('credential-detail-technical-toggle'));
    for (const text of within(screen.getByTestId('credential-detail-screen')).getAllByText(/./)) {
      expect([text.props.children, text.props.numberOfLines]).toEqual([
        text.props.children,
        undefined,
      ]);
    }
    for (const row of screen.getAllByTestId(/^claim-[a-z_]+$/)) {
      const style = flat(row.props.style);
      expect([style.height, style.maxHeight]).toEqual([undefined, undefined]);
      expect(style.minHeight).toBeGreaterThanOrEqual(56);
    }
  });

  it('Sinhala', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.language, 'si');
    const id = await stored({}, checked('valid'));
    await openReady(id);
    expect(screen.getByText(si.detail.always)).toBeOnTheScreen();
    expect(screen.getByTestId('credential-detail-sentence')).toHaveTextContent(
      si.detail.status.valid,
    );
    expect(screen.getByTestId('credential-detail-checked')).toHaveTextContent(
      'අවසන් වරට පරීක්ෂා කළේ දින 2 කට පෙර',
    );
    expect(nic().props.accessibilityLabel).toBe(
      `${si.claims.labels.nic_number}, ${si.detail.hidden}`,
    );
  });

  it('every new Sinhala string is marked for review', () => {
    const lines = readFileSync(join(__dirname, '../src/i18n/locales/si.ts'), 'utf8').split('\n');
    const all = (value: unknown): string[] =>
      typeof value === 'string' ? [value] : Object.values(value as object).flatMap(all);
    for (const text of all([si.detail, si.lastCheckedLong, si.claims.labels, si.claims.sriLanka])) {
      const marked = lines.some(
        (line, n) =>
          line.includes(`'${text}'`) &&
          /needs native-speaker review/.test(`${lines[n - 1]}${lines[n - 2]}`),
      );
      expect([text, marked]).toEqual([text, true]);
    }
  });
});
