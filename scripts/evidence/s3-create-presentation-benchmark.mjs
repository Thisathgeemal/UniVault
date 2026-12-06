/**
 * EVIDENCE ONLY: how long crypto-core's createPresentation() (Decision 065) takes on this PC: parse the issued SD-JWT,
 * check every disclosure against the issuer JWT, select 3 of 4 claims, compute sd_hash and sign the KB-JWT (ES256 with a
 * test signer, node:crypto), N times after a warm-up.
 *
 *   npm run evidence:benchmark-create [-- --n 200]     (from the repository root; runs under the backend's tsx)
 *
 * Self-contained (s3-engine-fixtures.mjs): throwaway keys, synthetic claims, no network, never reads .env. Prints
 * min / median / p95 / max in milliseconds and the machine. The phone's figure is the wallet benchmark's
 * "kb-jwt-create" operation (createPresentation with @noble/curves). Screenshot: s3-cp-benchmark
 * (docs/dev-log/evidence/s3-create-presentation-guide.md).
 */
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { createPresentation, verifyKeyBinding } from '../../crypto-core/dist/node/index.js';
import { ASKED, CLIENT_ID, NONCE, NOW_S, world } from './s3-engine-fixtures.mjs';

const nArg = process.argv.indexOf('--n');
const N = nArg > 0 ? Number(process.argv[nArg + 1]) : 200;
if (!Number.isInteger(N) || N < 1 || N > 100_000) {
  console.error('Usage: npm run evidence:benchmark-create -- --n 1..100000');
  process.exit(2);
}
const WARM_UP = 20;

const { holder, credential } = await world();
const input = {
  sdJwt: credential,
  select: { claims: ASKED },
  signer: holder.signer,
  nonce: NONCE,
  audience: CLIENT_ID,
  issuedAt: NOW_S - 5,
};
const policy = { expectedAud: CLIENT_ID, expectedNonce: NONCE, now: NOW_S, maxAgeSeconds: 300 };

const once = async () => {
  const started = performance.now();
  const presentation = await createPresentation(input);
  const ms = performance.now() - started;
  if (!verifyKeyBinding(presentation, policy).valid) throw new Error('the KB-JWT did not verify');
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
  'createPresentation() benchmark – Employment credential, 3 of 4 claims, KB-JWT signed (ES256)',
);
console.log('');
console.log(
  `  machine   ${cpu[0]?.model.trim() ?? 'unknown CPU'} (${cpu.length} logical cores), ${(totalmem() / 2 ** 30).toFixed(1)} GiB`,
);
console.log(`  system    ${platform()} ${release()} ${arch()}, Node.js ${process.version}`);
console.log(
  `  runs      ${N} measured after ${WARM_UP} warm-up runs, one after another (verification not timed)`,
);
console.log('');
console.log('            ms');
console.log(`  min    ${fmt(times[0])}`);
console.log(`  median ${fmt(at(0.5))}`);
console.log(`  p95    ${fmt(at(0.95))}`);
console.log(`  max    ${fmt(times[times.length - 1])}`);
console.log('');
console.log(
  '  every run: the KB-JWT verified with verifyKeyBinding() (checked, outside the timing)',
);
