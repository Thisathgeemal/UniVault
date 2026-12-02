/**
 * Verification sessions (backend, docs/api/verification-sessions-api.md, Decisions 041 and 042).
 *
 * - The QR content is returned once, at creation. createSession() is called directly (no query or mutation cache holds
 *   it) and the page keeps it in its own state. The nonce is never sent to the portal at all.
 * - The live screen and the lists use ONLY the status and list endpoints (`state`, `version`); the older
 *   GET /verifier/sessions/:id is not used. Cancel is the existing route; its answer is not needed (a poll follows).
 */
import { measureClockOffset, timed, type ApiClient, type Timed } from '@univault/portal-core';
import { z } from 'zod';

/** The lifecycle (Decision 042). */
export const SESSION_STATES = [
  'pending',
  'request_retrieved',
  'response_received',
  'verified',
  'rejected',
  'declined',
  'expired',
  'cancelled',
] as const;
export type SessionState = (typeof SESSION_STATES)[number];
export const TERMINAL_STATES: readonly SessionState[] = [
  'verified',
  'rejected',
  'declined',
  'expired',
  'cancelled',
];
export const isTerminal = (state: SessionState): boolean => TERMINAL_STATES.includes(state);
/** The QR code is shown (and may be scanned or fetched again) only while no answer came. */
export const showsQr = (state: SessionState): boolean =>
  state === 'pending' || state === 'request_retrieved';

const templateText = z.object({ en: z.string(), si: z.string() });
export type SessionTemplateName = z.infer<typeof templateText>;

const createdSchema = z.object({
  sessionId: z.string(),
  templateId: z.string(),
  status: z.literal('pending'),
  version: z.number().int(),
  createdAt: z.string(),
  expiresAt: z.string(),
  serverTime: z.string(),
  /** openid4vp://?client_id=…&request_uri=… – exactly what the QR code encodes. */
  qrContent: z.string().startsWith('openid4vp://'),
});
export type CreatedSession = z.infer<typeof createdSchema>;

const statusSchema = z.object({
  id: z.string(),
  state: z.enum(SESSION_STATES),
  version: z.number().int().min(1),
  templateId: z.string(),
  templateName: templateText.nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  serverTime: z.string(),
  requestRetrievedAt: z.string().nullable(),
  responseReceivedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  outcome: z
    .object({
      result: z.enum(['verified', 'rejected', 'declined']),
      reasonCode: z.string().nullable(),
    })
    .nullable(),
});
export type SessionStatus = z.infer<typeof statusSchema>;

const listItemSchema = z.object({
  id: z.string(),
  state: z.enum(SESSION_STATES),
  version: z.number().int(),
  templateId: z.string(),
  templateName: templateText.nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  completedAt: z.string().nullable(),
});
export type SessionListItem = z.infer<typeof listItemSchema>;
const listSchema = z.object({ sessions: z.array(listItemSchema), serverTime: z.string() });
export type SessionList = z.infer<typeof listSchema>;
export type SessionListFilter = 'active' | 'recent';

/** The live screen asks every 2 s while the session is not final. */
export const STATUS_POLL_MS = 2000;
/** After failures in a row: 2, 4, 8, then every 15 s until one succeeds. */
export const STATUS_BACKOFF_MS = [2000, 4000, 8000, 15000] as const;
/** The lists are asked for every 5 s while the tab is visible. */
export const LIST_REFRESH_MS = 5000;
/** The countdown turns amber (and says so once) in the last minute. */
export const LAST_MINUTE_SECONDS = 60;
/** Every list query starts with this key. */
export const SESSION_LIST_QUERY_ROOT = ['verifier', 'sessions', 'list'] as const;

export const createSession = (api: ApiClient, templateId: string): Promise<Timed<CreatedSession>> =>
  timed(async () =>
    createdSchema.parse(
      await api.request<unknown>('/verifier/sessions', { method: 'POST', body: { templateId } }),
    ),
  );

const path = (id: string) => `/verifier/sessions/${encodeURIComponent(id)}`;

/** The status, or 'unchanged' (204) while its version is still `sinceVersion` (the last clock offset stays valid). */
export async function fetchSessionStatus(
  api: ApiClient,
  id: string,
  sinceVersion: number | null,
  signal: AbortSignal,
): Promise<Timed<SessionStatus> | 'unchanged'> {
  const query = sinceVersion === null ? '' : `?sinceVersion=${sinceVersion}`;
  const sentAt = Date.now();
  const body = await api.request<unknown>(`${path(id)}/status${query}`, { signal });
  if (body === undefined) return 'unchanged';
  const value = statusSchema.parse(body);
  return { value, offsetMs: measureClockOffset(value.serverTime, sentAt, Date.now()) };
}

export const fetchSessions = (
  api: ApiClient,
  filter: SessionListFilter,
  signal: AbortSignal,
): Promise<Timed<SessionList>> =>
  timed(async () =>
    listSchema.parse(await api.request<unknown>(`/verifier/sessions?status=${filter}`, { signal })),
  );

/** 409 VERIFICATION_SESSION_NOT_ACTIVE when it has ended or was answered meanwhile. */
export async function cancelSession(api: ApiClient, id: string): Promise<void> {
  await api.request<unknown>(`${path(id)}/cancel`, { method: 'POST' });
}

/** The first 8 characters of the id: enough to tell sessions apart on screen and on the phone; the id stays hidden. */
export const shortReference = (id: string): string =>
  id.replace(/-/g, '').slice(0, 8).toUpperCase();
