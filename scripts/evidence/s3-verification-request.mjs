/**
 * The staff's and the wallet's side of the verification request evidence (started by s3-verification-request.ps1,
 * not on its own). Nonces, states and handles are never printed: only their lengths and whether they differ.
 */
import { writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { findTemplate, toDcqlQuery } from '../../claims-validation/dist/templates.js';
import { verifyEs256Jwt } from '../../crypto-core/dist/node/index.js';

const ORIGIN = process.env.UNIVAULT_EVIDENCE_ORIGIN;
const PASSWORD = process.env.SEED_STAFF_PASSWORD;
const TTL = Number(process.env.VERIFICATION_SESSION_TTL_SECONDS);
const TEMPLATE = 'employment-verification';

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
const hidden = (value) => `(${String(value).length} characters, not shown)`;
const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString());

async function http(method, url, { token, json } = {}) {
  const res = await fetch(url.startsWith('http') ? url : `${ORIGIN}/api/v1${url}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(json ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(json ? { body: JSON.stringify(json) } : {}),
  });
  const text = await res.text();
  const isJson = /^application\/json/.test(res.headers.get('content-type') ?? '');
  return { status: res.status, headers: res.headers, text, body: isJson ? JSON.parse(text) : null };
}

const login = await http('POST', '/auth/login', {
  json: {
    email: 'officer@lanka-talent-bridge.example',
    password: PASSWORD,
    portal: 'verifier',
  },
});
const token = keep(login.body.accessToken);
const create = (templateId) => http('POST', '/verifier/sessions', { token, json: { templateId } });
const requestUri = (session) => {
  const uri = new URL(session.qrContent).searchParams.get('request_uri');
  keep(uri.split('/').at(-2)); // the handle
  return uri;
};
const payloadOf = (jws) => {
  keep(jws);
  const payload = decode(jws.split('.')[1]);
  keep(payload.nonce);
  keep(payload.state);
  return payload;
};

section('SESSION CREATED');
says(`POST /verifier/sessions { templateId: "${TEMPLATE}" } (officer)`);
const made = await create(TEMPLATE);
const session = made.body;
for (const name of [
  'sessionId',
  'templateId',
  'templateVersion',
  'status',
  'createdAt',
  'expiresAt',
])
  field(name, session[name]);
check(made.status === 201 && session.status === 'pending', '201, status pending');
check(made.headers.get('cache-control') === 'no-store', 'Cache-Control: no-store');

section('QR CONTENT');
const qr = new URL(session.qrContent);
const uri = requestUri(session);
field('scheme', qr.protocol);
field('client_id', qr.searchParams.get('client_id'));
field('request_uri', uri.replace(/verifications\/[^/]+/, 'verifications/<handle>'));
field('length of the QR text', session.qrContent.length);
check(
  isDeepStrictEqual([...qr.searchParams.keys()], ['client_id', 'request_uri']),
  'exactly client_id and request_uri',
);
check(uri.startsWith(`${ORIGIN}/api/v1/verifications/`), 'the request_uri is this backend');
check(!session.qrContent.includes(session.sessionId), 'the session id is not in the QR code');

section('REQUEST OBJECT');
says('GET <request_uri> (a wallet: no login)');
const fetched = await http('GET', uri);
field('HTTP status', fetched.status);
field('Content-Type', fetched.headers.get('content-type'));
field('Cache-Control', fetched.headers.get('cache-control'));
const header = decode(fetched.text.split('.')[0]);
const payload = payloadOf(fetched.text);
keep(header.jwt);
console.log('\n  header');
console.log(JSON.stringify({ ...header, jwt: '(verifier attestation, below)' }, null, 2));
console.log('\n  payload');
console.log(
  JSON.stringify(
    {
      ...payload,
      response_uri: payload.response_uri.replace(/verifications\/[^/]+/, 'verifications/<handle>'),
      nonce: hidden(payload.nonce),
      state: hidden(payload.state),
    },
    null,
    2,
  ),
);
const platform = await http('GET', `${ORIGIN}/.well-known/univault-platform`);
const attestation = verifyEs256Jwt(header.jwt, platform.body.jwks.keys, 'verifier-attestation+jwt');
console.log('\n  verifier attestation (header.jwt, signed by the platform)');
if (attestation.valid)
  console.log(
    JSON.stringify(
      { ...attestation.payload, redirect_uris: ['<the response_uri of this request>'] },
      null,
      2,
    ),
  );
check(
  fetched.status === 200 &&
    fetched.headers.get('content-type') === 'application/oauth-authz-req+jwt',
  'media type application/oauth-authz-req+jwt',
);
check(attestation.valid, 'the attestation is signed by the platform key (verified)');
check(
  attestation.valid &&
    verifyEs256Jwt(fetched.text, [attestation.payload.cnf.jwk], 'oauth-authz-req+jwt').valid,
  'the request is signed with the key in its cnf (verified)',
);
const metadata = await http(
  'GET',
  `${ORIGIN}/.well-known/univault-verifier/api/v1/verifiers/agency-a`,
);
check(
  verifyEs256Jwt(fetched.text, metadata.body.jwks.keys, 'oauth-authz-req+jwt').valid,
  "and with the key in the verifier's published jwks",
);
check(
  attestation.valid && payload.client_id === `verifier_attestation:${attestation.payload.sub}`,
  'client_id = verifier_attestation: + sub of the attestation',
);
check(
  payload.client_id === qr.searchParams.get('client_id'),
  'client_id in the QR code = client_id in the request',
);
check(
  attestation.valid && isDeepStrictEqual(attestation.payload.redirect_uris, [payload.response_uri]),
  'the attestation allows exactly this response_uri',
);
check(
  payload.exp === Date.parse(session.expiresAt) / 1000 && attestation.payload.exp === payload.exp,
  'request and attestation end with the session',
);
const after = await http('GET', `/verifier/sessions/${session.sessionId}`, { token });
field('session status now', after.body.status);
check(after.body.status === 'request_retrieved', 'the session is request_retrieved');

section('DCQL MATCHES TEMPLATE');
const expected = toDcqlQuery(findTemplate(TEMPLATE));
console.log(JSON.stringify(payload.dcql_query, null, 2));
check(
  isDeepStrictEqual(payload.dcql_query, JSON.parse(JSON.stringify(expected))),
  `dcql_query equals toDcqlQuery(${TEMPLATE})`,
);

section('NONCE UNIQUE (two sessions)');
const payloads = [];
for (let i = 0; i < 2; i += 1) {
  const another = (await create(TEMPLATE)).body;
  payloads.push(payloadOf((await http('GET', requestUri(another))).text));
}
field('nonce 1', hidden(payloads[0].nonce));
field('nonce 2', hidden(payloads[1].nonce));
check(payloads[0].nonce !== payloads[1].nonce, 'the nonces differ');
check(payloads[0].state !== payloads[1].state, 'the states differ');
check(
  payloads.every((p) => Buffer.from(p.nonce, 'base64url').length === 32),
  'each nonce is 32 bytes',
);

section('EXPIRED SESSION (request_uri refused)');
const short = (await create(TEMPLATE)).body;
const shortUri = requestUri(short);
const wait = Date.parse(short.expiresAt) - Date.parse(short.serverTime) + 500;
says(`waiting ${Math.ceil(wait / 1000)} s (sessions live ${TTL} s in this run)`);
await new Promise((resolve) => setTimeout(resolve, wait));
const late = await http('GET', shortUri);
field('HTTP status', late.status);
field('error code', late.body?.error.code);
check(
  late.status === 404 && late.body.error.code === 'VERIFICATION_REQUEST_NOT_AVAILABLE',
  'the request is refused',
);
const expired = await http('GET', `/verifier/sessions/${short.sessionId}`, { token });
field('session status', expired.body.status);
check(expired.body.status === 'expired', 'the session is expired');

section('TEMPLATE NOT ENABLED (refused)');
says('POST /verifier/sessions { templateId: "kyc-verification" } (the agency has not enabled it)');
const refused = await create('kyc-verification');
field('HTTP status', refused.status);
field('error code', refused.body.error.code);
check(
  refused.status === 403 && refused.body.error.code === 'TEMPLATE_NOT_ENABLED',
  'no session is created',
);

writeFileSync(process.env.UNIVAULT_EVIDENCE_SECRETS, secrets.join('\n'));
process.exit(unexpected === 0 ? 0 : 1);
