/**
 * The staff's and the wallet's side of the status event evidence (started by s2-status-events.ps1, not on its
 * own). Issues synthetic credentials through the real OpenID4VCI endpoints, subscribes with their holder
 * keys and changes their statuses through the staff API.
 * Codes, tokens, proofs and SD-JWTs are never printed; a challenge nonce is replaced by its length.
 */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { computeEcJwkThumbprint, verifyJwt } from '../../crypto-core/dist/node/index.js';
import { createTestClient, printable as shown } from './wallet-client.mjs';

const ORIGIN = process.env.UNIVAULT_EVIDENCE_ORIGIN;
const PASSWORD = process.env.SEED_STAFF_PASSWORD;
const ISSUER_ID = 'employer-a';
const ISSUER = `${ORIGIN}/api/v1/issuers/${ISSUER_ID}`;
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

let unexpected = 0;
const secrets = [];
const keep = (value) => {
  secrets.push(value);
  return value;
};
const section = (title) => console.log(`\n${'='.repeat(78)}\n  ${title}\n${'='.repeat(78)}`);
const field = (name, value) => console.log(`  ${name.padEnd(28)} ${value}`);
const says = (text) => console.log(`  > ${text}`);
const check = (ok, what) => {
  if (!ok) unexpected += 1;
  console.log(`  [${ok ? 'OK' : 'UNEXPECTED'}] ${what}`);
};

const client = createTestClient({
  origin: ORIGIN,
  password: PASSWORD,
  seedFile: process.env.UNIVAULT_EVIDENCE_SEED,
  issuerId: ISSUER_ID,
  keep,
});
const { http, connect, entry } = client;
const officer = await client.loginAs('officer');
const admin = await client.loginAs('admin');
const pending = () => client.pending(officer);

const first = await client.collect(await pending(), officer);
const second = await client.collect(await pending(), officer);
const meta = await client.metadata();

section('SUBSCRIBED (accepted 2)');
field('univault_events_endpoint', meta.univault_events_endpoint);
const wallet = await connect();
says(`connected; the server sent ${shown(wallet.messages[0])}`);
says('subscribe: 2 credentials, each with a proof of its own holder key (proofs not printed)');
field('holder key thumbprint 1', computeEcJwkThumbprint(first.jwk));
field('holder key thumbprint 2', computeEcJwkThumbprint(second.jwk));
wallet.subscribe([entry(first, wallet.nonce), entry(second, wallet.nonce)]);
const answer = await wallet.message(2);
field('answer', answer);
check(answer === '{"type":"subscribed","accepted":2,"rejected":0}', 'both accepted');

section('WRONG KEY (rejected)');
const stranger = client.newKey();
const answers = [];
for (const [what, target] of [
  ["another wallet's credential", first.id],
  ['an id that does not exist', UNKNOWN_ID],
  ['a pending credential', await pending()],
]) {
  const other = await connect();
  other.subscribe([entry({ ...stranger, id: target }, other.nonce)]);
  const text = await other.message(2);
  answers.push(`${text}, then close ${(await other.closed).code}`);
  field(what, answers.at(-1));
}
check(
  new Set(answers).size === 1 && answers[0].includes('"accepted":0,"rejected":1'),
  'rejected, with the same answer in every case',
);
const eavesdropper = await connect(); // connected, not subscribed

section('REVOKE EVENT (credential id only)');
says(`POST /credentials/${first.id}/revoke   (administrator, reason employment_ended)`);
const revoked = await http('POST', `/credentials/${first.id}/revoke`, {
  token: admin,
  json: { reason: 'employment_ended' },
});
field('HTTP status', revoked.status);
const revokeEvent = await wallet.message(3);
field('message', revokeEvent);
check(
  revokeEvent === JSON.stringify({ type: 'status-changed', credentialId: first.id }),
  'type and credential id, nothing else',
);

section('REISSUE EVENT');
says(`POST /credentials/${second.id}/reissue   (officer, reason details_changed)`);
const reissued = await http('POST', `/credentials/${second.id}/reissue`, {
  token: officer,
  json: { reason: 'details_changed' },
});
field('HTTP status', reissued.status);
const reissueEvent = await wallet.message(4);
const replacement = reissued.body.credential.id;
field('message', reissueEvent);
field('replacement (not sent)', replacement);
check(
  reissueEvent === JSON.stringify({ type: 'status-changed', credentialId: second.id }),
  'the id of the superseded credential',
);

section('PULL AFTER EVENT (signed status)');
const pullNonce = keep(randomBytes(16).toString('base64url'));
says(`POST ${meta.univault_status_endpoint}   (the two ids; Decision 033)`);
const pulled = await http('POST', meta.univault_status_endpoint, {
  json: { nonce: pullNonce, credentialIds: [first.id, second.id] },
});
const { keys } = (await http('GET', `${ISSUER}/keys`)).body;
const verified = verifyJwt(keep(pulled.text), keys, 'univault-status+jwt');
for (const { credentialId, status } of verified.payload.statuses) field(credentialId, status);
check(
  verified.valid && verified.payload.nonce === pullNonce && verified.payload.iss === ISSUER,
  'signed by the issuer, for this request',
);
check(
  verified.payload.statuses.map((s) => s.status).join() === 'revoked,superseded',
  'the statuses come from the signed answer, not from the message',
);

section('NO PERSONAL DATA (every message in full)');
await new Promise((resolve) => setTimeout(resolve, 500)); // nothing more may come
wallet.messages.forEach((text, i) => field(`message ${i + 1}`, shown(text)));
const everything = wallet.messages.join(' ');
const forbidden = [
  ...Object.values(client.claims).filter((v) => typeof v === 'string' && v.length > 3),
  'employment_ended',
  'details_changed',
  'revoked',
  'superseded',
  replacement,
];
check(
  wallet.messages.length === 4 && forbidden.every((value) => !everything.includes(value)),
  `none of ${forbidden.length} claim values, reasons, statuses and the replacement id`,
);
check(
  eavesdropper.messages.length === 1,
  'a connection without a subscription got only its challenge',
);
for (const { ws } of [wallet, eavesdropper]) ws.close();

writeFileSync(process.env.UNIVAULT_EVIDENCE_SECRETS, secrets.join('\n'));
process.exitCode = unexpected === 0 ? 0 : 1;
