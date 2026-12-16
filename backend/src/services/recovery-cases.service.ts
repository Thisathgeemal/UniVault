/**
 * Lost-device recovery (FR-WAL-04; Decisions 085, 086, 087; docs/security/device-recovery.md).
 *
 * UniVault has no holder accounts: every credential is bound to its own holder key, which never leaves the phone. When
 * the phone is lost, the ISSUER recovers its credentials, after checking the holder through its own process:
 *
 *   open()          officer or admin: the credentials (of the staff member's organisation, valid and delivered), the
 *                   identity-check method and a short non-personal reference → a case `opened`
 *   approve()       an admin who did NOT open it, in ONE transaction: each holder key deactivated, each credential
 *                   revoked (device_lost), a pending replacement with the same claims and an offer per credential,
 *                   status `approved`. The offers (QR content with the one-time code) are returned ONCE.
 *   refreshOffer()  admin: a new offer for a replacement whose offer expired unredeemed (the old one invalidated)
 *   cancel()        the opener or an admin, while `opened`
 *   recordRedemption()  the wallet endpoint, in the transaction that signs a replacement: redeemed; the last one
 *                   completes the case. The old credential stays revoked (device_lost); the replacement row's
 *                   replaces_credential_id (written at approval) is the supersession link, reported as `replacedBy`
 *                   from the moment the replacement is signed (Decision 093)
 *   candidates()    the holder's ACTIVE credentials of this issuer, to open a case from the holder (Decision 093)
 *   exportCsv()     admin: the organisation's cases in a period as CSV (ids, dates, statuses, counts, codes only)
 *
 * Queues (Decision 093): awaiting_approval = opened, waiting_for_holder = approved (a case is approved exactly while a
 * replacement is still uncollected: the last redemption completes it), completed, closed = cancelled or expired.
 * Approval may correct details per credential (credentials.recoverWithin(); audit `details_corrected` with field
 * names only).
 *
 * Unapproved cases expire lazily (RECOVERY_CASE_TTL_HOURS): the first read or write of the organisation's cases after
 * expires_at stores `expired` (no scheduler). Every step is written to recovery_case_events (THE audit of recovery):
 * types, staff ids, credential ids and counts only; the reference is stored in the case and nowhere else.
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  RECOVERY_REFERENCE_MAX_LENGTH,
  RECOVERY_REFERENCE_MIN_LENGTH,
  recoveryReferenceProblem,
} from '@univault/claims-validation';
import type { StaffProfile } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import {
  credentialOffers,
  credentialRecords,
  holderKeyDeactivations,
  holders,
  IDENTITY_CHECK_METHODS,
  organisationStaff,
  RECOVERY_CASE_STATUSES,
  RECOVERY_EVENT_TYPES,
  recoveryCaseCredentials,
  recoveryCaseEvents,
  recoveryCases,
  type RecoveryCase,
} from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import {
  offerStatus,
  type CredentialOffersService,
  type OfferStatus,
} from './credential-offers.service.js';
import {
  credentialNotFound,
  type ClaimCorrections,
  type CredentialsService,
  type Executor,
} from './credentials.service.js';
import { likePattern } from './holders.service.js';
import type {
  RecoveryRequestsService,
  RecoveryRequestStatus,
} from './recovery-requests.service.js';

export type RecoveryCaseStatus = (typeof RECOVERY_CASE_STATUSES)[number];
export type IdentityCheckMethod = (typeof IDENTITY_CHECK_METHODS)[number];
export type RecoveryEventType = (typeof RECOVERY_EVENT_TYPES)[number];
export { IDENTITY_CHECK_METHODS, RECOVERY_CASE_STATUSES, RECOVERY_EVENT_TYPES };

/** Credentials in one case (one holder rarely has more than two: one per issuer type and organisation). */
export const MAX_CASE_CREDENTIALS = 20;
export const REFERENCE_MIN_LENGTH = RECOVERY_REFERENCE_MIN_LENGTH;
export const REFERENCE_MAX_LENGTH = RECOVERY_REFERENCE_MAX_LENGTH;

const REFERENCE_MESSAGES = {
  length: `must be ${REFERENCE_MIN_LENGTH}–${REFERENCE_MAX_LENGTH} characters`,
  email: 'must not be an e-mail address',
  number: 'must not contain an NIC or phone number (9 or more digits)',
  characters: 'may contain only letters, digits, spaces and . _ / # -',
} as const;

/**
 * Why a reference is refused (null = acceptable). It must be the issuer's OWN short reference (a desk ticket, a file
 * number), never personal data: no e-mail address, no NIC, no phone number. THE rule is `recoveryReferenceProblem()`
 * of @univault/claims-validation (the issuer portal's form uses it too); the database repeats the last three rules
 * (migration 0029).
 */
export function referenceProblem(reference: string): string | null {
  const problem = recoveryReferenceProblem(reference);
  return problem ? REFERENCE_MESSAGES[problem] : null;
}

/** The queues of the portal's Recovery page (Decision 093) and the statuses in each. */
export const RECOVERY_QUEUES = {
  awaiting_approval: ['opened'],
  waiting_for_holder: ['approved'],
  completed: ['completed'],
  closed: ['cancelled', 'expired'],
} as const satisfies Record<string, readonly RecoveryCaseStatus[]>;
export type RecoveryQueue = keyof typeof RECOVERY_QUEUES;
export const RECOVERY_QUEUE_NAMES = Object.keys(RECOVERY_QUEUES) as RecoveryQueue[];

/** A replacement's offer as the portal tracks it: waiting to be collected, collected, or ended unused. */
export type ReplacementOfferState = 'pending' | 'redeemed' | 'expired';
export const replacementOfferState = (status: OfferStatus): ReplacementOfferState =>
  status === 'active' ? 'pending' : status === 'redeemed' ? 'redeemed' : 'expired';

/** The first 8 characters of an RFC 7638 thumbprint: enough to tell keys apart on screen, never the key. */
export const keyFingerprint = (thumbprint: string | null): string | null =>
  thumbprint ? thumbprint.slice(0, 8) : null;

