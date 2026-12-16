/**
 * Open a recovery case (/recovery-cases/new; Decisions 085, 091, 093; issuer-portal.md §14), holder first:
 *
 *   1. Find the holder (the holder list: summaries only, ID numbers masked) and choose them.
 *   2. Their ACTIVE credentials of this issuer (GET /recovery-cases/holders/:id/credentials) are listed, all
 *      pre-selected; staff deselect the ones the holder says were not on the lost phone. UniVault cannot tell which
 *      phone held a credential (each has its own key, so holders cannot be tracked): the note says so.
 *   3. The identity check method (fixed list), the issuer's own reference (never personal data: the shared rule
 *      recoveryReferenceProblem()) and, optionally, the code of the holder's recovery request from their new phone
 *      (format and check character checked here with readRecoveryCode(); whether it is open, by the server).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  readRecoveryCode,
  RECOVERY_REFERENCE_MAX_LENGTH,
  RECOVERY_REFERENCE_MIN_LENGTH,
  recoveryReferenceProblem,
} from '@univault/claims-validation';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ErrorSummary,
  FormField,
  Input,
  SearchInput,
  Select,
  Skeleton,
} from '@univault/portal-ui';
import {
  ApiError,
  apiErrorMessage,
  formatColomboDateTime,
  PageHeader,
} from '@univault/portal-core';
import { Info } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { fetchHolders, HOLDERS_QUERY_KEY, type HolderSummary } from '../../api/holders.js';
import {
  fetchRecoveryCandidates,
  IDENTITY_CHECK_METHODS_LIST,
  openRecoveryCase,
  RECOVERY_CASES_QUERY_KEY,
  type IdentityCheckMethod,
} from '../../api/recovery-cases.js';
import { shortId } from '../../credentials/list-params.js';
import { maskIdNumber } from '../../holders/display.js';
import { useAuth } from '../../portal.js';

/** How many holders the search lists. */
export const HOLDER_RESULTS = 10;

/** The server's refusals this form explains in its own words (else the generic API message). */
const KNOWN_ERRORS = [
  'RECOVERY_REQUEST_NOT_FOUND',
  'CREDENTIAL_IN_RECOVERY_CASE',
  'CREDENTIAL_NOT_RECOVERABLE',
  'CREDENTIAL_ALREADY_REVOKED',
  'CREDENTIAL_SUPERSEDED',
  'CREDENTIAL_EXPIRED',
  'CREDENTIAL_NOT_FOUND',
  'HOLDER_NOT_FOUND',
  'VALIDATION_ERROR',
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];
const knownError = (error: unknown): KnownError | null =>
  error instanceof ApiError && (KNOWN_ERRORS as readonly string[]).includes(error.code)
    ? (error.code as KnownError)
    : null;

