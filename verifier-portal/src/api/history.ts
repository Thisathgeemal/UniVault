/**
 * The history of finished verifications and the steps of one (backend, docs/api/verification-sessions-api.md §3.2–§3.3,
 * Decision 045). The backend applies the scope: an administrator gets the organisation's sessions, an officer their own.
 * Nothing in these answers is a claim; nothing of them is ever stored outside the query cache (memory). Each item has the
 * advisory activity check LABEL (Decision 088) and, from Decision 089, its score and threshold (numbers only: no model,
 * no reasons); the list can be ordered by the score (`sort=score` in the URL, `sort=anomaly_score` for the backend).
 */
import { PORTAL_TIME_ZONE, type ApiClient } from '@univault/portal-core';
import { z } from 'zod';
import { SESSION_STATES } from './sessions.js';

export const HISTORY_RESULTS = [
  'accepted',
  'rejected',
  'declined',
  'expired',
  'cancelled',
] as const;
export type HistoryResult = (typeof HISTORY_RESULTS)[number];

/** The activity check of an item (Decision 088): its label only; null = no result, or one from before scoring. */
export const HISTORY_ANOMALY_LABELS = ['suspicious', 'normal', 'not_scored'] as const;
export type HistoryAnomalyLabel = (typeof HISTORY_ANOMALY_LABELS)[number];

/** The orders of the list (Decision 089): newest first (default) or highest activity score first. */
export const HISTORY_SORTS = ['newest', 'score'] as const;
export type HistorySort = (typeof HISTORY_SORTS)[number];

const templateText = z.object({ en: z.string(), si: z.string() });
const itemSchema = z.object({
  id: z.string(),
  reference: z.string(),
  state: z.enum(['verified', 'rejected', 'declined', 'expired', 'cancelled']),
  result: z.enum(HISTORY_RESULTS),
  templateId: z.string(),
  templateName: templateText.nullable(),
  templateVersion: z.number().int(),
  credentialType: z.string().nullable(),
  credentialTypeSource: z.enum(['presented', 'requested']),
  createdAt: z.string(),
  completedAt: z.string(),
  createdBy: z.object({ id: z.string(), displayName: z.string() }),
  // an older backend has no label: as a result from before scoring
  anomalyLabel: z.enum(HISTORY_ANOMALY_LABELS).nullable().default(null),
  // Decision 089: the score of a scored result and its threshold; null otherwise (and from an older backend)
  anomalyScore: z.number().min(0).max(1).nullable().default(null),
  anomalyThreshold: z.number().gt(0).lt(1).nullable().default(null),
});
export type HistoryItem = z.infer<typeof itemSchema>;
const pageSchema = z.object({
  items: z.array(itemSchema),
  nextCursor: z.string().nullable(),
  serverTime: z.string(),
});
export type HistoryPage = z.infer<typeof pageSchema>;

const eventSchema = z.object({
  fromState: z.enum(SESSION_STATES).nullable(),
  toState: z.enum(SESSION_STATES),
  reasonCode: z.string().nullable(),
  at: z.string(),
});
export type SessionEvent = z.infer<typeof eventSchema>;

/** The filters as the URL holds them (calendar days in the portal's time zone, Asia/Colombo). */
export interface HistoryFilters {
  /** YYYY-MM-DD */
  from: string;
  to: string;
  results: HistoryResult[];
  templateId: string;
  /** 4 to 8 characters of the reference, or empty. */
  reference: string;
  /** A staff id (administrators only), or empty. */
  createdBy: string;
  /** The activity check label (Decision 088), or empty for all. */
  activity: HistoryAnomalyLabel | '';
  /** The order (not a filter: hasFilters() leaves it out). */
  sort: HistorySort;
}
export const NO_FILTERS: HistoryFilters = {
  from: '',
  to: '',
  results: [],
  templateId: '',
  reference: '',
  createdBy: '',
  activity: '',
  sort: 'newest',
};

export const HISTORY_PAGE_SIZE = 25;
export const REFERENCE_MIN = 4;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REFERENCE = /^[0-9a-f]{4,8}$/i;

/** The offset of the portal's time zone at an instant, e.g. "+05:30" (Asia/Colombo has no daylight saving). */
export function zoneOffset(at: Date = new Date()): string {
  const name = new Intl.DateTimeFormat('en', {
    timeZone: PORTAL_TIME_ZONE,
    timeZoneName: 'longOffset',
  })
    .formatToParts(at)
    .find((part) => part.type === 'timeZoneName')?.value;
  const offset = name?.replace(/^GMT/, '');
  return offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : '+00:00';
}

