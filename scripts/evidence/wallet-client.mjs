/**
 * A test client for the evidence scripts and the portal's delivery e2e spec: staff calls, and a wallet that receives a
 * credential through the real OpenID4VCI endpoints, subscribes to the live status channel with its holder key and pulls
 * the signed status. Synthetic data and generated keys only; `keep` is told every secret, for the leak checks.
 *
 * Employment credentials by default (Serendib Trading). `credentialType: 'KYCCredential'` with a bank (`issuerId`, `domain`)
 * makes customer holders instead: the seed customer's claims (or `seedRecordId`'s) with `overrides` (e.g. a date of birth
 * relative to today, for an adult or a minor), and a generated customer number as the reference. The server derives
 * age_over_18 from the date of birth (Decision 005): an override of it would be ignored.
 */
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { verifyJwt } from '../../crypto-core/dist/node/index.js';

export const PRE_AUTH = 'urn:ietf:params:oauth:grant-type:pre-authorized_code';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const seconds = () => Math.floor(Date.now() / 1000);

export function createTestClient({
  origin,
  password,
  seedFile,
  issuerId = 'employer-a',
  domain = 'serendib-trading.example',
  keep = (value) => value,
  prefix = 'EVS',
  credentialType = 'EmploymentCredential',
  seedRecordId,
}) {
  const issuer = `${origin}/api/v1/issuers/${issuerId}`;
  const seed = JSON.parse(readFileSync(seedFile, 'utf8')).records.find(
    (record) =>
      record.issuer_key === issuerId &&
      record.credential_type === credentialType &&
      (seedRecordId === undefined || record.record_id === seedRecordId),
  );
  if (!seed) throw new Error(`no seed record for ${issuerId} / ${credentialType}`);

  async function http(method, url, { token, scheme = 'Bearer', dpop, json, form } = {}) {
    const headers = {};
    if (token) headers.Authorization = `${scheme} ${token}`;
    if (dpop) headers.DPoP = dpop;
    if (json) headers['Content-Type'] = 'application/json';
    const body = json ? JSON.stringify(json) : form ? new URLSearchParams(form) : undefined;
    const target = url.startsWith('http') ? url : `${origin}/api/v1${url}`;
    const res = await fetch(target, { method, headers, body });
    const text = await res.text();
    const isJson = /json/.test(res.headers.get('content-type') ?? '');
    return {
      status: res.status,
      headers: res.headers,
      text,
      body: isJson ? JSON.parse(text) : null,
    };
  }

  // --- Staff --------------------------------------------------------------------------------------
  const loginAs = async (who) => {
    const res = await http('POST', '/auth/login', {
      json: { email: `${who}@${domain}`, password, portal: 'issuer' },
    });
    if (res.status !== 200) throw new Error(`${who} could not sign in (HTTP ${res.status})`);
    return keep(res.body.accessToken);
  };
  let number = 10_000 + (Date.now() % 80_000);
  /** A new holder (the seed's claims with `overrides`) with a pending credential; returns the credential's id. */
  async function pending(token, overrides = {}) {
    number += 1;
    const reference = `${prefix}-${number}`;
    const holder = await http('POST', '/holders', {
      token,
      json:
        credentialType === 'EmploymentCredential'
          ? { claims: { ...seed.claims, employee_id: reference, ...overrides } }
          : { externalRef: reference, claims: { ...seed.claims, ...overrides } },
    });
    if (holder.status !== 201) throw new Error(`no holder (HTTP ${holder.status})`);
    const made = await http('POST', '/credentials', { token, json: { holderId: holder.body.id } });
    if (made.status !== 201) throw new Error(`no pending credential (HTTP ${made.status})`);
    return made.body.id;
  }

  // --- The wallet ---------------------------------------------------------------------------------
  function jws(header, payload, privateKey) {
    const input = `${encode(header)}.${encode(payload)}`;
    const key = { key: privateKey, dsaEncoding: 'ieee-p1363' };
    return keep(`${input}.${sign('sha256', Buffer.from(input), key).toString('base64url')}`);
  }
  function newKey() {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    return { jwk: publicKey.export({ format: 'jwk' }), privateKey };
  }
  /** Offer → token (DPoP) → nonce → credential, as a wallet does it. */
  async function collect(credentialId, token) {
    const offer = await http('POST', '/credential-offers', { token, json: { credentialId } });
    const code = keep(offer.body.credentialOffer.grants[PRE_AUTH]['pre-authorized_code']);
    const received = await receive(code, newKey());
    if (!received.ok) throw new Error(`the credential was not issued (HTTP ${received.status})`);
    return { id: credentialId, ...received.held };
  }
  /** The pre-authorised code in an offer's QR content (openid-credential-offer://?credential_offer=…). */
  const codeOf = (qrContent) =>
    keep(
      JSON.parse(decodeURIComponent(new URL(qrContent).searchParams.get('credential_offer')))
        .grants[PRE_AUTH]['pre-authorized_code'],
    );
  /**
   * Token (DPoP) → nonce → credential with the offer's `code` and the wallet key `key` ({ jwk, privateKey }).
   * `{ ok: true, held }` or `{ ok: false, step: 'token' | 'credential', status, error }` (the OAuth error code only).
   */
  async function receive(code, { jwk, privateKey }) {
    const dpop = (url, nonce, accessToken) =>
      jws(
        { typ: 'dpop+jwt', alg: 'ES256', jwk },
        {
          jti: randomUUID(),
          htm: 'POST',
          htu: url,
          iat: seconds(),
          ...(nonce ? { nonce } : {}),
          ...(accessToken
            ? { ath: createHash('sha256').update(accessToken).digest('base64url') }
            : {}),
        },
        privateKey,
      );
    const form = { grant_type: PRE_AUTH, 'pre-authorized_code': code };
    const url = `${issuer}/token`;
    const challenged = await http('POST', url, { form, dpop: dpop(url) });
    const first = keep(challenged.headers.get('dpop-nonce'));
    const granted = await http('POST', url, { form, dpop: dpop(url, first) });
    if (granted.status !== 200)
      return {
        ok: false,
        step: 'token',
        status: granted.status,
        error: granted.body?.error ?? null,
      };
    const accessToken = keep(granted.body.access_token);
    const nonce = await http('POST', `${issuer}/nonce`);
    const second = keep(nonce.headers.get('dpop-nonce'));
    const proof = jws(
      { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk },
      { aud: issuer, iat: seconds(), nonce: keep(nonce.body.c_nonce) },
      privateKey,
    );
    const target = `${issuer}/credential`;
    const res = await http('POST', target, {
      token: accessToken,
      scheme: 'DPoP',
      dpop: dpop(target, second, accessToken),
      json: { credential_configuration_id: credentialType, proofs: { jwt: [proof] } },
    });
    if (res.status !== 200)
      return { ok: false, step: 'credential', status: res.status, error: res.body?.error ?? null };
    const credential = keep(res.body.credentials[0].credential);
    return { ok: true, held: { jwk, privateKey, credential } };
  }
  /** The issuer's OpenID4VCI metadata: where the events and the status are. */
  const metadata = async () =>
    (await http('GET', `${origin}/.well-known/openid-credential-issuer/api/v1/issuers/${issuerId}`))
      .body;

  /** A connection; `messages` holds every message as it arrived. */
  async function connect() {
    const ws = new WebSocket((await metadata()).univault_events_endpoint);
    const messages = [];
    const closed = new Promise((resolve) => ws.addEventListener('close', resolve));
    ws.addEventListener('message', ({ data }) => messages.push(data));
    /** Message number n (from 1), waiting up to 5 seconds for it. */
    const message = async (n) => {
      for (let i = 0; i < 100 && messages.length < n; i += 1)
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (messages.length < n) throw new Error(`message ${n} did not arrive within 5 seconds`);
      return messages[n - 1];
    };
    const nonce = keep(JSON.parse(await message(1)).nonce);
    const subscribe = (subscriptions) =>
      ws.send(JSON.stringify({ type: 'subscribe', subscriptions }));
    return { ws, messages, message, nonce, subscribe, closed };
  }
  /** One entry of a subscribe message: the proof that the wallet holds the key of this credential. */
  const entry = ({ id, jwk, privateKey }, nonce) => ({
    credentialId: id,
    proof: jws(
      { typ: 'univault-subscribe+jwt', alg: 'ES256', jwk },
      { aud: issuer, credential_id: id, nonce, iat: seconds() },
      privateKey,
    ),
  });
  /** A connection that is subscribed to these credentials; the next message is number 3. */
  async function listenTo(list) {
    const wallet = await connect();
    wallet.subscribe(list.map((of) => entry(of, wallet.nonce)));
    const answer = await wallet.message(2);
    if (JSON.parse(answer).accepted !== list.length) throw new Error(`not subscribed: ${answer}`);
    return wallet;
  }
  /** The signed status, verified against the issuer's published keys; throws when it is not. */
  async function pull(ids) {
    const nonce = keep(randomBytes(16).toString('base64url'));
    const answer = await http('POST', (await metadata()).univault_status_endpoint, {
      json: { nonce, credentialIds: ids },
    });
    const { keys } = (await http('GET', `${issuer}/keys`)).body;
    const { valid, payload } = verifyJwt(keep(answer.text), keys, 'univault-status+jwt');
    if (!valid || payload.nonce !== nonce || payload.iss !== issuer)
      throw new Error('the status answer is not signed by the issuer for this request');
    return payload.statuses;
  }

  return {
    issuer,
    claims: seed.claims,
    http,
    loginAs,
    pending,
    newKey,
    collect,
    codeOf,
    receive,
    metadata,
    connect,
    entry,
    listenTo,
    pull,
  };
}

/** A message as it may be printed: the challenge nonce replaced by its length. */
export const printable = (text) =>
  text.replace(/"nonce":"([^"]+)"/, (_all, nonce) => `"nonce":"(${nonce.length} characters)"`);
