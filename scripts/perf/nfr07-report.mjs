/**
 * NFR-07 REPORT (Decision 067): reads the phone's, the benchmark's and the portal's timings, computes the statistics of the
 * measurement plan (§7) and writes
 *   docs/testing/performance/nfr-07-performance-report.md   (commit it: tables, PASS / FAIL per target, discussion)
 *   perf-results/nfr-07-report.html                         (git-ignored: box plots and histograms, inline SVG, no CDN)
 *
 *   npm run perf:report -- [--phone <json…>] [--auto <csv…>] [--portal <json…>]
 *                          [--phone-model "<model>"] [--android "<version>"] [--expo-go "<version>"] [--network "<text>"]
 *                          [--out-md <file>] [--out-html <file>]
 *
 * Every input is checked (nfr07-lib.mjs readers); a missing kind is reported as "not measured", never invented. The
 * system-time target is judged on the PHONE runs; without them the automated runs are shown as a PROXY, marked as such.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lightColors as C } from '../../portal-ui/src/tokens.ts';
import {
  InputError,
  parseAutoCsv,
  parsePhoneExport,
  parsePortalExport,
  ROOT,
} from './nfr07-lib.mjs';
import { boxStats, histogram, perRunSum, summarize } from './nfr07-stats.mjs';

/** The operational targets (measurement plan §3), in ms. */
export const TARGETS = {
  systemMedian: 3000,
  systemP95: 5000,
  verifierMedian: 3000,
};

export class UsageError extends Error {}

export function parseArgs(argv) {
  const options = {
    phone: [],
    auto: [],
    portal: [],
    phoneModel: null,
    android: null,
    expoGo: null,
    network: 'home Wi-Fi LAN (phone and PC on the same network)',
    outMd: resolve(ROOT, 'docs/testing/performance/nfr-07-performance-report.md'),
    outHtml: resolve(ROOT, 'perf-results/nfr-07-report.html'),
  };
  const lists = { '--phone': 'phone', '--auto': 'auto', '--portal': 'portal' };
  const texts = {
    '--phone-model': 'phoneModel',
    '--android': 'android',
    '--expo-go': 'expoGo',
    '--network': 'network',
  };
  let list = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg in lists) list = lists[arg];
    else if (arg in texts || arg === '--out-md' || arg === '--out-html') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--'))
        throw new UsageError(`${arg} needs a value`);
      i += 1;
      list = null;
      if (arg === '--out-md') options.outMd = resolve(value);
      else if (arg === '--out-html') options.outHtml = resolve(value);
      else options[texts[arg]] = value;
    } else if (arg.startsWith('--')) throw new UsageError(`unknown option ${arg}`);
    else if (list) options[list].push(resolve(arg));
    else throw new UsageError(`${arg}: give --phone, --auto or --portal before the files`);
  }
  if (options.phone.length + options.auto.length + options.portal.length === 0)
    throw new UsageError('no input: give at least one of --phone, --auto, --portal');
  return options;
}

// ---------------------------------------------------------------------------------------------
// Analysis (pure: tested)

const PHONE_METRICS = [
  ['P1 scan → review ready', 'p1Ms'],
  ['Reading (human, not judged)', 'readingMs'],
  ['P2 authorisation (human, not judged)', 'p2Ms'],
  ['P3 createPresentation', 'p3Ms'],
  ['P4 submission round trip', 'p4Ms'],
  ['**System time** (P1 + P3 + P4)', 'system'],
  ['Holder-visible (P1 + reading + P2 + P3 + P4)', 'holderVisible'],
];
const AUTO_METRICS = [
  ['Create session (staff)', 'create_ms'],
  ['Fetch + verify request object (P1 without the screen)', 'fetch_verify_ms'],
  ['Request object built (server, Server-Timing)', 'request_object_server_ms'],
  ['P3 createPresentation (Node)', 'p3_ms'],
  ['P4 submission round trip', 'p4_ms'],
  ['P5 backend handling (Server-Timing)', 'handling_ms'],
  ['POST start → final status seen by staff', 'terminal_ms'],
  ['**System time proxy** (fetch + verify + P3 + P4)', 'system'],
];

