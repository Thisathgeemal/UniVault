/**
 * Publishing a committed status change, without any effect on the staff action that made it (Decisions 034, 036):
 * never throws, never waits, returns nothing. What goes wrong is logged and counted; the wallets learn the change
 * with their next signed status pull. Who was told is not known here and never reaches the staff member.
 */
import type { Logger } from 'pino';
import type { NotificationStats } from './notification-stats.js';
import type { StatusEventPublisher } from './status-events.js';

export interface CommittedChange {
  issuerId: string;
  credentialId: string;
  /** The route template of the staff action, for the log: never a URL with an id. */
  route: string;
}

export interface StatusAnnouncer {
  /** Call it only after the change was committed, and only for a credential that a wallet can hold. */
  announce(change: CommittedChange): void;
}

export function createStatusAnnouncer(options: {
  publisher: StatusEventPublisher;
  stats: NotificationStats;
  /** The application's logger, not a request's: that one is bound to a URL with the credential's id. */
  logger: Logger;
}): StatusAnnouncer {
  const { publisher, stats, logger } = options;
  return {
    announce({ issuerId, credentialId, route }) {
      const published = () => stats.count(issuerId, 'eventsPublished');
      const failed = (err: unknown) => {
        stats.count(issuerId, 'publishFailures');
        logger.warn(
          // the class only: a message may name the credential
          { issuerId, route, errorName: err instanceof Error ? err.constructor.name : typeof err },
          'Status event not published',
        );
      };
      try {
        // `void` in the interface, but a broker's publish() may well be async: its rejection is ours, too
        const result: unknown = publisher.publish(credentialId);
        if (result instanceof Promise) result.then(published, failed);
        else published();
      } catch (err) {
        failed(err);
      }
    },
  };
}
