/**
 * The NFR-07 tools without a backend (npm run test:perf, plain node --test): statistics with known inputs and outputs, the
 * readers of the three input kinds, the benchmark's pure helpers, the analysis and the generated report.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CSV_COLUMNS,
  defaultClaims,
  InputError,
  pacer,
  parseArgs as parseBenchArgs,
  parseAutoCsv,
  parsePhoneExport,
  parsePortalExport,
  serverTimingMs,
  toCsv,
  UsageError as BenchUsageError,
} from './nfr07-lib.mjs';
import {
  analyse,
  anomalyLatency,
  boxPlotSvg,
  histogramSvg,
  judge,
  parseArgs as parseReportArgs,
  renderHtml,
  renderMarkdown,
  UsageError as ReportUsageError,
  verifierVisible,
} from './nfr07-report.mjs';
import {
  boxStats,
  histogram,
  nearestRank,
  perRunSum,
  summarize,
  tCritical,
} from './nfr07-stats.mjs';

const close = (actual, expected, eps = 1e-3) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} ≉ ${expected}`);

describe('statistics (known inputs → known outputs)', () => {
  it('1…10: mean 5.5, median 5.5, p95 10 (nearest rank), sd 3.0277, CI with t(9) = 2.262', () => {
    const s = summarize([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    assert.equal(s.n, 10);
    assert.equal(s.mean, 5.5);
    assert.equal(s.median, 5.5);
    assert.equal(s.p95, 10);
    assert.equal(s.min, 1);
    assert.equal(s.max, 10);
    close(s.sd, 3.02765);
    // 2.262 · 3.02765 / √10 = 2.16585
    close(s.ciLow, 5.5 - 2.16585);
    close(s.ciHigh, 5.5 + 2.16585);
  });

  it('odd n: the middle value; p95 of 1…20 is the 19th; of 1…100 the 95th', () => {
    assert.equal(summarize([3, 1, 2]).median, 2);
    assert.equal(summarize(Array.from({ length: 20 }, (_, i) => i + 1)).p95, 19);
    assert.equal(
      nearestRank(
        Array.from({ length: 100 }, (_, i) => i + 1),
        0.95,
      ),
      95,
    );
    assert.equal(nearestRank([], 0.5), null);
  });

  it('n ≥ 30: z = 1.96; 2 values: t(1) = 12.706; 1 value: no SD or CI; none: all null; non-numbers left out', () => {
    const thirty = summarize(Array.from({ length: 30 }, (_, i) => (i % 2 ? 2 : 0)));
    close(thirty.mean, 1);
    close(thirty.sd, Math.sqrt(30 / 29));
    close(thirty.ciHigh - thirty.mean, (1.96 * Math.sqrt(30 / 29)) / Math.sqrt(30));
    assert.equal(tCritical(2), 12.706);
    assert.equal(tCritical(29), 2.048);
    assert.equal(tCritical(30), 1.96);
    assert.equal(tCritical(1), null);
    const two = summarize([1, 3]);
    close(two.ciHigh, 2 + (12.706 * Math.SQRT2) / Math.SQRT2);
    assert.deepEqual(summarize([7]), {
      n: 1,
      mean: 7,
      median: 7,
      p95: 7,
      min: 7,
      max: 7,
      sd: null,
      ciLow: null,
      ciHigh: null,
    });
    assert.equal(summarize([]).median, null);
    assert.equal(summarize([null, Number.NaN, '5', 4]).n, 1);
  });

  it('per-run sums need every part; box statistics and histogram bins', () => {
    assert.equal(perRunSum({ a: 1, b: 2.5 }, ['a', 'b']), 3.5);
    assert.equal(perRunSum({ a: 1, b: null }, ['a', 'b']), null);
    const box = boxStats([1, 2, 3, 4, 5, 6, 7, 8, 9, 100]);
    assert.equal(box.median, 5.5);
    close(box.q1, 3.25);
    close(box.q3, 7.75);
    assert.equal(box.whiskerHigh, 9);
    assert.deepEqual(box.outliers, [100]);
    assert.equal(boxStats([]), null);
    const bins = histogram([0, 1, 2, 3, 4, 5, 6, 7, 8, 10], 5);
    assert.deepEqual(
      bins.map((b) => b.count),
      [2, 2, 2, 2, 2],
    );
    assert.deepEqual(histogram([4, 4], 5), [{ from: 4, to: 5, count: 2 }]);
    assert.deepEqual(histogram([]), []);
  });
});

describe('the benchmark’s pure helpers', () => {
  it('command line: defaults, every flag, and refusals', () => {
    const d = parseBenchArgs([], {});
    assert.equal(d.runs, 200);
    assert.equal(d.warmup, 5);
    assert.equal(d.template, 'employment');
    assert.equal(d.baseUrl, 'http://localhost:4000');
    const o = parseBenchArgs(
      [
        '--runs',
        '30',
        '--warmup',
        '0',
        '--base-url',
        'http://192.168.1.20:4000/api/v1',
        '--template',
        'kyc-v2',
        '--password',
        'x',
        '--verification-limit',
        '120',
        '--status-limit',
        '60',
      ],
      { SEED_STAFF_PASSWORD: 'from-env' },
    );
    assert.equal(o.runs, 30);
    assert.equal(o.warmup, 0);
    assert.equal(o.baseUrl, 'http://192.168.1.20:4000');
    assert.equal(o.template, 'kyc-v2');
    assert.equal(o.password, 'x');
    assert.equal(o.verificationLimit, 120);
    assert.equal(parseBenchArgs([], { SEED_STAFF_PASSWORD: 'from-env' }).password, 'from-env');
    for (const bad of [
      ['--runs', '0'],
      ['--runs', '1.5'],
      ['--runs'],
      ['--template', 'passport'],
      ['--base-url', 'not a url'],
      ['--base-url', 'ftp://x'],
      ['--fast', '1'],
    ])
      assert.throws(() => parseBenchArgs(bad, {}), BenchUsageError, bad.join(' '));
  });

  it('Server-Timing: the named metric only, a duration ≥ 0', () => {
    assert.equal(serverTimingMs('handling;dur=12.5', 'handling'), 12.5);
    assert.equal(serverTimingMs('request;dur=3.1, handling;dur=40', 'handling'), 40);
    assert.equal(serverTimingMs('request;dur=3.1', 'handling'), null);
    assert.equal(serverTimingMs('handling;desc="x"', 'handling'), null);
    assert.equal(serverTimingMs('handling;dur=-1', 'handling'), null);
    assert.equal(serverTimingMs(null, 'handling'), null);
  });

  it('default claims: the smallest claim set (optional claims off), else every claim', () => {
    const kyc = {
      credentials: [
        {
          claims: [
            { id: 'full_name', path: ['full_name'] },
            { id: 'nationality', path: ['nationality'] },
          ],
          claim_sets: [['full_name', 'nationality'], ['full_name']],
        },
      ],
    };
    assert.deepEqual(defaultClaims(kyc), ['full_name']);
    assert.deepEqual(defaultClaims({ credentials: [{ claims: [{ path: ['age_over_18'] }] }] }), [
      'age_over_18',
    ]);
  });

  it('pacing: no earlier than the interval after the previous call', async () => {
    let now = 0;
    const slept = [];
    const wait = pacer(
      1000,
      () => now,
      async (ms) => {
        slept.push(ms);
        now += ms;
      },
    );
    await wait();
    now += 300;
    await wait();
    now += 1500;
    await wait();
    assert.deepEqual(slept, [700]);
  });
});

const ROW = {
  run: 1,
  template: 'employment',
  credential_type: 'EmploymentCredential',
  started_at: '2026-12-08T10:00:00.000Z',
  create_ms: 20,
  fetch_verify_ms: 30,
  request_object_server_ms: 8,
  p3_ms: 5,
  p4_ms: 25,
  handling_ms: 15,
  terminal_ms: 40,
  outcome: 'accepted',
  final_state: 'verified',
  anomaly_status: 'scored:normal',
  anomaly_latency_ms: 4,
};
const phoneRun = (overrides = {}) => ({
  v: 1,
  runId: '0123456789abcdef',
  at: '2026-12-08T10:00:00.000Z',
  templateId: 'employment-verification',
  templateVersion: 1,
  credentialType: 'EmploymentCredential',
  outcome: 'accepted',
  p1Ms: 800,
  readingMs: 3000,
  p2Ms: 1200,
  p3Ms: 60,
  p4Ms: 140,
  cold: false,
  appVersion: '0.1.0',
  platform: 'android',
  ...overrides,
});

describe('readers of the inputs', () => {
  it('CSV round trip; another header, a short line or a bad number is refused', () => {
    const text = toCsv([ROW, { ...ROW, run: 2, handling_ms: null }]);
    const rows = parseAutoCsv(text);
    assert.deepEqual(rows[0], ROW);
    assert.equal(rows[1].handling_ms, null);
    assert.equal(parseAutoCsv(text.replace(/\n/g, '\r\n')).length, 2);
    assert.throws(() => parseAutoCsv('a,b\n1,2'), InputError);
    assert.throws(() => parseAutoCsv(`${CSV_COLUMNS.join(',')}\n1,2`), InputError);
    assert.throws(() => parseAutoCsv(text.replace(',20,', ',twenty,')), InputError);
    // a CSV written before Decision 082 (no anomaly columns) is still read, without anomaly data
    const legacy = text
      .split('\n')
      .map((line) => line.split(',').slice(0, -2).join(','))
      .join('\n');
    const old = parseAutoCsv(legacy);
    assert.equal(old[0].anomaly_status, '');
    assert.equal(old[0].anomaly_latency_ms, null);
    assert.equal(old[0].handling_ms, ROW.handling_ms);
  });

  it('the wallet export and the portal copy, checked', () => {
    const phone = JSON.stringify({ kind: 'univault-nfr07-phone', version: 1, runs: [phoneRun()] });
    assert.equal(parsePhoneExport(phone).length, 1);
    assert.throws(() => parsePhoneExport('{}'), InputError);
    assert.throws(() => parsePhoneExport('nope'), InputError);
    assert.throws(
      () =>
        parsePhoneExport(
          JSON.stringify({
            kind: 'univault-nfr07-phone',
            version: 1,
            runs: [phoneRun({ p1Ms: -5 })],
          }),
        ),
      InputError,
    );
    const portal = JSON.stringify({
      kind: 'univault-nfr07-portal',
      version: 1,
      timings: [
        {
          reference: 'abcd1234',
          state: 'verified',
          completedAt: 'x',
          displayedAt: 'y',
          p6Ms: 1200,
          offsetMs: 3,
        },
      ],
    });
    assert.equal(parsePortalExport(portal)[0].p6Ms, 1200);
    assert.throws(() => parsePortalExport(phone), InputError);
    assert.throws(() => parsePortalExport('['), InputError);
    assert.throws(
      () =>
        parsePortalExport(
          JSON.stringify({
            kind: 'univault-nfr07-portal',
            version: 1,
            timings: [{ reference: 'x', p6Ms: -1 }],
          }),
        ),
      InputError,
    );
  });

  it('report command line', () => {
    const o = parseReportArgs([
      '--phone',
      'a.json',
      'b.json',
      '--auto',
      'c.csv',
      '--phone-model',
      'Pixel 7',
      '--android',
      '15',
    ]);
    assert.equal(o.phone.length, 2);
    assert.equal(o.auto.length, 1);
    assert.equal(o.phoneModel, 'Pixel 7');
    assert.throws(() => parseReportArgs([]), ReportUsageError);
    assert.throws(() => parseReportArgs(['a.json']), ReportUsageError);
    assert.throws(() => parseReportArgs(['--phone-model']), ReportUsageError);
    assert.throws(() => parseReportArgs(['--auto', 'x.csv', '--nope']), ReportUsageError);
  });
});

const ENV = {
  commit: 'abc1234',
  generatedAt: '2026-12-08T10:00:00.000Z',
  cpu: 'Test CPU',
  cores: 8,
  ramGiB: 16,
  os: 'test',
  node: 'v26',
  phoneModel: 'Pixel 7',
  android: '15',
  expoGo: '58',
  network: 'LAN',
  autoEnvironments: [],
};

describe('analysis and the report', () => {
  it('system time per run on the phone; verdicts against the targets; verifier-visible = P6 + median P5', () => {
    const phone = [
      phoneRun({ cold: true, p1Ms: 2000 }),
      phoneRun(),
      phoneRun({ p1Ms: 900, templateId: 'age-verification' }),
      phoneRun({ p4Ms: null, outcome: 'not-sent' }),
    ];
    const auto = [ROW, { ...ROW, run: 2, handling_ms: 25 }];
    const portal = [
      { reference: 'a', p6Ms: 1000 },
      { reference: 'b', p6Ms: 1800 },
    ];
    const r = analyse({ phone, auto, portal });
    const system = r.phone.metrics.find((m) => m.key === 'system').stats;
    assert.equal(system.n, 3); // the run without P4 has no system time
    assert.equal(system.median, 1100); // 1000 (800 + 60 + 140), 1100, 2200
    assert.equal(r.targets.basis, 'phone');
    assert.equal(r.targets.systemMedian.verdict, 'PASS');
    assert.equal(r.targets.systemP95.value, 2200);
    assert.equal(r.targets.systemWarmMedian.value, 1050); // 1000, 1100
    assert.equal(r.p5.median, 20);
    assert.deepEqual(verifierVisible(portal, 20), [1020, 1820]);
    assert.equal(r.verifierVisible.median, 1420);
    assert.equal(r.targets.verifierMedian.verdict, 'PASS');
    assert.deepEqual(
      r.phone.byColdWarm.map((g) => g.group),
      ['cold', 'warm'],
    );
    assert.deepEqual(
      r.phone.byTemplate.map((g) => g.group),
      ['age-verification', 'employment-verification'],
    );
    assert.deepEqual(r.phone.outcomes, { accepted: 3, 'not-sent': 1 });
    assert.equal(judge(3001, 3000), 'FAIL');
    assert.equal(judge(null, 3000), 'NOT MEASURED');
    assert.deepEqual(verifierVisible(portal, null), [null, null]);
  });

  it('automated only: the target is a marked proxy; P6 not measured', () => {
    const r = analyse({ phone: [], auto: [ROW], portal: [] });
    assert.equal(r.targets.basis, 'automated proxy');
    assert.equal(r.targets.systemMedian.value, 60); // 30 + 5 + 25
    assert.equal(r.targets.verifierMedian.verdict, 'NOT MEASURED');
    const md = renderMarkdown(r, ENV, ['perf-results/auto/x.csv']);
    assert.match(md, /Basis of the system-time target: \*\*automated proxy\*\*/);
    assert.match(md, /\| System time, median \| ≤ 3000 ms \| 60\.0 ms \| ✅ PASS \|/);
    assert.match(
      md,
      /Verifier-visible \(P5 \+ P6\), median \| ≤ 3000 ms \| – ms \| ⚪ NOT MEASURED/,
    );
    assert.match(md, /Not measured yet: no `--phone` export/);
    assert.match(md, /P6 not measured/);
    assert.match(md, /## 6\. Threats to validity/);
    assert.match(md, /## 7\. Next steps/);
  });

  it('the full report: environment, tables, discussion; the HTML has inline SVG charts and no external resource', () => {
    const r = analyse({
      phone: [phoneRun({ cold: true }), phoneRun()],
      auto: [ROW, { ...ROW, run: 2 }],
      portal: [{ reference: 'a', p6Ms: 1500 }],
    });
    const md = renderMarkdown(r, ENV, []);
    for (const text of [
      '`abc1234`',
      'Pixel 7',
      'Test CPU (8 logical cores)',
      'Polling',
      'Expo Go development build',
      'LAN vs cloud',
      'Human time excluded',
      '#### Cold vs warm',
      '**System time** (P1 + P3 + P4)',
    ])
      assert.ok(md.includes(text), text);
    const html = renderHtml(r, 'verdict');
    assert.match(html, /^<!DOCTYPE html>/);
    assert.ok((html.match(/<svg /g) ?? []).length >= 5);
    assert.doesNotMatch(html, /<script|https?:\/\/(?!www\.w3)/);
    assert.equal(boxPlotSvg('x', [{ label: 'none', values: [] }]), '');
    assert.equal(histogramSvg('x', []), '');
    assert.match(
      boxPlotSvg('a & b', [{ label: '<P1>', values: [1, 2, 3] }], 2),
      /a &amp; b[\s\S]*target 2 ms[\s\S]*&lt;P1&gt;/,
    );
  });
});

