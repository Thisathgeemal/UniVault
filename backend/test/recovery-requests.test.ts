/**
 * The recovery request mailbox (FR-WAL-04, holder side; Decision 091; docs/security/device-recovery.md §10): a new phone's
 * pseudonymous request, linked by staff to recovery cases of one or more issuers, polled with a proof of the request key
 * (DPoP-style, htm GET, replay-protected). Offers only with the proof; redemption through the real OpenID4VCI endpoints
 * with a NEW key; the old (deactivated) key still refused; cancel, expiry, refresh, purge; no identity stored, no code,
 * key, proof or offer in a log.
 */
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRecoveryCode, RECOVERY_CODE_PATTERN } from '@univault/claims-validation';
import { asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  credentialOffers,
  recoveryCases,
  recoveryRequestEvents,
  recoveryRequestOffers,
  recoveryRequests,
} from '../src/db/schema.js';
import {
  CREDENTIAL_OFFER_URI_PREFIX,
  PRE_AUTHORIZED_CODE_GRANT,
} from '../src/services/credential-offers.service.js';
import {
  openOffer,
  purgeRecoveryRequests,
  sealOffer,
} from '../src/services/recovery-requests.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger, testConfig } from './helpers.js';

const BASE = 'http://192.168.1.20:4000';
const MAILBOX = `${BASE}/api/v1/wallet/recovery-requests`;
const PASSPHRASE = 'recovery-request-test-passphrase';
const REFERENCE = 'HR-DESK 2026/204';
const fixture = (file: string) =>
  (
    JSON.parse(readFileSync(new URL(`./fixtures/seed-data/${file}`, import.meta.url), 'utf8')) as {
      records: { claims: Record<string, unknown> }[];
    }
  ).records;
const EMPLOYEES = fixture('employees.json');
const CUSTOMERS = fixture('customers.json');

const ISSUERS = {
  employer: { id: 'employer-a', type: 'EmploymentCredential', officer: 'officer', admin: 'admin' },
  bank: { id: 'bank-a', type: 'KYCCredential', officer: 'bankOfficer', admin: 'bankAdmin' },
} as const;
type IssuerName = keyof typeof ISSUERS;

let t: AuthedTestApp;
let keysDir: string;
let logs: () => Record<string, unknown>[];
const tokens: Record<string, string> = {};
const secrets = new Set<string>();
const remember = <T extends string>(value: T): T => {
  secrets.add(value);
  return value;
};

let offset = 0;
const now = () => new Date(Date.now() + offset);
const nowSeconds = () => Math.floor(now().getTime() / 1000);
afterEach(() => {
  offset = 0;
});

