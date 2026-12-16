/**
 * npm run test:i18n: the wallet's native-speaker review package (Decision 092,
 * docs/i18n/review-guide.md). Export: rows, CSV round trip, the .xlsx zip. Import: always on a
 * TEMPORARY copy of the real locale files, never on wallet/src/i18n/locales.
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { importReview, planReview } from './import-review.mjs';
import { exportApp } from './export-review.mjs';
import {
  APPS,
  appOf,
  COLUMNS,
  leaves,
  loadLocale,
  locateKeys,
  markerCount,
  maxLengthHint,
  parseCsv,
  placeholders,
  readReviewCsv,
  rows,
  toCsv,
  toXlsx,
} from './review-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCALES = join(ROOT, 'wallet', 'src', 'i18n', 'locales');

let en;
let si;
let folder;
before(async () => {
  en = await loadLocale(join(LOCALES, 'en.ts'), 'en');
  si = await loadLocale(join(LOCALES, 'si.ts'), 'si');
  folder = mkdtempSync(join(tmpdir(), 'univault-review-test-'));
});
after(() => rmSync(folder, { recursive: true, force: true }));

/** Reads the entries of a stored / deflated zip (enough for the files toXlsx makes). */
function unzip(bytes) {
  const files = new Map();
  let at = 0;
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    const method = bytes.readUInt16LE(at + 8);
    const size = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const extra = bytes.readUInt16LE(at + 28);
    const name = bytes.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    const start = at + 30 + nameLength + extra;
    const data = bytes.subarray(start, start + size);
    files.set(name, (method === 8 ? inflateRawSync(data) : data).toString('utf8'));
    at = start + size;
  }
  return files;
}

/** A copy of the locale folder with its own si.ts; returns the path of that si.ts. */
function copyLocales(name) {
  const dir = mkdtempSync(join(folder, `${name}-`));
  copyFileSync(join(LOCALES, 'en.ts'), join(dir, 'en.ts'));
  copyFileSync(join(LOCALES, 'si.ts'), join(dir, 'si.ts'));
  return join(dir, 'si.ts');
}

/** A reviewed CSV: every row pending except the ones given. */
function reviewedCsv(name, edits) {
  const records = rows(en, si).map((r) => ({ ...r, ...(edits[r.key] ?? {}) }));
  const file = join(folder, `${name}.csv`);
  writeFileSync(file, toCsv(records), 'utf8');
  return file;
}

/** A key with its own review marker (inline, or the line above) and (optionally) a placeholder. */
function markedKey(source, { withPlaceholder }) {
  const lines = source.split('\n');
  const keys = [...locateKeys(source)];
  const perLine = new Map();
  for (const [, at] of keys) perLine.set(at.keyLine, (perLine.get(at.keyLine) ?? 0) + 1);
  const marker = (n) => n > 0 && /needs native-speaker review/.test(lines[n]);
  for (const [key, at] of keys) {
    const own =
      marker(at.valueLine) ||
      marker(at.keyLine) ||
      /^\s*\/\/\s*needs native-speaker review/.test(lines[at.keyLine - 1] ?? '');
    if (
      own &&
      perLine.get(at.keyLine) === 1 &&
      placeholders(at.value).length > 0 === withPlaceholder
    )
      return key;
  }
  throw new Error('no suitable key');
}

