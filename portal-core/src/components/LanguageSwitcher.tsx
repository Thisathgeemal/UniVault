import { LanguageSelect } from '@univault/portal-ui';
import { Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  hasPseudoLanguage,
  isLanguage,
  PSEUDO_LANGUAGE,
  SUPPORTED_LANGUAGES,
} from '../i18n/index.js';

/**
 * English / සිංහල selector (Decision 094): portal-ui's LanguageSelect (a native <select>: keyboard and screen readers
 * as usual) with a globe, as a pill like the pages' Log in button. `onBrand` = outlined in on-brand-muted on navy;
 * otherwise outlined on surface. Development builds also list the pseudo-locale (never saved). A change applies at
 * once; PortalProvider saves it to the staff profile where the portal keeps it there.
 */
export function LanguageSwitcher({
  className,
  onBrand = false,
}: {
  className?: string;
  onBrand?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const options = [
    ...SUPPORTED_LANGUAGES.map((language) => ({
      value: language,
      label: t(`language.${language}`),
    })),
    ...(hasPseudoLanguage() ? [{ value: PSEUDO_LANGUAGE, label: t('language.pseudo') }] : []),
  ];
  return (
    <LanguageSelect
      label={t('language.label')}
      value={i18n.resolvedLanguage ?? i18n.language}
      options={options}
      onChange={(value) => {
        if (isLanguage(value) || value === PSEUDO_LANGUAGE) void i18n.changeLanguage(value);
      }}
      icon={<Globe className="h-4 w-4" />}
      onBrand={onBrand}
      {...(className === undefined ? {} : { className })}
    />
  );
}
