import { PageHeader } from '@univault/portal-core';
import { ComingSoon } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';

/** A page that is planned but not built yet: what it will be for, and nothing that can be pressed. */
export function ComingSoonPage({
  page,
}: {
  page: 'newVerification' | 'verificationLog' | 'requestTemplates';
}) {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t(`nav.${page}`)} />
      <ComingSoon
        badge={t('comingSoon.badge')}
        title={t(`comingSoon.${page}.title`)}
        description={t(`comingSoon.${page}.description`)}
      />
    </>
  );
}