/** Per run: the derived metrics added (per-run sums, never sums of medians). */
export function phoneRows(runs) {
  return runs.map((run) => ({
    ...run,
    system: perRunSum(run, ['p1Ms', 'p3Ms', 'p4Ms']),
    holderVisible: perRunSum(run, ['p1Ms', 'readingMs', 'p2Ms', 'p3Ms', 'p4Ms']),
  }));
}
export function autoRows(rows) {
  return rows.map((row) => ({
    ...row,
    system: perRunSum(row, ['fetch_verify_ms', 'p3_ms', 'p4_ms']),
  }));
}

/** Verifier-visible per portal timing: P6 + the median P5 (the two are not linked per session; plan §9). */
export function verifierVisible(timings, p5Median) {
  return timings.map((t) => (p5Median === null ? null : t.p6Ms + p5Median));
}

/** PASS / FAIL / not measured for one target. */
export function judge(value, limit) {
  if (value === null || value === undefined) return 'NOT MEASURED';
  return value <= limit ? 'PASS' : 'FAIL';
}

/**
 * The added latency of anomaly scoring (Decision 082): runs whose verification was scored (AI on) against runs with
 * scoring disabled (AI off), from the same benchmark. `scoring` = the AI call's own wall time inside the handling
 * (stored with the result); `added` = the difference of the P5 handling medians / p95s, on − off (two independent
 * samples: a difference of statistics, not a per-run difference).
 */
export function anomalyLatency(rows) {
  const on = rows.filter((r) => String(r.anomaly_status).startsWith('scored'));
  const off = rows.filter((r) => r.anomaly_status === 'not_scored:disabled');
  const handlingOn = summarize(on.map((r) => r.handling_ms));
  const handlingOff = summarize(off.map((r) => r.handling_ms));
  const diff = (a, b) => (a === null || b === null ? null : a - b);
  return {
    measured: rows.some((r) => r.anomaly_status !== '' && r.anomaly_status !== undefined),
    statuses: countBy(
      rows.filter((r) => r.anomaly_status),
      (r) => r.anomaly_status,
    ),
    scoring: summarize(on.map((r) => r.anomaly_latency_ms)),
    systemOn: summarize(autoRows(on).map((r) => r.system)),
    systemOff: summarize(autoRows(off).map((r) => r.system)),
    handlingOn,
    handlingOff,
    added: {
      median: diff(handlingOn.median, handlingOff.median),
      p95: diff(handlingOn.p95, handlingOff.p95),
    },
  };
}

