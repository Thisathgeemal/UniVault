/**
 * Issuer keys (/issuer-keys, administrators only): the organisation's signing keys, the public documents that
 * verifiers read, and rotation; below them the notification numbers (Decision 036). The page never sees key material: ids, status and dates only.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  CopyButton,
  DataTable,
  useToast,
} from '@univault/portal-ui';
import { ExternalLink, KeyRound } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/errors.js';
import {
  fetchSigningKeys,
  generateSigningKey,
  SIGNING_KEYS_QUERY_KEY,
  type SigningKey,
} from '../api/issuer-keys.js';
import { useAuth } from '../auth/auth-context.js';
import { NotificationsCard } from '../components/NotificationsCard.js';
import { PageHeader } from '../components/PageHeader.js';
import { QueryProblem } from '../components/QueryProblem.js';
import { apiErrorMessage, type ApiErrorMessage } from '../lib/api-errors.js';
import { formatColomboDateTime } from '../lib/format.js';

const shortKid = (kid: string) => `${kid.slice(0, 8)}…${kid.slice(-4)}`;

/** The backend's own guidance where the server operator has to act; plain words otherwise. */
function rotationProblem(error: unknown, t: TFunction): ApiErrorMessage {
  if (error instanceof ApiError) {
    if (error.code === 'KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE') return { message: error.message };
    const reference = error.requestId
      ? { reference: t('common.reference', { requestId: error.requestId }) }
      : {};
    if (error.code === 'KEY_PASSPHRASE_NOT_CONFIGURED') {
      return { message: t('issuerKeys.problems.notConfigured'), ...reference };
    }
    if (error.code === 'ISSUER_KEY_UNAVAILABLE') {
      return { message: t('issuerKeys.problems.unavailable'), ...reference };
    }
  }
  return apiErrorMessage(error, t);
}

export function IssuerKeysPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const { api, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const issuerId = user?.issuer.id ?? '';
  const queryKey = [...SIGNING_KEYS_QUERY_KEY, issuerId];

  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchSigningKeys(api, issuerId, signal),
    enabled: user !== null,
  });
  const rotate = useMutation({
    mutationFn: () => generateSigningKey(api, issuerId),
    onSuccess: () => toast.show({ message: t('issuerKeys.success') }),
    // also after a failure: a key that could not be loaded back is published all the same
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const keys = query.data?.keys ?? [];
  const problem = rotate.isError ? rotationProblem(rotate.error, t) : null;
  const date = (iso: string | null) =>
    iso ? <time dateTime={iso}>{formatColomboDateTime(iso, language) ?? iso}</time> : '—';

  return (
    <>
      <PageHeader
        title={t('nav.issuerKeys')}
        description={t('issuerKeys.description')}
        actions={
          <Button
            onClick={() => setConfirming(true)}
            disabled={rotate.isPending || !query.data}
            aria-busy={rotate.isPending || undefined}
          >
            <KeyRound aria-hidden="true" className="h-4 w-4" />
            {rotate.isPending ? t('issuerKeys.generating') : t('issuerKeys.generate')}
          </Button>
        }
      />
      <div className="flex flex-col gap-6">
        {problem ? (
          <Alert variant="destructive" role="alert" className="flex flex-col gap-1">
            <p className="font-medium">{t('issuerKeys.failed')}</p>
            <p className="break-words">{problem.message}</p>
            {problem.reference ? (
              <p className="font-mono text-caption">{problem.reference}</p>
            ) : null}
          </Alert>
        ) : null}

        {query.isError ? (
          <QueryProblem
            title={t('issuerKeys.loadFailed')}
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : query.data && keys.length === 0 ? (
          <Alert role="note">{t('issuerKeys.none')}</Alert>
        ) : (
          <DataTable<SigningKey>
            caption={t('issuerKeys.tableCaption')}
            rows={keys}
            getRowId={(key) => key.kid}
            loading={!query.data}
            loadingRows={2}
            columns={[
              {
                id: 'kid',
                header: t('issuerKeys.columns.kid'),
                cell: (key) => (
                  <span className="inline-flex items-center gap-1">
                    <span className="font-mono" title={key.kid}>
                      {shortKid(key.kid)}
                    </span>
                    <CopyButton
                      value={key.kid}
                      label={t('issuerKeys.copy', { kid: shortKid(key.kid) })}
                      copiedLabel={t('issuerKeys.copied')}
                    />
                  </span>
                ),
              },
              {
                id: 'status',
                header: t('issuerKeys.columns.status'),
                cell: (key) => (
                  // a key's status is not a credential's: no status colours (design system)
                  <span className={key.status === 'active' ? 'font-semibold' : 'text-text-muted'}>
                    {t(`issuerKeys.statuses.${key.status}`)}
                  </span>
                ),
              },
              {
                id: 'alg',
                header: t('issuerKeys.columns.alg'),
                cell: (key) => <span className="font-mono">{key.alg}</span>,
              },
              {
                id: 'createdAt',
                header: t('issuerKeys.columns.createdAt'),
                cell: (key) => date(key.createdAt),
              },
              {
                id: 'retiredAt',
                header: t('issuerKeys.columns.retiredAt'),
                cell: (key) => date(key.retiredAt),
              },
            ]}
          />
        )}

        {query.data ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('issuerKeys.published.title')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="text-body-sm text-text-muted">
                {t('issuerKeys.published.description')}
              </p>
              <ul className="flex flex-col gap-2">
                {(
                  [
                    ['jwks', query.data.jwksUri],
                    ['metadata', query.data.metadataUri],
                  ] as const
                ).map(([id, uri]) => (
                  <li key={id}>
                    <a
                      href={uri}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline"
                    >
                      {t(`issuerKeys.published.${id}`)}
                      <ExternalLink aria-hidden="true" className="h-4 w-4" />
                      <span className="sr-only">{t('common.newTab')}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}

        <NotificationsCard />
      </div>

      <ConfirmDialog
        open={confirming}
        title={t('issuerKeys.confirm.title')}
        message={
          keys.length > 0 ? t('issuerKeys.confirm.message') : t('issuerKeys.confirm.firstKey')
        }
        confirmLabel={t('issuerKeys.generate')}
        cancelLabel={t('issuerKeys.confirm.cancel')}
        onConfirm={() => {
          setConfirming(false);
          rotate.mutate();
        }}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
