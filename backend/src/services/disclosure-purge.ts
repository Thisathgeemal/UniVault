/**
 * The scheduled purge of verification disclosures past their retention (Decision 043; Decision 054 adds the timer).
 * The lazy purge (every result read) and the start-up purge stay: this one deletes claims nobody reads any more.
 *
 * - Every `intervalMinutes` (VERIFICATION_PURGE_INTERVAL_MINUTES, default 60) purgeExpiredDisclosures() runs once;
 *   a run still going when the next is due is not doubled (the next one is skipped).
 * - stop(): no further runs; it waits for a run in progress, so the database can be closed after it.
 * - The timer is unref'd: it never keeps the process alive. Logged: the number deleted (info) or the error's class
 *   (warn); never a session id or a value.
 * - With `eventRetentionDays` (VERIFICATION_EVENT_RETENTION_DAYS, Decision 062) each run also deletes the verification
 *   events older than that (purgeVerificationEvents(): each chain keeps a checkpoint hash). A failure of one purge
 *   never stops the other.
 * - Every run also deletes credential activity rows older than 24 hours (purgeCredentialActivity(), Decision 071; they
 *   are also purged at start-up and in every insert). A failure there never stops the other purges either.
 * - Every run also expires recovery requests past their time and deletes the offers attached to closed ones
 *   (purgeRecoveryRequests(), Decision 091); likewise logged on its own.
 */
import type { Logger } from 'pino';
import type { Db } from '../db/client.js';
import { purgeCredentialActivity } from './credential-activity.js';
import { purgeRecoveryRequests } from './recovery-requests.service.js';
import { purgeVerificationEvents } from './verification-events.js';
import { purgeExpiredDisclosures } from './verification-results.service.js';

export interface DisclosurePurge {
  /** One run now (also what the timer calls). Never throws; resolves with the number deleted, or null on failure. */
  runOnce(): Promise<number | null>;
  /** Stops the timer and waits for a run in progress. */
  stop(): Promise<void>;
}

export function startDisclosurePurge(options: {
  db: Db;
  intervalMinutes: number;
  logger: Pick<Logger, 'info' | 'warn'>;
  now?: () => Date;
  /** Tests only: the purge itself. */
  purge?: (db: Db, at: Date) => Promise<number>;
  /** VERIFICATION_EVENT_RETENTION_DAYS: also purge verification events older than this. */
  eventRetentionDays?: number;
  /** Tests only: the event purge itself. */
  purgeEvents?: (db: Db, cutoff: Date) => Promise<number>;
  /** Tests only: the credential activity purge itself. */
  purgeActivity?: (db: Db, now: Date) => Promise<number>;
  /** Tests only: the recovery request purge itself. */
  purgeRecovery?: (db: Db, now: Date) => Promise<number>;
}): DisclosurePurge {
  const { db, logger } = options;
  const now = options.now ?? (() => new Date());
  const purge = options.purge ?? purgeExpiredDisclosures;
  const purgeEvents = options.purgeEvents ?? purgeVerificationEvents;
  const purgeActivity = options.purgeActivity ?? purgeCredentialActivity;
  const purgeRecovery = options.purgeRecovery ?? purgeRecoveryRequests;
  let running: Promise<number | null> | null = null;

  /** The credential activity purge of one run (24 hours, Decision 071): logged on its own, never fails the run. */
  const runActivityPurge = async (at: Date): Promise<void> => {
    try {
      const deleted = await purgeActivity(db, at);
      if (deleted > 0)
        logger.info({ purged: deleted }, 'Credential activity older than 24 hours deleted');
    } catch (error) {
      logger.warn(
        { errorClass: error instanceof Error ? error.constructor.name : typeof error },
        'Scheduled purge of credential activity failed: tried again at the next interval',
      );
    }
  };

  /** Recovery requests past their time (Decision 091): logged on its own, never fails the run. */
  const runRecoveryPurge = async (at: Date): Promise<void> => {
    try {
      const expired = await purgeRecovery(db, at);
      if (expired > 0) logger.info({ expired }, 'Recovery requests past their time expired');
    } catch (error) {
      logger.warn(
        { errorClass: error instanceof Error ? error.constructor.name : typeof error },
        'Scheduled purge of recovery requests failed: tried again at the next interval',
      );
    }
  };

  /** The event purge of one run: logged on its own, never fails the run. */
  const runEventPurge = async (at: Date): Promise<void> => {
    await runActivityPurge(at);
    await runRecoveryPurge(at);
    if (options.eventRetentionDays === undefined) return;
    try {
      const deleted = await purgeEvents(
        db,
        new Date(at.getTime() - options.eventRetentionDays * 86_400_000),
      );
      if (deleted > 0)
        logger.info({ purged: deleted }, 'Verification events past their retention deleted');
    } catch (error) {
      logger.warn(
        { errorClass: error instanceof Error ? error.constructor.name : typeof error },
        'Scheduled purge of verification events failed: tried again at the next interval',
      );
    }
  };

  const runOnce = (): Promise<number | null> => {
    if (running) return running; // never two at once
    const at = now();
    running = purge(db, at)
      .finally(() => runEventPurge(at))
      .then((deleted) => {
        if (deleted > 0)
          logger.info({ purged: deleted }, 'Expired verification disclosures deleted');
        return deleted;
      })
      .catch((error: unknown) => {
        logger.warn(
          { errorClass: error instanceof Error ? error.constructor.name : typeof error },
          'Scheduled purge of verification disclosures failed: tried again at the next interval',
        );
        return null;
      })
      .finally(() => {
        running = null;
      });
    return running;
  };

  // after stop() the cleared timer never fires again
  const timer = setInterval(() => void runOnce(), options.intervalMinutes * 60_000);
  timer.unref();

  return {
    runOnce,
    async stop() {
      clearInterval(timer);
      await running;
    },
  };
}
