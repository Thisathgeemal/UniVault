/**
 * How the History tab shows verification entries (Decision 090): THE badge of an entry (word + icon + status colour
 * set; the design system's status colours are used for these badges only), grouping by day in Sri Lanka time, and the
 * local search and filters. Pure: no I/O; the clock comes from the caller.
 */
import type { IconName } from '../components/Icon';
import type { CredentialTypeKey } from '../credentials/types';
import type { StatusSet } from '../theme';
import type { HistoryEntry } from './entry';

export const BADGES = [
  'accepted',
  'not_accepted',
  'delivered',
  'unconfirmed',
  'declined',
  'not_sent',
  'restored',
] as const;
export type BadgeKey = (typeof BADGES)[number];

/** Word (history.badges.<key>), icon and status colour set: never colour alone. */
export const BADGE_PRESENTATION: Record<BadgeKey, { set: StatusSet; icon: IconName }> = {
  accepted: { set: 'valid', icon: 'checkmark-circle' },
  not_accepted: { set: 'revoked', icon: 'close-circle' },
  delivered: { set: 'pending', icon: 'paper-plane' },
  unconfirmed: { set: 'pending', icon: 'help-circle' },
  declined: { set: 'expired', icon: 'hand-left' },
  not_sent: { set: 'expired', icon: 'remove-circle' },
  restored: { set: 'valid', icon: 'refresh-circle' },
};

/** The badge of an entry. */
export function badgeOf(entry: Pick<HistoryEntry, 'kind' | 'outcome'>): BadgeKey {
  if (entry.kind === 'declined') return 'declined';
  if (entry.kind === 'not_sent') return 'not_sent';
  if (entry.kind === 'recovery') return 'restored';
  if (entry.outcome === 'accepted') return 'accepted';
  if (entry.outcome === 'not_accepted') return 'not_accepted';
  if (entry.outcome === 'delivered_unknown') return 'delivered';
  return 'unconfirmed';
}

/** The verifier's name in the holder's language (the Sinhala one when there is one). */
export const verifierName = (entry: HistoryEntry, language: string): string =>
  language === 'si' && entry.verifier.displayNameSi
    ? entry.verifier.displayNameSi
    : entry.verifier.displayName;

/** Sri Lanka has no daylight saving: +05:30 all year. */
const COLOMBO_OFFSET_MS = (5 * 60 + 30) * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** The calendar day in Sri Lanka, YYYY-MM-DD. */
export const dayKey = (ms: number): string =>
  new Date(ms + COLOMBO_OFFSET_MS).toISOString().slice(0, 10);

export type DayLabel = { kind: 'today' } | { kind: 'yesterday' } | { kind: 'date'; iso: string };

export interface DayGroup {
  key: string;
  label: DayLabel;
  entries: HistoryEntry[];
}

/** Entries (newest first) in groups per day: Today, Yesterday, then dates. Order kept. */
export function groupByDay(entries: readonly HistoryEntry[], now: number): DayGroup[] {
  const today = dayKey(now);
  const yesterday = dayKey(now - DAY_MS);
  const groups: DayGroup[] = [];
  for (const entry of entries) {
    const key = dayKey(Date.parse(entry.createdAt));
    let group = groups.at(-1);
    if (group?.key !== key) {
      const label: DayLabel =
        key === today
          ? { kind: 'today' }
          : key === yesterday
            ? { kind: 'yesterday' }
            : { kind: 'date', iso: entry.createdAt };
      group = { key, label, entries: [] };
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}

export interface HistoryFilters {
  /** Lower case, trimmed by filterEntries(); '' = none. */
  search: string;
  result: BadgeKey | 'all';
  credential: CredentialTypeKey | 'all';
}

export const NO_FILTERS: HistoryFilters = { search: '', result: 'all', credential: 'all' };

export const isFiltered = (filters: HistoryFilters): boolean =>
  filters.search.trim() !== '' || filters.result !== 'all' || filters.credential !== 'all';

/** Local only: the verifier's names (display, Sinhala, legal), the badge and the credential type. */
export function filterEntries(
  entries: readonly HistoryEntry[],
  filters: HistoryFilters,
): HistoryEntry[] {
  const search = filters.search.trim().toLocaleLowerCase();
  return entries.filter((entry) => {
    if (filters.result !== 'all' && badgeOf(entry) !== filters.result) return false;
    if (
      filters.credential !== 'all' &&
      !entry.credentials.some(({ type }) => type === filters.credential)
    ) {
      return false;
    }
    if (search === '') return true;
    const { displayName, displayNameSi, legalName } = entry.verifier;
    return [displayName, displayNameSi, legalName].some(
      (name) => name !== null && name.toLocaleLowerCase().includes(search),
    );
  });
}

/** The credential types that occur, in the order of first appearance (the filter's options). */
export const typesIn = (entries: readonly HistoryEntry[]): CredentialTypeKey[] => [
  ...new Set(entries.flatMap(({ credentials }) => credentials.map(({ type }) => type))),
];
