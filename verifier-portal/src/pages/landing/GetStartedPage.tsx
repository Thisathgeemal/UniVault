/**
 * Request access (/get-started): the front page's "Sign up". An organisation asks for a verifier
 * account. Verifier accounts are set up by the platform (never self-created: holders see a verifier's
 * name only from metadata the platform signs, Decision 039), so this form is a DEMONSTRATION: it checks the fields and thanks the
 * person, and sends and stores nothing.
 */
import { LanguageSwitcher, usePageTitle } from '@univault/portal-core';
import {
  Button,
  buttonVariants,
  Card,
  CardContent,
  ErrorSummary,
  FormField,
  Input,
  Select,
  Textarea,
  type ErrorSummaryItem,
} from '@univault/portal-ui';
import { ArrowLeft, Check, MailCheck } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ResultCard } from '../../landing/Illustration.js';
import { PortalLogo } from '../../landing/parts.js';
import { EMPTY_REQUEST, requestProblems, type Field, type Request } from '../../landing/request.js';

const fieldId = (field: keyof Request) => `get-started-${field}`;

export function GetStartedPage() {
  const { t } = useTranslation();
  usePageTitle(t('getStarted.title'));
  const [request, setRequest] = useState<Request>(EMPTY_REQUEST);
  const [problems, setProblems] = useState<Field[]>([]);
  const [attempts, setAttempts] = useState(0);
  const [sent, setSent] = useState<Request | null>(null);
  const doneHeading = useRef<HTMLHeadingElement>(null);

  const set = (field: keyof Request) => (value: string) => {
    setRequest((current) => ({ ...current, [field]: value }));
  };
  const errorFor = (field: Field) =>
    problems.includes(field) ? t(`getStarted.errors.${field}`) : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = requestProblems(request);
    setProblems(found);
    setAttempts((n) => n + 1);
    if (found.length > 0) return;
    setSent({ ...request, name: request.name.trim(), organisation: request.organisation.trim() });
    // the thank-you replaces the form: move focus to its heading
    queueMicrotask(() => doneHeading.current?.focus());
  };

  const summary: ErrorSummaryItem[] = problems.map((field) => ({
    fieldId: fieldId(field),
    message: t(`getStarted.errors.${field}`),
  }));

  return (
    <div className="flex min-h-screen bg-bg">
      {/* the pitch beside the form on large screens */}
      <aside className="relative hidden w-[42%] max-w-xl shrink-0 overflow-hidden bg-brand p-12 text-on-brand lg:flex lg:flex-col">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-accent/30 blur-3xl"
        />
        <Link
          to="/welcome"
          className="relative self-start rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring-on-brand"
        >
          <PortalLogo label={t('app.shortName')} />
        </Link>
        <div className="relative mt-16 flex flex-col gap-6">
          <h2 className="text-display text-on-brand">{t('getStarted.next.title')}</h2>
          <ol className="flex flex-col gap-4">
            {(['confirm', 'setup', 'start'] as const).map((key, index) => (
              <li key={key} className="flex items-center gap-4">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-pill bg-accent text-label font-semibold text-on-accent">
                  {index + 1}
                </span>
                <span className="text-body text-on-brand">{t(`getStarted.next.${key}`)}</span>
              </li>
            ))}
          </ol>
        </div>
        <div aria-hidden="true" className="relative mt-auto pt-12">
          <ResultCard className="rotate-2" />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between p-4">
          <Link
            to="/welcome"
            className="inline-flex min-h-10 items-center gap-2 rounded-md px-2 text-label text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            {t('getStarted.back')}
          </Link>
          <LanguageSwitcher />
        </div>

        <main
          id="main-content"
          className="flex flex-1 justify-center px-4 pb-16 pt-2 sm:items-center"
        >
          <div className="w-full max-w-xl">
            {sent ? (
              <Card>
                <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
                  {/* a confirmation, not a status: accent check in a brand-soft circle */}
                  <span className="inline-flex h-14 w-14 items-center justify-center rounded-pill bg-brand-soft text-accent-text-on-soft">
                    <MailCheck className="h-7 w-7" aria-hidden="true" />
                  </span>
                  <h1
                    ref={doneHeading}
                    tabIndex={-1}
                    className="text-h1 text-text focus:outline-none"
                  >
                    {t('getStarted.done.title', { name: sent.name.split(/\s+/)[0] })}
                  </h1>
                  <p role="status" className="text-body text-text-muted">
                    {t('getStarted.done.body', {
                      organisation: sent.organisation,
                      email: sent.email.trim(),
                    })}
                  </p>
                  <div className="mt-2 flex flex-wrap justify-center gap-3">
                    <Link to="/welcome" className={buttonVariants({ variant: 'secondary' })}>
                      {t('getStarted.done.home')}
                    </Link>
                    <Link to="/login" className={buttonVariants({ variant: 'primary' })}>
                      {t('getStarted.done.login')}
                    </Link>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <>
                <div className="mb-6 flex flex-col gap-2">
                  <h1 className="text-h1 text-text sm:text-display">{t('getStarted.title')}</h1>
                  <p className="text-body text-text-muted">{t('getStarted.description')}</p>
                </div>
                <Card>
                  <CardContent className="p-6 sm:p-8">
                    <ErrorSummary
                      title={t('getStarted.summaryTitle')}
                      errors={summary}
                      focusKey={attempts}
                    />
                    <form noValidate onSubmit={submit} className="flex flex-col gap-5">
                      <FormField
                        id={fieldId('organisation')}
                        label={t('getStarted.fields.organisation')}
                        required
                        error={errorFor('organisation')}
                      >
                        {(control) => (
                          <Input
                            {...control}
                            autoComplete="organization"
                            value={request.organisation}
                            onChange={(e) => set('organisation')(e.target.value)}
                          />
                        )}
                      </FormField>
                      <FormField
                        id={fieldId('type')}
                        label={t('getStarted.fields.type')}
                        required
                        error={errorFor('type')}
                      >
                        {(control) => (
                          <Select
                            {...control}
                            value={request.type}
                            onChange={(e) => set('type')(e.target.value)}
                          >
                            <option value="">{t('getStarted.fields.typeChoose')}</option>
                            <option value="employer">
                              {t('getStarted.fields.types.employer')}
                            </option>
                            <option value="bank">{t('getStarted.fields.types.bank')}</option>
                            <option value="other">{t('getStarted.fields.types.other')}</option>
                          </Select>
                        )}
                      </FormField>
                      <div className="grid gap-5 sm:grid-cols-2">
                        <FormField
                          id={fieldId('name')}
                          label={t('getStarted.fields.name')}
                          required
                          error={errorFor('name')}
                        >
                          {(control) => (
                            <Input
                              {...control}
                              autoComplete="name"
                              value={request.name}
                              onChange={(e) => set('name')(e.target.value)}
                            />
                          )}
                        </FormField>
                        <FormField
                          id={fieldId('phone')}
                          label={t('getStarted.fields.phone')}
                          hint={t('getStarted.fields.phoneHint')}
                        >
                          {(control) => (
                            <Input
                              {...control}
                              type="tel"
                              autoComplete="tel"
                              value={request.phone}
                              onChange={(e) => set('phone')(e.target.value)}
                            />
                          )}
                        </FormField>
                      </div>
                      <FormField
                        id={fieldId('email')}
                        label={t('getStarted.fields.email')}
                        required
                        hint={t('getStarted.fields.emailHint')}
                        error={errorFor('email')}
                      >
                        {(control) => (
                          <Input
                            {...control}
                            type="email"
                            autoComplete="email"
                            value={request.email}
                            onChange={(e) => set('email')(e.target.value)}
                          />
                        )}
                      </FormField>
                      <FormField
                        id={fieldId('message')}
                        label={t('getStarted.fields.message')}
                        hint={t('getStarted.fields.messageHint')}
                      >
                        {(control) => (
                          <Textarea
                            {...control}
                            value={request.message}
                            onChange={(e) => set('message')(e.target.value)}
                          />
                        )}
                      </FormField>
                      <Button type="submit" className="mt-1 w-full">
                        <Check className="h-4 w-4" aria-hidden="true" />
                        {t('getStarted.submit')}
                      </Button>
                    </form>
                  </CardContent>
                </Card>
                <p className="mt-6 text-center text-body-sm text-text-muted">
                  {t('getStarted.haveAccount')}{' '}
                  <Link to="/login" className="font-semibold text-accent-text hover:underline">
                    {t('getStarted.login')}
                  </Link>
                </p>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
