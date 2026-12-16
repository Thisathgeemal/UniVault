/**
 * Profile and settings (/settings): reached from the menu and from the account in the top bar, shows
 * who is signed in, and holds the language choice (no language switcher in the frame).
 */
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { en, si } from '../src/i18n/index.js';
import {
  ADMIN,
  API,
  errorBody,
  GOOD_PASSWORD,
  OFFICER,
  preferredLanguages,
  requests,
  server,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

describe('settings', () => {
  it('is in the menu for officers too, and shows the profile from the session', async () => {
    const { user, location } = renderApp('/', { signedInAs: OFFICER });
    const nav = await screen.findByRole('navigation', { name: en.nav.label });
    await user.click(within(nav).getByRole('link', { name: en.nav.settings }));
    expect(location()).toBe('/settings');
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    const profile = screen
      .getByRole('heading', { name: en.settings.profile.title })
      .closest('div')!.parentElement!;
    for (const value of [OFFICER.displayName, OFFICER.email, 'Officer', OFFICER.issuer.name]) {
      expect(within(profile).getAllByText(value).length).toBeGreaterThan(0);
    }
    expect(document.title).toContain('Settings');
  });

  it('the account in the top bar opens it; the sidebar foot holds only Sign out', async () => {
    const { user, location } = renderApp('/holders', { signedInAs: ADMIN });
    const banner = await screen.findByRole('banner');
    await user.click(
      within(banner).getByRole('link', { name: `Profile and settings: ${ADMIN.displayName}` }),
    );
    expect(location()).toBe('/settings');
    const foot = screen.getByTestId('sidebar-foot');
    expect(within(foot).queryByRole('link')).toBeNull();
    expect(within(foot).getByRole('button', { name: en.header.signOut })).toBeInTheDocument();
  });

  it('switches the language at once, remembers it, and there is no switcher in the frame', async () => {
    const { user } = renderApp('/settings', { signedInAs: ADMIN });
    const english = await screen.findByRole('radio', { name: 'English' });
    expect(english).toBeChecked();
    expect(
      screen.getByRole('group', { name: en.settings.preferences.language }),
    ).toHaveAccessibleDescription(en.settings.preferences.languageHintProfile);
    expect(within(screen.getByRole('banner')).queryByRole('combobox')).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'සිංහල' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: si.nav.settings }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'සිංහල' })).toBeChecked();
    expect(document.documentElement.lang).toBe('si');
    expect(window.localStorage.getItem('univault.language')).toBe('si');
    expect(screen.getByRole('button', { name: si.header.signOut })).toBeInTheDocument();
    // ...and kept in the staff profile (Decision 094): it follows the staff member to another browser
    expect(await screen.findByRole('status')).toHaveTextContent(si.settings.preferences.saved);
    expect(requests.filter((r) => r.method === 'PATCH')).toEqual([
      expect.objectContaining({ path: '/auth/me', body: { preferredLanguage: 'si' } }),
    ]);
    expect(preferredLanguages.get(ADMIN.id)).toBe('si');
  });

  it('a failed save says so; the language still changes on this browser', async () => {
    server.use(
      http.patch(`${API}/auth/me`, () =>
        HttpResponse.json(errorBody('INTERNAL_ERROR', 'Database exploded at row 7'), {
          status: 500,
        }),
      ),
    );
    const { user } = renderApp('/settings', { signedInAs: ADMIN });
    await user.click(await screen.findByRole('radio', { name: 'සිංහල' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(si.settings.preferences.saveFailed);
    expect(alert).not.toHaveTextContent('Database');
    expect(document.documentElement.lang).toBe('si');
    expect(window.localStorage.getItem('univault.language')).toBe('si');
  });

  it('the profile’s language is applied at sign-in, over this browser’s choice', async () => {
    window.localStorage.setItem('univault.language', 'en');
    preferredLanguages.set(OFFICER.id, 'si');
    const { user } = renderApp('/login');
    await user.type(await screen.findByLabelText(en.login.email), OFFICER.email);
    await user.type(screen.getByLabelText(en.login.password), GOOD_PASSWORD);
    await user.click(screen.getByRole('button', { name: en.login.submit }));
    expect(await screen.findByRole('button', { name: si.header.signOut })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('si');
    expect(window.localStorage.getItem('univault.language')).toBe('si');
    // applying the profile's own value saves nothing
    expect(requests.filter((r) => r.method === 'PATCH')).toEqual([]);
  });
});
