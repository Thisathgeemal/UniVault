/**
 * The history of finished verifications and the steps of one session (Decision 045,
 * docs/api/verification-sessions-api.md §3.2–§3.3):
 *
 *   history()  final sessions the staff member may see (visibleTo(): the whole organisation for an administrator, their
 *              own for an officer), newest first by completed_at, then id; filters; keyset pages with an opaque cursor
 *   events()   the status changes of one such session, oldest first
 *
 * Nothing of a holder: no claim, disclosure, nonce, state, request object or wallet text. The credential type is the
 * presented one (verification_results, set only once signature and integrity held) or, without it, the template's
 * requested one; the response says which.
 *
 * The activity check (Decision 088, docs/ai/integration.md §7): each item carries the advisory anomaly LABEL of its
 * result only (normal | suspicious | not_scored; null without a result or for a result older than migration 0028), never
 * the score, threshold, model or reasons (those are the result endpoint's), and the list can be filtered by it.
 */
import { findTemplate, type TemplateText } from '@univault/claims-validation/templates';
import { and, asc, desc, eq, gte, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { VerifierSession } from '../auth/auth-service.js';
import type { Db } from '../db/client.js';
import {
  organisationStaff,
  verificationResults,
  verificationSessionEvents,
  verificationSessions,
} from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import {
  TERMINAL_STATES,
  type SessionLifecycle,
  type SessionState,
} from './verification-session-lifecycle.js';

/** The results a history can be filtered by; `accepted` is the state `verified`. */
export const HISTORY_RESULTS = [
  'accepted',
  'rejected',
  'declined',
  'expired',
  'cancelled',
] as const;
export type HistoryResult = (typeof HISTORY_RESULTS)[number];
type TerminalState = (typeof TERMINAL_STATES)[number];
const STATE_OF: Record<HistoryResult, TerminalState> = {
  accepted: 'verified',
  rejected: 'rejected',
  declined: 'declined',
  expired: 'expired',
  cancelled: 'cancelled',
};
const RESULT_OF = Object.fromEntries(
  Object.entries(STATE_OF).map(([result, state]) => [state, result]),
) as Record<TerminalState, HistoryResult>;

/** The activity check of an item (Decision 088): the advisory label only. null: no result, or one from before scoring. */
export const HISTORY_ANOMALY_LABELS = ['normal', 'suspicious', 'not_scored'] as const;
export type HistoryAnomalyLabel = (typeof HISTORY_ANOMALY_LABELS)[number];

export const HISTORY_DEFAULT_LIMIT = 25;
export const HISTORY_MAX_LIMIT = 100;

export interface HistoryFilters {
  from?: Date;
  to?: Date;
  results?: readonly HistoryResult[];
  templateId?: string;
  /** The start of the short reference (the id's first characters), lower case hex, 4 to 8. */
  reference?: string;
  /** A staff id; for administrators only (ignored for officers). */
  createdBy?: string;
  /** Only results with this activity check label (Decision 088); `not_scored` = a check was attempted without a score. */
  anomaly?: HistoryAnomalyLabel;
  limit?: number;
  cursor?: string;
}

export interface HistoryItem {
  id: string;
  /** The portal's short reference: the id's first 8 characters. */
  reference: string;
  state: TerminalState;
  result: HistoryResult;
  templateId: string;
  templateName: TemplateText | null;
  templateVersion: number;
  credentialType: string | null;
  credentialTypeSource: 'presented' | 'requested';
  createdAt: Date;
  completedAt: Date;
  createdBy: { id: string; displayName: string };
  /** The advisory activity check of the result (label only, Decision 088); null without one. */
  anomalyLabel: HistoryAnomalyLabel | null;
}

export interface HistoryPage {
  items: HistoryItem[];
  nextCursor: string | null;
}

export interface SessionEventView {
  fromState: SessionState | null;
  toState: SessionState;
  reasonCode: string | null;
  at: Date;
}

// ---------------------------------------------------------------------------
// The cursor: base64url of {"v":1,"c":"<completed_at ISO>","i":"<id>"}. Not a secret and not signed (the scope applies to
// every page anyway): it is read strictly, and only its own canonical form is accepted, so an edited one is a 400.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,200}$/;

export const encodeCursor = (completedAt: Date, id: string): string =>
  Buffer.from(JSON.stringify({ v: 1, c: completedAt.toISOString(), i: id })).toString('base64url');

const invalidCursor = () => new AppError(400, 'INVALID_CURSOR', 'The cursor is not valid');

export function decodeCursor(cursor: string): { completedAt: Date; id: string } {
  if (!CURSOR.test(cursor)) throw invalidCursor();
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor(); // never the parser's message
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidCursor();
  const { v, c, i } = value as Record<string, unknown>;
  const valid =
    Object.keys(value as object).length === 3 &&
    v === 1 &&
    typeof c === 'string' &&
    typeof i === 'string' &&
    UUID.test(i) &&
    !Number.isNaN(Date.parse(c));
  if (!valid) throw invalidCursor();
  const completedAt = new Date(c as string);
  // exactly the form this server writes (base64url without padding, ISO with milliseconds): anything edited is not
  if (encodeCursor(completedAt, i as string) !== cursor) throw invalidCursor();
  return { completedAt, id: i as string };
}

// ---------------------------------------------------------------------------

/** The template's first type: what was asked for when nothing trusted was presented. */
const requestedType = (templateId: string, version: number): string | null =>
  findTemplate(templateId, version)?.credentialTypes[0] ?? null;

/** The label of a stored anomaly result: the score's label, `not_scored`, or null (no result, or before migration 0028). */
export function anomalyLabelOf(
  status: string | null,
  label: string | null,
): HistoryAnomalyLabel | null {
  if (status === 'not_scored') return 'not_scored';
  if (status === 'scored' && (label === 'normal' || label === 'suspicious')) return label;
  return null;
}

export function createVerificationHistory(
  db: Db,
  {
    lifecycle,
    visibleTo,
  }: {
    lifecycle: Pick<SessionLifecycle, 'expireOverdue'>;
    visibleTo: (staff: VerifierSession) => ReturnType<typeof eq>;
  },
) {
  return {
    async history(staff: VerifierSession, filters: HistoryFilters = {}): Promise<HistoryPage> {
      // what is over is shown as expired, as in the lists
      await lifecycle.expireOverdue({ organisationId: staff.organisation.id });
      const limit = filters.limit ?? HISTORY_DEFAULT_LIMIT;
      const after = filters.cursor === undefined ? null : decodeCursor(filters.cursor);
      const states = (filters.results?.length ? filters.results : HISTORY_RESULTS).map(
        (result) => STATE_OF[result],
      );
      const conditions = [
        visibleTo(staff),
        inArray(verificationSessions.status, states),
        sql`${verificationSessions.completedAt} IS NOT NULL`,
        filters.from && gte(verificationSessions.completedAt, filters.from),
        filters.to && lte(verificationSessions.completedAt, filters.to),
        filters.templateId !== undefined && eq(verificationSessions.templateId, filters.templateId),
        filters.reference !== undefined &&
          sql`${verificationSessions.id}::text LIKE ${`${filters.reference}%`}`,
        // an officer sees their own anyway (visibleTo): the filter is for administrators
        staff.role === 'verifier_admin' &&
          filters.createdBy !== undefined &&
          eq(verificationSessions.staffId, filters.createdBy),
        filters.anomaly === 'not_scored' && eq(verificationResults.anomalyStatus, 'not_scored'),
        (filters.anomaly === 'normal' || filters.anomaly === 'suspicious') &&
          eq(verificationResults.anomalyLabel, filters.anomaly),
        after &&
          or(
            lt(verificationSessions.completedAt, after.completedAt),
            and(
              eq(verificationSessions.completedAt, after.completedAt),
              lt(verificationSessions.id, after.id),
            ),
          ),
      ].filter((condition) => condition !== false && condition !== undefined && condition !== null);
      const rows = await db
        .select({
          session: {
            id: verificationSessions.id,
            status: verificationSessions.status,
            templateId: verificationSessions.templateId,
            templateVersion: verificationSessions.templateVersion,
            createdAt: verificationSessions.createdAt,
            completedAt: verificationSessions.completedAt,
            staffId: verificationSessions.staffId,
          },
          createdBy: organisationStaff.displayName,
          presentedType: verificationResults.credentialType,
          anomalyStatus: verificationResults.anomalyStatus,
          anomalyLabel: verificationResults.anomalyLabel,
        })
        .from(verificationSessions)
        .innerJoin(organisationStaff, eq(organisationStaff.id, verificationSessions.staffId))
        .leftJoin(verificationResults, eq(verificationResults.sessionId, verificationSessions.id))
        .where(and(...(conditions as Parameters<typeof and>)))
        .orderBy(desc(verificationSessions.completedAt), desc(verificationSessions.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const items = page.map(
        ({ session, createdBy, presentedType, anomalyStatus, anomalyLabel }): HistoryItem => {
          const state = session.status as TerminalState;
          return {
            id: session.id,
            reference: session.id.slice(0, 8),
            state,
            result: RESULT_OF[state],
            templateId: session.templateId,
            templateName: findTemplate(session.templateId, session.templateVersion)?.name ?? null,
            templateVersion: session.templateVersion,
            credentialType:
              presentedType ?? requestedType(session.templateId, session.templateVersion),
            credentialTypeSource: presentedType ? 'presented' : 'requested',
            createdAt: session.createdAt,
            completedAt: session.completedAt!,
            createdBy: { id: session.staffId, displayName: createdBy },
            anomalyLabel: anomalyLabelOf(anomalyStatus, anomalyLabel),
          };
        },
      );
      const last = page.at(-1);
      return {
        items,
        nextCursor:
          rows.length > limit && last
            ? encodeCursor(last.session.completedAt!, last.session.id)
            : null,
      };
    },

    /** The status changes of a session the staff member may see, oldest first; 404 otherwise. */
    async events(staff: VerifierSession, sessionId: string): Promise<SessionEventView[]> {
      await lifecycle.expireOverdue({ sessionId });
      const [session] = await db
        .select({ id: verificationSessions.id })
        .from(verificationSessions)
        .where(and(eq(verificationSessions.id, sessionId), visibleTo(staff)));
      if (!session)
        throw new AppError(404, 'VERIFICATION_SESSION_NOT_FOUND', 'Verification session not found');
      const rows = await db
        .select({
          fromState: verificationSessionEvents.fromStatus,
          toState: verificationSessionEvents.toStatus,
          reasonCode: verificationSessionEvents.reasonCode,
          at: verificationSessionEvents.createdAt,
        })
        .from(verificationSessionEvents)
        .where(eq(verificationSessionEvents.sessionId, sessionId))
        // changes in one instant (an answer checked at once) in the order of the lifecycle
        .orderBy(
          asc(verificationSessionEvents.createdAt),
          sql`CASE ${verificationSessionEvents.toStatus}
                WHEN 'pending' THEN 0 WHEN 'request_retrieved' THEN 1 WHEN 'response_received' THEN 2 ELSE 3 END`,
        );
      return rows;
    },
  };
}

export type VerificationHistory = ReturnType<typeof createVerificationHistory>;
