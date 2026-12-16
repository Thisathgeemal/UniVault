#!/usr/bin/env node
/**
 * npm run i18n:import-review -- [--app wallet|portal-core|issuer-portal] [--csv <reviewed.csv>] [--target <si.ts>] [--dry-run]
 *
 * Reads the native reviewer's CSV (docs/i18n/review-guide.md) and updates the app's si.ts (Decision 092; the
 * portals' sheets: Decision 094). --app defaults to wallet; it picks the default CSV, target and the exports read:
 * - status "changed": the Sinhala cell replaces the text, ONLY if it keeps every {{placeholder}}
 *   (and $t() nesting) of the English text; its review marker goes;
 * - status "approved": the text stays, its review marker goes;
 * - status "pending" (or empty): nothing.
 * A row is REFUSED (and reported) for an unknown key, an unknown status, an empty Sinhala text, a
 * changed placeholder, a key whose English text changed since the export, or a "changed" row whose
 * text is the same as now. The other rows are applied. Exit code 1 when a row was refused.
 *
 * Before writing, the result is formatted with Prettier and IMPORTED again: every key must still
 * be there and every changed value must read back exactly; otherwise nothing is written.
 * --dry-run checks and reports everything and writes nothing. --target defaults to the app's
 * si.ts (wallet/src/i18n/locales/si.ts for the wallet; use a copy to try it).
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  appOf,
  applyReview,
  leaves,
  loadLocale,
  markerCount,
  readReviewCsv,
  samePlaceholders,
  STATUSES,
} from './review-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Checks the rows; returns what to apply and what was refused. Pure (tests call it). */
export function planReview(rowsOfCsv, en, si) {
  const english = new Map(leaves(en));
  const sinhala = new Map(leaves(si));
  const changes = new Map();
  const approved = new Set();
  const refused = [];
  const counts = { pending: 0, approved: 0, changed: 0 };
  for (const row of rowsOfCsv) {
    const status = row.status.trim().toLowerCase() || 'pending';
    const refuse = (reason) => refused.push({ line: row.line, key: row.key, reason });
    if (!STATUSES.includes(status)) {
      refuse(`unknown status "${row.status}" (pending, approved or changed)`);
      continue;
    }
    if (!english.has(row.key)) {
      refuse('no such key in en.ts');
      continue;
    }
    if (row.english !== english.get(row.key)) {
      refuse('the English text changed since the export: export again and review this row anew');
      continue;
    }
    if (status === 'pending') {
      counts.pending += 1;
      continue;
    }
    if (status === 'approved') {
      counts.approved += 1;
      approved.add(row.key);
      continue;
    }
    const text = row.sinhala.trim();
    if (!text) refuse('the Sinhala text is empty');
    else if (!samePlaceholders(text, english.get(row.key))) {
      refuse(
        `placeholders differ from the English text (keep ${JSON.stringify(english.get(row.key).match(/{{\s*[\w.]+\s*}}/g) ?? [])} exactly)`,
      );
    } else if (text === sinhala.get(row.key))
      refuse('marked "changed" but the text is the same: use "approved"');
    else {
      counts.changed += 1;
      changes.set(row.key, text);
    }
  }
  return { changes, approved, refused, counts };
}

/** Formats with the repository's Prettier settings. */
async function format(source, filepath) {
  const prettier = await import('prettier');
  const options = (await prettier.resolveConfig(filepath)) ?? {};
  return prettier.format(source, { ...options, filepath });
}

/** Imports the new source from a temporary copy and checks it. */
async function verify(source, target, en, changes, siExport) {
  const folder = mkdtempSync(join(tmpdir(), 'univault-si-'));
  try {
    copyFileSync(join(dirname(target), 'en.ts'), join(folder, 'en.ts'));
    const file = join(folder, 'si.ts');
    writeFileSync(file, source, 'utf8');
    const result = new Map(leaves(await loadLocale(file, siExport)));
    const keys = leaves(en).map(([key]) => key);
    const missing = keys.filter((key) => !result.has(key));
    if (missing.length || result.size !== keys.length) {
      throw new Error(`the new si.ts lost or gained keys: ${missing.slice(0, 5).join(', ')}`);
    }
    for (const [key, text] of changes) {
      if (result.get(key) !== text) throw new Error(`${key} does not read back as reviewed`);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export async function importReview({ csv, target, dryRun, app = 'wallet', log = console.log }) {
  const { enExport, siExport } = appOf(app);
  const en = await loadLocale(join(dirname(target), 'en.ts'), enExport);
  const si = await loadLocale(target, siExport);
  const plan = planReview(readReviewCsv(readFileSync(csv, 'utf8')), en, si);
  const before = readFileSync(target, 'utf8');
  const applied = applyReview(before, plan);
  const after = await format(applied, target);
  await verify(after, target, en, plan.changes, siExport);
  const write = !dryRun && (plan.changes.size > 0 || plan.approved.size > 0) && after !== before;
  if (write) writeFileSync(target, after, 'utf8');

  log(`Review import${dryRun ? ' (dry run: nothing written)' : ''}: ${relative(ROOT, csv) || csv}`);
  log(
    `  rows: ${plan.counts.changed} changed, ${plan.counts.approved} approved, ${plan.counts.pending} pending, ${plan.refused.length} refused`,
  );
  log(
    `  si.ts: ${plan.changes.size} text(s) replaced, review markers ${markerCount(before)} → ${markerCount(after)}${write ? '' : ' (not written)'}`,
  );
  for (const r of plan.refused) log(`  REFUSED line ${r.line} ${r.key}: ${r.reason}`);
  if (markerCount(after) === 0) {
    log(
      '  No review marker left: remove the "// needs native-speaker review" header of si.ts and its check in the app\'s i18n test.',
    );
  }
  return { ...plan, written: write, after };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      app: { type: 'string', default: 'wallet' },
      csv: { type: 'string' },
      target: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  const app = appOf(values.app);
  const result = await importReview({
    app: values.app,
    csv: resolve(values.csv ?? join(ROOT, 'docs', 'i18n', 'review', `${app.sheet}.csv`)),
    target: resolve(values.target ?? join(ROOT, app.locales, 'si.ts')),
    dryRun: values['dry-run'],
  });
  process.exitCode = result.refused.length > 0 ? 1 : 0;
}
