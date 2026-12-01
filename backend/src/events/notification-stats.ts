/**
 * The numbers issuer staff may see about notifications (Decision 036): only what is independent of any wallet being
 * connected. Delivery and connection counts must NOT be added here: comparing totals before and after one action would
 * tell whether that holder's wallet was online. They stay inside the channel (events-server.ts, debug log).
 * In this process's memory, per issuer: they start at zero with the server.
 */
export interface NotificationCounts {
  /** Changes handed to the channel (a revocation or reissue of a signed credential), whoever listens. */
  eventsPublished: number;
  /** Changes that could not be handed to it: the change itself stands, the wallets learn it with their next pull. */
  publishFailures: number;
}

export interface NotificationStats {
  count(issuerId: string, what: keyof NotificationCounts): void;
  snapshot(issuerId: string): NotificationCounts;
}

const ZERO: NotificationCounts = { eventsPublished: 0, publishFailures: 0 };

export function createNotificationStats(): NotificationStats {
  const issuers = new Map<string, NotificationCounts>();
  return {
    count(issuerId, what) {
      const counts = issuers.get(issuerId) ?? { ...ZERO };
      counts[what] += 1;
      issuers.set(issuerId, counts);
    },
    snapshot: (issuerId) => ({ ...(issuers.get(issuerId) ?? ZERO) }),
  };
}
