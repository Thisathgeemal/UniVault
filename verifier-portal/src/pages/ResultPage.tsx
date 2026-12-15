/**
 * The result of a checked verification (/sessions/:sessionId/result, verifier-portal.md §6.6): a banner (Accepted or
 * Rejected, template, issuer, credential type, time, reference), the five checks in their fixed order with sub-checks,
 * and, for an accepted result only, the shared details with the template's labels.
 *
 * - Accepted ONLY when the backend says accepted AND every one of the five checks is there and passed (defence in
 *   depth); anything else is shown as Rejected, without a single claim.
 * - Reasons in words only through reason-texts.ts (the same words as the live screen and the history).
 * - Claims live in this page's memory: the query is dropped when the page goes (gcTime 0); never logged or stored.
 * - Back returns to the page "View result" was opened from (the history keeps its filters); else the live screen.
 * - The activity check (Decision 088) is a card BELOW the banner and the checks: advisory only. Nothing of the banner,
 *   the checks or the shared details reads `result.anomaly` (test/activity-check.test.tsx proves the page is the same for
 *   any anomaly payload).
 */
import { useQuery } from '@tanstack/react-query';
import { ApiError, formatColomboDateTime, PageHeader, QueryProblem } from '@univault/portal-core';
import {
  buttonVariants,
  cn,
  EmptyState,
  FullPageSpinner,
  STATUS_SET_CLASSES,
} from '@univault/portal-ui';
import { BadgeCheck, CircleCheck, CircleMinus, CircleX, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useParams } from 'react-router';
import { activityCheckOf } from '../anomaly/activity-check.js';
import { ActivityCheckCard } from '../anomaly/ActivityCheck.js';
import { zoneOffset } from '../api/history.js';
import {
  fetchResult,
  resultQueryKey,
  type CheckStatus,
  type ResultCheck,
  type StatusEvidence,
  type VerificationResult,
} from '../api/results.js';
import { shortReference } from '../api/sessions.js';
import { credentialTypeNames, fetchTemplates, TEMPLATES_QUERY_KEY } from '../api/templates.js';
import { useAuth } from '../portal.js';
import { reasonText, SUB_CHECKS, type CheckId } from '../verify/reason-texts.js';
import { isAccepted, orderedChecks } from '../verify/result-checks.js';
import { sessionPath } from '../verify/session-states.js';
import type { ResultOrigin } from '../verify/ViewResultButton.js';

const STATUS_ICON: Record<CheckStatus, LucideIcon> = {
  passed: CircleCheck,
  failed: CircleX,
  not_checked: CircleMinus,
};

const notFound = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 400);
const notFinished = (error: unknown) => error instanceof ApiError && error.status === 409;

export function ResultPage() {
  const { t } = useTranslation();
  const { api, user } = useAuth();
  const { sessionId = '' } = useParams();
  const location = useLocation();
  const origin = (location.state as ResultOrigin | null)?.from;
  const back = (
    <Link
      to={origin ? { pathname: origin.pathname, search: origin.search } : sessionPath(sessionId)}
      state={origin?.state}
      className={buttonVariants({ variant: 'secondary' })}
    >
      {t('result.back')}
    </Link>
  );
  const result = useQuery({
    queryKey: resultQueryKey(sessionId),
    queryFn: ({ signal }) => fetchResult(api, sessionId, signal),
    gcTime: 0, // the claims are not kept after the page
    retry: (count, error) => !notFound(error) && !notFinished(error) && count < 2,
  });
  const templates = useQuery({
    queryKey: [...TEMPLATES_QUERY_KEY, user?.organisation.id],
    queryFn: ({ signal }) => fetchTemplates(api, signal),
  });

  if (notFound(result.error)) {
    return (
      <>
        <PageHeader title={t('result.notFound.title')} />
        <EmptyState
          title={t('result.notFound.title')}
          description={t('result.notFound.description')}
          action={back}
        />
      </>
    );
  }
  if (notFinished(result.error)) {
    return (
      <>
        <PageHeader title={t('result.notFinished.title')} />
        <EmptyState
          title={t('result.notFinished.title')}
          description={t('result.notFinished.description')}
          action={
            <Link to={sessionPath(sessionId)} className={buttonVariants({ variant: 'primary' })}>
              {t('result.notFinished.live')}
            </Link>
          }
        />
      </>
    );
  }
  if (result.isError) {
    return (
      <>
        <PageHeader title={t('result.title')} />
        <QueryProblem
          title={t('result.loadFailed')}
          error={result.error}
          onRetry={() => void result.refetch()}
        />
        <div className="mt-4">{back}</div>
      </>
    );
  }
  if (!result.data) return <FullPageSpinner label={t('result.loading')} />;
  return (
    <Result
      result={result.data}
      back={back}
      typeNames={credentialTypeNames(templates.data ?? [])}
    />
  );
}

