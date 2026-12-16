/**
 * Holder records – the issuer's own records of employees (employers) and
 * customers (banks). Every operation is scoped to the logged-in staff member's
 * issuer: records of other issuers are invisible (reported as "not found").
 *
 * Claims are validated against the credential schema for the issuer's type
 * (docs/schemas), so only data that can become a valid credential is stored.
 * Personal data in claims is never written to logs.
 */
import {
  checkExternalRef,
  CUSTOMER_REF_PATTERN,
  type RecordType,
} from '@univault/claims-validation';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { StaffProfile } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import { credentialRecords, holderChangeEvents, holders } from '../db/schema.js';
import { changedClaimNames } from '../lib/claims-diff.js';
import { AppError } from '../lib/errors.js';
import type { CredentialSchemas, CredentialTypeName } from './credential-schemas.js';
import { effectiveStatus } from './credential-status.js';

export type { RecordType };

/** What each issuer type keeps records of, and which credential those records become. */
export const ISSUER_RECORD_TYPES = {
  employer: { recordType: 'employee', credentialType: 'EmploymentCredential' },
  bank: { recordType: 'customer', credentialType: 'KYCCredential' },
} as const satisfies Record<
  StaffProfile['issuer']['type'],
  { recordType: RecordType; credentialType: CredentialTypeName }
>;

/** The credential a kind of record becomes. */
const CREDENTIAL_TYPE_OF = {
  employee: 'EmploymentCredential',
  customer: 'KYCCredential',
} as const satisfies Record<RecordType, CredentialTypeName>;

/** Shared with the issuer portal (@univault/claims-validation): the customer number rule. */
export { CUSTOMER_REF_PATTERN };

/** Sort orders of GET /holders (the portal's sortable columns). */
export const HOLDER_SORTS = ['newest', 'oldest', 'name', 'name_desc', 'ref', 'ref_desc'] as const;
export type HolderSort = (typeof HOLDER_SORTS)[number];

export interface CreateHolderInput {
  /** Required for bank customers (customer number). For employees it is the employee_id claim. */
  externalRef?: string | undefined;
  claims: Record<string, unknown>;
}

export interface UpdateHolderInput {
  /** The version the edit was made from (GET /holders/:id). */
  version: number;
  /** Never changes; present and different = EXTERNAL_REF_IMMUTABLE. */
  externalRef?: string | undefined;
  /** Top-level claims to change; null removes a claim; an object claim is replaced as a whole. */
  claims: Record<string, unknown>;
}

/** One change of the record: field names, never values. */
export interface HolderChange {
  changedFields: string[];
  staff: { id: string; displayName: string };
  createdAt: string;
}

export interface HolderSummary {
  id: string;
  externalRef: string;
  fullName: string;
  recordType: RecordType;
  /**
   * The last 4 characters of the ID number (customers: id_document_number; employees:
   * nic_number, optional), or null. The list never returns the full number (masking rule).
   */
  idNumberLast4: string | null;
  credentialCount: number;
  createdAt: string;
}

export interface HolderDetail {
  id: string;
  issuerId: string;
  recordType: RecordType;
  credentialType: CredentialTypeName;
  externalRef: string;
  fullName: string;
  claims: Record<string, unknown>;
  version: number;
  /** A credential that is in the wallet, or waits for it, with the details it was issued with. */
  hasActiveCredential: boolean;
  activeCredentialId: string | null;
  /** `valid` (can be reissued) or `pending` (not collected yet); null without one. */
  activeCredentialStatus: 'valid' | 'pending' | null;
  /** Newest first, at most MAX_CHANGES_SHOWN. */
  changes: HolderChange[];
  createdBy: { id: string; displayName: string } | null;
  createdAt: string;
  updatedAt: string;
}

/** Changes of a record shown by GET /holders/:id (all are kept). */
export const MAX_CHANGES_SHOWN = 50;

export interface ListHoldersQuery {
  search?: string | undefined;
  limit: number;
  offset: number;
  sort: HolderSort;
}

export interface HoldersService {
  create(staff: StaffProfile, input: CreateHolderInput): Promise<HolderDetail>;
  list(
    staff: StaffProfile,
    query: ListHoldersQuery,
  ): Promise<{ holders: HolderSummary[]; total: number; limit: number; offset: number }>;
  get(staff: StaffProfile, holderId: string): Promise<HolderDetail>;
  /** changedFields: empty = nothing differed, nothing was written. */
  update(
    staff: StaffProfile,
    holderId: string,
    input: UpdateHolderInput,
  ): Promise<{ holder: HolderDetail; changedFields: string[] }>;
}

export const holderNotFound = () =>
  new AppError(404, 'HOLDER_NOT_FOUND', 'Holder record not found');

