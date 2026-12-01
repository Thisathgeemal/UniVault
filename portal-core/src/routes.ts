import type { LucideIcon } from 'lucide-react';
import type { Role } from './portal.js';

/**
 * A protected page of a portal. A portal has ONE list of them, used by the router (a RequireRole guard per
 * route) and by the sidebar (filtered by the same roles), so the menu and the guards cannot disagree.
 */
export interface PortalRoute {
  id: string;
  path: string;
  /** i18n key of the menu label. */
  labelKey: string;
  icon: LucideIcon;
  /** Roles allowed to open the page and see it in the menu. */
  roles: readonly Role[];
}

export const canAccess = (route: Pick<PortalRoute, 'roles'>, role: Role | undefined): boolean =>
  role !== undefined && route.roles.includes(role);
