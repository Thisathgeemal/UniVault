/**
 * EVIDENCE: lost-device recovery (FR-WAL-04; Decisions 085-087; docs/security/device-recovery.md;
 * docs/dev-log/evidence/s4-device-recovery-guide.md). Against a RUNNING backend (npm run dev in backend/, db:seed and
 * keys:init done):
 *
 *   npm run evidence:device-recovery [-- --base-url http://localhost:4000]
 *
 *    1  the OLD phone receives an Employment credential (real OpenID4VCI endpoints, a generated holder key)
 *    2  a verifier checks it                                      → accepted
 *    3  the issuer's OFFICER opens a recovery case                 → opened (method + a short desk reference)
 *    4  four eyes: the officer cannot approve; an admin cannot approve a case they opened themselves
 *    5  the ADMIN approves the officer's case                     → key deactivated, credential revoked, one offer
 *    6  the old phone presents again                              → rejected, credential_revoked
 *    7  the old phone asks the live channel                       → refused, its credential listed as deactivated
 *    8  the old phone tries to collect the replacement            → refused (its key is deactivated)
 *    9  the NEW phone collects the replacement with a NEW key     → issued
 *   10  a verifier checks the new phone's credential              → accepted
 *   11  the case                                                  → completed; its audit
 *
 * Synthetic data only (a seed employee with a generated employee number). Prints a step table, ids shortened to 8
 * characters, outcomes and reason codes: never a token, an offer code or QR content (only its length), a nonce, a
 * proof, a claim or a credential. Rate limits are respected (paced).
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
  const options = { baseUrl: 'http://localhost:4000' };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--base-url') options.baseUrl = new URL(value).origin;
    else throw new Error(`unknown option ${flag}`);
  }
  return options;
}

let options;
try {
  options = parse(process.argv.slice(2));
} catch (error) {
  console.error(
    `${error.message}\n\nUsage: npm run evidence:device-recovery -- [--base-url http://localhost:4000]`,
  );
  process.exit(2);
}
const origin = options.baseUrl;
const api = `${origin}/api/v1`;
const password = process.env.SEED_STAFF_PASSWORD || DEV_SEED_PASSWORD;
const template = TEMPLATES.employment;
const short = (id) => (typeof id === 'string' ? `${id.slice(0, 8)}…` : String(id));

// evidence:deps rebuilds crypto-core / claims-validation first, and `npm run dev` (tsx watch) restarts on that: wait
// up to 20 s for it to answer again
let health = null;
for (let attempt = 0; attempt < 20 && !health; attempt += 1) {
  if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1000));
  health = await fetch(`${api}/health`, { signal: AbortSignal.timeout(3000) })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
}
if (!health) {
  console.error(`No backend answers at ${origin} (start it with npm run dev in backend/).`);
  process.exit(1);
}

const client = createTestClient({
  origin,
  password,
  seedFile: join(ROOT, 'backend', 'seed-data', template.credential.seedFile),
  issuerId: template.credential.issuerId,
  domain: template.credential.domain,
  credentialType: template.credential.credentialType,
  prefix: 'RECDEMO',
});
const officer = await client.loginAs('officer');
const admin = await client.loginAs('admin');
const staffCall = (method, path, token, json) => client.http(method, path, { token, json });

const verifierLogin = await fetch(`${api}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: VERIFIER_STAFF, password, portal: 'verifier' }),
});
if (verifierLogin.status !== 200) {
  console.error(`The verifier staff member could not sign in (HTTP ${verifierLogin.status}).`);
  process.exit(1);
}
const verifier = { Authorization: `Bearer ${(await verifierLogin.json()).accessToken}` };
const walletPace = pacer(1100);
const statusPace = pacer(550);

/** One verification as a wallet answers it: the stored outcome and first reason code. */
async function verification(held) {
  const created = await fetch(`${api}/verifier/sessions`, {
    method: 'POST',
    headers: { ...verifier, 'Content-Type': 'application/json' },
    body: JSON.stringify({ templateId: template.templateId }),
  });
  if (created.status !== 201) throw new Error(`session not created (HTTP ${created.status})`);
  const session = await created.json();
  await walletPace();
  const { status, request } = await loadRequest(
    new URL(session.qrContent).searchParams.get('request_uri'),
    origin,
  );
  if (status !== 200) throw new Error(`request_uri refused (HTTP ${status})`);
  await walletPace();
  const answer = await present(request, held, defaultClaims(request.dcql_query));
  for (let poll = 0; poll < 20; poll += 1) {
    await statusPace();
    const res = await fetch(`${api}/verifier/sessions/${session.sessionId}/status`, {
      headers: verifier,
    });
    if (res.status === 200 && TERMINAL.has((await res.json()).state)) break;
  }
  const result = await fetch(`${api}/verifier/sessions/${session.sessionId}/result`, {
    headers: verifier,
  });
  const body = result.status === 200 ? await result.json() : null;
  return {
    wallet: answer.body?.univault_outcome ?? `http_${answer.status}`,
    outcome: body?.outcome ?? 'none',
    reason: body?.reasonCode ?? '',
  };
}

