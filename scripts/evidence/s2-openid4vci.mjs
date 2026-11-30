/**
 * The wallet's side of the OpenID4VCI evidence (started by s2-openid4vci.ps1, not on its own).
 * Plays issuer staff, a wallet and a thief, each with a generated test key, against the throwaway backend.
 * Codes, nonces and proofs are never printed; access tokens are cut to 6 characters, the SD-JWT to 20.
 * The PowerShell script's leak check gets them through a file in the throwaway folder.
 */
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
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

async function http(method, url, { token, scheme = 'Bearer', dpop, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `${scheme} ${token}`;
  if (dpop) headers.DPoP = dpop;
  if (json) headers['Content-Type'] = 'application/json';
  const body = json ? JSON.stringify(json) : form ? new URLSearchParams(form) : undefined;
  const target = url.startsWith('http') ? url : `${ORIGIN}/api/v1${url}`;
  const res = await fetch(target, { method, headers, body });
  const nonce = res.headers.get('dpop-nonce');
  if (nonce) keep(nonce);
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}
const statusLine = (res) => `${res.status} / ${res.headers.get('cache-control')}`;
const showError = (res) => {
  field('HTTP status', res.status);
  field('error', res.body.error);
  field('error_description', res.body.error_description);
  const challenge = res.headers.get('www-authenticate');
  if (challenge) field('WWW-Authenticate', challenge.split(', error_description')[0] + ' ...');
};
const cut = (value) => `${value.slice(0, 6)}... (${value.length} characters)`;

// --- Issuer staff: a holder, a pending credential and an offer --------------------------------
const login = await http('POST', '/auth/login', {
  json: { email: 'officer@serendib-trading.example', password: PASSWORD },
});
const staff = keep(login.body.accessToken);
const seed = JSON.parse(readFileSync(process.env.UNIVAULT_EVIDENCE_SEED, 'utf8')).records.find(
  (record) => record.issuer_key === ISSUER_ID,
);
let holderNumber = 10_000 + (Date.now() % 80_000);
/** A new holder, a pending credential and a fresh offer (15 seconds). */
async function newOffer() {
  holderNumber += 1;
  const holder = await http('POST', '/holders', {
    token: staff,
    json: { claims: { ...seed.claims, employee_id: `EVI-${holderNumber}` } },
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
  return { credential, offer, code };
}
const main = await newOffer();
const { credential, offer } = main;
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

// --- Keys, DPoP proofs (RFC 9449) and key proofs ----------------------------------------------
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function newKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { jwk: publicKey.export({ format: 'jwk' }), privateKey };
}
function jws(header, payload, { privateKey }) {
  const input = `${encode(header)}.${encode(payload)}`;
  const key = { key: privateKey, dsaEncoding: 'ieee-p1363' };
  return keep(`${input}.${sign('sha256', Buffer.from(input), key).toString('base64url')}`);
}
function dpopProof(key, url, nonce, token) {
  const payload = {
    jti: randomUUID(),
    htm: 'POST',
    htu: url,
    iat: Math.floor(Date.now() / 1000),
    ...(nonce ? { nonce } : {}),
    ...(token ? { ath: createHash('sha256').update(token).digest('base64url') } : {}),
  };
  return jws({ typ: 'dpop+jwt', alg: 'ES256', jwk: key.jwk }, payload, key);
}
const keyProof = (key, aud, cNonce) =>
  jws(
    { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: key.jwk },
    { aud, iat: Math.floor(Date.now() / 1000), nonce: cNonce },
    key,
  );
const formOf = (code) => ({ grant_type: PRE_AUTH, 'pre-authorized_code': code });
const tokenRequest = (code, dpop) =>
  http('POST', as.token_endpoint, { form: formOf(code), ...(dpop ? { dpop } : {}) });
const wallet = newKey();
const thief = newKey();
const walletThumbprint = computeEcJwkThumbprint(wallet.jwk);

section('TOKEN WITH DPOP OK');
says(`POST ${as.token_endpoint}   (DPoP proof without the server's nonce; code not printed)`);
const challenged = await tokenRequest(main.code, dpopProof(wallet, as.token_endpoint));
field('HTTP status', challenged.status);
field('error', challenged.body.error);
const asNonce = challenged.headers.get('dpop-nonce');
field('DPoP-Nonce', hidden(asNonce));
check(
  challenged.status === 400 && challenged.body.error === 'use_dpop_nonce',
  'the server asks for its nonce (RFC 9449 section 8); the code is not used',
);
says('the same request with the nonce and a new proof');
const token = await tokenRequest(main.code, dpopProof(wallet, as.token_endpoint, asNonce));
const accessToken = keep(token.body.access_token);
field('HTTP status / Cache-Control', statusLine(token));
field('access_token', cut(accessToken));
field('token_type', token.body.token_type);
field('expires_in', token.body.expires_in);
field('scope', token.body.scope);
field('DPoP key thumbprint (jkt)', walletThumbprint);
check(
  token.status === 200 && token.body.token_type === 'DPoP' && token.body.expires_in === 300,
  'token_type DPoP: bound to the wallet key, for 300 seconds',
);

section('TOKEN WITHOUT DPOP (rejected)');
const second = await newOffer();
says(`POST ${as.token_endpoint}   (a fresh code, no DPoP header)`);
const withoutDpop = await tokenRequest(second.code);
showError(withoutDpop);
check(
  withoutDpop.status === 400 && withoutDpop.body.error === 'invalid_dpop_proof',
  'no token without a proof',
);

section('EXPIRED CODE (rejected)');
const remaining = Date.parse(second.offer.body.expiresAt) - Date.now();
says(`waiting ${Math.max(0, Math.ceil(remaining / 1000)) + 1} seconds for that offer to expire`);
await new Promise((resolve) => setTimeout(resolve, Math.max(0, remaining) + 1000));
const expired = await tokenRequest(second.code, dpopProof(wallet, as.token_endpoint, asNonce));
showError(expired);
check(expired.status === 400 && expired.body.error === 'invalid_grant', 'the code has expired');

section('REUSED CODE (rejected)');
says(`POST ${as.token_endpoint}   (the first code again, with a correct proof)`);
const reused = await tokenRequest(main.code, dpopProof(wallet, as.token_endpoint, asNonce));
showError(reused);
check(reused.status === 400 && reused.body.error === 'invalid_grant', 'the code is single use');

section('NONCE');
says(`POST ${meta.nonce_endpoint}   (no token, no DPoP: not a protected resource)`);
const nonce = await http('POST', meta.nonce_endpoint);
const cNonce = keep(nonce.body.c_nonce);
const rsNonce = nonce.headers.get('dpop-nonce');
field('HTTP status / Cache-Control', statusLine(nonce));
field('c_nonce', hidden(cNonce));
field('DPoP-Nonce', hidden(rsNonce));
check(nonce.headers.get('cache-control') === 'no-store', 'uncacheable');

/** A credential request: DPoP proof by one key, key proof by another (normally the same). */
const credentialRequest = (dpopKey, proofKey, aud = credentialIssuer) =>
  http('POST', meta.credential_endpoint, {
    token: accessToken,
    scheme: 'DPoP',
    dpop: dpopProof(dpopKey, meta.credential_endpoint, rsNonce, accessToken),
    json: {
      credential_configuration_id: configId,
      proofs: { jwt: [keyProof(proofKey, aud, cNonce)] },
    },
  });

section('STOLEN TOKEN - DIFFERENT KEY (rejected)');
says(`POST ${meta.credential_endpoint}   (the token ${cut(accessToken)} with the thief's key)`);
const stolen = await credentialRequest(thief, thief);
showError(stolen);
field('thief key thumbprint', computeEcJwkThumbprint(thief.jwk));
check(
  stolen.status === 401 && stolen.body.error === 'invalid_token',
  'the token is bound to the wallet key',
);
says('the same token as a bearer token');
const bearer = await http('POST', meta.credential_endpoint, {
  token: accessToken,
  json: {
    credential_configuration_id: configId,
    proofs: { jwt: [keyProof(thief, credentialIssuer, cNonce)] },
  },
});
showError(bearer);
check(bearer.status === 401 && bearer.body.error === 'invalid_token', 'Bearer is refused');

section('KEY MISMATCH CREDENTIAL PROOF (rejected)');
says(`POST ${meta.credential_endpoint}   (DPoP proof by the wallet key, key proof by another key)`);
const mismatch = await credentialRequest(wallet, thief);
showError(mismatch);
check(
  mismatch.status === 400 && mismatch.body.error === 'invalid_proof',
  'the credential cannot be bound to another key',
);

section('BAD PROOF (rejected)');
says(`POST ${meta.credential_endpoint}   (key proof for another issuer)`);
const badProof = await credentialRequest(wallet, wallet, 'https://another-issuer.example');
showError(badProof);
check(badProof.status === 400 && badProof.body.error === 'invalid_proof', 'refused, not signed');

section('CREDENTIAL OK');
says(
  `POST ${meta.credential_endpoint}   (one key for both proofs; none of the refused requests used anything up)`,
);
const good = await credentialRequest(wallet, wallet);
const sdJwt = keep(good.body.credentials[0].credential);
const decode = (segment) => JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
const header = decode(sdJwt.split('.')[0]);
const payload = decode(sdJwt.split('.')[1]);
field('HTTP status / Cache-Control', statusLine(good));
field('response', `{ credentials: [ { credential } ] }, ${good.body.credentials.length} entry`);
field('credential (first 20 characters)', `${sdJwt.slice(0, 20)}...`);
field('header alg / typ', `${header.alg} / ${header.typ}`);
field('header kid', header.kid);
field('DPoP key thumbprint (jkt)', walletThumbprint);
field('cnf.jwk thumbprint', computeEcJwkThumbprint(payload.cnf.jwk));
const jwks = (await http('GET', vcIssuer.jwks_uri)).body.keys;
const verified = await verifySdJwt(
  sdJwt,
  jwks.find((key) => key.kid === header.kid),
);
for (const c of verified.checks) field(`verify: ${c.name}`, c.status);
check(verified.valid, 'verifies with the JWKS that jwt-vc-issuer points to (crypto-core)');
check(
  computeEcJwkThumbprint(payload.cnf.jwk) === walletThumbprint,
  'cnf thumbprint = DPoP jkt: one key from the token request to the credential',
);
check(payload.iss === credentialIssuer, 'iss is the credential issuer identifier');
says('a correct request again, with the used access token');
const again = await credentialRequest(wallet, wallet);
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
