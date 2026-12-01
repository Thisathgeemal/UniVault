/**
 * The holder form, for a new record and for changing one: generated from the credential schema of the issuer's type
 * and validated in the browser with the same schema and rules as the backend (Decision 018): on blur and on submit, with
 * an error summary that takes focus. Server errors are mapped back onto the fields. Leaving a changed form asks first.
 */
import { useMutation } from '@tanstack/react-query';
import {
  Alert,
  Button,
  buttonVariants,
  ConfirmDialog,
  ErrorSummary,
  FormField,
  Input,
  Select,
  type ErrorSummaryItem,
} from '@univault/portal-ui';
import { PageHeader } from '../components/PageHeader.js';
import type { CredentialTypeName } from '@univault/claims-validation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useBlocker } from 'react-router';
import { ApiError } from '../api/errors.js';
import type { HolderDetail } from '../api/holders.js';
import { optionLabel } from './display.js';
import {
  enumOptions,
  EXTERNAL_REF,
  fieldId,
  inputKind,
  maxLengthOf,
  RECORD_TYPE_OF,
  toClaims,
  toExternalRef,
  visibleFields,
  type FieldUi,
  REFERENCE_FIELD,
  type FormState,
} from './form-model.js';
import {
  fieldKey,
  fieldLabel,
  issueMessage,
  serverFieldIssues,
  tKey,
  validateHolderForm,
  type FieldIssue,
} from './validation.js';
import { PortraitField } from './PortraitField.js';
import { apiErrorMessage, type ApiErrorMessage } from '../lib/api-errors.js';

/** The first issue per path. */
function byPath(issues: readonly FieldIssue[]): Map<string, FieldIssue> {
  const map = new Map<string, FieldIssue>();
  for (const issue of issues) if (!map.has(issue.path)) map.set(issue.path, issue);
  return map;
}

export interface HolderFormProps {
  type: CredentialTypeName;
  /** What the form starts with. To start again from other values, give it another key. */
  initial: FormState;
  /** An existing record: its reference is shown, not changed. */
  referenceReadOnly?: boolean;
  texts: {
    title: string;
    description: string;
    submit: string;
    submitting: string;
    failed: string;
  };
  cancelTo: string;
  save: (claims: Record<string, unknown>, externalRef: string | undefined) => Promise<HolderDetail>;
  /** Leaving is allowed by then. */
  onSaved: (holder: HolderDetail) => void;
  /** What to show for a conflict (409); null: it is none. */
  renderConflict: (error: ApiError) => ReactNode;
}

