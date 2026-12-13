#!/usr/bin/env node
/**
 * `npm run test:security-report` (docs/testing/security-test-plan.md §7): runs `npm run test:security`, reads its JUnit
 * files (test-results/security/*.xml, git-ignored) and writes
 *
 *   docs/testing/security-test-report.md     committed: environment, one row per scenario (layers, expected, actual,
 *                                             test names, duration), totals
 *   test-results/security/report.html        not committed: the same, for a browser
 *
 * A scenario passes only if EVERY layer the plan names for it has at least one test with its id and every such test
 * passed; a layer without a test is reported as MISSING. Options: --no-run (only re-read the existing JUnit files).
 * Exit code 1 when the tests or any scenario failed (the report is written either way).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, release, type } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESULTS_DIR, SUITES } from '../security-tests.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPORT_MD = join(ROOT, 'docs', 'testing', 'security-test-report.md');
const REPORT_HTML = join(RESULTS_DIR, 'report.html');

/** THE scenario catalogue (ids as in the plan, the tests' names and verification-test-matrix.md §11). */
export const SCENARIOS = [
  // REPLAY
  [
    'SEC-REPLAY-01',
    'Replay',
    'Same presentation resubmitted to the same session after it completed',
    'Refused (400, session_closed); session, result and disclosures unchanged',
    ['L2', 'L3'],
  ],
  [
    'SEC-REPLAY-02',
    'Replay',
    'Presentation captured from session A submitted to session B',
    'Rejected: holder_binding / nonce / wrong_nonce',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-REPLAY-03',
    'Replay',
    'request_uri re-fetched (nonce rotated), answer signed with the old nonce',
    'Rejected: holder_binding / nonce / wrong_nonce',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-REPLAY-04',
    'Replay',
    'Two identical submissions at the same time',
    'Exactly one processed; the other refused (400, session_closed)',
    ['L2', 'L3'],
  ],
  // TAMPERING
  [
    'SEC-TAMPER-01',
    'Tampering',
    'Disclosure value changed (same salt and name, new value)',
    'Rejected: credential_integrity / disclosures / invalid_disclosure',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-TAMPER-02',
    'Tampering',
    'Disclosure from another credential inserted',
    'Rejected: credential_integrity / disclosures / invalid_disclosure',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-TAMPER-03',
    'Tampering',
    'Disclosure removed after the KB-JWT was signed',
    'Rejected: holder_binding / sd_hash / sd_hash_mismatch',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-TAMPER-04',
    'Tampering',
    'Issuer JWT payload altered',
    'Rejected: issuer_signature / signature / invalid_signature',
    ['L1', 'L2', 'L3'],
  ],
  // AUDIENCE
  [
    'SEC-AUD-01',
    'Audience',
    "aud = another verifier's client_id",
    'Rejected: holder_binding / audience / wrong_audience',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-AUD-02',
    'Audience',
    'aud missing / empty',
    'Rejected: missing → key_binding_claims / invalid_key_binding; empty → audience / wrong_audience',
    ['L1', 'L2', 'L3'],
  ],
  // HOLDER SIGNATURE
  [
    'SEC-SIG-01',
    'Holder signature',
    'KB-JWT signed by a different key',
    'Rejected: holder_binding / key_binding_signature / invalid_key_binding_signature',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-SIG-02',
    'Holder signature',
    'KB-JWT signature bytes altered',
    'Rejected: holder_binding / key_binding_signature / invalid_key_binding_signature',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-SIG-03',
    'Holder signature',
    'KB-JWT payload changed after signing',
    'Rejected: holder_binding / key_binding_signature / invalid_key_binding_signature',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-SIG-04',
    'Holder signature',
    'KB-JWT with alg none / HS256',
    'Rejected: holder_binding / key_binding_header / unsupported_algorithm',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-SIG-05',
    'Holder signature',
    'KB-JWT missing',
    'Rejected: holder_binding / key_binding / key_binding_missing',
    ['L1', 'L2', 'L3'],
  ],
  // EXPIRY
  [
    'SEC-EXP-01',
    'Expiry',
    'KB-JWT iat older than the 5 min limit (300 s passes, 301 s fails)',
    'Rejected: holder_binding / freshness / key_binding_stale',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-EXP-02',
    'Expiry',
    'KB-JWT iat in the future beyond the 60 s skew',
    'Rejected: holder_binding / freshness / key_binding_from_future',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-EXP-03',
    'Expiry',
    'Credential exp passed',
    'Rejected: credential_integrity / validity_period / credential_expired',
    ['L1', 'L2', 'L3'],
  ],
  [
    'SEC-EXP-04',
    'Expiry',
    'Submission after the session expired',
    'Refused (400, session_closed); session expired, no response taken, no result',
    ['L2', 'L3'],
  ],
  // RECOVERY (Sprint 4, Decisions 085-087)
  [
    'SEC-RECOVERY-01',
    'Recovery',
    'The lost phone (its credential AND holder key) presented after a recovery case was approved',
    'Rejected: revocation_status / status / credential_revoked; status mocked active: holder_binding / holder_key_active / holder_key_deactivated',
    ['L2', 'L3'],
  ],
].map(([id, group, description, expected, layers]) => ({
  id,
  group,
  description,
  expected,
  layers,
}));

