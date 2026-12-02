/**
 * The live status of one verification session (GET /verifier/sessions/:id/status, Decision 042): short polling with
 * `sinceVersion`, so an unchanged session costs a 204.
 *
 * - Every STATUS_POLL_MS while the session is not final; never two requests at once (the next is planned only when one
 *   is over); stopped at a final state.
 * - Paused while the tab is hidden (the request in flight is aborted); asked at once when it is visible again.
 * - No connection, 5xx, 429 or an unreadable answer: the last known state stays, `reconnecting` is true, and the next
 *   try waits 2, 4, 8, then 15 s; the first success resets it.
 * - 401: the portal's API client already signs the user out (session-ending codes); polling stops. 404 (unknown, or
 *   another organisation's) and 400 (not an id at all, from a typed address): "not found", polling stops.
 * - Aborted on unmount. The clock offset comes with every full answer (`timed`); a 204 keeps the last one.
 */
import { ApiError, type Timed } from '@univault/portal-core';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchSessionStatus,
  isTerminal,
  STATUS_BACKOFF_MS,
  STATUS_POLL_MS,
  type SessionStatus,
} from '../api/sessions.js';
import { useAuth } from '../portal.js';

export type StatusProblem = 'not-found' | 'session-ended';

export interface SessionStatusResult {
  /** The newest status the server gave, with its clock offset; null before the first answer. */
  status: Timed<SessionStatus> | null;
  /** The last request failed: the state shown may be old. */
  reconnecting: boolean;
  problem: StatusProblem | null;
  /** Ask now (after a cancel, or when the countdown reaches zero); waits for a request in flight. */
  refresh: () => void;
}

/** How long to wait after `failures` failures in a row. */
export const backoffMs = (failures: number): number =>
  STATUS_BACKOFF_MS[Math.min(failures, STATUS_BACKOFF_MS.length) - 1]!;

export function useVerificationSessionStatus(
  id: string,
  /** A status already known (e.g. from the creation): the first poll asks with its version. */
  initial?: Timed<SessionStatus>,
): SessionStatusResult {
  const { api } = useAuth();
  const [status, setStatus] = useState<Timed<SessionStatus> | null>(initial ?? null);
  const [reconnecting, setReconnecting] = useState(false);
  const [problem, setProblem] = useState<StatusProblem | null>(null);
  const initialRef = useRef(initial);
  const refreshRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight: AbortController | null = null;
    let failures = 0;
    let again = false;
    let version = initialRef.current?.value.version ?? null;

    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void poll(), ms);
    };
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
    };

    async function poll(): Promise<void> {
      clearTimeout(timer);
      if (stopped || inFlight || document.hidden) return;
      const controller = new AbortController();
      inFlight = controller;
      let next: number | null = STATUS_POLL_MS;
      try {
        const result = await fetchSessionStatus(api, id, version, controller.signal);
        failures = 0;
        setReconnecting(false);
        if (result !== 'unchanged') {
          version = result.value.version;
          setStatus(result);
          if (isTerminal(result.value.state)) next = null;
        }
      } catch (error) {
        if (controller.signal.aborted)
          next = null; // hidden or unmounted: whoever aborted decides
        else if (error instanceof ApiError && error.status === 401) {
          setProblem('session-ended');
          next = null;
        } else if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
          setProblem('not-found');
          next = null;
        } else {
          failures += 1;
          setReconnecting(true);
          next = backoffMs(failures);
        }
      } finally {
        if (inFlight === controller) inFlight = null;
      }
      if (next === null) {
        if (!controller.signal.aborted) stop();
        return;
      }
      if (again && failures === 0) {
        again = false;
        next = 0;
      }
      schedule(next);
    }

    // poll() checks `stopped` (the one place): after a final state nothing is asked for again
    const onVisibility = () => {
      if (document.hidden) {
        clearTimeout(timer);
        inFlight?.abort();
        inFlight = null;
      } else void poll();
    };
    document.addEventListener('visibilitychange', onVisibility);
    refreshRef.current = () => {
      if (inFlight) again = true;
      else void poll();
    };

    // a known status (just created: pending) is asked for again after the interval; none: at once
    if (initialRef.current) schedule(STATUS_POLL_MS);
    else void poll();

    return () => {
      stop();
      inFlight?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [api, id]);

  const refresh = useCallback(() => refreshRef.current(), []);
  return { status, reconnecting, problem, refresh };
}