/** Age in whole years on a given date (UTC), from an ISO YYYY-MM-DD date of birth. */
export function ageOn(dateOfBirth: string, on: Date): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = on.getUTCFullYear() - year;
  const beforeBirthday =
    on.getUTCMonth() + 1 < month || (on.getUTCMonth() + 1 === month && on.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

function isUniqueViolation(err: unknown): boolean {
  let current: unknown = err;
  while (current && typeof current === 'object') {
    if ((current as { code?: unknown }).code === '23505') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Escapes LIKE wildcards so a search for "50%" matches literally. */
export function likePattern(search: string): string {
  return `%${search.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export function createHoldersService(
  db: Db,
  schemas: CredentialSchemas,
  now: () => Date = () => new Date(),
): HoldersService {
  const loadDetail = async (issuerId: string, holderId: string): Promise<HolderDetail> => {
    const row = await db.query.holders.findFirst({
      where: and(eq(holders.id, holderId), eq(holders.issuerId, issuerId)), // issuer scope
      with: {
        createdBy: { columns: { id: true, displayName: true } },
        credentials: {
          columns: { id: true, status: true, expiresAt: true },
          where: inArray(credentialRecords.status, ['pending', 'valid']),
        },
        changes: {
          columns: { changedFields: true, createdAt: true },
          with: { staff: { columns: { id: true, displayName: true } } },
          orderBy: [desc(holderChangeEvents.createdAt), desc(holderChangeEvents.id)],
          limit: MAX_CHANGES_SHOWN,
        },
      },
    });
    if (!row) throw holderNotFound();
    // At most one credential is pending or valid per holder and type; an expired one is not active
    const at = now();
    const active = row.credentials
      .map((c) => ({ id: c.id, status: effectiveStatus(c, at) }))
      .find((c) => c.status === 'valid' || c.status === 'pending');
    return {
      id: row.id,
      issuerId: row.issuerId,
      recordType: row.recordType,
      credentialType: CREDENTIAL_TYPE_OF[row.recordType],
      externalRef: row.externalRef,
      fullName: row.fullName,
      claims: row.claims,
      version: row.version,
      hasActiveCredential: active !== undefined,
      activeCredentialId: active?.id ?? null,
      activeCredentialStatus: (active?.status as 'valid' | 'pending' | undefined) ?? null,
      changes: row.changes.map(({ changedFields, staff, createdAt }) => ({
        changedFields,
        staff,
        createdAt: createdAt.toISOString(),
      })),
      createdBy: row.createdBy ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  };

  /** age_over_18 is the server's (Decision 005): a client value is never trusted. */
  const withDerivedClaims = (
    type: CredentialTypeName,
    claims: Record<string, unknown>,
  ): Record<string, unknown> => {
    if (type !== 'KYCCredential' || typeof claims.date_of_birth !== 'string') return claims;
    const age = ageOn(claims.date_of_birth, now());
    return age === null ? claims : { ...claims, age_over_18: age >= 18 };
  };

  // details[]: { path, code, message } – the same issues the portal computes in the browser
  // (@univault/claims-validation); `code` lets it show them in the user's language
  const claimIssues = (type: CredentialTypeName, claims: Record<string, unknown>) =>
    schemas.validate(type, claims).map((i) => ({
      path: `claims.${i.path}`,
      code: i.code,
      message: i.message,
    }));
  const invalidHolder = (type: CredentialTypeName, issues: unknown[]) =>
    new AppError(400, 'VALIDATION_ERROR', `Holder data does not match the ${type} schema`, issues);

  return {
    async create(staff, input) {
      const { recordType, credentialType } = ISSUER_RECORD_TYPES[staff.issuer.type];
      const claims = withDerivedClaims(credentialType, { ...input.claims });
      const reference = checkExternalRef(recordType, input.externalRef, claims);
      const issues = [
        ...claimIssues(credentialType, claims),
        ...reference.issues.map(({ path, code, message }) => ({ path, code, message })),
      ];
      const externalRef = reference.externalRef;
      if (issues.length > 0 || !externalRef) throw invalidHolder(credentialType, issues);

      try {
        const [row] = await db
          .insert(holders)
          .values({
            issuerId: staff.issuer.id,
            recordType,
            externalRef,
            fullName: String(claims.full_name),
            claims,
            createdByStaffId: staff.id,
          })
          .returning({ id: holders.id });
        return await loadDetail(staff.issuer.id, row!.id);
      } catch (err) {
        if (isUniqueViolation(err)) {
          // The existing record is this issuer's own (the reference is unique per issuer), so
          // its id may be shown: the portal links to it
          const [existing] = await db
            .select({ id: holders.id })
            .from(holders)
            .where(
              and(eq(holders.issuerId, staff.issuer.id), eq(holders.externalRef, externalRef)),
            );
          throw new AppError(
            409,
            'HOLDER_ALREADY_EXISTS',
            `A holder with reference "${externalRef}" already exists`,
            existing ? { holderId: existing.id } : undefined,
          );
        }
        throw err;
      }
    },

    async list(staff, query) {
      const conditions = [eq(holders.issuerId, staff.issuer.id)];
      if (query.search) {
        const pattern = likePattern(query.search);
        conditions.push(
          sql`(lower(${holders.fullName}) like ${pattern} escape '\\' or lower(${holders.externalRef}) like ${pattern} escape '\\')`,
        );
      }
      const where = and(...conditions);
      // Table aliases are explicit: an unqualified "id" inside the subquery would mean credential_records.id
      const credentialCount = sql<number>`(select count(*)::int from credential_records cr where cr.holder_id = "holders"."id")`;
      // Masking rule: only the last 4 characters of the ID number ever leave the server here
      const idNumberLast4 = sql<
        string | null
      >`right(coalesce(${holders.claims}->>'id_document_number', ${holders.claims}->>'nic_number'), 4)`;
      const order = {
        newest: [desc(holders.createdAt), asc(holders.id)],
        oldest: [asc(holders.createdAt), asc(holders.id)],
        name: [asc(holders.fullName), asc(holders.id)],
        name_desc: [desc(holders.fullName), asc(holders.id)],
        ref: [asc(holders.externalRef), asc(holders.id)],
        ref_desc: [desc(holders.externalRef), asc(holders.id)],
      }[query.sort];

      const [rows, totals] = await Promise.all([
        db
          .select({
            id: holders.id,
            externalRef: holders.externalRef,
            fullName: holders.fullName,
            recordType: holders.recordType,
            idNumberLast4,
            credentialCount,
            createdAt: holders.createdAt,
          })
          .from(holders)
          .where(where)
          .orderBy(...order)
          .limit(query.limit)
          .offset(query.offset),
        db.select({ n: count() }).from(holders).where(where),
      ]);

      return {
        holders: rows.map((r) => ({
          ...r,
          idNumberLast4: r.idNumberLast4 ?? null,
          credentialCount: Number(r.credentialCount),
          createdAt: r.createdAt.toISOString(),
        })),
        total: totals[0]?.n ?? 0,
        limit: query.limit,
        offset: query.offset,
      };
    },

    get: (staff, holderId) => loadDetail(staff.issuer.id, holderId),

    async update(staff, holderId, input) {
      const changedFields = await db.transaction(async (tx) => {
        // Locked: a second edit waits and then sees the new version; issuance and reissue lock it too
        const [row] = await tx
          .select()
          .from(holders)
          .where(and(eq(holders.id, holderId), eq(holders.issuerId, staff.issuer.id)))
          .for('update');
        if (!row) throw holderNotFound();
        if (row.version !== input.version) {
          throw new AppError(
            409,
            'HOLDER_CHANGED',
            'This holder record was changed by someone else',
            { currentVersion: row.version },
          );
        }

        const type = CREDENTIAL_TYPE_OF[row.recordType];
        const references = [
          input.externalRef,
          // an employee's reference is this claim (null would remove it)
          ...(row.recordType === 'employee' ? [input.claims.employee_id] : []),
        ];
        if (references.some((ref) => ref !== undefined && ref !== row.externalRef)) {
          throw new AppError(
            400,
            'EXTERNAL_REF_IMMUTABLE',
            'The reference of a holder record cannot be changed',
          );
        }

        const merged = new Map(Object.entries(row.claims));
        for (const [name, value] of Object.entries(input.claims)) {
          if (name === 'age_over_18') continue; // derived, never taken from a client
          if (value === null) merged.delete(name);
          else merged.set(name, value);
        }
        const claims = withDerivedClaims(type, Object.fromEntries(merged));
        const issues = claimIssues(type, claims);
        if (issues.length > 0) throw invalidHolder(type, issues);

        const changed = changedClaimNames(row.claims, claims);
        if (changed.length === 0) return changed;
        await tx
          .update(holders)
          .set({ claims, fullName: String(claims.full_name), version: row.version + 1 })
          .where(eq(holders.id, row.id));
        await tx.insert(holderChangeEvents).values({
          holderId: row.id,
          issuerId: row.issuerId,
          staffId: staff.id,
          changedFields: changed, // names only
          createdAt: now(),
        });
        return changed;
      });
      return { holder: await loadDetail(staff.issuer.id, holderId), changedFields };
    },
  };
}
