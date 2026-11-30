/**
 * The staff's and the wallet's side of the status event evidence (started by s2-status-events.ps1, not on its
 * own). Issues synthetic credentials through the real OpenID4VCI endpoints, subscribes with their holder
 * keys and changes their statuses through the staff API.
 * Codes, tokens, proofs and SD-JWTs are never printed; a challenge nonce is replaced by its length.
 */
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { computeEcJwkThumbprint, verifyJwt } from '../../crypto-core/dist/node/index.js';

const ORIGIN = process.env.UNIVAULT_EVIDENCE_ORIGIN;
const PASSWORD = process.env.SEED_STAFF_PASSWORD;
const ISSUER_ID = 'employer-a';
const ISSUER = `${ORIGIN}/api/v1/issuers/${ISSUER_ID}`;
const PRE_AUTH = 'urn:ietf:params:oauth:grant-type:pre-authorized_code';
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

async function http(method, url, { token, scheme = 'Bearer', dpop, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `${scheme} ${token}`;
  if (dpop) headers.DPoP = dpop;
  if (json) headers['Content-Type'] = 'application/json';
  const body = json ? JSON.stringify(json) : form ? new URLSearchParams(form) : undefined;
  const target = url.startsWith('http') ? url : `${ORIGIN}/api/v1${url}`;
  const res = await fetch(target, { method, headers, body });
  const text = await res.text();
  const isJson = /json/.test(res.headers.get('content-type') ?? '');
  return { status: res.status, headers: res.headers, text, body: isJson ? JSON.parse(text) : null };
}

// --- Staff and a wallet: the real issuance flow -------------------------------------------------
const loginAs = async (who) =>
  keep(
    (
      await http('POST', '/auth/login', {
        json: { email: `${who}@serendib-trading.example`, password: PASSWORD },
      })
    ).body.accessToken,
  );
const officer = await loginAs('officer');
const admin = await loginAs('admin');
const seed = JSON.parse(readFileSync(process.env.UNIVAULT_EVIDENCE_SEED, 'utf8')).records.find(
  (record) => record.issuer_key === ISSUER_ID,
);
let number = 10_000 + (Date.now() % 80_000);
async function pending() {
  number += 1;
  const holder = await http('POST', '/holders', {
    token: officer,
    json: { claims: { ...seed.claims, employee_id: `EVS-${number}` } },
  });
  const made = await http('POST', '/credentials', {
    token: officer,
    json: { holderId: holder.body.id },
  });
  return made.body.id;
}
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jws(header, payload, privateKey) {
  const input = `${encode(header)}.${encode(payload)}`;
  const key = { key: privateKey, dsaEncoding: 'ieee-p1363' };
  return keep(`${input}.${sign('sha256', Buffer.from(input), key).toString('base64url')}`);
}
/** Offer → token (DPoP) → nonce → credential, as a wallet does it. */
async function collect(credentialId) {
  const offer = await http('POST', '/credential-offers', {
    token: officer,
    json: { credentialId },
  });
  const code = keep(offer.body.credentialOffer.grants[PRE_AUTH]['pre-authorized_code']);
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const iat = () => Math.floor(Date.now() / 1000);
  const dpop = (url, nonce, token) =>
    jws(
      { typ: 'dpop+jwt', alg: 'ES256', jwk },
      {
        jti: randomUUID(),
        htm: 'POST',
        htu: url,
        iat: iat(),
        ...(nonce ? { nonce } : {}),
        ...(token ? { ath: createHash('sha256').update(token).digest('base64url') } : {}),
      },
      privateKey,
    );
  const form = { grant_type: PRE_AUTH, 'pre-authorized_code': code };
  const url = `${ISSUER}/token`;
  const challenged = await http('POST', url, { form, dpop: dpop(url) });
  const first = keep(challenged.headers.get('dpop-nonce'));
  const token = keep((await http('POST', url, { form, dpop: dpop(url, first) })).body.access_token);
  const nonce = await http('POST', `${ISSUER}/nonce`);
  const second = keep(nonce.headers.get('dpop-nonce'));
  const proof = jws(
    { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk },
    { aud: ISSUER, iat: iat(), nonce: keep(nonce.body.c_nonce) },
    privateKey,
  );
  const target = `${ISSUER}/credential`;
  const res = await http('POST', target, {
    token,
    scheme: 'DPoP',
    dpop: dpop(target, second, token),
    json: { credential_configuration_id: 'EmploymentCredential', proofs: { jwt: [proof] } },
  });
  if (res.status !== 200) throw new Error(`the credential was not issued (HTTP ${res.status})`);
  keep(res.body.credentials[0].credential);
  return { id: credentialId, jwk, privateKey };
}

const first = await collect(await pending());
const second = await collect(await pending());

// --- The test client ----------------------------------------------------------------------------
const meta = (
  await http('GET', `${ORIGIN}/.well-known/openid-credential-issuer/api/v1/issuers/${ISSUER_ID}`)
).body;
const shown = (text) =>
  text.replace(/"nonce":"([^"]+)"/, (_all, nonce) => `"nonce":"(${nonce.length} characters)"`);

/** A connection; `messages` holds every message as it arrived. */
async function connect() {
  const ws = new WebSocket(meta.univault_events_endpoint);
  const messages = [];
  const closed = new Promise((resolve) => ws.addEventListener('close', resolve));
  ws.addEventListener('message', ({ data }) => messages.push(data));
  /** Message number n (from 1), waiting up to 5 seconds for it. */
  const message = async (n) => {
    for (let i = 0; i < 100 && messages.length < n; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 50));
    if (messages.length < n) throw new Error(`message ${n} did not arrive`);
    return messages[n - 1];
  };
  const nonce = keep(JSON.parse(await message(1)).nonce);
  const subscribe = (subscriptions) =>
    ws.send(JSON.stringify({ type: 'subscribe', subscriptions }));
  return { ws, messages, message, nonce, subscribe, closed };
}
/** The proof that the wallet holds the key of this credential. */
const proof = ({ id, jwk, privateKey }, nonce) =>
  jws(
    { typ: 'univault-subscribe+jwt', alg: 'ES256', jwk },
    { aud: ISSUER, credential_id: id, nonce, iat: Math.floor(Date.now() / 1000) },
    privateKey,
  );
const entry = (of, nonce) => ({ credentialId: of.id, proof: proof(of, nonce) });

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
const key = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const stranger = { jwk: key.publicKey.export({ format: 'jwk' }), privateKey: key.privateKey };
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
  ...Object.values(seed.claims).filter((v) => typeof v === 'string' && v.length > 3),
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
