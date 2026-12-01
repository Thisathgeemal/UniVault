/**
 * Layout route for everything except /login: a session is required (RequireAuth), then the page is framed
 * with the shared AppShell. The sidebar is built from the portal's routes, the same list the guards use.
 */
import { AppShell, type RoleTag } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation } from 'react-router';
import { usePortalAuth } from '../auth/auth-context.js';
import { RequireAuth } from '../auth/RequireAuth.js';
import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { RouterLink } from '../components/RouterLink.js';
import type { StaffUser } from '../portal.js';
import type { PortalRoute } from '../routes.js';

export interface PortalLayoutProps {
  routes: readonly PortalRoute[];
  /** Icon of the role tag, the only visual difference between the portals (Decision 024). */
  roleTagIcon: RoleTag['icon'];
}

export function PortalLayout(props: PortalLayoutProps) {
  const { user } = usePortalAuth();
  return <RequireAuth>{user ? <Frame {...props} user={user} /> : null}</RequireAuth>;
}

function Frame({ routes, roleTagIcon, user }: PortalLayoutProps & { user: StaffUser }) {
  const { t } = useTranslation();
  const auth = usePortalAuth();
  const location = useLocation();
  return (
    <AppShell
      header={{
        appName: t('app.brand'),
        roleTag: { label: t('app.roleTag'), icon: roleTagIcon },
        orgName: auth.config.organisationName(user),
        userName: user.displayName,
        roleLabel: t(`roles.${user.role}`),
        logoutLabel: t('header.signOut'),
        onLogout: () => void auth.signOut(),
        logoutPending: auth.signingOut,
        languageSwitcher: <LanguageSwitcher onBrand />,
      }}
      sidebar={{
        items: routes.map((route) => ({
          id: route.id,
          href: route.path,
          label: t(route.labelKey),
          icon: route.icon,
          roles: route.roles,
        })),
        currentRole: user.role,
        activePath: location.pathname,
        label: t('nav.label'),
        linkComponent: RouterLink,
      }}
      labels={{
        skipToContent: t('header.skipToContent'),
        openMenu: t('header.openMenu'),
        closeMenu: t('header.closeMenu'),
      }}
    >
      <Outlet />
    </AppShell>
  );
}
