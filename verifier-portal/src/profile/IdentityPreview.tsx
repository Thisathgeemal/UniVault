/**
 * "How holders will see you": the wallet's VerifierIdentityCard (wallet/src/components), drawn with the portal's
 * tokens: the brand-soft disclosure panel, name in English or Sinhala, legal name (when it differs), host, verification,
 * privacy link. Not the profile's purpose: the wallet does not show it (Decision 046; holders see the template's purpose).
 */
import { FilterTabs } from '@univault/portal-ui';
import { CircleAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hostOf, type ProfileForm } from './form-model.js';

export function IdentityPreview({ form, verified }: { form: ProfileForm; verified: boolean }) {
  const { t } = useTranslation();
  const [language, setLanguage] = useState<'en' | 'si'>('en');
  const english = form.displayName.trim();
  const name = (language === 'si' && form.displayNameSi.trim()) || english;
  const legalName = form.legalName.trim();
  const host = hostOf(form.website);
  return (
    <section aria-labelledby="identity-preview" className="flex flex-col gap-3">
      <h2 id="identity-preview" className="text-h2">
        {t('profile.preview.title')}
      </h2>
      <FilterTabs
        label={t('profile.preview.language')}
        tabs={[
          { id: 'en', label: t('profile.preview.en') },
          { id: 'si', label: t('profile.preview.si') },
        ]}
        selected={language}
        onSelect={(id) => setLanguage(id === 'si' ? 'si' : 'en')}
      />
      <div
        data-testid="identity-preview-card"
        className="flex flex-col gap-2 rounded-md border border-border bg-brand-soft p-4"
      >
        <p className="break-words text-h3 text-text" lang={name === english ? 'en' : 'si'}>
          {name || t('profile.preview.noName')}
        </p>
        {legalName && legalName !== name ? (
          <p className="break-words text-body-sm text-text-muted">
            {t('profile.preview.legalName', { name: legalName })}
          </p>
        ) : null}
        <p className="break-all text-body-sm text-text-muted">
          {host ?? t('profile.preview.noWebsite')}
        </p>
        {verified ? (
          <p className="inline-flex items-center gap-1.5 text-label text-accent-text-on-soft">
            <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0" />
            {t('profile.preview.verified')}
          </p>
        ) : (
          <p className="inline-flex items-start gap-1.5 rounded-sm bg-status-expired-bg px-2 py-1 text-label text-status-expired-text">
            <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            {t('profile.preview.pending')}
          </p>
        )}
        {hostOf(form.privacyPolicyUrl) ? (
          <p className="text-body-sm text-accent-text-on-soft underline">
            {t('profile.preview.privacy')}
          </p>
        ) : null}
      </div>
      {language === 'si' && !form.displayNameSi.trim() ? (
        <p className="text-body-sm text-text-muted">{t('profile.preview.fallback')}</p>
      ) : null}
    </section>
  );
}
