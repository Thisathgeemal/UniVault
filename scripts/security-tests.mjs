#!/usr/bin/env node
/**
 * `npm run test:security` (docs/testing/security-test-plan.md): ONLY the presentation security suites, three layers,
 * with verbose output and JUnit XML for the report (scripts/evidence/s3-security-report.mjs):
 *
 *   L1  crypto-core/test/security-presentation.test.ts         crypto-core verifyPresentation()
 *   L2  backend/test/security-presentation-engine.test.ts      verifyPresentationForSession() + the session lifecycle
 *   L3  backend/test/security-presentation-http.test.ts        the OpenID4VP response endpoint, end to end
 *
 * JUnit files go to test-results/security/ (git-ignored: raw results are never committed). Every suite runs even if
 * an earlier one fails; the exit code is 1 if any failed. The root script builds crypto-core and claims-validation
 * first (the backend imports their dist). Run it from PowerShell or cmd on Windows (Vitest fails under Git Bash).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const RESULTS_DIR = join(ROOT, 'test-results', 'security');

export const SUITES = [
  {
    layer: 'L1',
    package: 'crypto-core',
    files: ['test/security-presentation.test.ts'],
    junit: 'L1-crypto-core.xml',
  },
  {
    layer: 'L2',
    package: 'backend',
    files: ['test/security-presentation-engine.test.ts'],
    junit: 'L2-backend-engine.xml',
  },
  {
    layer: 'L3',
    package: 'backend',
    files: ['test/security-presentation-http.test.ts'],
    junit: 'L3-backend-http.xml',
  },
];

function main() {
  rmSync(RESULTS_DIR, { recursive: true, force: true });
  mkdirSync(RESULTS_DIR, { recursive: true });
  let failed = 0;
  for (const suite of SUITES) {
    const cwd = join(ROOT, suite.package);
    console.log(`\n=== ${suite.layer} ${suite.package}: ${suite.files.join(', ')}\n`);
    const run = spawnSync(
      process.execPath,
      [
        join(cwd, 'node_modules', 'vitest', 'vitest.mjs'),
        'run',
        ...suite.files,
        '--reporter=verbose',
        '--reporter=junit',
        `--outputFile.junit=${join(RESULTS_DIR, suite.junit)}`,
      ],
      {
        cwd,
        stdio: 'inherit',
        env: { ...process.env, FORCE_COLOR: process.env.FORCE_COLOR ?? '1' },
      },
    );
    if (run.status !== 0) failed += 1;
  }
  console.log(
    `\ntest:security: ${SUITES.length - failed}/${SUITES.length} suites passed; JUnit XML in ${RESULTS_DIR}`,
  );
  process.exit(failed === 0 ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
