/**
 * Flagged activity (Decision 089, docs/api/verifier-api.md §flagged events): the verification events whose LATEST
 * anomaly result is `suspicious`, for human review.
 *
 *   list()     GET  /verifier/flagged-events          newest first (occurred_at, then id), filters, keyset pages
 *   summary()  GET  /verifier/flagged-events/summary  { newCount }: flags in scope without a review
 *   review()   POST /verifier/flagged-events/:id/review { decision, category }: an append-only review row
 *
 * Where a score lives (Decisions 082, 083): every score is an `anomaly_scored` event of the organisation's chain pointing
 * at the scored event (`scored_event_id`); for verified / rejected it is also on the result row. The latest result of an
 * event = its anomaly_scored row with the highest chain_seq (same chain). This module reads only those events.
 *
 * Scope: an administrator sees the organisation's flags; an officer only the flags of events of sessions they started
 * (visibleTo() of sessions, Decision 045); an event without a session (a refused submission of no session) is the
 * administrators' only. The platform chain is never shown. Outside the scope = the same 404 as an unknown id.
 *
 * Never in an answer: the network hint, the credential activity COUNTS (the reasons are feature NAMES only, worded
 * generically by the portal), hashes, chain positions, a staff id (the reviewer by display name only), free text.
 */
import { findTemplate, type TemplateText } from '@univault/claims-validation/templates';
import { and, desc, eq, gte, inArray, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { VerifierSession } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import {
  flaggedEventReviews,
  organisationStaff,
  verificationEvents,
  verificationSessions,
  type FlaggedReviewCategory,
  type FlaggedReviewDecision,
  type VerificationEventType,
} from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { chainKeyOf } from './verification-events.js';

export const FLAGGED_DEFAULT_LIMIT = 25;
export const FLAGGED_MAX_LIMIT = 100;

/** The review state shown: no review yet, or the decision of the latest one. */
export const FLAGGED_REVIEW_STATES = ['new', 'reviewed_legitimate', 'reviewed_concern'] as const;
export type FlaggedReviewState = (typeof FLAGGED_REVIEW_STATES)[number];

/** Which categories go with which decision (the CHECK flagged_event_reviews_category of migration 0030). */
export const REVIEW_CATEGORIES: Record<FlaggedReviewDecision, readonly FlaggedReviewCategory[]> = {
  legitimate: ['known_busy_period', 'staff_testing', 'system_issue', 'other'],
  concern: ['suspected_misuse', 'system_issue', 'other'],
};

export interface FlaggedFilters {
  from?: Date;
  to?: Date;
  types?: readonly VerificationEventType[];
  review?: FlaggedReviewState;
  limit?: number;
  cursor?: string;
}

export interface FlaggedReview {
  state: FlaggedReviewState;
  category: FlaggedReviewCategory | null;
  /** The reviewer's display name (never a staff id). */
  reviewedBy: string | null;
  reviewedAt: Date | null;
  /** How many reviews this flag has had (the earlier ones are kept, append-only). */
  count: number;
}

export interface FlaggedEvent {
  id: string;
  occurredAt: Date;
  type: VerificationEventType;
  /** The session of the event (for the link to its result) and its short reference; null for an event without one. */
  sessionId: string | null;
  reference: string | null;
  templateId: string | null;
  templateName: TemplateText | null;
  templateVersion: number | null;
  credentialType: string | null;
  score: number;
  threshold: number;
  modelVersion: string;
  /** The model's reason FIELD names (approximate); the portal words them (holder-related ones generically). */
  reasons: string[];
  scoredAt: Date;
  review: FlaggedReview;
}

export interface FlaggedPage {
  items: FlaggedEvent[];
  nextCursor: string | null;
}

// ---------------------------------------------------------------------------
// The cursor: base64url of {"v":1,"o":"<occurred_at ISO>","i":"<event id>"}; strict and canonical, as the history's.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,200}$/;
export const encodeFlaggedCursor = (occurredAt: Date, id: string): string =>
  Buffer.from(JSON.stringify({ v: 1, o: occurredAt.toISOString(), i: id })).toString('base64url');
const invalidCursor = () => new AppError(400, 'INVALID_CURSOR', 'The cursor is not valid');

export function decodeFlaggedCursor(cursor: string): { occurredAt: Date; id: string } {
  if (!CURSOR.test(cursor)) throw invalidCursor();
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidCursor();
  const { v, o, i } = value as Record<string, unknown>;
  const valid =
    Object.keys(value as object).length === 3 &&
    v === 1 &&
    typeof o === 'string' &&
    !Number.isNaN(Date.parse(o)) &&
    typeof i === 'string' &&
    UUID.test(i);
  if (!valid) throw invalidCursor();
  const occurredAt = new Date(o as string);
  if (encodeFlaggedCursor(occurredAt, i as string) !== cursor) throw invalidCursor();
  return { occurredAt, id: i as string };
}

const notFound = () => new AppError(404, 'FLAGGED_EVENT_NOT_FOUND', 'Flagged event not found');

// ---------------------------------------------------------------------------

/** The anomaly_scored row (score) and the event it scored. */
const score = alias(verificationEvents, 'score');
const event = verificationEvents;

/** The decision of the event's latest review (null without one), as SQL. */
const latestDecision = (orgId: string) =>
  sql`(SELECT r.decision FROM ${flaggedEventReviews} r
       WHERE r.event_id = ${event.id} AND r.org_id = ${orgId}
       ORDER BY r.id DESC LIMIT 1)`;

function scopeConditions(staff: VerifierSession): SQL[] {
  const orgId = staff.organisation.id;
  const conditions: SQL[] = [
    // the organisation's own chain only: never another organisation's, never the platform chain
    eq(score.chainKey, chainKeyOf(orgId)),
    eq(score.orgId, orgId),
    eq(score.eventType, 'anomaly_scored'),
    eq(event.orgId, orgId),
    eq(event.chainKey, chainKeyOf(orgId)),
    // the LATEST result of the event is suspicious (a later score replaces an earlier one)
    eq(score.anomalyStatus, 'scored'),
    eq(score.anomalyLabel, 'suspicious'),
    sql`NOT EXISTS (SELECT 1 FROM verification_events later_score
         WHERE later_score.chain_key = ${score.chainKey}
           AND later_score.event_type = 'anomaly_scored'
           AND later_score.scored_event_id = ${score.scoredEventId}
           AND later_score.chain_seq > ${score.chainSeq})`,
  ];
  // an officer: only events of sessions they started (an event without a session is an administrator's)
  if (staff.role !== 'verifier_admin')
    conditions.push(
      sql`${event.sessionId} IS NOT NULL`,
      eq(verificationSessions.staffId, staff.id),
      eq(verificationSessions.organisationId, orgId),
    );
  return conditions;
}

function reviewCondition(orgId: string, state: FlaggedReviewState): SQL {
  if (state === 'new')
    return sql`NOT EXISTS (SELECT 1 FROM ${flaggedEventReviews} r
                WHERE r.event_id = ${event.id} AND r.org_id = ${orgId})`;
  return sql`${latestDecision(orgId)} = ${state === 'reviewed_legitimate' ? 'legitimate' : 'concern'}`;
}

export function createFlaggedEvents(db: Db, { now }: { now: () => Date }) {
  const select = (staff: VerifierSession, conditions: SQL[], limit: number) =>
    db
      .select({
        id: event.id,
        occurredAt: event.occurredAt,
        type: event.eventType,
        sessionId: event.sessionId,
        templateId: event.templateId,
        templateVersion: event.templateVersion,
        credentialType: event.credentialType,
        score: score.anomalyScore,
        threshold: score.anomalyThreshold,
        modelVersion: score.anomalyModelVersion,
        reasons: score.anomalyReasons,
        scoredAt: score.anomalyScoredAt,
      })
      .from(score)
      .innerJoin(event, eq(event.id, score.scoredEventId))
      .leftJoin(verificationSessions, eq(verificationSessions.id, event.sessionId))
      .where(and(...scopeConditions(staff), ...conditions))
      .orderBy(desc(event.occurredAt), desc(event.id))
      .limit(limit);

  /** The latest review of each event (with how many there were), the reviewer by display name. */
  async function reviewsOf(orgId: string, ids: string[]): Promise<Map<string, FlaggedReview>> {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({
        eventId: flaggedEventReviews.eventId,
        decision: flaggedEventReviews.decision,
        category: flaggedEventReviews.category,
        reviewedAt: flaggedEventReviews.reviewedAt,
        reviewedBy: organisationStaff.displayName,
      })
      .from(flaggedEventReviews)
      .innerJoin(organisationStaff, eq(organisationStaff.id, flaggedEventReviews.staffId))
      .where(and(eq(flaggedEventReviews.orgId, orgId), inArray(flaggedEventReviews.eventId, ids)))
      .orderBy(desc(flaggedEventReviews.id));
    const reviews = new Map<string, FlaggedReview>();
    for (const row of rows) {
      const seen = reviews.get(row.eventId);
      if (seen) {
        seen.count += 1;
        continue;
      }
      reviews.set(row.eventId, {
        state: row.decision === 'legitimate' ? 'reviewed_legitimate' : 'reviewed_concern',
        category: row.category,
        reviewedBy: row.reviewedBy,
        reviewedAt: row.reviewedAt,
        count: 1,
      });
    }
    return reviews;
  }

  const NO_REVIEW: FlaggedReview = {
    state: 'new',
    category: null,
    reviewedBy: null,
    reviewedAt: null,
    count: 0,
  };

  async function items(
    staff: VerifierSession,
    rows: Awaited<ReturnType<typeof select>>,
  ): Promise<FlaggedEvent[]> {
    const reviews = await reviewsOf(
      staff.organisation.id,
      rows.map((row) => row.id),
    );
    return rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurredAt,
      // the scored event is never an anomaly_scored one (scoring.ts scores the contract's types only)
      type: row.type as VerificationEventType,
      sessionId: row.sessionId,
      reference: row.sessionId === null ? null : row.sessionId.slice(0, 8),
      templateId: row.templateId,
      templateName:
        row.templateId !== null && row.templateVersion !== null
          ? (findTemplate(row.templateId, row.templateVersion)?.name ?? null)
          : null,
      templateVersion: row.templateVersion,
      credentialType: row.credentialType,
      // a scored row has all of these (CHECK verification_events_anomaly)
      score: row.score!,
      threshold: row.threshold!,
      modelVersion: row.modelVersion!,
      reasons: row.reasons ?? [],
      scoredAt: row.scoredAt!,
      review: reviews.get(row.id) ?? { ...NO_REVIEW },
    }));
  }

  async function one(staff: VerifierSession, eventId: string): Promise<FlaggedEvent> {
    const rows = await select(staff, [eq(event.id, eventId)], 1);
    if (rows.length === 0) throw notFound();
    return (await items(staff, rows))[0]!;
  }

  return {
    async list(staff: VerifierSession, filters: FlaggedFilters = {}): Promise<FlaggedPage> {
      const limit = filters.limit ?? FLAGGED_DEFAULT_LIMIT;
      const after = filters.cursor === undefined ? null : decodeFlaggedCursor(filters.cursor);
      const conditions: SQL[] = [];
      if (filters.from) conditions.push(gte(event.occurredAt, filters.from));
      if (filters.to) conditions.push(lte(event.occurredAt, filters.to));
      if (filters.types?.length) conditions.push(inArray(event.eventType, [...filters.types]));
      if (filters.review) conditions.push(reviewCondition(staff.organisation.id, filters.review));
      if (after)
        conditions.push(
          or(
            lt(event.occurredAt, after.occurredAt),
            and(eq(event.occurredAt, after.occurredAt), lt(event.id, after.id)),
          )!,
        );
      const rows = await select(staff, conditions, limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: await items(staff, page),
        nextCursor:
          rows.length > limit && last ? encodeFlaggedCursor(last.occurredAt, last.id) : null,
      };
    },

    async summary(staff: VerifierSession): Promise<{ newCount: number }> {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(score)
        .innerJoin(event, eq(event.id, score.scoredEventId))
        .leftJoin(verificationSessions, eq(verificationSessions.id, event.sessionId))
        .where(and(...scopeConditions(staff), reviewCondition(staff.organisation.id, 'new')));
      return { newCount: row?.count ?? 0 };
    },

    /** One flag in scope, or 404 (unknown, not flagged, another organisation's, an officer's colleague's). */
    get: one,

    /**
     * Records a review (append-only; the latest wins). Only a flag in scope; the category must go with the decision
     * (REVIEW_CATEGORIES, 400 otherwise; the CHECK of migration 0030 is the second line). Returns the flag as now shown.
     */
    async review(
      staff: VerifierSession,
      eventId: string,
      decision: FlaggedReviewDecision,
      category: FlaggedReviewCategory,
    ): Promise<FlaggedEvent> {
      if (!REVIEW_CATEGORIES[decision].includes(category))
        throw new AppError(400, 'VALIDATION_ERROR', 'The category does not go with the decision', [
          { path: 'category', message: `must be one of ${REVIEW_CATEGORIES[decision].join(', ')}` },
        ]);
      await one(staff, eventId);
      await db.insert(flaggedEventReviews).values({
        eventId,
        orgId: staff.organisation.id,
        staffId: staff.id,
        decision,
        category,
        reviewedAt: now(),
      });
      return one(staff, eventId);
    },
  };
}

export type FlaggedEvents = ReturnType<typeof createFlaggedEvents>;
