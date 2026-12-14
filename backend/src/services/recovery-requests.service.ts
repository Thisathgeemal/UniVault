/**
 * The recovery request mailbox (FR-WAL-04, holder side; Decision 091; docs/security/device-recovery.md §10).
 *
 * A NEW phone cannot be found by an issuer: UniVault has no holder accounts. So the phone starts a pseudonymous request:
 *
 *   create(jwk)           wallet, no login: an ES256 request public key → { id, publicCode RQ-XXXX-XXXX, expiresAt }
 *   linkWithin(tx, …)     issuer staff, inside the transaction that OPENS a recovery case: the typed code must name an
 *                         open request (else the same 404 as an unknown code); a case links at most one request, a
 *                         request any number of cases (one per issuer)
 *   attachWithin(tx, …)   inside the transaction that APPROVES (or refreshes) the case: the replacement offers, their QR
 *                         content ENCRYPTED with the data key 'recovery-mailbox' (never the plain code)
 *   poll(id, proof)       wallet: a DPoP-style proof signed by the request key (htm GET, htu, iat ±60 s, jti once) →
 *                         the items of every linked case; an offer for an approved, unredeemed item: the attached one
 *                         while it is usable, otherwise a NEW one (the old one invalidated as 'replaced'), made on the
 *                         approving administrator's approval and attached in its place
 *   cancel(id, proof)     wallet: closes the request (fulfilled when a linked case was completed, else cancelled)
 *   purge(at)             the scheduler: open requests past expires_at → expired; attached offers of closed requests deleted
 *
 * Without a valid proof → 401 (`RECOVERY_REQUEST_PROOF_INVALID`, a fixed text); an unknown, expired or someone else's
 * request (a valid proof by another key) → the same 404. Nothing about the holder is stored: a public key, a code and
 * times. Logs and the audit (recovery_request_events) carry ids, types and counts; never the code, key, proof or offer.
 */
import { createCipheriv, createDecipheriv, randomBytes, randomInt } from 'node:crypto';
import {
  computeEcJwkThumbprint,
  HolderJwkError,
  validateHolderPublicJwk,
} from '@univault/crypto-core';
import { recoveryCodeFrom } from '@univault/claims-validation';
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  credentialOffers,
  credentialRecords,
  holderKeyDeactivations,
  issuanceDpopProofs,
  organisations,
  RECOVERY_REQUEST_EVENT_TYPES,
  recoveryCaseCredentials,
  recoveryCaseRequests,
  recoveryCases,
  recoveryRequestEvents,
  recoveryRequestOffers,
  recoveryRequests,
  type RecoveryRequest,
} from '../db/schema.js';
import type { DataKey } from '../keys/key-store.js';
import { AppError } from '../lib/errors.js';
import { offerStatus, type CredentialOffersService } from './credential-offers.service.js';
import { DpopProofError, hashBase64Url, verifyDpopProof } from './dpop-proof.js';

export const RECOVERY_MAILBOX_DATA_KEY = 'recovery-mailbox';
export type RecoveryRequestStatus = RecoveryRequest['status'];
export type RecoveryRequestEventType = (typeof RECOVERY_REQUEST_EVENT_TYPES)[number];
/** The case statuses a wallet sees (an overdue opened case already counts as expired). */
export type MailboxCaseStatus = 'opened' | 'approved' | 'completed' | 'cancelled' | 'expired';

/** Where the wallet endpoints are, below the API prefix (the proofs' htu). */
export const WALLET_REQUESTS_PATH = '/api/v1/wallet/recovery-requests';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEALED = /^v1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{24,})$/;

type Tx = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;
type CaseTx = Pick<Db, 'select' | 'insert' | 'update'>;

export interface MailboxItem {
  /** Stable for the wallet, without exposing the case or the old credential's id. */
  itemId: string;
  issuerName: string;
  credentialType: string;
  caseStatus: MailboxCaseStatus;
  /** The credential offer URI (QR content) of an approved item not yet collected; null otherwise. */
  offer: string | null;
  /** True once the replacement was collected by a wallet. */
  restored: boolean;
  /** The old credential and when its key was switched off: from the approval on. */
  replaced: { credentialType: string; deactivatedAt: string } | null;
}