/** Everything the report says, from the parsed inputs. */
export function analyse({ phone, auto, portal }) {
  const p = phoneRows(phone);
  const a = autoRows(auto);
  const metricTable = (rows, metrics) =>
    metrics.map(([label, key]) => ({ label, key, stats: summarize(rows.map((r) => r[key])) }));
  const groups = (rows, keyOf) => {
    const out = new Map();
    for (const row of rows) {
      const k = keyOf(row);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(row);
    }
    return [...out.entries()].sort(([x], [y]) => String(x).localeCompare(String(y)));
  };

  const phoneSystem = summarize(p.map((r) => r.system));
  const phoneWarm = summarize(p.filter((r) => !r.cold).map((r) => r.system));
  const autoSystem = summarize(a.map((r) => r.system));
  const p5 = summarize(a.map((r) => r.handling_ms));
  const p6 = summarize(portal.map((t) => t.p6Ms));
  const vv = summarize(verifierVisible(portal, p5.median));

  const onPhone = phoneSystem.n > 0;
  const basis = onPhone ? phoneSystem : autoSystem;
  return {
    phone: {
      n: p.length,
      metrics: metricTable(p, PHONE_METRICS),
      byColdWarm: groups(p, (r) => (r.cold ? 'cold' : 'warm')).map(([k, rows]) => ({
        group: k,
        metrics: metricTable(
          rows,
          PHONE_METRICS.filter(([, key]) => ['p1Ms', 'p3Ms', 'p4Ms', 'system'].includes(key)),
        ),
      })),
      byTemplate: groups(p, (r) => r.templateId ?? 'unknown').map(([k, rows]) => ({
        group: k,
        metrics: metricTable(
          rows,
          PHONE_METRICS.filter(([, key]) => ['p1Ms', 'p3Ms', 'p4Ms', 'system'].includes(key)),
        ),
      })),
      outcomes: countBy(p, (r) => r.outcome),
      apps: [...new Set(p.map((r) => `${r.platform} ${r.appVersion}`))],
      rows: p,
    },
    auto: {
      n: a.length,
      metrics: metricTable(a, AUTO_METRICS),
      byTemplate: groups(a, (r) => r.template).map(([k, rows]) => ({
        group: k,
        metrics: metricTable(
          rows,
          AUTO_METRICS.filter(([, key]) =>
            ['fetch_verify_ms', 'p3_ms', 'p4_ms', 'handling_ms', 'system'].includes(key),
          ),
        ),
      })),
      outcomes: countBy(a, (r) => r.outcome),
      rows: a,
    },
    portal: { n: portal.length, p6, rows: portal },
    ai: anomalyLatency(a),
    p5,
    verifierVisible: vv,
    targets: {
      basis: onPhone ? 'phone' : a.length > 0 ? 'automated proxy' : 'none',
      systemMedian: {
        value: basis.median,
        limit: TARGETS.systemMedian,
        verdict: judge(basis.median, TARGETS.systemMedian),
      },
      systemP95: {
        value: basis.p95,
        limit: TARGETS.systemP95,
        verdict: judge(basis.p95, TARGETS.systemP95),
      },
      systemWarmMedian: onPhone
        ? { value: phoneWarm.median, verdict: judge(phoneWarm.median, TARGETS.systemMedian) }
        : null,
      verifierMedian: {
        value: vv.median,
        limit: TARGETS.verifierMedian,
        verdict: judge(vv.median, TARGETS.verifierMedian),
      },
    },
  };
}