const ID = /\bSEC-(?:[A-Z]+-\d{2}|BASELINE|META)\b/;
const LAYER_NAMES = {
  L1: 'L1 crypto-core verifyPresentation()',
  L2: 'L2 backend engine + lifecycle',
  L3: 'L3 HTTP end to end',
};

const unescapeXml = (text) =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');

/** The test cases of one JUnit file: name (without the describe path), result, seconds. */
export function parseJunit(xml, layer) {
  const cases = [];
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const match of xml.matchAll(re)) {
    const attrs = Object.fromEntries(
      [...match[1].matchAll(/(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, unescapeXml(v)]),
    );
    const body = match[3] ?? '';
    const result = /<(failure|error)\b/.test(body)
      ? 'failed'
      : /<skipped\b/.test(body)
        ? 'skipped'
        : 'passed';
    const fullName = attrs.name ?? '';
    const name = fullName.split(' > ').at(-1);
    cases.push({
      layer,
      name,
      fullName,
      result,
      seconds: Number(attrs.time ?? 0),
      id: ID.exec(name)?.[0] ?? null,
    });
  }
  return cases;
}

function readCases() {
  return SUITES.flatMap((suite) => {
    const file = join(RESULTS_DIR, suite.junit);
    return existsSync(file) ? parseJunit(readFileSync(file, 'utf8'), suite.layer) : [];
  });
}

/** Each scenario's verdict over its planned layers. */
export function evaluate(cases) {
  return SCENARIOS.map((scenario) => {
    const tests = cases.filter((c) => c.id === scenario.id);
    const perLayer = scenario.layers.map((layer) => {
      const own = tests.filter((c) => c.layer === layer);
      const state =
        own.length === 0 ? 'MISSING' : own.every((c) => c.result === 'passed') ? 'PASS' : 'FAIL';
      return { layer, state, tests: own };
    });
    const extra = tests.filter((c) => !scenario.layers.includes(c.layer));
    const actual = perLayer.some((l) => l.state === 'FAIL')
      ? 'FAIL'
      : perLayer.some((l) => l.state === 'MISSING')
        ? 'MISSING'
        : 'PASS';
    const seconds = tests.reduce((sum, c) => sum + c.seconds, 0);
    return { ...scenario, perLayer, extra, actual, seconds };
  });
}

const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};

/** "2026-12-07 08:15:54 +05:30" (Asia/Colombo has no daylight saving time). */
export function colomboTime(date = new Date()) {
  const shifted = new Date(date.getTime() + 330 * 60_000).toISOString();
  return `${shifted.slice(0, 10)} ${shifted.slice(11, 19)} +05:30`;
}

const ms = (seconds) => `${Math.round(seconds * 1000)} ms`;
const cell = (text) => String(text).replace(/\|/g, '\\|');

function environment() {
  const commit = git('rev-parse', 'HEAD');
  const dirty = git('status', '--porcelain') !== '';
  return {
    generated: colomboTime(),
    commit: commit
      ? `${commit}${dirty ? ' (plus uncommitted changes in the working tree)' : ''}`
      : 'unknown',
    node: process.version,
    os: `${type()} ${release()} (${arch()})`,
  };
}

function totals(cases) {
  const byLayer = Object.keys(LAYER_NAMES).map((layer) => {
    const own = cases.filter((c) => c.layer === layer);
    return {
      layer,
      tests: own.length,
      passed: own.filter((c) => c.result === 'passed').length,
      failed: own.filter((c) => c.result === 'failed').length,
      skipped: own.filter((c) => c.result === 'skipped').length,
      seconds: own.reduce((sum, c) => sum + c.seconds, 0),
    };
  });
  const all = byLayer.reduce(
    (sum, l) => ({
      tests: sum.tests + l.tests,
      passed: sum.passed + l.passed,
      failed: sum.failed + l.failed,
      skipped: sum.skipped + l.skipped,
      seconds: sum.seconds + l.seconds,
    }),
    { tests: 0, passed: 0, failed: 0, skipped: 0, seconds: 0 },
  );
  return { byLayer, all };
}

