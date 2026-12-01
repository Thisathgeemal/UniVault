/** Request templates (/templates): a card per built-in template; administrators enable them (Decision 040). */
import { useQuery } from '@tanstack/react-query';
import { PageHeader, QueryProblem } from '@univault/portal-core';
import { Alert, FullPageSpinner } from '@univault/portal-ui';
import { useTranslation } from 'react-i18next';
import { fetchTemplates, TEMPLATES_QUERY_KEY } from '../api/templates.js';
import { useAuth } from '../portal.js';
import { TemplateCard } from '../templates/TemplateCard.js';

export function TemplatesPage() {
  const { t } = useTranslation();
  const { api, user } = useAuth();
  const queryKey = [...TEMPLATES_QUERY_KEY, user?.organisation.id];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchTemplates(api, signal),
    enabled: user !== null,
  });
  const admin = user?.role === 'admin';
  return (
    <>
      <PageHeader title={t('nav.requestTemplates')} description={t('templates.description')} />
      {query.isError ? (
        <QueryProblem
          title={t('templates.loadFailed')}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : query.data ? (
        <div className="flex flex-col gap-6">
          {admin ? null : <Alert role="note">{t('templates.readOnly')}</Alert>}
          <ul className="grid gap-6 xl:grid-cols-2" aria-label={t('nav.requestTemplates')}>
            {query.data.map((template) => (
              <li key={template.id}>
                <TemplateCard template={template} queryKey={queryKey} canChange={admin} />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <FullPageSpinner label={t('templates.loading')} />
      )}
    </>
  );
}
