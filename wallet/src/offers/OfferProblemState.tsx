import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState } from '../components';
import type { OfferProblem } from './parse-offer';

/**
 * Why a code cannot be used, in plain words, and "Scan again". Never the scanned text itself: it is
 * untrusted, and an offer contains a secret. A verification request is not an error, just not built yet.
 */
export function OfferProblemState({
  reason,
  onScanAgain,
}: {
  reason: OfferProblem;
  onScanAgain: () => void;
}) {
  const { t } = useTranslation();
  if (reason === 'verification-request') {
    return (
      <EmptyState
        testID="scan-problem"
        icon="hourglass-outline"
        title={t('scan.comingSoon')}
        message={t('scan.problem.verification-request')}
        action={{ label: t('scan.again'), onPress: onScanAgain }}
      />
    );
  }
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
