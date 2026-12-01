/**
 * How a verifier presents itself to holders (Decision 037). One profile per organisation that
 * verifies; until somebody saves one, the organisation's name is the display name.
 */
import { eq } from 'drizzle-orm';
import type { VerifierSession } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import { verifierProfiles } from '../db/schema.js';

export interface VerifierProfileView {
  organisation: { id: string; name: string };
  displayName: string;
  /** https URL of the verifier's website, or null. */
  website: string | null;
  /** The host of `website`: what a holder is shown. */
  host: string | null;
  description: string | null;
  /** When it was last saved; null = never. */
  updatedAt: Date | null;
}

export interface VerifierProfileChanges {
  displayName?: string | undefined;
  website?: string | null | undefined;
  description?: string | null | undefined;
}

export type VerifierProfileService = ReturnType<typeof createVerifierProfileService>;

export function createVerifierProfileService(db: Db) {
  const get = async (staff: VerifierSession): Promise<VerifierProfileView> => {
    const { id, name } = staff.organisation;
    const [row] = await db
      .select()
      .from(verifierProfiles)
      .where(eq(verifierProfiles.organisationId, id));
    const website = row?.website ?? null;
    return {
      organisation: { id, name },
      displayName: row?.displayName ?? name,
      website,
      host: website === null ? null : new URL(website).host,
      description: row?.description ?? null,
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
    ): Promise<VerifierProfileView> {
      const { id, name } = staff.organisation;
      const set = Object.fromEntries(
        Object.entries(changes).filter(([, value]) => value !== undefined),
      );
      await db
        .insert(verifierProfiles)
        .values({ organisationId: id, displayName: name, ...set })
        .onConflictDoUpdate({ target: verifierProfiles.organisationId, set });
      return get(staff);
    },
  };
}
