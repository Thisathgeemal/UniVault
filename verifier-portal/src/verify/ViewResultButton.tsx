/**
 * "View result" of a checked verification (verified or rejected). The result page is not built yet: the button is
 * aria-disabled (still focusable) with a tooltip that says so. One component for the live screen and the history.
 */
import { Button, Tooltip } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';

export function ViewResultButton() {
  const { t } = useTranslation();
  return (
    <Tooltip content={t('verify.viewResultLater')}>
      {(trigger) => (
        <Button variant="secondary" aria-disabled="true" {...trigger}>
          {t('verify.actions.viewResult')}
        </Button>
      )}
    </Tooltip>
  );
}