function Result({
  result,
  back,
  typeNames,
}: {
  result: VerificationResult;
  back: ReactNode;
  typeNames: ReturnType<typeof credentialTypeNames>;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'si' ? 'si' : 'en';
  const accepted = isAccepted(result);
  const checks = useMemo(() => orderedChecks(result.checks), [result.checks]);
  const failed = checks.filter((c) => c.status === 'failed');
  const banner = useRef<HTMLHeadingElement>(null);
  useEffect(() => banner.current?.focus(), []);
  const when = (iso: string) =>
    t('history.dateTime', {
      time: formatColomboDateTime(iso, language),
      offset: zoneOffset(new Date(iso)),
    });
  const set = accepted ? 'valid' : 'revoked';
  const Icon = accepted ? CircleCheck : CircleX;
  const reference = shortReference(result.sessionId);
  const type = result.credentialType
    ? (typeNames.get(result.credentialType)?.[language] ?? result.credentialType)
    : t('result.credentialTypeUnknown');

  return (
    <>
      <PageHeader title={t('result.title')} description={t('result.reference', { reference })} />
      <div className="flex max-w-3xl flex-col gap-6">
        <section
          data-result-banner={accepted ? 'accepted' : 'rejected'}
          data-status={set}
          aria-labelledby="result-banner"
          className={cn('flex flex-col gap-4 rounded-lg p-4 sm:p-6', STATUS_SET_CLASSES[set])}
        >
          <div className="flex items-start gap-3">
            <Icon aria-hidden="true" className="h-8 w-8 shrink-0" />
            <div className="flex flex-col gap-1">
              <h2
                id="result-banner"
                ref={banner}
                tabIndex={-1}
                className="text-h2 font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {accepted ? t('result.accepted') : t('result.rejected')}
              </h2>
              <p>{accepted ? t('result.acceptedMessage') : t('result.rejectedMessage')}</p>
            </div>
          </div>
          <dl className="grid gap-2 text-body-sm sm:grid-cols-[auto_1fr] sm:gap-x-6">
            <dt className="font-medium">{t('result.template')}</dt>
            <dd>
              {t('history.templateVersion', {
                name: result.template.name[language],
                version: result.template.version,
              })}
            </dd>
            <dt className="font-medium">{t('result.issuer')}</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <span>{result.issuer.name ?? t('result.issuerUnknown')}</span>
              {result.issuer.verified && result.issuer.name ? (
                <span className="inline-flex items-center gap-1 rounded-sm bg-surface px-2 py-0.5 text-caption text-text">
                  <BadgeCheck aria-hidden="true" className="h-4 w-4 text-accent" />
                  {t('result.issuerVerified')}
                </span>
              ) : null}
            </dd>
            <dt className="font-medium">{t('result.credentialType')}</dt>
            <dd>{type}</dd>
            <dt className="font-medium">{t('result.verifiedAt')}</dt>
            <dd>
              <time dateTime={result.verifiedAt}>{when(result.verifiedAt)}</time>
            </dd>
            <dt className="font-medium">{t('result.referenceLabel')}</dt>
            <dd className="font-mono">{reference}</dd>
          </dl>
        </section>

        {!accepted ? (
          <section aria-labelledby="result-what-failed" className="flex flex-col gap-2">
            <h2 id="result-what-failed" className="text-h3 font-semibold">
              {t('result.whatFailed')}
            </h2>
            <ul className="flex list-disc flex-col gap-1 pl-5" data-testid="what-failed">
              {failed.length > 0 ? (
                failed.map((check) => (
                  <li key={check.id}>
                    <span className="font-medium">
                      {t(`result.checks.names.${check.id as CheckId}`)}:
                    </span>{' '}
                    {reasonText(t, check.reasonCode)}
                  </li>
                ))
              ) : (
                <li>{reasonText(t, result.reasonCode)}</li>
              )}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="result-checks" className="flex flex-col gap-3">
          <h2 id="result-checks" className="text-h3 font-semibold">
            {t('result.checks.heading')}
          </h2>
          <ol aria-labelledby="result-checks" className="flex flex-col gap-3">
            {checks.map((check) => (
              <CheckItem
                key={check.id}
                check={check}
                {...(check.id === 'revocation_status'
                  ? {
                      evidence: (
                        <StatusEvidenceLines check={check} status={result.status} when={when} />
                      ),
                    }
                  : {})}
              />
            ))}
          </ol>
        </section>

        <ActivityCheckCard check={activityCheckOf(result.anomaly)} />

        <section aria-labelledby="result-attributes" className="flex flex-col gap-3">
          <h2 id="result-attributes" className="text-h3 font-semibold">
            {t('result.attributes.heading')}
          </h2>
          <Attributes result={result} accepted={accepted} language={language} when={when} />
        </section>

        <div className="flex flex-wrap gap-3">{back}</div>
      </div>
    </>
  );
}

/**
 * The revocation row's evidence (Decision 061): the status seen AT THE TIME of the verification, when and where it was
 * checked, the limit applied and, for a stale status, its age. A later revocation does not change a past result.
 */
function StatusEvidenceLines({
  check,
  status,
  when,
}: {
  check: ResultCheck;
  status: StatusEvidence | null;
  when: (iso: string) => string;
}) {
  const { t } = useTranslation();
  if (!status) {
    // not checked (no issuer to ask): nothing to say; checked but older than the evidence: say so
    return check.status === 'not_checked' ? null : (
      <p className="text-body-sm text-text-muted" data-status-evidence="none">
        {t('result.statusEvidence.notRecorded')}
      </p>
    );
  }
  return (
    <div
      className="flex flex-col gap-0.5 border-t border-border pt-2 text-body-sm"
      data-status-evidence={status.result}
    >
      <p className="font-medium">{t('result.statusEvidence.heading')}</p>
      <p>
        {t('result.statusEvidence.result', {
          result: t(`result.statusEvidence.results.${status.result}`),
        })}
      </p>
      {status.checkedAt && status.source ? (
        <p>
          <time dateTime={status.checkedAt}>
            {t('result.statusEvidence.checkedAt', {
              time: when(status.checkedAt),
              source: t(`result.statusEvidence.sources.${status.source}`),
            })}
          </time>
        </p>
      ) : (
        <p>{t('result.statusEvidence.noLookup')}</p>
      )}
      {status.result === 'stale' && status.ageSeconds !== null ? (
        <p data-status-age={status.ageSeconds}>
          {t('result.statusEvidence.age', { seconds: status.ageSeconds })}
        </p>
      ) : null}
      <p data-status-limit={status.maxAgeSeconds}>
        {t('result.statusEvidence.limit', { seconds: status.maxAgeSeconds })}
      </p>
      <p className="text-text-muted">{t('result.statusEvidence.unchanged')}</p>
    </div>
  );
}

function CheckItem({ check, evidence }: { check: ResultCheck; evidence?: ReactNode }) {
  const { t } = useTranslation();
  const id = check.id as CheckId;
  const Icon = STATUS_ICON[check.status];
  const name = t(`result.checks.names.${id}`);
  const reason =
    check.status === 'passed'
      ? t(`result.checks.passed.${id}`)
      : check.status === 'failed'
        ? reasonText(t, check.reasonCode)
        : t('result.checks.notChecked');
  const subChecks = (SUB_CHECKS[id] as readonly string[]).map(
    (sub) =>
      check.subChecks.find((s) => s.id === sub) ?? {
        id: sub,
        status: 'not_checked' as const,
        reasonCode: null,
      },
  );
  return (
    <li
      data-check={id}
      data-check-status={check.status}
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex items-start gap-3">
        <Icon
          aria-hidden="true"
          // icon + words; no status colours outside the banner (design-system.md)
          className={cn(
            'mt-0.5 h-5 w-5 shrink-0',
            check.status === 'not_checked' ? 'text-text-muted' : 'text-text',
          )}
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="font-medium">
            {name}: <span>{t(`result.checks.status.${check.status}`)}</span>
          </p>
          <p className="text-body-sm">{reason}</p>
        </div>
      </div>
      {evidence}
      <details className="text-body-sm">
        <summary className="cursor-pointer text-accent-text-on-soft">
          {t('result.checks.details', { check: name })}
        </summary>
        <ul className="mt-2 flex flex-col gap-1 pl-4">
          {subChecks.map((sub) => (
            <li key={sub.id} data-sub-check={sub.id}>
              {t(`result.checks.sub.${sub.id}` as never)}: {t(`result.checks.status.${sub.status}`)}
              {sub.status === 'failed' ? ` – ${reasonText(t, sub.reasonCode)}` : null}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

function Attributes({
  result,
  accepted,
  language,
  when,
}: {
  result: VerificationResult;
  accepted: boolean;
  language: 'en' | 'si';
  when: (iso: string) => string;
}) {
  const { t } = useTranslation();
  if (!accepted) return <p>{t('result.attributes.rejected')}</p>;
  if (result.disclosuresExpired) return <p>{t('result.attributes.expired')}</p>;
  const claims = result.disclosedClaims;
  if (!claims || result.disclosuresUnavailable) return <p>{t('result.attributes.unavailable')}</p>;
  const show = (value: unknown): string =>
    typeof value === 'boolean'
      ? t(value ? 'result.attributes.yes' : 'result.attributes.no')
      : typeof value === 'string' || typeof value === 'number'
        ? String(value)
        : JSON.stringify(value);
  return (
    <>
      <div className="overflow-x-auto rounded-md">
        <table className="w-full text-left text-body-sm">
          <caption className="sr-only">{t('result.attributes.caption')}</caption>
          <thead className="bg-brand text-on-brand">
            <tr>
              <th scope="col" className="px-3 py-2 text-label font-semibold">
                {t('result.attributes.detail')}
              </th>
              <th scope="col" className="px-3 py-2 text-label font-semibold">
                {t('result.attributes.value')}
              </th>
            </tr>
          </thead>
          <tbody>
            {result.template.claims.map((claim) => (
              <tr key={claim.name} className="border-t border-border">
                <th scope="row" className="px-3 py-2 font-medium">
                  {claim.label[language]}
                </th>
                <td className="px-3 py-2 break-words">
                  {Object.hasOwn(claims, claim.name) ? (
                    show(claims[claim.name])
                  ) : (
                    <span className="text-text-muted">
                      {claim.required
                        ? t('result.attributes.unavailable')
                        : t('result.attributes.notShared')}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.retentionExpiresAt ? (
        <p className="text-body-sm text-text-muted">
          {t('result.attributes.retention', { date: when(result.retentionExpiresAt) })}
        </p>
      ) : null}
    </>
  );
}