export function markdown(env, rows, cases, ran) {
  const t = totals(cases);
  const passedScenarios = rows.filter((r) => r.actual === 'PASS').length;
  const controls = cases.filter((c) => c.id === 'SEC-BASELINE' || c.id === 'SEC-META');
  const unnamed = cases.filter((c) => c.id === null);
  const lines = [
    '# Security test report: presentation replay and tampering protection',
    '',
    '**Generated by `npm run test:security-report` (`scripts/evidence/s3-security-report.mjs`). Do not edit by hand:** run',
    'the command again. What each scenario tests and why: [security-test-plan.md](security-test-plan.md); scenario → test',
    'traceability: [verification-test-matrix.md](../verification/verification-test-matrix.md) §11.',
    '',
    '## Environment',
    '',
    '| Item | Value |',
    '| --- | --- |',
    `| Date and time | ${env.generated} |`,
    `| Git commit | \`${env.commit}\` |`,
    `| Node.js | ${env.node} |`,
    `| Operating system | ${env.os} |`,
    `| Command | \`npm run test:security\`${ran ? '' : ' (not re-run: `--no-run`, the JUnit files of the last run)'} |`,
    '',
    '## Summary',
    '',
    `**${passedScenarios} of ${rows.length} scenarios passed** on every planned layer; ${t.all.passed} of ${t.all.tests} tests passed` +
      ` (${t.all.failed} failed, ${t.all.skipped} skipped) in ${ms(t.all.seconds)} of test time.`,
    '',
    '| Layer | Tests | Passed | Failed | Skipped | Test time |',
    '| --- | --- | --- | --- | --- | --- |',
    ...t.byLayer.map(
      (l) =>
        `| ${LAYER_NAMES[l.layer]} | ${l.tests} | ${l.passed} | ${l.failed} | ${l.skipped} | ${ms(l.seconds)} |`,
    ),
    `| **All** | **${t.all.tests}** | **${t.all.passed}** | **${t.all.failed}** | **${t.all.skipped}** | **${ms(t.all.seconds)}** |`,
    '',
    '## Scenarios',
    '',
    'Actual = PASS only if every planned layer has a test with the scenario id and all of them passed (MISSING = a planned',
    'layer without a test). Duration = the sum of the scenario’s tests over all layers.',
    '',
    '| Scenario | Description | Layer(s) | Expected result | Actual | Test name(s) | Duration |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((r) => {
      const layers = r.perLayer.map((l) => `${l.layer} ${l.state}`).join(', ');
      const names = [...r.perLayer.flatMap((l) => l.tests), ...r.extra]
        .map((c) => `${c.layer}: ${c.name}`)
        .join('<br>');
      return `| ${r.id} | ${cell(r.description)} | ${layers} | ${cell(r.expected)} | **${r.actual}** | ${cell(names || '–')} | ${ms(r.seconds)} |`;
    }),
    '',
    '## Controls',
    '',
    'Tests that are not attacks but keep the attacks honest: the unchanged presentation is accepted on each layer (so every',
    'rejection above is caused by its one change), and a fixture check.',
    '',
    ...(controls.length
      ? controls.map(
          (c) => `- ${c.layer}: ${c.name}: **${c.result.toUpperCase()}** (${ms(c.seconds)})`,
        )
      : ['- none found']),
    ...(unnamed.length
      ? [
          '',
          `Tests without a scenario id in these files: ${unnamed.map((c) => `${c.layer}: ${c.name}`).join('; ')}.`,
        ]
      : []),
    '',
    '## Raw results',
    '',
    'The JUnit XML files (`test-results/security/L1-crypto-core.xml`, `L2-backend-engine.xml`, `L3-backend-http.xml`) and',
    'the HTML version of this report (`test-results/security/report.html`) are written to a git-ignored folder and are',
    '**not committed**; this file is the committed record. Synthetic data and throwaway keys only.',
    '',
  ];
  return lines.join('\n');
}

