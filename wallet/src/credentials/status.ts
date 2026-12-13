/**
 * Credential status in the wallet: the ONE mapping from the backend's effective status
 * (GET /status/:credentialId, `effectiveStatus()` in backend/src/services/credential-status.ts)
 * to what the wallet shows, plus the two wallet-only states. Each state uses one of the design
 * system's four status colour sets, with its own icon and its own word.
 *
 * | Backend effective status | Wallet state | Colour set | Icon (Ionicons)     | English         |
 * | ------------------------ | ------------ | ---------- | ------------------- | --------------- |
 * | valid                    | valid        | valid      | checkmark-circle    | Valid           |
 * | expired                  | expired      | expired    | time (clock)        | Expired         |
 * | revoked                  | revoked      | revoked    | ban                 | Revoked         |
 * | superseded               | replaced     | pending    | swap-horizontal     | Replaced        |
 * | – (stale / offline)      | notChecked   | expired    | cloud-offline       | Not checked yet |
 * | – (request running)      | checking     | pending    | sync (refresh)      | Checking…       |
 * | revoked + device_lost    | deactivated  | revoked    | phone-portrait      | Deactivated     |
 *
 * Design rules: a stale or offline status uses the expired colours; verification failures and
 * anomalies (later) use the revoked colours. `deactivated` (Decision 087) is a revoked credential whose holder key a
 * recovery case deactivated: this device was reported lost; only the live channel tells it, to this wallet alone.
 * `pending` never reaches a wallet (an unsigned
 * credential has no public status: 404), so an unknown value is shown as notChecked.
 */
import type { StatusSet } from '@univault/portal-ui/tokens';
import type { IconName } from '../components/Icon';

export const BACKEND_STATUSES = ['valid', 'revoked', 'superseded', 'expired'] as const;
export type BackendStatus = (typeof BACKEND_STATUSES)[number];

/**
 * How far the phone's clock and an issuer's may be apart. A check is dated by the ISSUER's clock, so on a phone
 * whose clock is behind it lies a little in the future: that is still "just now".
 */
export const CLOCK_TOLERANCE_MS = 10 * 60_000;

export const WALLET_STATUSES = [
  'valid',
  'expired',
  'revoked',
  'replaced',
  'notChecked',
  'checking',
  'deactivated',
] as const;
export type WalletStatus = (typeof WALLET_STATUSES)[number];

const FROM_BACKEND: Record<BackendStatus, WalletStatus> = {
  valid: 'valid',
  revoked: 'revoked',
  superseded: 'replaced',
  expired: 'expired',
};

const isBackendStatus = (value: unknown): value is BackendStatus =>
  typeof value === 'string' && (BACKEND_STATUSES as readonly string[]).includes(value);

/** Backend effective status → wallet state (anything else → notChecked). */
export function walletStatusFromBackend(status: unknown): WalletStatus {
  return isBackendStatus(status) ? FROM_BACKEND[status] : 'notChecked';
}

/** True from the expiry instant on (inclusive, as in the backend's effectiveStatus()). */
export const isPastExpiry = (expiresAt: string, now: number): boolean =>
  now >= Date.parse(expiresAt);

/**
 * THE state shown for a stored credential, from its cached status and this phone's clock (so it works
 * offline). The first rule that matches:
 *   1. cached revoked → revoked (deactivated if the reason is device_lost); cached superseded → replaced (final)
 *   2. now >= expiresAt → expired, whatever is cached, also if nothing is
 *   3. never checked → notChecked
 *   4. the cached value: valid, or expired (the issuer said so; a phone clock that is behind must not
 *      turn that into valid)
 */
export function displayStatus(
  credential: {
    status: { value: BackendStatus; reason?: 'device_lost' } | null;
    expiresAt: string;
  },
  now: number,
): WalletStatus {
  const cached = walletStatusFromBackend(credential.status?.value);
  if (cached === 'revoked' && credential.status?.reason === 'device_lost') return 'deactivated';
  if (cached === 'revoked' || cached === 'replaced') return cached;
  return isPastExpiry(credential.expiresAt, now) ? 'expired' : cached;
}

/**
 * The states a credential can be shared in (mobile-wallet.md §30–§31): valid, or never checked yet. Revoked, deactivated,
 * replaced and expired ones cannot; the consent and sharePendingRequest() (just before signing) both use this.
 */
export const USABLE_STATUSES: readonly WalletStatus[] = ['valid', 'notChecked'];

/** Colour set and icon of each state: every state has its own icon AND its own word. */
export const STATUS_PRESENTATION: Record<WalletStatus, { set: StatusSet; icon: IconName }> = {
  valid: { set: 'valid', icon: 'checkmark-circle' },
  expired: { set: 'expired', icon: 'time' },
  revoked: { set: 'revoked', icon: 'ban' },
  replaced: { set: 'pending', icon: 'swap-horizontal' },
  notChecked: { set: 'expired', icon: 'cloud-offline' },
  checking: { set: 'pending', icon: 'sync' },
  deactivated: { set: 'revoked', icon: 'phone-portrait' },
};
