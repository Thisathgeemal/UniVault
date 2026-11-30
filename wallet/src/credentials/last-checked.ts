import type { TFunction } from 'i18next';
import { formatDate } from '../lib/format';
import { CLOCK_TOLERANCE_MS } from './status';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "Checked just now" / "Checked 5 minutes ago" / "Checked 2 days ago"; the date from 30 days on, and for
 * a time further in the future than two clocks may differ (the phone's was changed). null if the status was never checked.
 * Translated strings, because Intl.RelativeTimeFormat is not certain to exist on Hermes.
 */
export function lastCheckedText(
  t: TFunction,
  checkedAt: string | null | undefined,
  now: number,
  language: string,
  /** 'lastCheckedLong': "Last checked 5 minutes ago" (the detail); 'ago': "5 minutes ago" (in a sentence). */
  form: 'lastChecked' | 'lastCheckedLong' | 'ago' = 'lastChecked',
): string | null {
  if (!checkedAt) return null;
  const age = now - Date.parse(checkedAt);
  if (age < -CLOCK_TOLERANCE_MS || age >= 30 * DAY) {
    return t(`${form}.onDate`, { date: formatDate(checkedAt, language) });
  }
  if (age < MINUTE) return t(`${form}.justNow`);
  if (age < HOUR) return t(`${form}.minutes`, { count: Math.floor(age / MINUTE) });
  if (age < DAY) return t(`${form}.hours`, { count: Math.floor(age / HOUR) });
  return t(`${form}.days`, { count: Math.floor(age / DAY) });
}

/** The banner of the list and the detail while offline. */
export function offlineText(
  t: TFunction,
  checkedAt: string | null | undefined,
  now: number,
  language: string,
): string {
  const time = lastCheckedText(t, checkedAt, now, language, 'ago');
  const available = t('offline.available');
  return time ? `${available} ${t('offline.lastChecked', { time })}.` : available;
}
