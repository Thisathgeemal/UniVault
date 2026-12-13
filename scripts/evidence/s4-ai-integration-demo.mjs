/**
 * EVIDENCE: the AI anomaly service inside the verification pipeline (Decisions 082-084; docs/ai/integration.md;
 * docs/dev-log/evidence/s4-ai-integration-guide.md). Against a RUNNING backend (npm run dev, db:seed and keys:init done) and,
 * for the first two parts, the running AI service (waitress on 127.0.0.1:5001, the same AI_SERVICE_TOKEN in both .env files).
 *
 *   npm run evidence:ai-integration [-- --base-url http://localhost:4000] [--ai-url http://127.0.0.1:5001]
 *                                    [--burst 40] [--wave 10] [--down-runs 8]
 *
 * What it does depends on whether the AI service answers at --ai-url (its /health: public, no token):
 *   AI up    1. one normal verification → the stored anomaly label, score and model (the outcome: accepted)
 *            2. a burst of session creations in waves of --wave (each also scored in the BACKGROUND, as anomaly_scored
 *               events); after each wave one verification is scored synchronously, so its org_sessions_1h grows with the
 *               burst: the score rises towards suspicious; the outcome stays accepted (advisory only)
 *   AI down  3. --down-runs verifications → accepted every time, Not Scored: unavailable until the circuit opens
 *               (AI_CIRCUIT_FAILURE_THRESHOLD, 5), then circuit_open (answered at once)
 * Run it once with the AI service up, stop the AI service, run it again.
 *
 * Test data only: an Employment credential issued for this run to a SYNTHETIC holder through the real OpenID4VCI
 * endpoints, with a generated holder key. Prints outcomes, labels, scores, reasons, models and latencies: never a token,
 * the service token, a nonce, a state, a request_uri, a claim or a presentation. Rate limits are respected (paced).
 * The background scores themselves are not exposed by any API (Decision 082): read them after stopping the backend with
 * `npm run analytics:export` (event_type anomaly_scored, scored_event = the session_created event).
 */
import { join } from 'node:path';
import { createTestClient } from './wallet-client.mjs';
import { loadRequest, present } from './verifier-wallet.mjs';
import {
  defaultClaims,
  DEV_SEED_PASSWORD,
  pacer,
  ROOT,
  TEMPLATES,
  TERMINAL,
  VERIFIER_STAFF,
} from '../perf/nfr07-lib.mjs';

function parse(argv) {
  const options = {
    baseUrl: 'http://localhost:4000',
    aiUrl: 'http://127.0.0.1:5001',
    burst: 40,
    wave: 10,
    downRuns: 8,
  };
  const numbers = {
    '--burst': ['burst', 1, 500],
    '--wave': ['wave', 1, 100],
    '--down-runs': ['downRuns', 1, 50],
  };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--base-url') options.baseUrl = new URL(value).origin;
    else if (flag === '--ai-url') options.aiUrl = new URL(value).origin;
    else if (numbers[flag]) {
      const [key, min, max] = numbers[flag];
      const n = Number(value);
      if (!Number.isInteger(n) || n < min || n > max)
        throw new Error(`${flag} must be a whole number ${min}-${max}`);
      options[key] = n;
    } else throw new Error(`unknown option ${flag}`);
  }
  return options;
}

let options;
try {
  options = parse(process.argv.slice(2));
} catch (error) {
  console.error(
    `${error.message}\n\nUsage: npm run evidence:ai-integration -- [--base-url http://localhost:4000] [--ai-url http://127.0.0.1:5001] [--burst 40] [--wave 10] [--down-runs 8]`,
  );
  process.exit(2);
}
const origin = options.baseUrl;

// The scripted wallet identifies itself as the RELEASED Android wallet (backend/config/wallet-releases.json), as the phone's
// walletHeader() does on the request_uri fetch and the answer: without it every event is device_unrecognised, which the
// model rightly weighs (Decision 072). Only requests to the wallet endpoints get the header.
const WALLET_HEADER = { 'UniVault-Wallet': 'android/0.1.0' };
const plainFetch = globalThis.fetch;
globalThis.fetch = (input, init = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes('/api/v1/verifications/')) return plainFetch(input, init);
  return plainFetch(input, { ...init, headers: { ...(init.headers ?? {}), ...WALLET_HEADER } });
};
const api = `${origin}/api/v1`;
const password = process.env.SEED_STAFF_PASSWORD || DEV_SEED_PASSWORD;
const template = TEMPLATES.employment;

const backendHealth = await fetch(`${api}/health`, { signal: AbortSignal.timeout(3000) })
  .then((r) => r.json())
  .catch(() => null);
if (!backendHealth) {
  console.error(`No backend answers at ${origin} (start it with npm run dev in backend/).`);
  process.exit(1);
}
const aiHealth = await fetch(`${options.aiUrl}/health`, { signal: AbortSignal.timeout(1500) })
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);
const aiUp = aiHealth !== null;
console.log('UniVault AI integration demo (Decisions 082-084)');
console.log(
  `  backend ${new URL(origin).host}: /health ai = ${JSON.stringify(backendHealth.ai ?? 'none')}`,
);
console.log(
  `  AI service ${new URL(options.aiUrl).host}: ${aiUp ? `up (model ${aiHealth.model_version}, contract ${aiHealth.contract_version})` : 'NOT answering'}`,
);
if (backendHealth.ai?.status === 'disabled') {
  console.error(
    '\nScoring is disabled in the backend (AI_SCORING_ENABLED, or AI_SERVICE_URL / AI_SERVICE_TOKEN not set in backend/.env).',
  );
  process.exit(1);
}

