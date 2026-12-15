/**
 * Staff sign-in, for the portal of the PortalConfig; title, subtitle and role tag are passed in (translated).
 * The password lives only in this component's state while typing: it is never
 * logged, stored or kept in the query cache (the mutation has gcTime 0).
 */
import { useMutation } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  FullPageSpinner,
  Input,
  Label,
  type RoleTag,
} from '@univault/portal-ui';
import { Eye, EyeOff } from 'lucide-react';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { usePageTitle } from '../components/page-title.js';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useSearchParams } from 'react-router';
import { loginSchema, type LoginInput } from '../api/session.js';
import { usePortalAuth } from '../auth/auth-context.js';
import { safeReturnTo } from '../auth/return-to.js';
import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { loginErrorMessage } from '../lib/login-errors.js';

type FieldErrorKey = 'emailRequired' | 'emailInvalid' | 'passwordRequired' | 'passwordTooLong';
type FieldErrors = { email?: FieldErrorKey; password?: FieldErrorKey };

export interface LoginPageProps {
  title: string;
  subtitle: string;
  /** Icon and name of the portal, above the title. */
  tag: RoleTag;
  /** A link back to the portal's public front page, top left (already translated label). */
  homeLink?: { href: string; label: string };
  /** A panel beside the form on large screens (e.g. the portal's pitch); hidden on small ones. */
  aside?: ReactNode;
}

export function LoginPage({ title, subtitle, tag, homeLink, aside }: LoginPageProps) {
  const { t, i18n } = useTranslation();
  usePageTitle(title);
  const auth = usePortalAuth();
  const [searchParams] = useSearchParams();
  const returnTo = safeReturnTo(searchParams.get('returnTo'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const ids = { email: useId(), password: useId(), emailError: useId(), passwordError: useId() };

  const mutation = useMutation({
    mutationFn: (input: LoginInput) => auth.signIn(input),
    gcTime: 0,
  });

  // Signed in (now or already): go to the requested page, or the dashboard
  if (auth.status === 'signedIn') return <Navigate to={returnTo} replace />;
  if (auth.status === 'restoring') return <FullPageSpinner label={t('common.loading')} />;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mutation.isPending) return;
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if ((field === 'email' || field === 'password') && !errors[field]) {
          errors[field] = issue.message as FieldErrorKey;
        }
      }
      setFieldErrors(errors);
      (errors.email ? emailRef : passwordRef).current?.focus();
      return;
    }
    setFieldErrors({});
    mutation.mutate(parsed.data);
  };

  const error = mutation.isError ? loginErrorMessage(mutation.error, t, i18n.language) : null;
  const pending = mutation.isPending;
  const TagIcon = tag.icon;

  return (
    <div className="flex min-h-screen bg-bg">
      {aside ? (
        <aside
          data-testid="login-aside"
          className="hidden w-[44%] max-w-2xl shrink-0 bg-brand text-on-brand lg:flex"
        >
          {aside}
        </aside>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={cn('flex items-center p-4', homeLink ? 'justify-between' : 'justify-end')}>
          {homeLink ? (
            <Link
              to={homeLink.href}
              className="inline-flex min-h-10 items-center gap-2 rounded-md px-2 text-label text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <span aria-hidden="true">←</span>
              {homeLink.label}
            </Link>
          ) : null}
          <LanguageSwitcher />
        </div>
        <main className="flex flex-1 items-start justify-center px-4 pb-16 pt-4 sm:items-center">
          <Card className="w-full max-w-md">
            <CardHeader>
              <div className="mb-2 flex items-center gap-2 text-accent-text">
                <TagIcon className="h-6 w-6" aria-hidden="true" />
                <span className="font-semibold">{tag.label}</span>
              </div>
              <CardTitle>
                <span className="text-h1">{title}</span>
              </CardTitle>
              <CardDescription>{subtitle}</CardDescription>
            </CardHeader>
            <CardContent>
              {auth.notice === 'sessionExpired' && !error ? (
                <Alert role="status" className="mb-4">
                  {t('session.expired')}
                </Alert>
              ) : null}
              {error ? (
                <Alert role="alert" variant="destructive" className="mb-4">
                  <p>{error.message}</p>
                  {error.reference ? (
                    <p className="mt-1 font-mono text-caption">{error.reference}</p>
                  ) : null}
                </Alert>
              ) : null}
              <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.email}>{t('login.email')}</Label>
                  <Input
                    ref={emailRef}
                    id={ids.email}
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    aria-invalid={fieldErrors.email ? true : undefined}
                    aria-describedby={fieldErrors.email ? ids.emailError : undefined}
                  />
                  {fieldErrors.email ? (
                    <p id={ids.emailError} className="text-body-sm text-status-revoked">
                      {t(`login.fieldErrors.${fieldErrors.email}`)}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.password}>{t('login.password')}</Label>
                  <div className="relative">
                    <Input
                      ref={passwordRef}
                      id={ids.password}
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      className="pr-11"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      aria-invalid={fieldErrors.password ? true : undefined}
                      aria-describedby={fieldErrors.password ? ids.passwordError : undefined}
                    />
                    <Button
                      variant="text"
                      size="icon"
                      className="absolute right-0 top-0"
                      aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                      aria-pressed={showPassword}
                      aria-controls={ids.password}
                      onClick={() => setShowPassword((shown) => !shown)}
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                  {fieldErrors.password ? (
                    <p id={ids.passwordError} className="text-body-sm text-status-revoked">
                      {t(`login.fieldErrors.${fieldErrors.password}`)}
                    </p>
                  ) : null}
                </div>
                <Button type="submit" disabled={pending} aria-busy={pending}>
                  {pending ? t('login.submitting') : t('login.submit')}
                </Button>
              </form>
            </CardContent>
          </Card>
        </main>
      </div>
    </div>
  );
}
