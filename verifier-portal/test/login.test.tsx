/** Sign-in to the verifier portal, the protected redirect and the session (the shared pages are tested in portal-core). */
import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { SESSION_TOKEN_KEY } from '../src/portal.js';
import {
  ADMIN,
  API,
  errorBody,
  GOOD_PASSWORD,
  ISSUER_ONLY_EMAIL,
  issuerToken,
  requests,
  server,
} from './mock-backend.js';
import { renderApp, signIn } from './render-app.js';

describe('sign-in', () => {
  it('says which portal it is, sends portal "verifier" and lands on the dashboard', async () => {
    const { user, location } = renderApp('/login');
    expect(await screen.findByText('UniVault Verifier Portal')).toBeInTheDocument();
    expect(
      screen.getByText('For staff of organisations that check credentials.'),
    ).toBeInTheDocument();
    expect(document.title).toBe('Sign in – UniVault Verifier Portal');
    await signIn(user, ADMIN.email);
    expect(
      await screen.findByRole('heading', { level: 1, name: ADMIN.organisation.name }),
    ).toBeInTheDocument();
    expect(location()).toBe('/');
    expect(requests[0]).toEqual({
      method: 'POST',
      path: '/auth/login',
      authorization: null,
      body: { email: ADMIN.email, password: GOOD_PASSWORD, portal: 'verifier' },
    });
    expect(screen.getByTestId('header-org')).toHaveTextContent(ADMIN.organisation.name);
    expect(screen.getAllByText('Administrator')).toHaveLength(1); // the top bar only
  });

  it.each([
    ['a wrong password', ADMIN.email, 'wrong-password'],
    ['staff without a role in this portal', ISSUER_ONLY_EMAIL, GOOD_PASSWORD],
    ['an unknown address', 'nobody@nowhere.example', GOOD_PASSWORD],
  ])('%s: the same message', async (_label, email, password) => {
    const { user, location } = renderApp('/login');
    await signIn(user, email, password);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^The email address or password is not correct.$/,
    );
    expect(location()).toBe('/login');
    expect(window.sessionStorage.length).toBe(0);
  });

  it('a locked account shows until when', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(
          errorBody('ACCOUNT_LOCKED', 'x', { lockedUntil: '2026-11-24T10:00:00.000Z' }),
          { status: 423 },
        ),
      ),
    );
    const { user } = renderApp('/login');
    await signIn(user, ADMIN.email);
    expect(await screen.findByRole('alert')).toHaveTextContent(/3:30\s?pm \(Sri Lanka time\)/i);
  });
});

describe('session', () => {
  it('a protected page asks for a sign-in and comes back', async () => {
    const { user, location } = renderApp('/profile');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(location()).toBe('/login?returnTo=%2Fprofile');
    await signIn(user, ADMIN.email);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Organisation profile' }),
    ).toBeInTheDocument();
    expect(location()).toBe('/profile');
  });

  it('the token is in sessionStorage under this portal’s own key, never in localStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { user } = renderApp('/login');
    await signIn(user, ADMIN.email);
    await screen.findByRole('heading', { level: 1 });
    expect(SESSION_TOKEN_KEY).toBe('univault.verifier-portal.token');
    expect(Object.keys(window.sessionStorage)).toEqual([SESSION_TOKEN_KEY]);
    for (const [i, storage] of setItem.mock.contexts.entries()) {
      expect(storage === window.localStorage ? setItem.mock.calls[i]![0] : null).toBeNull();
    }
    vi.restoreAllMocks();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
  });

  it('a token of the issuer portal is not accepted', async () => {
    const { location } = renderApp('/staff', { token: issuerToken() });
    expect(
      await screen.findByText('Your session has expired, please sign in again.'),
    ).toBeInTheDocument();
    expect(location()).toBe('/login?returnTo=%2Fstaff');
    expect(window.sessionStorage.length).toBe(0);
    expect(requests.map((r) => r.path)).toEqual(['/auth/me']);
  });
});
