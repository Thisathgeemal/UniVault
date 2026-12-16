/**
 * The portals' language (Decision 094, docs/i18n/portal-i18n.md): the starting language (saved choice, the browser's
 * si*, English), the pseudo-locale (development, never saved), the switcher and Settings, the staff profile
 * preference (applied once per session, a change saved with PATCH /auth/me, a failure said, nothing for a portal
 * that does not keep it), and the formatting helpers' offset and fallback.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Home, Settings, ShieldCheck } from 'lucide-react';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  browserLanguage,
  COLOMBO_UTC_OFFSET,
  createQueryClient,
  formatColomboDateTime,
  formatNumber,
  hasPseudoLanguage,
  i18n,
  intlLocale,
  LANGUAGE_STORAGE_KEY,
  LanguageSwitcher,
  LoginPage,
  mergeMessages,
  PageHeader,
  portalI18nOptions,
  PortalLayout,
  PortalRoot,
  PSEUDO_LANGUAGE,
  pseudoMessages,
  pseudoText,
  roleSchema,
  SettingsPage,
  sharedEn,
  sharedSi,
  storedLanguage,
  type PortalConfig,
  type PortalRoute,
} from '../src/index.js';
import { API, errorBody, GOOD_PASSWORD, issued, requests, sent, server } from './mock-backend.js';

const KEY = 'test.language.token';
const staffSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: roleSchema('issuer'),
  organisation: z.object({ id: z.string(), name: z.string() }),
  preferredLanguage: z.enum(['en', 'si']).nullable().optional(),
});
const configOf = (languagePreference: boolean): PortalConfig<z.infer<typeof staffSchema>> => ({
  portal: 'issuer',
  apiBaseUrl: API,
  storageKey: KEY,
  staffSchema,
  organisationName: (user) => user.organisation.name,
  ...(languagePreference ? { languagePreference } : {}),
});
const ROUTES: PortalRoute[] = [
  { id: 'home', path: '/', labelKey: 'nav.home', icon: Home, roles: ['admin', 'officer'] },
  { id: 'settings', path: '/settings', labelKey: 'nav.settings', icon: Settings, roles: ['admin'] },
];

function renderPortal({
  path = '/',
  token,
  languagePreference = true,
}: { path?: string; token?: string; languagePreference?: boolean } = {}) {
  if (token) window.sessionStorage.setItem(KEY, token);
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  const router = createMemoryRouter(
    [
      {
        element: <PortalRoot config={configOf(languagePreference)} />,
        children: [
          {
            path: '/login',
            element: (
              <LoginPage
                title="Sign in here"
                subtitle="For tests."
                tag={{ icon: ShieldCheck, label: 'A portal' }}
              />
            ),
          },
          {
            element: (
              <PortalLayout routes={ROUTES} roleTagIcon={ShieldCheck} settingsPath="/settings" />
            ),
            children: [
              { path: '/', element: <PageHeader title="Home" /> },
              { path: '/settings', element: <SettingsPage /> },
            ],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup() };
}

const withPreference = (preferredLanguage: 'en' | 'si' | null) => ({
  ...sent('issuer', 'admin'),
  preferredLanguage,
});
const patches = () => requests.filter((r) => r.path === '/auth/me' && r.body !== null);

afterEach(() => {
  vi.restoreAllMocks();
  if (hasPseudoLanguage()) i18n.removeResourceBundle(PSEUDO_LANGUAGE, 'translation');
});

describe('the starting language', () => {
  it('is the saved choice, else the browser’s Sinhala, else English; storage problems are ignored', () => {
    expect(storedLanguage()).toBe('en');
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['si-LK', 'en-US']);
    expect(browserLanguage()).toBe('si');
    expect(storedLanguage()).toBe('si');
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
    expect(storedLanguage()).toBe('en'); // a choice made here wins over the browser
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(storedLanguage()).toBe('si');
  });

  it('a browser in another language (or none readable) starts in English', () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['ta-LK', 'fr']);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('ta-LK');
    expect(browserLanguage()).toBeNull();
    vi.spyOn(navigator, 'languages', 'get').mockImplementation(() => {
      throw new Error('no navigator');
    });
    expect(browserLanguage()).toBeNull();
    expect(storedLanguage()).toBe('en');
  });

  it('the login page follows the browser when nothing was chosen', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['si']);
    // test/setup.ts switched to English, which saved it: start as a first visit.
    window.localStorage.clear();
    expect(storedLanguage()).toBe('si');
    await act(async () => {
      await i18n.changeLanguage(storedLanguage());
    });
    renderPortal({ path: '/login' });
    expect(await screen.findByRole('button', { name: sharedSi.login.submit })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('si');
  });
});

describe('the pseudo-locale (development)', () => {
  it('accents and lengthens every text, keeps placeholders, nesting and tags', () => {
    expect(pseudoText('Sign in')).toBe('[Sígñ íñ ~~~]');
    expect(pseudoText('Hello {{name}}, see <b>this</b> $t(app.brand)')).toMatch(
      /^\[Hélló {{name}}, séé <b>thís<\/b> \$t\(app\.brand\) ~+\]$/,
    );
    expect(pseudoText('')).toBe('[]');
    expect(pseudoMessages({ a: { b: 'Close' } })).toEqual({ a: { b: '[Clósé ~~]' } });
  });

  it('is offered by the switcher only when set up, applies, and is never remembered', async () => {
    renderPortal({ path: '/login' });
    const select = await screen.findByLabelText('Language');
    expect(within(select).queryByRole('option', { name: 'Pseudo (development)' })).toBeNull();

    i18n.addResourceBundle(PSEUDO_LANGUAGE, 'translation', pseudoMessages(sharedEn));
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'si');
    await act(async () => {
      await i18n.changeLanguage(PSEUDO_LANGUAGE);
    });
    expect(document.documentElement.lang).toBe(PSEUDO_LANGUAGE);
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('si');
  });

  it('the switcher lists it in a development build', async () => {
    i18n.addResourceBundle(PSEUDO_LANGUAGE, 'translation', pseudoMessages(sharedEn));
    const user = userEvent.setup();
    render(<LanguageSwitcher onBrand className="ml-2" />);
    const select = screen.getByLabelText('Language');
    expect(select).toHaveClass('rounded-pill');
    expect(within(select).getByRole('option', { name: 'සිංහල' })).toHaveAttribute('lang', 'si');
    await user.selectOptions(select, PSEUDO_LANGUAGE);
    expect(i18n.language).toBe(PSEUDO_LANGUAGE);
    await user.selectOptions(select, 'en');
    expect(i18n.language).toBe('en');
  });

  it('the i18next options: pseudo resources and the missing-key warning only when asked', () => {
    const messages = { en: { a: { b: 'Close' } }, si: { a: { b: 'වසන්න' } } };
    const plain = portalI18nOptions(messages, 'en');
    expect(Object.keys(plain.resources!)).toEqual(['en', 'si']);
    expect(plain.saveMissing).toBeUndefined();

    const dev = portalI18nOptions(messages, 'si', { pseudo: true, warnMissing: true });
    expect(dev.supportedLngs).toEqual(['en', 'si', PSEUDO_LANGUAGE]);
    expect(dev.resources![PSEUDO_LANGUAGE]).toEqual({ translation: { a: { b: '[Clósé ~~]' } } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    (dev.missingKeyHandler as (l: readonly string[], ns: string, key: string) => void)(
      ['si'],
      'translation',
      'holders.fields.new_claim.label',
    );
    expect(warn).toHaveBeenCalledWith(
      '[i18n] missing text "holders.fields.new_claim.label" (si): shown in English',
    );
  });
});

describe('the staff profile preference', () => {
  it('is applied at sign-in (another browser), without saving it again', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({
          accessToken: issued(withPreference('si')),
          tokenType: 'Bearer',
          expiresIn: 3600,
          staff: withPreference('si'),
        }),
      ),
    );
    const { user } = renderPortal({ path: '/login' });
    await user.type(await screen.findByLabelText('Email address'), 'admin@issuer.example');
    await user.type(screen.getByLabelText('Password'), GOOD_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByRole('button', { name: sharedSi.header.signOut }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('si');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('si');
    expect(patches()).toEqual([]);
  });

  it('is applied when a session is restored; a choice in Settings is saved and announced', async () => {
    const { user } = renderPortal({ path: '/settings', token: issued(withPreference('si')) });
    expect(await screen.findByRole('radio', { name: 'සිංහල' })).toBeChecked();
    expect(screen.getByText(sharedSi.settings.preferences.languageHintProfile)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'English' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved to your profile.');
    expect(patches().map((r) => r.body)).toEqual([{ preferredLanguage: 'en' }]);
    // the switcher in the header saves too
    await user.selectOptions(screen.getByLabelText('Language'), 'si');
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[1]!.body).toEqual({ preferredLanguage: 'si' });
  });

  it('a choice made before sign-in stays when the profile has none (nothing saved by itself)', async () => {
    await act(async () => {
      await i18n.changeLanguage('si');
    });
    renderPortal({ token: issued(withPreference(null)) });
    expect(
      await screen.findByRole('button', { name: sharedSi.header.signOut }),
    ).toBeInTheDocument();
    expect(i18n.language).toBe('si');
    expect(patches()).toEqual([]);
  });

  it('a failed save keeps the language here and says it was not saved', async () => {
    server.use(
      http.patch(`${API}/auth/me`, () =>
        HttpResponse.json(errorBody('INTERNAL_ERROR', 'boom'), { status: 500 }),
      ),
    );
    const { user } = renderPortal({ path: '/settings', token: issued(withPreference('en')) });
    await user.click(await screen.findByRole('radio', { name: 'සිංහල' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      sharedSi.settings.preferences.saveFailed,
    );
    expect(i18n.language).toBe('si');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('si');
  });

  it('the pseudo-locale is never saved', async () => {
    i18n.addResourceBundle(PSEUDO_LANGUAGE, 'translation', pseudoMessages(sharedEn));
    renderPortal({ token: issued(withPreference('en')) });
    await screen.findByRole('button', { name: 'Sign out' });
    await act(async () => {
      await i18n.changeLanguage(PSEUDO_LANGUAGE);
    });
    expect(patches()).toEqual([]);
  });

  it('a portal that does not keep it neither applies nor saves it (the browser’s choice only)', async () => {
    const { user } = renderPortal({
      path: '/settings',
      token: issued(withPreference('si')),
      languagePreference: false,
    });
    expect(await screen.findByRole('radio', { name: 'English' })).toBeChecked();
    expect(screen.getByText(sharedEn.settings.preferences.languageHint)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'සිංහල' }));
    expect(i18n.language).toBe('si');
    expect(patches()).toEqual([]);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('the Settings page shows who is signed in', async () => {
    renderPortal({ path: '/settings', token: issued(withPreference(null)) });
    const card = (await screen.findByText('Profile')).closest('div')!.parentElement!;
    expect(within(card).getByText('admin@issuer.example')).toBeInTheDocument();
    expect(within(card).getAllByText('Organisation A').length).toBeGreaterThan(0);
  });
});

describe('formatting', () => {
  it('adds the Sri Lanka offset on request, in both languages', () => {
    const iso = '2026-12-16T04:30:00.000Z'; // 10:00 in Colombo
    expect(COLOMBO_UTC_OFFSET).toBe('+05:30');
    expect(formatColomboDateTime(iso, 'en', { offset: true })).toMatch(/10:00.*\(UTC\+05:30\)$/);
    expect(formatColomboDateTime(iso, 'si', { offset: true })).toBe(
      '2026 දෙසැම්බර් 16, පෙ.ව. 10.00 (UTC+05:30)',
    );
    expect(formatColomboDateTime(iso, 'en')).not.toContain('UTC');
    expect(formatColomboDateTime('not a date', 'en', { offset: true })).toBeNull();
  });

  it('falls back to en-GB where the runtime has no data for a locale', () => {
    expect(intlLocale('si')).toBe('si-LK');
    expect(intlLocale('en')).toBe('en-LK');
    vi.spyOn(Intl.NumberFormat, 'supportedLocalesOf').mockReturnValue([]);
    expect(intlLocale('si')).toBe('en-GB');
    expect(formatNumber(12345, 'si')).toBe('12,345');
    vi.spyOn(Intl.NumberFormat, 'supportedLocalesOf').mockImplementation(() => {
      throw new RangeError('no Intl data');
    });
    expect(intlLocale('en')).toBe('en-GB');
  });

  it('merges the shared texts with a portal’s own', () => {
    expect(mergeMessages(sharedEn, { language: { extra: 'x' } }).language).toMatchObject({
      en: 'English',
      extra: 'x',
    });
  });
});
