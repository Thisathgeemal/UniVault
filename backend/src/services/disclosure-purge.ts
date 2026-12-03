/**
 * The scheduled purge of verification disclosures past their retention (Decision 043; Decision 054 adds the timer).
 * The lazy purge (every result read) and the start-up purge stay: this one deletes claims nobody reads any more.
 *
 * - Every `intervalMinutes` (VERIFICATION_PURGE_INTERVAL_MINUTES, default 60) purgeExpiredDisclosures() runs once;
 *   a run still going when the next is due is not doubled (the next one is skipped).
 * - stop(): no further runs; it waits for a run in progress, so the database can be closed after it.
 * - The timer is unref'd: it never keeps the process alive. Logged: the number deleted (info) or the error's class
 *   (warn); never a session id or a value.
 */
import type { Logger } from 'pino';
import type { Db } from '../db/client.js';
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
}): DisclosurePurge {
  const { db, logger } = options;
  const now = options.now ?? (() => new Date());
  const purge = options.purge ?? purgeExpiredDisclosures;
  let running: Promise<number | null> | null = null;

  const runOnce = (): Promise<number | null> => {
    if (running) return running; // never two at once
    running = purge(db, now())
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
