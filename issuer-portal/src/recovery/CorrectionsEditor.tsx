/**
 * "Update details" of one credential in a recovery case (Decision 093): the approver may correct the holder's details
 * at approval, so the replacement is issued with them. The form is the holder form's (generated from the credential
 * schema, validated with the SAME schema and rules as the backend: Decision 018), started from the credential's own
 * claims. What it gives back is only what changed (changedClaims(): the reference and the server's derived claims are
 * never in it; null removes a claim). The backend checks everything again and audits the field NAMES only.
 *
 * The claims live in this component's state only (fetched directly, never cached) and go when it closes.
 */
import type { CredentialTypeName } from '@univault/claims-validation';
import { Button, ErrorSummary, FormField, Input, Select } from '@univault/portal-ui';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { optionLabel } from '../holders/display.js';
import {
  changedClaims,
  enumOptions,
  EXTERNAL_REF,
  formStateOf,
  inputKind,
  maxLengthOf,
  RECORD_TYPE_OF,
  REFERENCE_FIELD,
  toClaims,
  visibleFields,
  type FieldUi,
  type FormState,
} from '../holders/form-model.js';
import {
  fieldKey,
  fieldLabel,
  issueMessage,
  tKey,
  validateHolderForm,
  type FieldIssue,
} from '../holders/validation.js';
import { withChanges, type ClaimChanges } from './corrections.js';

export interface CorrectionsEditorProps {
  type: CredentialTypeName;
  /** The credential's claims as issued. */
  claims: Record<string, unknown>;
  /** The holder's reference (a bank customer's is outside the claims). */
  externalRef: string;
  /** Corrections saved before (to edit them again). */
  changes: ClaimChanges;
  /** Issues the server reported for this credential (CORRECTION_INVALID), by claim path. */
  serverIssues?: readonly FieldIssue[];
  onSave: (changes: ClaimChanges) => void;
  onCancel: () => void;
}

function byPath(issues: readonly FieldIssue[]): Map<string, FieldIssue> {
  const map = new Map<string, FieldIssue>();
  for (const issue of issues) if (!map.has(issue.path)) map.set(issue.path, issue);
  return map;
}

export function CorrectionsEditor({
  type,
  claims,
  externalRef,
  changes,
  serverIssues = [],
  onSave,
  onCancel,
}: CorrectionsEditorProps) {
  const { t, i18n } = useTranslation();
  const exists = (key: string) => i18n.exists(key);
  const prefix = useId().replace(/:/g, '');
  const recordType = RECORD_TYPE_OF[type];
  const reference = REFERENCE_FIELD[recordType];
  const [state, setState] = useState<FormState>(() =>
    formStateOf(type, withChanges(claims, changes), externalRef),
  );
  const [submitted, setSubmitted] = useState(0);
  const [server, setServer] = useState(() => byPath(serverIssues));

  const current = toClaims(type, state);
  const issues = validateHolderForm(type, current, externalRef);
  const local = byPath(issues);
  const groups = visibleFields(type, state, recordType);
  const idOf = (path: string) => `${prefix}-${path.replace(/\./g, '-')}`;

  const errorFor = (path: string) => {
    const issue = server.get(path) ?? (submitted > 0 ? local.get(path) : undefined);
    return issue ? issueMessage(t, issue, current, exists) : undefined;
  };

  const setValue = (path: string, value: string) => {
    setState((s) => ({ ...s, values: { ...s.values, [path]: value } }));
    setServer((s) => {
      if (!s.has(path)) return s;
      const next = new Map(s);
      next.delete(path);
      return next;
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setSubmitted((n) => n + 1);
    if (issues.length > 0) return;
    onSave(changedClaims(type, claims, current));
  };

  const summary = submitted
    ? [...byPath([...server.values(), ...issues]).values()].map((issue) => ({
        fieldId: idOf(issue.path),
        message: `${fieldLabel(t, issue.path)}: ${issueMessage(t, issue, current, exists)}`,
      }))
    : [];

  const renderField = (field: FieldUi, required: boolean) => {
    const kind = inputKind(type, field);
    // A photo is kept as issued; the reference never changes (backend refuses both as corrections)
    if (kind === 'photo' || field.path === EXTERNAL_REF) return null;
    const fixed = field.path === reference;
    const value = state.values[field.path] ?? '';
    const hintKey = `holders.fields.${fieldKey(field.path)}.hint`;
    return (
      <FormField
        key={field.path}
        id={idOf(field.path)}
        label={fieldLabel(t, field.path)}
        required={required}
        hint={
          fixed
            ? t('recovery.corrections.referenceFixed')
            : exists(hintKey)
              ? tKey(t, hintKey)
              : undefined
        }
        error={errorFor(field.path)}
      >
        {(control) =>
          kind === 'select' ? (
            <Select
              {...control}
              value={value}
              onChange={(e) => setValue(field.path, e.target.value)}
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
              type={kind}
              value={value}
              maxLength={maxLengthOf(type, field.path)}
              spellCheck={false}
              autoComplete="off"
              readOnly={fixed}
              className={fixed ? 'bg-surface-sunken' : undefined}
              onChange={(e) => setValue(field.path, e.target.value)}
            />
          )
        }
      </FormField>
    );
  };

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-md border border-border bg-surface-sunken p-4"
      aria-label={t('recovery.corrections.formLabel')}
    >
      <p className="text-body-sm text-text-muted">{t('recovery.corrections.intro')}</p>
      {summary.length > 0 ? (
        <ErrorSummary
          title={t('recovery.corrections.errorsTitle')}
          errors={summary}
          focusKey={submitted}
        />
      ) : null}
      {groups.map(({ group, hidden, fields }) => {
        const rendered = hidden
          ? []
          : fields.map((f) => renderField(f.field, f.required)).filter(Boolean);
        if (rendered.length === 0 && !group.optionalObject) return null;
        return (
          <fieldset key={group.id} className="flex flex-col gap-3">
            <legend className="mb-1 font-semibold text-text">
              {tKey(t, `holders.register.groups.${group.id}`)}
            </legend>
            {group.optionalObject ? (
              <label className="flex items-center gap-2 text-body-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-accent"
                  checked={Boolean(state.objects[group.optionalObject])}
                  onChange={(e) =>
                    setState((s) => ({
                      ...s,
                      objects: { ...s.objects, [group.optionalObject!]: e.target.checked },
                    }))
                  }
                />
                {t('holders.register.residentialToggle')}
              </label>
            ) : null}
            {rendered.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2">{rendered}</div>
            ) : null}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="secondary">
          {t('recovery.corrections.save')}
        </Button>
        <Button variant="text" onClick={onCancel}>
          {t('recovery.corrections.cancel')}
        </Button>
      </div>
    </form>
  );
}
