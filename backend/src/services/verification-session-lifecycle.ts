/**
 * THE lifecycle of verification sessions (Decision 042, docs/api/verification-sessions-api.md §2). Every change of a
 * session's status goes through here:
 *
 * - ONE table of allowed transitions (TRANSITIONS). Final states (verified, rejected, declined, expired, cancelled) have
 *   none, and a database trigger refuses any update of them as well.
 * - Every transition is a conditional UPDATE (`WHERE id = … AND status IN (<allowed from>)`) inside a transaction that
 *   locks the row: of two concurrent requests exactly one wins. The loser gets a typed result, never an exception.
 * - Lazy expiry: whoever reads or writes a session that is past expires_at and not final first moves it to `expired`
 *   (expireOverdue()). There is no scheduler in the backend, so there is no sweep.
 * - `version` + 1 with every change; one row in verification_session_events per change (ids, states, a fixed reason
 *   code, the time). Nothing a wallet sent is stored except a code from a whitelist; nothing here logs.
 * - One verification event per change too (recordEvent(), migration 0024, Decision 062), in the SAME transaction:
 *   creation, every transition and every lazy expiry. If the event cannot be written, the change rolls back with it.
 */
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  VERIFICATION_SESSION_STATES,
  verificationSessionEvents,
  verificationSessions,
  type VerificationEvent,
  type VerificationEventType,
  type VerificationSession,
  type VerificationSessionState,
} from '../db/schema.js';
import {
  OUTCOME_OF,
  recordEvent,
  sessionFields,
  type EventInput,
  type WalletContext,
} from './verification-events.js';

export type SessionState = VerificationSessionState;
export const SESSION_STATES = VERIFICATION_SESSION_STATES;
export const TERMINAL_STATES = [
  'verified',
  'rejected',
  'declined',
  'expired',
  'cancelled',
] as const satisfies readonly SessionState[];
/** Not final: what the portal shows as "active". */
export const ACTIVE_STATES = [
  'pending',
  'request_retrieved',
  'response_received',
] as const satisfies readonly SessionState[];

/** THE allowed transitions. Anything not listed is refused. */
export const TRANSITIONS: Readonly<Record<SessionState, readonly SessionState[]>> = {
  pending: ['request_retrieved', 'expired', 'cancelled'],
  request_retrieved: ['response_received', 'declined', 'expired', 'cancelled'],
  response_received: ['verified', 'rejected', 'expired', 'cancelled'],
  verified: [],
  rejected: [],
  declined: [],
  expired: [],
  cancelled: [],
};

export const isTerminal = (state: SessionState): boolean =>
  (TERMINAL_STATES as readonly SessionState[]).includes(state);
export const canTransition = (from: SessionState, to: SessionState): boolean =>
  TRANSITIONS[from].includes(to);
/** The states from which `to` may be reached: the WHERE of its UPDATE. */
export const allowedFrom = (to: SessionState): SessionState[] =>
  SESSION_STATES.filter((from) => canTransition(from, to));

/** A short fixed code (CHECK in migration 0018). */
export const REASON_CODE = /^[a-z][a-z0-9_]{1,39}$/;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Columns = Partial<
  Pick<
    typeof verificationSessions.$inferInsert,
    'nonceHash' | 'fetches' | 'requestRetrievedAt' | 'responseReceivedAt'
  >
>;
type FetchesSql = { fetches: SQL };

/** What a transition's verification event holds beyond the session's own fields (Decision 062). */
export interface TransitionEvent {
  /** The wallet request that caused it: its device and network hints. */
  wallet?: WalletContext;
  /** Default: the transition's reason code, if any. */
  reasonCodes?: readonly string[];
  details?: Pick<
    EventInput,
    | 'credentialType'
    | 'issuerOrgId'
    | 'statusResult'
    | 'statusAgeSeconds'
    | 'verificationDurationMs'
    | 'handlingMs'
    | 'requestObjectMs'
    | 'credentialCounts'
  >;
}

