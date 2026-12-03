/**
 * EVIDENCE ONLY: decodes a verification request object (the JWT a wallet gets from a request_uri) and checks it the way
 * a wallet does (docs/dev-log/evidence/s3-session-api-guide.md, docs/api/verification-sessions-api.md §4.1).
 *
 *   node scripts/evidence/s3-decode-request.mjs request.jwt                       (a file with the JWT)
 *   Get-Content request.jwt | node scripts/evidence/s3-decode-request.mjs         (or from stdin)
 *   node scripts/evidence/s3-decode-request.mjs request.jwt http://192.168.1.3:4000   (another backend; default
 *                                                                                    http://localhost:4000)
 *
 * The platform's public keys come from <origin>/.well-known/univault-platform; the verifier's key is the one the
 * platform attests in the request's `jwt` header. It never reads .env or a key file, and never writes the token
 * anywhere: it prints the decoded header and payload with the nonce and the state cut to 6 characters, and pass / fail
 * per check. Exit code 0 only if every check passed.
 */
import { createPublicKey, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const DEFAULT_ORIGIN = 'http://localhost:4000';
const REQUEST_TYP = 'oauth-authz-req+jwt';
const ATTESTATION_TYP = 'verifier-attestation+jwt';
const PREFIX = 'verifier_attestation:';
const CUT = 6;

const args = process.argv.slice(2);
const origin = (args.find((arg) => /^https?:\/\//.test(arg)) ?? DEFAULT_ORIGIN).replace(/\/+$/, '');
const file = args.find((arg) => !/^https?:\/\//.test(arg));

async function readStdin() {
  if (process.stdin.isTTY) return '';
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

const jws = (file ? await readFile(file, 'utf8') : await readStdin()).trim();
if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(jws)) {
  console.error(
    'Usage: node scripts/evidence/s3-decode-request.mjs <file with the request JWT> [backend origin]\n' +
      '   or: <JWT on stdin> | node scripts/evidence/s3-decode-request.mjs [backend origin]\n' +
      '(no compact JWT found)',
  );
  process.exit(2);
}

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
const cut = (value) =>
  typeof value === 'string' ? `${value.slice(0, CUT)}… (${value.length} chars)` : value;
/** ES256 over the JWS signing input, with a public JWK. */
function verifiesWith(compact, jwk) {
  try {
    const [h, p, s] = compact.split('.');
    return verify(
      'sha256',
      Buffer.from(`${h}.${p}`),
      { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
      Buffer.from(s, 'base64url'),
    );
  } catch {
    return false;
  }
}

const [headerPart, payloadPart] = jws.split('.');
const header = decode(headerPart);
const payload = decode(payloadPart);

console.log('\nRequest object: header');
for (const [name, value] of Object.entries(header))
  console.log(
    `  ${name.padEnd(16)} ${name === 'jwt' ? `(the platform's attestation, ${value.length} chars)` : value}`,
  );
console.log('\nRequest object: payload');
for (const [name, value] of Object.entries(payload)) {
  const shown =
    name === 'nonce' || name === 'state'
      ? cut(value)
      : name === 'response_uri' && typeof value === 'string'
        ? // the handle in it opens the request: shortened like the nonce
          value.replace(
            /\/verifications\/([A-Za-z0-9_-]+)\//,
            (_m, handle) => `/verifications/${cut(handle)}/`,
          )
        : typeof value === 'object'
          ? JSON.stringify(value)
          : name === 'iat' || name === 'exp'
            ? `${value} (${new Date(value * 1000).toISOString()})`
            : value;
  console.log(`  ${name.padEnd(16)} ${shown}`);
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`  ${ok ? 'pass' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
};

console.log(`\nChecks (platform keys from ${origin}/.well-known/univault-platform)`);
let platformKeys = [];
let platformId = null;
try {
  const res = await fetch(`${origin}/.well-known/univault-platform`);
  if (res.ok) {
    const body = await res.json();
    platformKeys = body.jwks?.keys ?? [];
    platformId = body.platform ?? null;
  }
  check(
    'platform keys fetched',
    platformKeys.length > 0,
    `${platformKeys.length} key(s), HTTP ${res.status}`,
  );
} catch (error) {
  check('platform keys fetched', false, error.cause?.code ?? error.message);
}

check('header typ', header.typ === REQUEST_TYP, String(header.typ));
check('header alg ES256', header.alg === 'ES256', String(header.alg));
check('header kid present', typeof header.kid === 'string' && header.kid.length > 0);

let attestation = null;
if (typeof header.jwt === 'string' && header.jwt.split('.').length === 3) {
  const [aHeader, aPayload] = header.jwt.split('.').map((part, i) => (i < 2 ? decode(part) : null));
  attestation = { header: aHeader, payload: aPayload };
  check('attestation typ', aHeader.typ === ATTESTATION_TYP, String(aHeader.typ));
  const key = platformKeys.find((k) => k.kid === aHeader.kid);
  check(
    'attestation signed by the platform',
    Boolean(key) && verifiesWith(header.jwt, key),
    key ? `kid ${cut(aHeader.kid)}` : 'no platform key with its kid',
  );
  check(
    'attestation iss = the platform',
    platformId !== null && aPayload.iss === platformId,
    String(aPayload.iss),
  );
  check(
    'attestation not expired',
    typeof aPayload.exp === 'number' && aPayload.exp > Date.now() / 1000,
  );
} else {
  check('attestation in the jwt header', false);
}

const holderKey = attestation?.payload.cnf?.jwk;
check(
  'request signed by the attested verifier key (cnf.jwk)',
  Boolean(holderKey) && verifiesWith(jws, holderKey),
);
if (holderKey?.kid !== undefined)
  check('header kid = the attested key’s kid', holderKey.kid === header.kid);
check(
  'client_id has the verifier_attestation prefix',
  typeof payload.client_id === 'string' && payload.client_id.startsWith(PREFIX),
);
check(
  'client_id = attestation sub (without the prefix)',
  attestation !== null && payload.client_id === `${PREFIX}${attestation.payload.sub}`,
);
check(
  'response_uri is the attested one',
  Array.isArray(attestation?.payload.redirect_uris) &&
    attestation.payload.redirect_uris.includes(payload.response_uri),
);
check('response_type vp_token', payload.response_type === 'vp_token');
check('response_mode direct_post', payload.response_mode === 'direct_post');
check('aud https://self-issued.me/v2', payload.aud === 'https://self-issued.me/v2');
check('nonce present', typeof payload.nonce === 'string' && payload.nonce.length >= 22);
check('state present', typeof payload.state === 'string' && payload.state.length >= 22);
check('dcql_query present', typeof payload.dcql_query === 'object' && payload.dcql_query !== null);
const nowSeconds = Math.floor(Date.now() / 1000);
check(
  'iat not in the future (60 s skew)',
  typeof payload.iat === 'number' && payload.iat <= nowSeconds + 60,
);
check(
  'not expired',
  typeof payload.exp === 'number' && payload.exp > nowSeconds,
  typeof payload.exp === 'number' ? `${payload.exp - nowSeconds} s left` : 'no exp',
);

const passed = results.filter(Boolean).length;
console.log(`\n${passed} of ${results.length} checks passed\n`);
process.exit(passed === results.length ? 0 : 1);
