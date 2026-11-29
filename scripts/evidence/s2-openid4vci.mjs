/**
 * The wallet's side of the OpenID4VCI evidence (started by s2-openid4vci.ps1, not on its own).
 * Plays issuer staff and a wallet with a generated test holder key against the throwaway backend.
 * Codes, tokens, nonces and proofs are never printed; the SD-JWT is cut to 20 characters.
 * The PowerShell script's leak check gets them through a file in the throwaway folder.
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { computeEcJwkThumbprint, verifySdJwt } from '../../crypto-core/dist/node/index.js';

const ORIGIN = process.env.UNIVAULT_EVIDENCE_ORIGIN;
const PASSWORD = process.env.SEED_STAFF_PASSWORD;
const SECRETS_FILE = process.env.UNIVAULT_EVIDENCE_SECRETS;
const ISSUER_ID = 'employer-a';
const ISSUER = `${ORIGIN}/api/v1/issuers/${ISSUER_ID}`;
const PRE_AUTH = 'urn:ietf:params:oauth:grant-type:pre-authorized_code';

let unexpected = 0;
const secrets = [];
const keep = (value) => {
  secrets.push(value);
  return value;
};
const section = (title) => console.log(`\n${'='.repeat(78)}\n  ${title}\n${'='.repeat(78)}`);
const field = (name, value) => console.log(`  ${name.padEnd(36)} ${value}`);
const says = (text) => console.log(`  > ${text}`);
const check = (ok, what) => {
  if (!ok) unexpected += 1;
  console.log(`  [${ok ? 'OK' : 'UNEXPECTED'}] ${what}`);
};
const hidden = (value) => `(${value.length} characters, not printed)`;

async function http(method, url, { token, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json) headers['Content-Type'] = 'application/json';
  const body = json ? JSON.stringify(json) : form ? new URLSearchParams(form) : undefined;
  const target = url.startsWith('http') ? url : `${ORIGIN}/api/v1${url}`;
  const res = await fetch(target, { method, headers, body });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}
const statusLine = (res) => `${res.status} / ${res.headers.get('cache-control')}`;
const showError = (res) => {
  field('HTTP status', res.status);
  field('error', res.body.error);
  field('error_description', res.body.error_description);
};

// --- Issuer staff: a holder, a pending credential and an offer --------------------------------
const login = await http('POST', '/auth/login', {
  json: { email: 'officer@serendib-trading.example', password: PASSWORD },
});
const staff = keep(login.body.accessToken);
const seed = JSON.parse(readFileSync(process.env.UNIVAULT_EVIDENCE_SEED, 'utf8')).records.find(
  (record) => record.issuer_key === ISSUER_ID,
);
const holder = await http('POST', '/holders', {
  token: staff,
  json: { claims: { ...seed.claims, employee_id: `EVI-${10_000 + (Date.now() % 90_000)}` } },
});
const credential = await http('POST', '/credentials', {
  token: staff,
  json: { holderId: holder.body.id },
});
const offer = await http('POST', '/credential-offers', {
  token: staff,
  json: { credentialId: credential.body.id },
});
const code = keep(offer.body.credentialOffer.grants[PRE_AUTH]['pre-authorized_code']);
const issuedCount = async () =>
  (await http('GET', '/dashboard/summary', { token: staff })).body.counts.issued;
const issuedBefore = await issuedCount();

// --- The wallet -------------------------------------------------------------------------------
section('METADATA');
const credentialIssuer = offer.body.credentialOffer.credential_issuer;
const wellKnown = (name) => `${ORIGIN}/.well-known/${name}${new URL(credentialIssuer).pathname}`;
field('offer credential_issuer', credentialIssuer);
says(`GET ${wellKnown('openid-credential-issuer')}`);
const issuerMeta = await http('GET', wellKnown('openid-credential-issuer'));
const meta = issuerMeta.body;
field('HTTP status / Cache-Control', statusLine(issuerMeta));
field('credential_endpoint', meta.credential_endpoint);
field('nonce_endpoint', meta.nonce_endpoint);
field('display', JSON.stringify(meta.display));
const [configId] = Object.keys(meta.credential_configurations_supported);
const { credential_metadata, ...config } = meta.credential_configurations_supported[configId];
field('configuration', configId);
for (const [name, value] of Object.entries(config)) field(`  ${name}`, JSON.stringify(value));
field('  claims described', credential_metadata.claims.map((c) => c.path[0]).join(', '));
says(`GET ${wellKnown('oauth-authorization-server')}`);
const as = (await http('GET', wellKnown('oauth-authorization-server'))).body;
for (const [name, value] of Object.entries(as)) field(name, JSON.stringify(value));
says(`GET ${wellKnown('jwt-vc-issuer')}`);
const vcIssuer = (await http('GET', wellKnown('jwt-vc-issuer'))).body;
for (const [name, value] of Object.entries(vcIssuer)) field(name, JSON.stringify(value));
check(
  [meta.credential_issuer, as.issuer, vcIssuer.issuer, ISSUER].every((i) => i === credentialIssuer),
  'offer, issuer metadata, authorization server and jwt-vc-issuer use one identifier',
);

const tokenForm = { grant_type: PRE_AUTH, 'pre-authorized_code': code };
section('TOKEN OK');
says(`POST ${as.token_endpoint}   (pre-authorized_code not printed)`);
const token = await http('POST', as.token_endpoint, { form: tokenForm });
const accessToken = keep(token.body.access_token);
field('HTTP status / Cache-Control', statusLine(token));
field('access_token', hidden(accessToken));
field('token_type', token.body.token_type);
field('expires_in', token.body.expires_in);
field('scope', token.body.scope);
check(token.status === 200 && token.body.expires_in === 300, 'access token for 300 seconds');

section('TOKEN REUSED (rejected)');
says(`POST ${as.token_endpoint}   (the same code again)`);
const reused = await http('POST', as.token_endpoint, { form: tokenForm });
showError(reused);
check(reused.status === 400 && reused.body.error === 'invalid_grant', 'the code is single use');

section('NONCE');
says(`POST ${meta.nonce_endpoint}`);
const nonce = await http('POST', meta.nonce_endpoint);
const cNonce = keep(nonce.body.c_nonce);
field('HTTP status / Cache-Control', statusLine(nonce));
field('c_nonce', hidden(cNonce));
check(nonce.headers.get('cache-control') === 'no-store', 'uncacheable');

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = publicKey.export({ format: 'jwk' });
function proofJwt(aud) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk };
  const payload = { aud, iat: Math.floor(Date.now() / 1000), nonce: cNonce };
  const input = `${encode(header)}.${encode(payload)}`;
  const key = { key: privateKey, dsaEncoding: 'ieee-p1363' };
  return keep(`${input}.${sign('sha256', Buffer.from(input), key).toString('base64url')}`);
}
const requestWith = (jwt) =>
  http('POST', meta.credential_endpoint, {
    token: accessToken,
    json: { credential_configuration_id: configId, proofs: { jwt: [jwt] } },
  });

// The bad proof goes first: it must not use up the access token (printed in its own section below)
const badProof = await requestWith(proofJwt('https://another-issuer.example'));
const good = await requestWith(proofJwt(credentialIssuer));

section('CREDENTIAL OK');
says(`POST ${meta.credential_endpoint}   (token and proof not printed)`);
const sdJwt = keep(good.body.credentials[0].credential);
const decode = (segment) => JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
const header = decode(sdJwt.split('.')[0]);
const payload = decode(sdJwt.split('.')[1]);
field('HTTP status / Cache-Control', statusLine(good));
field('response', `{ credentials: [ { credential } ] }, ${good.body.credentials.length} entry`);
field('credential (first 20 characters)', `${sdJwt.slice(0, 20)}...`);
field('header alg / typ', `${header.alg} / ${header.typ}`);
field('header kid', header.kid);
field('holder key thumbprint', computeEcJwkThumbprint(jwk));
field('cnf.jwk thumbprint', computeEcJwkThumbprint(payload.cnf.jwk));
const jwks = (await http('GET', vcIssuer.jwks_uri)).body.keys;
const verified = await verifySdJwt(
  sdJwt,
  jwks.find((key) => key.kid === header.kid),
);
for (const c of verified.checks) field(`verify: ${c.name}`, c.status);
check(verified.valid, 'verifies with the JWKS that jwt-vc-issuer points to (crypto-core)');
check(
  computeEcJwkThumbprint(payload.cnf.jwk) === computeEcJwkThumbprint(jwk),
  'cnf matches the holder key of the proof',
);
check(payload.iss === credentialIssuer, 'iss is the credential issuer identifier');

section('BAD PROOF (rejected)');
says(`POST ${meta.credential_endpoint}   (proof for another issuer, sent before the good one)`);
showError(badProof);
check(badProof.status === 400 && badProof.body.error === 'invalid_proof', 'refused, not signed');
says('a correct proof again, with the used access token');
const again = await requestWith(proofJwt(credentialIssuer));
showError(again);
check(
  again.status === 401 && again.body.error === 'invalid_token',
  'the access token is single use',
);

section('OFFER STATUS REDEEMED');
const status = (await http('GET', `/credential-offers/${offer.body.offerId}`, { token: staff }))
  .body;
field('offer status', status.status);
field('credential status', status.credentialStatus);
field('redeemedAt', status.redeemedAt);
const { events } = (
  await http('GET', `/credentials/${credential.body.id}/events`, { token: staff })
).body;
for (const event of events) field('event', `${event.fromStatus ?? '(new)'} -> ${event.toStatus}`);
const issuedAfter = await issuedCount();
field('dashboard issued', `${issuedBefore} -> ${issuedAfter}`);
check(
  status.status === 'redeemed' && status.credentialStatus === 'valid',
  'offer redeemed, credential valid',
);
check(issuedAfter === issuedBefore + 1, 'the dashboard counts one more issued credential');

writeFileSync(SECRETS_FILE, secrets.join('\n'));
process.exit(unexpected === 0 ? 0 : 1);
