/**
 * Route tree (React Router data router, so every route has an error boundary):
 *
 *   /login                  public (signed in → returnTo or the dashboard)
 *   /welcome                public front page (a signed-out visit to "/" lands here)
 *   /get-started            public access request (the front page's "Sign up"; sends nothing)
 *   <PortalLayout>       everything else: session required
 *     APP_ROUTES            each wrapped in RequireRole with the route's roles
 *     /holders/new          register a holder (the Holders route's roles)
 *     /holders/:holderId    one holder (the Holders route's roles)
 *     /holders/:holderId/edit  change a holder record (the Holders route's roles)
 *     /credentials/new      issue a credential (the Credentials route's roles)
 *     /credentials/:id      one credential; the success page after issuing (?issued=1)
 *     /credentials/:id/offer  the wallet offer (QR code) for a pending credential
 *     /credentials/:id/reissue  reissue / renew a credential (preview, then confirm)
 *     /recovery-cases/new   open a lost-device recovery case (the Recovery cases route's roles)
 *     /recovery-cases/:id   one recovery case: approve (admin, four-eyes), cancel, offers once
 *     *                     404
 */
import type { ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import {
  NotFoundPage,
  PortalLayout,
  PortalRoot,
  RequireRole,
  RouteErrorPage,
  SettingsPage,
  StaffPage,
} from '@univault/portal-core';
import { Certificate } from 'lucide-react';
import { CredentialOfferPage } from './pages/credentials/CredentialOfferPage.js';
import { CredentialPage } from './pages/credentials/CredentialPage.js';
import { CredentialsPage } from './pages/credentials/CredentialsPage.js';
import { ReissueCredentialPage } from './pages/credentials/ReissueCredentialPage.js';
import { IssueCredentialPage } from './pages/credentials/IssueCredentialPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { GetStartedPage } from './pages/landing/GetStartedPage.js';
import { LandingPage } from './pages/landing/LandingPage.js';
import { DashboardPage } from './pages/DashboardPage.js';
import { IssuerKeysPage } from './pages/IssuerKeysPage.js';
import { HolderDetailPage } from './pages/holders/HolderDetailPage.js';
import { HolderEditPage } from './pages/holders/HolderEditPage.js';
import { HolderRegisterPage } from './pages/holders/HolderRegisterPage.js';
import { HoldersListPage } from './pages/holders/HoldersListPage.js';
import { OpenRecoveryCasePage } from './pages/recovery/OpenRecoveryCasePage.js';
import { RecoveryCasePage } from './pages/recovery/RecoveryCasePage.js';
import { RecoveryCasesPage } from './pages/recovery/RecoveryCasesPage.js';
import { PORTAL } from './portal.js';
import { APP_ROUTES } from './routes/app-routes.js';

/** The page of every menu route (a test checks that none is missing). */
export const PAGES: Record<string, ReactNode> = {
  dashboard: <DashboardPage />,
  holders: <HoldersListPage />,
  credentials: <CredentialsPage />,
  'recovery-cases': <RecoveryCasesPage />,
  'issuer-keys': <IssuerKeysPage />,
  staff: <StaffPage />,
  settings: <SettingsPage />,
};

const HOLDERS = APP_ROUTES.find((route) => route.id === 'holders')!;
const CREDENTIALS = APP_ROUTES.find((route) => route.id === 'credentials')!;
const RECOVERY = APP_ROUTES.find((route) => route.id === 'recovery-cases')!;

export function createRoutes(): RouteObject[] {
  return [
    {
      element: <PortalRoot config={PORTAL} />,
      errorElement: <RouteErrorPage />,
      children: [
        { path: '/login', element: <LoginPage />, errorElement: <RouteErrorPage /> },
        // public: the front page and the access request (its "Sign up")
        { path: '/welcome', element: <LandingPage />, errorElement: <RouteErrorPage /> },
        { path: '/get-started', element: <GetStartedPage />, errorElement: <RouteErrorPage /> },
        {
          element: (
            <PortalLayout
              routes={APP_ROUTES}
              roleTagIcon={Certificate}
              appearance="workspace"
              settingsPath="/settings"
              signedOutHome="/welcome"
            />
          ),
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
            {
              path: '/recovery-cases/new',
              element: (
                <RequireRole roles={RECOVERY.roles}>
                  <OpenRecoveryCasePage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            {
              path: '/recovery-cases/:caseId',
              element: (
                <RequireRole roles={RECOVERY.roles}>
                  <RecoveryCasePage />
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
