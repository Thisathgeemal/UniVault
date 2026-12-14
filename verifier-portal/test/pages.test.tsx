/** Menu and guards by role, the pages, both languages. */
import { createQueryClient, mergeMessages, PortalRoot, sharedEn } from '@univault/portal-core';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { en, si } from '../src/i18n/index.js';
import { en as ownEn } from '../src/i18n/locales/en.js';
import { DashboardPage } from '../src/pages/DashboardPage.js';
import { PORTAL } from '../src/portal.js';
import { APP_ROUTES } from '../src/routes/app-routes.js';
import { ADMIN, OFFICER, requests } from './mock-backend.js';
import { renderApp } from './render-app.js';

const menu = async () => within(await screen.findByRole('navigation', { name: 'Main navigation' }));
const names = (nav: Awaited<ReturnType<typeof menu>>) =>
  nav.getAllByRole('link').map((link) => link.textContent);
const SHARED = [
  'Dashboard',
  'New verification',
  'Active verifications',
  'Verification history',
  'Flagged activity', // Decision 089
  'Request templates',
  'Organisation profile',
];

describe('menu and guards', () => {
  it('an admin sees every page, and opens Staff', async () => {
    const { user } = renderApp('/', { signedInAs: ADMIN });
    const nav = await menu();
    expect(names(nav)).toEqual([...SHARED, 'Staff']);
    await user.click(nav.getByRole('link', { name: 'Staff' }));
    const table = await screen.findByRole('table', { name: 'Staff' });
    expect(await within(table).findByText(OFFICER.email)).toBeInTheDocument();
    expect(within(table).getByText('(you)')).toBeInTheDocument();
    expect(within(table).queryByRole('button')).not.toBeInTheDocument(); // read-only
    expect(requests.at(-1)?.path).toBe('/verifier/staff');
    expect(nav.getByRole('link', { name: 'Staff' })).toHaveAttribute('aria-current', 'page');
  });

  it('an officer neither sees nor opens Staff, and nothing is asked', async () => {
    const { location } = renderApp('/staff', { signedInAs: OFFICER });
    expect(await screen.findByRole('heading', { name: 'Not permitted' })).toBeInTheDocument();
    expect(names(await menu())).toEqual(SHARED);
    expect(location()).toBe('/staff');
    // the menu's count of new flags (Decision 089) is the only other request
    expect(requests.map((r) => r.path).sort()).toEqual([
      '/auth/me',
      '/verifier/flagged-events/summary',
    ]);
  });

  it('marks one menu item only: no path is below another one', () => {
    for (const a of APP_ROUTES) {
      for (const b of APP_ROUTES) {
        if (a !== b && a.path !== '/') expect(b.path.startsWith(`${a.path}/`)).toBe(false);
      }
    }
  });

  it('an unknown path is not found, inside the layout', async () => {
    renderApp('/no-such-page', { signedInAs: OFFICER });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    await menu();
  });
});

describe('the frame', () => {
  it('has the "Verifier portal" role tag with the shield-check icon', async () => {
    renderApp('/', { signedInAs: ADMIN });
    const tag = await screen.findByTestId('role-tag');
    expect(tag).toHaveTextContent('Verifier portal');
    expect(tag.querySelector('svg')?.getAttribute('class')).toContain('lucide-shield-check');
    expect(tag.className).toContain('bg-role-tag-bg');
    expect(screen.getByRole('banner').className).toContain('bg-brand');
  });
});

describe('pages that are not built yet', () => {
  it.each([['/', ADMIN.organisation.name, en.comingSoon.dashboard.title]])(
    '%s says "Coming soon", with a heading and nothing to press',
    async (path, heading, title) => {
      renderApp(path, { signedInAs: OFFICER });
      expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
      const main = within(screen.getByRole('main'));
      expect(main.getByText('Coming soon')).toBeInTheDocument();
      expect(main.getByRole('heading', { level: 2, name: title })).toBeInTheDocument();
      expect(main.queryByRole('button')).not.toBeInTheDocument();
      expect(document.title).toBe(`${heading} – UniVault Verifier portal`);
    },
  );
});

describe('the dashboard without a session', () => {
  it('has a title of its own and names no organisation (a page may render before the redirect)', () => {
    const router = createMemoryRouter([
      {
        element: <PortalRoot config={PORTAL} />,
        children: [{ path: '/', element: <DashboardPage /> }],
      },
    ]);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(document.title).toBe('Dashboard – UniVault Verifier portal');
    expect(screen.queryByText(ADMIN.organisation.name)).not.toBeInTheDocument();
    expect(requests).toEqual([]);
  });
});

describe('English and Sinhala', () => {
  type Tree = { [key: string]: string | Tree };
  const keys = (tree: Tree, prefix = ''): string[] =>
    Object.entries(tree).flatMap(([k, v]) =>
      typeof v === 'string' ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
    );
  const leaf = (tree: Tree, key: string) =>
    key.split('.').reduce<unknown>((o, k) => (o as Tree)[k], tree) as string;

  it('the same keys, every text in Sinhala script, no sprint wording', () => {
    expect(keys(si).sort()).toEqual(keys(en).sort());
    for (const key of keys(en)) {
      expect(leaf(en, key) + leaf(si, key), key).not.toMatch(/sprint/i);
      // history.dateTime: only placeholders and brackets
      if (!['language.en', 'app.brand', 'history.dateTime'].includes(key))
        expect(leaf(si, key), key).toMatch(/[඀-෿]/);
    }
  });

  it('a portal text never replaces a shared one', () => {
    expect(keys(mergeMessages(sharedEn, ownEn)).length).toBe(
      keys(sharedEn).length + keys(ownEn).length,
    );
  });

  it('switches the whole frame', async () => {
    const { user } = renderApp('/profile', { signedInAs: OFFICER });
    await screen.findByText(en.profile.readOnly);
    await user.selectOptions(screen.getByLabelText('Language'), 'si');
    expect(await screen.findByText(si.profile.readOnly)).toBeInTheDocument();
    expect(screen.getByTestId('role-tag')).toHaveTextContent(si.app.roleTag);
    expect(
      within(screen.getByRole('navigation')).getByRole('link', { name: si.nav.newVerification }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('si');
  });
});
