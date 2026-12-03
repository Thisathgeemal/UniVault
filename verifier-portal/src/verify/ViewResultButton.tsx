/**
 * "View result" of a checked verification (verified or rejected): a link to /sessions/:id/result. One component for
 * the live screen and the history. It passes where it came from (path, query and the page's own state, e.g. the
 * history's filters), so the result page's Back returns exactly there.
 */
import { buttonVariants } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { resultPath } from './session-states.js';

/** What the result page's Back link needs: the page it was opened from. */
export interface ResultOrigin {
  from: { pathname: string; search: string; state: unknown };
}

export function ViewResultButton({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const location = useLocation();
  const origin: ResultOrigin = {
    from: { pathname: location.pathname, search: location.search, state: location.state },
  };
  return (
    <Link
      to={resultPath(sessionId)}
      state={origin}
      className={buttonVariants({ variant: 'secondary' })}
    >
      {t('verify.actions.viewResult')}
    </Link>
  );
}
