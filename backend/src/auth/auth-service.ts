/**
 * Staff login for the issuer portal and the verifier portal (Decisions 009 and 037).
 *
 * Security measures:
 * - Same error ("Invalid email or password") for an unknown email, a wrong
 *   password, a disabled account and an account without access to the portal
 *   (no role for it, or an organisation without the capability). A password hash
 *   is always checked, so the response does not reveal which accounts exist.
 * - After LOGIN_MAX_FAILED_ATTEMPTS consecutive failures the account is
 *   locked for LOGIN_LOCKOUT_MINUTES (stored in the database), for both portals.
 *   Every refusal counts, whatever its cause: otherwise the lockout would tell
 *   whether the password was right.
 * - Successful login resets the failure count and records last_login_at.
 */
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { organisations, organisationStaff, type Organisation } from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import type { Portal, TokenService } from './tokens.js';

export type IssuerRole = 'issuer_admin' | 'issuer_officer';
export type VerifierRole = 'verifier_admin' | 'verifier_officer';
export type Capability = 'issues' | 'verifies';
/** The portal languages (Decision 094; the CHECK of migration 0033). */
export const STAFF_LANGUAGES = ['en', 'si'] as const;
export type StaffLanguage = (typeof STAFF_LANGUAGES)[number];

export interface OrganisationProfile {
  id: string;
  name: string;
  capabilities: Capability[];
}

/** A staff member acting for an issuer: what the issuer services need. */
export interface StaffProfile {
  id: string;
  email: string;
  displayName: string;
  role: IssuerRole;
  issuer: { id: string; name: string; type: 'employer' | 'bank' };
}

/** Signed in to the issuer portal. `issuer` is the organisation, with the type of its credentials. */
export interface IssuerSession extends StaffProfile {
  portal: 'issuer';
  organisation: OrganisationProfile;
  /** The language the staff member chose in a portal (null = never chose); the portal applies it at sign-in. */
  preferredLanguage: StaffLanguage | null;
}

/** Signed in to the verifier portal. It has no `issuer`, so no issuer service accepts it. */
export interface VerifierSession {
  id: string;
  email: string;
  displayName: string;
  portal: 'verifier';
  role: VerifierRole;
  organisation: OrganisationProfile;
  preferredLanguage: StaffLanguage | null;
}

export type StaffSession = IssuerSession | VerifierSession;

export interface LoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  staff: StaffSession;
}

export interface AuthService {
  login(email: string, password: string, portal: Portal): Promise<LoginResult>;
  /**
   * An active staff member who may use the portal (role AND capability) for an authenticated
   * request, or null.
   */
  findActiveStaff(staffId: string, portal: Portal): Promise<StaffSession | null>;
  /** Saves the staff member's portal language (Decision 094) and returns the session with it. */
  setPreferredLanguage(
    staffId: string,
    portal: Portal,
    language: StaffLanguage,
  ): Promise<StaffSession | null>;
}

export const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');

const capabilitiesOf = (organisation: Organisation): Capability[] => [
  ...(organisation.canIssue ? (['issues'] as const) : []),
  ...(organisation.canVerify ? (['verifies'] as const) : []),
];

interface StaffRow {
  staff: typeof organisationStaff.$inferSelect;
  organisation: Organisation;
}

/** THE rule of who may use a portal: active, with a role for it, in an organisation that may. */
function sessionFor({ staff, organisation }: StaffRow, portal: Portal): StaffSession | null {
  if (!staff.isActive) return null;
  const person = {
    id: staff.id,
    email: staff.email,
    displayName: staff.displayName,
    preferredLanguage: staff.preferredLanguage ?? null,
  };
  const { id, name, issuerType } = organisation;
  const profile = { id, name, capabilities: capabilitiesOf(organisation) };
  if (portal === 'verifier') {
    if (!staff.verifierRole || !organisation.canVerify) return null;
    return { ...person, portal, role: staff.verifierRole, organisation: profile };
  }
  // issuerType is set exactly when canIssue (a CHECK of migration 0013)
  if (!staff.issuerRole || !issuerType) return null;
  return {
    ...person,
    portal,
    role: staff.issuerRole,
    organisation: profile,
    issuer: { id, name, type: issuerType },
  };
}

export function createAuthService(
  db: Db,
  tokens: TokenService,
  options: { maxFailedAttempts: number; lockoutMinutes: number },
): AuthService {
  // Compared against when the email is unknown, so timing does not reveal account existence
  const dummyHash = hashPassword('dummy-password-for-timing');

  const staffWithOrganisation = () =>
    db
      .select({ staff: organisationStaff, organisation: organisations })
      .from(organisationStaff)
      .innerJoin(organisations, eq(organisations.id, organisationStaff.organisationId));

  return {
    async login(email, password, portal) {
      const [row] = await staffWithOrganisation().where(
        sql`lower(${organisationStaff.email}) = lower(${email.trim()})`,
      );

      if (!row) {
        await verifyPassword(password, await dummyHash);
        throw invalidCredentials();
      }
      const { staff } = row;
      if (staff.lockedUntil && staff.lockedUntil.getTime() > Date.now()) {
        throw new AppError(
          423,
          'ACCOUNT_LOCKED',
          'Too many failed login attempts. Try again later.',
          { lockedUntil: staff.lockedUntil.toISOString() },
        );
      }

      const passwordOk = await verifyPassword(password, staff.passwordHash);
      const session = sessionFor(row, portal);
      if (!passwordOk || !session) {
        // Count the failure; lock the account when the limit is reached
        const failures = staff.failedLoginAttempts + 1;
        const lock = failures >= options.maxFailedAttempts;
        await db
          .update(organisationStaff)
          .set({
            failedLoginAttempts: lock ? 0 : failures,
            lockedUntil: lock ? new Date(Date.now() + options.lockoutMinutes * 60_000) : null,
          })
          .where(eq(organisationStaff.id, staff.id));
        throw invalidCredentials();
      }

      await db
        .update(organisationStaff)
        .set({ failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() })
        .where(eq(organisationStaff.id, staff.id));

      const { token, expiresIn } = await tokens.issue({
        staffId: staff.id,
        organisationId: session.organisation.id,
        portal,
        role: session.role,
      });
      return { accessToken: token, tokenType: 'Bearer', expiresIn, staff: session };
    },

    async findActiveStaff(staffId, portal) {
      const [row] = await staffWithOrganisation().where(eq(organisationStaff.id, staffId));
      return row ? sessionFor(row, portal) : null;
    },

    async setPreferredLanguage(staffId, portal, language) {
      await db
        .update(organisationStaff)
        .set({ preferredLanguage: language, updatedAt: new Date() })
        .where(eq(organisationStaff.id, staffId));
      const [row] = await staffWithOrganisation().where(eq(organisationStaff.id, staffId));
      return row ? sessionFor(row, portal) : null;
    },
  };
}
