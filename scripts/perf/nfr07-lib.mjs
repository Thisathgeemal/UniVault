/**
 * The pure parts of the NFR-07 tools (Decision 067), without a network or crypto-core, so they can be tested with plain
 * `node --test` (npm run test:perf): the benchmark's command line, templates, Server-Timing reader, default claims, pacing
 * and CSV; the report's readers of the three input kinds (automated CSV, the wallet's export, the portal's copy).
 */
import { join, resolve, dirname } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** What each --template means: the verification template, its staff, and the credential the wallet holds. */
export const TEMPLATES = {
  employment: {
    templateId: 'employment-verification',
    credential: {
      issuerId: 'employer-a',
      domain: 'serendib-trading.example',
      credentialType: 'EmploymentCredential',
      seedFile: 'employees.json',
    },
  },
  'kyc-v2': {
    templateId: 'kyc-verification',
    credential: {
      issuerId: 'bank-a',
      domain: 'bank-a.example',
      credentialType: 'KYCCredential',
      seedFile: 'customers.json',
      seedRecordId: 'KYC-REC-0004',
    },
  },
  age: {
    templateId: 'age-verification',
    credential: {
      issuerId: 'bank-a',
      domain: 'bank-a.example',
      credentialType: 'KYCCredential',
      seedFile: 'customers.json',
      seedRecordId: 'KYC-REC-0004',
    },
  },
};
/** UniVault Demo Bank's verifier officer: the seed enables all three templates for it (backend/seed-data/verifiers.json). */
export const VERIFIER_STAFF = 'verifier-officer@bank-a.example';
/** The development seed's documented default (backend/src/db/cli.ts); used only when neither flag nor env gives one. */
export const DEV_SEED_PASSWORD = 'UniVault-Dev-2026!';
export const TERMINAL = new Set(['verified', 'rejected', 'declined', 'expired', 'cancelled']);

export const CSV_COLUMNS = [
  'run',
  'template',
  'credential_type',
  'started_at',
  'create_ms',
  'fetch_verify_ms',
  'request_object_server_ms',
  'p3_ms',
  'p4_ms',
  'handling_ms',
  'terminal_ms',
  'outcome',
  'final_state',
  // Decision 082: the stored anomaly result of the run's verification (from the result endpoint, after the run):
  // scored:normal | scored:suspicious | not_scored:<reason> | none; and the AI call's wall time inside the handling
  'anomaly_status',
  'anomaly_latency_ms',
];
/** The columns before the anomaly ones (CSVs written before Decision 082 are still read: no anomaly data). */
const LEGACY_COLUMNS = CSV_COLUMNS.slice(0, -2);

export class UsageError extends Error {}

/** The command line, checked; throws UsageError. */
export function parseArgs(argv, env = process.env) {
  const options = {
    runs: 200,
    warmup: 5,
    baseUrl: 'http://localhost:4000',
    template: 'employment',
    password: env.SEED_STAFF_PASSWORD || DEV_SEED_PASSWORD,
    verificationLimit: 60,
    statusLimit: 120,
    out: join(ROOT, 'perf-results', 'auto'),
  };
  const ints = {
    '--runs': ['runs', 1, 10_000],
    '--warmup': ['warmup', 0, 100],
    '--verification-limit': ['verificationLimit', 2, 100_000],
    '--status-limit': ['statusLimit', 1, 100_000],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--'))
      throw new UsageError(`${flag} needs a value`);
    i += 1;
    if (flag in ints) {
      const [key, min, max] = ints[flag];
      const n = Number(value);
      if (!Number.isInteger(n) || n < min || n > max)
        throw new UsageError(`${flag} must be a whole number from ${min} to ${max}`);
      options[key] = n;
    } else if (flag === '--base-url') {
      let url;
      try {
        url = new URL(value);
      } catch {
        throw new UsageError(
          '--base-url must be an http(s) address, e.g. http://192.168.1.20:4000',
        );
      }
      if (!/^https?:$/.test(url.protocol)) throw new UsageError('--base-url must be http or https');
      options.baseUrl = url.origin; // the backend's origin; /api/v1 is added here
    } else if (flag === '--template') {
      if (!(value in TEMPLATES))
        throw new UsageError(`--template must be one of ${Object.keys(TEMPLATES).join(', ')}`);
      options.template = value;
    } else if (flag === '--password') options.password = value;
    else if (flag === '--out') options.out = resolve(value);
    else throw new UsageError(`unknown option ${flag}`);
  }
  return options;
}

/** `Server-Timing: <metric>;dur=<ms>` → ms (a number), or null when the header or the metric is missing. */
export function serverTimingMs(header, metric) {
  if (!header) return null;
  for (const part of header.split(',')) {
    const [name, ...params] = part.trim().split(';');
    if (name !== metric) continue;
    const dur = params.map((p) => p.trim()).find((p) => p.startsWith('dur='));
    const ms = dur ? Number(dur.slice(4)) : Number.NaN;
    return Number.isFinite(ms) && ms >= 0 ? ms : null;
  }
  return null;
}

