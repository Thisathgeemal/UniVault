/**
 * THE date and time display of the wallet (Decision 092, mobile-wallet.md §34.3): Sri Lanka time
 * (Asia/Colombo, like the portals), 24-hour clock, in the UI language.
 *
 * - English: Intl.DateTimeFormat with en-GB (day month year, "30 Nov 2026, 12:00"). Not en-LK: ICU's
 *   en-LK writes the month first ("Nov 30, 2026"), unlike the day-first dates people use in Sri Lanka.
 * - Sinhala: the Unicode CLDR month names (locale si, the same words as the issuer portal's) from the
 *   table below, with only the NUMBERS of the date taken from Intl (in the time zone): "2026
 *   නොවැම්බර් 30, 12.00". Not Intl's si-LK words, because engines differ: Chromium writes English,
 *   Node's ICU abbreviates November as "ඉල්", a phone's ICU may do either. One table gives the same,
 *   reviewable text on every engine (the month names are in the native-speaker review).
 * - No Intl or no time zone data: the ISO date / time in UTC, marked "UTC".
 * - Numbers: the only numbers in sentences are small counts, interpolated as they are ({{count}});
 *   CLDR si uses Western digits (numbering system latn) like English, so there is no number helper.
 *
 * Every screen formats through these functions with the CURRENT language (from useTranslation(), so
 * a language switch formats again; nothing formatted is cached).
 */
export const TIME_ZONE = 'Asia/Colombo';

/** CLDR (si) month names, January first. */
export const SINHALA_MONTHS = [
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

const isSinhala = (language: string) => language.split('-')[0] === 'si';

/** The numbers of an instant in Sri Lanka time (throws without Intl time zone data). */
function partsOf(date: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: value('year'),
    month: Number(value('month')),
    day: Number(value('day')),
    hour: value('hour').padStart(2, '0'),
    minute: value('minute').padStart(2, '0'),
  };
}

const sinhalaDate = ({ year, month, day }: ReturnType<typeof partsOf>) =>
  `${year} ${SINHALA_MONTHS[month - 1]} ${day}`;
/** CLDR si writes the time with a full stop: 12.00. */
const sinhalaTime = ({ hour, minute }: ReturnType<typeof partsOf>) => `${hour}.${minute}`;

/** With the time of day. */
export function formatDateTime(iso: string, language: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    if (isSinhala(language)) {
      const parts = partsOf(date);
      return `${sinhalaDate(parts)}, ${sinhalaTime(parts)}`;
    }
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: TIME_ZONE,
    }).format(date);
  } catch {
    return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }
}

export function formatDate(iso: string, language: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    if (isSinhala(language)) return sinhalaDate(partsOf(date));
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: TIME_ZONE,
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** The time of day only (24 h), in Sri Lanka time. */
export function formatTime(iso: string, language: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    if (isSinhala(language)) return sinhalaTime(partsOf(date));
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: TIME_ZONE,
    }).format(date);
  } catch {
    return `${date.toISOString().slice(11, 16)} UTC`;
  }
}
