/**
 * GET /api/v1/verifier/events (Decision 062, docs/api/verifier-api.md): an organisation's own verification events, for
 * its administrators. Newest first by the chain's sequence number (one organisation = one chain, so it is unique and
 * follows the order of writing); keyset pages with an opaque cursor; at most EVENTS_MAX_LIMIT per page.
 *
 * Never in this answer: the network hint (platform-internal, Decision 063), the hashes and chain positions (the
 * platform's tamper evidence), and of course nothing the table does not hold (claims, tokens, nonces, addresses).
 * Nor the credential activity counts (Decision 071): `credential_distinct_verifiers_1h` would tell one verifier that the
 * holder in front of it showed the same credential to other verifiers within the hour, which is information about the
 * holder's activity elsewhere. The counts are for the platform's anomaly service only. Nor anomaly_scored events (Decision
 * 083): the score of a verification is shown with its result only (GET /verifier/sessions/:id/result).
 */
import { and, desc, eq, gte, inArray, lt, lte, ne, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  verificationEvents,
  type DevicePlatform,
  type StoredStatusResult,
  type VerificationEventOutcome,
  type VerificationEventType,
} from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { chainKeyOf } from './verification-events.js';

export const EVENTS_DEFAULT_LIMIT = 50;
export const EVENTS_MAX_LIMIT = 100;

export interface EventFilters {
  from?: Date;
  to?: Date;
  types?: VerificationEventType[];
  outcomes?: VerificationEventOutcome[];
  limit?: number;
  cursor?: string;
}

/** One event as the verifier sees it. */
export interface EventItem {
  id: string;
  occurredAt: Date;
  type: VerificationEventType;
  sessionId: string | null;
  templateId: string | null;
  templateVersion: number | null;
  credentialType: string | null;
  issuerOrgId: string | null;
  outcome: VerificationEventOutcome | null;
  reasonCodes: string[];
  statusResult: StoredStatusResult | null;
  statusAgeSeconds: number | null;
  timings: {
    fetchAfterCreateMs: number | null;
    responseAfterFetchMs: number | null;
    verificationDurationMs: number | null;
  };
  requestFetchCount: number | null;
  device: { platform: DevicePlatform; walletVersion: string | null } | null;
}

// The cursor: base64url of {"v":1,"s":<chain sequence number>}; read strictly, only its own canonical form accepted
const CURSOR = /^[A-Za-z0-9_-]{1,100}$/;
export const encodeEventCursor = (seq: number): string =>
  Buffer.from(JSON.stringify({ v: 1, s: seq })).toString('base64url');
const invalidCursor = () => new AppError(400, 'INVALID_CURSOR', 'The cursor is not valid');

export function decodeEventCursor(cursor: string): number {
  if (!CURSOR.test(cursor)) throw invalidCursor();
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  const seq = (value as { s?: unknown } | null)?.s;
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 1) throw invalidCursor();
  if (encodeEventCursor(seq) !== cursor) throw invalidCursor();
  return seq;
}

export async function listOrganisationEvents(
  db: Db,
  organisationId: string,
  filters: EventFilters,
): Promise<{ events: EventItem[]; nextCursor: string | null }> {
  const limit = Math.min(filters.limit ?? EVENTS_DEFAULT_LIMIT, EVENTS_MAX_LIMIT);
  const before = filters.cursor === undefined ? null : decodeEventCursor(filters.cursor);
  const conditions: SQL[] = [
    // the organisation's own chain only (the scope: never another organisation's, never the platform chain)
    eq(verificationEvents.chainKey, chainKeyOf(organisationId)),
    eq(verificationEvents.orgId, organisationId),
    // anomaly scores are the platform's (Decision 083): not in this list for now
    ne(verificationEvents.eventType, 'anomaly_scored'),
  ];
  if (filters.from) conditions.push(gte(verificationEvents.occurredAt, filters.from));
  if (filters.to) conditions.push(lte(verificationEvents.occurredAt, filters.to));
  if (filters.types?.length) conditions.push(inArray(verificationEvents.eventType, filters.types));
  if (filters.outcomes?.length)
    conditions.push(inArray(verificationEvents.outcome, filters.outcomes));
  if (before !== null) conditions.push(lt(verificationEvents.chainSeq, before));
  const rows = await db
    .select()
    .from(verificationEvents)
    .where(and(...conditions))
    .orderBy(desc(verificationEvents.chainSeq))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  return {
    events: page.map((row) => ({
      id: row.id,
      occurredAt: row.occurredAt,
      // anomaly_scored rows are filtered out above
      type: row.eventType as VerificationEventType,
      sessionId: row.sessionId,
      templateId: row.templateId,
      templateVersion: row.templateVersion,
      credentialType: row.credentialType,
      issuerOrgId: row.issuerOrgId,
      outcome: row.outcome,
      reasonCodes: row.reasonCodes,
      statusResult: row.statusResult,
      statusAgeSeconds: row.statusAgeSeconds,
      timings: {
        fetchAfterCreateMs: row.fetchAfterCreateMs,
        responseAfterFetchMs: row.responseAfterFetchMs,
        verificationDurationMs: row.verificationDurationMs,
      },
      requestFetchCount: row.requestFetchCount,
      device: row.devicePlatform
        ? { platform: row.devicePlatform, walletVersion: row.walletVersion }
        : null,
    })),
    nextCursor: rows.length > limit ? encodeEventCursor(page.at(-1)!.chainSeq) : null,
  };
}
