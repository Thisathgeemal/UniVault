/**
 * How a verifier presents itself to holders, and whether UniVault has verified it (Decisions 037 and 039). One
 * profile per organisation that verifies; until somebody saves one, the organisation's name is used.
 *
 * THE re-verification rule: what UniVault vouched for is the name, the legal name and the website. A change of
 * one of them sets `unverified` in the same transaction; only an operator (npm run org:verify) sets `verified`.
 */
import { and, desc, eq } from 'drizzle-orm';
import type { VerifierSession } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import {
  organisations,
  organisationStaff,
  verifierProfileChangeEvents,
  verifierProfiles,
  verifierVerificationEvents,
} from '../db/schema.js';
import { verifierIdentifier } from '../lib/issuer-identifier.js';

/** The editable fields, with the names of the audit trail. */
export const PROFILE_FIELDS = {
  displayName: 'display_name',
  displayNameSi: 'display_name_si',
  legalName: 'legal_name',
  businessRegistrationNo: 'business_registration_no',
  website: 'website',
  privacyPolicyUrl: 'privacy_policy_url',
  purpose: 'purpose',
  contactEmail: 'contact_email',
} as const;
export type ProfileField = keyof typeof PROFILE_FIELDS;
const FIELDS = Object.keys(PROFILE_FIELDS) as ProfileField[];

/** A change of one of these takes the verification away. */
export const IDENTITY_FIELDS = [
  'displayName',
  'displayNameSi',
  'legalName',
  'website',
] as const satisfies readonly ProfileField[];

export interface VerifierProfileView {
  organisation: { id: string; name: string };
  verifierId: string;
  displayName: string;
  displayNameSi: string | null;
  legalName: string;
  businessRegistrationNo: string | null;
  /** https URL of the verifier's website, or null. */
  website: string | null;
  /** The host of `website`: what a holder is shown. */
  host: string | null;
  privacyPolicyUrl: string | null;
  purpose: string | null;
  contactEmail: string | null;
  verificationStatus: 'verified' | 'unverified';
  verifiedAt: Date | null;
  /** When it was last saved; null = never. */
  updatedAt: Date | null;
}

export type VerifierProfileChanges = {
  [F in ProfileField]?: string | null | undefined;
};

export type ProfileHistoryEntry =
  | { type: 'changed'; fields: ProfileField[]; staffName: string; at: Date }
  | { type: 'verified' | 'unverified'; at: Date };

const HISTORY_LIMIT = 50;
const fieldOf = (column: string) =>
  FIELDS.find((field) => PROFILE_FIELDS[field] === column) as ProfileField;

export type VerifierProfileService = ReturnType<typeof createVerifierProfileService>;