export interface RecoveryCaseCredentialView {
  credentialId: string;
  credentialType: string;
  /** The old credential's stored status (valid before approval, revoked after) and its revocation. */
  oldStatus: string;
  revokedAt: string | null;
  revocationReason: string | null;
  /** The pending (later valid) replacement; null until the case is approved. */
  replacementCredentialId: string | null;
  /** The replacement's current offer (never its code); null until approved. */
  offer: { offerId: string; status: OfferStatus; expiresAt: string } | null;
  /** The offer as tracked per credential: pending | redeemed | expired; null until approved. */
  offerState: ReplacementOfferState | null;
  redeemedAt: string | null;
  /** The replacement once a wallet collected it: when it was signed and the NEW key's fingerprint. */
  replacement: {
    credentialId: string;
    status: string;
    issuedAt: string | null;
    keyFingerprint: string | null;
  } | null;
  /** Supersession: the credential that replaced this one, once it was collected (null before). */
  replacedBy: string | null;
}

/** The holder of a case's credentials, from the issuer's own records: name, reference, ID number masked. */
export interface RecoveryHolderSummary {
  id: string;
  fullName: string;
  externalRef: string;
  recordType: string;
  /** The last 4 characters of the ID number (masked by the server); null without one. */
  idNumberLast4: string | null;
}

/** A credential the holder may recover (candidates()): active = valid, delivered to a wallet, not expired. */
export interface RecoveryCandidate {
  credentialId: string;
  credentialType: string;
  issuedAt: string | null;
  expiresAt: string;
  /** Already in an open or approved case: cannot be added to another. */
  inRecoveryCase: boolean;
}

interface StaffRef {
  id: string;
  displayName: string;
}

/** A case as staff see it: no personal data of the holder, never an offer code. */
export interface RecoveryCaseView {
  id: string;
  status: RecoveryCaseStatus;
  identityCheckMethod: IdentityCheckMethod;
  identityCheckReference: string;
  openedBy: StaffRef | null;
  openedAt: string;
  expiresAt: string;
  approvedBy: StaffRef | null;
  approvedAt: string | null;
  cancelledBy: StaffRef | null;
  cancelledAt: string | null;
  completedAt: string | null;
  expiredAt: string | null;
  version: number;
  credentials: RecoveryCaseCredentialView[];
  /** The holder(s) of the credentials, from the issuer's own records (Decision 093); usually one. */
  holders: RecoveryHolderSummary[];
  /** The wallet's recovery request linked to the case (Decision 091): the code's last group only; null if none. */
  recoveryRequest: { codeHint: string; status: RecoveryRequestStatus } | null;
}

/** A list row: no reference, no credential ids (open the case for them). */
export interface RecoveryCaseSummary {
  id: string;
  status: RecoveryCaseStatus;
  identityCheckMethod: IdentityCheckMethod;
  openedBy: StaffRef | null;
  openedAt: string;
  expiresAt: string;
  credentialCount: number;
  /** The holder(s), from the issuer's own records: name and reference (Decision 093). */
  holders: { fullName: string; externalRef: string }[];
}

/** The offer of a replacement, returned ONCE by approve() and refreshOffer(): the code is in qrContent. */
export interface RecoveryOffer {
  credentialId: string;
  replacementCredentialId: string;
  offerId: string;
  expiresAt: string;
  expiresInSeconds: number;
  qrContent: string;
}

/** One audit entry as staff see it: what, who, which credentials or how many, when. */
export interface RecoveryCaseEventView {
  eventType: RecoveryEventType;
  staff: StaffRef | null;
  credentialIds: string[];
  itemCount: number | null;
  /** details_corrected only: the corrected claim NAMES (never a value). */
  changedFields: string[];
  createdAt: string;
}

export interface OpenCaseInput {
  credentialIds: string[];
  identityCheckMethod: IdentityCheckMethod;
  identityCheckReference: string;
  /** A recovery request's public code (canonical RQ-XXXX-XXXX, Decision 091): its offers also go to that wallet. */
  recoveryRequestCode?: string | undefined;
}

export interface ListCasesQuery {
  status?: RecoveryCaseStatus | undefined;
  queue?: RecoveryQueue | undefined;
  /** Holder name or reference (the issuer's own records), case-insensitive, part of the text. */
  q?: string | undefined;
  cursor?: string | undefined;
  limit: number;
}

/** Corrections at approval (Decision 093): per credential of the case, claim name → value (null removes). */
export interface ApproveInput {
  corrections?: { credentialId: string; claims: ClaimCorrections }[] | undefined;
}

/** The export's period: openedAt in [from, to). */
export interface ExportQuery {
  from: Date;
  to: Date;
}

/** The export's columns, in order (docs/api/recovery-cases-api.md): ids, dates, statuses, counts, codes. */
export const EXPORT_COLUMNS = [
  'case_id',
  'status',
  'identity_check_method',
  'opened_at',
  'approved_at',
  'completed_at',
  'cancelled_at',
  'expired_at',
  'credential_count',
  'collected_count',
  'corrected_count',
  'recovery_request_linked',
  'opened_by_staff_id',
  'approved_by_staff_id',
  'cancelled_by_staff_id',
] as const;
/** At most this many cases in one export (a longer period: split it). */
export const EXPORT_MAX_ROWS = 10_000;

