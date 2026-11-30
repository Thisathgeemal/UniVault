/**
 * The receive screens on the REAL app/ tree, against the fake issuer: review (metadata names, Accept and
 * Decline), authenticate(), the progress screen, the success screen with its badges, every problem in
 * plain words, the lock, and no secret in routes or on the screen. The protocol: test/receive-flow.test.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppState, BackHandler, StyleSheet, type AppStateStatus } from 'react-native';
import { en as portalEn } from '../../issuer-portal/src/i18n/locales/en';
import { si as portalSi } from '../../issuer-portal/src/i18n/locales/si';
import * as appInfo from '../src/config/app-info';
import { CLAIM_GROUPS, claimText, groupClaims } from '../src/credentials/claims';
import { i18n } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { PREFERENCE_KEYS } from '../src/lib/preferences';
import { ROUTES } from '../src/navigation/routes';
import { getPendingOffer, setPendingOffer } from '../src/offers/pending-offer';
import * as flow from '../src/offers/receive-flow';
import type { ReceiveProblem } from '../src/offers/receive-flow';
import * as keys from '../src/security/keys';
import { lightColors } from '../src/theme';
import * as vault from '../src/vault/vault';
import { CLAIMS, FakeIssuer, ISSUER_NAME, METADATA } from './receive-helpers';
import { secureStore, TEST_PIN } from './setup-state';
import { vaultFileNames } from './vault-helpers';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };

let issuer: FakeIssuer;
let appStateListeners: ((state: AppStateStatus) => void)[] = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  issuer = new FakeIssuer();
  globalThis.fetch = issuer.fetch as unknown as typeof fetch;
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') appStateListeners.push(listener as (state: AppStateStatus) => void);
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  jest.restoreAllMocks();
});

const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
type User = ReturnType<typeof user>;

async function openSummary() {
  setPendingOffer(issuer.offer);
  const app = await renderRouter(APP_DIR, { initialUrl: ROUTES.offerSummary });
  await screen.findByTestId('offer-host');
  return app;
}
async function toReview(u: User) {
  const app = await openSummary();
  await u.press(screen.getByTestId('offer-continue'));
  await screen.findByTestId('receive-accept', {}, SLOW);
  return app;
}
async function enterPin(u: User) {
  await screen.findByTestId('pin-prompt');
  for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
}
async function accept(u: User) {
  await u.press(screen.getByTestId('receive-accept'));
  await enterPin(u);
}
async function toSuccess(u: User) {
  const app = await toReview(u);
  await accept(u);
  await screen.findByTestId('receive-success', {}, SLOW);
  return app;
}
const credentialKeys = async () =>
  (await keys.listKeys()).filter((key) => key.purpose === 'credential');

describe('review', () => {
  it('who, what and which claims, with the names from the metadata; no values; nothing created', async () => {
    const u = user();
    await toReview(u);
    expect(getPendingOffer()).toBeNull(); // handed over
    expect(screen.getByTestId('receive-issuer')).toHaveTextContent(ISSUER_NAME);
    expect(screen.getByTestId('receive-host')).toHaveTextContent('192.168.1.20:4000');
    expect(screen.getByText('Employment credential')).toBeOnTheScreen();
    expect(screen.getByText('This credential will contain:')).toBeOnTheScreen();
    const claims = within(screen.getByTestId('receive-claims'));
    for (const name of ['Full name (meta)', 'NIC (meta)', 'Employee ID (meta)', 'Joined (meta)']) {
      expect(claims.getByText(name)).toBeOnTheScreen();
    }
    expect(screen.getByTestId('receive-choice')).toHaveTextContent(en.receive.choice);
    expect(JSON.stringify(screen.toJSON())).not.toContain(String(CLAIMS.full_name));
    expect(issuer.count('token')).toBe(0);
    expect(await credentialKeys()).toEqual([]);
    // one primary
    const primary = screen
      .getAllByRole('button')
      .filter(
        (b) =>
          (StyleSheet.flatten(b.props.style as never) as { backgroundColor?: string })
            ?.backgroundColor === lightColors.accent,
      );
    expect(primary.map((b) => b.props.testID as string)).toEqual(['receive-accept']);
  });

  it('in Sinhala, with the Sinhala names of the issuer', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.language, 'si');
    const u = user();
    await toReview(u);
    expect(screen.getByText('සම්පූර්ණ නම')).toBeOnTheScreen();
    expect(screen.getByText(si.receive.contains)).toBeOnTheScreen();
  });

  it('no display name: the host is the heading; a claim without a name: its technical name', async () => {
    const employment = METADATA.credential_configurations_supported.EmploymentCredential;
    issuer.on('issuer', () => ({
      json: {
        ...METADATA,
        display: undefined,
        credential_configurations_supported: {
          EmploymentCredential: {
            ...employment,
            credential_metadata: { claims: [{ path: ['badge_colour'] }] },
          },
        },
      },
    }));
    const u = user();
    await toReview(u);
    expect(screen.getByTestId('receive-issuer')).toHaveTextContent('192.168.1.20:4000');
    expect(screen.queryByTestId('receive-host')).toBeNull();
    expect(screen.getByText('badge_colour')).toBeOnTheScreen();
  });

  it('Decline: the offer is forgotten and the scanner is back', async () => {
    const end = jest.spyOn(flow, 'endReceiving');
    const u = user();
    await toReview(u);
    await u.press(screen.getByTestId('receive-decline'));
    expect(screen).toHavePathname(ROUTES.scan);
    expect(end).toHaveBeenCalled();
    expect(flow.getReceiveState()).toEqual({ step: 'none' });
    expect(getPendingOffer()).toBeNull();
    expect(issuer.count('token')).toBe(0);
  });

  it('Back: the same', async () => {
    const u = user();
    await toReview(u);
    await u.press(screen.getAllByTestId('stack-header-back').at(-1)!);
    await waitFor(() => expect(flow.getReceiveState()).toEqual({ step: 'none' }));
  });

  it('authentication cancelled: back at the review, nothing was sent; then it works', async () => {
    const u = user();
    await toReview(u);
    await u.press(screen.getByTestId('receive-accept'));
    await screen.findByTestId('pin-prompt');
    expect(screen.getByText(en.receive.authReason)).toBeOnTheScreen();
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await waitFor(() => expect(screen.queryByTestId('pin-prompt')).toBeNull());
    expect(screen.getByTestId('receive-accept')).toBeEnabled();
    expect(issuer.count('token')).toBe(0);
    expect(await credentialKeys()).toEqual([]);
    await accept(u);
    expect(await screen.findByTestId('receive-success', {}, SLOW)).toBeOnTheScreen();
  });
});

describe('adding', () => {
  it('the progress screen; Back is off until it is done', async () => {
    let release: () => void = () => undefined;
    issuer.on('nonce', async (r) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return issuer.normal.nonce(r);
    });
    const backListener: { current: (() => unknown) | null } = { current: null };
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
      backListener.current = listener as () => unknown;
      return { remove: () => undefined };
    });
    const u = user();
    await toReview(u);
    await accept(u);
    const progress = await screen.findByTestId('receive-working', {}, SLOW);
    expect(progress.props.accessibilityLabel).toBe('Adding your credential…');
    expect(progress.props.accessibilityState).toEqual({ busy: true });
    expect(screen.queryByTestId('receive-accept')).toBeNull();
    const headers = screen.getAllByTestId('stack-header');
    expect(within(headers.at(-1)!).queryByTestId('stack-header-back')).toBeNull();
    expect(backListener.current?.()).toBe(true);
    // another tab and back: it goes on
    await u.press(screen.getByTestId('tab-history'));
    expect(flow.getReceiveState()).toEqual({ step: 'working' });
    await u.press(screen.getByTestId('tab-scan'));
    await waitFor(() => expect(issuer.count('nonce')).toBe(1));
    await act(async () => release());
    expect(await screen.findByTestId('receive-success', {}, SLOW)).toBeOnTheScreen();
  });

  it('a lock meanwhile: the key is deleted, nothing is saved, and the holder is told', async () => {
    let release: () => void = () => undefined;
    issuer.on('credential', async (r) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return issuer.normal.credential(r);
    });
    const u = user();
    await toReview(u);
    await accept(u);
    await waitFor(() => expect(issuer.count('credential')).toBe(1), SLOW);
    await act(async () => appStateListeners.forEach((listener) => listener('background')));
    await act(async () => {
      jest.setSystemTime(Date.now() + 3600_000);
      appStateListeners.forEach((listener) => listener('active'));
    });
    await screen.findByTestId('lock-screen');
    await act(async () => release());
    await enterPin(u);
    await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull(), SLOW);
    expect(screen.getByText(en.receive.problem.interrupted)).toBeOnTheScreen();
    expect(await credentialKeys()).toEqual([]);
    expect(vaultFileNames()).toEqual([]);
  });
});

describe('success', () => {
  it('accent check, issuer and type, the values in groups, a badge on every disclosable claim', async () => {
    const u = user();
    await toSuccess(u);
    expect(screen.getByTestId('receive-success-title')).toHaveTextContent('Credential added');
    expect(screen.getByText(`Employment credential from ${ISSUER_NAME}`)).toBeOnTheScreen();
    const check = screen.getByTestId('receive-success-check', { includeHiddenElements: true });
    expect(check).toHaveStyle({ backgroundColor: lightColors.brandSoft });
    const icon = within(check).getByText(/./, { includeHiddenElements: true });
    expect(icon).toHaveStyle({ color: lightColors.accent }); // not status green

    const personal = within(screen.getByTestId('receive-group-personal'));
    expect(personal.getByText('Zyx Fixture Person')).toBeOnTheScreen();
    expect(personal.getByText('Full name (meta)')).toBeOnTheScreen();
    const employment = within(screen.getByTestId('receive-group-employment'));
    expect(employment.getByText('Permanent')).toBeOnTheScreen();
    expect(employment.getByText('1 Mar 2024')).toBeOnTheScreen();
    for (const name of Object.keys(CLAIMS)) {
      expect(screen.getByTestId(`receive-badge-${name}`).props.accessibilityLabel).toBe(
        'You choose what to share',
      );
    }
    expect(screen.getAllByText('You choose what to share')).toHaveLength(
      Object.keys(CLAIMS).length,
    );
    // stored with its key
    expect(await credentialKeys()).toHaveLength(1);
  });

  it('View credential: its detail, from the vault', async () => {
    const u = user();
    await toSuccess(u);
    const [item] = await vault.list();
    await u.press(screen.getByTestId('receive-view'));
    expect(await screen.findByTestId('credential-detail-screen')).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.credential(item!.id));
    expect(await screen.findByText('Zyx Fixture Person')).toBeOnTheScreen();
    expect(screen.getByText('Valid')).toBeOnTheScreen();
    // the issuer's names for the claims were stored with the credential
    expect(screen.getByLabelText('Full name (meta), Zyx Fixture Person')).toBeOnTheScreen();
    expect((await vault.get(item!.id))!.claimLabels).toContainEqual({
      name: 'nic_number',
      en: 'NIC (meta)',
      si: 'හැඳුනුම්පත',
    });
    expect(flow.getReceiveState()).toEqual({ step: 'none' }); // the values are dropped
    await u.press(screen.getByTestId('tab-scan'));
    expect(screen.queryByTestId('receive-success')).toBeNull();
  });

  it('Done: the Credentials tab with the new credential', async () => {
    const u = user();
    await toSuccess(u);
    await u.press(screen.getByTestId('receive-done'));
    expect(await screen.findByTestId('credentials-screen')).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.credentials);
    const heading = await screen.findByTestId(/^section-/);
    expect(heading.props.accessibilityLabel).toContain(`${ISSUER_NAME}, `);
    expect(
      screen.getByRole('button', { name: /, status Valid, .*Checked just now$/ }),
    ).toBeOnTheScreen();
  });

  it('no secret is in the routes, on the screens or in storage', async () => {
    const u = user();
    const app = await toSuccess(u);
    const places = JSON.stringify([
      app.getPathnameWithParams(),
      app.getSearchParams(),
      app.getRouterState() ?? null,
      screen.toJSON(),
      [...secureStore],
    ]);
    for (const secret of issuer.secrets()) expect(places.includes(secret)).toBe(false);
  });
});

describe('problems', () => {
  const texts: Record<ReceiveProblem, string> = {
    used: 'This QR code has expired or was already used. Ask the organisation for a new one.',
    network: 'Couldn’t reach the organisation. Check your connection and try again.',
    lost: 'The connection was lost after the QR code was used, so it can’t be used again. Ask the organisation for a new QR code. They may need to issue the credential again.',
    failed:
      'The organisation didn’t issue the credential. Check that the date and time on your phone are right, then ask the organisation for a new QR code.',
    unverified: 'This credential couldn’t be verified, so it wasn’t saved.',
    'not-saved':
      'The credential couldn’t be saved on this phone. Ask the organisation to issue it again.',
    unsupported: 'UniVault can’t receive this credential. Nothing was added.',
    interrupted:
      'The wallet was locked before the credential was added, so nothing was saved. Ask the organisation for a new QR code.',
  };

  it.each(Object.entries(texts) as [ReceiveProblem, string][])(
    '%s, in plain words, with the way back',
    async (reason, message) => {
      jest
        .spyOn(flow, 'getReceiveState')
        .mockReturnValue({ step: 'error', reason, canRetry: false });
      await renderRouter(APP_DIR, { initialUrl: ROUTES.receiveCredential });
      expect(await screen.findByTestId(`receive-error-${reason}`)).toBeOnTheScreen();
      expect(screen.getByText(message)).toBeOnTheScreen();
      expect(screen.queryByTestId('receive-cancel')).toBeNull();
      await user().press(screen.getByRole('button', { name: en.offer.backToScanner }));
      expect(screen).toHavePathname(ROUTES.scan);
    },
  );

  it('network: Try again works', async () => {
    issuer.on('issuer', () => {
      throw new TypeError('Network request failed');
    });
    const u = user();
    await openSummary();
    await u.press(screen.getByTestId('offer-continue'));
    expect(await screen.findByText(texts.network)).toBeOnTheScreen();
    issuer.on('issuer', undefined);
    await u.press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByTestId('receive-accept', {}, SLOW)).toBeOnTheScreen();
  });

  it('network: Cancel gives up', async () => {
    issuer.on('issuer', () => {
      throw new TypeError('Network request failed');
    });
    const u = user();
    await openSummary();
    await u.press(screen.getByTestId('offer-continue'));
    await u.press(await screen.findByTestId('receive-cancel'));
    expect(screen).toHavePathname(ROUTES.scan);
    expect(flow.getReceiveState()).toEqual({ step: 'none' });
  });

  it('a used code, end to end', async () => {
    issuer.on('token', () => ({ status: 400, json: { error: 'invalid_grant' } }));
    const u = user();
    await toReview(u);
    await accept(u);
    expect(await screen.findByText(texts.used, {}, SLOW)).toBeOnTheScreen();
    expect(await credentialKeys()).toEqual([]);
  });

  it('loading is shown while the metadata is read', async () => {
    issuer.on('issuer', () => new Promise(() => undefined));
    const u = user();
    await openSummary();
    await u.press(screen.getByTestId('offer-continue'));
    expect((await screen.findByTestId('receive-loading')).props.accessibilityLabel).toBe(
      en.receive.loading,
    );
  });

  it('opened without an offer (a deep link): says so', async () => {
    await renderRouter(APP_DIR, { initialUrl: ROUTES.receiveCredential });
    expect(await screen.findByTestId('receive-none')).toBeOnTheScreen();
    await user().press(screen.getByRole('button', { name: en.scan.again }));
    expect(screen).toHavePathname(ROUTES.scan);
  });
});

it('the holder is addressed as "you"; the portal keeps the wording for staff', () => {
  expect(en.claims.youChoose).toBe('You choose what to share');
  expect(JSON.stringify([en, si])).not.toMatch(/Holder chooses|හිමිකරු තෝරයි/);
  expect(portalEn.issuance.preview.holderChooses).toBe('Holder chooses what to share');
});

describe('claims as text', () => {
  const t = i18n.getFixedT('en');
  const text = (name: string, value: unknown) => claimText(t, { name, value }, 'en');

  it('options, dates, yes / no, the photo, addresses, anything else', () => {
    expect(text('employment_type', 'contract')).toBe('Contract');
    expect(text('employment_type', 'toString')).toBe('toString');
    expect(text('date_of_birth', '2000-02-29')).toBe('29 Feb 2000');
    expect(text('age_over_18', true)).toBe('Yes');
    expect(text('age_over_18', false)).toBe('No');
    expect(text('portrait', 'data:image/jpeg;base64,AAAA')).toBe('Photo included');
    expect(
      text('permanent_address', {
        line1: '1 Temple Road',
        line2: '',
        city: 'Kandy',
        district: 'Nuwara Eliya',
        postal_code: 7,
        country: 'LK',
      }),
    ).toBe('1 Temple Road, Kandy, Nuwara Eliya');
    expect(text('x', `a${String.fromCodePoint(0x202e)}b`)).toBe('ab');
    expect(text('x', null)).toBe('null');
    expect(text('x', 5)).toBe('5');
  });

  it('unknown claims come last, each claim once', () => {
    const claims = ['zzz', 'email', 'full_name', 'portrait'].map((name) => ({ name, value: 1 }));
    const groups = groupClaims('KYCCredential', claims);
    expect(groups.map((g) => [g.id, g.claims.map((c) => c.name)])).toEqual([
      ['personal', ['full_name']],
      ['contact', ['email']],
      ['other', ['zzz', 'portrait']],
    ]);
  });
});

describe('the same words and groups as the issuer portal', () => {
  it.each([
    ['en', en, portalEn],
    ['si', si, portalSi],
  ] as const)('%s', (_language, wallet, portal) => {
    const { other: _other, ...groups } = wallet.claims.groups;
    for (const [id, title] of Object.entries(groups)) {
      expect(title).toBe((portal.holders.register.groups as Record<string, string>)[id]);
    }
    expect(wallet.claims.options).toEqual(portal.holders.options);
  });

  it('every claim of the schemas (but the photo) is in exactly one group', () => {
    for (const [type, file] of [
      ['EmploymentCredential', 'employment'],
      ['KYCCredential', 'kyc'],
    ] as const) {
      const schema = JSON.parse(
        readFileSync(
          join(__dirname, `../../docs/schemas/${file}-credential.v1.schema.json`),
          'utf8',
        ),
      ) as { properties: object };
      const grouped = Object.values(CLAIM_GROUPS[type]).flat();
      expect([...grouped, 'portrait'].sort()).toEqual(Object.keys(schema.properties).sort());
    }
  });
});

it('every new Sinhala string is marked for review', () => {
  const lines = readFileSync(join(__dirname, '../src/i18n/locales/si.ts'), 'utf8').split('\n');
  const texts = (value: unknown): string[] =>
    typeof value === 'string' ? [value] : Object.values(value as object).flatMap(texts);
  const { groups, options: _options, ...own } = si.claims;
  for (const value of texts([si.receive, own, groups.other])) {
    const marked = lines.some(
      (line, n) =>
        line.includes(`'${value}'`) &&
        /needs native-speaker review/.test(`${lines[n - 1]}${lines[n - 2]}`),
    );
    expect([value, marked]).toEqual([value, true]);
  }
});
