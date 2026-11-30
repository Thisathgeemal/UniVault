// npm run bench [-- --runs 100] [-- --json]: the PC baseline of the wallet's crypto benchmark (same operations, vectors
// and method as the phone: src/bench). Exit code 1 if any operation's correctness check failed.
import { parseArgs } from 'node:util';
import { createOperations, formatReport, runOperations, settingsFor } from '../dist/bench/index.js';
import { nodeEnvironment, nodePlatform } from './node-platform.mjs';

const { values } = parseArgs({
  options: { runs: { type: 'string', default: '30' } },
});

const settings = settingsFor(Number(values.runs));
const results = await runOperations(createOperations(nodePlatform), {
  now: () => performance.now(),
  pause: () => new Promise((resolve) => setImmediate(resolve)),
  settings,
});
console.log(
  formatReport({
    date: new Date().toISOString(),
    environment: nodeEnvironment(),
    settings,
    results,
    compatibility: [],
  }),
);
process.exitCode = results.some(({ state }) => state === 'failed') ? 1 : 0;
