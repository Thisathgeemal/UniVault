/**
 * Analytics commands (Decision 062, docs/analytics/verification-events.md). Run from backend/:
 *
 *   npm run analytics:export -- --from <date> --to <date> [--format csv|jsonl] --out <path> [--keep-org-ids]
 *       verification events of the period (dates: YYYY-MM-DD, UTC, `to` inclusive; or ISO instants), pseudonymised
 *       (per-export pseudonyms for organisations and sessions) unless --keep-org-ids, plus <path>.dictionary.json
 *   npm run analytics:verify-chain
 *       recomputes every hash chain from its checkpoint; prints OK or the first broken event; exit code 1 if broken
 *   npm run analytics:generate-synthetic -- --days 30 --orgs 5 --anomaly-rate 0.03 --seed 42 --out <path>
 *       [--format csv|jsonl] [--end <date>]   a labelled SYNTHETIC dataset (no database), plus its dictionary
 *
 * export and verify-chain read the database: with PGlite (pglite://, single process) the backend must be stopped,
 * which they check first (refused while something answers on PORT). Nothing here prints an event's content: counts,
 * chain names, event ids and file paths only. Write output under backend/analytics-out/ (git-ignored).
 */
import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { and, asc, desc, gte, inArray, lt } from 'drizzle-orm';
import { loadConfig, type AppConfig } from '../config/env.js';
import { createDatabase, PGLITE_PREFIX, type Database } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { flaggedEventReviews, verificationEvents } from '../db/schema.js';
import { backendIsRunning } from '../lib/backend-running.js';
import { verifyEventChains } from '../services/verification-events.js';
import {
  createPseudonymiser,
  dataDictionary,
  datasetRow,
  EXPORT_COLUMN_NAMES,
  formatRows,
  SYNTHETIC_COLUMN_NAMES,
  type DatasetRow,
} from './dataset.js';
import { ANOMALY_TYPES, generateSynthetic } from './synthetic.js';

export class UsageError extends Error {}

type Args = Map<string, string | true>;