const rows = [];
let failed = false;
function step(n, what, actor, result, expected) {
  const ok = result === expected;
  if (!ok) failed = true;
  rows.push({ step: n, what, by: actor, result, expected, '': ok ? 'OK' : 'UNEXPECTED' });
}

// 1-2 the old phone
const oldPhone = await client.collect(await client.pending(officer), officer);
step(1, `credential ${short(oldPhone.id)} issued to the OLD phone`, 'wallet', 'issued', 'issued');
const before = await verification(oldPhone);
step(2, 'verifier checks the old phone', 'verifier', before.outcome, 'accepted');

// 3 the officer opens the case
const opened = await staffCall('POST', '/recovery-cases', officer, {
  credentialIds: [oldPhone.id],
  identityCheckMethod: 'in_person_id_document',
  identityCheckReference: 'HR-DESK DEMO',
});
const caseId = opened.body?.id;
step(
  3,
  `officer opens case ${short(caseId)} (in_person_id_document)`,
  'officer',
  `${opened.status} ${opened.body?.status ?? opened.body?.error?.code}`,
  '201 opened',
);

// 4 four eyes
const byOfficer = await staffCall('POST', `/recovery-cases/${caseId}/approve`, officer);
step(4, 'officer tries to approve', 'officer', `${byOfficer.status}`, '403');
const decoy = await client.collect(await client.pending(officer), officer);
const ownCase = await staffCall('POST', '/recovery-cases', admin, {
  credentialIds: [decoy.id],
  identityCheckMethod: 'existing_hr_record',
  identityCheckReference: 'HR-FILE DEMO',
});
const selfApproval = await staffCall('POST', `/recovery-cases/${ownCase.body?.id}/approve`, admin);
step(
  4,
  `admin approves the case they opened (${short(ownCase.body?.id)})`,
  'admin',
  `${selfApproval.status} ${selfApproval.body?.error?.code}`,
  '403 SELF_APPROVAL_FORBIDDEN',
);
await staffCall('POST', `/recovery-cases/${ownCase.body?.id}/cancel`, admin);

// 5 the admin approves the officer's case
const approved = await staffCall('POST', `/recovery-cases/${caseId}/approve`, admin);
const offer = approved.body?.offers?.[0];
step(
  5,
  `admin approves: ${approved.body?.offers?.length ?? 0} offer, replacement ${short(offer?.replacementCredentialId)}, QR ${offer?.qrContent?.length ?? 0} chars (shown once)`,
  'admin',
  `${approved.status} ${approved.body?.recoveryCase?.status}`,
  '200 approved',
);
if (!offer) {
  console.table(rows);
  console.error('\nThe case was not approved: stopping.');
  process.exit(1);
}
const code = client.codeOf(offer.qrContent);

// 6-8 the old phone
const after = await verification(oldPhone);
step(
  6,
  'verifier checks the OLD phone again',
  'verifier',
  `${after.outcome} ${after.reason}`,
  'rejected credential_revoked',
);
const channel = await client.connect();
channel.subscribe([client.entry(oldPhone, channel.nonce)]);
const answer = JSON.parse(await channel.message(2));
channel.ws.close();
step(
  7,
  'old phone subscribes to the live channel',
  'wallet',
  `accepted ${answer.accepted}, deactivated ${(answer.deactivated ?? []).length}`,
  'accepted 0, deactivated 1',
);
const stolen = await client.receive(code, { jwk: oldPhone.jwk, privateKey: oldPhone.privateKey });
step(
  8,
  'old phone tries to collect the replacement',
  'wallet',
  stolen.ok ? 'issued' : `${stolen.status} ${stolen.error}`,
  '400 invalid_dpop_proof',
);

// 9-10 the new phone
const newKey = client.newKey();
const collected = await client.receive(code, newKey);
step(
  9,
  'NEW phone collects the replacement with a NEW key',
  'wallet',
  collected.ok ? 'issued' : `${collected.status} ${collected.error}`,
  'issued',
);
const newPhone = { id: offer.replacementCredentialId, ...collected.held };
const accepted = collected.ok ? await verification(newPhone) : { outcome: 'none' };
step(10, 'verifier checks the NEW phone', 'verifier', accepted.outcome, 'accepted');

// 11 the case and its audit
const final = await staffCall('GET', `/recovery-cases/${caseId}`, officer);
step(11, `case ${short(caseId)}`, 'officer', final.body?.status, 'completed');

console.log('UniVault lost-device recovery demo (Decisions 085-087)');
console.log(`  backend ${new URL(origin).host}, issuer ${template.credential.issuerId}\n`);
console.table(rows);
const audit = await staffCall('GET', `/recovery-cases/${caseId}/events`, officer);
console.log(
  `\nAudit of case ${short(caseId)} (recovery_case_events; no personal data, no reference):`,
);
console.table(
  (audit.body?.events ?? []).map((e) => ({
    event: e.eventType,
    by: e.staff?.displayName ?? '(wallet)',
    credentials: e.credentialIds.map(short).join(' '),
    count: e.itemCount ?? '',
    at: e.createdAt,
  })),
);
console.log(
  failed
    ? '\nSome steps did not give the expected result (see UNEXPECTED).'
    : '\nEvery step gave the expected result.',
);
process.exit(failed ? 1 : 0);
