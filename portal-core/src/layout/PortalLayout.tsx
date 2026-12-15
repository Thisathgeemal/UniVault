/**
 * Layout route for everything except /login: a session is required (RequireAuth), then the page is framed
 * with the shared AppShell. The sidebar is built from the portal's routes, the same list the guards use.
 */
import {
  AppShell,
  type RoleTag,
  type ShellAppearance,
  type SidebarBadge,
} from '@univault/portal-ui';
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
  /**
   * The portal's menu counts, by route id (e.g. new flags to review). A HOOK, called once per render of the frame
   * (inside the session and the query client): give the same function every time.
   */
  useSidebarBadges?: () => Readonly<Record<string, SidebarBadge | undefined>>;
  /**
   * The frame's look: `brand` (navy top bar with the language switcher, the default) or
   * `workspace` (full-height navy sidebar, white top bar; the language is in the settings page).
   */
  appearance?: ShellAppearance;
  /** The profile and settings page (e.g. "/settings"): linked from the account in the frame. */
  settingsPath?: string;
  /** A public front page (e.g. "/welcome") for a signed-out visit to "/" (see RequireAuth). */
  signedOutHome?: string;
}

const noBadges = (): Readonly<Record<string, SidebarBadge | undefined>> => ({});

export function PortalLayout(props: PortalLayoutProps) {
  const { user } = usePortalAuth();
  return (
    <RequireAuth signedOutHome={props.signedOutHome}>
      {user ? <Frame {...props} user={user} /> : null}
    </RequireAuth>
  );
}

function Frame({
  routes,
  roleTagIcon,
  useSidebarBadges = noBadges,
  appearance = 'brand',
  settingsPath,
  user,
}: PortalLayoutProps & { user: StaffUser }) {
  const { t } = useTranslation();
  const badges = useSidebarBadges();
  const auth = usePortalAuth();
  const location = useLocation();
  return (
    <AppShell
      appearance={appearance}
      {...(settingsPath ? { account: { href: settingsPath, label: t('header.account') } } : {})}
      header={{
        appName: t('app.brand'),
        roleTag: { label: t('app.roleTag'), icon: roleTagIcon },
        orgName: auth.config.organisationName(user),
        userName: user.displayName,
        roleLabel: t(`roles.${user.role}`),
        logoutLabel: t('header.signOut'),
        onLogout: () => void auth.signOut(),
        logoutPending: auth.signingOut,
        ...(appearance === 'brand' ? { languageSwitcher: <LanguageSwitcher onBrand /> } : {}),
      }}
      sidebar={{
        items: routes.map((route) => ({
          id: route.id,
          href: route.path,
          label: t(route.labelKey),
          icon: route.icon,
          roles: route.roles,
          ...(badges[route.id] ? { badge: badges[route.id]! } : {}),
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
