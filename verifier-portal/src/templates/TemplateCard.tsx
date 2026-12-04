/** One built-in template: what it asks for and why, the DCQL query, and whether the organisation uses it. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage, formatColomboDateTime, formatList } from '@univault/portal-core';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  CopyButton,
  useToast,
} from '@univault/portal-ui';
import { Asterisk, CircleDashed } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { setTemplateEnabled, type RequestTemplate, type TemplateText } from '../api/templates.js';
import { useAuth } from '../portal.js';

const SUMMARY =
  'cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring';

export function TemplateCard({
  template,
  queryKey,
  canChange,
}: {
  template: RequestTemplate;
  queryKey: readonly unknown[];
  canChange: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const titleId = useId();
  const text = (value: TemplateText) => (i18n.language === 'si' ? value.si : value.en);
  const name = text(template.name);
  const { enabled } = template;

  const change = useMutation({
    mutationFn: (to: boolean) => setTemplateEnabled(api, template.id, to),
    onSuccess: (saved) => {
      queryClient.setQueryData<RequestTemplate[]>(queryKey, (list) =>
        list?.map((other) => (other.id === saved.id ? saved : other)),
      );
      toast.show({
        message: t(saved.enabled ? 'templates.enabledToast' : 'templates.disabledToast', { name }),
        tone: 'success',
      });
    },
    // whether it was saved is not known: ask
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });
  const problem = change.isError ? apiErrorMessage(change.error, t) : null;
  const dcql = JSON.stringify(template.dcql, null, 2);

  return (
    <Card className={cn('h-full', enabled ? '' : 'bg-surface-sunken')}>
      <section aria-labelledby={titleId} data-enabled={enabled}>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle id={titleId}>{name}</CardTitle>
            <Badge variant={enabled ? 'default' : 'outline'}>
              {t(enabled ? 'templates.enabled' : 'templates.notEnabled')}
            </Badge>
          </div>
          <p className="text-text-muted">{text(template.purpose)}</p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {canChange ? (
            <label className="flex min-h-10 items-center gap-2 text-label">
              <input
                type="checkbox"
                role="switch"
                className="h-4 w-4 accent-accent"
                checked={change.isPending ? change.variables : enabled}
                disabled={change.isPending}
                onChange={(event) => change.mutate(event.target.checked)}
              />
              {t('templates.toggle')}
            </label>
          ) : null}
          {problem ? (
            <Alert variant="destructive" role="alert">
              <p>{t('templates.changeFailed')}</p>
              <p>{problem.message}</p>
              {problem.reference ? (
                <p className="font-mono text-caption">{problem.reference}</p>
              ) : null}
            </Alert>
          ) : null}
          {template.history.length > 0 ? (
            <ol
              className="flex flex-col gap-1 text-body-sm text-text-muted"
              aria-label={t('templates.historyOf', { name })}
            >
              {template.history.map((entry, index) => (
                <li key={`${entry.at}-${index}`} className="border-l-2 border-border pl-3">
                  {t(entry.enabled ? 'templates.enabled' : 'templates.disabled')}
                  {' · '}
                  {entry.staffName ?? t('templates.setUp')}
                  {' · '}
                  <time dateTime={entry.at}>
                    {formatColomboDateTime(entry.at, i18n.language) ?? entry.at}
                  </time>
                </li>
              ))}
            </ol>
          ) : null}
          <dl className="flex flex-col gap-3">
            <div>
              <dt className="text-caption text-text-muted">{t('templates.credentialTypes')}</dt>
              <dd>
                {formatList(
                  template.credentialTypes.map((type) => text(type.name)),
                  i18n.language,
                )}
              </dd>
            </div>
            <div>
              <dt className="text-caption text-text-muted">{t('templates.acceptedIssuers')}</dt>
              <dd>
                {template.acceptedIssuers === 'any'
                  ? t('templates.anyIssuer')
                  : formatList(template.acceptedIssuers, i18n.language)}
              </dd>
            </div>
            {template.issuerLabel ? (
              <div>
                <dt className="text-caption text-text-muted">{text(template.issuerLabel)}</dt>
                <dd>{t('templates.fromIssuer')}</dd>
              </div>
            ) : null}
            {template.maxStatusAgeSeconds !== undefined ? (
              <div data-status-age-limit={template.maxStatusAgeSeconds}>
                <dt className="text-caption text-text-muted">{t('templates.statusAgeLimit')}</dt>
                <dd>
                  {t('templates.statusAgeLimitValue', { seconds: template.maxStatusAgeSeconds })}
                </dd>
              </div>
            ) : null}
          </dl>
          <div className="flex flex-col gap-2">
            <h3 className="text-h3">{t('templates.attributes')}</h3>
            <p className="text-body-sm text-text-muted">{t('templates.whyHint')}</p>
            <ul
              className="flex flex-col divide-y divide-border"
              aria-label={t('templates.attributesOf', { name })}
            >
              {template.attributes.map((attribute) => (
                <li key={attribute.path.join('.')} className="py-2">
                  <details>
                    <summary className={SUMMARY}>
                      <span className="mr-2">{text(attribute.label)}</span>
                      {/* icon + word, never colour alone (Decision 047: optional = the holder may leave it out) */}
                      <Badge
                        variant={attribute.required ? 'default' : 'outline'}
                        className="inline-flex items-center gap-1"
                      >
                        {attribute.required ? (
                          <Asterisk aria-hidden="true" className="size-3" data-icon="required" />
                        ) : (
                          <CircleDashed
                            aria-hidden="true"
                            className="size-3"
                            data-icon="optional"
                          />
                        )}
                        {t(attribute.required ? 'templates.required' : 'templates.optional')}
                      </Badge>
                    </summary>
                    <p className="pl-4 pt-1 text-body-sm text-text-muted">
                      {text(attribute.reason)}
                    </p>
                  </details>
                </li>
              ))}
            </ul>
          </div>
          <details>
            <summary className={cn(SUMMARY, 'text-label')}>{t('templates.technical')}</summary>
            <div className="flex flex-col gap-2 pt-2">
              <p className="text-body-sm text-text-muted">
                {t('templates.version', { id: template.id, version: template.version })}
              </p>
              <div className="flex items-start justify-between gap-2 rounded-md border border-border bg-surface p-3">
                <pre className="whitespace-pre-wrap break-all font-mono text-caption">{dcql}</pre>
                <CopyButton
                  value={dcql}
                  label={t('templates.copy')}
                  copiedLabel={t('templates.copied')}
                />
              </div>
            </div>
          </details>
        </CardContent>
      </section>
    </Card>
  );
}
