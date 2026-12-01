/** The profile for officers: every field, read-only, with the preview. */
import { Card, CardContent } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { PROFILE_FIELDS, type VerifierProfile } from '../api/profile.js';
import { formOf } from './form-model.js';
import { IdentityPreview } from './IdentityPreview.js';

export function ProfileDetails({ profile }: { profile: VerifierProfile }) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <p className="text-body-sm text-text-muted">{t('profile.readOnly')}</p>
          <dl className="flex flex-col gap-4">
            {PROFILE_FIELDS.map((field) => (
              <div key={field}>
                <dt className="text-caption text-text-muted">{t(`profile.fields.${field}`)}</dt>
                <dd className="break-words">
                  {profile[field] ?? (
                    <span className="text-text-muted">{t('profile.notProvided')}</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <IdentityPreview
        form={formOf(profile)}
        verified={profile.verificationStatus === 'verified'}
      />
    </div>
  );
}
