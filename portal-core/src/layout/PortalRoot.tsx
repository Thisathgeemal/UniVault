import { ToastProvider } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { Outlet } from 'react-router';
import { PortalProvider } from '../auth/PortalProvider.js';
import type { PortalConfig, StaffUser } from '../portal.js';

/**
 * Root route: the session provider lives inside the router so pages can use both; toasts
 * (e.g. "holder registered") survive navigating to the next page.
 */
export function PortalRoot<S extends StaffUser>({ config }: { config: PortalConfig<S> }) {
  const { t } = useTranslation();
  return (
    <PortalProvider config={config}>
      <ToastProvider closeLabel={t('common.close')}>
        <Outlet />
      </ToastProvider>
    </PortalProvider>
  );
}