describe('anomaly scoring latency (Decision 082)', () => {
  it('AI on vs AI off: the AI call, both handlings and the added latency; older CSVs: not measured', () => {
    const on = [10, 12, 14].map((h, i) => ({
      ...ROW,
      run: i + 1,
      handling_ms: h + 5,
      anomaly_status: i === 2 ? 'scored:suspicious' : 'scored:normal',
      anomaly_latency_ms: 4,
    }));
    const off = [10, 12, 14].map((h, i) => ({
      ...ROW,
      run: i + 4,
      handling_ms: h,
      anomaly_status: 'not_scored:disabled',
      anomaly_latency_ms: null,
    }));
    const ai = anomalyLatency([...on, ...off]);
    assert.equal(ai.measured, true);
    assert.deepEqual(ai.statuses, {
      'scored:normal': 2,
      'scored:suspicious': 1,
      'not_scored:disabled': 3,
    });
    assert.equal(ai.scoring.median, 4);
    assert.equal(ai.added.median, 5);
    assert.equal(ai.added.p95, 5);
    const md = renderMarkdown(analyse({ phone: [], auto: [...on, ...off], portal: [] }), ENV, []);
    assert.match(md, /### 4\.4 Anomaly scoring: added latency \(Decision 082\)/);
    assert.match(
      md,
      /\*\*Added latency\*\* \(P5 handling, AI on − AI off\): median 5\.0 ms, p95 5\.0 ms/,
    );
    const old = anomalyLatency([{ ...ROW, anomaly_status: '' }]);
    assert.equal(old.measured, false);
    assert.equal(old.added.median, null);
    assert.match(
      renderMarkdown(
        analyse({ phone: [], auto: [{ ...ROW, anomaly_status: '' }], portal: [] }),
        ENV,
        [],
      ),
      /4\.4 Anomaly scoring[\s\S]*Not measured: the `--auto` CSVs have no anomaly columns/,
    );
  });
});
