/** The profile form (verifier_admin) with its live preview. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiErrorMessage, type ApiErrorMessage } from '@univault/portal-core';
import {
  Alert,
  Button,
  Card,
  CardContent,
  ErrorSummary,
  FormField,
  Input,
  useToast,
} from '@univault/portal-ui';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HISTORY_QUERY_KEY,
  PROFILE_FIELDS,
  PROFILE_QUERY_KEY,
  saveProfile,
  type ProfileChanges,
  type ProfileField,
  type VerifierProfile,
} from '../api/profile.js';
import { useAuth } from '../portal.js';
import {
  changesOf,
  formOf,
  losesVerification,
  MAX_LENGTH,
  REQUIRED_FIELDS,
  serverErrors,
  validateProfile,
  type ProfileErrors,
} from './form-model.js';
import { IdentityPreview } from './IdentityPreview.js';

const INPUT_TYPES: Partial<Record<ProfileField, 'url' | 'email'>> = {
  website: 'url',
  privacyPolicyUrl: 'url',
  contactEmail: 'email',
};

export function ProfileFormCard({ profile }: { profile: VerifierProfile }) {
  const { t } = useTranslation();
  const { api, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(() => formOf(profile));
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [submits, setSubmits] = useState(0);

  const changes = changesOf(form, profile);
  const loses = losesVerification(changes, profile);
  const unchanged = Object.keys(changes).length === 0;

  const mutation = useMutation({
    mutationFn: (sent: ProfileChanges) => saveProfile(api, sent),
    onSuccess: (saved) => {
      queryClient.setQueryData([...PROFILE_QUERY_KEY, user?.organisation.id], saved);
      setForm(formOf(saved));
      toast.show({ message: t('profile.form.saved'), tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: HISTORY_QUERY_KEY });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 400) {
        setErrors(serverErrors(error.details));
        setSubmits((n) => n + 1);
      }
    },
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending || unchanged) return;
    const found = validateProfile(form);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setSubmits((n) => n + 1);
      return;
    }
    mutation.mutate(changes);
  };

  const listed = PROFILE_FIELDS.filter((field) => errors[field]);
  const message = (field: ProfileField) =>
    t(`profile.problems.${errors[field]!}`, { max: MAX_LENGTH[field] });
  // the fields say what a refused value is; anything else is a problem of the whole form
  const problem: ApiErrorMessage | null =
    mutation.isError && listed.length === 0 ? apiErrorMessage(mutation.error, t) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardContent className="pt-6">
          <form noValidate onSubmit={onSubmit} aria-label={t('profile.form.label')}>
            <ErrorSummary
              title={t('profile.form.summary')}
              errors={listed.map((field) => ({
                fieldId: `profile-${field}`,
                message: `${t(`profile.fields.${field}`)}: ${message(field)}`,
              }))}
              focusKey={submits}
            />
            {problem ? (
              <Alert variant="destructive" role="alert" className="mb-6">
                <p>{problem.message}</p>
                {problem.reference ? (
                  <p className="font-mono text-caption">{problem.reference}</p>
                ) : null}
              </Alert>
            ) : null}
            <Alert role="note" className="mb-4">
              {t('profile.form.notice')}
            </Alert>
            <div className="flex flex-col gap-4">
              {PROFILE_FIELDS.map((field) => (
                <FormField
                  key={field}
                  id={`profile-${field}`}
                  label={t(`profile.fields.${field}`)}
                  required={REQUIRED_FIELDS.includes(field)}
                  hint={t(`profile.hints.${field}`)}
                  error={errors[field] ? message(field) : undefined}
                >
                  {(control) => (
                    <Input
                      {...control}
                      name={field}
                      type={INPUT_TYPES[field] ?? 'text'}
                      lang={field === 'displayNameSi' ? 'si' : undefined}
                      autoComplete="off"
                      value={form[field]}
                      onChange={(event) => setForm({ ...form, [field]: event.target.value })}
                    />
                  )}
                </FormField>
              ))}
            </div>
            {/* always there, so that its text is announced when it appears */}
            <div role="status" className="mt-4">
              {loses ? <Alert>{t('profile.form.loses')}</Alert> : null}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="submit" disabled={mutation.isPending || unchanged}>
                {mutation.isPending ? t('profile.form.saving') : t('profile.form.save')}
              </Button>
              <Button
                variant="secondary"
                disabled={mutation.isPending || unchanged}
                onClick={() => {
                  setForm(formOf(profile));
                  setErrors({});
                  mutation.reset();
                }}
              >
                {t('profile.form.discard')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      <IdentityPreview form={form} verified={profile.verificationStatus === 'verified' && !loses} />
    </div>
  );
}