function countBy(rows, keyOf) {
  const out = {};
  for (const row of rows) out[keyOf(row)] = (out[keyOf(row)] ?? 0) + 1;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Markdown

const f = (v, digits = 1) => (v === null || v === undefined ? '–' : v.toFixed(digits));
const statsHeader =
  '| Metric | n | Mean | Median | p95 | Min | Max | SD | 95 % CI of the mean |\n| --- | --: | --: | --: | --: | --: | --: | --: | --- |';
const statsRow = ({ label, stats: s }) =>
  `| ${label} | ${s.n} | ${f(s.mean)} | ${f(s.median)} | ${f(s.p95)} | ${f(s.min)} | ${f(s.max)} | ${f(s.sd)} | ${s.ciLow === null ? '–' : `${f(s.ciLow)} – ${f(s.ciHigh)}`} |`;
const table = (metrics) => [statsHeader, ...metrics.map(statsRow)].join('\n');
const verdictWord = (v) =>
  v === 'PASS' ? '✅ PASS' : v === 'FAIL' ? '❌ FAIL' : '⚪ NOT MEASURED';

export function renderMarkdown(result, env, inputs) {
  const t = result.targets;
  const lines = [];
  const out = (s = '') => lines.push(s);
  out('# NFR-07 performance report: end-to-end verification time');
  out();
  out(
    '> **Generated** by `npm run perf:report` (scripts/perf/nfr07-report.mjs) — do not edit by hand; re-run it with the inputs below. Method: [nfr-07-measurement-plan.md](nfr-07-measurement-plan.md), Decision 067.',
  );
  out();
  out('## 1. Verdict');
  out();
  out(
    `Basis of the system-time target: **${t.basis}**${t.basis === 'automated proxy' ? ' (no phone runs were given: the target is NOT yet judged on the phone; the automated figures are a lower bound without the phone, the screen and Expo Go)' : ''}.`,
  );
  out();
  out('| Target | Limit | Measured | Verdict |');
  out('| --- | --: | --: | --- |');
  out(
    `| System time, median | ≤ ${t.systemMedian.limit} ms | ${f(t.systemMedian.value)} ms | ${verdictWord(t.systemMedian.verdict)} |`,
  );
  out(
    `| System time, p95 | ≤ ${t.systemP95.limit} ms | ${f(t.systemP95.value)} ms | ${verdictWord(t.systemP95.verdict)} |`,
  );
  if (t.systemWarmMedian)
    out(
      `| System time, median of warm runs (information) | ≤ ${TARGETS.systemMedian} ms | ${f(t.systemWarmMedian.value)} ms | ${verdictWord(t.systemWarmMedian.verdict)} |`,
    );
  out(
    `| Verifier-visible (P5 + P6), median | ≤ ${t.verifierMedian.limit} ms | ${f(t.verifierMedian.value)} ms | ${verdictWord(t.verifierMedian.verdict)} |`,
  );
  out();
  out('Human time (reading the request, biometric / PIN) is reported but never judged (plan §3).');
  out();
  out('## 2. Environment');
  out();
  out('| | |');
  out('| --- | --- |');
  out(`| Commit | \`${env.commit}\` |`);
  out(`| Generated | ${env.generatedAt} |`);
  out(
    `| PC (report) | ${env.cpu} (${env.cores} logical cores), ${env.ramGiB} GiB RAM, ${env.os} |`,
  );
  out(`| Node.js | ${env.node} |`);
  for (const a of env.autoEnvironments)
    out(
      `| Benchmark run (${a.template}) | commit \`${a.commit}\`, ${a.cpu}, ${a.ramGiB} GiB, Node ${a.node}, ${a.runs} runs after ${a.warmup} warm-up, backend ${a.backendHost} |`,
    );
  out(`| Phone | ${env.phoneModel ?? 'not given (--phone-model)'} |`);
  out(`| Android | ${env.android ?? 'not given (--android)'} |`);
  out(
    `| Expo Go | ${env.expoGo ?? 'not given (--expo-go)'}; JavaScript bundle in development mode |`,
  );
  out(
    `| Wallet build(s) in the log | ${result.phone.apps.length ? result.phone.apps.join(', ') : '–'} |`,
  );
  out(`| Network | ${env.network} |`);
  out(`| Backend | \`npm run dev\` on the development PC (PGlite on disk), Server-Timing on |`);
  out();
  out(
    '**Inputs:** ' +
      (inputs.length ? inputs.map((i) => `\`${i}\``).join(', ') : 'none') +
      ' (in `perf-results/`, git-ignored).',
  );
  out();
  out('## 3. Method (summary)');
  out();
  out(
    "- **Phone:** the wallet's dev-only performance log (Diagnostics), `performance.now()`; P1 = QR decoded → review drawn with the vault's matches, P2 = Share → authorised, P3 = createPresentation, P4 = POST → answer read. The first verification after the app starts is **cold**.",
  );
  out(
    '- **Automated:** `npm run perf:e2e` (Node programmatic wallet, synthetic credentials, real HTTP against the running backend; warm-up runs excluded; rate limits respected by pacing outside the measured spans).',
  );
  out(
    '- **Portal:** dev-only display log; P6 = server `completed_at` → result drawn, on the server clock (offset from the status poll).',
  );
  out(
    '- **Statistics:** median, p95 by nearest rank, sample SD, 95 % CI of the mean (Student t below n = 30); derived metrics per run.',
  );
  out();
  out('## 4. Results');
  out();
  out(`### 4.1 Phone (n = ${result.phone.n})`);
  out();
  if (result.phone.n === 0)
    out(
      'Not measured yet: no `--phone` export was given (tester guide: docs/dev-log/evidence/s3-nfr07-performance-guide.md).',
    );
  else {
    out(table(result.phone.metrics));
    out();
    out(
      `Outcomes: ${Object.entries(result.phone.outcomes)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}.`,
    );
    out();
    out('#### Cold vs warm');
    for (const g of result.phone.byColdWarm) {
      out();
      out(`**${g.group}**`);
      out();
      out(table(g.metrics));
    }
    out();
    out('#### Per template');
    for (const g of result.phone.byTemplate) {
      out();
      out(`**${g.group}**`);
      out();
      out(table(g.metrics));
    }
  }
  out();
  out(`### 4.2 Automated benchmark (n = ${result.auto.n})`);
  out();
  if (result.auto.n === 0) out('Not measured: no `--auto` CSV was given.');
  else {
    out(table(result.auto.metrics));
    out();
    out(
      `Outcomes: ${Object.entries(result.auto.outcomes)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}.`,
    );
    for (const g of result.auto.byTemplate) {
      out();
      out(`**${g.group}**`);
      out();
      out(table(g.metrics));
    }
  }
  out();
  out(`### 4.3 Verifier side (portal n = ${result.portal.n})`);
  out();
  if (result.portal.n === 0) out('P6 not measured: no `--portal` copy was given.');
  out(
    table([
      { label: 'P5 backend handling (automated, Server-Timing)', stats: result.p5 },
      { label: 'P6 completed → result shown (portal)', stats: result.portal.p6 },
      { label: '**Verifier-visible** (P6 + median P5)', stats: result.verifierVisible },
    ]),
  );
  out();
  out('### 4.4 Anomaly scoring: added latency (Decision 082)');
  out();
  if (!result.ai.measured)
    out(
      'Not measured: the `--auto` CSVs have no anomaly columns (written before Decision 082). Run `perf:e2e` once with the AI service on and once with `AI_SCORING_ENABLED=false`, then give both CSVs.',
    );
  else {
    out(
      `Stored anomaly results: ${Object.entries(result.ai.statuses)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}.`,
    );
    out();
    out(
      table([
        { label: 'AI call inside the handling (AI on, stored latency)', stats: result.ai.scoring },
        { label: 'P5 backend handling, AI on', stats: result.ai.handlingOn },
        { label: 'P5 backend handling, AI off (disabled)', stats: result.ai.handlingOff },
        { label: 'System time proxy, AI on', stats: result.ai.systemOn },
        { label: 'System time proxy, AI off', stats: result.ai.systemOff },
      ]),
    );
    out();
    const fmt = (v) => (v === null ? 'not measured' : `${v.toFixed(1)} ms`);
    out(
      `**Added latency** (P5 handling, AI on − AI off): median ${fmt(result.ai.added.median)}, p95 ${fmt(result.ai.added.p95)}. The AI call is bounded by \`AI_SERVICE_TIMEOUT_MS\` (300 ms) and answered at once by the circuit breaker when the service is down; the outcome is the same either way (advisory only).`,
    );
  }
  out();
  out('## 5. Discussion');
  out();
  out(
    '- **Polling:** the portal asks every 2 s (Decision 042), so P6 holds up to 2 s of waiting by design (about 1 s on average) plus one round trip; it dominates the verifier-visible time. Push (WebSocket / SSE) would remove it at the cost of a connection per screen.',
  );
  out(
    "- **Expo Go development build:** the phone figures include the development-mode JavaScript bundle and Expo Go's overhead; a release build is expected to be faster (pessimistic figures).",
  );
  out(
    '- **LAN vs cloud:** P4 and P6 contain one LAN round trip of a few ms; over a mobile network to a cloud backend each round trip costs tens to hundreds of ms, P1 (two GETs) and P4 (one POST) grow accordingly.',
  );
  out(
    "- **Human time excluded:** reading the request and authorising with a biometric / PIN usually take longer than the whole system time; they are reported (holder-visible) but are the holder's, not UniVault's.",
  );
  out(
    "- **Automated vs phone:** the automated wallet runs createPresentation on a PC (JIT) and has no screen; its system time is a lower bound of the phone's.",
  );
  out();
  out('## 6. Threats to validity');
  out();
  out('- One phone, one PC, one network; no spread across devices or network conditions.');
  out('- The tester knows the flow (short reading and authorisation times; excluded anyway).');
  out(
    '- The benchmark paces requests for the rate limits: the pauses are outside the measured spans, but warm caches between runs may differ from a real counter.',
  );
  out(
    '- Verifier-visible time adds the MEDIAN backend handling to each portal timing: P5 and P6 are not linked per session (P5 is small against P6).',
  );
  out('- The clock offset of P6 has an error of up to half a status round trip.');
  out('- 20 phone runs give a p95 by nearest rank from the 19th value: indicative, not precise.');
  out();
  out('## 7. Next steps');
  out();
  out(
    '- Sprint 4/5: repeat with a **release build** (development build or store build, Hermes bytecode) and the backend on the **cloud host** over a mobile network; compare with these LAN figures.',
  );
  out(
    '- If the verifier-visible target is missed: a shorter poll while a response is expected, or push for the live screen.',
  );
  out(
    '- Link P5 and P6 per session (reference) when the portal copy is extended, instead of the median.',
  );
  out();
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------
// HTML (inline SVG; light only like the portals; colours from portal-ui/src/tokens.ts)

const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch],
  );