export interface RecoveryCasesService {
  open(staff: StaffProfile, input: OpenCaseInput): Promise<RecoveryCaseView>;
  list(
    staff: StaffProfile,
    query: ListCasesQuery,
  ): Promise<{
    cases: RecoveryCaseSummary[];
    nextCursor: string | null;
    /** Cases per queue of the whole organisation (not filtered). */
    counts: Record<RecoveryQueue, number>;
  }>;
  /** The holder's active credentials of this issuer (404 for another issuer's holder). */
  candidates(
    staff: StaffProfile,
    holderId: string,
  ): Promise<{ holder: RecoveryHolderSummary; credentials: RecoveryCandidate[] }>;
  /**
   * Admin, while the case is opened: the claims of one of its credentials, to pre-fill the corrections form
   * (Decision 093). Never cached or logged by the caller.
   */
  credentialClaims(
    staff: StaffProfile,
    caseId: string,
    credentialId: string,
  ): Promise<{ credentialId: string; credentialType: string; claims: Record<string, unknown> }>;
  /** Admin: the cases opened in the period as CSV (no claim, no reference, no holder data). */
  exportCsv(staff: StaffProfile, query: ExportQuery): Promise<{ csv: string; rows: number }>;
  get(staff: StaffProfile, caseId: string): Promise<RecoveryCaseView>;
  /** The case's audit, in the order written (recovery_case_events). */
  events(staff: StaffProfile, caseId: string): Promise<RecoveryCaseEventView[]>;
  approve(
    staff: StaffProfile,
    caseId: string,
    input?: ApproveInput,
  ): Promise<{ recoveryCase: RecoveryCaseView; offers: RecoveryOffer[] }>;
  refreshOffer(
    staff: StaffProfile,
    caseId: string,
    credentialId: string,
  ): Promise<{ recoveryCase: RecoveryCaseView; offer: RecoveryOffer }>;
  cancel(staff: StaffProfile, caseId: string): Promise<RecoveryCaseView>;
  /**
   * The wallet endpoint, inside the transaction that signs a credential: if it is a recovery replacement, it is
   * redeemed, and the last replacement of a case completes it. Nothing for any other credential.
   */
  recordRedemption(tx: Executor, credentialId: string, at: Date): Promise<void>;
}

export interface RecoveryCasesServiceOptions {
  credentials: CredentialsService;
  offers: CredentialOffersService;
  /** RECOVERY_CASE_TTL_HOURS: how long an unapproved case stays open (default 168 = 7 days). */
  ttlHours: number;
  /** The recovery request mailbox (Decision 091); without it a code is refused (404). */
  requests?: RecoveryRequestsService;
  now?: () => Date;
}

export const recoveryCaseNotFound = () =>
  new AppError(404, 'RECOVERY_CASE_NOT_FOUND', 'Recovery case not found');
const caseExpired = () =>
  new AppError(409, 'RECOVERY_CASE_EXPIRED', 'This recovery case expired before it was approved');
const caseNotOpen = (status: RecoveryCaseStatus) =>
  new AppError(409, 'RECOVERY_CASE_NOT_OPEN', `This recovery case is ${status}`, { status });
const invalidCursor = () => new AppError(400, 'INVALID_CURSOR', 'Invalid cursor');

const ROUTE_APPROVE = 'POST /api/v1/recovery-cases/:caseId/approve';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The keyset cursor of the list: base64url JSON { o: openedAt ISO, i: id }, read strictly. */
export function encodeCursor(openedAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ o: openedAt.toISOString(), i: id })).toString('base64url');
}
export function decodeCursor(cursor: string): { openedAt: Date; id: string } {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(cursor)) throw invalidCursor();
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidCursor();
  const { o, i, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || typeof o !== 'string' || typeof i !== 'string')
    throw invalidCursor();
  const openedAt = new Date(o);
  if (Number.isNaN(openedAt.getTime()) || openedAt.toISOString() !== o || !UUID.test(i))
    throw invalidCursor();
  if (encodeCursor(openedAt, i) !== cursor) throw invalidCursor(); // canonical only
  return { openedAt, id: i };
}

type EventInput = {
  caseId: string;
  orgId: string;
  eventType: RecoveryEventType;
  staffId: string | null;
  credentialIds?: string[];
  itemCount?: number;
  /** details_corrected only: claim names. */
  changedFields?: string[];
  at: Date;
};

/** THE writer of the recovery audit: field by field, never a spread of anything else. */
async function audit(executor: Pick<Db, 'insert'>, event: EventInput): Promise<void> {
  await executor.insert(recoveryCaseEvents).values({
    caseId: event.caseId,
    orgId: event.orgId,
    eventType: event.eventType,
    staffId: event.staffId,
    credentialIds: event.credentialIds ?? [],
    itemCount: event.itemCount ?? null,
    changedFields: event.changedFields ?? [],
    createdAt: event.at,
  });
}

/** Masking rule (holders.service.ts): only the last 4 characters of an ID number leave the server. */
const idNumberLast4 = sql<
  string | null
>`right(coalesce(${holders.claims}->>'id_document_number', ${holders.claims}->>'nic_number'), 4)`;

const replacements = alias(credentialRecords, 'replacement');

