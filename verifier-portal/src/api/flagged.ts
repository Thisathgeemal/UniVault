/**
 * Flagged activity (Decision 089, docs/api/verifier-api.md §7): verification events whose latest activity check is
 * suspicious, for human review. The backend applies the scope (administrators: the organisation; officers: events of the
 * sessions they started). Filters live in the URL query; the data only in the query cache (memory), never in storage.
 * A review is a decision and a category from fixed lists: never free text.
 */
import type { ApiClient } from '@univault/portal-core';
import { z } from 'zod';
import { dayBound } from './history.js';

/** The event types a flag can be of, in the order of the filter (the backend scores these). */
export const FLAGGED_EVENT_TYPES = [
  'session_created',
  'verified',
  'rejected',
  'submission_refused',
] as const;
export type FlaggedEventType = (typeof FLAGGED_EVENT_TYPES)[number];

export const REVIEW_STATES = ['new', 'reviewed_legitimate', 'reviewed_concern'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

export const REVIEW_DECISIONS = ['legitimate', 'concern'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

/** The categories of each decision (the backend's REVIEW_CATEGORIES and the CHECK of migration 0030). */
export const REVIEW_CATEGORIES: Record<ReviewDecision, readonly ReviewCategory[]> = {
  legitimate: ['known_busy_period', 'staff_testing', 'system_issue', 'other'],
  concern: ['suspected_misuse', 'system_issue', 'other'],
};
export const ALL_REVIEW_CATEGORIES = [
  'known_busy_period',
  'staff_testing',
  'system_issue',
  'suspected_misuse',
  'other',
] as const;
export type ReviewCategory = (typeof ALL_REVIEW_CATEGORIES)[number];

const templateText = z.object({ en: z.string(), si: z.string() });
const itemSchema = z.object({
  id: z.string(),
  occurredAt: z.string(),
  // any event type the backend may score; the page words the known ones and a generic one otherwise
  type: z.string(),
  sessionId: z.string().nullable(),
  reference: z.string().nullable(),
  templateId: z.string().nullable(),
  templateName: templateText.nullable(),
  templateVersion: z.number().int().nullable(),
  credentialType: z.string().nullable(),
  score: z.number().min(0).max(1),
  threshold: z.number().gt(0).lt(1),
  modelVersion: z.string(),
  reasons: z.array(z.string()),
  scoredAt: z.string(),
  review: z.object({
    state: z.enum(REVIEW_STATES),
    category: z.enum(ALL_REVIEW_CATEGORIES).nullable(),
    reviewedBy: z.string().nullable(),
    reviewedAt: z.string().nullable(),
    count: z.number().int().min(0),
  }),
});
export type FlaggedItem = z.infer<typeof itemSchema>;
const pageSchema = z.object({
  items: z.array(itemSchema),
  nextCursor: z.string().nullable(),
  serverTime: z.string(),
});
export type FlaggedPage = z.infer<typeof pageSchema>;

/** The filters as the URL holds them (calendar days in Asia/Colombo). */
export interface FlaggedFilters {
  from: string;
  to: string;
  type: FlaggedEventType | '';
  review: ReviewState | '';
}
export const NO_FLAGGED_FILTERS: FlaggedFilters = { from: '', to: '', type: '', review: '' };
export const FLAGGED_PAGE_SIZE = 25;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | '' =>
  value !== null && (list as readonly string[]).includes(value) ? (value as T) : '';

/** The filters of a URL query; anything malformed is left out. */
export function flaggedFiltersFrom(params: URLSearchParams): FlaggedFilters {
  const day = (name: string) => {
    const value = params.get(name) ?? '';
    return DAY.test(value) ? value : '';
  };
  return {
    from: day('from'),
    to: day('to'),
    type: oneOf(FLAGGED_EVENT_TYPES, params.get('type')),
    review: oneOf(REVIEW_STATES, params.get('review')),
  };
}

export function flaggedFiltersToParams(filters: FlaggedFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.type) params.set('type', filters.type);
  if (filters.review) params.set('review', filters.review);
  return params;
}

export const hasFlaggedFilters = (filters: FlaggedFilters): boolean =>
  flaggedFiltersToParams(filters).toString() !== '';

export function flaggedQuery(filters: FlaggedFilters, cursor: string | null): string {
  const query = new URLSearchParams();
  if (filters.from) query.set('from', dayBound(filters.from, 'start'));
  if (filters.to) query.set('to', dayBound(filters.to, 'end'));
  if (filters.type) query.set('type', filters.type);
  if (filters.review) query.set('review', filters.review);
  query.set('limit', String(FLAGGED_PAGE_SIZE));
  if (cursor) query.set('cursor', cursor);
  return query.toString();
}

/** Every flagged query (list and summary) starts with this: invalidated after a review. */
export const FLAGGED_QUERY_ROOT = ['verifier', 'flagged'] as const;
export const FLAGGED_SUMMARY_KEY = [...FLAGGED_QUERY_ROOT, 'summary'] as const;

export async function fetchFlagged(
  api: ApiClient,
  filters: FlaggedFilters,
  { cursor, signal }: { cursor: string | null; signal: AbortSignal },
): Promise<FlaggedPage> {
  const body = await api.request<unknown>(
    `/verifier/flagged-events?${flaggedQuery(filters, cursor)}`,
    { signal },
  );
  return pageSchema.parse(body);
}

export async function fetchFlaggedSummary(
  api: ApiClient,
  signal: AbortSignal,
): Promise<{ newCount: number }> {
  const body = await api.request<unknown>('/verifier/flagged-events/summary', { signal });
  return z.object({ newCount: z.number().int().min(0) }).parse(body);
}

export async function reviewFlagged(
  api: ApiClient,
  id: string,
  review: { decision: ReviewDecision; category: ReviewCategory },
): Promise<FlaggedItem> {
  const body = await api.request<unknown>(
    `/verifier/flagged-events/${encodeURIComponent(id)}/review`,
    { method: 'POST', body: review },
  );
  return itemSchema.parse(body);
}
