/**
 * The public pages: the front page (/welcome, where a signed-out visit to "/" lands), the access
 * request (/get-started, the "Sign up": a demonstration that sends nothing) and the sign-in page's
 * way back to the front page.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { requestProblems } from '../src/landing/request.js';
import { en, si } from '../src/i18n/index.js';
import { switchToSinhala } from './language.js';
import { ADMIN, requests } from './mock-backend.js';
import { renderApp } from './render-app.js';

const primaries = () => document.querySelectorAll('button.bg-accent, a.bg-accent');

describe('front page', () => {
  it('a signed-out visit to "/" opens the front page; a deep link still asks to sign in', async () => {
    const { location } = renderApp('/');
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: /without collecting more than you need/,
      }),
    ).toBeInTheDocument();
    expect(location()).toBe('/welcome');
    expect(document.title).toContain(en.landing.title);

    const deep = renderApp('/history');
    await waitFor(() => expect(deep.location()).toBe('/login?returnTo=%2Fhistory'));
  });

  it('Log in and Sign up from the navigation; the sections it links to exist', async () => {
    const { user, location } = renderApp('/welcome');
    const nav = await screen.findByRole('navigation', { name: en.landing.nav.label });
    for (const [name, id] of [
      [en.landing.nav.howItWorks, 'how-it-works'],
      [en.landing.nav.features, 'features'],
      [en.landing.nav.privacy, 'privacy'],
    ] as const) {
      expect(within(nav).getByRole('link', { name })).toHaveAttribute('href', `#${id}`);
      expect(document.getElementById(id)).not.toBeNull();
    }
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(9); // 3 steps, 6 features
    expect(primaries().length).toBeLessThanOrEqual(1);
    await user.click(within(nav).getByRole('link', { name: en.landing.nav.signUp }));
    expect(location()).toBe('/get-started');
    await user.click(screen.getByRole('link', { name: en.getStarted.back }));
    expect(location()).toBe('/welcome');
    await user.click(
      within(await screen.findByRole('navigation', { name: en.landing.nav.label })).getByRole(
        'link',
        { name: en.landing.nav.login },
      ),
    );
    expect(location()).toBe('/login');
  });

  it('the illustration is one described image; its parts are hidden', async () => {
    renderApp('/welcome');
    const image = await screen.findByRole('img', { name: en.landing.hero.illustration });
    expect(image.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });

  it('a signed-in visitor gets "Open dashboard" instead of Log in and Sign up', async () => {
    renderApp('/welcome', { signedInAs: ADMIN });
    const nav = await screen.findByRole('navigation', { name: en.landing.nav.label });
    expect(
      await within(nav).findByRole('link', { name: en.landing.nav.dashboard }),
    ).toHaveAttribute('href', '/');
    expect(within(nav).queryByRole('link', { name: en.landing.nav.signUp })).toBeNull();
  });

  it('is in Sinhala', async () => {
    renderApp('/welcome');
    await screen.findByRole('heading', { level: 1 });
    await switchToSinhala();
    expect(
      await screen.findByRole('heading', { level: 2, name: si.landing.steps.title }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: si.landing.nav.signUp }).length).toBeGreaterThan(0);
  });
});

describe('request access (Sign up)', () => {
  it('lists every problem, marks the fields and focuses the summary', async () => {
    const { user } = renderApp('/get-started');
    await user.click(await screen.findByRole('button', { name: en.getStarted.submit }));
    const summary = await screen.findByRole('alert');
    for (const field of ['organisation', 'type', 'name', 'email'] as const) {
      expect(within(summary).getByText(en.getStarted.errors[field])).toBeInTheDocument();
    }
    expect(screen.getByLabelText(/Organisation name/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/Phone number/)).not.toHaveAttribute('aria-invalid');
    expect(primaries()).toHaveLength(1);
  });

  it('thanks the person and sends nothing', async () => {
    const { user } = renderApp('/get-started');
    const before = requests.length;
    await user.type(await screen.findByLabelText(/Organisation name/), 'Ceylon Tea Traders');
    await user.selectOptions(screen.getByLabelText(/Organisation type/), 'employer');
    await user.type(screen.getByLabelText(/Your full name/), 'Amaya Fernando');
    await user.type(screen.getByLabelText(/Work email/), 'amaya@ceylontea.example');
    // the optional fields take text too
    await user.type(screen.getByLabelText(/Phone number/), '+94771234567');
    await user.type(
      screen.getByLabelText(new RegExp(en.getStarted.fields.message)),
      'Two branches.',
    );
    expect(screen.getByLabelText(/Phone number/)).toHaveValue('+94771234567');
    await user.click(screen.getByRole('button', { name: en.getStarted.submit }));
    const thanks = await screen.findByRole('heading', { level: 1, name: 'Thank you, Amaya' });
    await waitFor(() => expect(thanks).toHaveFocus());
    expect(screen.getByRole('status')).toHaveTextContent('Ceylon Tea Traders');
    expect(screen.getByRole('status')).toHaveTextContent('amaya@ceylontea.example');
    expect(requests.length).toBe(before); // a demonstration: nothing leaves the browser
    expect(primaries()).toHaveLength(1);
  });

  it('requestProblems(): required fields and a plausible email', () => {
    const ok = {
      organisation: 'A',
      type: 'other' as const,
      name: 'B',
      email: 'b@bank.lk',
      phone: '',
      message: '',
    };
    expect(requestProblems(ok)).toEqual([]);
    expect(requestProblems({ ...ok, email: 'not-an-email' })).toEqual(['email']);
    expect(requestProblems({ ...ok, organisation: '  ', type: '' })).toEqual([
      'organisation',
      'type',
    ]);
  });
});

describe('sign-in page', () => {
  it('links back to the front page and has the portal panel beside the form', async () => {
    const { user, location } = renderApp('/login');
    expect(await screen.findByTestId('login-aside')).toHaveTextContent(en.login.aside.title);
    await user.click(screen.getByRole('link', { name: new RegExp(en.login.home) }));
    expect(location()).toBe('/welcome');
  });
});
