/**
 * Open a recovery case (/recovery-cases/new; Decisions 085, 091; issuer-portal.md §14): choose the holder's
 * credentials from the issued credentials (search by name or reference; only valid ones can be recovered), the
 * identity check method (fixed list), the issuer's own reference (never personal data: the shared rule
 * recoveryReferenceProblem()) and, optionally, the code of the holder's recovery request from their new phone (format
 * and check character checked here with readRecoveryCode(); whether it is open, by the server: one message).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
} from '@univault/portal-ui';
import { ApiError, apiErrorMessage, PageHeader } from '@univault/portal-core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { listCredentials } from '../../api/credentials.js';
import {
  IDENTITY_CHECK_METHODS_LIST,
  openRecoveryCase,
  RECOVERY_CASES_QUERY_KEY,
  type IdentityCheckMethod,
} from '../../api/recovery-cases.js';
import { shortId } from '../../credentials/list-params.js';
import { useAuth } from '../../portal.js';

/** The server's refusals this form explains in its own words (else the generic API message). */
const KNOWN_ERRORS = [
  'RECOVERY_REQUEST_NOT_FOUND',
  'CREDENTIAL_IN_RECOVERY_CASE',
  'CREDENTIAL_NOT_RECOVERABLE',
  'CREDENTIAL_ALREADY_REVOKED',
  'CREDENTIAL_SUPERSEDED',
  'CREDENTIAL_EXPIRED',
  'CREDENTIAL_NOT_FOUND',
  'VALIDATION_ERROR',
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];
const knownError = (error: unknown): KnownError | null =>
  error instanceof ApiError && (KNOWN_ERRORS as readonly string[]).includes(error.code)
    ? (error.code as KnownError)
    : null;

export function OpenRecoveryCasePage() {
  const { t } = useTranslation();
  const { api, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [method, setMethod] = useState<IdentityCheckMethod | ''>('');
  const [reference, setReference] = useState('');
  const [code, setCode] = useState('');
  const [submits, setSubmits] = useState(0);
  const submitted = submits > 0;

  const credentials = useQuery({
    queryKey: ['credentials', 'recovery-picker', user?.issuer.id ?? null, search],
    queryFn: ({ signal }) =>
      listCredentials(
        api,
        { effectiveStatus: 'valid', q: search || undefined, sort: 'holder', limit: 20, offset: 0 },
        signal,
      ),
    enabled: user !== null && search !== '',
  });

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
  const readCode = code.trim() === '' ? null : readRecoveryCode(code);
  const errors = {
    credentials: selected.length === 0 ? t('recovery.open.errors.credentials') : undefined,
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
      ['recovery-credentials', shown.credentials],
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
    setSelected((current) =>
      current.includes(id) ? current.filter((c) => c !== id) : [...current, id],
    );

  const failure = open.isError
    ? knownError(open.error)
      ? t(`recovery.open.server.${knownError(open.error)!}`)
      : apiErrorMessage(open.error, t).message
    : null;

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
            <CardTitle>{t('recovery.open.credentialsTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <SearchInput
              id="recovery-search"
              label={t('recovery.open.searchLabel')}
              placeholder={t('recovery.open.searchPlaceholder')}
              clearLabel={t('recovery.open.searchClear')}
              value={search}
              onSearch={setSearch}
            />
            <fieldset
              id="recovery-credentials"
              tabIndex={-1}
              aria-describedby={shown.credentials ? 'recovery-credentials-error' : undefined}
              className="flex flex-col gap-2"
            >
              <legend className="mb-1 text-body-sm text-text-muted">
                {t('recovery.open.selected', { count: selected.length })}
              </legend>
              {search === '' ? (
                <p className="text-body-sm text-text-muted">{t('recovery.open.searchHint')}</p>
              ) : credentials.isPending ? (
                <p className="text-body-sm text-text-muted">{t('recovery.open.searching')}</p>
              ) : credentials.isError ? (
                <Alert variant="destructive">{apiErrorMessage(credentials.error, t).message}</Alert>
              ) : credentials.data.credentials.length === 0 ? (
                <p className="text-body-sm text-text-muted">{t('recovery.open.noMatch')}</p>
              ) : (
                credentials.data.credentials.map((c) => (
                  <div
                    key={c.id}
                    className="flex min-h-10 items-center gap-3 rounded-md border border-border px-3 py-2"
                  >
                    <input
                      id={`recovery-credential-${c.id}`}
                      type="checkbox"
                      checked={selected.includes(c.id)}
                      onChange={() => toggle(c.id)}
                      className="h-4 w-4"
                    />
                    <label
                      htmlFor={`recovery-credential-${c.id}`}
                      className="flex cursor-pointer flex-col"
                    >
                      <span className="font-medium text-text">
                        {c.holder.fullName} · {c.holder.externalRef}
                      </span>
                      <span className="text-body-sm text-text-muted">
                        {t(`credentialTypes.${c.credentialType}`)} · {shortId(c.id)}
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

        <div className="flex gap-3">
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
