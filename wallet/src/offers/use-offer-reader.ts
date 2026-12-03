/**
 * Reads one scanned or pasted string for a screen. THE classifier decides first (src/scan/classify.ts), without any
 * request; then:
 *   credential_offer       → parseOffer() (fetches an offer by reference) → pending offer → the summary
 *   verification_request   → startRequest() (fetches and checks it on the request screen)
 *   invalid                → the reason, worded by OfferProblemState, and "Scan again"
 * A new code replaces whatever was pending: an offer clears a pending request and the other way round, so that one flow
 * is open at a time. Whatever is running is dropped (a fetch is aborted) when the screen loses focus or the wallet is
 * locked, so a late result can never appear behind the lock or on another screen. Nothing of the text is logged.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { privateHttpOffersAllowed } from '../config/app-info';
import { classifyScannedCode, type ScanInvalidReason } from '../scan/classify';
import { useLock } from '../security/app-lock';
import { clearPendingRequest, showNotConfigured, startRequest } from '../verifier/pending-request';
import { ownPlatform } from '../verifier/verifier-identity';
import { parseOffer, type OfferProblem } from './parse-offer';
import { clearPendingOffer, setPendingOffer } from './pending-offer';

/** Why a code is not used: the classifier's reason, or an offer by reference that could not be loaded. */
export type ScanProblem = ScanInvalidReason | 'offer_fetch_failed';

export type ReaderState =
  { kind: 'idle' } | { kind: 'reading' } | { kind: 'problem'; reason: ScanProblem };

const IDLE: ReaderState = { kind: 'idle' };

/** parseOffer()'s problems (after the classifier said "offer") in the classifier's words. */
const OFFER_PROBLEMS: Record<OfferProblem, ScanProblem> = {
  'not-an-offer': 'not_univault_code',
  malformed: 'offer_malformed',
  'unsupported-tx-code': 'offer_unsupported_tx_code',
  'unsupported-grant': 'offer_unsupported_grant',
  'insecure-issuer': 'offer_insecure_issuer',
  'too-large': 'too_large',
  'fetch-failed': 'offer_fetch_failed',
};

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

  useFocusEffect(useCallback(() => reset, [reset])); // on blur: re-armed when the screen is shown again
  useEffect(() => onLock(reset), [onLock, reset]);

  /** False (and nothing happens) while an earlier string is being read or its result is shown. */
  const read = useCallback(
    (raw: string): boolean => {
      if (running.current) return false;
      const controller = new AbortController();
      running.current = controller;
      const allowPrivateHttp = privateHttpOffersAllowed();
      const code = classifyScannedCode(raw, {
        allowPrivateHttp,
        platformOrigin: ownPlatform()?.origin ?? null,
      });
      if (code.kind === 'invalid' && code.reason === 'wallet_not_configured') {
        clearPendingOffer();
        setState({ kind: 'reading' });
        showNotConfigured(); // the request screen's own words and development Details
        onRequest();
        return true;
      }
      if (code.kind === 'invalid') {
        setState({ kind: 'problem', reason: code.reason });
        return true;
      }
      if (code.kind === 'verification_request') {
        clearPendingOffer(); // one flow at a time: the newest code wins
        setState({ kind: 'reading' });
        startRequest({ clientId: code.clientId, requestUri: code.requestUri });
        onRequest(); // stays busy until the screen loses focus
        return true;
      }
      clearPendingRequest();
      setState({ kind: 'reading' });
      void parseOffer(raw, { allowPrivateHttp, signal: controller.signal }).then((result) => {
        if (controller.signal.aborted) return; // left the screen, or locked
        if (result.ok) {
          setPendingOffer(result.offer);
          onOffer(raw); // stays busy until the screen loses focus: one code, one summary
        } else {
          setState({ kind: 'problem', reason: OFFER_PROBLEMS[result.reason] });
        }
      });
      return true;
    },
    [onOffer, onRequest],
  );

  return { state, read, reset };
}
