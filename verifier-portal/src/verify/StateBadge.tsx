/** A verification session's state as a badge: its status colour set, its own icon and its word. */
import { StatusBadge } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import type { SessionState } from '../api/sessions.js';
import { STATE_PRESENTATION } from './session-states.js';

export function StateBadge({ state }: { state: SessionState }) {
  const { t } = useTranslation();
  const { set, icon } = STATE_PRESENTATION[state];
  return (
    <StatusBadge status={set} icon={icon}>
      <span data-state={state}>{t(`verify.badges.${state}`)}</span>
    </StatusBadge>
  );
}
