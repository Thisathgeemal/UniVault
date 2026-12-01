/** Organisation profile (/profile): editable for administrators, read-only for officers; keys and history. */
import { useQuery } from '@tanstack/react-query';
import { formatColomboDateTime, PageHeader, QueryProblem } from '@univault/portal-core';
import { FullPageSpinner } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { fetchProfile, PROFILE_QUERY_KEY, type VerifierProfile } from '../api/profile.js';
import { useAuth } from '../portal.js';
import { HistorySection } from '../profile/HistorySection.js';
import { KeysSection } from '../profile/KeysSection.js';
import { ProfileDetails } from '../profile/ProfileDetails.js';
import { ProfileFormCard } from '../profile/ProfileFormCard.js';

export function ProfilePage() {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const query = useQuery({
    queryKey: [...PROFILE_QUERY_KEY, user?.organisation.id],
    queryFn: ({ signal }) => fetchProfile(api, signal),
    enabled: user !== null,
    // a refetch must not change what the administrator is editing
    staleTime: Infinity,
  });
  const status = ({ verificationStatus, verifiedAt }: VerifierProfile) =>
    verificationStatus === 'verified'
      ? t('profile.verifiedAt', {
          time: formatColomboDateTime(verifiedAt ?? '', i18n.language) ?? '–',
        })
      : t('profile.unverified');
  return (
    <>
      <PageHeader
        title={t('nav.profile')}
        {...(query.data ? { description: status(query.data) } : {})}
      />
      {query.isError ? (
        <QueryProblem
          title={t('profile.loadFailed')}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : query.data ? (
        <div className="flex flex-col gap-6">
          {user?.role === 'admin' ? (
            <ProfileFormCard profile={query.data} />
          ) : (
            <ProfileDetails profile={query.data} />
          )}
          <KeysSection />
          <HistorySection />
        </div>
      ) : (
        <FullPageSpinner label={t('profile.loading')} />
      )}
    </>
  );
}
