/**
 * The recovery case export (GET /recovery-cases/export, admin): the period's default and the file save. The CSV holds
 * ids, dates, statuses, counts and the method code only (no claim, reference or holder data: the backend's rule); it is
 * handed to the browser as a download and never kept (no storage, no query cache).
 */

/** Asia/Colombo is +05:30 all year (no daylight saving). */
const COLOMBO_OFFSET_MS = 330 * 60_000;

/** A day in Colombo as YYYY-MM-DD. */
export const colomboDay = (at: Date): string =>
  new Date(at.getTime() + COLOMBO_OFFSET_MS).toISOString().slice(0, 10);

/** The default period: the first of this month to today (Colombo). */
export function defaultExportPeriod(now: Date): { from: string; to: string } {
  const to = colomboDay(now);
  return { from: `${to.slice(0, 8)}01`, to };
}

/** The backend allows at most this many days (both ends included). */
export const EXPORT_MAX_DAYS = 366;

export type ExportPeriodProblem = 'missing' | 'order' | 'tooLong';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What is wrong with a period before it is sent (the backend checks again). */
export function exportPeriodProblem(from: string, to: string): ExportPeriodProblem | null {
  if (!DAY.test(from) || !DAY.test(to)) return 'missing';
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  // Date.parse rolls 2026-02-30 over to March: the day must read back the same
  const same = (ms: number, day: string) =>
    !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === day;
  if (!same(start, from) || !same(end, to)) return 'missing';
  if (end < start) return 'order';
  if ((end - start) / 86_400_000 + 1 > EXPORT_MAX_DAYS) return 'tooLong';
  return null;
}

export const exportFileName = (from: string, to: string) => `recovery-cases-${from}-${to}.csv`;

/** Hands the text to the browser as a file download; the object URL is released at once. */
export function saveTextFile(text: string, fileName: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
