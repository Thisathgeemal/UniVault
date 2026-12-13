#!/usr/bin/env node
// Runs an ai-service check with the service's own virtual environment (npm run ai:test | ai:lint | ai:typecheck),
// the dataset pipeline (npm run ai:dataset -- --real <export>; paths relative to ai-service/), or the feature parity
// goldens (npm run ai:golden → docs/api/ai-service/golden/).
// Cross-platform: ai-service/.venv/Scripts/python.exe (Windows) or ai-service/.venv/bin/python. Create the venv first
// (ai-service/README.md "Set-up"); this script never installs anything.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serviceDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ai-service');
const python = [
  path.join(serviceDir, '.venv', 'Scripts', 'python.exe'),
  path.join(serviceDir, '.venv', 'bin', 'python'),
].find((candidate) => existsSync(candidate));

const TASKS = {
  test: [['-m', 'pytest']],
  lint: [
    ['-m', 'ruff', 'check', '.'],
    ['-m', 'ruff', 'format', '--check', '.'],
  ],
  typecheck: [['-m', 'mypy']],
  dataset: [['-m', 'pipeline.run', '--config', 'pipeline/config/dataset-v1.yaml']],
  // the feature parity goldens (Decision 084): a DELIBERATE step after a definition changed; review the diff
  golden: [['-m', 'pipeline.golden']],
};

const task = process.argv[2];
if (!TASKS[task]) {
  console.error(
    `Usage: node scripts/ai-service.mjs <${Object.keys(TASKS).join('|')}> [extra args]`,
  );
  process.exit(2);
}
if (!python) {
  console.error('ai-service/.venv not found: create it first (ai-service/README.md, "Set-up").');
  process.exit(2);
}
const extra = process.argv.slice(3);
for (const args of TASKS[task]) {
  const result = spawnSync(python, [...args, ...extra], { cwd: serviceDir, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
