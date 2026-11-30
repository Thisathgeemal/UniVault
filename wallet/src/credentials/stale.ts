/**
 * When a credential's status may be out of date (docs/frontend/mobile-wallet.md section 27).
 */
import { displayStatus, type BackendStatus } from './status';

/** A status checked longer ago than this may be out of date. Exactly this long ago is not yet. */
export const STATUS_STALE_AFTER_HOURS = 24;
const STALE_AFTER_MS = STATUS_STALE_AFTER_HOURS * 60 * 60_000;
/** A check this far in the future: the clock was set back since, so its age is not known. */
const CLOCK_SKEW_MS = 60_000;

/**
 * Never checked, or checked more than 24 hours ago. Never for an expired, revoked or replaced credential:
 * these are final. (A revoked credential could only become valid again by being reinstated, which
 * UniVault does not support: Decision 012. The holder gets a new one instead.)
 */
export function isStale(
  credential: { status: { value: BackendStatus; checkedAt: string } | null; expiresAt: string },
  now: number,
): boolean {
  const shown = displayStatus(credential, now);
  if (shown === 'expired' || shown === 'revoked' || shown === 'replaced') return false;
  if (!credential.status) return true;
  const age = now - Date.parse(credential.status.checkedAt);
  return age > STALE_AFTER_MS || age <= -CLOCK_SKEW_MS;
}

/** The newest check of all, for the list's offline banner; null if nothing was ever checked. */
export function mostRecentCheck(
  credentials: readonly { status: { checkedAt: string } | null }[],
): string | null {
  return credentials.reduce<string | null>((newest, { status }) => {
    if (!status) return newest;
    const newer = newest === null || Date.parse(status.checkedAt) > Date.parse(newest);
    return newer ? status.checkedAt : newest;
  }, null);
}