/** A calendar day's first or last millisecond in the portal's time zone, as ISO 8601 with its offset. */
export function dayBound(day: string, end: 'start' | 'end'): string {
  const time = end === 'start' ? '00:00:00.000' : '23:59:59.999';
  return `${day}T${time}${zoneOffset(new Date(`${day}T12:00:00Z`))}`;
}

/** The filters of a URL query; anything malformed is left out (the page then shows the rest). */
export function filtersFrom(params: URLSearchParams): HistoryFilters {
  const day = (name: string) => {
    const value = params.get(name) ?? '';
    return DAY.test(value) ? value : '';
  };
  const reference = params.get('reference') ?? '';
  const activity = params.get('activity') ?? '';
  return {
    from: day('from'),
    to: day('to'),
    results: (params.get('result') ?? '')
      .split(',')
      .filter((r): r is HistoryResult => (HISTORY_RESULTS as readonly string[]).includes(r)),
    templateId: params.get('template') ?? '',
    reference: REFERENCE.test(reference) ? reference : '',
    createdBy: params.get('createdBy') ?? '',
    activity: (HISTORY_ANOMALY_LABELS as readonly string[]).includes(activity)
      ? (activity as HistoryAnomalyLabel)
      : '',
    sort: params.get('sort') === 'score' ? 'score' : 'newest',
  };
}

/** The URL query of filters (empty ones left out, in a fixed order). */
export function filtersToParams(filters: HistoryFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.results.length > 0)
    params.set('result', HISTORY_RESULTS.filter((r) => filters.results.includes(r)).join(','));
  if (filters.templateId) params.set('template', filters.templateId);
  if (filters.reference) params.set('reference', filters.reference);
  if (filters.createdBy) params.set('createdBy', filters.createdBy);
  if (filters.activity) params.set('activity', filters.activity);
  if (filters.sort === 'score') params.set('sort', 'score');
  return params;
}

export const hasFilters = (filters: HistoryFilters): boolean =>
  filtersToParams({ ...filters, sort: 'newest' }).toString() !== '';

/** The backend's query: day bounds as instants with the offset; createdBy only when the caller may use it. */
export function historyQuery(
  filters: HistoryFilters,
  { isAdmin, cursor }: { isAdmin: boolean; cursor: string | null },
): string {
  const query = new URLSearchParams();
  if (filters.from) query.set('from', dayBound(filters.from, 'start'));
  if (filters.to) query.set('to', dayBound(filters.to, 'end'));
  if (filters.results.length > 0) query.set('result', filters.results.join(','));
  if (filters.templateId) query.set('templateId', filters.templateId);
  if (filters.reference) query.set('reference', filters.reference.toLowerCase());
  if (isAdmin && filters.createdBy) query.set('createdBy', filters.createdBy);
  if (filters.activity) query.set('anomaly', filters.activity);
  if (filters.sort === 'score') query.set('sort', 'anomaly_score');
  query.set('limit', String(HISTORY_PAGE_SIZE));
  if (cursor) query.set('cursor', cursor);
  return query.toString();
}

export const HISTORY_QUERY_ROOT = ['verifier', 'sessions', 'history'] as const;

export async function fetchHistory(
  api: ApiClient,
  filters: HistoryFilters,
  options: { isAdmin: boolean; cursor: string | null; signal: AbortSignal },
): Promise<HistoryPage> {
  const body = await api.request<unknown>(
    `/verifier/sessions/history?${historyQuery(filters, options)}`,
    { signal: options.signal },
  );
  return pageSchema.parse(body);
}

/**
 * One finished session's history item (its activity check label, for the history detail): the history filtered by the
 * session's reference (its first 8 characters), then by id. null when it is not there (not final, or not visible).
 */
export async function fetchHistoryItem(
  api: ApiClient,
  id: string,
  signal: AbortSignal,
): Promise<HistoryItem | null> {
  const page = await fetchHistory(
    api,
    { ...NO_FILTERS, reference: id.slice(0, 8).toLowerCase() },
    { isAdmin: false, cursor: null, signal },
  );
  return page.items.find((item) => item.id === id) ?? null;
}

export async function fetchSessionEvents(
  api: ApiClient,
  id: string,
  signal: AbortSignal,
): Promise<SessionEvent[]> {
  const body = await api.request<unknown>(`/verifier/sessions/${encodeURIComponent(id)}/events`, {
    signal,
  });
  return z.object({ items: z.array(eventSchema) }).parse(body).items;
}