/** --name value and --flag pairs; anything else is a usage error. */
export function parseArgs(argv: readonly string[]): Args {
  const args: Args = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i]!;
    if (!/^--[a-z][a-z-]*$/.test(name)) throw new UsageError(`unexpected argument ${name}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) args.set(name.slice(2), true);
    else {
      args.set(name.slice(2), value);
      i += 1;
    }
  }
  return args;
}

const text = (args: Args, name: string): string | undefined => {
  const value = args.get(name);
  if (value === true) throw new UsageError(`--${name} needs a value`);
  return value;
};
const required = (args: Args, name: string): string => {
  const value = text(args, name);
  if (value === undefined) throw new UsageError(`--${name} is required`);
  return value;
};
const allowOnly = (args: Args, names: readonly string[]) => {
  for (const name of args.keys())
    if (!names.includes(name)) throw new UsageError(`unknown option --${name}`);
};
const formatOf = (args: Args): 'csv' | 'jsonl' => {
  const format =
    text(args, 'format') ?? (required(args, 'out').endsWith('.jsonl') ? 'jsonl' : 'csv');
  if (format !== 'csv' && format !== 'jsonl') throw new UsageError('--format must be csv or jsonl');
  return format;
};
const number = (args: Args, name: string, fallback: number): number => {
  const value = text(args, name);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new UsageError(`--${name} must be a number`);
  return parsed;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A date (UTC day; `end` = the day after, so `to` is inclusive) or an ISO instant with an offset. */
export function instantOf(value: string, end: boolean): Date {
  if (DATE.test(value)) {
    const day = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value)
      throw new UsageError(`not a date: ${value}`);
    return end ? new Date(day.getTime() + 86_400_000) : day;
  }
  if (
    !/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(value) ||
    Number.isNaN(Date.parse(value))
  )
    throw new UsageError(`not a date or an ISO instant with an offset: ${value}`);
  return new Date(value);
}

async function writeWithDictionary(
  out: string,
  content: string,
  dictionary: object,
): Promise<{ file: string; dictionary: string }> {
  const file = resolve(out);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
  const sidecar = `${file}.dictionary.json`;
  await writeFile(sidecar, `${JSON.stringify(dictionary, null, 2)}\n`, 'utf8');
  return { file, dictionary: sidecar };
}

/** The events of [from, to), oldest first, as dataset rows (pseudonymised unless keepIds). Read in pages. */
export async function exportRows(
  database: Database,
  options: { from: Date; to: Date; keepIds: boolean; pageSize?: number },
): Promise<DatasetRow[]> {
  const pseudonym = options.keepIds ? null : createPseudonymiser();
  const pageSize = options.pageSize ?? 2000;
  const rows: DatasetRow[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await database.db
      .select()
      .from(verificationEvents)
      .where(
        and(
          gte(verificationEvents.occurredAt, options.from),
          lt(verificationEvents.occurredAt, options.to),
        ),
      )
      .orderBy(
        asc(verificationEvents.occurredAt),
        asc(verificationEvents.chainKey),
        asc(verificationEvents.chainSeq),
      )
      .limit(pageSize)
      .offset(offset);
    // the latest review of each flagged event of the page (Decision 089): labels only
    const ids = page.map((event) => event.id);
    const reviews = new Map<string, { decision: string; category: string }>();
    if (ids.length > 0)
      for (const review of await database.db
        .selectDistinctOn([flaggedEventReviews.eventId], {
          eventId: flaggedEventReviews.eventId,
          decision: flaggedEventReviews.decision,
          category: flaggedEventReviews.category,
        })
        .from(flaggedEventReviews)
        .where(inArray(flaggedEventReviews.eventId, ids))
        .orderBy(flaggedEventReviews.eventId, desc(flaggedEventReviews.id)))
        reviews.set(review.eventId, { decision: review.decision, category: review.category });
    rows.push(...page.map((event) => datasetRow(event, pseudonym, reviews.get(event.id) ?? null)));
    if (page.length < pageSize) return rows;
  }
}

export interface CliDeps {
  /** Default: from DATABASE_URL (migrated first). */
  database?: Database;
  config?: Pick<AppConfig, 'DATABASE_URL' | 'PORT'>;
  print?: (line: string) => void;
  now?: () => Date;
}

/** Runs one command; resolves with the exit code. */
export async function runCli(argv: readonly string[], deps: CliDeps = {}): Promise<number> {
  const print = deps.print ?? ((line: string) => console.log(line));
  const now = deps.now ?? (() => new Date());
  const [command, ...rest] = argv;
  const args = parseArgs(rest);

  if (command === 'generate-synthetic') {
    allowOnly(args, ['days', 'orgs', 'anomaly-rate', 'seed', 'out', 'format', 'end']);
    const format = formatOf(args);
    const end = text(args, 'end');
    const { rows, summary } = generateSynthetic({
      days: number(args, 'days', 30),
      orgs: number(args, 'orgs', 5),
      anomalyRate: number(args, 'anomaly-rate', 0.03),
      seed: number(args, 'seed', 42),
      ...(end ? { end: instantOf(end, false) } : {}),
    });
    const written = await writeWithDictionary(
      required(args, 'out'),
      formatRows(rows, SYNTHETIC_COLUMN_NAMES, format),
      dataDictionary({
        columns: SYNTHETIC_COLUMN_NAMES,
        kind: 'synthetic',
        pseudonymised: true,
        rows: rows.length,
        generatedAt: new Date(summary.to),
        extra: { summary },
      }),
    );
    print(
      `SYNTHETIC verification events (not real data; is_synthetic = true), ${summary.from} to ${summary.to}`,
    );
    print(`  rows           ${summary.rows} (${summary.sessions} sessions)`);
    print(`  normal rows    ${summary.normalRows}`);
    print(
      `  anomaly rows   ${summary.anomalyRows} (${(summary.anomalyShare * 100).toFixed(2)} % of all rows)`,
    );
    for (const type of ANOMALY_TYPES)
      print(
        `    ${type.padEnd(20)} ${String(summary.byType[type].episodes).padStart(3)} episodes ${String(summary.byType[type].rows).padStart(6)} rows`,
      );
    print(`  written        ${written.file}`);
    print(`  dictionary     ${written.dictionary}`);
    return 0;
  }

  if (command !== 'export' && command !== 'verify-chain')
    throw new UsageError('command: export | verify-chain | generate-synthetic');
  if (command === 'export') allowOnly(args, ['from', 'to', 'format', 'out', 'keep-org-ids']);
  else allowOnly(args, []);

  const config = deps.config ?? loadConfig();
  if (
    !deps.database &&
    config.DATABASE_URL.startsWith(PGLITE_PREFIX) &&
    (await backendIsRunning(config.PORT))
  )
    throw new UsageError(
      `The backend answers on port ${config.PORT}: stop it first (the embedded PGlite database is single-process).`,
    );
  const database = deps.database ?? (await createDatabase(config.DATABASE_URL));
  try {
    if (!deps.database) await runMigrations(database);
    if (command === 'verify-chain') {
      const reports = await verifyEventChains(database.db);
      if (reports.length === 0) print('No verification events yet: nothing to verify.');
      for (const report of reports)
        print(
          report.ok
            ? `  OK      ${report.chainKey.padEnd(24)} ${report.events} events after the checkpoint`
            : `  BROKEN  ${report.chainKey.padEnd(24)} ${report.problem}${report.brokenEventId ? ` at event ${report.brokenEventId}` : ''} (${report.events} events fine before it)`,
        );
      const broken = reports.filter((r) => !r.ok).length;
      print(
        broken === 0
          ? `result: all ${reports.length} chains OK`
          : `result: ${broken} chain(s) BROKEN`,
      );
      return broken === 0 ? 0 : 1;
    }
    const from = instantOf(required(args, 'from'), false);
    const to = instantOf(required(args, 'to'), true);
    if (from >= to) throw new UsageError('--from must be before --to');
    const format = formatOf(args);
    const keepIds = args.get('keep-org-ids') === true;
    const rows = await exportRows(database, { from, to, keepIds });
    const written = await writeWithDictionary(
      required(args, 'out'),
      formatRows(rows, EXPORT_COLUMN_NAMES, format),
      dataDictionary({
        columns: EXPORT_COLUMN_NAMES,
        kind: 'export',
        pseudonymised: !keepIds,
        rows: rows.length,
        generatedAt: now(),
        extra: { from: from.toISOString(), to: to.toISOString() },
      }),
    );
    print(`Verification events ${from.toISOString()} to ${to.toISOString()} (to exclusive)`);
    print(`  rows        ${rows.length}`);
    print(
      `  ids         ${keepIds ? 'KEPT (--keep-org-ids): handle as personal-data-adjacent' : 'pseudonymised for this export'}`,
    );
    print(`  written     ${written.file}`);
    print(`  dictionary  ${written.dictionary}`);
    return 0;
  } finally {
    if (!deps.database) await database.close();
  }
}

/* v8 ignore start -- the process entry point: runCli() is what the tests call */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(error instanceof UsageError ? `analytics: ${error.message}` : error);
      process.exitCode = error instanceof UsageError ? 2 : 1;
    });
}
/* v8 ignore stop */
