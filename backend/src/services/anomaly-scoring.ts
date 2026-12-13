/**
 * Anomaly scoring of verification events (Decisions 082-084, docs/ai/integration.md). Advisory only (Decision 069): a
 * score never changes an outcome, a reason code, the wallet's answer or anything the verification decided.
 *
 * - Synchronous (verified / rejected): scoreInTransaction() runs in the transaction that ends the session, AFTER the
 *   outcome is fixed and its event written: the request is built from that transaction (the event counts itself), the
 *   AI client answers within AI_SERVICE_TIMEOUT_MS (or the circuit answers at once), and the result is returned for
 *   verification_results and appended as an anomaly_scored event in a SAVEPOINT: a failure there is logged and leaves
 *   the verification as it is.
 * - Background (session_created, submission_refused): enqueue() after the event's transaction committed. An in-process
 *   queue, at most QUEUE_CONCURRENCY at a time and QUEUE_MAX_LENGTH waiting; when full, the OLDEST waiting event is
 *   dropped and recorded as not_scored queue_full. A background failure is logged (class name only) and never reaches a
 *   request.
 * - Append-only (Decision 083): a score is a NEW event (anomaly_scored, pointing at the scored event), never an update of
 *   the scored row: the hash chain stays as it was and verifies.
 * - Disabled (AI_SCORING_ENABLED false): results are stored as not_scored disabled, no event is appended, nothing queued.
 */
import { eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Db } from '../db/client.js';
import { verificationEvents, type VerificationEvent } from '../db/schema.js';
import type { AiClient, AiClientStats, CircuitState, ScoreOutcome } from './ai-client.js';
import { buildScoreRequest } from './ai-features.js';
import { recordEvent, type AnomalyFields, type EventInput } from './verification-events.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export const QUEUE_CONCURRENCY = 4;
export const QUEUE_MAX_LENGTH = 1000;

export interface AiHealthView {
  status: 'ok' | 'degraded' | 'disabled';
  modelVersion: string | null;
  circuit: CircuitState | null;
}

export interface AnomalyScoring {
  /** In the final transaction of an answer: the score of `event` (written in `tx`). Never throws. */
  scoreInTransaction(tx: Tx, event: VerificationEvent): Promise<AnomalyFields>;
  /** After the event's transaction committed: score it in the background. Never throws. */
  enqueue(eventId: string): void;
  /** For /health. */
  health(): AiHealthView;
  /** Counters and circuit (logs, tests). */
  stats(): (AiClientStats & { queued: number; active: number; dropped: number }) | null;
  /** Resolves when nothing is waiting or running (tests, shutdown). */
  drain(): Promise<void>;
  /** Stops the health probe and the queue (nothing new is taken), then waits for the running jobs. */
  stop(): Promise<void>;
}

const MODEL_VERSION = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const REASON = /^[a-z][a-z0-9_]{0,63}$/;
const CONTRACT_VERSIONS: ReadonlySet<string> = new Set(['1.0', '1.1', '1.2']);

/**
 * The CHECK of migration 0028 (anomaly_fields_valid) for a score, in code: the client's checks already guarantee it
 * (the response schema is narrower), but the stored result must never be refused because of the AI, so a score that
 * would be is stored as Not Scored (invalid_response) instead.
 */
export function storableScore(outcome: Extract<ScoreOutcome, { status: 'scored' }>): boolean {
  const { score, threshold } = outcome;
  return (
    Number.isFinite(score) &&
    score >= 0 &&
    score <= 1 &&
    Number.isFinite(threshold) &&
    threshold > 0 &&
    threshold < 1 &&
    outcome.isAnomaly === score >= threshold &&
    MODEL_VERSION.test(outcome.modelVersion) &&
    CONTRACT_VERSIONS.has(outcome.contractVersion) &&
    outcome.reasons.every((r) => REASON.test(r)) &&
    Number.isFinite(outcome.latencyMs) &&
    outcome.latencyMs >= 0
  );
}

