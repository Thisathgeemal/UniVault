/**
 * EVIDENCE ONLY: answers a verification request of the verifier portal as a wallet would, until the wallet's sharing
 * screen exists (docs/dev-log/evidence/s3-verification-waiting-guide.md). Against `npm run dev` with `db:seed` and
 * `keys:init` done.
 *
 *   1. receives a NEW Employment credential of Serendib Trading through the real OpenID4VCI endpoints (test wallet,
 *      own generated holder key; synthetic data)
 *   2. fetches the request of the QR code (request_uri), builds a presentation with crypto-core (the template's claims)
 *      and a key-binding JWT (aud = client_id, the request's nonce), and posts it to the response_uri
 *
 *   node scripts/evidence/s3-present.mjs "<request_uri>" [verified | extra | revoked]
 *     verified  the template's claims: the portal shows "Verification successful"
 *     extra     one claim more than asked for: rejected, extra_claim (Decision 044)
 *     revoked   the credential is revoked by the employer's admin first: rejected, credential_revoked
 *
 * Environment: SEED_STAFF_PASSWORD (required, never printed), UNIVAULT_EVIDENCE_ORIGIN (default http://localhost:4000).
 * Prints the steps and HTTP statuses only: never the credential, a disclosure, the nonce, the state or a token.
 */
import { fileURLToPath } from 'node:url';
import { sign } from 'node:crypto';
import { createKeyBindingJwt, createPresentation } from '../../crypto-core/dist/node/index.js';
import { createTestClient } from './wallet-client.mjs';

const ORIGIN = process.env.UNIVAULT_EVIDENCE_ORIGIN || 'http://localhost:4000';
const PASSWORD = process.env.SEED_STAFF_PASSWORD;
const [requestUri, mode = 'verified'] = process.argv.slice(2);
const ASKED = { 'employment-verification': ['full_name', 'employee_id', 'designation'] };

if (!PASSWORD || !requestUri || !['verified', 'extra', 'revoked'].includes(mode)) {
  console.error(
    'Usage: SEED_STAFF_PASSWORD=… node scripts/evidence/s3-present.mjs "<request_uri>" [verified|extra|revoked]',
  );
  process.exit(2);
}

const client = createTestClient({
  origin: ORIGIN,
  password: PASSWORD,
  seedFile: fileURLToPath(new URL('../../backend/seed-data/employees.json', import.meta.url)),
  prefix: 'EVP',
});
const step = (text) => console.log(`  > ${text}`);

// 1. A credential, as the wallet receives one
const officer = await client.loginAs('officer');
const held = await client.collect(await client.pending(officer), officer);
step('Employment credential received through OpenID4VCI (bound to a new holder key)');
if (mode === 'revoked') {
  const admin = await client.loginAs('admin');
  const res = await client.http('POST', `/credentials/${held.id}/revoke`, {
    token: admin,
    json: { reason: 'employment_ended' },
  });
  step(`revoked by the employer's admin (HTTP ${res.status})`);
}

// 2. The request of the QR code (its signature is the wallet's business; the backend's tests check it)
const fetched = await fetch(requestUri);
if (fetched.status !== 200) {
  console.error(
    `The request could not be fetched (HTTP ${fetched.status}): used, cancelled or expired? Start a new verification.`,
  );
  process.exit(1);
}
const request = JSON.parse(
  Buffer.from((await fetched.text()).split('.')[1], 'base64url').toString('utf8'),
);
const queryId = request.dcql_query.credentials[0].id;
const names = ASKED[queryId];
if (!names) {
  console.error(
    `This script answers employment-verification only (the request asks for ${queryId}).`,
  );
  process.exit(1);
}
step(`request fetched: ${queryId}`);

const shown = createPresentation(
  held.credential,
  mode === 'extra' ? [...names, 'department'] : names,
);
const kbJwt = await createKeyBindingJwt({
  presentation: shown,
  aud: request.client_id,
  nonce: request.nonce,
  sign: (data) =>
    new Uint8Array(sign('sha256', data, { key: held.privateKey, dsaEncoding: 'ieee-p1363' })),
});
const answer = await fetch(request.response_uri, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    vp_token: JSON.stringify({ [queryId]: [shown + kbJwt] }),
    state: request.state,
  }),
});
step(
  `presentation sent (${mode}): HTTP ${answer.status} – the wallet is told nothing more; see the portal`,
);
process.exit(answer.status === 200 ? 0 : 1);
