import { cn } from '@univault/portal-ui';
import { ChevronDown, Globe } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { isLanguage, SUPPORTED_LANGUAGES } from '../i18n/index.js';

/**
 * English / සිංහල selector, drawn as a pill like the pages' Log in button: a globe, the language and
 * a chevron around a native <select> (keyboard and screen readers as usual). `onBrand` = outlined
 * in on-brand-muted on navy (on-brand text, the on-brand focus ring); otherwise outlined on surface.
 */
export function LanguageSwitcher({
  className,
  onBrand = false,
}: {
  className?: string;
  onBrand?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  return (
    <div className={cn('relative w-fit', className)}>
      <label htmlFor={id} className="sr-only">
        {t('language.label')}
      </label>
      <Globe
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2',
          onBrand ? 'text-on-brand' : 'text-text-muted',
        )}
      />
      <select
        id={id}
        value={i18n.resolvedLanguage ?? i18n.language}
        onChange={(event) => {
          if (isLanguage(event.target.value)) void i18n.changeLanguage(event.target.value);
        }}
        className={cn(
          'min-h-10 cursor-pointer appearance-none rounded-pill border pl-9 pr-9 text-label font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2',
          onBrand
            ? 'border-on-brand-muted bg-transparent text-on-brand hover:bg-brand-hover focus-visible:ring-focus-ring-on-brand'
            : 'border-border-strong bg-surface text-text hover:bg-surface-sunken focus-visible:ring-focus-ring',
        )}
      >
        {SUPPORTED_LANGUAGES.map((language) => (
          <option key={language} value={language} lang={language} className="bg-surface text-text">
            {t(`language.${language}`)}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2',
          onBrand ? 'text-on-brand' : 'text-text-muted',
        )}
      />
    </div>
  );
}
