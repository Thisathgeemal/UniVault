/**
 * How each state of a verification session is shown (Decision 042, design-system.md): one of the four status colour
 * sets (they mean a verification's status here and nothing else), its own icon and words, never colour alone.
 */
import type { StatusSet } from '@univault/portal-ui';
import {
  Ban,
  CircleCheck,
  CircleX,
  Clock,
  Hand,
  QrCode,
  RefreshCw,
  Smartphone,
  type LucideIcon,
} from 'lucide-react';
import type { SessionState, SessionStatus } from '../api/sessions.js';

/** The Active verifications page; a session's live screen is below it. */
export const SESSIONS_PATH = '/sessions';
export const sessionPath = (id: string) => `${SESSIONS_PATH}/${encodeURIComponent(id)}`;
/** Verification history (Decision 045); a finished session's page is below it. */
export const HISTORY_PATH = '/history';
export const historyPath = (id: string) => `${HISTORY_PATH}/${encodeURIComponent(id)}`;

export const STATE_PRESENTATION: Record<SessionState, { set: StatusSet; icon: LucideIcon }> = {
  pending: { set: 'pending', icon: QrCode },
  request_retrieved: { set: 'pending', icon: Smartphone },
  response_received: { set: 'pending', icon: RefreshCw },
  verified: { set: 'valid', icon: CircleCheck },
  rejected: { set: 'revoked', icon: CircleX },
  declined: { set: 'revoked', icon: Hand },
  expired: { set: 'expired', icon: Clock },
  cancelled: { set: 'expired', icon: Ban },
};

export const PROGRESS_STEPS = ['waiting', 'opened', 'received', 'result'] as const;

/** The current progress step: what the session reached (an expiry or cancellation stops where it was). */
export function progressStep(
  status: Pick<SessionStatus, 'state' | 'requestRetrievedAt' | 'responseReceivedAt'>,
): number {
  switch (status.state) {
    case 'pending':
      return 0;
    case 'request_retrieved':
      return 1;
    case 'response_received':
      return 2;
    case 'verified':
    case 'rejected':
    case 'declined':
      return 3;
    case 'expired':
    case 'cancelled':
      return status.responseReceivedAt ? 2 : status.requestRetrievedAt ? 1 : 0;
  }
}

/** Reasons of a failed check that have words of their own (verifyPresentation(), next task); any other: generic. */
export const KNOWN_REASONS = [
  'invalid_signature',
  'issuer_not_accepted',
  'credential_revoked',
  'credential_expired',
  'holder_binding_failed',
  'claims_missing',
  'dev_simulated',
] as const;
export type ReasonKey = (typeof KNOWN_REASONS)[number] | 'generic';
export const reasonKey = (code: string | null | undefined): ReasonKey =>
  (KNOWN_REASONS as readonly string[]).includes(code ?? '')
    ? (code as (typeof KNOWN_REASONS)[number])
    : 'generic';
