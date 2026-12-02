import { useTranslation } from 'react-i18next';
import { ErrorState } from '../components';
import type { ScanProblem } from './use-offer-reader';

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
      message={t(`scan.problem.${reason}`)}
      onRetry={onScanAgain}
      retryLabel={t('scan.again')}
    />
  );
}
