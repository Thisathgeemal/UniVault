/**
 * One recovery case (/recovery-cases/:caseId; Decisions 085–087, 091; issuer-portal.md §14): its status, the
 * identity check, the credentials and their replacements, the linked recovery request (the code's last group only)
 * and the actions:
 *
 *   - Approve: administrators only, and never the one who opened the case (four-eyes): for them the button is
 *     disabled with the reason; the server decides in the end (403 SELF_APPROVAL_FORBIDDEN is explained the same way).
 *     Approving switches the old phone's keys off, revokes the old credentials and makes replacements with offers.
 *   - The offers (QR codes) are shown ONCE, from the approve / refresh answer kept in this page's state only (never
 *     the URL, storage, a query cache or the console; Decision 021): to scan in person; the linked request gets them
 *     too (the holder's new phone collects them itself).
 *   - Refresh offer: administrators, once an offer ended unused. Cancel: the opener or an administrator, while open.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  QrCode,
  Skeleton,
  useToast,
} from '@univault/portal-ui';
import {
  ApiError,
  apiErrorMessage,
  formatColomboDateTime,
  PageHeader,
} from '@univault/portal-core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import {
  approveRecoveryCase,
  cancelRecoveryCase,
  fetchRecoveryCase,
  RECOVERY_CASES_QUERY_KEY,
  recoveryCaseQueryKey,
  refreshRecoveryOffer,
  type RecoveryCase,
  type RecoveryOffer,
} from '../../api/recovery-cases.js';
import { shortId } from '../../credentials/list-params.js';
import { useAuth } from '../../portal.js';

/** The server's refusals of an action this page explains in its own words. */
const ACTION_ERRORS = [
  'SELF_APPROVAL_FORBIDDEN',
  'RECOVERY_CASE_EXPIRED',
  'RECOVERY_CASE_NOT_OPEN',
  'REPLACEMENT_ALREADY_REDEEMED',
  'OFFER_STILL_ACTIVE',
  'FORBIDDEN',
] as const;

type Confirming = 'approve' | 'cancel' | null;

