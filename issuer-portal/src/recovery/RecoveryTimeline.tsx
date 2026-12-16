/**
 * A recovery case's timeline (GET /recovery-cases/:id/events, append-only audit): what happened, who did it and when,
 * oldest first. Corrections show the field NAMES only (the audit never has a value).
 */
import { useQuery } from '@tanstack/react-query';
import { Alert, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@univault/portal-ui';
import { apiErrorMessage, formatColomboDateTime } from '@univault/portal-core';
import { useTranslation } from 'react-i18next';
import { fetchRecoveryEvents, recoveryEventsQueryKey } from '../api/recovery-cases.js';
import { shortId } from '../credentials/list-params.js';
import { fieldLabel } from '../holders/validation.js';
import { useAuth } from '../portal.js';

export function RecoveryTimeline({ caseId }: { caseId: string }) {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const query = useQuery({
    queryKey: recoveryEventsQueryKey(caseId),
    queryFn: ({ signal }) => fetchRecoveryEvents(api, caseId, signal),
    enabled: user !== null,
  });
  const exists = (key: string) => i18n.exists(key);
  const label = (name: string) =>
    exists(`holders.fields.${name}.label`) ? fieldLabel(t, name) : name;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('recovery.timeline.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : query.isError ? (
          <Alert variant="destructive" data-testid="recovery-timeline-error">
            {apiErrorMessage(query.error, t).message}
          </Alert>
        ) : (
          <ol className="flex flex-col gap-3" data-testid="recovery-timeline">
            {query.data.map((event, index) => {
              const count = event.itemCount ?? event.credentialIds.length;
              return (
                <li
                  key={`${index}-${event.eventType}`}
                  className="flex flex-col gap-0.5 border-l-2 border-border pl-3"
                >
                  <span className="font-medium text-text">
                    {t(`recovery.timeline.events.${event.eventType}`, { count })}
                  </span>
                  {event.eventType === 'details_corrected' ? (
                    <span className="text-body-sm text-text">
                      {t('recovery.timeline.correctedFields', {
                        id: shortId(event.credentialIds[0] ?? ''),
                        fields: event.changedFields.map(label).join(', '),
                      })}
                    </span>
                  ) : null}
                  <span className="text-body-sm text-text-muted">
                    {event.staff
                      ? t('recovery.detail.byAt', {
                          name: event.staff.displayName,
                          at:
                            formatColomboDateTime(event.createdAt, i18n.language) ??
                            event.createdAt,
                        })
                      : (formatColomboDateTime(event.createdAt, i18n.language) ?? event.createdAt)}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
