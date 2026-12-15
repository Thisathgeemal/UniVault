import { LoginPage as PortalLoginPage } from '@univault/portal-core';
import { Check, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { EmploymentCard } from '../landing/Illustration.js';
import { PortalLogo } from '../landing/parts.js';

/**
 * Sign-in to this portal: the shared page with this portal's words, a link back to the front page
 * (/welcome) and, on large screens, the navy panel beside the form.
 */
export function LoginPage() {
  const { t } = useTranslation();
  return (
    <PortalLoginPage
      title={t('login.title')}
      subtitle={t('login.subtitle')}
      tag={{ icon: ShieldCheck, label: t('app.name') }}
      homeLink={{ href: '/welcome', label: t('login.home') }}
      aside={<LoginAside />}
    />
  );
}

function LoginAside() {
  const { t } = useTranslation();
  return (
    <div className="relative flex w-full flex-col overflow-hidden p-12">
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
      <div className="relative mt-16 flex flex-col gap-5">
        <h2 className="text-display text-on-brand">{t('login.aside.title')}</h2>
        <p className="text-body text-on-brand-muted">{t('login.aside.body')}</p>
        <ul className="flex flex-col gap-3">
          {(['signed', 'private', 'revoke'] as const).map((key) => (
            <li key={key} className="flex items-center gap-3 text-body-sm text-on-brand">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-pill bg-accent text-on-accent">
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              {t(`login.aside.points.${key}`)}
            </li>
          ))}
        </ul>
      </div>
      <div aria-hidden="true" className="relative mt-auto pt-12">
        <EmploymentCard className="landing-float rotate-2" />
      </div>
    </div>
  );
}