/** The claim NAMES the wallet discloses by default: the smallest claim set (optional claims off, Decision 047), else all. */
export function defaultClaims(dcql) {
  const query = dcql.credentials[0];
  const names = (ids) =>
    query.claims.filter((c) => ids === null || ids.includes(c.id)).map((c) => c.path[0]);
  const sets = query.claim_sets;
  return sets?.length ? names(sets[sets.length - 1]) : names(null);
}

/** A CSV cell (numbers with up to 3 decimals). */
const cell = (v) =>
  v === null || v === undefined
    ? ''
    : typeof v === 'number'
      ? String(Math.round(v * 1000) / 1000)
      : String(v);
export const toCsv = (rows) =>
  `${[CSV_COLUMNS.join(','), ...rows.map((r) => CSV_COLUMNS.map((c) => cell(r[c])).join(','))].join('\n')}\n`;

/** Spaces calls: each wait() returns no earlier than `intervalMs` after the previous one returned. */
export function pacer(intervalMs, clock = () => performance.now(), sleep = delay) {
  let last = -Infinity;
  return async () => {
    const wait = last + intervalMs - clock();
    if (wait > 0) await sleep(wait);
    last = clock();
  };
}
const delay = (ms) => new Promise((done) => setTimeout(done, ms));

// ---------------------------------------------------------------------------------------------
// Readers of the report's inputs (every one checked: a file of another kind is refused, never half read)

export class InputError extends Error {}

const NUMBER_COLUMNS = CSV_COLUMNS.filter((c) => c.endsWith('_ms') || c === 'run');

/** An automated CSV (exactly CSV_COLUMNS, or the older columns without the anomaly ones); numbers as numbers, empty cells as null. */
export function parseAutoCsv(text, name = 'csv') {
  const lines = text.replace(/\r\n/g, '\n').trim().split('\n');
  const columns =
    lines[0] === CSV_COLUMNS.join(',')
      ? CSV_COLUMNS
      : lines[0] === LEGACY_COLUMNS.join(',')
        ? LEGACY_COLUMNS
        : null;
  if (columns === null)
    throw new InputError(`${name}: not an NFR-07 benchmark CSV (unexpected header)`);
  return lines.slice(1).map((line, i) => {
    const cells = line.split(',');
    if (cells.length !== columns.length)
      throw new InputError(
        `${name}: line ${i + 2} has ${cells.length} cells, not ${columns.length}`,
      );
    const row = { anomaly_status: '', anomaly_latency_ms: null };
    columns.forEach((column, j) => {
      const raw = cells[j];
      if (NUMBER_COLUMNS.includes(column)) {
        const n = raw === '' ? null : Number(raw);
        if (n !== null && !Number.isFinite(n))
          throw new InputError(`${name}: line ${i + 2}: ${column} is not a number`);
        row[column] = n;
      } else row[column] = raw;
    });
    return row;
  });
}

const PHONE_FIELDS = ['p1Ms', 'readingMs', 'p2Ms', 'p3Ms', 'p4Ms'];
/** The wallet's Export (Diagnostics → Performance log): { kind: 'univault-nfr07-phone', version: 1, runs }. */
export function parsePhoneExport(text, name = 'phone') {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new InputError(`${name}: not JSON`);
  }
  if (doc?.kind !== 'univault-nfr07-phone' || doc.version !== 1 || !Array.isArray(doc.runs))
    throw new InputError(`${name}: not a wallet performance log export`);
  for (const [i, run] of doc.runs.entries()) {
    const ok =
      run &&
      typeof run.cold === 'boolean' &&
      typeof run.outcome === 'string' &&
      PHONE_FIELDS.every((f) => run[f] === null || (Number.isInteger(run[f]) && run[f] >= 0));
    if (!ok) throw new InputError(`${name}: run ${i + 1} is not a performance log entry`);
  }
  return doc.runs;
}

/** The portal's "Copy timings": { kind: 'univault-nfr07-portal', version: 1, timings }. */
export function parsePortalExport(text, name = 'portal') {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new InputError(`${name}: not JSON`);
  }
  if (doc?.kind !== 'univault-nfr07-portal' || doc.version !== 1 || !Array.isArray(doc.timings))
    throw new InputError(`${name}: not a portal timings copy`);
  for (const [i, t] of doc.timings.entries())
    if (!t || !Number.isFinite(t.p6Ms) || t.p6Ms < 0 || typeof t.reference !== 'string')
      throw new InputError(`${name}: timing ${i + 1} is not a display timing`);
  return doc.timings;
}

export const repoPath = (file) => join(ROOT, file);
