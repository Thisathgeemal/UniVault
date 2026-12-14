import { useSyncExternalStore } from 'react';
import { getRecoveryState, subscribeRecovery, type RecoveryState } from './recovery';

/** The recovery flow's state for a screen (src/recovery/recovery.ts). */
export function useRecovery(): RecoveryState {
  return useSyncExternalStore(subscribeRecovery, getRecoveryState, getRecoveryState);
}

/** "RQ-ABCD-EFGH" spelled for screen readers: "R Q, A B C D, E F G H". */
export function spokenCode(code: string): string {
  return code
    .split('-')
    .map((group) => group.split('').join(' '))
    .join(', ');
}
