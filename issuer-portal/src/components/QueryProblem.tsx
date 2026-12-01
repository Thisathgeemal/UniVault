/** A list that could not be loaded: message, reference for support, Try again. */
import { Alert, Button } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { apiErrorMessage } from '../lib/api-errors.js';

export function QueryProblem({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const { message, reference } = apiErrorMessage(error, t);
  return (
    <Alert
      variant="destructive"
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium">{title}</p>
        <p>{message}</p>
        {reference ? <p className="font-mono text-caption">{reference}</p> : null}
      </div>
      <Button variant="secondary" onClick={onRetry}>
        {t('common.tryAgain')}
      </Button>
    </Alert>
  );
}
