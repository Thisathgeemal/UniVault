/**
 * The administrators' pages: issuer keys (list, published documents, rotation with its problems) and staff (read-only).
 * Officers see neither in the menu and get "Not permitted" (the backend refuses them too).
 */
import { focusManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { i18n } from '../src/i18n/index.js';
import { en } from '../src/i18n/locales/en.js';
import { si } from '../src/i18n/locales/si.js';
import { formatColomboDateTime } from '../src/lib/format.js';
import { PAGES } from '../src/router.js';
import { APP_ROUTES } from '../src/routes/app-routes.js';
import {
  ADMIN,
  API,
  BANK_ADMIN,
  errorBody,
  keyStore,
  notificationNumbers,
  OFFICER,
  requests,
  server,
  staffStore,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const rotations = () => requests.filter((r) => r.method === 'POST' && r.path.endsWith('/keys'));
const keyRows = () =>
  within(screen.getByRole('table', { name: 'Signing keys' }))
    .getAllByRole('row')
    .slice(1);

async function openKeys(as = ADMIN) {
  const view = renderApp('/issuer-keys', { signedInAs: as });
  await screen.findByRole('heading', { level: 1, name: 'Issuer keys' });
  return view;
}
const generate = () => screen.getByRole('button', { name: 'Generate new key' });
async function rotate(user: Awaited<ReturnType<typeof openKeys>>['user']) {
  await waitFor(() => expect(generate()).toBeEnabled());
  await user.click(generate());
  const dialog = await screen.findByRole('alertdialog', { name: 'Generate a new signing key?' });
  await user.click(within(dialog).getByRole('button', { name: 'Generate new key' }));
}
const refuse = (status: number, code: string, message = 'backend text') =>
  server.use(
    http.post(`${API}/issuers/:id/keys`, () =>
      HttpResponse.json(errorBody(code, message), { status }),
    ),
  );

describe('who may', () => {
  it.each([
    ['/issuer-keys', 'Issuer keys'],
    ['/staff', 'Staff'],
  ])('%s: an admin has it in the menu and opens it; an officer has neither', async (path, name) => {
    const { unmount } = renderApp('/holders', { signedInAs: OFFICER });
    const menu = within(await screen.findByRole('navigation', { name: 'Main navigation' }));
    expect(menu.queryByRole('link', { name })).not.toBeInTheDocument();
    unmount();

    const officer = renderApp(path, { signedInAs: OFFICER });
    expect(await screen.findByRole('heading', { name: 'Not permitted' })).toBeInTheDocument();
    expect(requests.some((r) => /signing-keys|notifications|^\/staff/.test(r.path))).toBe(false); // nothing asked
    officer.unmount();

    const { user } = renderApp('/holders', { signedInAs: ADMIN });
    const adminMenu = within(await screen.findByRole('navigation', { name: 'Main navigation' }));
    await user.click(adminMenu.getByRole('link', { name }));
    expect(await screen.findByRole('heading', { level: 1, name })).toBeInTheDocument();
  });

  it('every menu route has a page', () => {
    expect(Object.keys(PAGES).sort()).toEqual(APP_ROUTES.map((r) => r.id).sort());
  });
});

describe('issuer keys', () => {
  it('lists the keys: short id, status in words, algorithm, dates; and links the published documents', async () => {
    keyStore.push({
      kid: 'kOld00000000000000000000000000000000000BBBB',
      alg: 'RS256',
      status: 'retired',
      createdAt: '2026-11-01T04:30:00.000Z',
      retiredAt: '2026-11-20T04:30:00.000Z',
    });
    await openKeys();
    await screen.findByText('kFirst00…AAAA');
    const [active, retired] = keyRows();
    expect(active).toHaveTextContent('Active');
    expect(active).toHaveTextContent('RS256');
    expect(active).toHaveTextContent(formatColomboDateTime('2026-11-20T04:30:00.000Z', 'en')!);
    expect(active).toHaveTextContent('—'); // not retired
    expect(retired).toHaveTextContent('kOld0000…BBBB');
    expect(retired).toHaveTextContent('Retired');
    expect(retired).toHaveTextContent(formatColomboDateTime('2026-11-20T04:30:00.000Z', 'en')!);
    expect(document.querySelector('[data-status]')).toBeNull(); // no credential status colours

    const jwks = screen.getByRole('link', { name: /^Public key set \(JWKS\)/ });
    expect(jwks).toHaveAttribute('href', 'https://issuer.example/api/v1/issuers/employer-a/keys');
    expect(jwks).toHaveAttribute('target', '_blank');
    expect(jwks).toHaveAccessibleName(/opens in a new tab/);
    expect(screen.getByRole('link', { name: /jwt-vc-issuer/ })).toHaveAttribute(
      'href',
      'https://issuer.example/.well-known/jwt-vc-issuer/api/v1/issuers/employer-a',
    );
    expect(screen.getByText(/Retired keys stay in the key set/)).toBeInTheDocument();
  });

  it('copies the whole key id', async () => {
    const { user } = await openKeys();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await user.click(await screen.findByRole('button', { name: 'Copy key ID kFirst00…AAAA' }));
    expect(write).toHaveBeenCalledWith(keyStore[0]!.kid);
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('rotation: explained, confirmed, the list is up to date, the old key stays', async () => {
    const { user } = await openKeys();
    const old = keyStore[0]!.kid;
    await waitFor(() => expect(generate()).toBeEnabled());
    await user.click(generate());
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveAccessibleDescription(
      /New credentials and status answers will be signed with the new key\..*stays published, so credentials that were already issued stay valid/,
    );
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus(); // the safe choice
    await user.click(within(dialog).getByRole('button', { name: 'Generate new key' }));
    expect(await screen.findByText('A new signing key is active.')).toBeInTheDocument();
    await waitFor(() => expect(keyRows()).toHaveLength(2));
    const [active, retired] = keyRows();
    expect(active).toHaveTextContent(/kNew1000…ZZZZ.*Active/);
    expect(retired).toHaveTextContent(/kFirst00…AAAA.*Retired/);
    expect(old).toContain('kFirst');
    expect(rotations()).toHaveLength(1);
    expect(rotations()[0]!.path).toBe('/issuers/employer-a/keys');
  });

  it('Cancel and Escape do nothing', async () => {
    const { user } = await openKeys();
    await waitFor(() => expect(generate()).toBeEnabled());
    await user.click(generate());
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );
    await user.click(generate());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(rotations()).toHaveLength(0);
  });

  it('is busy while it runs, and only once', async () => {
    server.use(
      http.post(`${API}/issuers/:id/keys`, async () => {
        await delay(60);
        return undefined;
      }),
    );
    const { user } = await openKeys();
    await rotate(user);
    expect(screen.getByRole('button', { name: 'Generating…' })).toBeDisabled();
    await screen.findByText('A new signing key is active.');
    expect(rotations()).toHaveLength(1);
  });

  it('keys from the environment (409): the backend’s own guidance, nothing else changes', async () => {
    const guidance =
      'Keys are loaded from ISSUER_KEYS_BUNDLE (ISSUER_KEY_SOURCE=env), so they cannot be generated here. Generate the key locally with the CLI';
    refuse(409, 'KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE', guidance);
    const { user } = await openKeys();
    await rotate(user);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The new key could not be generated.');
    expect(alert).toHaveTextContent(guidance);
    expect(keyRows()).toHaveLength(1);
    expect(generate()).toBeEnabled();
  });

  it.each([
    ['KEY_PASSPHRASE_NOT_CONFIGURED', 503, /not set up to create keys/],
    ['ISSUER_KEY_UNAVAILABLE', 503, /A signing key is not available on the server/],
    ['INTERNAL_ERROR', 500, /Something went wrong|went wrong/i],
  ])(
    '%s: a clear message with a reference, and the list is read again',
    async (code, status, message) => {
      refuse(status, code, 'ISSUER_KEY_PASSPHRASE must be set in backend/.env');
      const { user } = await openKeys();
      await rotate(user);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(message);
      expect(alert).not.toHaveTextContent('ISSUER_KEY_PASSPHRASE');
      expect(requests.filter((r) => r.path.endsWith('/signing-keys'))).toHaveLength(2);
    },
  );

  it('the next success takes the problem away', async () => {
    refuse(503, 'ISSUER_KEY_UNAVAILABLE');
    const { user } = await openKeys();
    await rotate(user);
    await screen.findByRole('alert');
    server.resetHandlers();
    await rotate(user);
    await screen.findByText('A new signing key is active.');
    expect(screen.queryByText(en.issuerKeys.problems.unavailable)).not.toBeInTheDocument();
  });

  it('no key yet: says so, and the confirmation fits', async () => {
    const { user } = await openKeys(BANK_ADMIN);
    expect(await screen.findByText(/has no signing key yet/)).toBeInTheDocument();
    await user.click(generate());
    expect(await screen.findByRole('alertdialog')).toHaveAccessibleDescription(
      'Your credentials and status answers will be signed with this key.',
    );
  });

  it('a list that cannot be loaded can be tried again; without it no rotation', async () => {
    server.use(
      http.get(
        `${API}/issuers/:id/signing-keys`,
        () => HttpResponse.json(errorBody('INTERNAL_ERROR', 'x'), { status: 500 }),
        { once: true },
      ),
    );
    const { user } = await openKeys();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The keys could not be loaded.');
    expect(generate()).toBeDisabled();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('kFirst00…AAAA')).toBeInTheDocument();
  });

  it('never shows key material, even if the server sent some', async () => {
    server.use(
      http.get(`${API}/issuers/:id/signing-keys`, () =>
        HttpResponse.json({
          issuerId: 'employer-a',
          jwksUri: 'https://issuer.example/k',
          metadataUri: 'https://issuer.example/m',
          keys: [
            { ...keyStore[0], d: 'PRIVATE-PART', n: 'MODULUS-PART', privateKeyPem: 'PEM-PART' },
          ],
        }),
      ),
    );
    const { queryClient } = await openKeys();
    await screen.findByText('kFirst00…AAAA');
    const everywhere =
      document.body.innerHTML +
      JSON.stringify(
        queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      );
    expect(everywhere).not.toMatch(/PRIVATE-PART|MODULUS-PART|PEM-PART/);
  });

  it('an unreadable date is shown as it is; Sinhala', async () => {
    keyStore[0]!.createdAt = 'soon';
    await openKeys();
    expect(await screen.findByText('soon')).toBeInTheDocument();
    await i18n.changeLanguage('si');
    expect(await screen.findByRole('button', { name: si.issuerKeys.generate })).toBeInTheDocument();
    expect(screen.getByText(si.issuerKeys.statuses.active)).toBeInTheDocument();
  });
});

describe('notifications (Decision 036)', () => {
  const card = async () =>
    (await screen.findByRole('heading', { name: 'Notifications' })).parentElement!.parentElement!;
  const asked = () => requests.filter((r) => r.path.endsWith('/notifications/stats'));
  /** Label → number, as shown. */
  const numbers = (inside: HTMLElement) =>
    Object.fromEntries(
      [...inside.querySelectorAll('dl > div')].map((row) => [
        row.querySelector('dt')!.textContent,
        row.querySelector('dd')!.textContent,
      ]),
    );

  it('only the two numbers of the own organisation, and that they reset', async () => {
    await openKeys();
    const inside = await card();
    await waitFor(() =>
      expect(numbers(inside)).toEqual({
        'Status changes published': '1,204',
        'Status changes not published': '0',
      }),
    );
    expect(inside).toHaveTextContent('They start again at zero when the server restarts.');
    expect(inside).not.toHaveTextContent(/deliver|connect|online|sent/i);
    // numbers only: no ids, links or actions
    expect(inside).not.toHaveTextContent(/[0-9a-f]{8}-/);
    expect(within(inside).queryAllByRole('link')).toHaveLength(0);
    expect(within(inside).queryAllByRole('button')).toHaveLength(0);
    expect(asked().map((r) => r.path)).toEqual(['/issuers/employer-a/notifications/stats']);
  });

  it('is read once per visit: no refetch when the window is focused', async () => {
    await openKeys();
    await screen.findByText('1,204');
    const keys = () => requests.filter((r) => r.path.endsWith('/signing-keys')).length;
    const before = keys();
    const later = Date.now() + 10 * 60_000; // everything is stale
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await waitFor(() => expect(keys()).toBe(before + 1)); // the keys are read again
    expect(asked()).toHaveLength(1);
    focusManager.setFocused(undefined);
    clock.mockRestore();
  });

  it('only known members are kept, whatever the server sends', async () => {
    server.use(
      http.get(`${API}/issuers/:id/notifications/stats`, () =>
        HttpResponse.json({
          ...notificationNumbers,
          lastCredentialId: 'SECRET-ID',
          deliveriesAttempted: 98765,
          connections: 54321,
        }),
      ),
    );
    const { queryClient } = await openKeys();
    await screen.findByText('1,204');
    const cache = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    );
    expect(cache + document.body.innerHTML).not.toMatch(
      /SECRET-ID|deliveriesAttempted|connections|98,?765|54,?321/,
    );
  });

  it('cannot be loaded: the keys stay, Try again', async () => {
    server.use(
      http.get(
        `${API}/issuers/:id/notifications/stats`,
        () => HttpResponse.json(errorBody('INTERNAL_ERROR', 'x'), { status: 500 }),
        { once: true },
      ),
    );
    const { user } = await openKeys();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The notification numbers could not be loaded.');
    expect(await screen.findByText('kFirst00…AAAA')).toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('1,204')).toBeInTheDocument();
  });

  it('Sinhala', async () => {
    await openKeys();
    await i18n.changeLanguage('si');
    expect(await screen.findByText(si.notifications.note)).toBeInTheDocument();
    expect(await screen.findByText(si.notifications.counts.publishFailures)).toBeInTheDocument();
  });
});

