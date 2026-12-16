/**
 * The pages before sign-in (landing work): a signed-out visit to "/" goes to the portal's signed-out home, a deep
 * link still goes to the login page with returnTo, and the login page's optional aside and home link.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { Home, ShieldCheck } from 'lucide-react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createQueryClient,
  LoginPage,
  PageHeader,
  PortalLayout,
  PortalRoot,
  roleSchema,
  type PortalConfig,
  type PortalRoute,
} from '../src/index.js';
import { API } from './mock-backend.js';

const staffSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: roleSchema('issuer'),
  organisation: z.object({ id: z.string(), name: z.string() }),
});
const config: PortalConfig<z.infer<typeof staffSchema>> = {
  portal: 'issuer',
  apiBaseUrl: API,
  storageKey: 'test.landing.token',
  staffSchema,
  organisationName: (user) => user.organisation.name,
};
const ROUTES: PortalRoute[] = [
  { id: 'home', path: '/', labelKey: 'nav.home', icon: Home, roles: ['admin', 'officer'] },
  { id: 'other', path: '/other', labelKey: 'nav.home', icon: Home, roles: ['admin', 'officer'] },
];

function renderAt(path: string, { aside = false }: { aside?: boolean } = {}) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  const router = createMemoryRouter(
    [
      {
        element: <PortalRoot config={config} />,
        children: [
          { path: '/welcome', element: <PageHeader title="Welcome page" /> },
          {
            path: '/login',
            element: (
              <LoginPage
                title="Sign in here"
                subtitle="For tests."
                tag={{ icon: ShieldCheck, label: 'A portal' }}
                homeLink={{ href: '/welcome', label: 'Back to the start' }}
                {...(aside ? { aside: <p>About this portal</p> } : {})}
              />
            ),
          },
          {
            element: (
              <PortalLayout routes={ROUTES} roleTagIcon={ShieldCheck} signedOutHome="/welcome" />
            ),
            children: [
              { path: '/', element: <PageHeader title="Home" /> },
              { path: '/other', element: <PageHeader title="Other" /> },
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
  return router;
}

describe('before sign-in', () => {
  it('a signed-out visit to the portal’s address shows the signed-out home', async () => {
    const router = renderAt('/');
    expect(await screen.findByRole('heading', { name: 'Welcome page' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/welcome');
  });

  it('a deep link still goes to the login page, which links home and may have an aside', async () => {
    const router = renderAt('/other', { aside: true });
    expect(await screen.findByRole('heading', { name: 'Sign in here' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(screen.getByRole('link', { name: 'Back to the start' })).toHaveAttribute(
      'href',
      '/welcome',
    );
    expect(screen.getByTestId('login-aside')).toHaveTextContent('About this portal');
  });

  it('the login page without an aside has none', async () => {
    renderAt('/login');
    expect(await screen.findByRole('heading', { name: 'Sign in here' })).toBeInTheDocument();
    expect(screen.queryByTestId('login-aside')).not.toBeInTheDocument();
  });
});