/** One horizontal box plot per metric on a shared ms axis, with the target as a dashed line. */
export function boxPlotSvg(title, series, target = null) {
  const rows = series.map((s) => ({ ...s, box: boxStats(s.values) })).filter((s) => s.box);
  if (rows.length === 0) return '';
  const max =
    Math.max(...rows.map((r) => Math.max(r.box.whiskerHigh, ...r.box.outliers)), target ?? 0) *
    1.08;
  const W = 760;
  const L = 250;
  const R = 24;
  const rowH = 44;
  const top = 28;
  const H = top + rows.length * rowH + 36;
  const x = (v) => L + (v / max) * (W - L - R);
  const ticks = niceTicks(max);
  const parts = [];
  parts.push(`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}" class="chart">`);
  for (const t of ticks)
    parts.push(
      `<line x1="${x(t)}" x2="${x(t)}" y1="${top - 6}" y2="${H - 30}" stroke="${C.border}" stroke-width="1"/>`,
      `<text x="${x(t)}" y="${H - 12}" text-anchor="middle" class="tick">${t}</text>`,
    );
  if (target !== null)
    parts.push(
      `<line x1="${x(target)}" x2="${x(target)}" y1="${top - 10}" y2="${H - 30}" stroke="${C.textMuted}" stroke-width="2" stroke-dasharray="6 4"/>`,
      `<text x="${x(target) + 4}" y="${top - 12}" class="tick">target ${target} ms</text>`,
    );
  rows.forEach((r, i) => {
    const y = top + i * rowH + rowH / 2;
    const b = r.box;
    const s = summarize(r.values);
    const tip = `${r.label}: n ${s.n}, median ${f(s.median)} ms, p95 ${f(s.p95)} ms, min ${f(s.min)}, max ${f(s.max)}`;
    parts.push(`<g><title>${esc(tip)}</title>`);
    parts.push(
      `<text x="${L - 10}" y="${y + 4}" text-anchor="end" class="label">${esc(r.label)}</text>`,
    );
    parts.push(
      `<line x1="${x(b.whiskerLow)}" x2="${x(b.whiskerHigh)}" y1="${y}" y2="${y}" stroke="${C.text}" stroke-width="2"/>`,
    );
    parts.push(
      `<rect x="${x(b.q1)}" y="${y - 12}" width="${Math.max(2, x(b.q3) - x(b.q1))}" height="24" rx="4" fill="${C.accent}" fill-opacity="0.25" stroke="${C.accent}" stroke-width="2"/>`,
    );
    parts.push(
      `<line x1="${x(b.median)}" x2="${x(b.median)}" y1="${y - 12}" y2="${y + 12}" stroke="${C.text}" stroke-width="2"/>`,
    );
    for (const o of b.outliers.slice(0, 200))
      parts.push(
        `<circle cx="${x(o)}" cy="${y}" r="4" fill="${C.surface}" stroke="${C.accent}" stroke-width="2"/>`,
      );
    parts.push(
      `<rect x="${L}" y="${y - rowH / 2}" width="${W - L - R}" height="${rowH}" fill="transparent"/>`,
    );
    parts.push('</g>');
  });
  parts.push('</svg>');
  return `<figure><figcaption>${esc(title)}</figcaption>${parts.join('')}</figure>`;
}

