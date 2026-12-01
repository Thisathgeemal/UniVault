/**
 * Route tree (React Router data router, so every route has an error boundary):
 *
 *   /login                  public (signed in → returnTo or the dashboard)
 *   <ProtectedLayout>       everything else: session required
 *     APP_ROUTES            each wrapped in RequireRole with the route's roles
 *     /holders/new          register a holder (the Holders route's roles)
 *     /holders/:holderId    one holder (the Holders route's roles)
 *     /holders/:holderId/edit  change a holder record (the Holders route's roles)
 *     /credentials/new      issue a credential (the Credentials route's roles)
 *     /credentials/:id      one credential; the success page after issuing (?issued=1)
 *     /credentials/:id/offer  the wallet offer (QR code) for a pending credential
 *     /credentials/:id/reissue  reissue / renew a credential (preview, then confirm)
 *     *                     404
 */
import type { ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import { RequireRole } from './auth/RequireRole.js';
import { ProtectedLayout } from './layout/ProtectedLayout.js';
import { RootLayout } from './layout/RootLayout.js';
import { CredentialOfferPage } from './pages/credentials/CredentialOfferPage.js';
import { CredentialPage } from './pages/credentials/CredentialPage.js';
import { CredentialsPage } from './pages/credentials/CredentialsPage.js';
import { ReissueCredentialPage } from './pages/credentials/ReissueCredentialPage.js';
import { IssueCredentialPage } from './pages/credentials/IssueCredentialPage.js';
import { DashboardPage } from './pages/DashboardPage.js';
import { IssuerKeysPage } from './pages/IssuerKeysPage.js';
import { HolderDetailPage } from './pages/holders/HolderDetailPage.js';
import { HolderEditPage } from './pages/holders/HolderEditPage.js';
import { HolderRegisterPage } from './pages/holders/HolderRegisterPage.js';
import { HoldersListPage } from './pages/holders/HoldersListPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { StaffPage } from './pages/StaffPage.js';
import { NotFoundPage, RouteErrorPage } from './pages/StatusPages.js';
import { APP_ROUTES } from './routes/app-routes.js';

/** The page of every menu route (a test checks that none is missing). */
export const PAGES: Record<string, ReactNode> = {
  dashboard: <DashboardPage />,
  holders: <HoldersListPage />,
  credentials: <CredentialsPage />,
  'issuer-keys': <IssuerKeysPage />,
  staff: <StaffPage />,
};

const HOLDERS = APP_ROUTES.find((route) => route.id === 'holders')!;
const CREDENTIALS = APP_ROUTES.find((route) => route.id === 'credentials')!;

export function createRoutes(): RouteObject[] {
  return [
    {
      element: <RootLayout />,
      errorElement: <RouteErrorPage />,
      children: [
        { path: '/login', element: <LoginPage />, errorElement: <RouteErrorPage /> },
        {
          element: <ProtectedLayout />,
          children: [
            ...APP_ROUTES.map((route): RouteObject => ({
              path: route.path,
              element: <RequireRole roles={route.roles}>{PAGES[route.id]}</RequireRole>,
              errorElement: <RouteErrorPage />,
            })),
            {
              path: '/holders/new',
              element: (
                <RequireRole roles={HOLDERS.roles}>
                  <HolderRegisterPage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            {
              path: '/holders/:holderId',
              element: (
                <RequireRole roles={HOLDERS.roles}>
                  <HolderDetailPage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            {
              path: '/holders/:holderId/edit',
              element: (
                <RequireRole roles={HOLDERS.roles}>
                  <HolderEditPage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            {
              path: '/credentials/new',
              element: (
                <RequireRole roles={CREDENTIALS.roles}>
                  <IssueCredentialPage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            {
              path: '/credentials/:credentialId',
              element: (
                <RequireRole roles={CREDENTIALS.roles}>
                  <CredentialPage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            {
              path: '/credentials/:credentialId/offer',
              element: (
                <RequireRole roles={CREDENTIALS.roles}>
                  <CredentialOfferPage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            {
              path: '/credentials/:credentialId/reissue',
              element: (
                <RequireRole roles={CREDENTIALS.roles}>
                  <ReissueCredentialPage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            { path: '*', element: <NotFoundPage /> },
          ],
        },
      ],
    },
  ];
}
