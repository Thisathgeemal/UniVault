import { ErrorFallback, FullPageSpinner } from '@univault/portal-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation } from 'react-router';
import { usePortalAuth } from './auth-context.js';
import { loginPathFor } from './return-to.js';

/**
 * Renders `children` only with a session. Waits for the session to be restored (and offers a retry when the
 * server cannot be reached) and sends a signed-out user to /login?returnTo=<this page>: the ONE redirect.
 * With `signedOutHome` (e.g. "/welcome"), a signed-out visit to the portal's address itself ("/", no deep
 * link) opens that public front page instead; after a sign-out it is still the login page.
 */
export function RequireAuth({
  children,
  signedOutHome,
}: {
  children: ReactNode;
  signedOutHome?: string | undefined;
}) {
  const { t } = useTranslation();
  const auth = usePortalAuth();
  const location = useLocation();

  if (auth.status === 'restoring') return <FullPageSpinner label={t('common.loading')} />;
  if (auth.status === 'restoreFailed') {
    return (
      <ErrorFallback
        title={t('errors.restoreFailed.title')}
        message={t('errors.restoreFailed.message')}
        retryLabel={t('common.tryAgain')}
        onRetry={auth.retryRestore}
      />
    );
  }
  if (!auth.user) {
    // After a logout: plain /login. Otherwise (never signed in, session expired): come back here
    const to =
      auth.notice === 'signedOut'
        ? '/login'
        : signedOutHome && loginPathFor(location) === '/login' && location.pathname === '/'
          ? signedOutHome
          : loginPathFor(location);
    return <Navigate to={to} replace />;
  }
  return children;
}
