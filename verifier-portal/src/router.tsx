/**
 * Route tree (React Router data router, so every route has an error boundary):
 *
 *   /login                  public (signed in → returnTo or the dashboard)
 *   /welcome                public front page (a signed-out visit to "/" lands here)
 *   /get-started            public access request (the front page's "Sign up"; sends nothing)
 *   <PortalLayout>          everything else: session required
 *     APP_ROUTES            each wrapped in RequireRole with the route's roles
 *     /sessions/:sessionId  a verification's live screen (below Active verifications; not in the menu)
 *     /sessions/:sessionId/result  the result of a checked verification (verified or rejected)
 *     /history/:sessionId   a finished verification (below Verification history; not in the menu)
 *     *                     404
 */
import {
  NotFoundPage,
  PortalLayout,
  PortalRoot,
  RequireRole,
  RouteErrorPage,
  SettingsPage,
  StaffPage,
} from '@univault/portal-core';
import { ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import { ActiveSessionsPage } from './pages/ActiveSessionsPage.js';
import { DashboardPage } from './pages/DashboardPage.js';
import { FlaggedPage } from './pages/FlaggedPage.js';
import { useFlaggedBadge } from './flagged/use-flagged-badge.js';
import { HistoryDetailPage } from './pages/HistoryDetailPage.js';
import { HistoryPage } from './pages/HistoryPage.js';
import { LiveSessionPage } from './pages/LiveSessionPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { GetStartedPage } from './pages/landing/GetStartedPage.js';
import { LandingPage } from './pages/landing/LandingPage.js';
import { ProfilePage } from './pages/ProfilePage.js';
import { ResultPage } from './pages/ResultPage.js';
import { TemplatesPage } from './pages/TemplatesPage.js';
import { VerifyPage } from './pages/VerifyPage.js';
import { PORTAL } from './portal.js';
import { APP_ROUTES, EVERYONE, type RouteId } from './routes/app-routes.js';

/** The page of every menu route (the type makes sure that none is missing). */
const PAGES: Record<RouteId, ReactNode> = {
  dashboard: <DashboardPage />,
  newVerification: <VerifyPage />,
  activeVerifications: <ActiveSessionsPage />,
  verificationHistory: <HistoryPage />,
  flaggedActivity: <FlaggedPage />,
  requestTemplates: <TemplatesPage />,
  profile: <ProfilePage />,
  staff: <StaffPage />,
  settings: <SettingsPage />,
};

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
              roleTagIcon={ShieldCheck}
              useSidebarBadges={useFlaggedBadge}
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
              path: '/sessions/:sessionId',
              element: (
                <RequireRole roles={EVERYONE}>
                  <LiveSessionPage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            {
              path: '/sessions/:sessionId/result',
              element: (
                <RequireRole roles={EVERYONE}>
                  <ResultPage />
                </RequireRole>
              ),
              errorElement: <RouteErrorPage />,
            },
            {
              path: '/history/:sessionId',
              element: (
                <RequireRole roles={EVERYONE}>
                  <HistoryDetailPage />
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
