/**
 * NFR-07 AUTOMATED BENCHMARK (Decision 067; docs/testing/performance/nfr-07-measurement-plan.md §5): the whole verification
 * flow over real HTTP against a RUNNING backend, many times, with the programmatic wallet instead of a phone.
 *
 *   npm run perf:e2e -- --runs 200 --base-url http://<LAN-IP>:4000 --template employment [--warmup 5]
 *                       [--password <seed staff password>] [--verification-limit 60] [--status-limit 120] [--out <dir>]
 *   templates: employment (Employment verification v1), kyc-v2 (KYC verification v2), age (Age verification v1)
 *
 * Per run: staff creates a session → the wallet fetches the request_uri and checks the signed request object (the platform
 * keys are fetched once, as the wallet caches them) → ONE crypto-core createPresentation() (P3) → POST response_uri until
 * the answer is read (P4) → staff polls the status until it is final. Recorded per run: create, fetch + verify, P3, P4, the
 * backend's handling time and request object time (Server-Timing, when the backend sends it) and the time to the final
 * status. Warm-up runs are not written.
 *
 * Test data only: the credentials are issued for this run to SYNTHETIC holders through the real OpenID4VCI endpoints
 * (scripts/evidence/wallet-client.mjs) with generated holder keys; never real data. Nothing secret is printed or written:
 * no token, nonce, state, request_uri or presentation (the CSV holds durations, the template, the type and the outcome).
 *
 * Rate limits are RESPECTED, never disabled: the wallet's two requests per run are spaced so that at most
 * --verification-limit (VERIFICATION_RATE_LIMIT_MAX, default 60) per minute reach the backend, and status polls so that at
 * most --status-limit (VERIFIER_STATUS_RATE_LIMIT_MAX, default 120) per minute do; the pauses are outside every measured
 * span. 200 runs therefore take about 7 minutes per template. Output: perf-results/auto/ (git-ignored), a CSV and a JSON
 * sidecar with the environment.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  createPresentation,
  signerFromPrivateJwkForTesting,
} from '../../crypto-core/dist/node/index.js';
import { checkRequestObject } from '../evidence/verifier-wallet.mjs';
import { createTestClient } from '../evidence/wallet-client.mjs';
import {
  defaultClaims,
  pacer,
  parseArgs,
  serverTimingMs,
  TEMPLATES,
  TERMINAL,
  toCsv,
  UsageError,
  VERIFIER_STAFF,
} from './nfr07-lib.mjs';
import { summarize } from './nfr07-stats.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** A date of birth `years` (+ 100 days) ago, so the issuer's age is exactly `years` (as the KYC e2e spec). */
function bornYearsAgo(years) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - 100);
  return d.toISOString().slice(0, 10);
}
/** A format-valid synthetic new-style NIC for a date of birth (not an authentic number). */
function nicFor(dateOfBirth) {
  const born = new Date(`${dateOfBirth}T00:00:00Z`);
  const day = Math.floor((born - Date.UTC(born.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
  const tail = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  return `${born.getUTCFullYear()}${String(day).padStart(3, '0')}${tail}`;
}

function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, timeout: 5000 })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
}

