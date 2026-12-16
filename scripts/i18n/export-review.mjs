#!/usr/bin/env node
/**
 * npm run i18n:export-review [-- --out <folder>]
 *
 * Writes the wallet's Sinhala review sheet (Decision 092, docs/i18n/review-guide.md):
 * docs/i18n/review/wallet-strings.csv and .xlsx, one row per string key: key, English, Sinhala,
 * screen / context, max length hint, status (pending), reviewer comment. Deterministic: the same
 * locale files give the same bytes. Reads wallet/src/i18n/locales/en.ts and si.ts; writes nothing else.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadLocale, rows, toCsv, toXlsx } from './review-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCALES = join(ROOT, 'wallet', 'src', 'i18n', 'locales');

const { values } = parseArgs({ options: { out: { type: 'string' } } });
const out = resolve(values.out ?? join(ROOT, 'docs', 'i18n', 'review'));

const en = await loadLocale(join(LOCALES, 'en.ts'), 'en');
const si = await loadLocale(join(LOCALES, 'si.ts'), 'si');
const records = rows(en, si);

mkdirSync(out, { recursive: true });
const csv = join(out, 'wallet-strings.csv');
const xlsx = join(out, 'wallet-strings.xlsx');
writeFileSync(csv, toCsv(records), 'utf8');
writeFileSync(xlsx, toXlsx(records));

const screens = new Set(records.map((r) => r.screen)).size;
const hinted = records.filter((r) => r.max_length).length;
console.log(
  `Wallet review sheet: ${records.length} strings, ${screens} screens, ${hinted} with a length hint`,
);
console.log(`  ${relative(ROOT, csv)}`);
console.log(`  ${relative(ROOT, xlsx)}`);