export interface MailboxView {
  status: RecoveryRequestStatus;
  expiresAt: string;
  items: MailboxItem[];
}

export interface AttachedOffer {
  credentialId: string;
  offerId: string;
  qrContent: string;
}

export interface RecoveryRequestsService {
  create(jwk: unknown): Promise<{ id: string; publicCode: string; expiresAt: string }>;
  poll(id: string, proof: string | undefined): Promise<MailboxView>;
  cancel(id: string, proof: string | undefined): Promise<{ status: RecoveryRequestStatus }>;
  /** Links the open request with `code` to a case being opened (inside its transaction); 404 otherwise. */
  linkWithin(
    tx: CaseTx,
    code: string,
    link: { caseId: string; orgId: string; staffId: string; at: Date },
  ): Promise<void>;
  /**
   * The mailbox's data key, loaded BEFORE a transaction (PGlite has one connection); null when unavailable (the poll
   * then makes offers without keeping them).
   */
  mailboxKey(): Promise<DataKey | null>;
  /** Attaches the case's offers to its linked open request, if any (inside the approval or refresh transaction). */
  attachWithin(
    tx: CaseTx,
    caseId: string,
    orgId: string,
    offers: AttachedOffer[],
    at: Date,
    key: DataKey | null,
  ): Promise<void>;
  /** The request linked to a case, for the staff view: the code's last group and the status; null if none. */
  linkedRequest(
    executor: Pick<Db, 'select'>,
    caseId: string,
  ): Promise<{ codeHint: string; status: RecoveryRequestStatus } | null>;
  /** Open requests past expires_at → expired; attached offers of closed requests deleted. The number expired. */
  purge(at: Date): Promise<number>;
}

export interface RecoveryRequestsServiceOptions {
  offers: CredentialOffersService;
  publicBaseUrl: string;
  /** RECOVERY_REQUEST_TTL_HOURS (default 168 = 7 days). */
  ttlHours: number;
  dataKey?: () => Promise<DataKey>;
  now?: () => Date;
  /** A failure that did not stop the request (sealing, a mint): its class only. */
  onWarning?: (message: string, errorClass: string) => void;
}

export const recoveryRequestNotFound = () =>
  new AppError(404, 'RECOVERY_REQUEST_NOT_FOUND', 'Recovery request not found');
const proofInvalid = () =>
  new AppError(
    401,
    'RECOVERY_REQUEST_PROOF_INVALID',
    'A valid proof of the recovery request key is required',
  );

// --- The attached offers' encryption (the format of Decision 050, its own associated data) -------------------------
const aad = (requestId: string, credentialId: string) =>
  Buffer.from(`univault-recovery-offer:${requestId}:${credentialId}`);

