/**
 * One recovery case (/recovery-cases/:caseId; Decisions 085–087, 091, 093; issuer-portal.md §14): its status, the
 * holder (masked: the ID number's last four characters only, masked by the server), the identity check, each
 * credential with its replacement, the timeline and the actions:
 *
 *   - Per credential: the old credential's status (revoked at approval, reason device lost), the replacement offer's
 *     state (pending | redeemed | expired), the new credential's issue time and the first 8 characters of its NEW
 *     key's thumbprint once collected, and the links old → new.
 *   - Update details (Decision 093): the approving administrator may correct a credential's details before approving;
 *     the replacement (and the holder record) then carry them. The form is the holder form's, validated with the same
 *     schema; the claims are fetched directly into this page's state, never cached.
 *   - Approve: administrators only, and never the one who opened the case (four-eyes): for them the button is
 *     disabled with the reason; the server decides in the end (403 SELF_APPROVAL_FORBIDDEN is explained the same way).
 *     Approving switches the old phone's keys off, revokes the old credentials and makes replacements with offers.
 *   - The offers (QR codes) are shown ONCE, from the approve / refresh answer kept in this page's state only (never
 *     the URL, storage, a query cache or the console; Decision 021).
 *   - Refresh offer: administrators, once an offer ended unused. Cancel: the opener or an administrator, while open.
 *
 * UniVault shows no "device" here: each credential has its own holder key, so nothing can tell which credentials were
 * on the same phone (holders cannot be tracked); staff choose the credentials the holder names.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CredentialTypeName } from '@univault/claims-validation';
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
import type { EffectiveStatus } from '../../api/credentials.js';
import {
  approveRecoveryCase,
  cancelRecoveryCase,
  fetchCorrectionClaims,
  fetchRecoveryCase,
  RECOVERY_CASES_QUERY_KEY,
  recoveryCaseQueryKey,
  recoveryEventsQueryKey,
  refreshRecoveryOffer,
  type Corrections,
  type RecoveryCase,
  type RecoveryCaseCredential,
  type RecoveryOffer,
} from '../../api/recovery-cases.js';
import { CredentialStatusBadge } from '../../credentials/CredentialStatusBadge.js';
import { shortId } from '../../credentials/list-params.js';
import { maskIdNumber } from '../../holders/display.js';
import { fieldLabel, type FieldIssue } from '../../holders/validation.js';
import { useAuth } from '../../portal.js';
import { correctionIssues, type ClaimChanges } from '../../recovery/corrections.js';
import { CorrectionsEditor } from '../../recovery/CorrectionsEditor.js';
import { RecoveryTimeline } from '../../recovery/RecoveryTimeline.js';

/** The server's refusals of an action this page explains in its own words. */
const ACTION_ERRORS = [
  'SELF_APPROVAL_FORBIDDEN',
  'RECOVERY_CASE_EXPIRED',
  'RECOVERY_CASE_NOT_OPEN',
  'REPLACEMENT_ALREADY_REDEEMED',
  'OFFER_STILL_ACTIVE',
  'CORRECTION_INVALID',
  'FORBIDDEN',
] as const;

const EFFECTIVE: readonly string[] = ['valid', 'pending', 'revoked', 'superseded', 'expired'];
const CORRECTABLE: readonly string[] = ['EmploymentCredential', 'KYCCredential'];

type Confirming = 'approve' | 'cancel' | null;