describe('staff', () => {
  const row = (email: string) =>
    screen.getByRole('row', { name: new RegExp(email.replace('.', '\\.')) });
  const open = async () => {
    const view = renderApp('/staff', { signedInAs: ADMIN });
    await screen.findByText(OFFICER.email);
    return view;
  };

  it('name, email, role, account and last sign-in of the own organisation; nothing to change', async () => {
    await open();
    expect(row(ADMIN.email)).toHaveTextContent('(you)');
    expect(row(ADMIN.email)).toHaveTextContent('Administrator');
    expect(row(OFFICER.email)).toHaveTextContent(en.roles.officer);
    expect(row(OFFICER.email)).toHaveTextContent('Active');
    expect(row(OFFICER.email)).toHaveTextContent(
      formatColomboDateTime('2026-11-30T03:15:00.000Z', 'en')!,
    );
    expect(row(OFFICER.email)).not.toHaveTextContent('(you)');
    expect(screen.queryByText(BANK_ADMIN.email)).not.toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Staff' });
    expect(within(table).queryAllByRole('button')).toHaveLength(0);
    expect(within(table).queryAllByRole('link')).toHaveLength(0);
  });

  it('locked (with the time in Colombo), disabled (even while locked), never signed in', async () => {
    const officer = staffStore.find((s) => s.id === OFFICER.id)!;
    officer.lockedUntil = '2026-12-01T09:30:00.000Z';
    officer.lastLoginAt = null;
    const { unmount } = await open();
    const time = formatColomboDateTime('2026-12-01T09:30:00.000Z', 'en')!;
    expect(row(OFFICER.email)).toHaveTextContent(`Locked until ${time}`);
    expect(time).toContain('3:00'); // 15:00 in Colombo
    expect(row(OFFICER.email)).toHaveTextContent('Never signed in');
    unmount();
    officer.isActive = false;
    await open();
    expect(row(OFFICER.email)).toHaveTextContent('Disabled');
    expect(row(OFFICER.email)).not.toHaveTextContent('Locked');
  });

  it('an unreadable time is shown as it is', async () => {
    staffStore.find((s) => s.id === OFFICER.id)!.lastLoginAt = 'long ago';
    await open();
    expect(row(OFFICER.email)).toHaveTextContent('long ago');
  });

  it('a list that cannot be loaded can be tried again', async () => {
    server.use(
      http.get(
        `${API}/staff`,
        () => HttpResponse.json(errorBody('INTERNAL_ERROR', 'x'), { status: 500 }),
        {
          once: true,
        },
      ),
    );
    const { user } = renderApp('/staff', { signedInAs: ADMIN });
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(OFFICER.email)).toBeInTheDocument();
  });

  it('a problem without a reference', async () => {
    server.use(http.get(`${API}/staff`, () => HttpResponse.error()));
    renderApp('/staff', { signedInAs: ADMIN });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The staff list could not be loaded.',
    );
  });
});
