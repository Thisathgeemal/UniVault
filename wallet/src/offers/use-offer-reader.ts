/**
 * Reads one scanned or pasted string for a screen: parses it, stores a valid offer as pending (or starts checking a
 * verification request) and tells the screen. Whatever is running is dropped (a fetch is aborted) when the screen loses focus or
 * the wallet is locked, so a late result can never appear behind the lock or on another screen.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { privateHttpOffersAllowed } from '../config/app-info';
import { useLock } from '../security/app-lock';
import { parseRequestLink, type RequestLinkProblem } from '../verifier/parse-request';
import { startRequest } from '../verifier/pending-request';
import { classifyScan, parseOffer, type OfferProblem } from './parse-offer';
import { setPendingOffer } from './pending-offer';

export type ScanProblem = OfferProblem | RequestLinkProblem;

export type ReaderState =
  { kind: 'idle' } | { kind: 'reading' } | { kind: 'problem'; reason: ScanProblem };

const IDLE: ReaderState = { kind: 'idle' };

/**
 * `onOffer` gets the string that was read (a SECRET: use it at once, keep it nowhere). `onRequest`: a verification
 * request is being checked (src/verifier/pending-request.ts).
 */
export function useOfferReader(onOffer: (raw: string) => void, onRequest: () => void) {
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
      if (classifyScan(raw) === 'verification-request') {
        const result = parseRequestLink(raw, { allowPrivateHttp: privateHttpOffersAllowed() });
        if (result.ok) {
          setState({ kind: 'reading' });
          startRequest(result.link);
          onRequest(); // stays busy until the screen loses focus
        } else {
          setState({ kind: 'problem', reason: result.reason });
        }
        return true;
      }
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
    [onOffer, onRequest],
  );

  return { state, read, reset };
}
