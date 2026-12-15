import { useId, type ComponentType, type ReactNode } from 'react';
import { cn } from './cn.js';
import { ChevronRight } from './icons.js';
import { Card } from './ui/card.js';
import type { StatusSet } from './tokens.js';
import { Skeleton } from './ui/skeleton.js';

/**
 * Colour of a card's icon tile. A status set ONLY when the figure counts credentials of that
 * status (e.g. "Revoked 2"); otherwise brand or a decorative tint (never a status colour).
 */
export type StatTone = 'brand' | 'indigo' | 'violet' | 'sky' | StatusSet;

/** Full class names (Tailwind must see them written out). */
const TONE_TILE: Record<StatTone, string> = {
  brand: 'bg-brand-soft text-accent-text-on-soft',
  indigo: 'bg-tint-indigo-bg text-tint-indigo',
  violet: 'bg-tint-violet-bg text-tint-violet',
  sky: 'bg-tint-sky-bg text-tint-sky',
  valid: 'bg-status-valid-bg text-status-valid',
  expired: 'bg-status-expired-bg text-status-expired',
  revoked: 'bg-status-revoked-bg text-status-revoked',
  pending: 'bg-status-pending-bg text-status-pending',
};

/** Props the pluggable link receives (same idea as Sidebar's linkComponent). */
export interface StatCardLinkProps {
  href: string;
  className: string;
  children: ReactNode;
  'aria-labelledby': string;
  'aria-describedby'?: string | undefined;
}

export interface StatCardProps {
  /** Short name of the figure, e.g. "Issued" (already translated). */
  label: string;
  /** The number, already formatted for the language (e.g. with Intl.NumberFormat). */
  value: string;
  /** One plain-language sentence explaining the number (already translated). */
  description?: string;
  /** Makes the whole card a link, e.g. to a filtered list. */
  href?: string;
  linkComponent?: ComponentType<StatCardLinkProps>;
  icon?: ReactNode;
  /** With a tone the icon sits in a rounded tile of that colour; without, it is plain brand. */
  tone?: StatTone;
  /**
   * A short visible hint under the figure for a linked card, e.g. "View list" (already
   * translated), shown in accent-text with a chevron. Decorative: the link keeps its name.
   */
  actionLabel?: string;
  /** 'lg' for the primary figures, 'md' for secondary ones. */
  size?: 'lg' | 'md';
  /** Shows a skeleton instead of the value. */
  loading?: boolean;
  className?: string;
}

function PlainLink({ children, ...props }: StatCardLinkProps) {
  return <a {...props}>{children}</a>;
}

/**
 * One headline number. The accessible name is "<label> <value>" and the description is
 * attached with aria-describedby, so a screen reader hears e.g. "Active 8, link, Credentials
 * currently valid in holders' wallets". Without href it is a labelled group instead of a link.
 */
export function StatCard({
  label,
  value,
  description,
  href,
  linkComponent: Link = PlainLink,
  icon,
  tone,
  actionLabel,
  size = 'md',
  loading = false,
  className,
}: StatCardProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const valueId = `${id}-value`;
  const descriptionId = description ? `${id}-description` : undefined;
  const labelledBy = loading ? labelId : `${labelId} ${valueId}`;

  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span id={labelId} className="text-body-sm font-medium text-text-muted">
          {label}
        </span>
        {icon ? (
          <span
            aria-hidden="true"
            {...(tone ? { 'data-tone': tone } : {})}
            className={
              tone
                ? cn(
                    'inline-flex shrink-0 items-center justify-center rounded-md',
                    size === 'lg' ? 'h-11 w-11' : 'h-9 w-9',
                    TONE_TILE[tone],
                  )
                : 'text-brand'
            }
          >
            {icon}
          </span>
        ) : null}
      </div>
      {loading ? (
        <Skeleton
          className={size === 'lg' ? 'h-10 w-24' : 'h-8 w-16'}
          data-testid="stat-skeleton"
        />
      ) : (
        <span
          id={valueId}
          className={cn(
            'font-semibold tabular-nums leading-none text-text',
            size === 'lg' ? 'text-display' : 'text-h1',
          )}
        >
          {value}
        </span>
      )}
      {description ? (
        <p id={descriptionId} className="text-body-sm text-text-muted">
          {description}
        </p>
      ) : null}
      {href && actionLabel ? (
        <span
          aria-hidden="true"
          data-testid="stat-action"
          className="mt-auto inline-flex items-center gap-1 pt-1 text-label text-accent-text"
        >
          {actionLabel}
          <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </span>
      ) : null}
    </>
  );

  const inner = cn('flex h-full flex-col gap-2', size === 'lg' ? 'p-6' : 'p-4');
  return (
    <Card className={cn('h-full', className)}>
      {href ? (
        <Link
          href={href}
          className={cn(
            inner,
            'group rounded-md transition-colors hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
          )}
          aria-labelledby={labelledBy}
          aria-describedby={descriptionId}
        >
          {body}
        </Link>
      ) : (
        <div
          role="group"
          className={inner}
          aria-labelledby={labelledBy}
          aria-describedby={descriptionId}
        >
          {body}
        </div>
      )}
    </Card>
  );
}
