import { PageHeader } from '@univault/portal-core';
import { buttonVariants, ComingSoon } from '@univault/portal-ui';
import { ScanSearch } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useAuth } from '../portal.js';

/**
 * Dashboard (/): a greeting, the organisation and the page's one primary action (New verification);
 * the figures come with the verifications ("Coming soon").
 */
export function DashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const firstName = user?.displayName.trim().split(/\s+/)[0];
  return (
    <>
      <PageHeader
        title={user?.organisation.name ?? t('nav.dashboard')}
        {...(firstName ? { eyebrow: t('dashboard.welcome', { name: firstName }) } : {})}
        actions={
          <Link to="/verify" className={buttonVariants({ variant: 'primary' })}>
            <ScanSearch aria-hidden="true" className="h-4 w-4" />
            {t('nav.newVerification')}
          </Link>
        }
      />
      <ComingSoon
        badge={t('comingSoon.badge')}
        title={t('comingSoon.dashboard.title')}
        description={t('comingSoon.dashboard.description')}
      />
    </>
  );
}