export interface TransitionOptions {
  /** verified, rejected or declined only. */
  reasonCode?: string;
  /** Other columns that change with this transition. */
  set?: Columns | (Omit<Columns, 'fetches'> & FetchesSql);
  event?: TransitionEvent;
}

/**
 * The verification event of a session (in the caller's transaction): the session's organisation, template, fetch count
 * and timings, the outcome of a final state, plus `extra`.
 */
export async function recordSessionEvent(
  tx: Tx,
  row: VerificationSession,
  type: VerificationEventType,
  at: Date,
  event: TransitionEvent & { reasonCodes?: readonly string[] } = {},
): Promise<VerificationEvent> {
  return recordEvent(tx, {
    ...sessionFields(row),
    type,
    occurredAt: at,
    outcome: OUTCOME_OF[type] ?? null,
    reasonCodes: event.reasonCodes ?? [],
    ...event.details,
    device: event.wallet?.device ?? null,
    networkHint: event.wallet?.networkHint ?? null,
  });
}

export type TransitionResult =
  /** `event`: the verification event this change wrote (its anomaly score points at it, Decision 083). */
  | { ok: true; session: VerificationSession; from: SessionState; event: VerificationEvent }
  | { ok: false; reason: 'not-found' }
  /** Not from its current state (which may have just become `expired`): it is as it was. */
  | { ok: false; reason: 'not-allowed'; session: VerificationSession };

/** Which session(s) a lazy expiry looks at. */
export type SessionScope =
  { sessionId: string } | { handleHash: string } | { organisationId: string };

const scopeSql = (scope: SessionScope): SQL =>
  'sessionId' in scope
    ? sql`id = ${scope.sessionId}::uuid`
    : 'handleHash' in scope
      ? sql`request_handle_hash = ${scope.handleHash}`
      : sql`organisation_id = ${scope.organisationId}`;
const scopeWhere = (scope: { sessionId: string } | { handleHash: string }) =>
  'sessionId' in scope
    ? eq(verificationSessions.id, scope.sessionId)
    : eq(verificationSessions.requestHandleHash, scope.handleHash);

/**
 * Lazy expiry: every session of the scope that is not final and is past expires_at (inclusive) becomes `expired`, in
 * one statement with its history entries. Returns how many did.
 */
export async function expireOverdue(tx: Tx, scope: SessionScope, at: Date): Promise<number> {
  const active = sql.join(
    ACTIVE_STATES.map((state) => sql`${state}`),
    sql`, `,
  );
  const when = sql`${at.toISOString()}::timestamptz`;
  const result = (await tx.execute(sql`
    WITH overdue AS (
      SELECT id, status FROM verification_sessions
      WHERE ${scopeSql(scope)} AND status IN (${active}) AND expires_at <= ${when}
      FOR UPDATE
    ), expired AS (
      UPDATE verification_sessions AS s
      SET status = 'expired', version = s.version + 1, completed_at = s.expires_at
      FROM overdue
      WHERE s.id = overdue.id AND s.status = overdue.status
      RETURNING s.id, s.organisation_id, overdue.status AS from_status
    )
    INSERT INTO verification_session_events (session_id, organisation_id, from_status, to_status, created_at)
    SELECT id, organisation_id, from_status, 'expired', ${when} FROM expired
    RETURNING session_id
  `)) as unknown as { rows: { session_id: string }[] };
  if (result.rows.length === 0) return 0;
  // their verification events, in the same transaction (Decision 062)
  const rows = await tx
    .select()
    .from(verificationSessions)
    .where(
      inArray(
        verificationSessions.id,
        result.rows.map((r) => r.session_id),
      ),
    )
    .orderBy(verificationSessions.createdAt, verificationSessions.id);
  for (const row of rows) await recordSessionEvent(tx, row, 'expired', at);
  return result.rows.length;
}