export function createVerifierProfileService(
  db: Db,
  options: { publicBaseUrl: string; now: () => Date },
) {
  type Reader = Pick<Db, 'select'>;
  const rowOf = async (reader: Reader, id: string) =>
    (
      await reader.select().from(verifierProfiles).where(eq(verifierProfiles.organisationId, id))
    )[0];

  const get = async (staff: VerifierSession): Promise<VerifierProfileView> => {
    const { id, name } = staff.organisation;
    const row = await rowOf(db, id);
    const website = row?.website ?? null;
    return {
      organisation: { id, name },
      verifierId: verifierIdentifier(options.publicBaseUrl, id),
      displayName: row?.displayName ?? name,
      displayNameSi: row?.displayNameSi ?? null,
      legalName: row?.legalName ?? name,
      businessRegistrationNo: row?.businessRegistrationNo ?? null,
      website,
      host: website === null ? null : new URL(website).host,
      privacyPolicyUrl: row?.privacyPolicyUrl ?? null,
      purpose: row?.purpose ?? null,
      contactEmail: row?.contactEmail ?? null,
      verificationStatus: row?.verificationStatus ?? 'unverified',
      verifiedAt: row?.verifiedAt ?? null,
      updatedAt: row?.updatedAt ?? null,
    };
  };

  return {
    /** The profile of the staff member's own organisation. */
    get,

    /** Changes only the fields given, of the staff member's own organisation. */
    async update(
      staff: VerifierSession,
      changes: VerifierProfileChanges,
    ): Promise<{
      profile: VerifierProfileView;
      changed: ProfileField[];
      verificationRemoved: boolean;
    }> {
      const { id, name } = staff.organisation;
      const result = await db.transaction(async (tx) => {
        await tx
          .insert(verifierProfiles)
          .values({ organisationId: id, displayName: name, legalName: name })
          .onConflictDoNothing();
        // Locked: the status that is taken away is the status of what is changed (see setVerification)
        const [before] = await tx
          .select()
          .from(verifierProfiles)
          .where(eq(verifierProfiles.organisationId, id))
          .for('update');
        const changed = FIELDS.filter(
          (field) => changes[field] !== undefined && changes[field] !== before![field],
        );
        const verificationRemoved =
          before!.verificationStatus === 'verified' &&
          changed.some((field) => (IDENTITY_FIELDS as readonly ProfileField[]).includes(field));
        if (changed.length > 0) {
          const now = options.now();
          await tx
            .update(verifierProfiles)
            .set({
              ...Object.fromEntries(changed.map((field) => [field, changes[field]])),
              ...(verificationRemoved
                ? { verificationStatus: 'unverified' as const, verifiedAt: null }
                : {}),
            })
            .where(eq(verifierProfiles.organisationId, id));
          await tx.insert(verifierProfileChangeEvents).values({
            organisationId: id,
            staffId: staff.id,
            changedFields: changed.map((field) => PROFILE_FIELDS[field]),
            createdAt: now,
          });
          if (verificationRemoved) {
            await tx.insert(verifierVerificationEvents).values({
              organisationId: id,
              toStatus: 'unverified',
              cause: 'profile_changed',
              // after the change that caused it
              createdAt: new Date(now.getTime() + 1),
            });
          }
        }
        return { changed, verificationRemoved };
      });
      return { ...result, profile: await get(staff) };
    },

    /** Newest first: changes (field names, staff, time) and verifications. Never a value, never an operator. */
    async history(staff: VerifierSession): Promise<ProfileHistoryEntry[]> {
      const { id } = staff.organisation;
      const changes = await db
        .select({
          fields: verifierProfileChangeEvents.changedFields,
          staffName: organisationStaff.displayName,
          at: verifierProfileChangeEvents.createdAt,
        })
        .from(verifierProfileChangeEvents)
        .innerJoin(organisationStaff, eq(organisationStaff.id, verifierProfileChangeEvents.staffId))
        .where(eq(verifierProfileChangeEvents.organisationId, id))
        .orderBy(desc(verifierProfileChangeEvents.createdAt))
        .limit(HISTORY_LIMIT);
      const verifications = await db
        .select({
          type: verifierVerificationEvents.toStatus,
          at: verifierVerificationEvents.createdAt,
        })
        .from(verifierVerificationEvents)
        .where(eq(verifierVerificationEvents.organisationId, id))
        .orderBy(desc(verifierVerificationEvents.createdAt))
        .limit(HISTORY_LIMIT);
      return [
        ...changes.map((c) => ({
          type: 'changed' as const,
          fields: c.fields.map(fieldOf),
          staffName: c.staffName,
          at: c.at,
        })),
        ...verifications,
      ]
        .sort((a, b) => b.at.getTime() - a.at.getTime())
        .slice(0, HISTORY_LIMIT);
    },
  };
}

export interface VerificationResult {
  organisationId: string;
  changed: boolean;
  displayName: string;
  displayNameSi: string | null;
  legalName: string;
  businessRegistrationNo: string | null;
  website: string | null;
}

/**
 * The operator's decision (CLI only: npm run org:verify / org:unverify). Returns what was vouched for, as it was
 * under the lock. Nothing to verify without a saved profile, a registration number and a website.
 */
export async function setVerification(
  db: Db,
  input: {
    organisationId: string;
    to: 'verified' | 'unverified';
    operator: string;
    now?: Date;
  },
): Promise<VerificationResult> {
  const { organisationId, to } = input;
  const operator = input.operator.trim();
  if (operator.length === 0 || operator.length > 100) throw new Error('An operator name is needed');
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [organisation] = await tx
      .select({ id: organisations.id })
      .from(organisations)
      .where(and(eq(organisations.id, organisationId), eq(organisations.canVerify, true)));
    if (!organisation) {
      throw new Error(`"${organisationId}" is not an organisation that verifies`);
    }
    const [profile] = await tx
      .select()
      .from(verifierProfiles)
      .where(eq(verifierProfiles.organisationId, organisationId))
      .for('update');
    if (!profile) throw new Error(`"${organisationId}" has not saved a profile yet`);
    if (to === 'verified' && !(profile.businessRegistrationNo && profile.website)) {
      throw new Error(
        `"${organisationId}" cannot be verified: it needs a business registration number and a website`,
      );
    }
    const changed = profile.verificationStatus !== to;
    if (changed) {
      await tx
        .update(verifierProfiles)
        .set({ verificationStatus: to, verifiedAt: to === 'verified' ? now : null })
        .where(eq(verifierProfiles.organisationId, organisationId));
      await tx
        .insert(verifierVerificationEvents)
        .values({ organisationId, toStatus: to, cause: 'cli', operator, createdAt: now });
    }
    const { displayName, displayNameSi, legalName, businessRegistrationNo, website } = profile;
    return {
      organisationId,
      changed,
      displayName,
      displayNameSi,
      legalName,
      businessRegistrationNo,
      website,
    };
  });
}

/** Makes something printable for a terminal: no control or direction characters of an organisation's text. */
export const printable = (value: string | null): string =>
  value === null ? '–' : value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '');