const escapeHtml = (text) =>
  String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function html(env, rows, cases) {
  const t = totals(cases);
  const badge = (state) => `<span class="b ${state.toLowerCase()}">${escapeHtml(state)}</span>`;
  const tr = rows
    .map(
      (r) =>
        `<tr><td><code>${r.id}</code></td><td>${escapeHtml(r.description)}</td><td>${r.perLayer
          .map((l) => `${l.layer} ${badge(l.state)}`)
          .join('<br>')}</td><td>${escapeHtml(r.expected)}</td><td>${badge(r.actual)}</td><td>${[
          ...r.perLayer.flatMap((l) => l.tests),
          ...r.extra,
        ]
          .map((c) => `<div><b>${c.layer}</b> ${escapeHtml(c.name)}</div>`)
          .join('')}</td><td>${ms(r.seconds)}</td></tr>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>UniVault security test report</title>
<style>
body{font:14px/1.5 system-ui,sans-serif;margin:2rem;color:#14213d}
table{border-collapse:collapse;width:100%;margin:1rem 0}th,td{border:1px solid #c8d1dc;padding:.4rem .5rem;vertical-align:top;text-align:left}
th{background:#eef2f6}.b{display:inline-block;padding:0 .4rem;border-radius:4px;font-weight:600;font-size:12px}
.pass{background:#d7f2e3;color:#0b5d33}.fail{background:#fbdcdc;color:#8a1111}.missing{background:#fdf0cf;color:#6b4a00}
code{font-size:12px}
</style></head><body>
<h1>Security test report: presentation replay and tampering protection</h1>
<p>${escapeHtml(env.generated)} · commit <code>${escapeHtml(env.commit)}</code> · Node.js ${escapeHtml(env.node)} · ${escapeHtml(env.os)}</p>
<p><b>${rows.filter((r) => r.actual === 'PASS').length} of ${rows.length} scenarios passed</b>; ${t.all.passed} of ${t.all.tests} tests passed (${t.all.failed} failed, ${t.all.skipped} skipped), ${ms(t.all.seconds)}.</p>
<table><tr><th>Layer</th><th>Tests</th><th>Passed</th><th>Failed</th><th>Skipped</th><th>Time</th></tr>
${t.byLayer.map((l) => `<tr><td>${escapeHtml(LAYER_NAMES[l.layer])}</td><td>${l.tests}</td><td>${l.passed}</td><td>${l.failed}</td><td>${l.skipped}</td><td>${ms(l.seconds)}</td></tr>`).join('\n')}
</table>
<table><tr><th>Scenario</th><th>Description</th><th>Layers</th><th>Expected</th><th>Actual</th><th>Tests</th><th>Duration</th></tr>
${tr}
</table>
<p>Generated by <code>npm run test:security-report</code>. Not committed; the committed record is docs/testing/security-test-report.md.</p>
</body></html>
`;
}

function main() {
  const ran = !process.argv.includes('--no-run');
  let testsOk = true;
  if (ran) {
    const run = spawnSync('npm', ['run', 'test:security'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    testsOk = run.status === 0;
  }
  const cases = readCases();
  if (cases.length === 0) {
    console.error(
      `No JUnit results in ${relative(ROOT, RESULTS_DIR)}: run npm run test:security first.`,
    );
    process.exit(1);
  }
  const env = environment();
  const rows = evaluate(cases);
  writeFileSync(REPORT_MD, markdown(env, rows, cases, ran), 'utf8');
  // the committed report follows the repository's Prettier style (tables aligned)
  spawnSync(
    process.execPath,
    [join(ROOT, 'node_modules', 'prettier', 'bin', 'prettier.cjs'), '--write', REPORT_MD],
    {
      cwd: ROOT,
      stdio: 'ignore',
    },
  );
  writeFileSync(REPORT_HTML, html(env, rows, cases), 'utf8');

  const t = totals(cases);
  console.log('\nScenario      Layers                      Actual');
  for (const r of rows)
    console.log(
      `${r.id.padEnd(14)}${r.perLayer
        .map((l) => `${l.layer} ${l.state}`)
        .join(', ')
        .padEnd(28)}${r.actual}`,
    );
  const passed = rows.filter((r) => r.actual === 'PASS').length;
  console.log(
    `\n${passed}/${rows.length} scenarios passed; ${t.all.passed}/${t.all.tests} tests passed in ${ms(t.all.seconds)}`,
  );
  console.log(
    `Report: ${relative(ROOT, REPORT_MD)} (committed), ${relative(ROOT, REPORT_HTML)} (not committed)`,
  );
  process.exit(testsOk && passed === rows.length ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
