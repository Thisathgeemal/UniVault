/**
 * The protected pages: ONE list used by both the router (with a RequireRole guard per route)
 * and the sidebar (filtered by the same roles), so the menu and the guards cannot disagree.
 */
import type { PortalRoute, Role } from '@univault/portal-core';
import type { ParseKeys } from 'i18next';
import {
  Activity,
  Building2,
  FileCheck2,
  Flag,
  History,
  LayoutDashboard,
  ScanSearch,
  Settings,
  UserCog,
} from 'lucide-react';

export type RouteId =
  | 'dashboard'
  | 'newVerification'
  | 'activeVerifications'
  | 'verificationHistory'
  | 'flaggedActivity'
  | 'requestTemplates'
  | 'profile'
  | 'staff'
  | 'settings';

/** The shared route, with this portal's own ids and label keys. */
export interface AppRoute extends PortalRoute {
  id: RouteId;
  labelKey: ParseKeys;
}

export const EVERYONE: readonly Role[] = ['admin', 'officer'];
const ADMIN_ONLY: readonly Role[] = ['admin'];

/** No path is a prefix of another one (the sidebar marks a path and everything below it). */
export const APP_ROUTES: readonly AppRoute[] = [
  { id: 'dashboard', path: '/', labelKey: 'nav.dashboard', icon: LayoutDashboard, roles: EVERYONE },
  {
    id: 'newVerification',
    path: '/verify',
    labelKey: 'nav.newVerification',
    icon: ScanSearch,
    roles: EVERYONE,
  },
  {
    id: 'activeVerifications',
    // its live screens are below it: /sessions/:sessionId (router.tsx; not a menu item)
    path: '/sessions',
    labelKey: 'nav.activeVerifications',
    icon: Activity,
    roles: EVERYONE,
  },
  {
    id: 'verificationHistory',
    // a finished verification's page is below it: /history/:sessionId (router.tsx; not a menu item)
    path: '/history',
    labelKey: 'nav.verificationHistory',
    icon: History,
    roles: EVERYONE,
  },
  {
    // Decision 089: both roles (an officer sees the flags of their own sessions); the menu shows the new ones' count
    id: 'flaggedActivity',
    path: '/flagged',
    labelKey: 'nav.flaggedActivity',
    icon: Flag,
    roles: EVERYONE,
  },
  {
    id: 'requestTemplates',
    path: '/templates',
    labelKey: 'nav.requestTemplates',
    icon: FileCheck2,
    roles: EVERYONE,
  },
  {
    id: 'profile',
    path: '/profile',
    labelKey: 'nav.profile',
    icon: Building2,
    roles: EVERYONE,
  },
  { id: 'staff', path: '/staff', labelKey: 'nav.staff', icon: UserCog, roles: ADMIN_ONLY },
  // the signed-in person's own profile and the language (also the account link in the frame)
  { id: 'settings', path: '/settings', labelKey: 'nav.settings', icon: Settings, roles: EVERYONE },
];