/** A histogram of one metric (bars with a 2 px gap). */
export function histogramSvg(title, values, target = null) {
  const bins = histogram(values, 20);
  if (bins.length === 0) return '';
  const W = 760;
  const H = 220;
  const L = 48;
  const B = 34;
  const top = 16;
  const maxCount = Math.max(...bins.map((b) => b.count));
  const lo = bins[0].from;
  const hi = Math.max(bins[bins.length - 1].to, target ?? 0);
  const x = (v) => L + ((v - lo) / (hi - lo || 1)) * (W - L - 16);
  const y = (c) => H - B - (c / maxCount) * (H - B - top);
  const parts = [
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}" class="chart">`,
  ];
  parts.push(
    `<line x1="${L}" x2="${W - 16}" y1="${H - B}" y2="${H - B}" stroke="${C.border}" stroke-width="1"/>`,
  );
  for (const b of bins) {
    const x0 = x(b.from) + 1;
    const w = Math.max(1, x(b.to) - x(b.from) - 2);
    parts.push(
      `<g><title>${esc(`${f(b.from)}–${f(b.to)} ms: ${b.count} run${b.count === 1 ? '' : 's'}`)}</title>`,
      `<rect x="${x0}" y="${y(b.count)}" width="${w}" height="${H - B - y(b.count)}" rx="2" fill="${C.accent}"/>`,
      `<rect x="${x0}" y="${top}" width="${w}" height="${H - B - top}" fill="transparent"/></g>`,
    );
  }
  for (const t of niceTicks(hi).filter((v) => v >= lo))
    parts.push(`<text x="${x(t)}" y="${H - 14}" text-anchor="middle" class="tick">${t}</text>`);
  parts.push(`<text x="${L - 8}" y="${top + 8}" text-anchor="end" class="tick">${maxCount}</text>`);
  parts.push(`<text x="${L - 8}" y="${H - B}" text-anchor="end" class="tick">0</text>`);
  if (target !== null && target <= hi)
    parts.push(
      `<line x1="${x(target)}" x2="${x(target)}" y1="${top}" y2="${H - B}" stroke="${C.textMuted}" stroke-width="2" stroke-dasharray="6 4"/>`,
    );
  parts.push('</svg>');
  return `<figure><figcaption>${esc(title)} (ms; runs per bin)</figcaption>${parts.join('')}</figure>`;
}