describe('export', () => {
  test('one row per English key, in the review columns, all pending', () => {
    const records = rows(en, si);
    assert.equal(records.length, leaves(en).length);
    assert.ok(records.length > 900);
    for (const r of records) {
      assert.deepEqual(Object.keys(r), COLUMNS);
      assert.equal(r.status, 'pending');
      assert.ok(r.sinhala, `${r.key} has no Sinhala text`);
      assert.ok(r.screen, `${r.key} has no screen / context`);
    }
  });

  test('length hints: tabs tight, buttons and titles 1.5 × English, long text none', () => {
    assert.equal(maxLengthHint('tabs.credentials', 'Credentials'), '12');
    assert.equal(maxLengthHint('common.tryAgain', 'Try again'), '14');
    assert.equal(maxLengthHint('privacy.body', 'A long paragraph of text.'), '');
  });

  test('CSV round trip keeps every cell (commas, quotes, line breaks, Sinhala)', () => {
    const records = [
      ...rows(en, si).slice(0, 20),
      {
        key: 'x.y',
        english: 'a, "b"\nc',
        sinhala: 'අ, "ආ"',
        screen: 's',
        max_length: '',
        status: 'pending',
        reviewer_comment: '',
      },
    ];
    const text = toCsv(records);
    assert.ok(text.startsWith('﻿'), 'BOM for Excel');
    assert.ok(!text.includes('\r'));
    const back = readReviewCsv(text);
    assert.equal(back.length, records.length);
    back.forEach((row, i) => {
      for (const c of COLUMNS) assert.equal(row[c], records[i][c]);
      assert.equal(row.line, i + 2);
    });
  });

  test('a CSV without a review column is refused', () => {
    assert.throws(() => readReviewCsv('key,english\na,b\n'), /missing column/);
    assert.deepEqual(parseCsv('a,"b ""c"""\n'), [['a', 'b "c"']]);
  });

  test('the .xlsx is a zip of one sheet with every row, a frozen header and a status list', () => {
    const records = rows(en, si);
    const files = unzip(toXlsx(records));
    for (const part of [
      '[Content_Types].xml',
      'xl/workbook.xml',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ]) {
      assert.ok(files.has(part), part);
    }
    const sheet = files.get('xl/worksheets/sheet1.xml');
    assert.equal((sheet.match(/<row /g) ?? []).length, records.length + 1);
    assert.match(sheet, /<pane [^>]*ySplit="1"/);
    assert.match(sheet, /<dataValidation [^>]*type="list"/);
    assert.ok(sheet.includes('pending,approved,changed'));
    assert.ok(sheet.includes(records[0].sinhala));
    assert.match(files.get('xl/styles.xml'), /<cellStyle name="Normal"/);
  });

  test('the same rows give the same bytes (reviewable diffs)', () => {
    const records = rows(en, si).slice(0, 50);
    assert.deepEqual(toXlsx(records), toXlsx(records));
  });
});

describe('import', () => {
  test('changed row: replaces the text and clears its marker', async () => {
    const target = copyLocales('changed');
    const before = readFileSync(target, 'utf8');
    const key = markedKey(before, { withPlaceholder: true });
    const english = new Map(leaves(en)).get(key);
    const text = `සමාලෝචිත ${placeholders(english).join(' ')}`;
    const csv = reviewedCsv('changed', { [key]: { status: 'changed', sinhala: text } });
    const result = await importReview({ csv, target, dryRun: false, log: () => {} });
    assert.equal(result.refused.length, 0);
    assert.equal(result.written, true);
    const after = readFileSync(target, 'utf8');
    assert.equal(locateKeys(after).get(key).value, text);
    assert.equal(markerCount(after), markerCount(before) - 1);
    assert.ok(after.startsWith('// needs native-speaker review'), 'the file header stays');
    assert.equal(new Map(leaves(await loadLocale(target, 'si'))).get(key), text);
  });

  test('approved row: keeps the text and clears its marker', async () => {
    const target = copyLocales('approved');
    const before = readFileSync(target, 'utf8');
    const key = markedKey(before, { withPlaceholder: false });
    const csv = reviewedCsv('approved', { [key]: { status: 'approved' } });
    const result = await importReview({ csv, target, dryRun: false, log: () => {} });
    assert.equal(result.counts.approved, 1);
    const after = readFileSync(target, 'utf8');
    assert.equal(locateKeys(after).get(key).value, locateKeys(before).get(key).value);
    assert.equal(markerCount(after), markerCount(before) - 1);
  });

  test('a row that breaks a placeholder is refused, and the others still apply', async () => {
    const target = copyLocales('broken');
    const before = readFileSync(target, 'utf8');
    const broken = markedKey(before, { withPlaceholder: true });
    const fine = markedKey(before, { withPlaceholder: false });
    const csv = reviewedCsv('broken', {
      [broken]: { status: 'changed', sinhala: 'වැරදි {{wrong}}' },
      [fine]: { status: 'approved' },
    });
    const lines = [];
    const result = await importReview({ csv, target, dryRun: false, log: (l) => lines.push(l) });
    assert.equal(result.refused.length, 1);
    assert.equal(result.refused[0].key, broken);
    assert.match(result.refused[0].reason, /placeholders/);
    assert.ok(lines.some((l) => l.includes('REFUSED') && l.includes(broken)));
    const after = readFileSync(target, 'utf8');
    assert.equal(locateKeys(after).get(broken).value, locateKeys(before).get(broken).value);
    assert.equal(markerCount(after), markerCount(before) - 1);
  });

  test('refuses unknown keys and statuses, empty text, stale English and unchanged "changed" rows', () => {
    const [first, second] = leaves(en);
    const sinhala = new Map(leaves(si));
    const row = (over) => ({
      line: 2,
      key: first[0],
      english: first[1],
      sinhala: 'x',
      status: 'pending',
      ...over,
    });
    const plan = planReview(
      [
        row({ key: 'no.such.key' }),
        row({ status: 'done' }),
        row({ status: 'changed', sinhala: '  ' }),
        row({ status: 'approved', english: 'Old English' }),
        row({
          key: second[0],
          english: second[1],
          status: 'changed',
          sinhala: sinhala.get(second[0]),
        }),
        row({}),
      ],
      en,
      si,
    );
    assert.equal(plan.refused.length, 5);
    assert.equal(plan.counts.pending, 1);
    assert.equal(plan.changes.size + plan.approved.size, 0);
  });

  test('a dry run reports and writes nothing', async () => {
    const target = copyLocales('dry');
    const before = readFileSync(target, 'utf8');
    const key = markedKey(before, { withPlaceholder: false });
    const csv = reviewedCsv('dry', { [key]: { status: 'changed', sinhala: 'නව පෙළ' } });
    const lines = [];
    const result = await importReview({ csv, target, dryRun: true, log: (l) => lines.push(l) });
    assert.equal(result.written, false);
    assert.equal(result.changes.size, 1);
    assert.equal(readFileSync(target, 'utf8'), before);
    assert.ok(lines[0].includes('dry run'));
  });
});