const api = (method: 'get' | 'post', path: string, who?: string) => {
  const req = request(t.app)[method](`/api/v1${path}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};

// --- Keys and JWS ------------------------------------------------------------------------------------------
interface Key {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  privateKey: KeyObject;
}
function newKey(): Key {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return { jwk: { kty: 'EC', crv: 'P-256', x, y }, privateKey };
}
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jws(header: object, payload: object, key: KeyObject): string {
  const input = `${encode(header)}.${encode(payload)}`;
  const signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return remember(`${input}.${signature.toString('base64url')}`);
}
const proof = (key: Key, htm: string, htu: string, over: Record<string, unknown> = {}) =>
  jws(
    { typ: 'dpop+jwt', alg: 'ES256', jwk: key.jwk },
    { jti: randomUUID(), htm, htu, iat: nowSeconds(), ...over },
    key.privateKey,
  );

// --- The mailbox ---------------------------------------------------------------------------------------------
const createRequest = (key: Key) =>
  api('post', '/wallet/recovery-requests').send({ request_public_jwk: key.jwk });
async function newRequest(key = newKey()) {
  const res = await createRequest(key);
  expect(res.status, res.text).toBe(201);
  remember(res.body.public_code as string);
  return { key, id: res.body.id as string, code: res.body.public_code as string };
}
const poll = (id: string, dpop?: string) => {
  const req = api('get', `/wallet/recovery-requests/${id}`);
  return dpop ? req.set('DPoP', dpop) : req;
};
const pollWith = (req: { id: string; key: Key }) =>
  poll(req.id, proof(req.key, 'GET', `${MAILBOX}/${req.id}`));
const cancelWith = (req: { id: string; key: Key }) =>
  api('post', `/wallet/recovery-requests/${req.id}/cancel`).set(
    'DPoP',
    proof(req.key, 'POST', `${MAILBOX}/${req.id}/cancel`),
  );

// --- Issuance (a wallet's normal OpenID4VCI path) --------------------------------------------------------------
const issuerUrl = (issuer: IssuerName) => `${BASE}/api/v1/issuers/${ISSUERS[issuer].id}`;
const path = (url: string) => url.slice(BASE.length);
const codeOf = (qrContent: string): string => {
  expect(qrContent.startsWith(CREDENTIAL_OFFER_URI_PREFIX)).toBe(true);
  const offer = JSON.parse(decodeURIComponent(qrContent.slice(CREDENTIAL_OFFER_URI_PREFIX.length)));
  return remember(offer.grants[PRE_AUTHORIZED_CODE_GRANT]['pre-authorized_code'] as string);
};
async function dpopNonce(issuer: IssuerName): Promise<string> {
  const res = await request(t.app).post(`${path(issuerUrl(issuer))}/nonce`);
  expect(res.status).toBe(200);
  return remember(res.headers['dpop-nonce'] as string);
}
const issuanceDpop = (key: Key, url: string, nonce: string, token?: string) =>
  proof(key, 'POST', url, {
    nonce,
    ...(token ? { ath: createHash('sha256').update(token).digest('base64url') } : {}),
  });
async function receive(issuer: IssuerName, code: string, key: Key) {
  const base = issuerUrl(issuer);
  const granted = await request(t.app)
    .post(path(`${base}/token`))
    .type('form')
    .set('DPoP', issuanceDpop(key, `${base}/token`, await dpopNonce(issuer)))
    .send({ grant_type: PRE_AUTHORIZED_CODE_GRANT, 'pre-authorized_code': code });
  if (granted.status !== 200) return { granted, ok: false };
  const token = remember(granted.body.access_token as string);
  const nonce = await dpopNonce(issuer);
  const cNonce = remember(
    (await request(t.app).post(`${path(base)}/nonce`)).body.c_nonce as string,
  );
  const issued = await request(t.app)
    .post(path(`${base}/credential`))
    .set('Authorization', `DPoP ${token}`)
    .set('DPoP', issuanceDpop(key, `${base}/credential`, nonce, token))
    .send({
      credential_configuration_id: ISSUERS[issuer].type,
      proofs: {
        jwt: [
          jws(
            { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: key.jwk },
            { aud: base, iat: nowSeconds(), nonce: cNonce },
            key.privateKey,
          ),
        ],
      },
    });
  if (issued.status === 200) remember(issued.body.credentials[0].credential as string);
  return { granted, ok: issued.status === 200 };
}

let counter = 0;
/** A credential of `issuer` delivered to an (old) phone with `key`. */
async function delivered(issuer: IssuerName, key = newKey()) {
  counter += 1;
  const { officer } = ISSUERS[issuer];
  const claims =
    issuer === 'employer'
      ? { ...EMPLOYEES[0]!.claims, employee_id: `RQ-${String(counter).padStart(5, '0')}` }
      : {
          ...Object.fromEntries(
            Object.entries(CUSTOMERS[counter % CUSTOMERS.length]!.claims).filter(
              ([name]) => name !== 'age_over_18',
            ),
          ),
          id_document_number: `${String(190000000000 + counter)}`,
        };
  const holder = await api('post', '/holders', officer).send({
    claims,
    ...(issuer === 'bank' ? { externalRef: `CUST-RQ-${counter}` } : {}),
  });
  expect(holder.status, holder.text).toBe(201);
  const made = await api('post', '/credentials', officer).send({ holderId: holder.body.id });
  expect(made.status, made.text).toBe(201);
  const offer = await api('post', '/credential-offers', officer).send({
    credentialId: made.body.id,
  });
  expect(offer.status, offer.text).toBe(201);
  expect((await receive(issuer, codeOf(offer.body.qrContent as string), key)).ok).toBe(true);
  return { id: made.body.id as string, key };
}

const openCase = (issuer: IssuerName, credentialIds: string[], code?: string) =>
  api('post', '/recovery-cases', ISSUERS[issuer].officer).send({
    credentialIds,
    identityCheckMethod: 'in_person_id_document',
    identityCheckReference: REFERENCE,
    ...(code === undefined ? {} : { recoveryRequestCode: code }),
  });
async function approved(issuer: IssuerName, credentialIds: string[], code: string) {
  const opened = await openCase(issuer, credentialIds, code);
  expect(opened.status, opened.text).toBe(201);
  const done = await api(
    'post',
    `/recovery-cases/${opened.body.id}/approve`,
    ISSUERS[issuer].admin,
  );
  expect(done.status, done.text).toBe(200);
  for (const offer of done.body.offers as { qrContent: string }[]) codeOf(offer.qrContent);
  return {
    caseId: opened.body.id as string,
    offers: done.body.offers as { credentialId: string; qrContent: string }[],
  };
}
const eventsOf = async (requestId: string) =>
  (
    await t.database.db
      .select()
      .from(recoveryRequestEvents)
      .where(eq(recoveryRequestEvents.requestId, requestId))
      .orderBy(asc(recoveryRequestEvents.id))
  ).map((e) => e.eventType);

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-recovery-requests-'));
  const captured = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
  logs = captured.lines;
  t = await authedTestApp(
    {
      PUBLIC_BASE_URL: BASE,
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      ISSUANCE_RATE_LIMIT_MAX: '100000',
      RECOVERY_RATE_LIMIT_MAX: '10000',
      RECOVERY_REQUEST_RATE_LIMIT_MAX: '10000',
      LOG_LEVEL: 'debug',
    },
    captured.logger,
    { now },
  );
  for (const [who, email] of [
    ['officer', STAFF.employerOfficer],
    ['admin', STAFF.employerAdmin],
    ['bankOfficer', STAFF.bankOfficer],
    ['bankAdmin', STAFF.bankAdmin],
  ] as const)
    tokens[who] = remember(await t.tokenFor(email));
  expect((await api('post', '/issuers/employer-a/keys', 'admin')).status).toBe(201);
  expect((await api('post', '/issuers/bank-a/keys', 'bankAdmin')).status).toBe(201);
});

afterAll(async () => {
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});

describe('creating a request', () => {
  it('answers an id, a checked RQ-XXXX-XXXX code and the expiry (7 days); stores no identity', async () => {
    const key = newKey();
    const res = await createRequest(key);
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body).sort()).toEqual(['expires_at', 'id', 'public_code']);
    expect(res.body.public_code).toMatch(RECOVERY_CODE_PATTERN);
    expect(readRecoveryCode(res.body.public_code as string)).toEqual({
      ok: true,
      code: res.body.public_code,
    });
    const days = (Date.parse(res.body.expires_at as string) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
    const [row] = await t.database.db
      .select()
      .from(recoveryRequests)
      .where(eq(recoveryRequests.id, res.body.id as string));
    expect(row!.requestPublicJwk).toEqual(key.jwk);
    expect(row!.status).toBe('open');
    expect(await eventsOf(res.body.id as string)).toEqual(['request_created']);
  });

  it('the table holds a key, a code and times: no name, NIC, phone or e-mail column', async () => {
    const columns = (
      (await t.database.db.execute(
        sql`select column_name from information_schema.columns where table_name = 'recovery_requests' order by 1`,
      )) as unknown as { rows: { column_name: string }[] }
    ).rows.map((r) => r.column_name);
    expect(columns).toEqual([
      'closed_at',
      'created_at',
      'expires_at',
      'id',
      'last_polled_at',
      'public_code',
      'request_jkt',
      'request_public_jwk',
      'status',
    ]);
  });

  it.each([
    ['a private key', () => ({ ...newKey().jwk, d: 'AAAA' })],
    ['another curve', () => ({ ...newKey().jwk, crv: 'P-384' })],
    ['an RSA key', () => ({ kty: 'RSA', n: 'AQAB', e: 'AQAB' })],
    ['a point off the curve', () => ({ ...newKey().jwk, y: newKey().jwk.x })],
  ])('refuses %s (400)', async (_name, jwk) => {
    const res = await api('post', '/wallet/recovery-requests').send({ request_public_jwk: jwk() });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses a missing key, extra members, and a key used before (409)', async () => {
    expect((await api('post', '/wallet/recovery-requests').send({})).status).toBe(400);
    const key = newKey();
    expect(
      (
        await api('post', '/wallet/recovery-requests').send({
          request_public_jwk: key.jwk,
          name: 'x',
        })
      ).status,
    ).toBe(400);
    await newRequest(key);
    const again = await createRequest(key);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('RECOVERY_REQUEST_KEY_USED');
  });
});

describe('polling with a proof of the request key', () => {
  it('a fresh request has no items yet', async () => {
    const req = await newRequest();
    const res = await pollWith(req);
    expect(res.status, res.text).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({ status: 'open', expires_at: expect.any(String), items: [] });
    const [row] = await t.database.db
      .select()
      .from(recoveryRequests)
      .where(eq(recoveryRequests.id, req.id));
    expect(row!.lastPolledAt).not.toBeNull();
  });

  it('without a proof, or with a bad one: 401 with a fixed text', async () => {
    const req = await newRequest();
    const url = `${MAILBOX}/${req.id}`;
    const other = newKey();
    const bad = [
      undefined,
      'not-a-jws',
      proof(req.key, 'POST', url), // htm
      proof(req.key, 'GET', `${url}/cancel`), // htu
      proof(req.key, 'GET', `${url}?x=1`), // a query
      proof(req.key, 'GET', url, { iat: nowSeconds() - 120 }), // too old
      jws(
        { typ: 'jwt', alg: 'ES256', jwk: req.key.jwk },
        { jti: 'j', htm: 'GET', htu: url, iat: nowSeconds() },
        req.key.privateKey,
      ),
      // signed by another key than the header's
      jws(
        { typ: 'dpop+jwt', alg: 'ES256', jwk: req.key.jwk },
        { jti: 'k', htm: 'GET', htu: url, iat: nowSeconds() },
        other.privateKey,
      ),
    ];
    for (const header of bad) {
      const res = await poll(req.id, header);
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject({
        code: 'RECOVERY_REQUEST_PROOF_INVALID',
        message: 'A valid proof of the recovery request key is required',
      });
    }
  });

  it('a proof is used once (replay → 401)', async () => {
    const req = await newRequest();
    const header = proof(req.key, 'GET', `${MAILBOX}/${req.id}`);
    expect((await poll(req.id, header)).status).toBe(200);
    const replayed = await poll(req.id, header);
    expect(replayed.status).toBe(401);
  });

  it('an unknown id, a malformed id and another key’s request all get the same 404', async () => {
    const req = await newRequest();
    const stranger = newKey();
    const unknownId = randomUUID();
    const answers = [
      await poll(unknownId, proof(stranger, 'GET', `${MAILBOX}/${unknownId}`)),
      await poll('not-a-uuid', proof(stranger, 'GET', `${MAILBOX}/not-a-uuid`)),
      await poll(req.id, proof(stranger, 'GET', `${MAILBOX}/${req.id}`)),
    ];
    for (const res of answers) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RECOVERY_REQUEST_NOT_FOUND');
      expect(res.body.error.message).toBe('Recovery request not found');
    }
  });
});

describe('linking a request to a recovery case', () => {
  it('opened: the item appears without an offer; the case shows only the code’s last group', async () => {
    const old = await delivered('employer');
    const req = await newRequest();
    const opened = await openCase('employer', [old.id], req.code.toLowerCase().replace(/-/g, ' '));
    expect(opened.status, opened.text).toBe(201);
    expect(opened.body.recoveryRequest).toEqual({
      codeHint: `RQ-····-${req.code.slice(-4)}`,
      status: 'open',
    });
    expect(JSON.stringify(opened.body)).not.toContain(req.code);
    const res = await pollWith(req);
    expect(res.body.items).toEqual([
      {
        item_id: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
        issuer_name: expect.any(String),
        credential_type: 'EmploymentCredential',
        case_status: 'opened',
        offer: null,
        restored: false,
        replaced: null,
      },
    ]);
    expect(JSON.stringify(res.body)).not.toContain(old.id);
    expect(await eventsOf(req.id)).toEqual(['request_created', 'request_linked']);
  });

  it.each([
    ['a malformed code', 'RQ-12'],
    ['a wrong check character', 'X'],
  ])('refuses %s with 400 and opens nothing', async (_name, kind) => {
    const old = await delivered('employer');
    const req = await newRequest();
    const code =
      kind === 'X' ? `${req.code.slice(0, -1)}${req.code.endsWith('0') ? '1' : '0'}` : kind;
    const before = (await t.database.db.select().from(recoveryCases)).length;
    const res = await openCase('employer', [old.id], code);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toContain('recoveryRequestCode');
    expect((await t.database.db.select().from(recoveryCases)).length).toBe(before);
  });

  it('an unknown, cancelled or expired request: the same 404, and no case', async () => {
    const old = await delivered('employer');
    const cancelled = await newRequest();
    expect((await cancelWith(cancelled)).body).toEqual({ status: 'cancelled' });
    const expired = await newRequest();
    await t.database.db
      .update(recoveryRequests)
      .set({ expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 2000) })
      .where(eq(recoveryRequests.id, expired.id));
    const unknown = 'RQ-0000-0000'; // valid check character, never issued
    expect(readRecoveryCode(unknown).ok).toBe(true);
    const before = (await t.database.db.select().from(recoveryCases)).length;
    const bodies = [];
    for (const code of [unknown, cancelled.code, expired.code]) {
      const res = await openCase('employer', [old.id], code);
      expect(res.status).toBe(404);
      bodies.push({ code: res.body.error.code, message: res.body.error.message });
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(bodies[0]).toEqual({
      code: 'RECOVERY_REQUEST_NOT_FOUND',
      message: 'Recovery request not found',
    });
    expect((await t.database.db.select().from(recoveryCases)).length).toBe(before);
  });
});

describe('after approval', () => {
  it('the offer is attached (encrypted), only visible with the proof, and redeemed with a NEW key; the old key stays refused', async () => {
    const old = await delivered('employer');
    const req = await newRequest();
    const { offers } = await approved('employer', [old.id], req.code);
    // stored encrypted: the code is not in the row
    const [attached] = await t.database.db
      .select()
      .from(recoveryRequestOffers)
      .where(eq(recoveryRequestOffers.requestId, req.id));
    expect(attached!.sealedOffer).toMatch(/^v1\./);
    expect(attached!.sealedOffer).not.toContain(codeOf(offers[0]!.qrContent));

    // no proof: nothing
    expect((await poll(req.id)).status).toBe(401);
    const res = await pollWith(req);
    expect(res.status).toBe(200);
    const [item] = res.body.items;
    expect(item.case_status).toBe('approved');
    expect(item.offer).toBe(offers[0]!.qrContent); // the same one-time code staff were shown
    expect(item.replaced).toEqual({
      credential_type: 'EmploymentCredential',
      deactivated_at: expect.any(String),
    });
    expect(await eventsOf(req.id)).toEqual([
      'request_created',
      'request_linked',
      'offers_attached',
      'offers_collected',
    ]);

    // the old phone's key cannot collect it: refused at the token endpoint, the code stays usable
    const stolen = await receive('employer', codeOf(item.offer as string), old.key);
    expect(stolen.ok).toBe(false);
    expect(stolen.granted.status).toBe(400);
    expect(stolen.granted.body.error).toBe('invalid_dpop_proof');

    // the new phone's NEW key can
    expect((await receive('employer', codeOf(item.offer as string), newKey())).ok).toBe(true);
    const after = await pollWith(req);
    expect(after.body.items[0]).toMatchObject({
      case_status: 'completed',
      offer: null,
      restored: true,
    });
    // a second poll does not count a collection again
    expect((await eventsOf(req.id)).filter((e) => e === 'offers_collected')).toHaveLength(1);
  });

  it('an offer that expired unredeemed: the poll makes a new one and invalidates the old', async () => {
    const old = await delivered('employer');
    const req = await newRequest();
    const { offers } = await approved('employer', [old.id], req.code);
    offset = 10 * 60_000; // past the 300 s offer lifetime
    const res = await pollWith(req);
    const fresh = res.body.items[0].offer as string;
    expect(fresh).not.toBeNull();
    expect(codeOf(fresh)).not.toBe(codeOf(offers[0]!.qrContent));
    const rows = await t.database.db
      .select()
      .from(credentialOffers)
      .where(eq(credentialOffers.credentialId, (await caseReplacement(old.id))!));
    // one usable offer: the new one (the staff's expired, nothing else left active)
    expect(rows.filter((o) => o.invalidatedAt === null && o.expiresAt > now())).toHaveLength(1);
    // polled again while the new one is usable: the same code (no churn)
    expect((await pollWith(req)).body.items[0].offer).toBe(fresh);
    expect((await receive('employer', codeOf(fresh), newKey())).ok).toBe(true);
  });

  it('a refreshed offer replaces the attached one', async () => {
    const old = await delivered('employer');
    const req = await newRequest();
    const { caseId } = await approved('employer', [old.id], req.code);
    offset = 10 * 60_000;
    const refreshed = await api(
      'post',
      `/recovery-cases/${caseId}/offers/${old.id}/refresh`,
      'admin',
    );
    expect(refreshed.status, refreshed.text).toBe(200);
    codeOf(refreshed.body.offer.qrContent as string);
    const res = await pollWith(req);
    expect(res.body.items[0].offer).toBe(refreshed.body.offer.qrContent);
  });

  it('several issuers: one request, a case at the employer and one at the bank', async () => {
    const job = await delivered('employer');
    const account = await delivered('bank');
    const req = await newRequest();
    await approved('employer', [job.id], req.code);
    const bankCase = await openCase('bank', [account.id], req.code);
    expect(bankCase.status, bankCase.text).toBe(201);
    let res = await pollWith(req);
    expect(
      res.body.items.map((i: { credential_type: string; case_status: string }) => [
        i.credential_type,
        i.case_status,
      ]),
    ).toEqual([
      ['EmploymentCredential', 'approved'],
      ['KYCCredential', 'opened'],
    ]);
    expect(new Set(res.body.items.map((i: { issuer_name: string }) => i.issuer_name)).size).toBe(2);
    const approve = await api('post', `/recovery-cases/${bankCase.body.id}/approve`, 'bankAdmin');
    expect(approve.status).toBe(200);
    codeOf(approve.body.offers[0].qrContent as string);
    res = await pollWith(req);
    expect(res.body.items.every((i: { offer: string | null }) => i.offer !== null)).toBe(true);
    expect((await receive('bank', codeOf(res.body.items[1].offer as string), newKey())).ok).toBe(
      true,
    );
  });

  it('a case revoked meanwhile by staff: approved, but no offer', async () => {
    const old = await delivered('employer');
    const req = await newRequest();
    await approved('employer', [old.id], req.code);
    const replacement = (await caseReplacement(old.id))!;
    const revoked = await api('post', `/credentials/${replacement}/revoke`, 'admin').send({
      reason: 'issued_in_error',
    });
    expect(revoked.status, revoked.text).toBe(200);
    offset = 10 * 60_000;
    const res = await pollWith(req);
    expect(res.body.items[0]).toMatchObject({ case_status: 'approved', offer: null });
  });
});

async function caseReplacement(oldId: string): Promise<string | null> {
  const rows = (await t.database.db.execute(
    sql`select replacement_credential_id as id from recovery_case_credentials where credential_id = ${oldId}`,
  )) as unknown as { rows: { id: string | null }[] };
  return rows.rows[0]?.id ?? null;
}

describe('closing a request', () => {
  it('cancel: the request answers cancelled, offers are gone, the code can no longer be linked', async () => {
    const old = await delivered('employer');
    const req = await newRequest();
    await approved('employer', [old.id], req.code);
    const closed = await cancelWith(req);
    expect(closed.status).toBe(200);
    expect(closed.body).toEqual({ status: 'cancelled' });
    expect(
      await t.database.db
        .select()
        .from(recoveryRequestOffers)
        .where(eq(recoveryRequestOffers.requestId, req.id)),
    ).toEqual([]);
    const res = await pollWith(req);
    expect(res.body.status).toBe('cancelled');
    expect(res.body.items[0].offer).toBeNull();
    expect((await cancelWith(req)).body).toEqual({ status: 'cancelled' }); // again: unchanged
    expect((await eventsOf(req.id)).at(-1)).toBe('request_cancelled');
  });

  it('after a restored credential the request is fulfilled', async () => {
    const old = await delivered('employer');
    const req = await newRequest();
    const { offers } = await approved('employer', [old.id], req.code);
    expect((await receive('employer', codeOf(offers[0]!.qrContent), newKey())).ok).toBe(true);
    expect((await cancelWith(req)).body).toEqual({ status: 'fulfilled' });
    expect((await eventsOf(req.id)).at(-1)).toBe('request_fulfilled');
  });

  it('cancel needs the proof (401) of the right key (404)', async () => {
    const req = await newRequest();
    const none = await api('post', `/wallet/recovery-requests/${req.id}/cancel`);
    expect(none.status).toBe(401);
    const stranger = newKey();
    const other = await api('post', `/wallet/recovery-requests/${req.id}/cancel`).set(
      'DPoP',
      proof(stranger, 'POST', `${MAILBOX}/${req.id}/cancel`),
    );
    expect(other.status).toBe(404);
  });

  it('expiry: a poll after expires_at is 404 and stores expired; the purge expires the rest', async () => {
    const polled = await newRequest();
    const left = await newRequest();
    offset = 169 * 3_600_000;
    const res = await pollWith(polled);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('RECOVERY_REQUEST_NOT_FOUND');
    expect((await eventsOf(polled.id)).at(-1)).toBe('request_expired');
    expect(await purgeRecoveryRequests(t.database.db, now())).toBeGreaterThanOrEqual(1);
    const [row] = await t.database.db
      .select()
      .from(recoveryRequests)
      .where(eq(recoveryRequests.id, left.id));
    expect(row!.status).toBe('expired');
    expect((await eventsOf(left.id)).at(-1)).toBe('request_expired');
    expect(await purgeRecoveryRequests(t.database.db, now())).toBe(0);
  });

  it('the purge deletes offers still attached to a closed request', async () => {
    const old = await delivered('employer');
    const req = await newRequest();
    await approved('employer', [old.id], req.code);
    // closed behind the service's back (e.g. a crash between the two steps)
    await t.database.db
      .update(recoveryRequests)
      .set({ status: 'cancelled', closedAt: new Date() })
      .where(eq(recoveryRequests.id, req.id));
    await purgeRecoveryRequests(t.database.db, now());
    expect(
      await t.database.db
        .select()
        .from(recoveryRequestOffers)
        .where(eq(recoveryRequestOffers.requestId, req.id)),
    ).toEqual([]);
  });
});

describe('the attached offer’s encryption', () => {
  const key = { kid: 'A'.repeat(22), key: Buffer.alloc(32, 7) } as never;
  const other = { kid: 'B'.repeat(22), key: Buffer.alloc(32, 8) } as never;
  it('opens only with its key, request and credential', () => {
    const sealed = sealOffer('openid-credential-offer://?x', 'r1', 'c1', key);
    expect(openOffer(sealed, 'r1', 'c1', key)).toBe('openid-credential-offer://?x');
    expect(openOffer(sealed, 'r2', 'c1', key)).toBeNull();
    expect(openOffer(sealed, 'r1', 'c2', key)).toBeNull();
    expect(openOffer(sealed, 'r1', 'c1', other)).toBeNull();
    expect(openOffer('garbage', 'r1', 'c1', key)).toBeNull();
  });
});

describe('rate limit', () => {
  it('the wallet endpoints are limited per IP address (429)', async () => {
    const limited = await authedTestApp({ RECOVERY_REQUEST_RATE_LIMIT_MAX: '2' });
    const send = () =>
      request(limited.app)
        .post('/api/v1/wallet/recovery-requests')
        .send({ request_public_jwk: newKey().jwk });
    expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(201);
    const third = await send();
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('RATE_LIMITED');
    await limited.database.close();
  });
});

describe('privacy', () => {
  it('no log line holds a code, key, proof, offer, token or credential of this file', () => {
    const text = JSON.stringify(logs());
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).toContain('recovery_request_create');
  });
});
