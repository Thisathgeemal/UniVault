/** Organisation profile (/profile): the verifier profile from the API, read-only. */
import { useQuery } from '@tanstack/react-query';
import { formatColomboDateTime, PageHeader, QueryProblem } from '@univault/portal-core';
import { Alert, Card, CardContent, FullPageSpinner } from '@univault/portal-ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchProfile, PROFILE_QUERY_KEY, type VerifierProfile } from '../api/profile.js';
import { useAuth } from '../portal.js';

export function ProfilePage() {
  const { t } = useTranslation();
  const { api, user } = useAuth();
  const query = useQuery({
    queryKey: [...PROFILE_QUERY_KEY, user?.organisation.id],
    queryFn: ({ signal }) => fetchProfile(api, signal),
    enabled: user !== null,
  });
  return (
    <>
      <PageHeader title={t('nav.profile')} />
      {query.isError ? (
        <QueryProblem
          title={t('profile.loadFailed')}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : query.data ? (
        <Profile profile={query.data} />
      ) : (
        <FullPageSpinner label={t('profile.loading')} />
      )}
    </>
  );
}

function Profile({ profile }: { profile: VerifierProfile }) {
  const { t, i18n } = useTranslation();
  const notProvided = <span className="text-text-muted">{t('profile.notProvided')}</span>;
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Alert role="note">{t('profile.note')}</Alert>
      <Card>
        <CardContent className="pt-6">
          <dl className="flex flex-col gap-4">
            <Item label={t('profile.displayName')}>
              <span className="text-h3">{profile.displayName}</span>
            </Item>
            <Item label={t('profile.website')}>
              {profile.website ? (
                <a
                  href={profile.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all rounded-sm text-accent-text underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {profile.host} <span className="sr-only">{t('profile.newTab')}</span>
                </a>
              ) : (
                notProvided
              )}
            </Item>
            <Item label={t('profile.description')}>{profile.description ?? notProvided}</Item>
          </dl>
        </CardContent>
      </Card>
      <dl className="flex flex-col gap-2 text-body-sm text-text-muted">
        <Item label={t('profile.organisation')}>{profile.organisation.name}</Item>
        <Item label={t('profile.updatedAt')}>
          {profile.updatedAt ? (
            <time dateTime={profile.updatedAt}>
              {formatColomboDateTime(profile.updatedAt, i18n.language) ?? profile.updatedAt}
            </time>
          ) : (
            t('profile.neverChanged')
          )}
        </Item>
      </dl>
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-caption text-text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
