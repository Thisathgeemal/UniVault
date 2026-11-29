/**
 * Reads one scanned or pasted string for a screen: parses it, stores a valid offer as pending and
 * tells the screen. Whatever is running is dropped (a fetch is aborted) when the screen loses focus or
 * the wallet is locked, so a late result can never appear behind the lock or on another screen.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { privateHttpOffersAllowed } from '../config/app-info';
import { useLock } from '../security/app-lock';
import { parseOffer, type OfferProblem } from './parse-offer';
import { setPendingOffer } from './pending-offer';

export type ReaderState =
  { kind: 'idle' } | { kind: 'reading' } | { kind: 'problem'; reason: OfferProblem };

const IDLE: ReaderState = { kind: 'idle' };

/** `onOffer` gets the string that was read (a SECRET: use it at once, keep it nowhere). */
export function useOfferReader(onOffer: (raw: string) => void) {
  const { onLock } = useLock();
  const [state, setState] = useState<ReaderState>(IDLE);
  const running = useRef<AbortController | null>(null);

  /** Drops what is running and accepts input again. */
  const reset = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setState(IDLE);
  }, []);

  useFocusEffect(useCallback(() => reset, [reset])); // on blur
  useEffect(() => onLock(reset), [onLock, reset]);

  /** False (and nothing happens) while an earlier string is being read or its result is shown. */
  const read = useCallback(
    (raw: string): boolean => {
      if (running.current) return false;
      const controller = new AbortController();
      running.current = controller;
      setState({ kind: 'reading' });
      void parseOffer(raw, {
        allowPrivateHttp: privateHttpOffersAllowed(),
        signal: controller.signal,
      }).then((result) => {
        if (controller.signal.aborted) return; // left the screen, or locked
        if (result.ok) {
          setPendingOffer(result.offer);
          onOffer(raw); // stays busy until the screen loses focus: one code, one summary
        } else {
          setState({ kind: 'problem', reason: result.reason });
        }
      });
      return true;
    },
    [onOffer],
  );

  return { state, read, reset };
}
