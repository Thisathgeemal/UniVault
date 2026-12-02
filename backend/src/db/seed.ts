/**
 * Loads the synthetic seed data (backend/seed-data, from scripts/generate-synthetic-data.mjs)
 * into the database: issuers, one admin and one officer per issuer, and holder records; and the
 * organisations that verify (Decision 037), with a profile, the templates they use (Decision 040), an admin and
 * an officer each.
 *
 * Safe to run repeatedly: existing rows (same organisation ID / staff email /
 * issuer + external reference) are left unchanged, with ONE exception: an issuer that is also in
 * verifiers.json gets the verifies capability, and its admin the verifier_admin role if it has none
 * (so that a database seeded before migration 0013 gets its dual-role organisation). And a seeded profile that
 * nobody has edited is completed and verified (so that one seeded before migration 0014 is, too).
 * A template that somebody has enabled or disabled stays as it is.
 * Credential records and offers are NOT seeded – they are created through the
 * issuance API, which signs them with the issuer's real key.
 * If the data folder has verification-history.json (backend/seed-data has; the test fixtures do not), its SYNTHETIC
 * final verification sessions are added too (seed-verification-history.ts, Decision 045), once.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findTemplate } from '@univault/claims-validation/templates';
import { and, eq, inArray, isNull, notExists } from 'drizzle-orm';
import { hashPassword } from '../lib/passwords.js';
import { seedVerificationHistory, type SeedHistoryFile } from './seed-verification-history.js';
import type { Db } from './client.js';
import {
  holders,
  organisations,
  organisationStaff,
  organisationTemplateEvents,
  organisationTemplates,
  verifierProfileChangeEvents,
  verifierProfiles,
  verifierVerificationEvents,
  type NewHolder,
} from './schema.js';

export const SEED_DATA_DIR = fileURLToPath(new URL('../../seed-data/', import.meta.url));
export const DEFAULT_SEED_PASSWORD = 'UniVault-Dev-2026!';

interface SeedIssuer {
  issuer_key: string;
  issuer_type: 'employer' | 'bank';
  name: string;
  email_domain?: string;
}
interface SeedVerifier {
  /** A new organisation, or an issuer of issuers.json that also verifies. */
  organisation_key: string;
  name: string;
  email_domain: string;
  profile: {
    display_name: string;
    display_name_si: string;
    legal_name: string;
    business_registration_no: string;
    website: string;
    privacy_policy_url: string;
    purpose: string;
    contact_email: string;
  };
  /** The verification templates it uses (ids; newest version). */
  templates: string[];
}
interface SeedRecord {
  _synthetic: true;
  record_id: string;
  person_id: string;
  issuer_key: string;
  credential_type: 'EmploymentCredential' | 'KYCCredential';
  claims: Record<string, unknown> & { full_name: string; employee_id?: string };
}

export interface SeedResult {
  issuers: number;
  staff: number;
  holders: number;
  /** Organisations that only verify. */
  verifiers: number;
  /** Staff with no issuer role. */
  verifierStaff: number;
  /** Synthetic final verification sessions (verification-history.json), new ones only. */
  verificationSessions: number;
  staffLogins: { email: string; issuerPortal: string; verifierPortal: string }[];
}

async function readJson<T>(dir: string, file: string): Promise<T> {
  return JSON.parse(await readFile(join(dir, file), 'utf8')) as T;
}

