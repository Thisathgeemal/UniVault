/**
 * The staff's and the wallet's side of the batch status evidence (started by s2-status-batch.ps1, with tsx,
 * not on its own). Issues synthetic credentials through the real OpenID4VCI endpoints and asks for their
 * statuses with the wallet's own client (wallet/src/status/status-client.ts).
 * Codes, tokens, nonces, proofs and SD-JWTs are never printed, the signed answers only decoded.
 */
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { computeRsaJwkThumbprint, verifyJwt } from '../../crypto-core/dist/node/index.js';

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
        json: { email: `${who}@serendib-trading.example`, password: PASSWORD, portal: 'issuer' },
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
const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString());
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
  return credentialId;
}
const issued = async () => collect(await pending());

const ids = { valid: await issued(), revoked: await issued(), superseded: await issued() };
await http('POST', `/credentials/${ids.revoked}/revoke`, {
  token: admin,
  json: { reason: 'employment_ended' },
});
const reissued = await http('POST', `/credentials/${ids.superseded}/reissue`, {
  token: officer,
  json: { reason: 'details_changed' },
});
ids.expired = await issued();
await http('POST', `/dev/credentials/${ids.expired}/simulate-expiry`, { token: admin });
ids.unknown = UNKNOWN_ID;
const waiting = await pending();

// --- The wallet's own client --------------------------------------------------------------------
/** Changes the answers on their way to the wallet. */
let onTheWay = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const res = await realFetch(url, init);
  if (!onTheWay || !String(url).endsWith('/status')) return res;
  const { status, headers } = res;
  return new Response(onTheWay(await res.text()), { status, headers });
};
// The client without a phone: only the build flag (development: http to this PC) and the source of
// random numbers (Node's) are replaced
const work = dirname(process.env.UNIVAULT_EVIDENCE_SECRETS);
const stub = join(work, 'app-info.cjs');
writeFileSync(stub, 'exports.privateHttpOffersAllowed = () => true;');
const random = join(work, 'crypto-setup.cjs');
writeFileSync(
  random,
  "exports.secureRandomBytes = (n) => new Uint8Array(require('node:crypto').randomBytes(n));",
);
const replaced = { '/config/app-info': stub, '/lib/crypto-setup': random };
registerHooks({
  resolve: (specifier, context, next) => {
    const file = Object.keys(replaced).find((end) => specifier.endsWith(end));
    return file
      ? { url: pathToFileURL(replaced[file]).href, format: 'commonjs', shortCircuit: true }
      : next(specifier, context);
  },
});
const { fetchStatuses } = await import('../../wallet/src/status/status-client.ts');

const newNonce = () => keep(randomBytes(16).toString('base64url'));
const ask = (credentialIds, nonce = newNonce()) =>
  http('POST', `${ISSUER}/status`, { json: { nonce, credentialIds } });
const payloadOf = (res) => decode(keep(res.text).split('.')[1]);

section('BATCH OK (valid, revoked, superseded, expired, unknown)');
const all = Object.values(ids);
says(`POST ${ISSUER}/status   (${all.length} credential ids in the body, no login)`);
const sentNonce = newNonce();
const batch = await ask(all, sentNonce);
field('HTTP status', batch.status);
field('Content-Type', batch.headers.get('content-type'));
field('Cache-Control', batch.headers.get('cache-control'));
const payload = payloadOf(batch);
console.log('  decoded payload:');
console.log(
  JSON.stringify({ ...payload, nonce: '(22 characters, as sent)' }, null, 2)
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n'),
);
check(batch.status === 200, 'answered without a login');
check(payload.nonce === sentNonce, 'the nonce of the request is in the signed payload');
check(
  payload.statuses.map((s) => s.status).join() === Object.keys(ids).join(),
  'all five statuses in one answer, in the order asked for',
);
const replacement = reissued.body.credential.id;
check(
  Object.keys(payload).join() === 'iss,iat,exp,nonce,statuses' &&
    payload.statuses.every((s) => Object.keys(s).join() === 'credentialId,status') &&
    !JSON.stringify(payload).includes(replacement),
  'no reason, replacement, time of change, holder or staff data',
);
let same = true;
for (const { credentialId, status } of payload.statuses) {
  const single = await http('GET', `/status/${credentialId}`);
  same &&= status === (single.status === 404 ? 'unknown' : single.body.status);
}
check(same, 'the same as GET /status/:credentialId for each of them');
const wallet = await fetchStatuses(ISSUER, all);
field('wallet client', wallet.statuses.map((s) => s.status).join(', '));
check(
  JSON.stringify(wallet.statuses) === JSON.stringify(payload.statuses),
  "the wallet's client accepts the answer and returns the same",
);

section('UNKNOWN EQUALS PENDING');
const one = async (id) => {
  const res = await ask([id]);
  return { res, status: payloadOf(res).statuses[0] };
};
const a = await one(UNKNOWN_ID);
const b = await one(waiting);
const c = await one(replacement);
field('an id that does not exist', JSON.stringify(a.status));
field('a pending credential', JSON.stringify(b.status));
field('a pending replacement', JSON.stringify(c.status));
check(
  [b, c].every(
    ({ res, status }) =>
      status.status === 'unknown' &&
      res.status === a.res.status &&
      res.text.length === a.res.text.length &&
      res.headers.get('content-type') === a.res.headers.get('content-type'),
  ) && a.status.status === 'unknown',
  'the same answer: same status, headers and length, only the id differs',
);

