/** The verifier's signing key: its id for everybody, rotation for administrators. Never key material. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  apiErrorMessage,
  formatColomboDateTime,
  QueryProblem,
} from '@univault/portal-core';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  CopyButton,
  Skeleton,
  useToast,
} from '@univault/portal-ui';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchKeys, KEYS_QUERY_KEY, rotateKey } from '../api/profile.js';
import { useAuth } from '../portal.js';

export function KeysSection() {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const query = useQuery({
    queryKey: [...KEYS_QUERY_KEY, user?.organisation.id],
    queryFn: ({ signal }) => fetchKeys(api, signal),
    enabled: user !== null,
  });
  const rotate = useMutation({
    mutationFn: () => rotateKey(api),
    onSuccess: () => toast.show({ message: t('profile.keys.success'), tone: 'success' }),
    // also after a failure: a key that could not be loaded back is published all the same
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEYS_QUERY_KEY }),
  });
  const active = query.data?.keys.find((key) => key.status === 'active');
  const retired = query.data?.keys.filter((key) => key.status === 'retired').length ?? 0;
  const problem = rotate.isError
    ? rotate.error instanceof ApiError &&
      rotate.error.code === 'KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE'
      ? { message: t('profile.keys.envMode') }
      : apiErrorMessage(rotate.error, t)
    : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('profile.keys.title')}</CardTitle>
        <p className="text-body-sm text-text-muted">{t('profile.keys.description')}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {problem ? (
          <Alert variant="destructive" role="alert">
            <p>{t('profile.keys.failed')}</p>
            <p>{problem.message}</p>
            {'reference' in problem && problem.reference ? (
              <p className="font-mono text-caption">{problem.reference}</p>
            ) : null}
          </Alert>
        ) : null}
        {query.isError ? (
          <QueryProblem
            title={t('profile.keys.loadFailed')}
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : !query.data ? (
          <Skeleton className="h-10 w-full" />
        ) : active ? (
          <dl className="flex flex-col gap-3">
            <div>
              <dt className="text-caption text-text-muted">{t('profile.keys.kid')}</dt>
              <dd className="flex items-center gap-1">
                <span className="break-all font-mono text-body-sm">{active.kid}</span>
                <CopyButton
                  value={active.kid}
                  label={t('profile.keys.copy')}
                  copiedLabel={t('profile.keys.copied')}
                />
              </dd>
            </div>
            <div>
              <dt className="text-caption text-text-muted">{t('profile.keys.createdAt')}</dt>
              <dd>
                <time dateTime={active.createdAt}>
                  {formatColomboDateTime(active.createdAt, i18n.language) ?? active.createdAt}
                </time>
              </dd>
            </div>
            {retired > 0 ? (
              <div>
                <dt className="text-caption text-text-muted">{t('profile.keys.retired')}</dt>
                <dd>{retired}</dd>
              </div>
            ) : null}
          </dl>
        ) : (
          <Alert role="note">{t('profile.keys.none')}</Alert>
        )}
        {user?.role === 'admin' ? (
          <div>
            <Button
              variant="secondary"
              onClick={() => setConfirming(true)}
              disabled={rotate.isPending || !query.data}
              aria-busy={rotate.isPending || undefined}
            >
              <KeyRound aria-hidden="true" className="h-4 w-4" />
              {rotate.isPending ? t('profile.keys.rotating') : t('profile.keys.rotate')}
            </Button>
          </div>
        ) : null}
      </CardContent>
      <ConfirmDialog
        open={confirming}
        title={t('profile.keys.confirmTitle')}
        message={t('profile.keys.confirmMessage')}
        confirmLabel={t('profile.keys.rotate')}
        cancelLabel={t('profile.keys.cancel')}
        onConfirm={() => {
          setConfirming(false);
          rotate.mutate();
        }}
        onCancel={() => setConfirming(false)}
      />
    </Card>
  );
}