/** An optional file of the data folder: null when it is not there. */
async function readOptionalJson<T>(dir: string, file: string): Promise<T | null> {
  try {
    return await readJson<T>(dir, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function seedDatabase(
  db: Db,
  options: { dataDir?: string; staffPassword?: string; now?: Date } = {},
): Promise<SeedResult> {
  const dir = options.dataDir ?? SEED_DATA_DIR;
  const issuerFile = await readJson<{ _synthetic: true; issuers: SeedIssuer[] }>(
    dir,
    'issuers.json',
  );
  const verifierFile = await readJson<{ _synthetic: true; verifiers: SeedVerifier[] }>(
    dir,
    'verifiers.json',
  );
  const employees = await readJson<{ records: SeedRecord[] }>(dir, 'employees.json');
  const customers = await readJson<{ records: SeedRecord[] }>(dir, 'customers.json');
  const historyFile = await readOptionalJson<SeedHistoryFile>(dir, 'verification-history.json');
  if (
    issuerFile._synthetic !== true ||
    verifierFile._synthetic !== true ||
    (historyFile !== null && historyFile._synthetic !== true)
  )
    throw new Error('Refusing to seed: data is not marked _synthetic');
  const historyOwner =
    historyFile &&
    verifierFile.verifiers.find((v) => v.organisation_key === historyFile.organisation_key);
  if (historyFile && !historyOwner)
    throw new Error('Refusing to seed: the verification history belongs to no verifier');
  for (const { organisation_key, templates } of verifierFile.verifiers)
    for (const id of templates)
      if (!findTemplate(id))
        throw new Error(`Refusing to seed: ${organisation_key} uses an unknown template (${id})`);

  const passwordHash = await hashPassword(options.staffPassword ?? DEFAULT_SEED_PASSWORD);

  return db.transaction(async (tx) => {
    const insertedIssuers = await tx
      .insert(organisations)
      .values(
        issuerFile.issuers.map((i) => ({
          id: i.issuer_key,
          name: i.name,
          issuerType: i.issuer_type,
          emailDomain: i.email_domain ?? `${i.issuer_key}.example`,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: organisations.id });

    const staffRows = issuerFile.issuers.flatMap((i) => {
      const domain = i.email_domain ?? `${i.issuer_key}.example`;
      return [
        {
          organisationId: i.issuer_key,
          email: `admin@${domain}`,
          displayName: `${i.name} Admin`,
          issuerRole: 'issuer_admin' as const,
        },
        {
          organisationId: i.issuer_key,
          email: `officer@${domain}`,
          displayName: `${i.name} Officer`,
          issuerRole: 'issuer_officer' as const,
        },
      ];
    });
    const insertedStaff = await tx
      .insert(organisationStaff)
      .values(staffRows.map((s) => ({ ...s, passwordHash })))
      .onConflictDoNothing()
      .returning({ id: organisationStaff.id });

    // Verifiers: two organisations that only verify, and one issuer that also does
    const issuerIds = new Set(issuerFile.issuers.map((i) => i.issuer_key));
    const isIssuer = (v: SeedVerifier) => issuerIds.has(v.organisation_key);
    const verifiers = verifierFile.verifiers;
    const insertedVerifiers = await tx
      .insert(organisations)
      .values(
        verifiers
          .filter((v) => !isIssuer(v))
          .map((v) => ({
            id: v.organisation_key,
            name: v.name,
            emailDomain: v.email_domain,
            canIssue: false,
            canVerify: true,
          })),
      )
      .onConflictDoNothing()
      .returning({ id: organisations.id });
    const dual = verifiers.filter(isIssuer);
    await tx
      .update(organisations)
      .set({ canVerify: true })
      .where(
        and(
          inArray(
            organisations.id,
            dual.map((v) => v.organisation_key),
          ),
          eq(organisations.canVerify, false),
        ),
      );
    await tx
      .insert(verifierProfiles)
      .values(
        verifiers.map((v) => ({
          organisationId: v.organisation_key,
          displayName: v.profile.display_name,
          legalName: v.profile.legal_name,
          website: v.profile.website,
        })),
      )
      .onConflictDoNothing();
    for (const { organisation_key: organisationId, profile } of verifiers) {
      // Only a profile that is still as seeded, was never edited and never decided about
      const completed = await tx
        .update(verifierProfiles)
        .set({
          displayNameSi: profile.display_name_si,
          legalName: profile.legal_name,
          businessRegistrationNo: profile.business_registration_no,
          privacyPolicyUrl: profile.privacy_policy_url,
          purpose: profile.purpose,
          contactEmail: profile.contact_email,
          verificationStatus: 'verified',
          verifiedAt: new Date(),
        })
        .where(
          and(
            eq(verifierProfiles.organisationId, organisationId),
            eq(verifierProfiles.displayName, profile.display_name),
            eq(verifierProfiles.website, profile.website),
            isNull(verifierProfiles.businessRegistrationNo),
            notExists(
              tx
                .select()
                .from(verifierProfileChangeEvents)
                .where(eq(verifierProfileChangeEvents.organisationId, organisationId)),
            ),
            notExists(
              tx
                .select()
                .from(verifierVerificationEvents)
                .where(eq(verifierVerificationEvents.organisationId, organisationId)),
            ),
          ),
        )
        .returning({ id: verifierProfiles.organisationId });
      if (completed.length > 0) {
        await tx
          .insert(verifierVerificationEvents)
          .values({ organisationId, toStatus: 'verified', cause: 'seed' });
      }
    }

    const insertedTemplates = await tx
      .insert(organisationTemplates)
      .values(
        verifiers.flatMap((v) =>
          v.templates.map((templateId) => ({
            organisationId: v.organisation_key,
            templateId,
            enabled: true,
          })),
        ),
      )
      .onConflictDoNothing()
      .returning({
        organisationId: organisationTemplates.organisationId,
        templateId: organisationTemplates.templateId,
        enabled: organisationTemplates.enabled,
        createdAt: organisationTemplates.updatedAt,
      });
    if (insertedTemplates.length > 0)
      await tx.insert(organisationTemplateEvents).values(insertedTemplates);

    const verifierRows = verifiers.flatMap((v) => [
      // The admin of an issuer that also verifies is ONE account with a role in both portals
      ...(isIssuer(v)
        ? []
        : [
            {
              organisationId: v.organisation_key,
              email: `admin@${v.email_domain}`,
              displayName: `${v.name} Admin`,
              verifierRole: 'verifier_admin' as const,
            },
          ]),
      {
        organisationId: v.organisation_key,
        email: `${isIssuer(v) ? 'verifier-officer' : 'officer'}@${v.email_domain}`,
        displayName: `${v.name} ${isIssuer(v) ? 'Verifier Officer' : 'Officer'}`,
        verifierRole: 'verifier_officer' as const,
      },
    ]);
    const dualAdmins = dual.map((v) => `admin@${v.email_domain}`);
    for (const v of dual) {
      await tx
        .update(organisationStaff)
        .set({ verifierRole: 'verifier_admin' })
        .where(
          and(
            eq(organisationStaff.organisationId, v.organisation_key),
            eq(organisationStaff.email, `admin@${v.email_domain}`),
            isNull(organisationStaff.verifierRole),
          ),
        );
    }
    const insertedVerifierStaff = await tx
      .insert(organisationStaff)
      .values(verifierRows.map((s) => ({ ...s, passwordHash })))
      .onConflictDoNothing()
      .returning({ id: organisationStaff.id });

    const holderRows: NewHolder[] = [...employees.records, ...customers.records].map((r) => ({
      issuerId: r.issuer_key,
      recordType: r.credential_type === 'EmploymentCredential' ? 'employee' : 'customer',
      externalRef: r.claims.employee_id ?? r.record_id,
      fullName: r.claims.full_name,
      claims: r.claims,
      subjectRef: r.person_id,
    }));
    const insertedHolders = holderRows.length
      ? await tx
          .insert(holders)
          .values(holderRows)
          .onConflictDoNothing()
          .returning({ id: holders.id })
      : [];

    const verificationSessions =
      historyFile && historyOwner
        ? await seedVerificationHistory(tx, historyFile, {
            emailDomain: historyOwner.email_domain,
            ...(options.now ? { now: options.now } : {}),
          })
        : 0;

    return {
      issuers: insertedIssuers.length,
      staff: insertedStaff.length,
      holders: insertedHolders.length,
      verifiers: insertedVerifiers.length,
      verifierStaff: insertedVerifierStaff.length,
      verificationSessions,
      staffLogins: [
        ...staffRows.map((s) => ({
          email: s.email,
          issuerPortal: s.issuerRole,
          verifierPortal: dualAdmins.includes(s.email) ? 'verifier_admin' : '–',
        })),
        ...verifierRows.map((s) => ({
          email: s.email,
          issuerPortal: '–',
          verifierPortal: s.verifierRole,
        })),
      ],
    };
  });
}
