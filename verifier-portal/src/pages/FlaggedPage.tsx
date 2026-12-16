/**
 * Flagged activity (/flagged, Decision 089, verifier-portal.md §6.7): the verification events whose latest activity check
 * is suspicious, for a person to review. The backend applies the scope: an administrator sees the organisation's flags, an
 * officer only those of the verifications they started (the page says so). Filters live in the URL query; the data only
 * in the query cache (memory), never in storage.
 *
 * - A table (caption, a button per row to open it) from 640 px, cards below; Load more (keyset cursor).
 * - Each flag: time (+05:30), the event in words, template / credential type, score and threshold, what was unusual (the
 *   shared anomaly-reason-texts: holder-related reasons generic, never a number), the review state (NEUTRAL styles: the
 *   only status colour on the page is the amber "Unusual" in the detail panel).
 * - The detail panel (a Dialog): the same, the review (latest of N, by whom, when) and the Review form: a decision and a
 *   category from fixed lists (never free text); a link to the verification when there is a session.
 */
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, formatColomboDateTime, PageHeader, QueryProblem } from '@univault/portal-core';
import {
  Alert,
  Button,
  Card,
  CardContent,
  DataTable,
  Dialog,
  EmptyState,
  Input,
  Label,
  Select,
  Skeleton,
  type DataTableColumn,
} from '@univault/portal-ui';
import { CircleCheck, CircleDot, Flag, type LucideIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import {
  fetchFlagged,
  FLAGGED_EVENT_TYPES,
  FLAGGED_QUERY_ROOT,
  flaggedFiltersFrom,
  flaggedFiltersToParams,
  hasFlaggedFilters,
  NO_FLAGGED_FILTERS,
  REVIEW_CATEGORIES,
  REVIEW_DECISIONS,
  REVIEW_STATES,
  reviewFlagged,
  type FlaggedFilters,
  type FlaggedItem,
  type ReviewCategory,
  type ReviewDecision,
  type ReviewState,
} from '../api/flagged.js';
import { zoneOffset } from '../api/history.js';
import { ActivityBadge } from '../anomaly/ActivityCheck.js';
import { formatScore } from '../anomaly/activity-check.js';
import { anomalyReasonTexts } from '../anomaly/anomaly-reason-texts.js';
import { useAuth } from '../portal.js';
import { historyPath, resultPath } from '../verify/session-states.js';

/** The review states' look: neutral (never a status colour), each with its own icon. */
const REVIEW_LOOK: Record<ReviewState, { icon: LucideIcon; className: string }> = {
  new: { icon: CircleDot, className: 'border border-border bg-surface text-text' },
  reviewed_legitimate: { icon: CircleCheck, className: 'bg-surface-sunken text-text-muted' },
  reviewed_concern: { icon: Flag, className: 'bg-surface-sunken text-text' },
};

const KNOWN_TYPES: readonly string[] = [
  ...FLAGGED_EVENT_TYPES,
  'request_retrieved',
  'response_received',
  'declined',
  'expired',
  'cancelled',
];

export function ReviewStateBadge({ state }: { state: ReviewState }) {
  const { t } = useTranslation();
  const { icon: Icon, className } = REVIEW_LOOK[state];
  return (
    <span
      data-review-state={state}
      className={`inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-caption font-semibold ${className}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {t(`flagged.review.states.${state}`)}
    </span>
  );
}

export function FlaggedPage() {
  const { t, i18n } = useTranslation();
  const { api, user } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters = flaggedFiltersFrom(params);
  const isAdmin = user?.role === 'admin';
  const language = i18n.language === 'si' ? 'si' : 'en';
  // the opened flag as it was when opened (a review may take it out of a filtered list: the panel stays)
  const [selected, setSelected] = useState<FlaggedItem | null>(null);

  const setFilters = (next: FlaggedFilters) => setParams(flaggedFiltersToParams(next));
  const change = (changes: Partial<FlaggedFilters>) => setFilters({ ...filters, ...changes });

  const flagged = useInfiniteQuery({
    queryKey: [
      ...FLAGGED_QUERY_ROOT,
      'list',
      user?.organisation.id,
      user?.id,
      flaggedFiltersToParams(filters).toString(),
    ],
    queryFn: ({ pageParam, signal }) => fetchFlagged(api, filters, { cursor: pageParam, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = flagged.data?.pages.flatMap((page) => page.items) ?? [];

  const timeOf = (item: FlaggedItem) =>
    t('history.dateTime', {
      time: formatColomboDateTime(item.occurredAt, i18n.language),
      offset: zoneOffset(new Date(item.occurredAt)),
    });
  const typeOf = (item: FlaggedItem) =>
    KNOWN_TYPES.includes(item.type)
      ? t(`flagged.types.${item.type as 'session_created'}`)
      : t('flagged.types.other');
  const templateOf = (item: FlaggedItem) =>
    item.templateName
      ? t('history.templateVersion', {
          name: item.templateName[language],
          version: item.templateVersion,
        })
      : t('flagged.noTemplate');
  const scoreOf = (item: FlaggedItem) =>
    t('flagged.scoreAbove', {
      score: formatScore(item.score),
      threshold: formatScore(item.threshold),
    });
  const reasonsOf = (item: FlaggedItem) => anomalyReasonTexts(t, item.reasons);

  const columns: DataTableColumn<FlaggedItem>[] = [
    {
      id: 'time',
      header: t('flagged.columns.time'),
      cell: (item) => (
        <button
          type="button"
          className="text-left font-semibold text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          onClick={(event) => {
            event.stopPropagation();
            setSelected(item);
          }}
        >
          {timeOf(item)}
        </button>
      ),
    },
    { id: 'event', header: t('flagged.columns.event'), cell: typeOf },
    {
      id: 'template',
      header: t('flagged.columns.template'),
      cell: (item) => (
        <span className="flex flex-col">
          <span>{templateOf(item)}</span>
          {item.credentialType ? (
            <span className="text-caption text-text-muted">{item.credentialType}</span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'score',
      header: t('flagged.columns.score'),
      cell: (item) => <span className="tabular-nums">{scoreOf(item)}</span>,
    },
    {
      id: 'reasons',
      header: t('flagged.columns.reasons'),
      cell: (item) => <ReasonList reasons={reasonsOf(item)} />,
    },
    {
      id: 'review',
      header: t('flagged.columns.review'),
      cell: (item) => <ReviewStateBadge state={item.review.state} />,
    },
  ];

  return (
    <>
      <PageHeader title={t('nav.flaggedActivity')} description={t('flagged.description')} />
      <div className="flex max-w-6xl flex-col gap-6">
        <p className="text-body-sm text-text-muted" data-testid="flagged-scope">
          {isAdmin ? t('flagged.scope.admin') : t('flagged.scope.officer')}
        </p>
        <Filters
          filters={filters}
          onChange={change}
          onClear={() => setFilters(NO_FLAGGED_FILTERS)}
        />
        {flagged.isError ? (
          <QueryProblem
            title={t('flagged.loadFailed')}
            error={flagged.error}
            onRetry={() => void flagged.refetch()}
          />
        ) : !flagged.data ? (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              {t('flagged.loading')}
            </p>
            <div className="flex flex-col gap-2">
              {[0, 1, 2].map((n) => (
                <Skeleton key={n} className="h-16 w-full" />
              ))}
            </div>
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title={t('flagged.empty.title')}
            description={
              hasFlaggedFilters(filters)
                ? t('flagged.empty.filtered')
                : t('flagged.empty.description')
            }
            {...(hasFlaggedFilters(filters)
              ? {
                  action: (
                    <Button variant="secondary" onClick={() => setFilters(NO_FLAGGED_FILTERS)}>
                      {t('flagged.filters.clear')}
                    </Button>
                  ),
                }
              : {})}
          />
        ) : (
          <section aria-label={t('flagged.caption')} className="flex flex-col gap-3">
            <p
              className="text-body-sm text-text-muted"
              aria-live="polite"
              data-testid="flagged-count"
            >
              {t('flagged.shown', { count: items.length })}
            </p>
            <div className="hidden sm:block">
              <DataTable
                caption={t('flagged.caption')}
                columns={columns}
                rows={items}
                getRowId={(item) => item.id}
                onRowClick={setSelected}
              />
            </div>
            <ul className="flex flex-col gap-2 sm:hidden" aria-label={t('flagged.caption')}>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    data-flagged-card={item.id}
                    onClick={() => setSelected(item)}
                    className="flex w-full flex-col gap-1 rounded-lg border border-border bg-surface p-4 text-left hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{typeOf(item)}</span>
                      <ReviewStateBadge state={item.review.state} />
                    </span>
                    <span className="text-body-sm">{templateOf(item)}</span>
                    <span className="text-body-sm tabular-nums">{scoreOf(item)}</span>
                    <span className="text-body-sm text-text-muted">{timeOf(item)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {flagged.hasNextPage ? (
              <Button
                variant="secondary"
                className="self-start"
                disabled={flagged.isFetchingNextPage}
                onClick={() => void flagged.fetchNextPage()}
              >
                {flagged.isFetchingNextPage ? t('history.loadingMore') : t('history.loadMore')}
              </Button>
            ) : (
              <p className="text-body-sm text-text-muted">{t('flagged.end')}</p>
            )}
          </section>
        )}
      </div>
      {selected ? (
        <DetailPanel
          key={selected.id}
          item={selected}
          time={timeOf(selected)}
          type={typeOf(selected)}
          template={templateOf(selected)}
          score={scoreOf(selected)}
          reasons={reasonsOf(selected)}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}

function ReasonList({ reasons }: { reasons: string[] }) {
  const { t } = useTranslation();
  if (reasons.length === 0)
    return <span className="text-body-sm text-text-muted">{t('flagged.noReasons')}</span>;
  return (
    <ul className="flex list-disc flex-col gap-0.5 pl-4 text-body-sm" data-flagged-reasons>
      {reasons.map((reason) => (
        <li key={reason}>{reason}</li>
      ))}
    </ul>
  );
}

function Filters({
  filters,
  onChange,
  onClear,
}: {
  filters: FlaggedFilters;
  onChange: (changes: Partial<FlaggedFilters>) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6">
        <h2 className="text-h3 font-semibold">{t('flagged.filters.title')}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-from`}>{t('history.filters.from')}</Label>
            <Input
              id={`${id}-from`}
              type="date"
              value={filters.from}
              max={filters.to || undefined}
              onChange={(event) => onChange({ from: event.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-to`}>{t('history.filters.to')}</Label>
            <Input
              id={`${id}-to`}
              type="date"
              value={filters.to}
              min={filters.from || undefined}
              onChange={(event) => onChange({ to: event.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-type`}>{t('flagged.filters.type')}</Label>
            <Select
              id={`${id}-type`}
              value={filters.type}
              onChange={(event) => onChange({ type: event.target.value as FlaggedFilters['type'] })}
            >
              <option value="">{t('flagged.filters.anyType')}</option>
              {FLAGGED_EVENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`flagged.types.${type}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-review`}>{t('flagged.filters.review')}</Label>
            <Select
              id={`${id}-review`}
              value={filters.review}
              onChange={(event) =>
                onChange({ review: event.target.value as FlaggedFilters['review'] })
              }
            >
              <option value="">{t('flagged.filters.anyReview')}</option>
              {REVIEW_STATES.map((state) => (
                <option key={state} value={state}>
                  {t(`flagged.review.states.${state}`)}
                </option>
              ))}
            </Select>
          </div>
        </div>
        {hasFlaggedFilters(filters) ? (
          <Button variant="text" className="self-start" onClick={onClear}>
            {t('flagged.filters.clear')}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

function DetailPanel({
  item: opened,
  time,
  type,
  template,
  score,
  reasons,
  onClose,
}: {
  item: FlaggedItem;
  time: string;
  type: string;
  template: string;
  score: string;
  reasons: string[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const id = useId();
  const [decision, setDecision] = useState<ReviewDecision | ''>('');
  const [category, setCategory] = useState<ReviewCategory | ''>('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const review = useMutation({
    mutationFn: (body: { decision: ReviewDecision; category: ReviewCategory }) =>
      reviewFlagged(api, opened.id, body),
    onSuccess: async () => {
      setSaved(true);
      setDecision('');
      setCategory('');
      await queryClient.invalidateQueries({ queryKey: FLAGGED_QUERY_ROOT });
    },
    onError: (error: Error) =>
      setProblem(
        error instanceof ApiError && error.status === 404
          ? t('flagged.review.gone')
          : t('flagged.review.failed'),
      ),
  });
  const submit = () => {
    setSaved(false);
    if (!decision || !category) {
      setProblem(t('flagged.review.incomplete'));
      return;
    }
    setProblem(null);
    review.mutate({ decision, category });
  };
  // after a review: the backend's answer (the flag as now shown)
  const item = review.data ?? opened;
  const verificationLink =
    item.sessionId === null
      ? null
      : item.type === 'verified' || item.type === 'rejected'
        ? { to: resultPath(item.sessionId), label: t('flagged.detail.viewResult') }
        : { to: historyPath(item.sessionId), label: t('flagged.detail.viewVerification') };

  return (
    <Dialog
      open
      title={t('flagged.detail.title', { type })}
      description={time}
      onClose={onClose}
      busy={review.isPending}
      className="max-w-xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={review.isPending}>
            {t('flagged.detail.close')}
          </Button>
          <Button onClick={submit} disabled={review.isPending}>
            {review.isPending ? t('flagged.review.saving') : t('flagged.review.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-flagged-detail={item.id}>
        <div>
          {/* eslint-disable-next-line univault/no-literal-ui-string -- an anomaly label code; ActivityBadge words it */}
          <ActivityBadge label="suspicious" />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body-sm">
          <dt className="text-text-muted">{t('flagged.columns.template')}</dt>
          <dd>{template}</dd>
          {item.credentialType ? (
            <>
              <dt className="text-text-muted">{t('flagged.detail.credentialType')}</dt>
              <dd>{item.credentialType}</dd>
            </>
          ) : null}
          {item.reference ? (
            <>
              <dt className="text-text-muted">{t('history.columns.reference')}</dt>
              <dd className="font-mono">{item.reference.toUpperCase()}</dd>
            </>
          ) : null}
          <dt className="text-text-muted">{t('flagged.columns.score')}</dt>
          <dd className="tabular-nums">{score}</dd>
          <dt className="text-text-muted">{t('flagged.detail.model')}</dt>
          <dd>{item.modelVersion}</dd>
        </dl>
        <div className="flex flex-col gap-1">
          <h3 className="text-body-sm font-semibold">{t('activity.reasonsHeading')}</h3>
          <ReasonList reasons={reasons} />
        </div>
        <p className="text-body-sm text-text-muted">{t('flagged.detail.advisory')}</p>
        {verificationLink === null ? (
          <p className="text-body-sm text-text-muted">{t('flagged.detail.noSession')}</p>
        ) : (
          <Link
            to={verificationLink.to}
            className="self-start text-body-sm font-semibold text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {verificationLink.label}
          </Link>
        )}
        <div className="flex flex-col gap-1" data-flagged-review-current>
          <h3 className="text-body-sm font-semibold">{t('flagged.review.heading')}</h3>
          <div className="flex flex-wrap items-center gap-2">
            <ReviewStateBadge state={item.review.state} />
            {item.review.category ? (
              <span className="text-body-sm">
                {t(`flagged.review.categories.${item.review.category}`)}
              </span>
            ) : null}
          </div>
          {item.review.reviewedBy && item.review.reviewedAt ? (
            <p className="text-caption text-text-muted">
              {t('flagged.review.by', {
                name: item.review.reviewedBy,
                time: formatColomboDateTime(item.review.reviewedAt, i18n.language),
              })}
              {item.review.count > 1
                ? ` ${t('flagged.review.earlier', { count: item.review.count - 1 })}`
                : ''}
            </p>
          ) : null}
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-body-sm font-semibold">{t('flagged.review.decision')}</legend>
          {REVIEW_DECISIONS.map((value) => (
            <label key={value} className="flex min-h-10 items-center gap-2 text-body">
              <input
                type="radio"
                name={`${id}-decision`}
                className="h-4 w-4"
                value={value}
                checked={decision === value}
                onChange={() => {
                  setDecision(value);
                  // a category of the other decision does not go with this one
                  if (category && !REVIEW_CATEGORIES[value].includes(category)) setCategory('');
                }}
              />
              {t(`flagged.review.decisions.${value}`)}
            </label>
          ))}
        </fieldset>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-category`}>{t('flagged.review.category')}</Label>
          <Select
            id={`${id}-category`}
            value={category}
            disabled={!decision}
            onChange={(event) => setCategory(event.target.value as ReviewCategory)}
          >
            <option value="">{t('flagged.review.chooseCategory')}</option>
            {(decision ? REVIEW_CATEGORIES[decision] : []).map((value) => (
              <option key={value} value={value}>
                {t(`flagged.review.categories.${value}`)}
              </option>
            ))}
          </Select>
          <p className="text-caption text-text-muted">{t('flagged.review.noFreeText')}</p>
        </div>
        <div aria-live="polite">
          {problem ? (
            <Alert variant="destructive" role="alert">
              <p>{problem}</p>
            </Alert>
          ) : saved ? (
            <p className="text-body-sm text-text" data-flagged-saved>
              {t('flagged.review.saved')}
            </p>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
