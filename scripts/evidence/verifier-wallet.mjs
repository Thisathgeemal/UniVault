/**
 * A PROGRAMMATIC WALLET for verification requests (tests and evidence only): it does what the UniVault wallet does with a
 * verification QR code, without a phone or a camera, so the verifier portal's end-to-end spec
 * (verifier-portal/e2e/employment-verification.spec.ts) can run the whole flow repeatably.
 *
 *   loadRequest(requestUri, origin)   GET request_uri, then check the signed request object as the wallet does
 *                                     (wallet/src/verifier/verifier-identity.ts; scripts/evidence/s3-decode-request.mjs):
 *                                     the platform's attestation (typ, signature by a platform key, iss, exp), the
 *                                     request's signature by the attested verifier key, typ, client_id, response_uri,
 *                                     response type and mode, nonce, state, iat and exp
 *   present(request, held, claims)    ONE crypto-core createPresentation() (Decision 065) with the credential's own
 *                                     holder key, posted form-encoded as the wallet's sendPresentation() does
 *   decline(request)                  error=access_denied + state, as the wallet's Decline does
 *
 * `held` comes from wallet-client.mjs collect() (a credential received through the real OpenID4VCI endpoints).
 * Synthetic data and generated keys only. Nothing here prints anything; never log what it returns (the request holds
 * the nonce and the state).
 */
import { createPublicKey, verify } from 'node:crypto';
import {
  createPresentation,
  signerFromPrivateJwkForTesting,
} from '../../crypto-core/dist/node/index.js';

const REQUEST_TYP = 'oauth-authz-req+jwt';
const ATTESTATION_TYP = 'verifier-attestation+jwt';
const CLIENT_ID_PREFIX = 'verifier_attestation:';
const SKEW_SECONDS = 60;

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/** ES256 over the JWS signing input, with a public JWK; false for anything that does not verify. */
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

/** Thrown when the request object fails a check: the check's NAME only, never a value. */
export class RequestCheckError extends Error {
  constructor(check) {
    super(`the request object failed the check "${check}"`);
    this.check = check;
  }
}

/**
 * Checks a request object (compact JWS) against the platform's published keys. Returns the payload; throws
 * RequestCheckError with the first failed check. `now` in seconds (default: the clock).
 */
export function checkRequestObject(jws, platform, now = Math.floor(Date.now() / 1000)) {
  const fail = (check) => {
    throw new RequestCheckError(check);
  };
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(jws)) fail('compact JWS');
  const [headerPart, payloadPart] = jws.split('.');
  const header = decode(headerPart);
  const payload = decode(payloadPart);
  if (header.typ !== REQUEST_TYP) fail('header typ');
  if (header.alg !== 'ES256') fail('header alg');
  if (typeof header.jwt !== 'string' || header.jwt.split('.').length !== 3) fail('attestation');

  const attestationHeader = decode(header.jwt.split('.')[0]);
  const attestation = decode(header.jwt.split('.')[1]);
  if (attestationHeader.typ !== ATTESTATION_TYP) fail('attestation typ');
  const platformKey = (platform.jwks?.keys ?? []).find((k) => k.kid === attestationHeader.kid);
  if (!platformKey || !verifiesWith(header.jwt, platformKey))
    fail('attestation signed by the platform');
  if (attestation.iss !== platform.platform) fail('attestation iss');
  if (typeof attestation.exp !== 'number' || attestation.exp <= now) fail('attestation exp');

  const verifierKey = attestation.cnf?.jwk;
  if (!verifierKey || !verifiesWith(jws, verifierKey)) fail('request signed by the attested key');
  if (verifierKey.kid !== undefined && verifierKey.kid !== header.kid) fail('header kid');
  if (payload.client_id !== `${CLIENT_ID_PREFIX}${attestation.sub}`) fail('client_id');
  if (
    !Array.isArray(attestation.redirect_uris) ||
    !attestation.redirect_uris.includes(payload.response_uri)
  )
    fail('response_uri');
  if (payload.response_type !== 'vp_token') fail('response_type');
  if (payload.response_mode !== 'direct_post') fail('response_mode');
  if (typeof payload.nonce !== 'string' || payload.nonce.length < 22) fail('nonce');
  if (typeof payload.state !== 'string' || payload.state.length < 22) fail('state');
  if (typeof payload.iat !== 'number' || payload.iat > now + SKEW_SECONDS) fail('iat');
  if (typeof payload.exp !== 'number' || payload.exp <= now) fail('exp');
  if (!payload.dcql_query?.credentials?.length) fail('dcql_query');
  return payload;
}

/**
 * Fetches the request of a QR code and checks it. `{ status: 200, request }` when it is usable; `{ status }` (e.g. 404:
 * expired, cancelled or used) when the backend refused it; throws RequestCheckError when it is not trustworthy.
 */
export async function loadRequest(requestUri, origin) {
  const fetched = await fetch(requestUri);
  if (fetched.status !== 200) return { status: fetched.status };
  const platform = await (await fetch(`${origin}/.well-known/univault-platform`)).json();
  return { status: 200, request: checkRequestObject((await fetched.text()).trim(), platform) };
}

/** The claim NAMES of the disclosures in a presentation (`<issuer JWT>~<disclosure>~…~<KB-JWT>`). */
export function disclosedNames(presentation) {
  return presentation
    .split('~')
    .slice(1, -1)
    .map((disclosure) => decode(disclosure))
    .filter((parts) => Array.isArray(parts) && parts.length === 3)
    .map(([, name]) => name);
}

async function post(request, form) {
  const answer = await fetch(request.response_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
  });
  const text = await answer.text();
  return { status: answer.status, body: text ? JSON.parse(text) : null };
}

/**
 * Builds the presentation with exactly `claims` (ONE createPresentation(): the request's nonce, aud = the whole
 * client_id, the credential's own holder key) and posts it. Returns the HTTP status, the backend's body (the holder's
 * outcome only, Decision 049) and the claim names that were disclosed.
 */
export async function present(request, held, claims) {
  const presentation = await createPresentation({
    sdJwt: held.credential,
    select: { claims },
    signer: signerFromPrivateJwkForTesting(held.privateKey.export({ format: 'jwk' })),
    nonce: request.nonce,
    audience: request.client_id,
  });
  const queryId = request.dcql_query.credentials[0].id;
  const answer = await post(request, {
    vp_token: JSON.stringify({ [queryId]: [presentation] }),
    state: request.state,
  });
  return { ...answer, disclosed: disclosedNames(presentation) };
}

/** The holder declines (OpenID4VP 1.0 §8.5): error=access_denied with the request's state. */
export const decline = (request) => post(request, { error: 'access_denied', state: request.state });