export function sealOffer(
  qrContent: string,
  requestId: string,
  credentialId: string,
  key: DataKey,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key.key, iv);
  cipher.setAAD(aad(requestId, credentialId));
  const sealed = Buffer.concat([
    cipher.update(qrContent, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return ['v1', key.kid, iv.toString('base64url'), sealed.toString('base64url')].join('.');
}

/** The QR content of a sealed offer; null when it cannot be opened (another key, changed, another row). */
export function openOffer(
  stored: string,
  requestId: string,
  credentialId: string,
  key: DataKey,
): string | null {
  const match = SEALED.exec(stored);
  if (!match || match[1] !== key.kid) return null;
  const sealed = Buffer.from(match[3]!, 'base64url');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key.key, Buffer.from(match[2]!, 'base64url'), {
      authTagLength: 16,
    });
    decipher.setAAD(aad(requestId, credentialId));
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    return Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - 16)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/** THE writer of the request audit: field by field. */
async function audit(
  executor: Pick<Db, 'insert'>,
  event: {
    requestId: string;
    eventType: RecoveryRequestEventType;
    caseId?: string;
    orgId?: string;
    staffId?: string;
    itemCount?: number;
    at: Date;
  },
): Promise<void> {
  await executor.insert(recoveryRequestEvents).values({
    requestId: event.requestId,
    eventType: event.eventType,
    caseId: event.caseId ?? null,
    orgId: event.orgId ?? null,
    staffId: event.staffId ?? null,
    itemCount: event.itemCount ?? null,
    createdAt: event.at,
  });
}

/** Closes a request (status + time), deletes its attached offers and records why. */
async function close(
  tx: Tx,
  requestId: string,
  status: Exclude<RecoveryRequestStatus, 'open'>,
  at: Date,
): Promise<boolean> {
  const closed = await tx
    .update(recoveryRequests)
    .set({ status, closedAt: at })
    .where(and(eq(recoveryRequests.id, requestId), eq(recoveryRequests.status, 'open')))
    .returning({ id: recoveryRequests.id });
  if (closed.length === 0) return false;
  await tx.delete(recoveryRequestOffers).where(eq(recoveryRequestOffers.requestId, requestId));
  await audit(tx, {
    requestId,
    eventType:
      status === 'expired'
        ? 'request_expired'
        : status === 'fulfilled'
          ? 'request_fulfilled'
          : 'request_cancelled',
    at,
  });
  return true;
}

/**
 * The scheduler's part (and the start-up's): open requests past expires_at become expired; the attached offers of every
 * closed request are deleted. Returns the number expired.
 */
export async function purgeRecoveryRequests(db: Db, at: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const overdue = await tx
      .select({ id: recoveryRequests.id })
      .from(recoveryRequests)
      .where(and(eq(recoveryRequests.status, 'open'), lte(recoveryRequests.expiresAt, at)));
    let expired = 0;
    for (const { id } of overdue) if (await close(tx, id, 'expired', at)) expired += 1;
    // offers of requests closed before (nothing to deliver any more)
    await tx.delete(recoveryRequestOffers).where(
      inArray(
        recoveryRequestOffers.requestId,
        tx
          .select({ id: recoveryRequests.id })
          .from(recoveryRequests)
          .where(sql`${recoveryRequests.status} <> 'open'`),
      ),
    );
    return expired;
  });
}

const itemIdOf = (caseId: string, credentialId: string) =>
  hashBase64Url(`recovery-item:${caseId}:${credentialId}`).slice(0, 22);