const storedLatency = (latencyMs: number | null) =>
  latencyMs === null || !Number.isFinite(latencyMs) ? null : Math.max(0, Math.round(latencyMs));

/** An outcome of the client as the stored anomaly fields. */
export function anomalyFields(outcome: ScoreOutcome, at: Date): AnomalyFields {
  if (outcome.status === 'scored' && !storableScore(outcome))
    return notScored('invalid_response', storedLatency(outcome.latencyMs), at);
  if (outcome.status === 'scored')
    return {
      status: 'scored',
      label: outcome.isAnomaly ? 'suspicious' : 'normal',
      score: outcome.score,
      threshold: outcome.threshold,
      modelVersion: outcome.modelVersion,
      contractVersion: outcome.contractVersion,
      reasons: outcome.reasons.slice(0, 5),
      notScoredReason: null,
      latencyMs: storedLatency(outcome.latencyMs)!,
      scoredAt: at,
    };
  return notScored(outcome.reason, storedLatency(outcome.latencyMs), at);
}

export function notScored(
  reason: NonNullable<AnomalyFields['notScoredReason']>,
  latencyMs: number | null,
  at: Date,
): AnomalyFields {
  return {
    status: 'not_scored',
    label: null,
    score: null,
    threshold: null,
    modelVersion: null,
    contractVersion: null,
    reasons: null,
    notScoredReason: reason,
    latencyMs,
    scoredAt: at,
  };
}

/** The anomaly_scored event of a score: same organisation (chain) and session as the scored event, nothing else of it. */
export function anomalyEvent(scored: VerificationEvent, anomaly: AnomalyFields): EventInput {
  return {
    type: 'anomaly_scored',
    occurredAt: anomaly.scoredAt,
    orgId: scored.orgId,
    sessionId: scored.sessionId,
    scoredEventId: scored.id,
    anomaly,
  };
}

const errorClass = (error: unknown) =>
  error instanceof Error ? error.constructor.name : typeof error;

/** Scoring switched off: every result Not Scored (disabled), nothing appended or queued. */
export function disabledAnomalyScoring(now: () => Date): AnomalyScoring {
  return {
    scoreInTransaction: () => Promise.resolve(notScored('disabled', null, now())),
    enqueue: () => undefined,
    health: () => ({ status: 'disabled', modelVersion: null, circuit: null }),
    stats: () => null,
    drain: () => Promise.resolve(),
    stop: () => Promise.resolve(),
  };
}

export interface AnomalyScoringOptions {
  db: Db;
  client: AiClient;
  logger: Logger;
  now: () => Date;
  concurrency?: number;
  maxLength?: number;
  /** How often to probe the AI service's /health; 0 = only once at start. */
  probeIntervalMs?: number;
}

