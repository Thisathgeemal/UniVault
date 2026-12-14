/**
 * The activity check (Decision 088, verifier-portal.md §6.6.1): the advisory anomaly result of a verification, shown
 * BELOW the outcome and the checks, never in or above the banner.
 *
 * - normal: neutral (surface, check icon); suspicious: AMBER warning (the expired colours, as an unverified verifier,
 *   Decision 039), never the rejected red; not scored / not checked: grey (sunken surface, muted icon).
 * - Always icon + words (icons aria-hidden; the badge's word has an sr-only "Activity check:" before it: aria-label is not
 *   allowed on a plain span in ARIA 1.2); the card is a region labelled by its heading; the score as "Score 0.81 · flagged above 0.62"
 *   (two decimals, never a percentage), the model in small text; reasons through anomaly-reason-texts.ts only (holder
 *   reasons generic, never a number).
 * - `ActivityCheckCompact` (history detail) has only the label of the history list: no score, no reasons.
 * - `ActivityBadge` (history list): a small icon + word.
 * - `ActivityScore` (history list and Flagged activity, Decision 089): the score with two decimals in plain text (never a
 *   colour of its own) and a tooltip "Flagged above 0.62"; a dash without a score.
 */
import { cn, StatusBadge, Tooltip } from '@univault/portal-ui';
import { CircleCheck, CircleMinus, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { HistoryAnomalyLabel } from '../api/history.js';
import {
  formatScore,
  notScoredReasonKey,
  type ActivityCheck,
  type ActivityState,
} from './activity-check.js';
import { anomalyReasonTexts } from './anomaly-reason-texts.js';

type Tone = 'neutral' | 'warning' | 'muted';
const LOOK: Record<ActivityState, { icon: LucideIcon; tone: Tone }> = {
  normal: { icon: CircleCheck, tone: 'neutral' },
  suspicious: { icon: TriangleAlert, tone: 'warning' },
  not_scored: { icon: Info, tone: 'muted' },
  not_checked: { icon: CircleMinus, tone: 'muted' },
};
const TONE_CLASSES: Record<Tone, { card: string; icon: string }> = {
  neutral: { card: 'border-border bg-surface text-text', icon: 'text-text' },
  // an advisory warning: amber (status-expired), the same as other warnings; red is reserved for a rejection
  warning: {
    card: 'border-status-expired bg-status-expired-bg text-status-expired-text',
    icon: 'text-status-expired-text',
  },
  muted: { card: 'border-border bg-surface-sunken text-text', icon: 'text-text-muted' },
};

const TITLE: Record<ActivityState, string> = {
  normal: 'activity.normal.title',
  suspicious: 'activity.suspicious.title',
  not_scored: 'activity.notScored.title',
  not_checked: 'activity.notChecked.title',
};

/** The card's frame: a region labelled by its heading, the state's icon and title, then `children`. */
function Frame({
  state,
  compact,
  children,
}: {
  state: ActivityState;
  compact: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { icon: Icon, tone } = LOOK[state];
  const classes = TONE_CLASSES[tone];
  const title = t(TITLE[state] as never);
  return (
    <section
      aria-labelledby={`${id}-heading`}
      data-activity={state}
      data-tone={tone}
      data-compact={compact ? 'true' : undefined}
      className={cn('flex flex-col gap-2 rounded-lg border p-4', classes.card)}
    >
      <h2 id={`${id}-heading`} className="text-h3 font-semibold">
        {t('activity.heading')}
      </h2>
      <p className="flex items-start gap-2 font-semibold" data-activity-title>
        <Icon aria-hidden="true" className={cn('mt-0.5 h-5 w-5 shrink-0', classes.icon)} />
        <span>{title}</span>
      </p>
      {children}
      <Explainer />
    </section>
  );
}

function Explainer() {
  const { t } = useTranslation();
  return (
    <details className="text-body-sm" data-activity-explainer>
      <summary className="cursor-pointer text-accent-text-on-soft">
        {t('activity.explainer.summary')}
      </summary>
      <div className="mt-2 flex flex-col gap-1">
        <p>{t('activity.explainer.what')}</p>
        <p>{t('activity.explainer.advisory')}</p>
        <p>{t('activity.explainer.score')}</p>
      </div>
    </details>
  );
}

/** The result page's card: the state, the score and model, the reasons, or why there is none. */
export function ActivityCheckCard({ check }: { check: ActivityCheck }) {
  const { t } = useTranslation();
  if (check.state === 'not_checked')
    return (
      <Frame state="not_checked" compact={false}>
        <p className="text-body-sm">{t('activity.unaffected')}</p>
      </Frame>
    );
  if (check.state === 'not_scored')
    return (
      <Frame state="not_scored" compact={false}>
        <p className="text-body-sm" data-activity-reason={check.reason ?? 'none'}>
          {t('activity.notScored.reason', { reason: t(notScoredReasonKey(check.reason) as never) })}
        </p>
        <p className="text-body-sm">{t('activity.unaffected')}</p>
      </Frame>
    );
  const reasons = anomalyReasonTexts(t, check.reasons);
  return (
    <Frame state={check.state} compact={false}>
      <p className="text-body-sm">{t(`activity.${check.state}.description`)}</p>
      <p className="text-body-sm font-medium" data-activity-score>
        {t('activity.score', {
          score: formatScore(check.score),
          threshold: formatScore(check.threshold),
        })}
      </p>
      {check.modelVersion ? (
        <p className="text-caption opacity-80" data-activity-model>
          {t('activity.model', { model: check.modelVersion })}
        </p>
      ) : null}
      {reasons.length > 0 ? (
        <div className="flex flex-col gap-1 text-body-sm">
          <p className="font-medium">{t('activity.reasonsHeading')}</p>
          <ul className="flex list-disc flex-col gap-0.5 pl-5" data-activity-reasons>
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-body-sm">{t('activity.unaffected')}</p>
    </Frame>
  );
}

const STATE_OF_LABEL = (label: HistoryAnomalyLabel | null): ActivityState => label ?? 'not_checked';

/** The history detail's card: the label only (the score and the reasons are on the result page). */
export function ActivityCheckCompact({ label }: { label: HistoryAnomalyLabel | null }) {
  const { t } = useTranslation();
  const state = STATE_OF_LABEL(label);
  return (
    <Frame state={state} compact>
      {state === 'normal' || state === 'suspicious' ? (
        <>
          <p className="text-body-sm">{t(`activity.${state}.description`)}</p>
          <p className="text-body-sm text-text-muted">{t('activity.compactMore')}</p>
        </>
      ) : null}
      <p className="text-body-sm">{t('activity.unaffectedCompact')}</p>
    </Frame>
  );
}

/** A score as "0.81" with "Flagged above 0.62" on hover and focus (and for screen readers); a dash without one. */
export function ActivityScore({
  score,
  threshold,
}: {
  score: number | null;
  threshold: number | null;
}) {
  const { t } = useTranslation();
  if (score === null || threshold === null)
    return (
      <span className="text-body-sm text-text-muted" data-activity-score-cell="none">
        <span aria-hidden="true">—</span>
        <span className="sr-only">{t('activity.noScore')}</span>
      </span>
    );
  return (
    <Tooltip content={t('activity.scoreTooltip', { threshold: formatScore(threshold) })}>
      {(trigger) => (
        // focusable so that the tooltip can be reached with the keyboard
        <span
          {...trigger}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a tooltip trigger must take focus
          tabIndex={0}
          data-activity-score-cell={formatScore(score)}
          className="rounded-sm font-mono text-body-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {formatScore(score)}
        </span>
      )}
    </Tooltip>
  );
}

/** The history list's badge: icon + word; amber for Unusual; a dash without a check. */
export function ActivityBadge({ label }: { label: HistoryAnomalyLabel | null }) {
  const { t } = useTranslation();
  if (label === null)
    return (
      <span className="text-body-sm text-text-muted" data-activity-badge="none">
        <span aria-hidden="true">—</span>
        <span className="sr-only">{t('activity.badges.noneLabel')}</span>
      </span>
    );
  const word = t(`activity.badges.${label}`);
  if (label === 'suspicious')
    return (
      <span data-activity-badge="suspicious">
        <StatusBadge status="expired" icon={TriangleAlert}>
          <span className="sr-only">{t('activity.badges.prefix')}</span>
          {word}
        </StatusBadge>
      </span>
    );
  const Icon = LOOK[label].icon;
  return (
    <span
      data-activity-badge={label}
      className={cn(
        'inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-caption font-semibold',
        label === 'normal' ? 'bg-surface-sunken text-text' : 'bg-surface-sunken text-text-muted',
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">{t('activity.badges.prefix')}</span>
      {word}
    </span>
  );
}