export function environment(options) {
  const cpu = cpus();
  return {
    kind: 'univault-nfr07-auto',
    version: 1,
    commit: gitCommit(),
    cpu: cpu[0]?.model.trim() ?? 'unknown',
    logicalCores: cpu.length,
    ramGiB: Math.round((totalmem() / 2 ** 30) * 10) / 10,
    os: `${platform()} ${release()} ${arch()}`,
    node: process.version,
    // the host only (a LAN address of the developer's PC, in a git-ignored folder): never a path or a token
    backendHost: new URL(options.baseUrl).host,
    template: options.template,
    runs: options.runs,
    warmup: options.warmup,
    verificationLimit: options.verificationLimit,
    statusLimit: options.statusLimit,
  };
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(
      `${error.message}\n\nUsage: npm run perf:e2e -- --runs 200 --base-url http://<LAN-IP>:4000 --template employment|kyc-v2|age`,
    );
    process.exit(2);
  }
  const origin = options.baseUrl;
  const api = `${origin}/api/v1`;
  const template = TEMPLATES[options.template];
  const { credential } = template;

  const health = await fetch(`${api}/health`).catch(() => null);
  if (!health) {
    console.error(`No backend answers at ${origin} (start it with npm run dev in backend/).`);
    process.exit(1);
  }
  // the backend's AI block (Decision 082): ok | degraded | disabled (older backends: none)
  const aiAtStart = (await health.json().catch(() => ({}))).ai?.status ?? 'unknown';

  // 1. a credential for the synthetic holder, through the real issuance endpoints
  const client = createTestClient({
    origin,
    password: options.password,
    seedFile: join(ROOT, 'backend', 'seed-data', credential.seedFile),
    issuerId: credential.issuerId,
    domain: credential.domain,
    credentialType: credential.credentialType,
    prefix: 'PERF',
    ...(credential.seedRecordId ? { seedRecordId: credential.seedRecordId } : {}),
  });
  const issuerToken = await client.loginAs('officer');
  const overrides = {};
  if (credential.credentialType === 'KYCCredential') {
    overrides.date_of_birth = bornYearsAgo(30);
    overrides.id_document_number = nicFor(overrides.date_of_birth);
  }
  const held = await client.collect(await client.pending(issuerToken, overrides), issuerToken);
  const signer = signerFromPrivateJwkForTesting(held.privateKey.export({ format: 'jwk' }));

  // 2. the verifier's staff member
  const login = await fetch(`${api}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: VERIFIER_STAFF, password: options.password, portal: 'verifier' }),
  });
  if (login.status !== 200) {
    console.error(`The verifier staff member could not sign in (HTTP ${login.status}).`);
    process.exit(1);
  }
  const staff = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  // the platform keys once (the wallet caches them for an hour)
  const platform = await (await fetch(`${origin}/.well-known/univault-platform`)).json();

  const walletPace = pacer(Math.ceil((60_000 / options.verificationLimit) * 1.05));
  const statusPace = pacer(Math.ceil((60_000 / options.statusLimit) * 1.05));
  const total = options.warmup + options.runs;
  const rows = [];
  let serverTimingSeen = false;

  console.log(
    `NFR-07 benchmark: ${options.template} (${template.templateId}), ${options.runs} runs after ${options.warmup} warm-up, against ${new URL(origin).host}`,
  );
  for (let i = 0; i < total; i += 1) {
    const startedAt = new Date().toISOString();
    // create
    let t = performance.now();
    const created = await fetch(`${api}/verifier/sessions`, {
      method: 'POST',
      headers: { ...staff, 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: template.templateId }),
    });
    const createMs = performance.now() - t;
    if (created.status !== 201) throw new Error(`session not created (HTTP ${created.status})`);
    const session = await created.json();
    const requestUri = new URL(session.qrContent).searchParams.get('request_uri');

    // fetch + verify (the wallet's P1 without the screen)
    await walletPace();
    t = performance.now();
    const fetched = await fetch(requestUri);
    if (fetched.status !== 200) throw new Error(`request_uri refused (HTTP ${fetched.status})`);
    const request = checkRequestObject((await fetched.text()).trim(), platform);
    const fetchVerifyMs = performance.now() - t;
    const requestObjectServerMs = serverTimingMs(fetched.headers.get('server-timing'), 'request');

    // P3
    t = performance.now();
    const presentation = await createPresentation({
      sdJwt: held.credential,
      select: { claims: defaultClaims(request.dcql_query) },
      signer,
      nonce: request.nonce,
      audience: request.client_id,
    });
    const p3Ms = performance.now() - t;

    // P4
    await walletPace();
    const queryId = request.dcql_query.credentials[0].id;
    t = performance.now();
    const answer = await fetch(request.response_uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        vp_token: JSON.stringify({ [queryId]: [presentation] }),
        state: request.state,
      }),
    });
    const text = await answer.text();
    const postEnd = performance.now();
    const p4Ms = postEnd - t;
    const posted = t;
    let outcome = 'unknown';
    try {
      outcome = JSON.parse(text).univault_outcome ?? 'unknown';
    } catch {
      outcome = `http_${answer.status}`;
    }
    const handlingMs = serverTimingMs(answer.headers.get('server-timing'), 'handling');
    if (handlingMs !== null) serverTimingSeen = true;

    // the staff side: polled until final
    let finalState = null;
    let terminalMs = null;
    for (let poll = 0; poll < 20 && finalState === null; poll += 1) {
      await statusPace();
      const status = await fetch(`${api}/verifier/sessions/${session.sessionId}/status`, {
        headers: staff,
      });
      if (status.status === 200) {
        const body = await status.json();
        if (TERMINAL.has(body.state)) {
          finalState = body.state;
          terminalMs = performance.now() - posted;
        }
      } else if (status.status === 429)
        throw new Error(
          'status rate limit reached: raise --status-limit only if the backend allows more',
        );
    }

    // the stored anomaly result (Decision 082), read AFTER the measured spans: the AI call's own time inside P5
    let anomalyStatus = 'none';
    let anomalyLatencyMs = null;
    if (finalState === 'verified' || finalState === 'rejected') {
      const result = await fetch(`${api}/verifier/sessions/${session.sessionId}/result`, {
        headers: staff,
      });
      if (result.status === 200) {
        const { anomaly } = await result.json();
        if (anomaly) {
          anomalyStatus =
            anomaly.status === 'scored'
              ? `scored:${anomaly.label}`
              : `not_scored:${anomaly.notScoredReason}`;
          anomalyLatencyMs = anomaly.latencyMs;
        }
      } else await result.body?.cancel();
    }

    if (i < options.warmup) continue;
    rows.push({
      run: i - options.warmup + 1,
      template: options.template,
      credential_type: credential.credentialType,
      started_at: startedAt,
      create_ms: createMs,
      fetch_verify_ms: fetchVerifyMs,
      request_object_server_ms: requestObjectServerMs,
      p3_ms: p3Ms,
      p4_ms: p4Ms,
      handling_ms: handlingMs,
      terminal_ms: terminalMs,
      outcome,
      final_state: finalState ?? 'not_final',
      anomaly_status: anomalyStatus,
      anomaly_latency_ms: anomalyLatencyMs,
    });
    const done = rows.length;
    if (done % 10 === 0 || done === options.runs)
      process.stdout.write(`  ${done}/${options.runs} runs\n`);
  }

  mkdirSync(options.out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(options.out, `nfr07-${options.template}-${stamp}.csv`);
  writeFileSync(file, toCsv(rows));
  writeFileSync(
    file.replace(/\.csv$/, '.json'),
    `${JSON.stringify({ ...environment(options), ai: aiAtStart }, null, 2)}\n`,
  );

  // the same statistics as the report (median of the two middle values for an even n, p95 by nearest rank)
  console.log('');
  console.log('              median      p95   (ms)');
  for (const [label, key] of [
    ['create', 'create_ms'],
    ['fetch+verify', 'fetch_verify_ms'],
    ['P3', 'p3_ms'],
    ['P4', 'p4_ms'],
    ['handling', 'handling_ms'],
    ['terminal', 'terminal_ms'],
    ['AI call', 'anomaly_latency_ms'],
  ]) {
    const stats = summarize(rows.map((r) => r[key]));
    if (stats.n === 0) console.log(`  ${label.padEnd(12)}       –        –`);
    else
      console.log(
        `  ${label.padEnd(12)} ${stats.median.toFixed(1).padStart(7)}  ${stats.p95.toFixed(1).padStart(7)}`,
      );
  }
  const accepted = rows.filter((r) => r.outcome === 'accepted').length;
  console.log(`\n  outcomes: ${accepted}/${rows.length} accepted`);
  const anomaly = new Map();
  for (const r of rows) anomaly.set(r.anomaly_status, (anomaly.get(r.anomaly_status) ?? 0) + 1);
  console.log(
    `  anomaly results: ${[...anomaly].map(([k, v]) => `${k} ${v}`).join(', ')} (AI ${aiAtStart})`,
  );
  if (!serverTimingSeen)
    console.log(
      '  no Server-Timing from the backend: handling_ms is empty (VERIFICATION_SERVER_TIMING=false?)',
    );
  console.log(`  written: ${file.replace(ROOT, '.').replace(/\\/g, '/')} (+ .json)`);
  if (accepted !== rows.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