export function createAnomalyScoring(options: AnomalyScoringOptions): AnomalyScoring {
  const { db, client, logger, now } = options;
  const concurrency = options.concurrency ?? QUEUE_CONCURRENCY;
  const maxLength = options.maxLength ?? QUEUE_MAX_LENGTH;
  const waiting: string[] = [];
  let active = 0;
  let dropped = 0;
  let stopped = false;
  let idleWaiters: (() => void)[] = [];
  const pending = new Set<Promise<void>>();

  const track = (work: Promise<void>) => {
    pending.add(work);
    void work.finally(() => {
      pending.delete(work);
      settleIdle();
    });
  };
  const settleIdle = () => {
    if (waiting.length === 0 && active === 0 && pending.size === 0) {
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const resolve of waiters) resolve();
    }
  };

  /** Appends the anomaly_scored event of `scored` in its own transaction. */
  const append = (scored: VerificationEvent, anomaly: AnomalyFields) =>
    db.transaction(async (tx) => {
      await recordEvent(tx, anomalyEvent(scored, anomaly));
    });

  const readEvent = async (eventId: string): Promise<VerificationEvent | null> => {
    const [row] = await db
      .select()
      .from(verificationEvents)
      .where(eq(verificationEvents.id, eventId));
    return row ?? null;
  };

  const scoreLater = async (eventId: string): Promise<void> => {
    try {
      const event = await readEvent(eventId);
      if (!event) return;
      let anomaly: AnomalyFields;
      try {
        anomaly = anomalyFields(await client.score(await buildScoreRequest(db, event)), now());
      } catch (error) {
        logger.warn({ errorClass: errorClass(error) }, 'Background anomaly request not built');
        anomaly = notScored('error', null, now());
      }
      await append(event, anomaly);
    } catch (error) {
      logger.warn(
        { errorClass: errorClass(error) },
        'Background anomaly score not recorded (the verification is unaffected)',
      );
    }
  };

  const recordQueueFull = async (eventId: string): Promise<void> => {
    try {
      const event = await readEvent(eventId);
      if (event) await append(event, notScored('queue_full', null, now()));
    } catch (error) {
      logger.warn({ errorClass: errorClass(error) }, 'queue_full not recorded');
    }
  };

  const pump = () => {
    while (!stopped && active < concurrency && waiting.length > 0) {
      const eventId = waiting.shift()!;
      active += 1;
      void scoreLater(eventId).finally(() => {
        active -= 1;
        pump();
        settleIdle();
      });
    }
  };

  let probeTimer: NodeJS.Timeout | undefined;
  const probe = () => {
    track(
      client.probeHealth().then(
        (health) => {
          const stats = client.stats();
          logger.info(
            {
              ai: health.status,
              modelVersion: health.modelVersion,
              circuit: stats.circuit,
              scored: stats.scored,
              notScored: stats.notScored,
              dropped,
            },
            'AI service health',
          );
        },
        /* v8 ignore next -- probeHealth() never rejects */
        () => undefined,
      ),
    );
  };
  probe(); // at start-up, never awaited: the backend starts whatever the AI service does
  if (options.probeIntervalMs) {
    probeTimer = setInterval(probe, options.probeIntervalMs);
    probeTimer.unref();
  }

  return {
    async scoreInTransaction(tx, event) {
      let anomaly: AnomalyFields;
      try {
        const request = await buildScoreRequest(tx, event);
        anomaly = anomalyFields(await client.score(request), now());
      } catch (error) {
        logger.warn({ errorClass: errorClass(error) }, 'Anomaly request not built');
        anomaly = notScored('error', null, now());
      }
      // a savepoint: if the event cannot be written, the verification stays exactly as it is
      await tx
        .transaction(async (sp) => {
          await recordEvent(sp, anomalyEvent(event, anomaly));
        })
        .catch((error: unknown) =>
          logger.warn(
            { errorClass: errorClass(error) },
            'anomaly_scored event not recorded (the verification is unaffected)',
          ),
        );
      return anomaly;
    },

    enqueue(eventId) {
      if (stopped) return;
      if (waiting.length >= maxLength) {
        const oldest = waiting.shift()!;
        dropped += 1;
        track(recordQueueFull(oldest));
      }
      waiting.push(eventId);
      pump();
    },

    health() {
      const stats = client.stats();
      const ok = stats.lastHealth?.status === 'ok' && stats.circuit === 'closed';
      return {
        status: ok ? 'ok' : 'degraded',
        modelVersion: stats.lastHealth?.modelVersion ?? null,
        circuit: stats.circuit,
      };
    },

    stats() {
      return { ...client.stats(), queued: waiting.length, active, dropped };
    },

    drain() {
      if (waiting.length === 0 && active === 0 && pending.size === 0) return Promise.resolve();
      return new Promise<void>((resolve) => idleWaiters.push(resolve));
    },

    async stop() {
      if (probeTimer) clearInterval(probeTimer);
      stopped = true;
      waiting.length = 0;
      await new Promise<void>((resolve) => {
        if (active === 0 && pending.size === 0) resolve();
        else idleWaiters.push(resolve);
      });
    },
  };
}