export function createRecoveryRequestsService(
  db: Db,
  options: RecoveryRequestsServiceOptions,
): RecoveryRequestsService {
  const now = options.now ?? (() => new Date());
  const base = options.publicBaseUrl.replace(/\/+$/, '');
  const warn = (message: string, error: unknown) =>
    options.onWarning?.(message, error instanceof Error ? error.constructor.name : typeof error);

  const mailboxKey = async (): Promise<DataKey | null> => {
    if (!options.dataKey) return null;
    try {
      return await options.dataKey();
    } catch (error) {
      warn('Recovery mailbox key unavailable', error);
      return null;
    }
  };

  /**
   * The proof, then the request: 401 for a missing / bad / replayed proof, the same 404 for an unknown, expired or
   * other key's request. Returns the request locked for update (open or closed, never expired).
   */
  const authorised = async (
    tx: Tx,
    id: string,
    header: string | undefined,
    method: 'GET' | 'POST',
    suffix: string,
    at: Date,
  ): Promise<RecoveryRequest> => {
    if (!UUID.test(id)) throw recoveryRequestNotFound();
    let proof: Awaited<ReturnType<typeof verifyDpopProof>>;
    try {
      proof = await verifyDpopProof(header, {
        uri: `${base}${WALLET_REQUESTS_PATH}/${id}${suffix}`,
        now: at,
        method,
      });
    } catch (error) {
      if (error instanceof DpopProofError) throw proofInvalid();
      /* v8 ignore next */
      throw error;
    }
    const [found] = await tx
      .select()
      .from(recoveryRequests)
      .where(eq(recoveryRequests.id, id))
      .for('update');
    if (!found || found.requestJkt !== proof.jkt) throw recoveryRequestNotFound();
    // expired: stored by expireOverdue() in its own transaction just before (it survives this 404)
    if (found.status === 'expired' || found.expiresAt <= at) throw recoveryRequestNotFound();
    // replay (RFC 9449 §11.1): the issuance proofs' table, the request key is no other key
    await tx.delete(issuanceDpopProofs).where(lte(issuanceDpopProofs.expiresAt, at));
    const inserted = await tx
      .insert(issuanceDpopProofs)
      .values({
        proofHash: proof.proofHash,
        expiresAt: new Date(proof.acceptedUntil.getTime() + 1000),
        createdAt: at,
      })
      .onConflictDoNothing()
      .returning({ hash: issuanceDpopProofs.proofHash });
    if (inserted.length === 0) throw proofInvalid();
    return found;
  };

  /** Stores `expired` for this request if it is past its time (own transaction: kept even when the call is a 404). */
  const expireOverdue = async (id: string, at: Date): Promise<void> => {
    if (!UUID.test(id)) return;
    await db.transaction(async (tx) => {
      const [overdue] = await tx
        .select({ id: recoveryRequests.id })
        .from(recoveryRequests)
        .where(
          and(
            eq(recoveryRequests.id, id),
            eq(recoveryRequests.status, 'open'),
            lte(recoveryRequests.expiresAt, at),
          ),
        );
      if (overdue) await close(tx, overdue.id, 'expired', at);
    });
  };

  /** The items of every case linked to the request; an offer for each approved, uncollected one (Tx: may mint). */
  const items = async (
    tx: Tx,
    request: RecoveryRequest,
    at: Date,
    key: DataKey | null,
  ): Promise<MailboxItem[]> => {
    const rows = await tx
      .select({
        caseId: recoveryCases.id,
        orgId: recoveryCases.orgId,
        caseStatus: recoveryCases.status,
        caseExpiresAt: recoveryCases.expiresAt,
        approvedBy: recoveryCases.approvedBy,
        issuerName: organisations.name,
        credentialId: recoveryCaseCredentials.credentialId,
        credentialType: credentialRecords.credentialType,
        replacementId: recoveryCaseCredentials.replacementCredentialId,
        redeemedAt: recoveryCaseCredentials.redeemedAt,
        deactivatedAt: holderKeyDeactivations.deactivatedAt,
        attachedOfferId: recoveryRequestOffers.offerId,
        sealed: recoveryRequestOffers.sealedOffer,
        collectedAt: recoveryRequestOffers.collectedAt,
      })
      .from(recoveryCaseRequests)
      .innerJoin(recoveryCases, eq(recoveryCases.id, recoveryCaseRequests.caseId))
      .innerJoin(organisations, eq(organisations.id, recoveryCases.orgId))
      .innerJoin(recoveryCaseCredentials, eq(recoveryCaseCredentials.caseId, recoveryCases.id))
      .innerJoin(credentialRecords, eq(credentialRecords.id, recoveryCaseCredentials.credentialId))
      .leftJoin(
        holderKeyDeactivations,
        and(
          eq(holderKeyDeactivations.keyThumbprint, recoveryCaseCredentials.oldHolderKeyThumbprint),
          eq(holderKeyDeactivations.caseId, recoveryCases.id),
        ),
      )
      .leftJoin(
        recoveryRequestOffers,
        and(
          eq(recoveryRequestOffers.caseId, recoveryCaseCredentials.caseId),
          eq(recoveryRequestOffers.credentialId, recoveryCaseCredentials.credentialId),
        ),
      )
      .where(eq(recoveryCaseRequests.requestId, request.id))
      .orderBy(asc(recoveryCaseRequests.linkedAt), asc(recoveryCaseCredentials.credentialId));

    const attachedIds = rows.map((r) => r.attachedOfferId).filter((id): id is string => !!id);
    const offerRows = attachedIds.length
      ? await tx
          .select({
            id: credentialOffers.id,
            redeemedAt: credentialOffers.redeemedAt,
            invalidatedAt: credentialOffers.invalidatedAt,
            expiresAt: credentialOffers.expiresAt,
          })
          .from(credentialOffers)
          .where(inArray(credentialOffers.id, attachedIds))
      : [];
    const offerById = new Map(offerRows.map((o) => [o.id, o]));

    const collected = new Map<string, { orgId: string; count: number }>();
    const result: MailboxItem[] = [];
    for (const row of rows) {
      const caseStatus: MailboxCaseStatus =
        row.caseStatus === 'opened' && row.caseExpiresAt <= at ? 'expired' : row.caseStatus;
      let offer: string | null = null;
      if (
        request.status === 'open' &&
        caseStatus === 'approved' &&
        row.redeemedAt === null &&
        row.replacementId !== null &&
        row.approvedBy !== null
      ) {
        const attached = row.attachedOfferId ? offerById.get(row.attachedOfferId) : undefined;
        if (attached && key && row.sealed && offerStatus(attached, at) === 'active')
          offer = openOffer(row.sealed, request.id, row.credentialId, key);
        if (offer === null) {
          try {
            // on the approval of the administrator who approved the case (Decision 091)
            const created = await options.offers.createOfferWithin(
              tx,
              { id: row.approvedBy, issuer: { id: row.orgId } },
              row.replacementId,
              at,
            );
            offer = created.qrContent;
            if (key)
              await tx
                .insert(recoveryRequestOffers)
                .values({
                  caseId: row.caseId,
                  credentialId: row.credentialId,
                  requestId: request.id,
                  offerId: created.offerId,
                  sealedOffer: sealOffer(offer, request.id, row.credentialId, key),
                  attachedAt: at,
                  collectedAt: at,
                })
                .onConflictDoUpdate({
                  target: [recoveryRequestOffers.caseId, recoveryRequestOffers.credentialId],
                  set: {
                    offerId: created.offerId,
                    sealedOffer: sealOffer(offer, request.id, row.credentialId, key),
                    attachedAt: at,
                    collectedAt: at,
                  },
                });
            const entry = collected.get(row.caseId) ?? { orgId: row.orgId, count: 0 };
            collected.set(row.caseId, { ...entry, count: entry.count + 1 });
          } catch (error) {
            // the replacement can no longer be offered (revoked by staff, expired): no offer, the item stays approved
            warn('Recovery offer not made for a request', error);
            offer = null;
          }
        } else if (row.collectedAt === null) {
          await tx
            .update(recoveryRequestOffers)
            .set({ collectedAt: at })
            .where(
              and(
                eq(recoveryRequestOffers.caseId, row.caseId),
                eq(recoveryRequestOffers.credentialId, row.credentialId),
              ),
            );
          const entry = collected.get(row.caseId) ?? { orgId: row.orgId, count: 0 };
          collected.set(row.caseId, { ...entry, count: entry.count + 1 });
        }
      }
      result.push({
        itemId: itemIdOf(row.caseId, row.credentialId),
        issuerName: row.issuerName,
        credentialType: row.credentialType,
        caseStatus,
        offer,
        restored: row.redeemedAt !== null,
        replaced: row.deactivatedAt
          ? { credentialType: row.credentialType, deactivatedAt: row.deactivatedAt.toISOString() }
          : null,
      });
    }
    for (const [caseId, { orgId, count }] of collected)
      await audit(tx, {
        requestId: request.id,
        eventType: 'offers_collected',
        caseId,
        orgId,
        itemCount: count,
        at,
      });
    return result;
  };

  return {
    async create(jwk) {
      let key;
      try {
        key = validateHolderPublicJwk(jwk);
      } catch (error) {
        if (!(error instanceof HolderJwkError)) throw error;
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request public key', [
          { path: 'request_public_jwk', message: 'must be a public EC P-256 key' },
        ]);
      }
      const at = now();
      const publicJwk = { kty: key.kty, crv: key.crv, x: key.x, y: key.y };
      const jkt = computeEcJwkThumbprint(publicJwk);
      const expiresAt = new Date(at.getTime() + options.ttlHours * 3_600_000);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const publicCode = recoveryCodeFrom(Array.from({ length: 7 }, () => randomInt(32)));
        const created = await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(recoveryRequests)
            .values({
              publicCode,
              requestPublicJwk: publicJwk,
              requestJkt: jkt,
              createdAt: at,
              expiresAt,
            })
            .onConflictDoNothing()
            .returning({ id: recoveryRequests.id, jkt: recoveryRequests.requestJkt });
          if (row) await audit(tx, { requestId: row.id, eventType: 'request_created', at });
          return row;
        });
        if (created) return { id: created.id, publicCode, expiresAt: expiresAt.toISOString() };
        // a code (or this key) already taken: a key is used for one request only
        const [sameKey] = await db
          .select({ id: recoveryRequests.id })
          .from(recoveryRequests)
          .where(eq(recoveryRequests.requestJkt, jkt));
        if (sameKey)
          throw new AppError(409, 'RECOVERY_REQUEST_KEY_USED', 'This key already has a request');
      }
      /* v8 ignore next 2 -- five collisions in a space of 2^35 */
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Try again');
    },

    async poll(id, header) {
      const at = now();
      const key = await mailboxKey();
      await expireOverdue(id, at);
      return db.transaction(async (tx) => {
        const request = await authorised(tx, id, header, 'GET', '', at);
        await tx
          .update(recoveryRequests)
          .set({ lastPolledAt: at })
          .where(eq(recoveryRequests.id, request.id));
        return {
          status: request.status,
          expiresAt: request.expiresAt.toISOString(),
          items: await items(tx, request, at, key),
        };
      });
    },

    async cancel(id, header) {
      const at = now();
      await expireOverdue(id, at);
      return db.transaction(async (tx) => {
        const request = await authorised(tx, id, header, 'POST', '/cancel', at);
        if (request.status !== 'open') return { status: request.status };
        const [completed] = await tx
          .select({ id: recoveryCases.id })
          .from(recoveryCaseRequests)
          .innerJoin(recoveryCases, eq(recoveryCases.id, recoveryCaseRequests.caseId))
          .where(
            and(
              eq(recoveryCaseRequests.requestId, request.id),
              eq(recoveryCases.status, 'completed'),
            ),
          )
          .limit(1);
        const status = completed ? 'fulfilled' : 'cancelled';
        await close(tx, request.id, status, at);
        return { status };
      });
    },

    async linkWithin(tx, code, link) {
      const [request] = await tx
        .select()
        .from(recoveryRequests)
        .where(eq(recoveryRequests.publicCode, code))
        .for('update');
      // unknown, closed or past its time: the same answer (the expiry itself is stored by the poll or the purge)
      if (!request || request.status !== 'open' || request.expiresAt <= link.at)
        throw recoveryRequestNotFound();
      await tx
        .insert(recoveryCaseRequests)
        .values({ caseId: link.caseId, requestId: request.id, linkedAt: link.at });
      await audit(tx, {
        requestId: request.id,
        eventType: 'request_linked',
        caseId: link.caseId,
        orgId: link.orgId,
        staffId: link.staffId,
        at: link.at,
      });
    },

    mailboxKey,

    async attachWithin(tx, caseId, orgId, offers, at, key) {
      const [linked] = await tx
        .select({ requestId: recoveryRequests.id, status: recoveryRequests.status })
        .from(recoveryCaseRequests)
        .innerJoin(recoveryRequests, eq(recoveryRequests.id, recoveryCaseRequests.requestId))
        .where(eq(recoveryCaseRequests.caseId, caseId));
      if (!linked || linked.status !== 'open' || offers.length === 0) return;
      if (key)
        for (const offer of offers) {
          const values = {
            offerId: offer.offerId,
            sealedOffer: sealOffer(offer.qrContent, linked.requestId, offer.credentialId, key),
            attachedAt: at,
            collectedAt: null,
          };
          await tx
            .insert(recoveryRequestOffers)
            .values({
              caseId,
              credentialId: offer.credentialId,
              requestId: linked.requestId,
              ...values,
            })
            .onConflictDoUpdate({
              target: [recoveryRequestOffers.caseId, recoveryRequestOffers.credentialId],
              set: values,
            });
        }
      await audit(tx, {
        requestId: linked.requestId,
        eventType: 'offers_attached',
        caseId,
        orgId,
        itemCount: offers.length,
        at,
      });
    },

    async linkedRequest(executor, caseId) {
      const [row] = await executor
        .select({ code: recoveryRequests.publicCode, status: recoveryRequests.status })
        .from(recoveryCaseRequests)
        .innerJoin(recoveryRequests, eq(recoveryRequests.id, recoveryCaseRequests.requestId))
        .where(eq(recoveryCaseRequests.caseId, caseId));
      return row ? { codeHint: `RQ-····-${row.code.slice(-4)}`, status: row.status } : null;
    },

    purge: (at) => purgeRecoveryRequests(db, at),
  };
}
