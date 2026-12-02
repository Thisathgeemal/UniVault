/**
 * The result of a finished verification as a badge: the session state's status colours and icon
 * (session-states.ts, the one mapping) with the history's word (Accepted, Rejected, …). Status colours here mean a
 * verification's status, nothing else.
 */
import { StatusBadge } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import type { HistoryItem } from '../api/history.js';
import { STATE_PRESENTATION } from '../verify/session-states.js';

export function ResultBadge({ state, result }: Pick<HistoryItem, 'state' | 'result'>) {
  const { t } = useTranslation();
  const { set, icon } = STATE_PRESENTATION[state];
  return (
    <StatusBadge status={set} icon={icon}>
      <span data-result={result}>{t(`history.results.${result}`)}</span>
    </StatusBadge>
  );
}