export function OpenRecoveryCasePage() {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [holder, setHolder] = useState<HolderSummary | null>(null);
  /** Pre-selection is "every active credential"; staff take some out. */
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(new Set());
  const [method, setMethod] = useState<IdentityCheckMethod | ''>('');
  const [reference, setReference] = useState('');
  const [code, setCode] = useState('');
  const [submits, setSubmits] = useState(0);
  const submitted = submits > 0;

  const holders = useQuery({
    queryKey: [...HOLDERS_QUERY_KEY, 'recovery-picker', user?.issuer.id ?? null, search],
    queryFn: ({ signal }) =>
      fetchHolders(api, { search, limit: HOLDER_RESULTS, offset: 0, sort: 'name' }, signal),
    enabled: user !== null && search !== '' && holder === null,
    placeholderData: keepPreviousData,
  });

  const candidates = useQuery({
    queryKey: [...RECOVERY_CASES_QUERY_KEY, 'candidates', holder?.id ?? null],
    queryFn: ({ signal }) => fetchRecoveryCandidates(api, holder!.id, signal),
    enabled: user !== null && holder !== null,
    gcTime: 0,
  });

  const selectable = (candidates.data?.credentials ?? []).filter((c) => !c.inRecoveryCase);
  const selected = selectable
    .filter((c) => !deselected.has(c.credentialId))
    .map((c) => c.credentialId);

  const readCode = code.trim() === '' ? null : readRecoveryCode(code);

  const open = useMutation({
    mutationFn: () =>
      openRecoveryCase(api, {
        credentialIds: selected,
        identityCheckMethod: method as IdentityCheckMethod,
        identityCheckReference: reference.trim(),
        recoveryRequestCode: readCode?.ok ? readCode.code : undefined,
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: RECOVERY_CASES_QUERY_KEY });
      void navigate(`/recovery-cases/${created.id}`);
    },
  });

  const referenceIssue = recoveryReferenceProblem(reference.trim());
  const errors = {
    credentials:
      holder === null
        ? t('recovery.open.errors.holder')
        : selected.length === 0
          ? t('recovery.open.errors.credentials')
          : undefined,
    method: method === '' ? t('recovery.open.errors.method') : undefined,
    reference: referenceIssue
      ? t(`recovery.open.errors.reference.${referenceIssue}`, {
          min: RECOVERY_REFERENCE_MIN_LENGTH,
          max: RECOVERY_REFERENCE_MAX_LENGTH,
        })
      : undefined,
    code: readCode && !readCode.ok ? t(`recovery.open.errors.code.${readCode.problem}`) : undefined,
  };
  const shown = submitted
    ? errors
    : { credentials: undefined, method: undefined, reference: undefined, code: undefined };
  const summary = (
    [
      [holder === null ? 'recovery-search' : 'recovery-credentials', shown.credentials],
      ['recovery-method', shown.method],
      ['recovery-reference', shown.reference],
      ['recovery-code', shown.code],
    ] as const
  )
    .filter(([, message]) => message)
    .map(([fieldId, message]) => ({ fieldId, message: message! }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmits((n) => n + 1);
    if (Object.values(errors).some(Boolean) || open.isPending) return;
    open.mutate();
  };

  const toggle = (id: string) =>
    setDeselected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const choose = (h: HolderSummary | null) => {
    setHolder(h);
    setDeselected(new Set());
  };

  const failure = open.isError
    ? knownError(open.error)
      ? t(`recovery.open.server.${knownError(open.error)!}`)
      : apiErrorMessage(open.error, t).message
    : null;
  const when = (iso: string | null) =>
    iso ? (formatColomboDateTime(iso, i18n.language) ?? iso) : '—';

  return (
    <>
      <PageHeader title={t('recovery.open.title')} description={t('recovery.open.description')} />
      <form noValidate onSubmit={submit} className="flex max-w-3xl flex-col gap-6">
        {summary.length > 0 ? (
          <ErrorSummary
            title={t('recovery.open.errors.title')}
            errors={summary}
            focusKey={submits}
          />
        ) : null}
        {failure ? (
          <Alert variant="destructive" role="alert">
            {failure}
          </Alert>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>{t('recovery.open.holderTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {holder ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
                data-testid="recovery-chosen-holder"
              >
                <span className="flex flex-col">
                  <span className="font-medium text-text">{holder.fullName}</span>
                  <span className="text-body-sm text-text-muted">
                    <span className="font-mono">{holder.externalRef}</span>
                    {holder.idNumberLast4 ? (
                      <span className="ml-2 font-mono">
                        {t('recovery.idNumberEnding', { last4: holder.idNumberLast4 })}
                      </span>
                    ) : null}
                  </span>
                </span>
                <Button variant="secondary" onClick={() => choose(null)}>
                  {t('recovery.open.changeHolder')}
                </Button>
              </div>
            ) : (
              <>
                <SearchInput
                  id="recovery-search"
                  label={t('recovery.open.holderSearchLabel')}
                  placeholder={t('recovery.open.holderSearchPlaceholder')}
                  clearLabel={t('recovery.open.searchClear')}
                  value={search}
                  onSearch={setSearch}
                />
                {search === '' ? (
                  <p className="text-body-sm text-text-muted">
                    {t('recovery.open.holderSearchHint')}
                  </p>
                ) : holders.isError ? (
                  <Alert variant="destructive">{apiErrorMessage(holders.error, t).message}</Alert>
                ) : !holders.data ? (
                  <p className="text-body-sm text-text-muted">{t('recovery.open.searching')}</p>
                ) : holders.data.holders.length === 0 ? (
                  <p className="text-body-sm text-text-muted">{t('recovery.open.noHolder')}</p>
                ) : (
                  <ul className="divide-y divide-border rounded-md border border-border bg-surface">
                    {holders.data.holders.map((h) => (
                      <li
                        key={h.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="font-medium text-text">{h.fullName}</span>
                          <span className="text-body-sm text-text-muted">
                            <span className="font-mono">{h.externalRef}</span>
                            {h.idNumberLast4 ? (
                              <span className="ml-2 font-mono">
                                {maskIdNumber(h.idNumberLast4)}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        <Button
                          variant="secondary"
                          onClick={() => choose(h)}
                          aria-label={t('recovery.open.chooseHolderNamed', { name: h.fullName })}
                        >
                          {t('recovery.open.chooseHolder')}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {holder ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('recovery.open.credentialsTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Alert data-testid="recovery-no-device-note">
                <span className="flex gap-2">
                  <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t('recovery.open.deviceNote')}</span>
                </span>
              </Alert>
              <fieldset
                id="recovery-credentials"
                tabIndex={-1}
                aria-describedby={shown.credentials ? 'recovery-credentials-error' : undefined}
                className="flex flex-col gap-2"
              >
                <legend className="mb-1 text-body-sm text-text-muted">
                  {t('recovery.open.selected', { count: selected.length })}
                </legend>
                {candidates.isPending ? (
                  <Skeleton className="h-16 w-full" />
                ) : candidates.isError ? (
                  <Alert variant="destructive">
                    {apiErrorMessage(candidates.error, t).message}
                  </Alert>
                ) : candidates.data.credentials.length === 0 ? (
                  <p className="text-body-sm text-text-muted">{t('recovery.open.noActive')}</p>
                ) : (
                  candidates.data.credentials.map((c) => (
                    <div
                      key={c.credentialId}
                      className="flex min-h-10 items-center gap-3 rounded-md border border-border px-3 py-2"
                    >
                      <input
                        id={`recovery-credential-${c.credentialId}`}
                        type="checkbox"
                        checked={!c.inRecoveryCase && !deselected.has(c.credentialId)}
                        disabled={c.inRecoveryCase || open.isPending}
                        onChange={() => toggle(c.credentialId)}
                        className="h-4 w-4"
                      />
                      <label
                        htmlFor={`recovery-credential-${c.credentialId}`}
                        className="flex cursor-pointer flex-col"
                      >
                        <span className="font-medium text-text">
                          {t(`credentialTypes.${c.credentialType}`, {
                            defaultValue: c.credentialType,
                          })}{' '}
                          · <span className="font-mono">{shortId(c.credentialId)}</span>
                        </span>
                        <span className="text-body-sm text-text-muted">
                          {c.inRecoveryCase
                            ? t('recovery.open.inOtherCase')
                            : t('recovery.open.issuedExpires', {
                                issued: when(c.issuedAt),
                                expires: when(c.expiresAt),
                              })}
                        </span>
                      </label>
                    </div>
                  ))
                )}
                {shown.credentials ? (
                  <p
                    id="recovery-credentials-error"
                    className="text-body-sm text-status-revoked-text"
                  >
                    {shown.credentials}
                  </p>
                ) : null}
              </fieldset>
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>{t('recovery.open.identityTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <FormField
              id="recovery-method"
              label={t('recovery.open.methodLabel')}
              required
              error={shown.method}
            >
              {(control) => (
                <Select
                  {...control}
                  value={method}
                  onChange={(e) => setMethod(e.target.value as IdentityCheckMethod | '')}
                >
                  <option value="">{t('recovery.open.methodPlaceholder')}</option>
                  {IDENTITY_CHECK_METHODS_LIST.map((m) => (
                    <option key={m} value={m}>
                      {t(`recovery.methods.${m}`)}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField
              id="recovery-reference"
              label={t('recovery.open.referenceLabel')}
              required
              hint={t('recovery.open.referenceHint')}
              error={shown.reference}
            >
              {(control) => (
                <Input
                  {...control}
                  value={reference}
                  maxLength={RECOVERY_REFERENCE_MAX_LENGTH + 10}
                  autoComplete="off"
                  onChange={(e) => setReference(e.target.value)}
                />
              )}
            </FormField>
            <FormField
              id="recovery-code"
              label={t('recovery.open.codeLabel')}
              hint={t('recovery.open.codeHint')}
              error={shown.code}
            >
              {(control) => (
                <Input
                  {...control}
                  value={code}
                  maxLength={40}
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono uppercase"
                  onChange={(e) => setCode(e.target.value)}
                />
              )}
            </FormField>
          </CardContent>
        </Card>

        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={open.isPending} aria-busy={open.isPending || undefined}>
            {open.isPending ? t('recovery.open.opening') : t('recovery.open.submit')}
          </Button>
          <Link
            to="/recovery-cases"
            className="self-center text-accent-text underline-offset-2 hover:underline"
          >
            {t('recovery.open.cancel')}
          </Link>
        </div>
      </form>
    </>
  );
}
