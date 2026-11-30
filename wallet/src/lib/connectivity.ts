/**
 * Is the phone online? Two questions, and only this file uses NetInfo:
 *   useConnectivity()  what the screens SAY (the offline banner). A guess: a phone without internet may
 *                      still reach an issuer on the same Wi-Fi.
 *                      Also whether the wallet asks for statuses by itself (src/status).
 *   useNoNetwork()     what is BLOCKED: receiving, and only with no connection at all. Never anything
 *                      that works offline.
 *
 * NO REQUESTS: NetInfo's own "reachability" check would ask https://clients3.google.com every minute
 * (every 5 s after a failure) on phones that do not say it themselves (iOS). It is switched off here,
 * before the first subscription. Switched off, NetInfo says `isInternetReachable: false` there although
 * nothing was checked, so that value is believed on Android only, where the system itself provides it.
 */
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { useAppActive } from './use-app-active';

/** unknown (not known yet) counts as online. */
export type Connectivity = 'online' | 'offline' | 'unknown';

NetInfo.configure({ reachabilityShouldRun: () => false });

export function connectivityOf(
  { isConnected, isInternetReachable }: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>,
  os: string = Platform.OS,
): Connectivity {
  if (isConnected === null) return 'unknown';
  if (!isConnected) return 'offline';
  return os === 'android' && isInternetReachable === false ? 'offline' : 'online';
}

let current: Connectivity = 'unknown';
let noNetwork = false;
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

function receive(state: NetInfoState): void {
  const next = connectivityOf(state);
  const none = state.isConnected === false;
  if (next === current && none === noNetwork) return;
  current = next;
  noNetwork = none;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  stop ??= NetInfo.addEventListener(receive);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop?.();
    stop = null;
    current = 'unknown';
    noNetwork = false;
  };
}

/** What useConnectivity() last said, for code that is no component; unknown while nobody follows it. */
export const connectivityNow = (): Connectivity => current;

/** Follows the phone's connection while the screen is mounted; read again when the app comes back. */
function useRefreshWhenActive(): void {
  const active = useAppActive();
  useEffect(() => {
    if (active) void NetInfo.refresh().catch(() => undefined);
  }, [active]);
}

export function useConnectivity(): Connectivity {
  useRefreshWhenActive();
  return useSyncExternalStore(subscribe, () => current);
}

/** True only when the phone has no network connection at all; unknown or "no internet" is not enough. */
export function useNoNetwork(): boolean {
  useRefreshWhenActive();
  return useSyncExternalStore(subscribe, () => noNetwork);
}
