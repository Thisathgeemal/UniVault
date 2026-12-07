/**
 * EVIDENCE ONLY: how long verifyPresentationForSession() takes for one valid Employment presentation (the whole engine: parsing,
 * the five checks, RS256 + ES256 signatures, disclosure processing, policy), N times after a warm-up.
 *
 *   npm run evidence:benchmark [-- --n 200]     (from the repository root; runs under the backend's tsx)
 *
 * Self-contained (s3-engine-fixtures.mjs): throwaway keys, synthetic claims, injected lookups that answer at once (so
 * the database is NOT in the figures), no network, never reads .env. Prints min / median / p95 / max in milliseconds and
 * the machine it ran on. Screenshot: s3-eng-benchmark (docs/dev-log/evidence/s3-verification-engine-guide.md).
 */
import { cpus, platform, release, totalmem, arch } from 'node:os';
import { performance } from 'node:perf_hooks';
import {
  ASKED,
  context,
  deps,
  present,
  verifyPresentationForSession,
  vpToken,
  world,
} from './s3-engine-fixtures.mjs';

const nArg = process.argv.indexOf('--n');
const N = nArg > 0 ? Number(process.argv[nArg + 1]) : 200;
if (!Number.isInteger(N) || N < 1 || N > 100_000) {
  console.error('Usage: npm run evidence:benchmark -- --n 1..100000');
  process.exit(2);
}
const WARM_UP = 20;

const { issuer, holder, credential } = await world();
const token = vpToken(await present(credential, ASKED, holder));
const lookups = deps(issuer);
const ctx = context();

const once = async () => {
  const started = performance.now();
  const result = await verifyPresentationForSession(token, ctx, lookups);
  const ms = performance.now() - started;
  if (result.outcome !== 'accepted')
    throw new Error(`expected accepted, got ${result.firstFailureCode}`);
  return ms;
};

for (let i = 0; i < WARM_UP; i += 1) await once();
const times = [];
for (let i = 0; i < N; i += 1) times.push(await once());
times.sort((a, b) => a - b);
const at = (q) => times[Math.min(times.length - 1, Math.ceil(q * times.length) - 1)];
const fmt = (ms) => ms.toFixed(2).padStart(8);

const cpu = cpus();
console.log(
  'verifyPresentationForSession() benchmark – one valid Employment presentation (3 of 4 claims disclosed)',
);
console.log('');
console.log(
  `  machine   ${cpu[0]?.model.trim() ?? 'unknown CPU'} (${cpu.length} logical cores), ${(totalmem() / 2 ** 30).toFixed(1)} GiB`,
);
console.log(`  system    ${platform()} ${release()} ${arch()}, Node.js ${process.version}`);
console.log(
  `  runs      ${N} measured after ${WARM_UP} warm-up runs, one after another; lookups injected (no database)`,
);
console.log('');
console.log('            ms');
console.log(`  min    ${fmt(times[0])}`);
console.log(`  median ${fmt(at(0.5))}`);
console.log(`  p95    ${fmt(at(0.95))}`);
console.log(`  max    ${fmt(times[times.length - 1])}`);
console.log('');
console.log(
  `  every run: outcome accepted (checked); time limit of one check in the backend: 5000 ms (Decision 053)`,
);