/** The conditional UPDATE and its history entry; null when the row was not in an allowed state any more. */
async function apply(
  tx: Tx,
  row: VerificationSession,
  to: SessionState,
  at: Date,
  options: TransitionOptions,
): Promise<{ session: VerificationSession; event: VerificationEvent } | null> {
  const reasonCode = options.reasonCode ?? null;
  if (reasonCode !== null && !REASON_CODE.test(reasonCode))
    throw new TypeError('reason codes are fixed codes'); // a programming error, never data
  const [updated] = await tx
    .update(verificationSessions)
    .set({
      ...options.set,
      status: to,
      version: sql`${verificationSessions.version} + 1`,
      ...(isTerminal(to) ? { completedAt: to === 'expired' ? row.expiresAt : at } : {}),
      ...(reasonCode === null ? {} : { outcomeReasonCode: reasonCode }),
    })
    .where(
      and(
        eq(verificationSessions.id, row.id),
        inArray(verificationSessions.status, allowedFrom(to)),
      ),
    )
    .returning();
  /* v8 ignore next -- the caller holds the row lock and checked the state: the WHERE is a second line of defence */
  if (!updated) return null;
  await tx.insert(verificationSessionEvents).values({
    sessionId: row.id,
    organisationId: row.organisationId,
    fromStatus: row.status,
    toStatus: to,
    reasonCode,
    createdAt: at,
  });
  // every target state is also an event type of the same name
  const event = await recordSessionEvent(tx, updated, to as VerificationEventType, at, {
    ...options.event,
    reasonCodes: options.event?.reasonCodes ?? (reasonCode === null ? [] : [reasonCode]),
  });
  return { session: updated, event };
}

export type SessionLifecycle = ReturnType<typeof createSessionLifecycle>;

export function createSessionLifecycle(db: Db, { now }: { now: () => Date }) {
  /**
   * Runs `work` in a transaction with the session of `scope` locked (FOR UPDATE), after its lazy expiry. `row` is null
   * for an unknown session. `transition` changes it within the same transaction.
   */
  async function withSession<T>(
    scope: { sessionId: string } | { handleHash: string },
    work: (context: {
      tx: Tx;
      row: VerificationSession | null;
      at: Date;
      transition: (to: SessionState, options?: TransitionOptions) => Promise<TransitionResult>;
    }) => Promise<T>,
  ): Promise<T> {
    return db.transaction(async (tx) => {
      const at = now();
      await expireOverdue(tx, scope, at);
      const [row] = await tx
        .select()
        .from(verificationSessions)
        .where(scopeWhere(scope))
        .for('update');
      const transition = async (
        to: SessionState,
        options: TransitionOptions = {},
      ): Promise<TransitionResult> => {
        if (!row) return { ok: false, reason: 'not-found' };
        if (!canTransition(row.status, to))
          return { ok: false, reason: 'not-allowed', session: row };
        const applied = await apply(tx, row, to, at, options);
        /* v8 ignore next -- see apply(): unreachable under the row lock */
        if (!applied) return { ok: false, reason: 'not-allowed', session: row };
        return { ok: true, session: applied.session, from: row.status, event: applied.event };
      };
      return work({ tx, row: row ?? null, at, transition });
    });
  }

  return {
    withSession,

    /** One transition of one session (after its lazy expiry). Never throws for a refused one. */
    transition(
      scope: { sessionId: string } | { handleHash: string },
      to: SessionState,
      options: TransitionOptions = {},
    ): Promise<TransitionResult> {
      return withSession(scope, ({ transition }) => transition(to, options));
    },

    /** Lazy expiry of every overdue session of an organisation (before a list), or of one session. */
    expireOverdue(scope: SessionScope): Promise<number> {
      return db.transaction((tx) => expireOverdue(tx, scope, now()));
    },

    /** The history entry of a new session (in the transaction that inserted it). */
    async recordCreated(tx: Tx, row: VerificationSession): Promise<VerificationEvent> {
      await tx.insert(verificationSessionEvents).values({
        sessionId: row.id,
        organisationId: row.organisationId,
        fromStatus: null,
        toStatus: 'pending',
        reasonCode: null,
        createdAt: row.createdAt,
      });
      return recordSessionEvent(tx, row, 'session_created', row.createdAt);
    },
  };
}
