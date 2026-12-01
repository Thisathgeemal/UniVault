/** One holder that is loading, does not exist (or is another issuer's) or cannot be loaded. */
import { Alert, Button, buttonVariants, ErrorFallback, Skeleton } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ApiError } from '../../api/errors.js';
import { apiErrorMessage } from '../../lib/api-errors.js';

export function HolderLoading() {
  const { t } = useTranslation();
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <p role="status" className="sr-only">
        {t('holders.detail.loading')}
      </p>
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-48" />
    </div>
  );
}

export function HolderLoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  if (error instanceof ApiError && (error.status === 404 || error.code === 'VALIDATION_ERROR')) {
    return (
      <ErrorFallback
        title={t('holders.detail.notFound.title')}
        message={t('holders.detail.notFound.message')}
        action={
          <Link to="/holders" className={buttonVariants({ variant: 'secondary' })}>
            {t('holders.detail.notFound.back')}
          </Link>
        }
      />
    );
  }
  const { message, reference } = apiErrorMessage(error, t);
  return (
    <Alert
      variant="destructive"
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium">{t('holders.detail.loadFailed')}</p>
        <p>{message}</p>
        {reference ? <p className="font-mono text-caption">{reference}</p> : null}
      </div>
      <Button variant="secondary" onClick={onRetry}>
        {t('common.tryAgain')}
      </Button>
    </Alert>
  );
}
