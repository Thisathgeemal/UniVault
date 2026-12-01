/**
 * Notifications in numbers (docs/api/status-events-api.md section 11, Decision 036). Administrators only, and only what
 * is independent of any wallet being connected: never deliveries or connections.
 */
import { z } from 'zod';
import type { ApiClient } from '@univault/portal-core';

export const NOTIFICATION_COUNTS = ['eventsPublished', 'publishFailures'] as const;

const count = z.number().int().min(0);
const statsSchema = z.object({
  eventsPublished: count,
  publishFailures: count,
});
export type NotificationStats = z.infer<typeof statsSchema>;

export const NOTIFICATION_STATS_QUERY_KEY = ['notification-stats'] as const;

export async function fetchNotificationStats(
  api: ApiClient,
  issuerId: string,
  signal?: AbortSignal,
): Promise<NotificationStats> {
  const body = await api.request<unknown>(
    `/issuers/${encodeURIComponent(issuerId)}/notifications/stats`,
    signal ? { signal } : {},
  );
  return statsSchema.parse(body);
}
