import { useTranslation } from 'react-i18next';
import { ErrorState } from '../components';
import type { ScanProblem } from './use-offer-reader';

/** The words of each reason (scan.problem.*): a reason of the classifier never reaches the screen as a code. */
export const PROBLEM_TEXT = {
  too_large: 'too-large',
  not_univault_code: 'not-univault',
  duplicate_parameter: 'duplicate',
  offer_malformed: 'malformed',
  offer_insecure_issuer: 'insecure-issuer',
  offer_unsupported_grant: 'unsupported-grant',
  offer_unsupported_tx_code: 'unsupported-tx-code',
  offer_fetch_failed: 'fetch-failed',
  request_scheme_unsupported: 'request-not-supported',
  request_malformed: 'request-malformed',
  request_by_value_unsupported: 'request-by-value',
  request_client_unsupported: 'request-unsupported',
  request_uri_insecure: 'request-insecure',
  request_uri_method_unsupported: 'request-not-supported',
  // shown by the request screen instead (use-offer-reader.ts); here for completeness only
  wallet_not_configured: 'request-not-supported',
} as const satisfies Record<ScanProblem, string>;

/**
 * Why a code cannot be used, in plain words, and "Scan again". Never the scanned text itself: it is
 * untrusted, and an offer contains a secret.
 */
export function OfferProblemState({
  reason,
  onScanAgain,
}: {
  reason: ScanProblem;
  onScanAgain: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ErrorState
      testID="scan-problem"
      title={t('scan.problemTitle')}
      message={t(`scan.problem.${PROBLEM_TEXT[reason]}`)}
      onRetry={onScanAgain}
      retryLabel={t('scan.again')}
    />
  );
}
