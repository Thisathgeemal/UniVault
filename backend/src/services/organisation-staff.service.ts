/** The staff of one organisation who use one portal, for that portal's administrators (read-only). */
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type { Portal } from '../auth/tokens.js';
import type { Db } from '../db/client.js';
import { organisationStaff } from '../db/schema.js';

/**
 * `organisationId` comes from the session, never from the request: no other organisation's staff.
 * Only staff with a role for THIS portal, with that role: what somebody may do in the other portal
 * is not shown.
 */
export async function listPortalStaff(db: Db, organisationId: string, portal: Portal, at: Date) {
  const role = portal === 'issuer' ? organisationStaff.issuerRole : organisationStaff.verifierRole;
  const staff = await db
    .select({
      id: organisationStaff.id,
      email: organisationStaff.email,
      displayName: organisationStaff.displayName,
      role,
      isActive: organisationStaff.isActive,
      lastLoginAt: organisationStaff.lastLoginAt,
      lockedUntil: organisationStaff.lockedUntil,
    })
    .from(organisationStaff)
    .where(and(eq(organisationStaff.organisationId, organisationId), isNotNull(role)))
    .orderBy(asc(organisationStaff.email));
  // a lockout that has ended is none; the number of failed attempts is nobody's business
  return staff.map((s) => ({
    ...s,
    lockedUntil: s.lockedUntil && s.lockedUntil > at ? s.lockedUntil : null,
  }));
}
