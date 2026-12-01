/**
 * Runs after `vite build` (npm run build): checks the production build in dist/.
 *   - index.html has the Content-Security-Policy, without unsafe-inline / unsafe-eval, and no inline script.
 *   - No eval / new Function in the bundle (the CSP forbids them).
 * Exits 1 with the reason if a check fails.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const html = readFileSync(join(dist, 'index.html'), 'utf8').replaceAll('&#39;', "'");
const bundle = readdirSync(join(dist, 'assets'))
  .filter((file) => file.endsWith('.js'))
  .map((file) => readFileSync(join(dist, 'assets', file), 'utf8'))
  .join('\n');

const problems = [];
if (!/http-equiv="Content-Security-Policy"[^>]*script-src 'self'/.test(html))
  problems.push('index.html has no Content-Security-Policy');
if (/unsafe-(inline|eval)/.test(html))
  problems.push('the Content-Security-Policy allows unsafe code');
if (/<script(?![^>]*\bsrc=)/.test(html)) problems.push('index.html has an inline script');
if (!bundle.includes('univault.verifier-portal.token'))
  problems.push('this is not the verifier portal');
if (/\bnew Function\s*\(/.test(bundle)) problems.push('new Function( found in the bundle');
if (/\beval\s*\(/.test(bundle)) problems.push('eval( found in the bundle');

if (problems.length > 0) {
  console.error(`Production bundle check failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Production bundle check: CSP present, no inline script, no eval / new Function.');