// a credential for a synthetic holder, through the real issuance endpoints
const client = createTestClient({
  origin,
  password,
  seedFile: join(ROOT, 'backend', 'seed-data', template.credential.seedFile),
  issuerId: template.credential.issuerId,
  domain: template.credential.domain,
  credentialType: template.credential.credentialType,
  prefix: 'AIDEMO',
});
const officer = await client.loginAs('officer');
const held = await client.collect(await client.pending(officer), officer);

const login = await fetch(`${api}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: VERIFIER_STAFF, password, portal: 'verifier' }),
});
if (login.status !== 200) {
  console.error(`The verifier staff member could not sign in (HTTP ${login.status}).`);
  process.exit(1);
}
const staff = { Authorization: `Bearer ${(await login.json()).accessToken}` };
// the wallet's two requests per verification under VERIFICATION_RATE_LIMIT_MAX (60 / min), status polls under 120 / min
const walletPace = pacer(1100);
const statusPace = pacer(550);

async function createSession() {
  const created = await fetch(`${api}/verifier/sessions`, {
    method: 'POST',
    headers: { ...staff, 'Content-Type': 'application/json' },
    body: JSON.stringify({ templateId: template.templateId }),
  });
  if (created.status !== 201) throw new Error(`session not created (HTTP ${created.status})`);
  return created.json();
}

/** One verification as a wallet answers it; returns the wallet's answer and the stored result (no claim printed). */
async function verification() {
  const session = await createSession();
  const requestUri = new URL(session.qrContent).searchParams.get('request_uri');
  await walletPace();
  const { status, request } = await loadRequest(requestUri, origin);
  if (status !== 200) throw new Error(`request_uri refused (HTTP ${status})`);
  await walletPace();
  const started = performance.now();
  const answer = await present(request, held, defaultClaims(request.dcql_query));
  const answerMs = performance.now() - started;
  for (let poll = 0; poll < 20; poll += 1) {
    await statusPace();
    const res = await fetch(`${api}/verifier/sessions/${session.sessionId}/status`, {
      headers: staff,
    });
    if (res.status === 200 && TERMINAL.has((await res.json()).state)) break;
  }
  const result = await fetch(`${api}/verifier/sessions/${session.sessionId}/result`, {
    headers: staff,
  });
  const body = result.status === 200 ? await result.json() : null;
  return {
    wallet: answer.body?.univault_outcome ?? `http_${answer.status}`,
    outcome: body?.outcome ?? 'none',
    anomaly: body?.anomaly ?? null,
    answerMs,
  };
}

const rows = [];
const row = (part, step, v) => {
  const a = v.anomaly;
  rows.push({
    part,
    step,
    wallet: v.wallet,
    outcome: v.outcome,
    anomaly:
      a === null ? 'none' : a.status === 'scored' ? a.label : `Not Scored (${a.notScoredReason})`,
    score: a?.score ?? '',
    threshold: a?.threshold ?? '',
    model: a?.modelVersion ?? '',
    reasons: (a?.reasons ?? []).slice(0, 3).join(' '),
    'ai ms': a?.latencyMs ?? '',
    'answer ms': Math.round(v.answerMs),
  });
};

if (aiUp) {
  console.log('\n1. A normal verification');
  row('1 normal', 'verification', await verification());

  console.log(
    `2. A burst of ${options.burst} session creations (waves of ${options.wave}), one verification after each wave`,
  );
  let created = 0;
  while (created < options.burst) {
    const n = Math.min(options.wave, options.burst - created);
    for (let i = 0; i < n; i += 1) await createSession();
    created += n;
    row('2 burst', `after ${created} sessions`, await verification());
  }
} else {
  console.log(`\n3. The AI service is down: ${options.downRuns} verifications`);
  for (let i = 1; i <= options.downRuns; i += 1)
    row('3 AI down', `verification ${i}`, await verification());
}

console.log('');
console.table(rows);
const accepted = rows.filter((r) => r.outcome === 'accepted' && r.wallet === 'accepted').length;
console.log(
  `\n  ${accepted}/${rows.length} accepted: the outcome never depends on the AI (advisory only, Decision 069).`,
);
const after = await fetch(`${api}/health`)
  .then((r) => r.json())
  .catch(() => ({}));
console.log(`  backend /health ai now: ${JSON.stringify(after.ai ?? 'none')}`);
if (aiUp)
  console.log(
    '  The burst sessions were also scored in the background (anomaly_scored events): stop the backend, then\n' +
      '  cd backend; npm run analytics:export -- --from <today> --to <today> --out analytics-out/ai-demo.csv',
  );
process.exit(accepted === rows.length ? 0 : 1);
