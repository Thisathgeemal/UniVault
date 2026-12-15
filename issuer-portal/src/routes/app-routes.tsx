/**
 * The protected pages: ONE list used by both the router (with a RequireRole guard per route)
 * and the sidebar (filtered by the same roles), so the menu and the guards cannot disagree.
 */
import {
  FileBadge,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Settings,
  UserCog,
  Users,
} from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { canAccess, type PortalRoute, type Role } from '@univault/portal-core';

/** The shared route, with this portal's own label keys. */
export interface AppRoute extends PortalRoute {
  labelKey: ParseKeys;
}

const EVERYONE: readonly Role[] = ['admin', 'officer'];
const ADMIN_ONLY: readonly Role[] = ['admin'];

export const APP_ROUTES: readonly AppRoute[] = [
  { id: 'dashboard', path: '/', labelKey: 'nav.dashboard', icon: LayoutDashboard, roles: EVERYONE },
  {
    id: 'holders',
    path: '/holders',
    labelKey: 'nav.holders',
    icon: Users,
    roles: EVERYONE,
  },
  {
    id: 'credentials',
    path: '/credentials',
    labelKey: 'nav.credentials',
    icon: FileBadge,
    roles: EVERYONE,
  },
  {
    // lost-device recovery cases (Decisions 085–087, 091): officers open, administrators approve
    id: 'recovery-cases',
    path: '/recovery-cases',
    labelKey: 'nav.recoveryCases',
    icon: LifeBuoy,
    roles: EVERYONE,
  },
  {
    id: 'issuer-keys',
    path: '/issuer-keys',
    labelKey: 'nav.issuerKeys',
    icon: KeyRound,
    roles: ADMIN_ONLY,
  },
  {
    id: 'staff',
    path: '/staff',
    labelKey: 'nav.staff',
    icon: UserCog,
    roles: ADMIN_ONLY,
  },
  {
    // the signed-in person's profile and the language preference (also the account link)
    id: 'settings',
    path: '/settings',
    labelKey: 'nav.settings',
    icon: Settings,
    roles: EVERYONE,
  },
];

export { canAccess };
