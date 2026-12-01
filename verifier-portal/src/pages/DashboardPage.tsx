import { PageHeader } from '@univault/portal-core';
import { ComingSoon } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../portal.js';

/** Dashboard (/): the organisation for now; the figures come with the verifications. */
export function DashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  return (
    <>
      <PageHeader title={user?.organisation.name ?? t('nav.dashboard')} />
      <ComingSoon
        badge={t('comingSoon.badge')}
        title={t('comingSoon.dashboard.title')}
        description={t('comingSoon.dashboard.description')}
      />
    </>
  );
}