export function RecoveryCasePage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const { caseId = '' } = useParams();
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  /** The one-time offers: this page's state only. */
  const [offers, setOffers] = useState<RecoveryOffer[]>([]);

  const query = useQuery({
    queryKey: recoveryCaseQueryKey(caseId),
    queryFn: ({ signal }) => fetchRecoveryCase(api, caseId, signal),
    enabled: user !== null && caseId !== '',
  });

  const explain = (error: unknown): string =>
    error instanceof ApiError && (ACTION_ERRORS as readonly string[]).includes(error.code)
      ? t(`recovery.detail.errors.${error.code as (typeof ACTION_ERRORS)[number]}`)
      : apiErrorMessage(error, t).message;

  const updated = async (recoveryCase: RecoveryCase) => {
    queryClient.setQueryData(recoveryCaseQueryKey(caseId), recoveryCase);
    await queryClient.invalidateQueries({ queryKey: [...RECOVERY_CASES_QUERY_KEY, 'list'] });
    await queryClient.invalidateQueries({ queryKey: ['credentials'] });
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await action();
    } catch (error) {
      setActionError(explain(error));
      void queryClient.invalidateQueries({ queryKey: recoveryCaseQueryKey(caseId) });
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  const approve = () =>
    run(async () => {
      const value = await approveRecoveryCase(api, caseId);
      setOffers(value.offers);
      await updated(value.recoveryCase);
      toast.show({ message: t('recovery.detail.approved') });
    });
  const cancel = () =>
    run(async () => {
      await updated(await cancelRecoveryCase(api, caseId));
      toast.show({ message: t('recovery.detail.cancelled') });
    });
  const refresh = (credentialId: string) =>
    run(async () => {
      const value = await refreshRecoveryOffer(api, caseId, credentialId);
      setOffers((current) => [
        ...current.filter((o) => o.credentialId !== credentialId),
        value.offer,
      ]);
      await updated(value.recoveryCase);
    });

  if (!user) return null;
  if (query.isPending) {
    return (
      <>
        <PageHeader title={t('recovery.detail.title')} />
        <Skeleton className="h-48 w-full" />
      </>
    );
  }
  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
      <>
        <PageHeader title={t('recovery.detail.title')} />
        <Alert variant="destructive">
          {notFound ? t('recovery.detail.notFound') : apiErrorMessage(query.error, t).message}
        </Alert>
        <Link to="/recovery-cases" className="mt-4 inline-block text-accent-text underline">
          {t('recovery.detail.back')}
        </Link>
      </>
    );
  }

  const c = query.data;
  const isAdmin = user.role === 'admin';
  const isOpener = c.openedBy?.id === user.id;
  const open = c.status === 'opened';
  const approveBlock = !open
    ? null
    : !isAdmin
      ? t('recovery.detail.approveAdminOnly')
      : isOpener
        ? t('recovery.detail.approveFourEyes')
        : null;
  const canCancel = open && (isAdmin || isOpener);
  const when = (iso: string | null) => (iso ? (formatColomboDateTime(iso, language) ?? iso) : '—');

  return (
    <>
      <PageHeader
        title={t('recovery.detail.title')}
        description={t('recovery.detail.description', { id: shortId(c.id) })}
      />
      <div className="flex max-w-4xl flex-col gap-6">
        {actionError ? (
          <Alert variant="destructive" role="alert">
            {actionError}
          </Alert>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>{t('recovery.detail.summaryTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              <Item label={t('recovery.detail.status')}>
                <Badge variant="outline" data-testid="recovery-case-status">
                  {t(`recovery.statuses.${c.status}`)}
                </Badge>
              </Item>
              <Item label={t('recovery.detail.method')}>
                {t(`recovery.methods.${c.identityCheckMethod}`)}
              </Item>
              <Item label={t('recovery.detail.reference')}>{c.identityCheckReference}</Item>
              <Item label={t('recovery.detail.opened')}>
                {t('recovery.detail.byAt', {
                  name: c.openedBy?.displayName ?? t('recovery.unknownStaff'),
                  at: when(c.openedAt),
                })}
              </Item>
              {c.approvedAt ? (
                <Item label={t('recovery.detail.approvedLabel')}>
                  {t('recovery.detail.byAt', {
                    name: c.approvedBy?.displayName ?? t('recovery.unknownStaff'),
                    at: when(c.approvedAt),
                  })}
                </Item>
              ) : null}
              {c.cancelledAt ? (
                <Item label={t('recovery.detail.cancelledLabel')}>{when(c.cancelledAt)}</Item>
              ) : null}
              {open ? <Item label={t('recovery.detail.expires')}>{when(c.expiresAt)}</Item> : null}
              <Item label={t('recovery.detail.request')}>
                {c.recoveryRequest
                  ? t('recovery.detail.requestLinked', {
                      hint: c.recoveryRequest.codeHint,
                      status: t(`recovery.requestStatuses.${c.recoveryRequest.status}`, {
                        defaultValue: c.recoveryRequest.status,
                      }),
                    })
                  : t('recovery.detail.requestNone')}
              </Item>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('recovery.detail.credentialsTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y divide-border">
              {c.credentials.map((item) => {
                const ended =
                  item.offer !== null &&
                  item.offer.status !== 'active' &&
                  item.offer.status !== 'redeemed';
                const canRefresh =
                  isAdmin && c.status === 'approved' && item.redeemedAt === null && ended;
                return (
                  <li
                    key={item.credentialId}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <span className="flex flex-col">
                      <span className="font-medium text-text">
                        {t(`credentialTypes.${item.credentialType}`, {
                          defaultValue: item.credentialType,
                        })}
                      </span>
                      <span className="text-body-sm text-text-muted">
                        <Link
                          to={`/credentials/${item.credentialId}`}
                          className="font-mono text-accent-text underline-offset-2 hover:underline"
                        >
                          {shortId(item.credentialId)}
                        </Link>
                        {item.replacementCredentialId ? (
                          <>
                            {' → '}
                            <Link
                              to={`/credentials/${item.replacementCredentialId}`}
                              className="font-mono text-accent-text underline-offset-2 hover:underline"
                            >
                              {shortId(item.replacementCredentialId)}
                            </Link>
                          </>
                        ) : null}
                      </span>
                      <span className="text-body-sm text-text-muted">
                        {item.redeemedAt
                          ? t('recovery.detail.collected', { at: when(item.redeemedAt) })
                          : item.offer
                            ? t(`recovery.detail.offerStatus.${item.offer.status}`, {
                                defaultValue: item.offer.status,
                                at: when(item.offer.expiresAt),
                              })
                            : t('recovery.detail.noReplacement')}
                      </span>
                    </span>
                    {canRefresh ? (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void refresh(item.credentialId)}
                      >
                        {t('recovery.detail.refreshOffer')}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>

        {offers.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('recovery.detail.offersTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Alert>
                {t('recovery.detail.offersOnce')}
                {c.recoveryRequest ? ` ${t('recovery.detail.offersDelivered')}` : ''}
              </Alert>
              <div className="flex flex-wrap gap-6">
                {offers.map((offer) => {
                  const item = c.credentials.find((i) => i.credentialId === offer.credentialId);
                  return (
                    <figure key={offer.offerId} className="flex flex-col items-center gap-2">
                      <QrCode
                        value={offer.qrContent}
                        size={224}
                        label={t('recovery.detail.qrLabel', {
                          type: t(
                            `credentialTypes.${item?.credentialType ?? 'EmploymentCredential'}`,
                            {
                              defaultValue: item?.credentialType ?? '',
                            },
                          ),
                        })}
                      />
                      <figcaption className="text-body-sm text-text-muted">
                        {t('recovery.detail.offerExpires', { at: when(offer.expiresAt) })}
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        ) : null}

        {open ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-3">
              <Button
                onClick={() => setConfirming('approve')}
                disabled={approveBlock !== null || busy}
                aria-describedby={approveBlock ? 'recovery-approve-why' : undefined}
              >
                {t('recovery.detail.approve')}
              </Button>
              {canCancel ? (
                <Button
                  variant="destructive"
                  onClick={() => setConfirming('cancel')}
                  disabled={busy}
                >
                  {t('recovery.detail.cancel')}
                </Button>
              ) : null}
            </div>
            {approveBlock ? (
              <p id="recovery-approve-why" className="text-body-sm text-text-muted">
                {approveBlock}
              </p>
            ) : null}
          </div>
        ) : null}

        <Link to="/recovery-cases" className="text-accent-text underline-offset-2 hover:underline">
          {t('recovery.detail.back')}
        </Link>
      </div>

      <ConfirmDialog
        open={confirming === 'approve'}
        title={t('recovery.detail.approveTitle')}
        message={t('recovery.detail.approveMessage', { count: c.credentials.length })}
        confirmLabel={t('recovery.detail.approveConfirm')}
        cancelLabel={t('recovery.detail.keep')}
        tone="destructive"
        onConfirm={() => void approve()}
        onCancel={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === 'cancel'}
        title={t('recovery.detail.cancelTitle')}
        message={t('recovery.detail.cancelMessage')}
        confirmLabel={t('recovery.detail.cancelConfirm')}
        cancelLabel={t('recovery.detail.keep')}
        tone="destructive"
        onConfirm={() => void cancel()}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-body-sm text-text-muted">{label}</dt>
      <dd className="text-text">{children}</dd>
    </div>
  );
}
