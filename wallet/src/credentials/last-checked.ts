import type { TFunction } from 'i18next';
import { formatDate } from '../lib/format';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "Checked just now" / "Checked 5 minutes ago" / "Checked 2 days ago"; the date from 30 days on, and for
 * a time in the future (the phone's clock was changed). null if the status was never checked.
 * Translated strings, because Intl.RelativeTimeFormat is not certain to exist on Hermes.
 */
export function lastCheckedText(
  t: TFunction,
  checkedAt: string | null | undefined,
  now: number,
  language: string,
): string | null {
  if (!checkedAt) return null;
  const age = now - Date.parse(checkedAt);
  if (age <= -MINUTE || age >= 30 * DAY) {
    return t('lastChecked.onDate', { date: formatDate(checkedAt, language) });
  }
  if (age < MINUTE) return t('lastChecked.justNow');
  if (age < HOUR) return t('lastChecked.minutes', { count: Math.floor(age / MINUTE) });
  if (age < DAY) return t('lastChecked.hours', { count: Math.floor(age / HOUR) });
  return t('lastChecked.days', { count: Math.floor(age / DAY) });
}