export function HolderForm({
  type,
  initial: given,
  referenceReadOnly = false,
  texts,
  cancelTo,
  save,
  onSaved,
  renderConflict,
}: HolderFormProps) {
  const { t, i18n } = useTranslation();
  const exists = (key: string) => i18n.exists(key);
  const recordType = RECORD_TYPE_OF[type];

  const [initial] = useState(given);
  const [state, setState] = useState<FormState>(initial);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const [serverIssues, setServerIssues] = useState<FieldIssue[]>([]);
  const [conflict, setConflict] = useState<ReactNode>(null);
  const [failure, setFailure] = useState<ApiErrorMessage | null>(null);
  const leaving = useRef(false);

  const claims = toClaims(type, state);
  const externalRef = toExternalRef(state);
  const localIssues = validateHolderForm(type, claims, externalRef);
  const local = byPath(localIssues);
  const server = byPath(serverIssues);
  const dirty = JSON.stringify(state) !== JSON.stringify(initial);
  const groups = visibleFields(type, state, recordType);
  const visiblePaths = new Set(
    groups.filter((g) => !g.hidden).flatMap((g) => g.fields.map((f) => f.field.path)),
  );

  const mutation = useMutation({
    mutationFn: () => save(claims, externalRef),
    onSuccess: (holder: HolderDetail) => {
      leaving.current = true;
      onSaved(holder);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'VALIDATION_ERROR') {
        const issues = serverFieldIssues(error.details);
        if (issues.length > 0) {
          setServerIssues(issues);
          setFocusKey((k) => k + 1);
          return;
        }
      }
      const shown = error instanceof ApiError ? renderConflict(error) : null;
      if (shown) setConflict(shown);
      else setFailure(apiErrorMessage(error, t));
    },
  });

  // Unsaved changes: ask before leaving the page (in-app navigation and closing the tab)
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !leaving.current && dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const setValue = (path: string, value: string) => {
    setState((current) => ({ ...current, values: { ...current.values, [path]: value } }));
    setServerIssues((current) => current.filter((i) => i.path !== path));
  };
  const setObject = (name: string, on: boolean) =>
    setState((current) => ({ ...current, objects: { ...current.objects, [name]: on } }));
  const touch = (path: string) =>
    setTouched((current) => (current.has(path) ? current : new Set([...current, path])));

  /** The error shown under a field: the server's first, else the browser's once relevant. */
  const errorFor = (path: string): string | undefined => {
    const issue =
      server.get(path) ?? (submitted || touched.has(path) ? local.get(path) : undefined);
    return issue ? issueMessage(t, issue, claims, exists) : undefined;
  };

  const summaryIssues = [...serverIssues, ...(submitted ? localIssues : [])];
  const summary: ErrorSummaryItem[] = [...byPath(summaryIssues).values()].map((issue) => {
    const message = issueMessage(t, issue, claims, exists);
    const known = exists(`holders.fields.${fieldKey(issue.path)}.label`);
    const label = known ? fieldLabel(t, issue.path) : issue.path;
    return visiblePaths.has(issue.path)
      ? { fieldId: fieldId(issue.path), message: `${label}: ${message}` }
      : { message: `${label}: ${message}` };
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending || photoBusy) return; // no double submit
    setSubmitted(true);
    setServerIssues([]);
    setConflict(null);
    setFailure(null);
    if (localIssues.length > 0) {
      setFocusKey((k) => k + 1);
      return;
    }
    mutation.mutate();
  };

  const readOnly = (path: string) => referenceReadOnly && path === REFERENCE_FIELD[recordType];

  const hintFor = (field: FieldUi): string | undefined => {
    if (readOnly(field.path)) return t('holders.edit.referenceReadOnly');
    if (field.path === 'id_document_number' && typeof claims.id_document_type === 'string') {
      const key = `holders.fields.id_document_number.hints.${claims.id_document_type}`;
      if (exists(key)) return tKey(t, key);
    }
    const key = `holders.fields.${fieldKey(field.path)}.hint`;
    return exists(key) ? tKey(t, key) : undefined;
  };

  const renderField = (field: FieldUi, required: boolean) => {
    const kind = inputKind(type, field);
    const value = state.values[field.path] ?? '';
    const common = {
      value,
      onBlur: () => touch(field.path),
    };
    return (
      <FormField
        key={field.path}
        id={fieldId(field.path)}
        label={fieldLabel(t, field.path)}
        required={required}
        hint={hintFor(field)}
        error={errorFor(field.path)}
      >
        {(control) =>
          kind === 'photo' ? (
            <PortraitField
              control={control}
              value={value}
              maxLength={maxLengthOf(type, field.path)!}
              onChange={(photo) => {
                setValue(field.path, photo);
                touch(field.path);
              }}
              onBusy={setPhotoBusy}
            />
          ) : kind === 'select' ? (
            <Select
              {...control}
              {...common}
              onChange={(e) => {
                setValue(field.path, e.target.value);
                touch(field.path);
              }}
            >
              <option value="">{t('holders.register.selectPlaceholder')}</option>
              {enumOptions(type, field.path).map((option) => (
                <option key={option} value={option}>
                  {optionLabel(t, field.path, option, exists)}
                </option>
              ))}
            </Select>
          ) : (
            <Input
              {...control}
              {...common}
              type={kind}
              maxLength={field.path === EXTERNAL_REF ? 30 : maxLengthOf(type, field.path)}
              autoComplete={field.autoComplete}
              spellCheck={false}
              readOnly={readOnly(field.path)}
              className={readOnly(field.path) ? 'bg-surface-sunken' : undefined}
              onChange={(e) => setValue(field.path, e.target.value)}
            />
          )
        }
      </FormField>
    );
  };

  return (
    <>
      <PageHeader title={texts.title} description={texts.description} />

      <ErrorSummary
        title={t('holders.register.errorSummary')}
        errors={summary}
        focusKey={focusKey}
      />

      {conflict}
      {failure ? (
        <Alert variant="destructive" role="alert" className="mb-6 flex flex-col gap-1">
          <p className="font-medium">{texts.failed}</p>
          <p>{failure.message}</p>
          {failure.reference ? <p className="font-mono text-caption">{failure.reference}</p> : null}
        </Alert>
      ) : null}

      <form noValidate onSubmit={onSubmit} className="flex max-w-3xl flex-col gap-6">
        <p className="text-body-sm text-text-muted">{t('holders.register.requiredNote')}</p>
        {groups.map(({ group, hidden, fields }) => (
          <fieldset
            key={group.id}
            className="flex flex-col gap-4 rounded-md border border-border bg-surface p-5"
          >
            <legend className="px-1 text-h3 font-semibold">
              {tKey(t, `holders.register.groups.${group.id}`)}
            </legend>
            {group.id === 'permanentAddress' ? (
              <p className="text-body-sm text-text-muted">{t('holders.register.countryNote')}</p>
            ) : null}
            {group.optionalObject ? (
              <label className="flex items-center gap-2 text-body-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-accent"
                  checked={Boolean(state.objects[group.optionalObject])}
                  onChange={(e) => setObject(group.optionalObject!, e.target.checked)}
                />
                {t('holders.register.residentialToggle')}
              </label>
            ) : null}
            {hidden ? null : (
              <div className="grid gap-4 sm:grid-cols-2">
                {fields.map(({ field, required }) => renderField(field, required))}
              </div>
            )}
          </fieldset>
        ))}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={mutation.isPending || photoBusy}>
            {mutation.isPending ? texts.submitting : texts.submit}
          </Button>
          <Link to={cancelTo} className={buttonVariants({ variant: 'secondary' })}>
            {t('holders.register.cancel')}
          </Link>
        </div>
      </form>

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        title={t('holders.register.leave.title')}
        message={t('holders.register.leave.message')}
        confirmLabel={t('holders.register.leave.confirm')}
        cancelLabel={t('holders.register.leave.stay')}
        tone="destructive"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </>
  );
}
