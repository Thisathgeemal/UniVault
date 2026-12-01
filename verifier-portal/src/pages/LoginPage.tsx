import { LoginPage as PortalLoginPage } from '@univault/portal-core';
import { ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Sign-in to this portal: the shared page with this portal's words. */
export function LoginPage() {
  const { t } = useTranslation();
  return (
    <PortalLoginPage
      title={t('login.title')}
      subtitle={t('login.subtitle')}
      tag={{ icon: ShieldCheck, label: t('app.name') }}
    />
  );
}
