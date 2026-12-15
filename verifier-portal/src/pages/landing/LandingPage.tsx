/**
 * The verifier platform's public front page (/welcome): what the portal is for, how it works and why it
 * is private, with Log in (/login) and Sign up (/get-started, the access request). A signed-out visit
 * to "/" lands here (PortalLayout `signedOutHome`); a signed-in visitor gets "Open dashboard" instead.
 * Navy and azure throughout; at most one azure button (the design rule): the calls to action here are
 * the inverse kind (white on navy). The header is fixed: the section links (How it works, Features,
 * Privacy) stay in reach while scrolling, and the logo goes back to the top; smooth scrolling only
 * without reduced motion (index.css).
 */
import { LanguageSwitcher, usePageTitle } from '@univault/portal-core';
import { cn } from '@univault/portal-ui';
import {
  ArrowDown,
  ArrowRight,
  BadgeCheck,
  Check,
  History,
  Languages,
  LayoutTemplate,
  ListChecks,
  LockKeyhole,
  QrCode,
  Radar,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { VerificationStack } from '../../landing/Illustration.js';
import { PortalLogo } from '../../landing/parts.js';
import { TINT_TILE, type Tint } from '../../landing/tints.js';
import { useAuth } from '../../portal.js';

/** The standards' own names (not translated: names, like the credential formats themselves). */
const STANDARDS = [
  { name: 'SD-JWT VC', key: 'sdJwt' },
  { name: 'OpenID4VP', key: 'presentation' },
  { name: 'DCQL', key: 'query' },
  { name: 'RS256 · ES256', key: 'signatures' },
] as const;

const STEPS: readonly { key: 'choose' | 'scan' | 'result'; icon: LucideIcon; tint: Tint }[] = [
  { key: 'choose', icon: LayoutTemplate, tint: 'indigo' },
  { key: 'scan', icon: QrCode, tint: 'brand' },
  { key: 'result', icon: BadgeCheck, tint: 'violet' },
];

const FEATURES: readonly {
  key: 'templates' | 'checks' | 'identity' | 'activity' | 'history' | 'languages';
  icon: LucideIcon;
  tint: Tint;
}[] = [
  { key: 'templates', icon: ListChecks, tint: 'indigo' },
  { key: 'checks', icon: ShieldCheck, tint: 'violet' },
  { key: 'identity', icon: BadgeCheck, tint: 'brand' },
  { key: 'activity', icon: Radar, tint: 'sky' },
  { key: 'history', icon: History, tint: 'indigo' },
  { key: 'languages', icon: Languages, tint: 'violet' },
];

/** White pill on navy (the "inverse" kind): the page's calls to action. */
const inverseButton =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-pill bg-on-brand px-6 text-label font-semibold text-brand transition-colors hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring-on-brand focus-visible:ring-offset-2 focus-visible:ring-offset-brand';
/** Outlined pill on navy. */
const outlineButton =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-pill border border-on-brand-muted px-6 text-label font-semibold text-on-brand transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring-on-brand';
const navLink =
  'rounded-md px-3 py-2 text-label text-on-brand-muted transition-colors hover:text-on-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring-on-brand';

export function LandingPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  usePageTitle(t('landing.title'));
  const year = new Date().getFullYear();

  return (
    <div id="top" className="landing-page relative min-h-screen bg-bg text-text">
      {/* fixed navigation: navy glass over every section */}
      <header className="fixed inset-x-0 top-0 z-30 border-b border-on-brand/10 bg-brand/90 text-on-brand shadow-sm backdrop-blur-md">
        <nav
          aria-label={t('landing.nav.label')}
          className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 lg:px-8"
        >
          <a
            href="#top"
            className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring-on-brand"
          >
            <PortalLogo label={t('app.shortName')} />
          </a>
          {/* below lg: a second row under the logo and buttons; wraps, never scrolls (no scroll bar) */}
          <ul className="order-last -mx-3 flex w-[calc(100%+1.5rem)] flex-wrap items-center gap-1 lg:order-none lg:mx-0 lg:ml-8 lg:w-auto">
            <li className="shrink-0">
              <a href="#how-it-works" className={navLink}>
                {t('landing.nav.howItWorks')}
              </a>
            </li>
            <li className="shrink-0">
              <a href="#features" className={navLink}>
                {t('landing.nav.features')}
              </a>
            </li>
            <li className="shrink-0">
              <a href="#privacy" className={navLink}>
                {t('landing.nav.privacy')}
              </a>
            </li>
          </ul>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <LanguageSwitcher onBrand className="hidden sm:block" />
            {user ? (
              <Link to="/" className={cn(inverseButton, 'min-h-10 px-4 sm:px-5')}>
                {t('landing.nav.dashboard')}
              </Link>
            ) : (
              <>
                <Link to="/login" className={cn(outlineButton, 'min-h-10 px-4 sm:px-5')}>
                  {t('landing.nav.login')}
                </Link>
                <Link to="/get-started" className={cn(inverseButton, 'min-h-10 px-4 sm:px-5')}>
                  {t('landing.nav.signUp')}
                </Link>
              </>
            )}
          </div>
        </nav>
      </header>

      <main id="main-content">
        {/* ── Hero and standards on navy ──────────────────────────────────────────── */}
        <div className="relative overflow-hidden bg-brand text-on-brand">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div className="absolute -right-40 -top-40 h-[34rem] w-[34rem] rounded-full bg-accent/25 blur-3xl" />
            <div className="absolute -bottom-48 -left-40 h-[30rem] w-[30rem] rounded-full bg-tint-violet/25 blur-3xl" />
          </div>
          <section
            aria-labelledby="hero-title"
            className="relative z-10 mx-auto grid max-w-6xl items-center gap-12 px-5 pb-16 pt-40 lg:grid-cols-[1.1fr_1fr] lg:px-8 lg:pb-24 lg:pt-36"
          >
            <div className="flex flex-col items-start gap-6">
              <span className="inline-flex items-center gap-2 rounded-pill border border-on-brand/20 bg-role-tag-bg px-3 py-1 text-caption font-semibold text-on-brand">
                <Sparkles className="h-4 w-4 text-accent-on-brand" aria-hidden="true" />
                {t('landing.hero.eyebrow')}
              </span>
              <h1
                id="hero-title"
                className="text-display font-semibold tracking-tight text-on-brand sm:text-5xl sm:leading-tight lg:text-6xl lg:leading-[1.1]"
              >
                {t('landing.hero.titleLead')}
                <span className="text-accent-on-brand">{t('landing.hero.titleHighlight')}</span>
              </h1>
              <p className="max-w-xl text-body text-on-brand-muted sm:text-lg sm:leading-8">
                {t('landing.hero.description')}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Link to="/get-started" className={inverseButton}>
                  {t('landing.hero.primary')}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link to="/login" className={outlineButton}>
                  {t('landing.hero.secondary')}
                </Link>
              </div>
            </div>
            <VerificationStack />
          </section>

          {/* the standards strip, still on navy */}
          <section
            aria-labelledby="standards-title"
            className="relative z-10 border-t border-on-brand/10"
          >
            <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-8 lg:flex-row lg:items-center lg:justify-between lg:px-8">
              <h2
                id="standards-title"
                className="text-caption font-semibold uppercase tracking-wide text-on-brand-muted"
              >
                {t('landing.standards.title')}
              </h2>
              <ul className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4">
                {STANDARDS.map(({ name, key }) => (
                  <li key={key} className="flex flex-col">
                    <span className="text-label font-semibold text-on-brand">{name}</span>
                    <span className="text-caption text-on-brand-muted">
                      {t(`landing.standards.${key}`)}
                    </span>
                  </li>
                ))}
              </ul>
              <a
                href="#how-it-works"
                className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-pill border border-on-brand/20 text-accent-on-brand transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring-on-brand lg:inline-flex"
                aria-label={t('landing.hero.scroll')}
              >
                <ArrowDown className="h-5 w-5" aria-hidden="true" />
              </a>
            </div>
          </section>
        </div>

        {/* ── How it works ─────────────────────────────────────────────────────────── */}
        <section
          id="how-it-works"
          aria-labelledby="steps-title"
          className="scroll-mt-28 lg:scroll-mt-20 py-20"
        >
          <div className="mx-auto max-w-6xl px-5 lg:px-8">
            <SectionHeading
              id="steps-title"
              title={t('landing.steps.title')}
              subtitle={t('landing.steps.subtitle')}
            />
            <ol className="mt-12 grid gap-6 md:grid-cols-3">
              {STEPS.map(({ key, icon: Icon, tint }, index) => (
                <li
                  key={key}
                  className="relative flex flex-col gap-4 rounded-lg border border-border bg-surface p-6 shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={cn(
                        'inline-flex h-12 w-12 items-center justify-center rounded-md',
                        TINT_TILE[tint],
                      )}
                    >
                      <Icon className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <span className="rounded-pill bg-brand px-3 py-1 text-caption font-semibold text-on-brand">
                      {t('landing.steps.step', { number: index + 1 })}
                    </span>
                  </div>
                  <h3 className="text-h3 text-text">{t(`landing.steps.${key}.title`)}</h3>
                  <p className="text-body-sm text-text-muted">{t(`landing.steps.${key}.body`)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── Features ─────────────────────────────────────────────────────────────── */}
        <section
          id="features"
          aria-labelledby="features-title"
          className="scroll-mt-28 lg:scroll-mt-20 border-y border-border bg-surface py-20"
        >
          <div className="mx-auto max-w-6xl px-5 lg:px-8">
            <SectionHeading
              id="features-title"
              title={t('landing.features.title')}
              subtitle={t('landing.features.subtitle')}
            />
            <ul className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ key, icon: Icon, tint }) => (
                <li
                  key={key}
                  className="flex gap-4 rounded-lg border border-border bg-bg p-6 transition-shadow hover:shadow-md"
                >
                  <span
                    className={cn(
                      'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md',
                      TINT_TILE[tint],
                    )}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className="flex flex-col gap-1">
                    <h3 className="text-h3 text-text">{t(`landing.features.${key}.title`)}</h3>
                    <p className="text-body-sm text-text-muted">
                      {t(`landing.features.${key}.body`)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── Privacy ──────────────────────────────────────────────────────────────── */}
        <section
          id="privacy"
          aria-labelledby="privacy-title"
          className="scroll-mt-28 lg:scroll-mt-20 py-20"
        >
          <div className="mx-auto max-w-6xl px-5 lg:px-8">
            <div className="relative overflow-hidden rounded-lg bg-brand p-8 text-on-brand sm:p-12">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-accent/30 blur-3xl"
              />
              <div className="relative grid items-center gap-10 lg:grid-cols-2">
                <div className="flex flex-col gap-4">
                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-md bg-accent text-on-accent">
                    <LockKeyhole className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <h2 id="privacy-title" className="text-h1 text-on-brand sm:text-display">
                    {t('landing.privacy.title')}
                  </h2>
                  <p className="text-body text-on-brand-muted">{t('landing.privacy.body')}</p>
                </div>
                <ul className="flex flex-col gap-3">
                  {(['minimal', 'encrypted', 'consent'] as const).map((key) => (
                    <li
                      key={key}
                      className="flex items-center gap-3 rounded-md bg-role-tag-bg px-4 py-4 text-label text-on-brand"
                    >
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-pill bg-on-brand text-brand">
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </span>
                      {t(`landing.privacy.points.${key}`)}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ── Call to action ───────────────────────────────────────────────────────── */}
        <section aria-labelledby="cta-title" className="pb-20">
          <div className="mx-auto max-w-6xl px-5 lg:px-8">
            <div className="flex flex-col items-start gap-6 rounded-lg bg-gradient-to-br from-accent to-tint-indigo p-8 text-on-accent sm:p-12 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex max-w-2xl flex-col gap-2">
                <h2 id="cta-title" className="text-h1 sm:text-display">
                  {t('landing.cta.title')}
                </h2>
                <p className="text-body">{t('landing.cta.body')}</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link
                  to="/get-started"
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-pill bg-on-accent px-6 text-label font-semibold text-accent-text transition-colors hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-on-accent focus-visible:ring-offset-2 focus-visible:ring-offset-accent"
                >
                  {t('landing.cta.primary')}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/login"
                  className="inline-flex min-h-12 items-center justify-center rounded-pill border border-on-accent px-6 text-label font-semibold text-on-accent transition-colors hover:bg-role-tag-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-on-accent"
                >
                  {t('landing.cta.secondary')}
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ── Footer ───────────────────────────────────────────────────────────────── */}
      <footer className="bg-brand text-on-brand-muted">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 sm:flex-row sm:items-center sm:justify-between lg:px-8">
          <div className="flex flex-col gap-3">
            <PortalLogo label={t('app.shortName')} />
            <p className="max-w-sm text-body-sm">{t('landing.footer.tagline')}</p>
          </div>
          <div className="flex flex-col gap-3 sm:items-end">
            <LanguageSwitcher onBrand />
            <p className="text-caption">{t('landing.footer.rights', { year })}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

function SectionHeading({ id, title, subtitle }: { id: string; title: string; subtitle: string }) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-3 text-center">
      <h2 id={id} className="text-h1 text-text sm:text-display">
        {title}
      </h2>
      <p className="text-body text-text-muted">{subtitle}</p>
    </div>
  );
}