section('SIGNATURE VERIFIED');
const vcIssuer = (
  await http('GET', `${ORIGIN}/.well-known/jwt-vc-issuer/api/v1/issuers/${ISSUER_ID}`)
).body;
const meta = (
  await http('GET', `${ORIGIN}/.well-known/openid-credential-issuer/api/v1/issuers/${ISSUER_ID}`)
).body;
const { keys } = (await http('GET', vcIssuer.jwks_uri)).body;
const header = decode(batch.text.split('.')[0]);
const result = verifyJwt(batch.text, keys, 'univault-status+jwt');
field('univault_status_endpoint', meta.univault_status_endpoint);
field('jwks_uri (jwt-vc-issuer)', vcIssuer.jwks_uri);
field('header typ / alg', `${header.typ} / ${header.alg}`);
field('header kid', header.kid);
field('published key thumbprint', computeRsaJwkThumbprint(keys[0]));
field('payload iss', payload.iss);
field('payload iat', `${payload.iat} (${new Date(payload.iat * 1000).toISOString()})`);
field('payload exp', `${payload.exp} (iat + ${payload.exp - payload.iat} s)`);
check(result.valid, 'RS256 signature verifies with the published JWKS (crypto-core)');
check(
  header.kid === keys[0].kid && payload.iss === ISSUER && meta.credential_issuer === ISSUER,
  'kid is the published key, iss the credential issuer identifier',
);
check(
  payload.exp - payload.iat === 300 && Math.abs(payload.iat - Date.now() / 1000) < 60,
  'made now, for 300 seconds',
);

section('TAMPERED RESPONSE (rejected by the client)');
const rejected = async (change) => {
  onTheWay = change;
  const problem = await fetchStatuses(ISSUER, [ids.revoked]).then(
    ({ statuses }) => `accepted as ${statuses[0].status}`,
    (error) => `${error.name}: ${error.problem}`,
  );
  onTheWay = null;
  return problem;
};
const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const edit = (text, change, key) => {
  const [head, body, signature] = text.split('.');
  const input = `${head}.${encode(change(decode(body)))}`;
  return key
    ? `${input}.${sign('sha256', Buffer.from(input), key).toString('base64url')}`
    : `${input}.${signature}`;
};
const toValid = (p) => ({ ...p, statuses: p.statuses.map((s) => ({ ...s, status: 'valid' })) });
for (const [what, change, expected] of [
  ['revoked changed to valid', (text) => edit(text, toValid), 'bad-signature'],
  ['... and signed by a stranger', (text) => edit(text, toValid, other), 'bad-signature'],
  ['the answer replaced by JSON', () => '{"statuses":[]}', 'malformed'],
]) {
  const problem = await rejected(change);
  field(what, problem);
  check(problem === `StatusError: ${expected}`, 'rejected, no status is returned');
}
const untouched = await rejected((text) => text);
field('unchanged', untouched);
check(untouched === 'accepted as revoked', 'the unchanged answer is accepted');

section('REPLAYED RESPONSE (rejected by the client)');
const target = await issued();
let recorded = '';
onTheWay = (text) => (recorded = keep(text));
const honest = await fetchStatuses(ISSUER, [target]);
onTheWay = null;
field('first request', honest.statuses[0].status);
await http('POST', `/credentials/${target}/revoke`, {
  token: admin,
  json: { reason: 'issued_in_error' },
});
says('the credential is revoked; then the recorded answer is sent to the next request');
onTheWay = () => recorded;
const replayed = await fetchStatuses(ISSUER, [target]).then(
  ({ statuses }) => `accepted as ${statuses[0].status}`,
  (error) => `${error.name}: ${error.problem}`,
);
onTheWay = null;
const stillSigned = verifyJwt(recorded, keys, 'univault-status+jwt');
field('recorded answer: signature', stillSigned.valid ? 'valid' : 'invalid');
field(
  'recorded answer: exp',
  stillSigned.payload.exp > Date.now() / 1000 ? 'not passed' : 'passed',
);
field('wallet client', replayed);
check(
  stillSigned.valid && replayed === 'StatusError: wrong-nonce',
  'a genuine, unexpired answer to an earlier request is rejected',
);
const fresh = await fetchStatuses(ISSUER, [target]);
field('the real answer', fresh.statuses[0].status);
check(fresh.statuses[0].status === 'revoked', 'the wallet then learns the revocation');

/** A refused request. */
async function refused(title, what, credentialIds, nonce = newNonce()) {
  section(title);
  says(`POST ${ISSUER}/status   (${what})`);
  const res = await ask(credentialIds, nonce);
  field('HTTP status', res.status);
  field('error code', res.body.error.code);
  field('details', JSON.stringify(res.body.error.details));
  check(
    res.status === 400 && res.body.error.code === 'VALIDATION_ERROR',
    'the whole request is refused',
  );
}
await refused(
  'TOO MANY IDS (400)',
  '51 ids',
  Array.from({ length: 51 }, () => randomUUID()),
);
await refused('DUPLICATE IDS (400)', 'one id twice', [ids.valid, ids.valid]);
await refused('MALFORMED ID (400)', 'a valid id and "not-a-uuid"', [ids.valid, 'not-a-uuid']);
await refused('MALFORMED NONCE (400)', 'a nonce of 15 bytes', [ids.valid], 'A'.repeat(20));

writeFileSync(process.env.UNIVAULT_EVIDENCE_SECRETS, secrets.join('\n'));
process.exitCode = unexpected === 0 ? 0 : 1;
