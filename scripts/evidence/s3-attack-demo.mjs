/**
 * EVIDENCE ONLY: one valid presentation and eight attacked variants through verifyPresentationForSession(), as a table: the
 * outcome, the first failure (check / sub-check / reason code) and the status of all five checks.
 *
 *   npm run evidence:attacks          (from the repository root; builds crypto-core and claims-validation, then runs this
 *                                     file with the backend's tsx: it imports the engine's TypeScript source)
 *
 * Test keys only (made at run time by s3-engine-fixtures.mjs), synthetic claims, no network, never reads .env. Prints
 * codes and statuses only, never a token, disclosure or claim value. Screenshot: s3-eng-attack-demo
 * (docs/dev-log/evidence/s3-verification-engine-guide.md).
 */
import {
  ASKED,
  b64,
  context,
  deps,
  holderKey,
  NONCE,
  present,
  verifyPresentationForSession,
  vpToken,
  world,
} from './s3-engine-fixtures.mjs';

const { issuer, impostor, holder, credential } = await world();
const valid = await present(credential, ASKED, holder);
const [jwt, ...rest] = valid.split('~');
const disclosures = rest.slice(0, -1);
const kb = rest[rest.length - 1];

const cases = [
  ['0', 'valid presentation (control)', async () => valid, {}],
  [
    '1',
    'a disclosed value changed (designation → Director)',
    async () => {
      const [salt] = JSON.parse(Buffer.from(disclosures[2], 'base64url').toString());
      const changed = [...disclosures];
      changed[2] = b64([salt, 'designation', 'Director']);
      return [jwt, ...changed, kb].join('~');
    },
    {},
  ],
  [
    '2',
    'forged issuer signature (another key, same kid)',
    async () => {
      const { createSdJwt } = await import('../../crypto-core/dist/node/index.js');
      const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
      const { _sd, _sd_alg, cnf, ...envelope } = payload;
      void _sd;
      void _sd_alg;
      void cnf;
      const forged = await createSdJwt(
        {
          ...envelope,
          full_name: 'Evidence Synthetic Person',
          employee_id: 'EVD-0001',
          designation: 'Director',
        },
        ['full_name', 'employee_id', 'designation'],
        { kid: issuer.kid, privateKey: impostor.privateKeyPem },
        { holderJwk: holder.jwk },
      );
      return present(forged, ASKED, holder);
    },
    {},
  ],
  [
    '3',
    'alg "none" in the issuer header',
    async () => {
      const [, payload] = jwt.split('.');
      const header = b64({ alg: 'none', typ: 'dc+sd-jwt', kid: issuer.kid });
      return [`${header}.${payload}.AA`, ...disclosures, kb].join('~');
    },
    {},
  ],
  [
    '4',
    'replay: answer made for an earlier request (old nonce)',
    async () => present(credential, ASKED, holder, { nonce: `${NONCE}-old` }),
    {},
  ],
  [
    '5',
    'answer made for another verifier (aud)',
    async () =>
      present(credential, ASKED, holder, { aud: 'verifier_attestation:https://other.example/v' }),
    {},
  ],
  [
    '6',
    'stolen credential: proof signed by another wallet',
    async () => present(credential, ASKED, holder, { signer: holderKey() }),
    {},
  ],
  [
    '7',
    'over-disclosure: one claim more than asked for',
    async () => present(credential, [...ASKED, 'department'], holder),
    {},
  ],
  ['8', 'revoked credential', async () => valid, { status: 'revoked' }],
];

const mark = { passed: 'PASS', failed: 'FAIL', not_checked: ' -- ' };
const rows = [];
for (const [id, label, make, over] of cases) {
  const result = await verifyPresentationForSession(
    vpToken(await make()),
    context(),
    deps(issuer, over),
  );
  const failed = result.checks.find((c) => c.status === 'failed');
  const sub = failed?.subChecks.find((s) => s.status === 'failed');
  rows.push({
    id,
    label,
    outcome: result.outcome,
    where: failed ? `${failed.id} / ${sub.id}` : '',
    reason: result.firstFailureCode ?? '',
    checks: result.checks.map((c) => mark[c.status]).join(' '),
  });
}

const width = (key, title) => Math.max(title.length, ...rows.map((r) => r[key].length));
const columns = [
  ['id', '#'],
  ['label', 'case'],
  ['outcome', 'outcome'],
  ['where', 'first failure (check / sub-check)'],
  ['reason', 'reason code'],
  ['checks', 'sig  int  hold stat pol'],
];
const widths = columns.map(([key, title]) => width(key, title));
const line = (cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join(' | ');
console.log(
  'verifyPresentationForSession(): one valid presentation and eight attacks (test keys, synthetic data)',
);
console.log('');
console.log(line(columns.map(([, title]) => title)));
console.log(widths.map((w) => '-'.repeat(w)).join('-+-'));
for (const row of rows) console.log(line(columns.map(([key]) => row[key])));
console.log('');
console.log(
  'checks: issuer_signature, credential_integrity, holder_binding, revocation_status, policy',
);
console.log(
  'accepted only when all five passed (computeOutcome); -- = not checked (claims not trusted)',
);
const attacks = rows.slice(1);
const ok = rows[0].outcome === 'accepted' && attacks.every((r) => r.outcome === 'rejected');
console.log(
  ok
    ? `result: control accepted, ${attacks.length}/${attacks.length} attacks rejected`
    : 'result: UNEXPECTED',
);
process.exitCode = ok ? 0 : 1;
