#!/usr/bin/env node
/**
 * npm run i18n:export-review [-- --app wallet|portal-core|issuer-portal|all] [--out <folder>]
 *
 * Writes the Sinhala review sheets (Decisions 092 and 094, docs/i18n/review-guide.md): one CSV and one .xlsx per
 * app in docs/i18n/review/ (wallet-strings, portal-core-strings, issuer-portal-strings), one row per string key:
 * key, English, Sinhala, screen / context, max length hint, status (pending), reviewer comment. Deterministic:
 * the same locale files give the same bytes. --app defaults to all. Reads the locale files of APPS only; writes
 * nothing else.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { APPS, appOf, loadLocale, rows, toCsv, toXlsx } from './review-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Writes one app's sheet; returns its records. */
export async function exportApp(name, out, log = console.log) {
  const app = appOf(name);
  const locales = join(ROOT, app.locales);
  const en = await loadLocale(join(locales, 'en.ts'), app.enExport);
  const si = await loadLocale(join(locales, 'si.ts'), app.siExport);
  const records = rows(en, si, app.screens);
  mkdirSync(out, { recursive: true });
  const csv = join(out, `${app.sheet}.csv`);
  const xlsx = join(out, `${app.sheet}.xlsx`);
  writeFileSync(csv, toCsv(records), 'utf8');
  writeFileSync(xlsx, toXlsx(records, app.sheet));

  const screens = new Set(records.map((r) => r.screen)).size;
  const hinted = records.filter((r) => r.max_length).length;
  log(
    `${name} review sheet: ${records.length} strings, ${screens} screens, ${hinted} with a length hint`,
  );
  log(`  ${relative(ROOT, csv)}`);
  log(`  ${relative(ROOT, xlsx)}`);
  return records;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { out: { type: 'string' }, app: { type: 'string', default: 'all' } },
  });
  const out = resolve(values.out ?? join(ROOT, 'docs', 'i18n', 'review'));
  const names = values.app === 'all' ? Object.keys(APPS) : [values.app];
  for (const name of names) await exportApp(name, out);
}
