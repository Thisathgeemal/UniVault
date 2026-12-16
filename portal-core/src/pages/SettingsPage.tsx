/**
 * Profile and settings (/settings, everyone signed in): who is signed in (from the session; nothing is
 * fetched) and the language preference, which applies at once and is remembered in this browser and, where the
 * portal keeps it there (Decision 094), in the staff profile (PortalProvider saves it; the result is announced here).
 */
import { Alert, Avatar, Card, CardContent, CardHeader, CardTitle, cn } from '@univault/portal-ui';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { usePortalAuth } from '../auth/auth-context.js';
import { PageHeader } from '../components/PageHeader.js';
import { isLanguage, SUPPORTED_LANGUAGES } from '../i18n/index.js';

export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const { user, config, languageSave } = usePortalAuth();
  const hintId = useId();
  if (!user) return null; // the protected layout only renders pages for a signed-in user

  const current = i18n.resolvedLanguage ?? i18n.language;
  const organisation = config.organisationName(user);
  const rows: [string, string][] = [
    [t('settings.profile.name'), user.displayName],
    [t('settings.profile.email'), user.email],
    [t('settings.profile.role'), t(`roles.${user.role}`)],
    [t('settings.profile.organisation'), organisation],
  ];

  return (
    <>
      <PageHeader title={t('nav.settings')} description={t('settings.description')} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card>
          <div className="flex items-center gap-4 rounded-t-md bg-brand px-6 py-6">
            <Avatar
              name={user.displayName}
              className="h-14 w-14 bg-accent text-h3 text-on-accent"
            />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-h3 text-on-brand">{user.displayName}</span>
              <span className="truncate text-body-sm text-on-brand-muted">{organisation}</span>
            </div>
          </div>
          <CardHeader className="pb-2">
            <CardTitle>{t('settings.profile.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="divide-y divide-border">
              {rows.map(([label, value]) => (
                <div key={label} className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0">
                  <dt className="text-body-sm text-text-muted">{label}</dt>
                  <dd className="break-words font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('settings.preferences.title')}</CardTitle>
          </CardHeader>
          <CardContent>
            <fieldset aria-describedby={hintId}>
              <legend className="text-label text-text">{t('settings.preferences.language')}</legend>
              <p id={hintId} className="mb-3 text-body-sm text-text-muted">
                {config.languagePreference
                  ? t('settings.preferences.languageHintProfile')
                  : t('settings.preferences.languageHint')}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {SUPPORTED_LANGUAGES.map((language) => {
                  const checked = current === language;
                  return (
                    <label
                      key={language}
                      lang={language}
                      className={cn(
                        'flex min-h-14 cursor-pointer items-center gap-3 rounded-md border-2 px-4 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus-ring has-[:focus-visible]:ring-offset-2',
                        checked
                          ? 'border-accent bg-brand-soft'
                          : 'border-border bg-surface hover:bg-surface-sunken',
                      )}
                    >
                      <input
                        type="radio"
                        name="language"
                        value={language}
                        checked={checked}
                        onChange={(event) => {
                          if (isLanguage(event.target.value)) {
                            void i18n.changeLanguage(event.target.value);
                          }
                        }}
                        className="h-4 w-4 accent-accent focus-visible:outline-none"
                      />
                      <span className="text-body font-medium">{t(`language.${language}`)}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <div role="status" className="mt-3 text-body-sm text-text-muted">
              {languageSave === 'saved' ? t('settings.preferences.saved') : null}
            </div>
            {languageSave === 'failed' ? (
              <Alert variant="destructive" role="alert" className="mt-3">
                {t('settings.preferences.saveFailed')}
              </Alert>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