/** A credential being corrected: its claims (this page's state only) and the server's issues. */
interface Editing {
  credentialId: string;
  type: CredentialTypeName;
  claims: Record<string, unknown>;
}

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
  /** Corrections to send with the approval, per credential (claim name → value, null removes). */
  const [corrections, setCorrections] = useState<Corrections>({});
  const [editing, setEditing] = useState<Editing | null>(null);
  const [loadingClaims, setLoadingClaims] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<string, FieldIssue[]>>({});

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
    await queryClient.invalidateQueries({ queryKey: recoveryEventsQueryKey(caseId) });
    await queryClient.invalidateQueries({ queryKey: [...RECOVERY_CASES_QUERY_KEY, 'list'] });
    await queryClient.invalidateQueries({ queryKey: ['credentials'] });
    await queryClient.invalidateQueries({ queryKey: ['holders'] });
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await action();
    } catch (error) {
      setActionError(explain(error));
      if (error instanceof ApiError && error.code === 'CORRECTION_INVALID') {
        setIssues(correctionIssues(error.details));
      }
      void queryClient.invalidateQueries({ queryKey: recoveryCaseQueryKey(caseId) });
      void queryClient.invalidateQueries({ queryKey: recoveryEventsQueryKey(caseId) });
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  const approve = () =>
    run(async () => {
      const value = await approveRecoveryCase(api, caseId, corrections);
      setOffers(value.offers);
      setCorrections({});
      setEditing(null);
      setIssues({});
      await updated(value.recoveryCase);
      toast.show({ message: t('recovery.detail.approved') });
    });
  const cancel = () =>
    run(async () => {
      await updated(await cancelRecoveryCase(api, caseId));
      setCorrections({});
      setEditing(null);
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
      toast.show({ message: t('recovery.detail.refreshed') });
    });

  const startEditing = async (credentialId: string) => {
    setLoadingClaims(credentialId);
    setActionError(null);
    try {
      const value = await fetchCorrectionClaims(api, caseId, credentialId);
      setEditing({
        credentialId,
        type: value.credentialType as CredentialTypeName,
        claims: value.claims,
      });
    } catch (error) {
      setActionError(explain(error));
    } finally {
      setLoadingClaims(null);
    }
  };

  const saveCorrection = (credentialId: string, changes: ClaimChanges) => {
    setCorrections((current) => {
      const next = { ...current };
      if (Object.keys(changes).length === 0) delete next[credentialId];
      else next[credentialId] = changes;
      return next;
    });
    setIssues((current) => {
      const next = { ...current };
      delete next[credentialId];
      return next;
    });
    setEditing(null);
  };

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
  const canCorrect = open && isAdmin && !isOpener;
  const canCancel = open && (isAdmin || isOpener);
  const when = (iso: string | null) => (iso ? (formatColomboDateTime(iso, language) ?? iso) : '—');
  const correctedCount = Object.keys(corrections).length;
  const externalRef = c.holders[0]?.externalRef ?? '';
  const label = (name: string) =>
    i18n.exists(`holders.fields.${name}.label`) ? fieldLabel(t, name) : name;

  const statusBadge = (status: string) =>
    EFFECTIVE.includes(status) ? (
      <CredentialStatusBadge status={status as EffectiveStatus} />
    ) : (
      <Badge variant="outline">{status}</Badge>
    );

  const offerText = (item: RecoveryCaseCredential) => {
    if (item.offerState === 'redeemed') {
      return t('recovery.detail.offerStates.redeemed', { at: when(item.redeemedAt) });
    }
    if (item.offerState === 'pending') {
      return t('recovery.detail.offerStates.pending', { at: when(item.offer?.expiresAt ?? null) });
    }
    if (item.offerState === 'expired') return t('recovery.detail.offerStates.expired');
    return t('recovery.detail.noReplacement');
  };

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
              {c.completedAt ? (
                <Item label={t('recovery.detail.completedLabel')}>{when(c.completedAt)}</Item>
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
            <CardTitle>{t('recovery.detail.holderTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            {c.holders.length === 0 ? (
              <p className="text-body-sm text-text-muted">{t('recovery.detail.holderNone')}</p>
            ) : (
              <ul className="flex flex-col gap-4" data-testid="recovery-holder-summary">
                {c.holders.map((h) => (
                  <li key={h.id}>
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
                      <Item label={t('recovery.detail.holderName')}>
                        <Link
                          to={`/holders/${h.id}`}
                          className="text-accent-text underline-offset-2 hover:underline"
                        >
                          {h.fullName}
                        </Link>
                      </Item>
                      <Item label={t('recovery.detail.holderRef')}>
                        <span className="font-mono">{h.externalRef}</span>
                      </Item>
                      <Item label={t('recovery.detail.holderIdNumber')}>
                        {h.idNumberLast4 ? (
                          <span
                            className="font-mono"
                            aria-label={t('recovery.idNumberEnding', { last4: h.idNumberLast4 })}
                          >
                            {maskIdNumber(h.idNumberLast4)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </Item>
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('recovery.detail.credentialsTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y divide-border">
              {c.credentials.map((item) => {
                const ended = item.offerState === 'expired';
                const canRefresh =
                  isAdmin && c.status === 'approved' && item.redeemedAt === null && ended;
                const changes = corrections[item.credentialId];
                const isEditing = editing?.credentialId === item.credentialId;
                const typeName = t(`credentialTypes.${item.credentialType}`, {
                  defaultValue: item.credentialType,
                });
                return (
                  <li
                    key={item.credentialId}
                    className="flex flex-col gap-3 py-4"
                    data-testid={`recovery-credential-${item.credentialId}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <span className="font-medium text-text">{typeName}</span>
                      <div className="flex flex-wrap gap-2">
                        {canCorrect && !isEditing && CORRECTABLE.includes(item.credentialType) ? (
                          <Button
                            variant="secondary"
                            disabled={busy || loadingClaims !== null || editing !== null}
                            aria-busy={loadingClaims === item.credentialId || undefined}
                            aria-label={t('recovery.detail.updateDetailsOf', { type: typeName })}
                            onClick={() => void startEditing(item.credentialId)}
                          >
                            {t('recovery.detail.updateDetails')}
                          </Button>
                        ) : null}
                        {canRefresh ? (
                          <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void refresh(item.credentialId)}
                          >
                            {t('recovery.detail.refreshOffer')}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
                      <Item label={t('recovery.detail.oldCredential')}>
                        <span className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/credentials/${item.credentialId}`}
                            className="font-mono text-accent-text underline-offset-2 hover:underline"
                          >
                            {shortId(item.credentialId)}
                          </Link>
                          {statusBadge(item.oldStatus)}
                        </span>
                        {item.revokedAt ? (
                          <span className="block text-body-sm text-text-muted">
                            {t('recovery.detail.revokedAt', {
                              at: when(item.revokedAt),
                              reason: t(`credentials.reasons.${item.revocationReason ?? 'other'}`, {
                                defaultValue: item.revocationReason ?? '',
                              }),
                            })}
                          </span>
                        ) : null}
                      </Item>
                      <Item label={t('recovery.detail.offer')}>
                        <span data-testid="recovery-offer-state">{offerText(item)}</span>
                      </Item>
                      <Item label={t('recovery.detail.newCredential')}>
                        {item.replacement ? (
                          <>
                            <span className="flex flex-wrap items-center gap-2">
                              <Link
                                to={`/credentials/${item.replacement.credentialId}`}
                                className="font-mono text-accent-text underline-offset-2 hover:underline"
                              >
                                {shortId(item.replacement.credentialId)}
                              </Link>
                              {statusBadge(item.replacement.status)}
                            </span>
                            <span className="block text-body-sm text-text-muted">
                              {item.replacement.issuedAt
                                ? t('recovery.detail.issuedAt', {
                                    at: when(item.replacement.issuedAt),
                                  })
                                : t('recovery.detail.notIssuedYet')}
                            </span>
                          </>
                        ) : (
                          t('recovery.detail.noReplacement')
                        )}
                      </Item>
                      <Item label={t('recovery.detail.keyFingerprint')}>
                        {item.replacement?.keyFingerprint ? (
                          <span className="font-mono" data-testid="recovery-key-fingerprint">
                            {item.replacement.keyFingerprint}
                          </span>
                        ) : (
                          <span className="text-text-muted">
                            {t('recovery.detail.keyFingerprintNone')}
                          </span>
                        )}
                      </Item>
                      {item.replacedBy ? (
                        <Item label={t('recovery.detail.supersession')}>
                          <span data-testid="recovery-replaced-by">
                            {t('recovery.detail.replacedBy', {
                              old: shortId(item.credentialId),
                              new: shortId(item.replacedBy),
                            })}
                          </span>
                        </Item>
                      ) : null}
                    </dl>
                    {changes && !isEditing ? (
                      <div className="flex flex-wrap items-center gap-3 rounded-md bg-brand-soft px-3 py-2 text-body-sm">
                        <span data-testid="recovery-pending-corrections">
                          {t('recovery.detail.correctionsPending', {
                            fields: Object.keys(changes).map(label).join(', '),
                          })}
                        </span>
                        <Button
                          variant="text"
                          onClick={() => saveCorrection(item.credentialId, {})}
                          disabled={busy}
                        >
                          {t('recovery.detail.correctionsUndo')}
                        </Button>
                      </div>
                    ) : null}
                    {issues[item.credentialId] && !isEditing ? (
                      <p className="text-body-sm text-status-revoked-text">
                        {t('recovery.detail.correctionsRefused', {
                          fields: issues[item.credentialId]!.map((i) => label(i.path)).join(', '),
                        })}
                      </p>
                    ) : null}
                    {isEditing && editing ? (
                      <CorrectionsEditor
                        type={editing.type}
                        claims={editing.claims}
                        externalRef={externalRef}
                        changes={changes ?? {}}
                        serverIssues={issues[item.credentialId] ?? []}
                        onSave={(next) => saveCorrection(item.credentialId, next)}
                        onCancel={() => setEditing(null)}
                      />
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
                            { defaultValue: item?.credentialType ?? '' },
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
                disabled={approveBlock !== null || busy || editing !== null}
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
            ) : editing ? (
              <p className="text-body-sm text-text-muted">{t('recovery.detail.finishEditing')}</p>
            ) : null}
          </div>
        ) : null}

        <RecoveryTimeline caseId={c.id} />

        <Link to="/recovery-cases" className="text-accent-text underline-offset-2 hover:underline">
          {t('recovery.detail.back')}
        </Link>
      </div>

      <ConfirmDialog
        open={confirming === 'approve'}
        title={t('recovery.detail.approveTitle')}
        message={
          t('recovery.detail.approveMessage', { count: c.credentials.length }) +
          (correctedCount > 0
            ? ` ${t('recovery.detail.approveCorrections', { count: correctedCount })}`
            : '')
        }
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