/** One CSV cell: ids, ISO times, codes and counts only; quoted when needed, never a formula. */
const csvCell = (value: string | number | boolean | null): string => {
  if (value === null) return '';
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function createRecoveryCasesService(
  db: Db,
  options: RecoveryCasesServiceOptions,
): RecoveryCasesService {
  const now = options.now ?? (() => new Date());
  const { credentials, offers } = options;

  /**
   * Lazy expiry (no scheduler): every opened case of the organisation past expires_at becomes `expired`, with its audit
   * entry. Runs before every read and write of the organisation's cases.
   */
  const expireOverdue = async (tx: Executor, orgId: string, at: Date) => {
    const expired = await tx
      .update(recoveryCases)
      .set({ status: 'expired', expiredAt: at, version: sql`${recoveryCases.version} + 1` })
      .where(
        and(
          eq(recoveryCases.orgId, orgId),
          eq(recoveryCases.status, 'opened'),
          lte(recoveryCases.expiresAt, at),
        ),
      )
      .returning({ id: recoveryCases.id });
    for (const { id } of expired)
      await audit(tx, { caseId: id, orgId, eventType: 'case_expired', staffId: null, at });
  };

  /** A case of the staff member's organisation (404 otherwise), locked FOR UPDATE unless `lock` is false. */
  const loadCase = async (
    tx: Executor,
    staff: StaffProfile,
    caseId: string,
    lock = true,
  ): Promise<RecoveryCase> => {
    const query = tx
      .select()
      .from(recoveryCases)
      .where(and(eq(recoveryCases.id, caseId), eq(recoveryCases.orgId, staff.issuer.id)));
    const [found] = lock ? await query.for('update') : await query;
    if (!found) throw recoveryCaseNotFound();
    return found;
  };

  const view = async (
    executor: Pick<Db, 'select'>,
    row: RecoveryCase,
    at: Date,
  ): Promise<RecoveryCaseView> => {
    const staffIds = [row.openedBy, row.approvedBy, row.cancelledBy].filter(
      (id): id is string => id !== null,
    );
    const [staffRows, items, holderRows, recoveryRequest] = await Promise.all([
      executor
        .select({ id: organisationStaff.id, displayName: organisationStaff.displayName })
        .from(organisationStaff)
        .where(inArray(organisationStaff.id, staffIds)),
      executor
        .select({
          credentialId: recoveryCaseCredentials.credentialId,
          credentialType: credentialRecords.credentialType,
          oldStatus: credentialRecords.status,
          revokedAt: credentialRecords.revokedAt,
          revocationReason: credentialRecords.revocationReason,
          replacementCredentialId: recoveryCaseCredentials.replacementCredentialId,
          replacementStatus: replacements.status,
          replacementIssuedAt: replacements.issuedAt,
          replacementKey: replacements.holderKeyThumbprint,
          redeemedAt: recoveryCaseCredentials.redeemedAt,
          offerId: credentialOffers.id,
          offerExpiresAt: credentialOffers.expiresAt,
          offerRedeemedAt: credentialOffers.redeemedAt,
          offerInvalidatedAt: credentialOffers.invalidatedAt,
        })
        .from(recoveryCaseCredentials)
        .innerJoin(
          credentialRecords,
          eq(credentialRecords.id, recoveryCaseCredentials.credentialId),
        )
        .leftJoin(
          credentialOffers,
          eq(credentialOffers.id, recoveryCaseCredentials.replacementOfferId),
        )
        .leftJoin(
          replacements,
          eq(replacements.id, recoveryCaseCredentials.replacementCredentialId),
        )
        .where(eq(recoveryCaseCredentials.caseId, row.id))
        .orderBy(asc(recoveryCaseCredentials.credentialId)),
      executor
        .select({
          id: holders.id,
          fullName: holders.fullName,
          externalRef: holders.externalRef,
          recordType: holders.recordType,
          idNumberLast4,
        })
        .from(recoveryCaseCredentials)
        .innerJoin(
          credentialRecords,
          eq(credentialRecords.id, recoveryCaseCredentials.credentialId),
        )
        .innerJoin(holders, eq(holders.id, credentialRecords.holderId))
        .where(eq(recoveryCaseCredentials.caseId, row.id))
        .groupBy(holders.id)
        .orderBy(asc(holders.fullName), asc(holders.id)),
      options.requests?.linkedRequest(executor, row.id) ?? Promise.resolve(null),
    ]);
    const staffById = new Map(staffRows.map((s) => [s.id, s]));
    const ref = (id: string | null) => (id ? (staffById.get(id) ?? null) : null);
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    return {
      id: row.id,
      status: row.status,
      identityCheckMethod: row.identityCheckMethod,
      identityCheckReference: row.identityCheckReference,
      openedBy: ref(row.openedBy),
      openedAt: row.openedAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      approvedBy: ref(row.approvedBy),
      approvedAt: iso(row.approvedAt),
      cancelledBy: ref(row.cancelledBy),
      cancelledAt: iso(row.cancelledAt),
      completedAt: iso(row.completedAt),
      expiredAt: iso(row.expiredAt),
      version: row.version,
      credentials: items.map((item) => {
        const offer =
          item.offerId && item.offerExpiresAt
            ? {
                offerId: item.offerId,
                status: offerStatus(
                  {
                    redeemedAt: item.offerRedeemedAt,
                    invalidatedAt: item.offerInvalidatedAt,
                    expiresAt: item.offerExpiresAt,
                  },
                  at,
                ),
                expiresAt: item.offerExpiresAt.toISOString(),
              }
            : null;
        const collected = item.redeemedAt !== null && item.replacementCredentialId !== null;
        return {
          credentialId: item.credentialId,
          credentialType: item.credentialType,
          oldStatus: item.oldStatus,
          revokedAt: iso(item.revokedAt),
          revocationReason: item.revocationReason,
          replacementCredentialId: item.replacementCredentialId,
          offer,
          offerState: collected ? 'redeemed' : offer ? replacementOfferState(offer.status) : null,
          redeemedAt: iso(item.redeemedAt),
          replacement:
            item.replacementCredentialId && item.replacementStatus
              ? {
                  credentialId: item.replacementCredentialId,
                  status: item.replacementStatus,
                  issuedAt: iso(item.replacementIssuedAt),
                  keyFingerprint: keyFingerprint(item.replacementKey),
                }
              : null,
          replacedBy: collected ? item.replacementCredentialId : null,
        };
      }),
      holders: holderRows,
      recoveryRequest,
    };
  };

  const toOffer = (
    credentialId: string,
    created: Awaited<ReturnType<CredentialOffersService['createOfferWithin']>>,
  ): RecoveryOffer => ({
    credentialId,
    replacementCredentialId: created.credentialId,
    offerId: created.offerId,
    expiresAt: created.expiresAt,
    expiresInSeconds: created.expiresInSeconds,
    qrContent: created.qrContent,
  });

  /** One transaction that first expires the organisation's overdue cases (their audit is kept even if `run` fails). */
  const withCases = async <T>(
    staff: StaffProfile,
    run: (tx: Executor, at: Date) => Promise<T>,
  ): Promise<T> => {
    const at = now();
    await db.transaction((tx) => expireOverdue(tx, staff.issuer.id, at));
    return db.transaction((tx) => run(tx, at));
  };

  const getCase = (staff: StaffProfile, caseId: string) =>
    withCases(staff, async (tx, at) => view(tx, await loadCase(tx, staff, caseId, false), at));

  return {
    async open(staff, input) {
      const problem = referenceProblem(input.identityCheckReference);
      if (problem)
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid identity check reference', [
          { path: 'identityCheckReference', message: problem },
        ]);
      const ids = [...new Set(input.credentialIds.map((id) => id.toLowerCase()))].sort();
      const caseId = await withCases(staff, async (tx, at) => {
        // Locked in id order (no deadlock between two cases with the same credentials)
        const rows = await tx
          .select()
          .from(credentialRecords)
          .where(
            and(
              inArray(credentialRecords.id, ids),
              eq(credentialRecords.issuerId, staff.issuer.id),
            ),
          )
          .orderBy(asc(credentialRecords.id))
          .for('update');
        if (rows.length !== ids.length) throw credentialNotFound(); // another organisation's looks the same
        for (const row of rows) {
          if (row.status === 'revoked')
            throw new AppError(
              409,
              'CREDENTIAL_ALREADY_REVOKED',
              'This credential is already revoked',
              {
                credentialId: row.id,
              },
            );
          if (row.status === 'superseded')
            throw new AppError(409, 'CREDENTIAL_SUPERSEDED', 'This credential has been replaced', {
              credentialId: row.id,
            });
          if (row.status !== 'valid' || row.holderKeyThumbprint === null)
            throw new AppError(
              409,
              'CREDENTIAL_NOT_RECOVERABLE',
              'Only a credential that was delivered to a wallet can be recovered',
              { credentialId: row.id },
            );
          if (row.expiresAt <= at)
            throw new AppError(409, 'CREDENTIAL_EXPIRED', 'This credential has expired', {
              credentialId: row.id,
            });
        }
        const [busy] = await tx
          .select({ credentialId: recoveryCaseCredentials.credentialId })
          .from(recoveryCaseCredentials)
          .where(
            and(
              inArray(recoveryCaseCredentials.credentialId, ids),
              eq(recoveryCaseCredentials.caseActive, true),
            ),
          )
          .limit(1);
        if (busy)
          throw new AppError(
            409,
            'CREDENTIAL_IN_RECOVERY_CASE',
            'This credential is already in an open recovery case',
            { credentialId: busy.credentialId },
          );
        const [created] = await tx
          .insert(recoveryCases)
          .values({
            orgId: staff.issuer.id,
            identityCheckMethod: input.identityCheckMethod,
            identityCheckReference: input.identityCheckReference,
            openedBy: staff.id,
            openedAt: at,
            expiresAt: new Date(at.getTime() + options.ttlHours * 3_600_000),
          })
          .returning({ id: recoveryCases.id });
        await tx.insert(recoveryCaseCredentials).values(
          rows.map((row) => ({
            caseId: created!.id,
            credentialId: row.id,
            orgId: staff.issuer.id,
            oldHolderKeyThumbprint: row.holderKeyThumbprint!,
          })),
        );
        await audit(tx, {
          caseId: created!.id,
          orgId: staff.issuer.id,
          eventType: 'case_opened',
          staffId: staff.id,
          credentialIds: ids,
          at,
        });
        if (input.recoveryRequestCode !== undefined) {
          if (!options.requests)
            throw new AppError(404, 'RECOVERY_REQUEST_NOT_FOUND', 'Recovery request not found');
          await options.requests.linkWithin(tx, input.recoveryRequestCode, {
            caseId: created!.id,
            orgId: staff.issuer.id,
            staffId: staff.id,
            at,
          });
        }
        return created!.id;
      });
      return getCase(staff, caseId);
    },

    async list(staff, query) {
      return withCases(staff, async (tx) => {
        const where: SQL[] = [eq(recoveryCases.orgId, staff.issuer.id)];
        if (query.status) where.push(eq(recoveryCases.status, query.status));
        if (query.queue)
          where.push(inArray(recoveryCases.status, [...RECOVERY_QUEUES[query.queue]]));
        if (query.q) {
          const pattern = likePattern(query.q);
          // the issuer's own holder records, through the case's credentials
          where.push(
            sql`exists (select 1 from recovery_case_credentials rcc
              join credential_records cr on cr.id = rcc.credential_id
              join holders h on h.id = cr.holder_id
              where rcc.case_id = "recovery_cases"."id"
                and (lower(h.full_name) like ${pattern} escape '\\' or lower(h.external_ref) like ${pattern} escape '\\'))`,
          );
        }
        if (query.cursor) {
          const { openedAt, id } = decodeCursor(query.cursor);
          where.push(
            or(
              lt(recoveryCases.openedAt, openedAt),
              and(eq(recoveryCases.openedAt, openedAt), lt(recoveryCases.id, id)),
            )!,
          );
        }
        const rows = await tx
          .select({
            id: recoveryCases.id,
            status: recoveryCases.status,
            identityCheckMethod: recoveryCases.identityCheckMethod,
            openedBy: recoveryCases.openedBy,
            openedAt: recoveryCases.openedAt,
            expiresAt: recoveryCases.expiresAt,
            openedByName: organisationStaff.displayName,
            credentialCount: count(recoveryCaseCredentials.credentialId),
          })
          .from(recoveryCases)
          .leftJoin(organisationStaff, eq(organisationStaff.id, recoveryCases.openedBy))
          .leftJoin(recoveryCaseCredentials, eq(recoveryCaseCredentials.caseId, recoveryCases.id))
          .where(and(...where))
          .groupBy(recoveryCases.id, organisationStaff.displayName)
          .orderBy(desc(recoveryCases.openedAt), desc(recoveryCases.id))
          .limit(query.limit + 1);
        const page = rows.slice(0, query.limit);
        const last = page.at(-1);
        const [holderRows, statusCounts] = await Promise.all([
          page.length === 0
            ? Promise.resolve([])
            : tx
                .select({
                  caseId: recoveryCaseCredentials.caseId,
                  fullName: holders.fullName,
                  externalRef: holders.externalRef,
                })
                .from(recoveryCaseCredentials)
                .innerJoin(
                  credentialRecords,
                  eq(credentialRecords.id, recoveryCaseCredentials.credentialId),
                )
                .innerJoin(holders, eq(holders.id, credentialRecords.holderId))
                .where(
                  inArray(
                    recoveryCaseCredentials.caseId,
                    page.map((p) => p.id),
                  ),
                )
                .groupBy(recoveryCaseCredentials.caseId, holders.id)
                .orderBy(asc(holders.fullName), asc(holders.externalRef)),
          tx
            .select({ status: recoveryCases.status, n: count() })
            .from(recoveryCases)
            .where(eq(recoveryCases.orgId, staff.issuer.id))
            .groupBy(recoveryCases.status),
        ]);
        const counts = Object.fromEntries(
          RECOVERY_QUEUE_NAMES.map((queue) => [
            queue,
            statusCounts
              .filter((c) => (RECOVERY_QUEUES[queue] as readonly string[]).includes(c.status))
              .reduce((sum, c) => sum + c.n, 0),
          ]),
        ) as Record<RecoveryQueue, number>;
        return {
          counts,
          cases: page.map((row) => ({
            id: row.id,
            status: row.status,
            identityCheckMethod: row.identityCheckMethod,
            openedBy: row.openedByName ? { id: row.openedBy, displayName: row.openedByName } : null,
            openedAt: row.openedAt.toISOString(),
            expiresAt: row.expiresAt.toISOString(),
            credentialCount: row.credentialCount,
            holders: holderRows
              .filter((h) => h.caseId === row.id)
              .map((h) => ({ fullName: h.fullName, externalRef: h.externalRef })),
          })),
          nextCursor:
            rows.length > query.limit && last ? encodeCursor(last.openedAt, last.id) : null,
        };
      });
    },

    get: getCase,

    async events(staff, caseId) {
      return withCases(staff, async (tx) => {
        const found = await loadCase(tx, staff, caseId, false);
        const rows = await tx
          .select({
            eventType: recoveryCaseEvents.eventType,
            staffId: recoveryCaseEvents.staffId,
            staffName: organisationStaff.displayName,
            credentialIds: recoveryCaseEvents.credentialIds,
            itemCount: recoveryCaseEvents.itemCount,
            changedFields: recoveryCaseEvents.changedFields,
            createdAt: recoveryCaseEvents.createdAt,
          })
          .from(recoveryCaseEvents)
          .leftJoin(organisationStaff, eq(organisationStaff.id, recoveryCaseEvents.staffId))
          .where(eq(recoveryCaseEvents.caseId, found.id))
          .orderBy(asc(recoveryCaseEvents.id));
        return rows.map((row) => ({
          eventType: row.eventType,
          staff:
            row.staffId && row.staffName ? { id: row.staffId, displayName: row.staffName } : null,
          credentialIds: row.credentialIds,
          itemCount: row.itemCount,
          changedFields: row.changedFields,
          createdAt: row.createdAt.toISOString(),
        }));
      });
    },

    async approve(staff, caseId, input = {}) {
      const at = now();
      const corrections = new Map(
        (input.corrections ?? []).map((c) => [c.credentialId.toLowerCase(), c.claims]),
      );
      await db.transaction((tx) => expireOverdue(tx, staff.issuer.id, at));
      // Four eyes: refused (403) AND recorded, in a transaction of its own (the refusal changes nothing else)
      const selfApproval = await db.transaction(async (tx) => {
        const found = await loadCase(tx, staff, caseId);
        if (found.status === 'expired') throw caseExpired();
        if (found.status !== 'opened') throw caseNotOpen(found.status);
        if (found.openedBy !== staff.id) return false;
        await audit(tx, {
          caseId: found.id,
          orgId: found.orgId,
          eventType: 'approval_refused',
          staffId: staff.id,
          at,
        });
        return true;
      });
      if (selfApproval)
        throw new AppError(
          403,
          'SELF_APPROVAL_FORBIDDEN',
          'A recovery case must be approved by another administrator than the one who opened it',
        );

      const mailboxKey = (await options.requests?.mailboxKey()) ?? null; // before the transaction (PGlite)
      const result = await db.transaction(async (tx) => {
        const found = await loadCase(tx, staff, caseId);
        /* v8 ignore next -- changed between the two transactions (another approval or a cancel won) */
        if (found.status !== 'opened') throw caseNotOpen(found.status);
        const items = await tx
          .select()
          .from(recoveryCaseCredentials)
          .where(eq(recoveryCaseCredentials.caseId, found.id))
          .orderBy(asc(recoveryCaseCredentials.credentialId));
        const outside = [...corrections.keys()].filter(
          (id) => !items.some((item) => item.credentialId === id),
        );
        if (outside.length > 0)
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Corrections for a credential outside the case',
            [
              {
                path: 'corrections',
                message: 'every credentialId must be a credential of this case',
              },
            ],
          );
        const recovered: Awaited<ReturnType<CredentialsService['recoverWithin']>>[] = [];
        const created: RecoveryOffer[] = [];
        for (const item of items) {
          // revoked (device_lost) + a pending replacement with the same claims; 409 if it changed since opening
          const done = await credentials.recoverWithin(
            tx,
            staff,
            item.credentialId,
            at,
            corrections.get(item.credentialId),
          );
          await tx
            .insert(holderKeyDeactivations)
            .values({
              keyThumbprint: done.oldHolderKeyThumbprint,
              orgId: found.orgId,
              caseId: found.id,
              deactivatedAt: at,
              reason: 'device_lost',
            })
            .onConflictDoNothing();
          const offer = await offers.createOfferWithin(tx, staff, done.replacementId, at);
          await tx
            .update(recoveryCaseCredentials)
            .set({ replacementCredentialId: done.replacementId, replacementOfferId: offer.offerId })
            .where(
              and(
                eq(recoveryCaseCredentials.caseId, found.id),
                eq(recoveryCaseCredentials.credentialId, item.credentialId),
              ),
            );
          recovered.push(done);
          created.push(toOffer(item.credentialId, offer));
        }
        await tx
          .update(recoveryCases)
          .set({
            status: 'approved',
            approvedBy: staff.id,
            approvedAt: at,
            version: sql`${recoveryCases.version} + 1`,
          })
          .where(and(eq(recoveryCases.id, found.id), eq(recoveryCases.status, 'opened')));
        const base = { caseId: found.id, orgId: found.orgId, staffId: staff.id, at };
        await audit(tx, { ...base, eventType: 'case_approved' });
        await audit(tx, { ...base, eventType: 'keys_deactivated', itemCount: recovered.length });
        await audit(tx, {
          ...base,
          eventType: 'credentials_revoked',
          credentialIds: recovered.map((r) => r.credentialId),
        });
        await audit(tx, {
          ...base,
          eventType: 'offers_created',
          credentialIds: recovered.map((r) => r.replacementId),
        });
        // which fields were corrected, per credential: names only (migration 0032)
        for (const done of recovered)
          if (done.correctedFields.length > 0)
            await audit(tx, {
              ...base,
              eventType: 'details_corrected',
              credentialIds: [done.credentialId],
              changedFields: done.correctedFields,
            });
        // the same offers, encrypted, for the wallet's request linked to the case (Decision 091)
        await options.requests?.attachWithin(tx, found.id, found.orgId, created, at, mailboxKey);
        return { recovered, created, orgId: found.orgId };
      });
      // committed: wallets subscribed to the old credentials pull their status (revoked)
      for (const done of result.recovered)
        credentials.announceStatusChange({
          issuerId: done.issuerId,
          credentialId: done.credentialId,
          route: ROUTE_APPROVE,
        });
      return { recoveryCase: await getCase(staff, caseId), offers: result.created };
    },

    async refreshOffer(staff, caseId, credentialId) {
      const mailboxKey = (await options.requests?.mailboxKey()) ?? null; // before the transaction (PGlite)
      const offer = await withCases(staff, async (tx, at) => {
        const found = await loadCase(tx, staff, caseId);
        if (found.status !== 'approved') throw caseNotOpen(found.status);
        const [item] = await tx
          .select({
            replacementCredentialId: recoveryCaseCredentials.replacementCredentialId,
            redeemedAt: recoveryCaseCredentials.redeemedAt,
            offerId: credentialOffers.id,
            expiresAt: credentialOffers.expiresAt,
            offerRedeemedAt: credentialOffers.redeemedAt,
            invalidatedAt: credentialOffers.invalidatedAt,
          })
          .from(recoveryCaseCredentials)
          .innerJoin(
            credentialOffers,
            eq(credentialOffers.id, recoveryCaseCredentials.replacementOfferId),
          )
          .where(
            and(
              eq(recoveryCaseCredentials.caseId, found.id),
              eq(recoveryCaseCredentials.credentialId, credentialId.toLowerCase()),
            ),
          );
        if (!item) throw credentialNotFound();
        if (item.redeemedAt !== null || item.offerRedeemedAt !== null)
          throw new AppError(
            409,
            'REPLACEMENT_ALREADY_REDEEMED',
            'The replacement was already collected by a wallet',
          );
        const status = offerStatus(
          {
            redeemedAt: item.offerRedeemedAt,
            invalidatedAt: item.invalidatedAt,
            expiresAt: item.expiresAt,
          },
          at,
        );
        if (status === 'active')
          throw new AppError(
            409,
            'OFFER_STILL_ACTIVE',
            'The current offer can still be used: a new one is only made after it expired',
          );
        // the old offer can never be used again, whatever its state
        await tx
          .update(credentialOffers)
          .set({ invalidatedAt: at, invalidationReason: 'replaced' })
          .where(
            and(eq(credentialOffers.id, item.offerId), isNull(credentialOffers.invalidatedAt)),
          );
        const created = await offers.createOfferWithin(
          tx,
          staff,
          item.replacementCredentialId!,
          at,
        );
        await tx
          .update(recoveryCaseCredentials)
          .set({ replacementOfferId: created.offerId })
          .where(
            and(
              eq(recoveryCaseCredentials.caseId, found.id),
              eq(recoveryCaseCredentials.credentialId, credentialId.toLowerCase()),
            ),
          );
        await tx
          .update(recoveryCases)
          .set({ version: sql`${recoveryCases.version} + 1` })
          .where(eq(recoveryCases.id, found.id));
        await audit(tx, {
          caseId: found.id,
          orgId: found.orgId,
          eventType: 'offer_refreshed',
          staffId: staff.id,
          credentialIds: [item.replacementCredentialId!],
          at,
        });
        const refreshed = toOffer(credentialId.toLowerCase(), created);
        await options.requests?.attachWithin(
          tx,
          found.id,
          found.orgId,
          [refreshed],
          at,
          mailboxKey,
        );
        return refreshed;
      });
      return { recoveryCase: await getCase(staff, caseId), offer };
    },

    async cancel(staff, caseId) {
      await withCases(staff, async (tx, at) => {
        const found = await loadCase(tx, staff, caseId);
        if (found.status === 'expired') throw caseExpired();
        if (found.status !== 'opened') throw caseNotOpen(found.status);
        if (found.openedBy !== staff.id && staff.role !== 'issuer_admin')
          throw new AppError(
            403,
            'FORBIDDEN',
            'Only the staff member who opened the case or an administrator can cancel it',
          );
        await tx
          .update(recoveryCases)
          .set({
            status: 'cancelled',
            cancelledBy: staff.id,
            cancelledAt: at,
            version: sql`${recoveryCases.version} + 1`,
          })
          .where(eq(recoveryCases.id, found.id));
        await audit(tx, {
          caseId: found.id,
          orgId: found.orgId,
          eventType: 'case_cancelled',
          staffId: staff.id,
          at,
        });
      });
      return getCase(staff, caseId);
    },

    async candidates(staff, holderId) {
      const at = now();
      const [holder] = await db
        .select({
          id: holders.id,
          fullName: holders.fullName,
          externalRef: holders.externalRef,
          recordType: holders.recordType,
          idNumberLast4,
        })
        .from(holders)
        .where(and(eq(holders.id, holderId), eq(holders.issuerId, staff.issuer.id)));
      if (!holder) throw new AppError(404, 'HOLDER_NOT_FOUND', 'Holder not found');
      const rows = await db
        .select({
          credentialId: credentialRecords.id,
          credentialType: credentialRecords.credentialType,
          issuedAt: credentialRecords.issuedAt,
          expiresAt: credentialRecords.expiresAt,
          busy: sql<boolean>`exists (select 1 from recovery_case_credentials rcc
            where rcc.credential_id = "credential_records"."id" and rcc.case_active)`,
        })
        .from(credentialRecords)
        .where(
          and(
            eq(credentialRecords.holderId, holder.id),
            eq(credentialRecords.issuerId, staff.issuer.id),
            eq(credentialRecords.status, 'valid'),
            sql`${credentialRecords.holderKeyThumbprint} is not null`,
            gt(credentialRecords.expiresAt, at),
          ),
        )
        .orderBy(desc(credentialRecords.issuedAt), asc(credentialRecords.id));
      return {
        holder,
        credentials: rows.map((row) => ({
          credentialId: row.credentialId,
          credentialType: row.credentialType,
          issuedAt: row.issuedAt?.toISOString() ?? null,
          expiresAt: row.expiresAt.toISOString(),
          inRecoveryCase: Boolean(row.busy),
        })),
      };
    },

    async credentialClaims(staff, caseId, credentialId) {
      return withCases(staff, async (tx) => {
        const found = await loadCase(tx, staff, caseId, false);
        if (found.status !== 'opened') throw caseNotOpen(found.status);
        const [item] = await tx
          .select({
            credentialId: credentialRecords.id,
            credentialType: credentialRecords.credentialType,
            claims: credentialRecords.claimsSnapshot,
          })
          .from(recoveryCaseCredentials)
          .innerJoin(
            credentialRecords,
            eq(credentialRecords.id, recoveryCaseCredentials.credentialId),
          )
          .where(
            and(
              eq(recoveryCaseCredentials.caseId, found.id),
              eq(recoveryCaseCredentials.credentialId, credentialId.toLowerCase()),
            ),
          );
        if (!item) throw credentialNotFound();
        return item;
      });
    },

    async exportCsv(staff, query) {
      return withCases(staff, async (tx) => {
        const rows = await tx
          .select({
            id: recoveryCases.id,
            status: recoveryCases.status,
            method: recoveryCases.identityCheckMethod,
            openedAt: recoveryCases.openedAt,
            approvedAt: recoveryCases.approvedAt,
            completedAt: recoveryCases.completedAt,
            cancelledAt: recoveryCases.cancelledAt,
            expiredAt: recoveryCases.expiredAt,
            openedBy: recoveryCases.openedBy,
            approvedBy: recoveryCases.approvedBy,
            cancelledBy: recoveryCases.cancelledBy,
            credentialCount: sql<number>`(select count(*)::int from recovery_case_credentials rcc where rcc.case_id = "recovery_cases"."id")`,
            collectedCount: sql<number>`(select count(*)::int from recovery_case_credentials rcc where rcc.case_id = "recovery_cases"."id" and rcc.redeemed_at is not null)`,
            correctedCount: sql<number>`(select count(*)::int from recovery_case_events e where e.case_id = "recovery_cases"."id" and e.event_type = 'details_corrected')`,
            linked: sql<boolean>`exists (select 1 from recovery_case_requests r where r.case_id = "recovery_cases"."id")`,
          })
          .from(recoveryCases)
          .where(
            and(
              eq(recoveryCases.orgId, staff.issuer.id),
              gte(recoveryCases.openedAt, query.from),
              lt(recoveryCases.openedAt, query.to),
            ),
          )
          .orderBy(asc(recoveryCases.openedAt), asc(recoveryCases.id))
          .limit(EXPORT_MAX_ROWS + 1);
        if (rows.length > EXPORT_MAX_ROWS)
          throw new AppError(
            400,
            'EXPORT_TOO_LARGE',
            `More than ${EXPORT_MAX_ROWS} cases in this period: choose a shorter one`,
          );
        const iso = (d: Date | null) => d?.toISOString() ?? null;
        const lines = [
          EXPORT_COLUMNS.join(','),
          ...rows.map((row) =>
            [
              row.id,
              row.status,
              row.method,
              iso(row.openedAt),
              iso(row.approvedAt),
              iso(row.completedAt),
              iso(row.cancelledAt),
              iso(row.expiredAt),
              row.credentialCount,
              row.collectedCount,
              row.correctedCount,
              Boolean(row.linked),
              row.openedBy,
              row.approvedBy,
              row.cancelledBy,
            ]
              .map(csvCell)
              .join(','),
          ),
        ];
        return { csv: `${lines.join('\r\n')}\r\n`, rows: rows.length };
      });
    },

    async recordRedemption(tx, credentialId, at) {
      const [redeemed] = await tx
        .update(recoveryCaseCredentials)
        .set({ redeemedAt: at })
        .where(
          and(
            eq(recoveryCaseCredentials.replacementCredentialId, credentialId),
            isNull(recoveryCaseCredentials.redeemedAt),
          ),
        )
        .returning({
          caseId: recoveryCaseCredentials.caseId,
          orgId: recoveryCaseCredentials.orgId,
        });
      if (!redeemed) return; // not a recovery replacement
      const base = { caseId: redeemed.caseId, orgId: redeemed.orgId, staffId: null, at };
      await audit(tx, {
        ...base,
        eventType: 'replacement_redeemed',
        credentialIds: [credentialId],
      });
      const [open] = await tx
        .select({ n: count() })
        .from(recoveryCaseCredentials)
        .where(
          and(
            eq(recoveryCaseCredentials.caseId, redeemed.caseId),
            isNull(recoveryCaseCredentials.redeemedAt),
          ),
        );
      if ((open?.n ?? 0) > 0) return;
      const completed = await tx
        .update(recoveryCases)
        .set({ status: 'completed', completedAt: at, version: sql`${recoveryCases.version} + 1` })
        .where(and(eq(recoveryCases.id, redeemed.caseId), eq(recoveryCases.status, 'approved')))
        .returning({ id: recoveryCases.id });
      if (completed.length > 0) await audit(tx, { ...base, eventType: 'case_completed' });
    },
  };
}
