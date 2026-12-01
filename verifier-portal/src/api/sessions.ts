/**
 * Verification sessions (backend, docs/api/verification-sessions-api.md, Decision 041).
 *
 * The QR content is returned once, at creation. createSession() is called directly (no query or mutation cache holds
 * it) and the page keeps it in its own state. The nonce is never sent to the portal at all.
 */
import { timed, type ApiClient, type Timed } from '@univault/portal-core';
import { z } from 'zod';

export const SESSION_STATUSES = [
  'pending',
  'request_fetched',
  'response_received',
  'verified',
  'rejected',
  'expired',
  'cancelled',
] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

const sessionSchema = z.object({
  sessionId: z.string(),
  templateId: z.string(),
  status: z.enum(SESSION_STATUSES),
  expiresAt: z.string(),
  serverTime: z.string(),
});
export type Session = z.infer<typeof sessionSchema>;

const createdSchema = sessionSchema.extend({
  /** openid4vp://?client_id=…&request_uri=… – exactly what the QR code encodes. */
  qrContent: z.string().startsWith('openid4vp://'),
});
export type CreatedSession = z.infer<typeof createdSchema>;

/** Every session query starts with this key, so leaving the page can remove them all. */
export const SESSION_QUERY_ROOT = ['verifier', 'sessions'] as const;
export const sessionQueryKey = (id: string) => [...SESSION_QUERY_ROOT, id] as const;

/** How often the status is asked for while the session is open. */
export const SESSION_POLL_INTERVAL_MS = 3000;
/** The countdown turns amber in the last minute. */
export const LAST_MINUTE_SECONDS = 60;

export const createSession = (api: ApiClient, templateId: string): Promise<Timed<CreatedSession>> =>
  timed(async () =>
    createdSchema.parse(
      await api.request<unknown>('/verifier/sessions', { method: 'POST', body: { templateId } }),
    ),
  );

const path = (id: string) => `/verifier/sessions/${encodeURIComponent(id)}`;

export const fetchSession = (
  api: ApiClient,
  id: string,
  signal: AbortSignal,
): Promise<Timed<Session>> =>
  timed(async () => sessionSchema.parse(await api.request<unknown>(path(id), { signal })));

/** 409 VERIFICATION_SESSION_NOT_ACTIVE when it has ended or was answered. */
export const cancelSession = (api: ApiClient, id: string): Promise<Timed<Session>> =>
  timed(async () =>
    sessionSchema.parse(await api.request<unknown>(`${path(id)}/cancel`, { method: 'POST' })),
  );

/** What the screen shows. The server's word counts; a countdown at zero only ends an open session. */
export type SessionView = 'waiting' | 'opened' | 'received' | 'expired' | 'cancelled';
export function sessionView(status: SessionStatus, secondsLeft: number): SessionView {
  if (status === 'cancelled' || status === 'expired') return status;
  if (status !== 'pending' && status !== 'request_fetched') return 'received';
  if (secondsLeft <= 0) return 'expired';
  return status === 'pending' ? 'waiting' : 'opened';
}
/** Nothing changes any more on this screen: polling stops. */
export const isOpenStatus = (status: SessionStatus) =>
  status === 'pending' || status === 'request_fetched';
