/**
 * The wallet's side of the OpenID4VCI evidence (started by s2-openid4vci.ps1, not on its own).
 * Plays issuer staff, a wallet and a thief, each with a generated test key, against the throwaway backend.
 * Codes, tokens, nonces and proofs are never printed; the SD-JWT is cut to 20 characters.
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

// --- Issuer staff: a holder, a pending credential and an offer --------------------------------
const login = await http('POST', '/auth/login', {
  json: { email: 'officer@serendib-trading.example', password: PASSWORD, portal: 'issuer' },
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
field('access_token', hidden(accessToken));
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

section('NO TOKEN (rejected)');
says(`POST ${meta.credential_endpoint}   (no Authorization header)`);
const noToken = await http('POST', meta.credential_endpoint, {
  json: {
    credential_configuration_id: configId,
    proofs: { jwt: [keyProof(wallet, credentialIssuer, cNonce)] },
  },
});
showError(noToken);
check(noToken.status === 401 && noToken.body.error === 'invalid_token', 'refused');

section('STOLEN TOKEN - DIFFERENT KEY / WRONG KEY (rejected)');
says(`POST ${meta.credential_endpoint}   (the stolen token with the thief's key)`);
const stolen = await credentialRequest(thief, thief);
showError(stolen);
field('thief key thumbprint', computeEcJwkThumbprint(thief.jwk));
check(
  stolen.status === 401 && stolen.body.error === 'invalid_token',
  'the token is bound to the wallet key',
);

section('BEARER INSTEAD OF DPOP (rejected)');
says(`POST ${meta.credential_endpoint}   (Authorization: Bearer, the stolen token)`);
const bearer = await http('POST', meta.credential_endpoint, {
  token: accessToken,
  json: {
    credential_configuration_id: configId,
    proofs: { jwt: [keyProof(thief, credentialIssuer, cNonce)] },
  },
});
showError(bearer);
check(bearer.status === 401 && bearer.body.error === 'invalid_token', 'Bearer is refused');

section('KEY MISMATCH CREDENTIAL PROOF / PROOF KEY MISMATCH (rejected)');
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
field('Content-Type', good.headers.get('content-type'));
field('response', `{ credentials: [ { credential } ] }, ${good.body.credentials.length} entry`);
field('credential (first 20 characters)', `${sdJwt.slice(0, 20)}...`);
field('header alg / typ', `${header.alg} / ${header.typ}`);
field('header kid', header.kid);
field('payload iss', payload.iss);
field('payload vct', payload.vct);
field('payload jti', payload.jti);
field('payload iat / exp', `${payload.iat} / ${payload.exp}`);
field('cnf members', `${Object.keys(payload.cnf)} { ${Object.keys(payload.cnf.jwk).join(', ')} }`);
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
check(
  Object.keys(payload.cnf.jwk).sort().join() === 'crv,kty,x,y',
  'cnf has the public members only',
);

// --- Re-delivery (Decision 032) -----------------------------------------------------------------
/** A further request with the same token and key, as after a lost answer: everything else is fresh. */
async function again() {
  const fresh = await http('POST', meta.nonce_endpoint);
  return http('POST', meta.credential_endpoint, {
    token: accessToken,
    scheme: 'DPoP',
    dpop: dpopProof(wallet, meta.credential_endpoint, fresh.headers.get('dpop-nonce'), accessToken),
    json: {
      credential_configuration_id: configId,
      proofs: { jwt: [keyProof(wallet, credentialIssuer, keep(fresh.body.c_nonce))] },
    },
  });
}
section('REDELIVERY SAME KEY (same jti, new salts)');
const copies = [sdJwt];
for (const n of [2, 3]) {
  says(
    `POST ${meta.credential_endpoint}   (delivery ${n}: same token and key, fresh nonce and proofs)`,
  );
  const res = await again();
  const copy = keep(res.body.credentials[0].credential);
  copies.push(copy);
  const part = decode(copy.split('.')[1]);
  field('HTTP status', res.status);
  field('credential (first 20 characters)', `${copy.slice(0, 20)}...`);
  field('payload jti', part.jti);
  field('payload iat / exp', `${part.iat} / ${part.exp}`);
  field('cnf.jwk thumbprint', computeEcJwkThumbprint(part.cnf.jwk));
  const kid = decode(copy.split('.')[0]).kid;
  const result = await verifySdJwt(
    copy,
    jwks.find((key) => key.kid === kid),
  );
  check(result.valid, 'verifies with the JWKS');
  check(
    ['iss', 'vct', 'jti', 'iat', 'exp'].every((name) => part[name] === payload[name]) &&
      computeEcJwkThumbprint(part.cnf.jwk) === walletThumbprint,
    'the same iss, vct, jti, iat, exp and cnf as the first delivery',
  );
}
const saltsOf = (copy) =>
  copy
    .split('~')
    .slice(1, -1)
    .map((d) => decode(d)[0]);
