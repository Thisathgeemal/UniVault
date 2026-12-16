/** Sri Lanka's time zone: the portal shows times in it whatever the browser's setting. */
export const PORTAL_TIME_ZONE = 'Asia/Colombo';

/** Sri Lanka's offset from UTC (no daylight saving): shown where a time must be read without doubt. */
export const COLOMBO_UTC_OFFSET = '+05:30';

const supported = (tag: string): boolean => {
  try {
    return Intl.NumberFormat.supportedLocalesOf([tag]).length > 0;
  } catch {
    return false;
  }
};

/** The Intl locale of a portal language: si-LK / en-LK, or en-GB where the runtime has no data for it. */
export const intlLocale = (language: string): string => {
  const tag = language === 'si' ? 'si-LK' : 'en-LK';
  return supported(tag) ? tag : 'en-GB';
};
const locale = intlLocale;

/**
 * Chromium has no Sinhala data for month names and relative times and silently writes English, so the portal has its own
 * (the words of the Unicode CLDR, locale si; they need the native-speaker review like all Sinhala text).
 */
const SINHALA_MONTHS = [
  'ජනවාරි',
  'පෙබරවාරි',
  'මාර්තු',
  'අප්‍රේල්',
  'මැයි',
  'ජූනි',
  'ජූලි',
  'අගෝස්තු',
  'සැප්තැම්බර්',
  'ඔක්තෝබර්',
  'නොවැම්බර්',
  'දෙසැම්බර්',
] as const;
const SINHALA_UNITS: Partial<Record<Intl.RelativeTimeFormatUnit, string>> = {
  year: 'වසර',
  month: 'මාස',
  week: 'සති',
  day: 'දින',
  hour: 'පැය',
  minute: 'මිනිත්තු',
};

/** The parts of an instant in a time zone, as numbers. */
function partsOf(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)!.value;
  return {
    date: `${value('year')} ${SINHALA_MONTHS[Number(value('month')) - 1]} ${Number(value('day'))}`,
    hour: Number(value('hour')),
    minute: value('minute'),
  };
}

const sinhalaDate = (date: Date, timeZone: string) => partsOf(date, timeZone).date;

/** 12-hour clock with පෙ.ව. (am) and ප.ව. (pm), as in CLDR. */
function sinhalaDateTime(date: Date, timeZone: string): string {
  const { date: day, hour, minute } = partsOf(date, timeZone);
  return `${day}, ${hour < 12 ? 'පෙ.ව.' : 'ප.ව.'} ${hour % 12 || 12}.${minute}`;
}

/** "මිනිත්තු 30කට පෙර"; ඊයේ, හෙට and දැන් where English says yesterday, tomorrow and this minute. */
function sinhalaRelative(value: number, unit: Intl.RelativeTimeFormatUnit): string {
  if (value === 0) return 'දැන්';
  if (unit === 'day' && value === -1) return 'ඊයේ';
  if (unit === 'day' && value === 1) return 'හෙට';
  const count = `${SINHALA_UNITS[unit]} ${formatNumber(Math.abs(value), 'si')}`;
  return value < 0 ? `${count}කට පෙර` : `${count}කින්`;
}

/** A list in words: "A, B, and C" (en); separated by commas in Sinhala. */
export const formatList = (items: string[], language: string): string =>
  language === 'si'
    ? items.join(', ')
    : new Intl.ListFormat('en', { type: 'conjunction' }).format(items);

/**
 * e.g. "24 Nov 2026, 3:30 pm" (en) for an ISO instant, in Asia/Colombo time; null if invalid. `offset` adds
 * " (UTC+05:30)" (exports, audit times: read without doubt from another time zone).
 */
export function formatColomboDateTime(
  iso: string,
  language: string,
  options: { offset?: boolean } = {},
): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const text =
    language === 'si'
      ? sinhalaDateTime(date, PORTAL_TIME_ZONE)
      : new Intl.DateTimeFormat(locale(language), {
          timeZone: PORTAL_TIME_ZONE,
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(date);
  return options.offset ? `${text} (UTC${COLOMBO_UTC_OFFSET})` : text;
}

/** e.g. "15:30": the 24-hour time of an ISO instant in Asia/Colombo; null if invalid. */
export function formatColomboTime(iso: string, language: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale(language), {
    timeZone: PORTAL_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

/** A count with the language's digit grouping, e.g. 12,345. */
export function formatNumber(value: number, language: string): string {
  return new Intl.NumberFormat(locale(language)).format(value);
}

/** A fraction as a whole percentage, e.g. 0.734 → "73%". */
export function formatPercent(fraction: number, language: string): string {
  return new Intl.NumberFormat(locale(language), {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(fraction);
}

const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

/**
 * How long before `reference` an instant was, e.g. "3 hours ago" / "yesterday", in the
 * portal's language. Both are ISO strings (the reference is the server's generatedAt, so the
 * text is the same whatever the browser clock says). Null if either is invalid.
 */
export function formatRelativeTime(
  iso: string,
  reference: string,
  language: string,
): string | null {
  const at = Date.parse(iso);
  const ref = Date.parse(reference);
  if (Number.isNaN(at) || Number.isNaN(ref)) return null;
  const seconds = Math.round((at - ref) / 1000);
  const intl = new Intl.RelativeTimeFormat(locale(language), { numeric: 'auto' });
  const format = (value: number, unit: Intl.RelativeTimeFormatUnit) =>
    language === 'si' ? sinhalaRelative(value, unit) : intl.format(value, unit);
  for (const [unit, size] of RELATIVE_UNITS) {
    if (Math.abs(seconds) >= size) return format(Math.trunc(seconds / size), unit);
  }
  return format(0, 'minute'); // "this minute" / "now"
}

/** e.g. "24 Nov 2026" for an ISO instant, as the date in Asia/Colombo; null if invalid. */
export function formatColomboDate(iso: string, language: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  if (language === 'si') return sinhalaDate(date, PORTAL_TIME_ZONE);
  return new Intl.DateTimeFormat(locale(language), {
    timeZone: PORTAL_TIME_ZONE,
    dateStyle: 'medium',
  }).format(date);
}

/**
 * A calendar date claim (YYYY-MM-DD, e.g. a date of birth) in the language's style. It is a
 * date, not an instant, so it is formatted in UTC (never shifted by a time zone). Anything
 * else is returned unchanged.
 */
export function formatCalendarDate(value: string, language: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  if (language === 'si') return sinhalaDate(date, 'UTC');
  return new Intl.DateTimeFormat(locale(language), { timeZone: 'UTC', dateStyle: 'medium' }).format(
    date,
  );
}
