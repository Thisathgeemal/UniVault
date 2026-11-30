// npm run check:benchmark-bundle: makes two real Android production exports (PowerShell or cmd, not Git Bash) and checks
//   1. WITHOUT the flag: nothing of the crypto benchmark is in the bundle;
//   2. with EXPO_PUBLIC_CRYPTO_BENCHMARK=true: all of it is (so that 1 cannot pass by looking for the wrong thing).
// Nothing of the developer's .env is used (EXPO_NO_DOTENV); the exports go to a temporary folder that is deleted.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** One text from every part: report, operations, published key, fixtures, wallet platform, screen, both languages. */
const MARKERS = [
  'univault-crypto-benchmark',
  'verify-received-employment',
  'c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721',
  'https://issuer.example/api/v1/issuers/employer-x',
  'crypto-benchmark-screen',
  'benchmark-share',
  'Run benchmark',
];
function bundleOf(flag) {
  const out = mkdtempSync(join(tmpdir(), 'univault-export-'));
  try {
    const env = { ...process.env, EXPO_NO_DOTENV: '1', CI: '1' };
    delete env.EXPO_PUBLIC_CRYPTO_BENCHMARK;
    if (flag) env.EXPO_PUBLIC_CRYPTO_BENCHMARK = 'true';
    const cli = join(root, 'node_modules', 'expo', 'bin', 'cli');
    const args = [
      'export',
      '--platform',
      'android',
      '--no-bytecode',
      '--clear',
      '--output-dir',
      out,
    ];
    const run = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 600_000,
    });
    if (run.status !== 0) {
      console.error(run.stdout, run.stderr);
      throw new Error('expo export failed');
    }
    const files = readdirSync(out, { recursive: true })
      .map((name) => join(out, name))
      .filter((file) => statSync(file).isFile() && /\.(js|hbc)$/.test(file));
    if (files.length === 0) throw new Error('no bundle was made');
    return files.map((file) => readFileSync(file, 'utf8')).join('\n');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const found = (bundle) => MARKERS.filter((marker) => bundle.includes(marker));
const size = (bundle) => `${(Buffer.byteLength(bundle) / 1024 / 1024).toFixed(2)} MB`;

const normal = bundleOf(false);
const inNormal = found(normal);
console.log(`without the flag: ${size(normal)}, benchmark parts found: ${inNormal.length}`);
const withFlag = bundleOf(true);
const inFlag = found(withFlag);
const all = MARKERS.length;
console.log(
  `with the flag:    ${size(withFlag)}, benchmark parts found: ${inFlag.length} of ${all}`,
);

if (inNormal.length > 0) {
  console.error(`FAILED: the normal bundle contains ${inNormal.join(', ')}`);
  process.exitCode = 1;
}
if (inFlag.length !== all) {
  const missing = MARKERS.filter((m) => !inFlag.includes(m));
  console.error(`FAILED: the benchmark bundle lacks ${missing.join(', ')}`);
  process.exitCode = 1;
}
if (!process.exitCode) console.log('check:benchmark-bundle: OK');