const salts = copies.flatMap(saltsOf);
field('disclosures per copy', saltsOf(sdJwt).length);
field('different salts in all copies', new Set(salts).size);
check(
  new Set(salts).size === salts.length && copies.length === 3,
  'every disclosure has a new salt',
);

section('REDELIVERY LIMIT (4th refused)');
says(`POST ${meta.credential_endpoint}   (the same token and key, a fourth time)`);
const fourth = await again();
showError(fourth);
check(fourth.status === 401 && fourth.body.error === 'invalid_token', 'at most 3 deliveries');

section('REVOKED THEN REQUEST (refused)');
const other = await newOffer();
const otherToken = keep(
  (await tokenRequest(other.code, dpopProof(wallet, as.token_endpoint, asNonce))).body.access_token,
);
const requestOther = async () => {
  const fresh = await http('POST', meta.nonce_endpoint);
  return http('POST', meta.credential_endpoint, {
    token: otherToken,
    scheme: 'DPoP',
    dpop: dpopProof(wallet, meta.credential_endpoint, fresh.headers.get('dpop-nonce'), otherToken),
    json: {
      credential_configuration_id: configId,
      proofs: { jwt: [keyProof(wallet, credentialIssuer, keep(fresh.body.c_nonce))] },
    },
  });
};
const before = await requestOther();
keep(before.body.credentials[0].credential);
field('first delivery', before.status);
const adminLogin = await http('POST', '/auth/login', {
  json: { email: 'admin@serendib-trading.example', password: PASSWORD, portal: 'issuer' },
});
const revoked = await http('POST', `/credentials/${other.credential.body.id}/revoke`, {
  token: keep(adminLogin.body.accessToken),
  json: { reason: 'issued_in_error' },
});
field('revoked by the administrator', revoked.status);
says(`POST ${meta.credential_endpoint}   (the same token and key, after the revocation)`);
const afterRevocation = await requestOther();
showError(afterRevocation);
check(
  afterRevocation.status === 400 && afterRevocation.body.error === 'credential_request_denied',
  'a revoked credential is not delivered again',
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
for (const event of events) {
  const reason = event.reason ? ` (${event.reason})` : '';
  field('event', `${event.fromStatus ?? '(new)'} -> ${event.toStatus}${reason}`);
}
const issuedAfter = await issuedCount();
field('dashboard issued', `${issuedBefore} -> ${issuedAfter}`);
check(
  status.status === 'redeemed' && status.credentialStatus === 'valid',
  'offer redeemed, credential valid',
);
check(
  events.filter((event) => event.reason === 'redelivered').length === 2,
  'two re-deliveries recorded, no status change',
);
check(
  issuedAfter === issuedBefore + 2,
  'the dashboard counts two issued credentials (this one once, and the revoked one)',
);

writeFileSync(SECRETS_FILE, secrets.join('\n'));
process.exit(unexpected === 0 ? 0 : 1);