function niceTicks(max) {
  if (!(max > 0)) return [0];
  const raw = max / 5;
  const step = [1, 2, 5, 10]
    .map((m) => m * 10 ** Math.floor(Math.log10(raw)))
    .find((s) => s >= raw);
  const out = [];
  for (let v = 0; v <= max; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

export function renderHtml(result, markdownVerdict) {
  const phone = result.phone.rows;
  const auto = result.auto.rows;
  const sections = [];
  if (phone.length)
    sections.push(
      boxPlotSvg(
        'Phone: phases per run (ms)',
        [
          { label: 'P1 scan → review', values: phone.map((r) => r.p1Ms) },
          { label: 'P3 createPresentation', values: phone.map((r) => r.p3Ms) },
          { label: 'P4 round trip', values: phone.map((r) => r.p4Ms) },
          { label: 'System time', values: phone.map((r) => r.system) },
        ],
        TARGETS.systemMedian,
      ),
      histogramSvg(
        'Phone: system time',
        phone.map((r) => r.system),
        TARGETS.systemMedian,
      ),
    );
  if (auto.length)
    sections.push(
      boxPlotSvg('Automated: phases per run (ms)', [
        { label: 'Fetch + verify', values: auto.map((r) => r.fetch_verify_ms) },
        { label: 'P3 createPresentation', values: auto.map((r) => r.p3_ms) },
        { label: 'P4 round trip', values: auto.map((r) => r.p4_ms) },
        { label: 'P5 handling (server)', values: auto.map((r) => r.handling_ms) },
        { label: 'System time proxy', values: auto.map((r) => r.system) },
      ]),
      histogramSvg(
        'Automated: P4 submission round trip',
        auto.map((r) => r.p4_ms),
      ),
    );
  if (result.portal.rows.length)
    sections.push(
      boxPlotSvg(
        'Portal: P6 completed → shown (ms)',
        [{ label: 'P6', values: result.portal.rows.map((t) => t.p6Ms) }],
        TARGETS.verifierMedian,
      ),
    );
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>UniVault NFR-07 performance charts</title>
<style>
  body { font-family: system-ui, sans-serif; background: ${C.bg}; color: ${C.text}; margin: 0; padding: 24px; }
  main { max-width: 820px; margin: 0 auto; }
  h1 { font-size: 20px; font-weight: 600; }
  figure { background: ${C.surface}; border: 1px solid ${C.border}; border-radius: 10px; margin: 0 0 24px; padding: 16px; }
  figcaption { font-weight: 600; margin-bottom: 8px; }
  .chart { width: 100%; height: auto; }
  .label { font-size: 13px; fill: ${C.text}; }
  .tick { font-size: 11px; fill: ${C.textMuted}; }
  .note { color: ${C.textMuted}; font-size: 14px; }
  pre { white-space: pre-wrap; background: ${C.surface}; border: 1px solid ${C.border}; border-radius: 10px; padding: 12px; font-size: 13px; }
</style>
</head>
<body><main>
<h1>UniVault NFR-07: end-to-end verification time</h1>
<p class="note">Boxes: quartiles; line: median; whiskers: 1.5 × IQR; circles: outliers; dashed line: the target. Hover a mark for its figures. The full tables are in docs/testing/performance/nfr-07-performance-report.md.</p>
<pre>${esc(markdownVerdict)}</pre>
${sections.join('\n') || '<p>No data.</p>'}
</main></body>
</html>
`;
}

// ---------------------------------------------------------------------------------------------

function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, timeout: 5000 })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(
      `${error.message}\n\nUsage: npm run perf:report -- --phone <json…> --auto <csv…> --portal <json…> [--phone-model "…"] [--android "…"] [--expo-go "…"]`,
    );
    process.exit(2);
  }
  const read = (file) => readFileSync(file, 'utf8');
  const shown = (file) => relative(ROOT, file).replace(/\\/g, '/');
  try {
    const phone = options.phone.flatMap((file) => parsePhoneExport(read(file), shown(file)));
    const auto = options.auto.flatMap((file) => parseAutoCsv(read(file), shown(file)));
    const portal = options.portal.flatMap((file) => parsePortalExport(read(file), shown(file)));
    const autoEnvironments = options.auto
      .map((file) => file.replace(/\.csv$/, '.json'))
      .filter((file) => existsSync(file))
      .map((file) => JSON.parse(read(file)));
    const cpu = cpus();
    const env = {
      commit: gitCommit(),
      generatedAt: new Date().toISOString(),
      cpu: cpu[0]?.model.trim() ?? 'unknown',
      cores: cpu.length,
      ramGiB: Math.round((totalmem() / 2 ** 30) * 10) / 10,
      os: `${platform()} ${release()} ${arch()}`,
      node: process.version,
      phoneModel: options.phoneModel,
      android: options.android,
      expoGo: options.expoGo,
      network: options.network,
      autoEnvironments,
    };
    const result = analyse({ phone, auto, portal });
    const inputs = [...options.phone, ...options.auto, ...options.portal].map(shown);
    const markdown = renderMarkdown(result, env, inputs);
    mkdirSync(dirname(options.outMd), { recursive: true });
    writeFileSync(options.outMd, markdown);
    // the committed report follows the repository's Prettier style (tables aligned), like the security report
    spawnSync(
      process.execPath,
      [resolve(ROOT, 'node_modules/prettier/bin/prettier.cjs'), '--write', options.outMd],
      {
        cwd: ROOT,
        stdio: 'ignore',
        timeout: 60_000,
      },
    );
    const verdict = markdown
      .slice(markdown.indexOf('## 1. Verdict'), markdown.indexOf('## 2. Environment'))
      .trim();
    mkdirSync(dirname(options.outHtml), { recursive: true });
    writeFileSync(options.outHtml, renderHtml(result, verdict));
    console.log(verdict);
    console.log(`\nwritten: ${shown(options.outMd)} and ${shown(options.outHtml)}`);
  } catch (error) {
    if (error instanceof InputError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