describe('portal sheets (Decision 094)', () => {
  for (const name of ['portal-core', 'issuer-portal']) {
    test(`${name}: every key once, with Sinhala and a screen; the CSV and the named sheet are written`, async () => {
      const app = APPS[name];
      const dir = join(ROOT, app.locales);
      const english = await loadLocale(join(dir, 'en.ts'), app.enExport);
      const sinhala = await loadLocale(join(dir, 'si.ts'), app.siExport);
      const out = mkdtempSync(join(folder, `${name}-export-`));
      const records = await exportApp(name, out, () => {});
      assert.equal(records.length, leaves(english).length);
      for (const r of records) {
        assert.ok(r.sinhala, `${r.key} has no Sinhala text`);
        assert.ok(r.screen, `${r.key} has no screen / context`);
      }
      assert.deepEqual(rows(english, sinhala, app.screens), records);
      const csv = readReviewCsv(readFileSync(join(out, `${app.sheet}.csv`), 'utf8'));
      assert.equal(csv.length, records.length);
      const workbook = unzip(readFileSync(join(out, `${app.sheet}.xlsx`))).get('xl/workbook.xml');
      assert.match(workbook, new RegExp(`<sheet name="${app.sheet}"`));
      assert.match(workbook, new RegExp(`'${app.sheet}'!\\$A\\$1`));
      // the si.ts editor finds every key of the file
      assert.equal(locateKeys(readFileSync(join(dir, 'si.ts'), 'utf8')).size, records.length);
    });
  }

  test('issuer-portal: a changed row is written into a copy of its si.ts and reads back', async () => {
    const app = APPS['issuer-portal'];
    const dir = mkdtempSync(join(folder, 'issuer-import-'));
    for (const file of ['en.ts', 'si.ts'])
      copyFileSync(join(ROOT, app.locales, file), join(dir, file));
    const target = join(dir, 'si.ts');
    const english = await loadLocale(join(dir, 'en.ts'), 'en');
    const sinhala = await loadLocale(target, 'si');
    const key = 'holders.errors.mixedScripts';
    const text = 'සමාලෝචිත පාඨය';
    const records = rows(english, sinhala, app.screens).map((r) =>
      r.key === key ? { ...r, status: 'changed', sinhala: text } : r,
    );
    const csv = join(dir, 'reviewed.csv');
    writeFileSync(csv, toCsv(records), 'utf8');
    const result = await importReview({
      app: 'issuer-portal',
      csv,
      target,
      dryRun: false,
      log: () => {},
    });
    assert.equal(result.refused.length, 0);
    assert.equal(result.written, true);
    assert.equal(new Map(leaves(await loadLocale(target, 'si'))).get(key), text);
  });

  test('portal-core: its exports are read (sharedEn / sharedSi); an unknown app is refused', async () => {
    const app = APPS['portal-core'];
    const dir = mkdtempSync(join(folder, 'core-import-'));
    for (const file of ['en.ts', 'si.ts'])
      copyFileSync(join(ROOT, app.locales, file), join(dir, file));
    const target = join(dir, 'si.ts');
    const english = await loadLocale(join(dir, 'en.ts'), 'sharedEn');
    const records = rows(english, await loadLocale(target, 'sharedSi'), app.screens).map((r) =>
      r.key === 'language.pseudo' ? { ...r, status: 'approved' } : r,
    );
    const csv = join(dir, 'reviewed.csv');
    writeFileSync(csv, toCsv(records), 'utf8');
    const result = await importReview({
      app: 'portal-core',
      csv,
      target,
      dryRun: true,
      log: () => {},
    });
    assert.equal(result.refused.length, 0);
    assert.equal(result.counts.approved, 1);
    assert.throws(() => appOf('verifier-portal'), /unknown app "verifier-portal"/);
  });
});
