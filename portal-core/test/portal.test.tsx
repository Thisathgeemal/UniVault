/**
 * The shared foundation as a portal uses it, for BOTH portals: sign-in, session (memory + sessionStorage only),
 * restore, the end of a session, returnTo, roles, layout, status pages, staff list, language.
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Home, ShieldCheck, UserCog } from 'lucide-react';
import { delay, http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  canAccess,
  createQueryClient,
  LoginPage,
  ME_QUERY_KEY,
  NotFoundPage,
  PageHeader,
  PortalLayout,
  PortalRoot,
  QueryProblem,
  RequireRole,
  roleSchema,
  RouteErrorPage,
  sharedSi,
  StaffPage,
  usePortalAuth,
  type Portal,
  type PortalConfig,
  type PortalRoute,
} from '../src/index.js';
import { API, errorBody, GOOD_PASSWORD, issued, requests, sent, server } from './mock-backend.js';

const PORTALS: Portal[] = ['issuer', 'verifier'];
const key = (portal: Portal) => `test.${portal}.token`;
const other = (portal: Portal): Portal => (portal === 'issuer' ? 'verifier' : 'issuer');

const staffSchema = (portal: Portal) =>
  z.object({
    id: z.string(),
    email: z.string(),
    displayName: z.string(),
    role: roleSchema(portal),
    organisation: z.object({ id: z.string(), name: z.string() }),
  });
const configOf = (portal: Portal): PortalConfig<z.infer<ReturnType<typeof staffSchema>>> => ({
  portal,
  apiBaseUrl: API,
  storageKey: key(portal),
  staffSchema: staffSchema(portal),
  organisationName: (user) => user.organisation.name,
});

const ROUTES: PortalRoute[] = [
  { id: 'home', path: '/', labelKey: 'nav.home', icon: Home, roles: ['admin', 'officer'] },
  { id: 'staff', path: '/staff', labelKey: 'nav.staff', icon: UserCog, roles: ['admin'] },
];

function HomePage() {
  const { user, config } = usePortalAuth();
  return <PageHeader title={`Home of ${user?.displayName} in ${config.portal}`} />;
}

function Broken(): never {
  throw new Error('secret internal detail');
}

const useStaffBadge = () => ({ staff: { count: 4, label: '4 to look at' }, home: undefined });

function renderPortal(
  portal: Portal,
  path = '/',
  token?: string,
  useSidebarBadges?: () => ReturnType<typeof useStaffBadge>,
) {
  if (token) window.sessionStorage.setItem(key(portal), token);
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  const router = createMemoryRouter(
    [
      {
        element: <PortalRoot config={configOf(portal)} />,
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
              <PortalLayout
                routes={ROUTES}
                roleTagIcon={ShieldCheck}
                {...(useSidebarBadges ? { useSidebarBadges } : {})}
              />
            ),
            children: [
              { path: '/', element: <HomePage /> },
              {
                path: '/staff',
                element: (
                  <RequireRole roles={['admin']}>
                    <StaffPage />
                  </RequireRole>
                ),
              },
              { path: '/broken', element: <Broken />, errorElement: <RouteErrorPage /> },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return {
    ...view,
    queryClient,
    user: userEvent.setup(),
    location: () => `${router.state.location.pathname}${router.state.location.search}`,
  };
}

async function signIn(
  user: ReturnType<typeof userEvent.setup>,
  email: string,
  password = GOOD_PASSWORD,
) {
  await user.type(await screen.findByLabelText('Email address'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

const EXPIRED = 'Your session has expired, please sign in again.';
const noCachedData = (queryClient: QueryClient) =>
  queryClient
    .getQueryCache()
    .getAll()
    .every((query) => query.state.data === undefined);

afterEach(() => vi.restoreAllMocks());

describe.each(PORTALS)('the %s portal', (portal) => {
  const admin = sent(portal, 'admin');
  const officer = sent(portal, 'officer');

  it('sends a visitor to /login and back; the login names this portal; the token is only in sessionStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { user, location } = renderPortal(portal, '/staff?x=1');
    expect(await screen.findByRole('heading', { name: 'Sign in here' })).toBeInTheDocument();
    expect(screen.getByText('A portal')).toBeInTheDocument();
    expect(screen.getByText('For tests.')).toBeInTheDocument();
    expect(document.title).toBe('Sign in here – UniVault Test portal');
    expect(location()).toBe('/login?returnTo=%2Fstaff%3Fx%3D1');
    await signIn(user, admin.email);
    expect(await screen.findByRole('heading', { level: 1, name: 'Staff' })).toBeInTheDocument();
    expect(location()).toBe('/staff?x=1');
    expect(requests[0]).toEqual({
      path: '/auth/login',
      authorization: null,
      body: { email: admin.email, password: GOOD_PASSWORD, portal },
    });
    const writes = setItem.mock.calls.map((args, i) => ({
      key: args[0],
      local: setItem.mock.contexts[i] === window.localStorage,
    }));
    expect(writes.filter((w) => w.key === key(portal))).toEqual([
      { key: key(portal), local: false },
    ]);
    expect(writes.filter((w) => w.local)).toEqual([]);
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(GOOD_PASSWORD);
  });

  it('restores a session, shows organisation, role tag and role, and signs out completely', async () => {
    const token = issued(admin);
    const { user, queryClient, location } = renderPortal(portal, '/', token);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: `Home of The ${portal} admin in ${portal}`,
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('header-org')).toHaveTextContent('Organisation A');
    expect(screen.getByTestId('role-tag')).toHaveTextContent('Test portal');
    expect(screen.getByText('Administrator')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in here' })).toBeInTheDocument();
    expect(location()).toBe('/login');
    expect(screen.queryByText(EXPIRED)).not.toBeInTheDocument();
    expect(requests).toContainEqual({
      path: '/auth/logout',
      authorization: `Bearer ${token}`,
      body: null,
    });
    expect(window.sessionStorage.length).toBe(0);
    expect(noCachedData(queryClient)).toBe(true);
  });

  it('menu counts from the portal’s hook, by route id; none without one', async () => {
    renderPortal(portal, '/', issued(admin), useStaffBadge);
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).getByRole('link', { name: 'Staff 4 to look at' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Home' })).toBeInTheDocument();
  });

  it('a token of the other portal is no session here, although /auth/me accepts it', async () => {
    const { queryClient, location } = renderPortal(
      portal,
      '/staff',
      issued(sent(other(portal), 'admin')),
    );
    expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
    expect(location()).toBe('/login?returnTo=%2Fstaff');
    expect(window.sessionStorage.length).toBe(0);
    expect(noCachedData(queryClient)).toBe(true);
    expect(requests.map((r) => r.path)).toEqual(['/auth/me']); // and nothing was asked with it
  });

  it('a login answered with a session of the other portal signs nobody in', async () => {
    server.use(
      http.post(`${API}/auth/login`, () => {
        const staff = sent(other(portal), 'admin');
        return HttpResponse.json({
          accessToken: issued(staff),
          tokenType: 'Bearer',
          expiresIn: 3600,
          staff,
        });
      }),
    );
    const { user, location } = renderPortal(portal, '/login');
    await signIn(user, admin.email);
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong.');
    expect(location()).toBe('/login');
    expect(window.sessionStorage.length).toBe(0);
  });

  it('the staff page lists the staff of this portal, with role, account and last sign-in', async () => {
    renderPortal(portal, '/staff', issued(admin));
    const table = await screen.findByRole('table', { name: 'Staff' });
    await within(table).findByText('Former member');
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(`The ${portal} admin(you)`);
    expect(rows[1]).toHaveTextContent('Administrator');
    expect(rows[1]).toHaveTextContent('Active');
    expect(rows[2]).toHaveTextContent('Officer');
    expect(rows[2]).toHaveTextContent(/Locked until .*3:30/);
    expect(rows[2]).toHaveTextContent('Never signed in');
    expect(rows[3]).toHaveTextContent('Disabled');
    expect(requests.at(-1)?.path).toBe(portal === 'issuer' ? '/staff' : '/verifier/staff');
  });

  it('an officer neither sees nor opens an admin page', async () => {
    const { location } = renderPortal(portal, '/staff', issued(officer));
    expect(await screen.findByRole('heading', { name: 'Not permitted' })).toBeInTheDocument();
    expect(location()).toBe('/staff');
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).getByRole('link', { name: 'Home' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Staff' })).not.toBeInTheDocument();
    expect(requests.map((r) => r.path)).toEqual(['/auth/me']);
  });
});

describe('the end of a session', () => {
  it.each(['TOKEN_EXPIRED', 'INVALID_TOKEN', 'UNAUTHENTICATED'])('a 401 %s', async (code) => {
    const { queryClient, location } = renderPortal(
      'verifier',
      '/staff',
      issued(sent('verifier', 'admin')),
    );
    await screen.findByRole('heading', { level: 1, name: 'Staff' });
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(errorBody(code, 'Over'), { status: 401 })),
    );
    await act(() => queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }));
    expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
    expect(location()).toBe('/login?returnTo=%2Fstaff');
    expect(window.sessionStorage.length).toBe(0);
    expect(noCachedData(queryClient)).toBe(true);
  });

  it("at the token's expiry time", async () => {
    renderPortal('issuer', '/', issued(sent('issuer', 'admin'), 1));
    await screen.findByRole('heading', { level: 1 });
    expect(await screen.findByText(EXPIRED, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('a 403 does not end it; without a readable exp there is no timer', async () => {
    window.sessionStorage.setItem(key('issuer'), 'opaque');
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json({ staff: sent('issuer', 'admin') })),
    );
    const { queryClient, location } = renderPortal('issuer', '/');
    await screen.findByRole('heading', { level: 1 });
    server.use(
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json(errorBody('FORBIDDEN', 'No'), { status: 403 }),
      ),
    );
    await act(() => queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));
    expect(location()).toBe('/');
    expect(window.sessionStorage.getItem(key('issuer'))).toBe('opaque');
  });

  it('a server that cannot be reached keeps it and offers a retry; sign-out works without one', async () => {
    const token = issued(sent('verifier', 'officer'));
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.error(), { once: true }));
    const { user, location } = renderPortal('verifier', '/', token);
    expect(
      await screen.findByRole('heading', { name: 'We could not load your session' }),
    ).toBeInTheDocument();
    expect(window.sessionStorage.getItem(key('verifier'))).toBe(token);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { level: 1, name: /^Home/ });
    server.use(http.post(`${API}/auth/logout`, () => HttpResponse.error()));
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(location()).toBe('/login'));
    expect(window.sessionStorage.length).toBe(0);
  });

  it('blocked storage: the session lives in memory', async () => {
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('blocked');
      });
    }
    const { user } = renderPortal('issuer', '/login');
    await signIn(user, 'admin@issuer.example');
    await screen.findByRole('heading', { level: 1, name: /^Home/ });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in here' })).toBeInTheDocument();
  });

  it('a provider is needed', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<HomePage />)).toThrow(/inside <PortalProvider>/);
  });
});

describe('the login page', () => {
  const fails = (status: number, body?: object) =>
    server.use(
      http.post(`${API}/auth/login`, () =>
        body ? HttpResponse.json(body, { status }) : new HttpResponse('x', { status }),
      ),
    );

  it.each([
    [
      'INVALID_CREDENTIALS',
      401,
      errorBody('INVALID_CREDENTIALS', 'x'),
      'The email address or password is not correct.',
    ],
    [
      'ACCOUNT_LOCKED',
      423,
      errorBody('ACCOUNT_LOCKED', 'x', { lockedUntil: '2026-11-24T10:00:00.000Z' }),
      /3:30\s?pm \(Sri Lanka time\)/i,
    ],
    [
      'ACCOUNT_LOCKED without a time',
      423,
      errorBody('ACCOUNT_LOCKED', 'x'),
      /locked after too many failed sign-in attempts. Try again later/,
    ],
    ['RATE_LIMITED', 429, errorBody('RATE_LIMITED', 'x'), /Too many sign-in attempts/],
    ['another 429', 429, errorBody('SLOW_DOWN', 'x'), /Too many sign-in attempts/],
    ['a 429 of a proxy', 429, undefined, /Too many sign-in attempts/],
    [
      'VALIDATION_ERROR',
      400,
      errorBody('VALIDATION_ERROR', 'x'),
      'Enter a valid email address and your password.',
    ],
    ['anything else', 500, errorBody('INTERNAL', 'x'), 'Reference: req-test-0001'],
    ['a proxy error page', 502, undefined, 'Something went wrong.'],
  ])('%s', async (_label, status, body, message) => {
    fails(status, body);
    const { user } = renderPortal('verifier', '/login');
    await signIn(user, 'admin@verifier.example');
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('no connection', async () => {
    server.use(http.post(`${API}/auth/login`, () => HttpResponse.error()));
    const { user } = renderPortal('verifier', '/login');
    await signIn(user, 'admin@verifier.example');
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the UniVault server.');
  });

  it('checks the fields before it asks, focuses the first wrong one, and shows the password on request', async () => {
    const { user } = renderPortal('verifier', '/login');
    const submit = await screen.findByRole('button', { name: 'Sign in' });
    await user.click(submit);
    expect(screen.getByLabelText('Email address')).toHaveFocus();
    expect(screen.getByText('Enter your email address.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Email address'), 'a@b.example');
    await user.click(submit);
    const password = screen.getByLabelText('Password');
    expect(password).toHaveFocus();
    expect(password).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(requests).toEqual([]);
  });

  it('sends once while pending', async () => {
    let calls = 0;
    server.use(
      http.post(`${API}/auth/login`, async () => {
        calls += 1;
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    const { user } = renderPortal('verifier', '/login');
    await signIn(user, 'admin@verifier.example');
    const button = await screen.findByRole('button', { name: 'Signing in…' });
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('Password'), '{Enter}');
    expect(calls).toBe(1);
  });

  it('a signed-in user is sent on; an unsafe returnTo leads to the dashboard', async () => {
    const { location } = renderPortal(
      'verifier',
      '/login?returnTo=https%3A%2F%2Fevil.example',
      issued(sent('verifier', 'admin')),
    );
    await waitFor(() => expect(location()).toBe('/'));
  });

  it('in Sinhala, with <html lang>, remembered', async () => {
    const { user } = renderPortal('verifier', '/login');
    await user.selectOptions(await screen.findByLabelText('Language'), 'si');
    expect(await screen.findByRole('button', { name: sharedSi.login.submit })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('si');
    expect({ ...window.localStorage }).toEqual({ 'univault.language': 'si' });
  });
});

describe('status pages and helpers', () => {
  it('an unknown path and a crashed page, inside the layout and without details', async () => {
    const first = renderPortal('issuer', '/nothing-here', issued(sent('issuer', 'admin')));
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the dashboard' })).toHaveAttribute(
      'href',
      '/',
    );
    first.unmount();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    renderPortal('issuer', '/broken', issued(sent('issuer', 'admin')));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This page could not be shown');
    expect(alert).not.toHaveTextContent('secret internal detail');
    // jsdom cannot reload: the button only has to be there
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
  });

  it('a 404 route error is "not found"', async () => {
    const router = createMemoryRouter(
      [{ path: '/', element: null, errorElement: <RouteErrorPage /> }],
      { initialEntries: ['/missing'] },
    );
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('a list that could not be loaded can be tried again', async () => {
    server.use(
      http.get(`${API}/verifier/staff`, () => HttpResponse.json({ staff: 'x' }), { once: true }),
    );
    renderPortal('verifier', '/staff', issued(sent('verifier', 'admin')));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The staff list could not be loaded.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Former member')).toBeInTheDocument();
  });

  it('QueryProblem shows the reference of an unexpected error', async () => {
    const { ApiError } = await import('../src/index.js');
    const error = new ApiError({ status: 500, code: 'X', message: 'x', requestId: 'req-9' });
    render(<QueryProblem title="Not loaded" error={error} onRetry={() => undefined} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Reference: req-9');
  });

  it('canAccess and roleSchema', () => {
    expect(canAccess(ROUTES[1]!, 'admin')).toBe(true);
    expect(canAccess(ROUTES[1]!, 'officer')).toBe(false);
    expect(canAccess(ROUTES[0]!, undefined)).toBe(false);
    expect(roleSchema('verifier').parse('verifier_admin')).toBe('admin');
    expect(roleSchema('verifier').parse('verifier_officer')).toBe('officer');
    for (const wrong of ['admin', 'issuer_admin', ''])
      expect(roleSchema('verifier').safeParse(wrong).success).toBe(false);
  });
});
