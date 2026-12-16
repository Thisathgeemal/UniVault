/**
 * Lost-device recovery (FR-WAL-04; Decisions 085, 086, 087; docs/security/device-recovery.md): the case API, the
 * four-eyes approval in ONE transaction, the replacement collected by a wallet with a NEW key through the real
 * OpenID4VCI endpoints, the old credential refused by verification (credential_revoked, and holder_key_deactivated
 * when its status is mocked active), the old key refused by the live channel and by issuance, the audit (no personal
 * data, never the reference), expiry, refresh, cancel and every refusal (401 / 403 / 404 / 409 / 400 / 429).
 */
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { computeEcJwkThumbprint } from '@univault/crypto-core/node';
import { asc, eq, sql } from 'drizzle-orm';
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  credentialOffers,
  credentialRecords,
  credentialStatusEvents,
  holderKeyDeactivations,
  recoveryCaseCredentials,
  recoveryCaseEvents,
  recoveryCases,
} from '../src/db/schema.js';
import type { AuthMiddleware } from '../src/auth/middleware.js';
import { attachStatusEvents, type StatusEventsServer } from '../src/events/events-server.js';
import { createInProcessStatusEvents, type StatusEvents } from '../src/events/status-events.js';
import { createKeyStore } from '../src/keys/key-store.js';
import { AppError } from '../src/lib/errors.js';
import { createErrorHandler } from '../src/middleware/error-handler.js';
import { recoveryCasesRouter } from '../src/routes/recovery-cases.routes.js';
import type { RecoveryCasesService } from '../src/services/recovery-cases.service.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import {
  CREDENTIAL_OFFER_URI_PREFIX,
  createCredentialOffersService,
  PRE_AUTHORIZED_CODE_GRANT,
} from '../src/services/credential-offers.service.js';
import { createCredentialStatusService } from '../src/services/credential-status.js';
import {
  createCredentialsService,
  RECOVERY_REVOCATION_REASON,
} from '../src/services/credentials.service.js';
import {
  createRecoveryCasesService,
  decodeCursor,
  encodeCursor,
  referenceProblem,
} from '../src/services/recovery-cases.service.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger, testConfig } from './helpers.js';
import { presentClaims, type TestHolderKey } from './presentations.js';

const BASE = 'http://192.168.1.20:4000';
const EMPLOYER = `${BASE}/api/v1/issuers/employer-a`;
const PASSPHRASE = 'recovery-test-passphrase';
const QUERY = 'employment-verification';
const NAMES = ['full_name', 'employee_id', 'designation'];
const REFERENCE = 'HR-DESK 2026/118';
const EMPLOYEE = (
  JSON.parse(
    readFileSync(new URL('./fixtures/seed-data/employees.json', import.meta.url), 'utf8'),
  ) as { records: { claims: Record<string, unknown> }[] }
).records[0]!.claims;

let t: AuthedTestApp;
let keysDir: string;
let logs: () => Record<string, unknown>[];
let events: StatusEvents;
const tokens: Record<string, string> = {};
/** Every secret a test saw (codes, tokens, proofs, credentials): none may be logged. */
const secrets = new Set<string>();
const remember = <T extends string>(value: T): T => {
  secrets.add(value);
  return value;
};

/** The server's clock: moved by the expiry tests. */
let offset = 0;
const now = () => new Date(Date.now() + offset);
const nowSeconds = () => Math.floor(now().getTime() / 1000);
/** The verification's status lookup: the real one, or "valid" whatever is stored (status mocked active). */
const live = { statusMockedValid: false };
afterEach(() => {
  offset = 0;
  live.statusMockedValid = false;
});

// --- Staff ------------------------------------------------------------------------------------------
type Who = 'officer' | 'admin' | 'bankAdmin' | 'bankOfficer' | 'verifier';
const api = (method: 'get' | 'post', path: string, who?: Who) => {
  const req = request(t.app)[method](`/api/v1${path}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const openCase = (credentialIds: string[], who: Who = 'officer', over: object = {}) =>
  api('post', '/recovery-cases', who).send({
    credentialIds,
    identityCheckMethod: 'in_person_id_document',
    identityCheckReference: REFERENCE,
    ...over,
  });
const approve = (caseId: string, who: Who = 'admin') =>
  api('post', `/recovery-cases/${caseId}/approve`, who);
const cancel = (caseId: string, who: Who = 'officer') =>
  api('post', `/recovery-cases/${caseId}/cancel`, who);
const refresh = (caseId: string, credentialId: string, who: Who = 'admin') =>
  api('post', `/recovery-cases/${caseId}/offers/${credentialId}/refresh`, who);
const getCase = (caseId: string, who: Who = 'officer') =>
  api('get', `/recovery-cases/${caseId}`, who);

let counter = 0;
async function pending(): Promise<string> {
  counter += 1;
  const holder = await api('post', '/holders', 'officer').send({
    claims: { ...EMPLOYEE, employee_id: `REC-${String(counter).padStart(5, '0')}` },
  });
  expect(holder.status, holder.text).toBe(201);
  const made = await api('post', '/credentials', 'officer').send({ holderId: holder.body.id });
  expect(made.status, made.text).toBe(201);
  return made.body.id as string;
}

// --- The wallet: a key per credential, the real OpenID4VCI endpoints --------------------------------
interface HolderKey {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  privateKey: KeyObject;
  holder: TestHolderKey;
  thumbprint: string;
}
function holderKey(): HolderKey {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const jwk = { kty: 'EC' as const, crv: 'P-256' as const, x, y };
  const signRaw = (data: Uint8Array) =>
    new Uint8Array(sign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' }));
  return {
    jwk,
    privateKey,
    holder: { jwk, sign: signRaw },
    thumbprint: computeEcJwkThumbprint(jwk),
  };
}
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jws(header: object, payload: object, key: KeyObject): string {
  const input = `${encode(header)}.${encode(payload)}`;
  const signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return remember(`${input}.${signature.toString('base64url')}`);
}
const path = (url: string) => url.slice(BASE.length);
async function dpopNonce(): Promise<string> {
  const res = await request(t.app).post(`${path(EMPLOYER)}/nonce`);
  expect(res.status).toBe(200);
  remember(res.body.c_nonce as string);
  return remember(res.headers['dpop-nonce'] as string);
}
const dpop = (key: HolderKey, url: string, nonce: string, token?: string) =>
  jws(
    { typ: 'dpop+jwt', alg: 'ES256', jwk: key.jwk },
    {
      jti: randomUUID(),
      htm: 'POST',
      htu: url,
      iat: nowSeconds(),
      nonce,
      ...(token ? { ath: createHash('sha256').update(token).digest('base64url') } : {}),
    },
    key.privateKey,
  );
const codeOf = (qrContent: string): string => {
  expect(qrContent.startsWith(CREDENTIAL_OFFER_URI_PREFIX)).toBe(true);
  const offer = JSON.parse(decodeURIComponent(qrContent.slice(CREDENTIAL_OFFER_URI_PREFIX.length)));
  return remember(offer.grants[PRE_AUTHORIZED_CODE_GRANT]['pre-authorized_code'] as string);
};
/** Offer code → token (DPoP) → credential, with `key`; the responses of both steps. */
async function receive(code: string, key: HolderKey) {
  const tokenUrl = `${EMPLOYER}/token`;
  const granted = await request(t.app)
    .post(path(tokenUrl))
    .type('form')
    .set('DPoP', dpop(key, tokenUrl, await dpopNonce()))
    .send({ grant_type: PRE_AUTHORIZED_CODE_GRANT, 'pre-authorized_code': code });
  if (granted.status !== 200) return { granted, issued: null, sdJwt: null };
  const token = remember(granted.body.access_token as string);
  const nonce = await dpopNonce();
  const cNonce = (await request(t.app).post(`${path(EMPLOYER)}/nonce`)).body.c_nonce as string;
  const credentialUrl = `${EMPLOYER}/credential`;
  const issued = await request(t.app)
    .post(path(credentialUrl))
    .set('Authorization', `DPoP ${token}`)
    .set('DPoP', dpop(key, credentialUrl, nonce, token))
    .send({
      credential_configuration_id: 'EmploymentCredential',
      proofs: {
        jwt: [
          jws(
            { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: key.jwk },
            { aud: EMPLOYER, iat: nowSeconds(), nonce: remember(cNonce) },
            key.privateKey,
          ),
        ],
      },
    });
  const sdJwt =
    issued.status === 200 ? remember(issued.body.credentials[0].credential as string) : null;
  return { granted, issued, sdJwt };
}
/** A credential delivered to a phone: pending → offer → collected with `key`. */
async function delivered(key = holderKey()) {
  const id = await pending();
  const offer = await api('post', '/credential-offers', 'officer').send({ credentialId: id });
  expect(offer.status, offer.text).toBe(201);
  const { sdJwt } = await receive(codeOf(offer.body.qrContent as string), key);
  expect(sdJwt).not.toBeNull();
  return { id, key, sdJwt: sdJwt! };
}

// --- A verifier -----------------------------------------------------------------------------------------
async function verify(sdJwt: string, key: HolderKey) {
  const opened = await api('post', '/verifier/sessions', 'verifier').send({ templateId: QUERY });
  expect(opened.status, opened.text).toBe(201);
  const qr = new URL(opened.body.qrContent as string);
  const { pathname } = new URL(qr.searchParams.get('request_uri')!);
  const fetched = await request(t.app)
    .get(pathname)
    .buffer(true)
    .parse((r, done) => {
      let text = '';
      r.setEncoding('utf8');
      r.on('data', (chunk: string) => (text += chunk));
      r.on('end', () => done(null, text));
    });
  expect(fetched.status).toBe(200);
  const payload = JSON.parse(
    Buffer.from((fetched.body as string).split('.')[1]!, 'base64url').toString('utf8'),
  ) as { nonce: string; state: string; client_id: string };
  const presentation = await presentClaims(sdJwt, NAMES, key.holder, {
    audience: payload.client_id,
    nonce: payload.nonce,
    issuedAt: nowSeconds(),
  });
  remember(presentation);
  const answered = await request(t.app)
    .post(pathname.replace(/request$/, 'response'))
    .type('form')
    .send({ vp_token: JSON.stringify({ [QUERY]: [presentation] }), state: payload.state });
  expect(answered.status).toBe(200);
  const result = await api('get', `/verifier/sessions/${opened.body.sessionId}/result`, 'verifier');
  expect(result.status).toBe(200);
  const binding = (result.body.checks as { id: string }[]).find((c) => c.id === 'holder_binding');
  return { outcome: result.body.outcome as string, reasonCode: result.body.reasonCode, binding };
}

// --- The live channel ------------------------------------------------------------------------------------
const servers: { server: Server; channel: StatusEventsServer }[] = [];
async function listen() {
  const server = createServer(t.app);
  const channel = attachStatusEvents(server, {
    db: t.database.db,
    events,
    publicBaseUrl: BASE,
    logger: captureLogger(testConfig({ LOG_LEVEL: 'silent' })).logger,
    limits: { connectionsPerIp: 100, connections: 100, attempts: { max: 1000, windowMinutes: 1 } },
  });
  servers.push({ server, channel });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
/** One subscribe message for `held`, each proven by its key: the server's answer. */
async function subscribeAnswer(port: number, held: { id: string; key: HolderKey }[]) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/issuers/employer-a/events`);
  ws.on('error', () => undefined);
  const messages: Record<string, unknown>[] = [];
  ws.on('message', (data) => messages.push(JSON.parse(String(data)) as Record<string, unknown>));
  await vi.waitFor(() => expect(messages[0]?.type).toBe('challenge'), 5000);
  const nonce = remember(messages[0]!.nonce as string);
  ws.send(
    JSON.stringify({
      type: 'subscribe',
      subscriptions: held.map(({ id, key }) => ({
        credentialId: id,
        proof: jws(
          { alg: 'ES256', typ: 'univault-subscribe+jwt', jwk: key.jwk },
          { aud: EMPLOYER, credential_id: id, nonce, iat: Math.floor(Date.now() / 1000) },
          key.privateKey,
        ),
      })),
    }),
  );
  await vi.waitFor(() => expect(messages[1]?.type).toBe('subscribed'), 5000);
  ws.close();
  return messages[1]!;
}

// --- The database -----------------------------------------------------------------------------------------
const auditOf = async (caseId: string) =>
  (
    await t.database.db
      .select()
      .from(recoveryCaseEvents)
      .where(eq(recoveryCaseEvents.caseId, caseId))
      .orderBy(asc(recoveryCaseEvents.id))
  ).map(({ eventType, staffId, credentialIds, itemCount }) => ({
    eventType,
    staffId,
    credentialIds,
    itemCount,
  }));
const credentialRow = async (id: string) =>
  (await t.database.db.select().from(credentialRecords).where(eq(credentialRecords.id, id)))[0]!;
const staffId = async (email: string) =>
  (
    (await t.database.db.execute(
      sql`select id from organisation_staff where email = ${email}`,
    )) as unknown as { rows: { id: string }[] }
  ).rows[0]!.id;

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-recovery-'));
  const captured = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
  logs = captured.lines;
  events = createInProcessStatusEvents();
  t = await authedTestApp(
    {
      PUBLIC_BASE_URL: BASE,
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      ISSUANCE_RATE_LIMIT_MAX: '100000',
      VERIFICATION_RATE_LIMIT_MAX: '10000',
      VERIFIER_STATUS_RATE_LIMIT_MAX: '10000',
      RECOVERY_RATE_LIMIT_MAX: '10000',
      RECOVERY_CASE_TTL_HOURS: '1',
      LOG_LEVEL: 'debug',
    },
    captured.logger,
    {
      now,
      statusEvents: events,
      verification: {
        presentationDeps: {
          async lookupStatus(issuerId, credentialId, at) {
            if (live.statusMockedValid) return { status: 'valid', source: 'live', checkedAt: at };
            const [entry] = await createCredentialStatusService(t.database.db, { now }).lookupMany(
              issuerId,
              [credentialId],
              at,
            );
            return { status: entry!.status, source: 'live', checkedAt: at };
          },
        },
      },
    },
  );
  tokens.officer = await t.tokenFor(STAFF.employerOfficer);
  tokens.admin = await t.tokenFor(STAFF.employerAdmin);
  tokens.bankAdmin = await t.tokenFor(STAFF.bankAdmin);
  tokens.bankOfficer = await t.tokenFor(STAFF.bankOfficer);
  tokens.verifier = await t.tokenFor(STAFF.agencyOfficer, 'verifier');
  for (const value of Object.values(tokens)) remember(value);
  expect((await api('post', '/issuers/employer-a/keys', 'admin')).status).toBe(201);
  const store = createKeyStore({
    db: t.database.db,
    source: 'file',
    keysDir,
    passphrase: PASSPHRASE,
  });
  const verifierKeys = createVerifierKeysService(t.database.db, { keyStore: store });
  for (const id of await verifierKeys.verifiersWithoutActiveKey())
    await verifierKeys.generateForVerifier(id);
  await verifierKeys.generateForPlatform();
});

afterAll(async () => {
  for (const { server, channel } of servers) {
    await channel.close();
    server.close();
  }
  await t.database.close();
  await rm(keysDir, { recursive: true, force: true });
});

describe('the whole recovery: old phone lost, new phone gets the credential', () => {
  it('open → self-approval refused → approved → old refused everywhere → new key collects → case completed', async () => {
    const old = await delivered();
    expect((await verify(old.sdJwt, old.key)).outcome).toBe('accepted');
    const port = await listen();
    expect(await subscribeAnswer(port, [old])).toEqual({
      type: 'subscribed',
      accepted: 1,
      rejected: 0,
    });

    // the officer opens the case: no personal data in it
    const opened = await openCase([old.id]);
    expect(opened.status, opened.text).toBe(201);
    expect(opened.headers['location']).toBe(`/api/v1/recovery-cases/${opened.body.id}`);
    expect(opened.headers['cache-control']).toBe('no-store');
    const caseId = opened.body.id as string;
    expect(opened.body).toMatchObject({
      status: 'opened',
      identityCheckMethod: 'in_person_id_document',
      identityCheckReference: REFERENCE,
      openedBy: { displayName: expect.any(String) },
      approvedBy: null,
      version: 1,
      credentials: [
        {
          credentialId: old.id,
          credentialType: 'EmploymentCredential',
          replacementCredentialId: null,
          offer: null,
          redeemedAt: null,
        },
      ],
    });
    // the holder summary (Decision 093) comes from the issuer's own record: name and reference, the ID number masked
    expect(opened.body.holders).toEqual([
      expect.objectContaining({ fullName: EMPLOYEE.full_name, idNumberLast4: expect.any(String) }),
    ]);
    expect(JSON.stringify(opened.body)).not.toContain(String(EMPLOYEE.nic_number));

    // four eyes: the officer cannot approve (role); an admin cannot approve the case they opened
    expect((await approve(caseId, 'officer')).status).toBe(403);
    const own = await openCase([(await delivered()).id], 'admin');
    const refused = await approve(own.body.id as string, 'admin');
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('SELF_APPROVAL_FORBIDDEN');
    expect((await getCase(own.body.id as string)).body.status).toBe('opened');

    // the admin approves: revoked (device_lost), key deactivated, replacement + offer, ONCE
    const approved = await approve(caseId);
    expect(approved.status, approved.text).toBe(200);
    expect(approved.headers['cache-control']).toBe('no-store');
    expect(approved.body.recoveryCase).toMatchObject({ status: 'approved', version: 2 });
    const [offer] = approved.body.offers as {
      qrContent: string;
      replacementCredentialId: string;
    }[];
    expect(approved.body.offers).toHaveLength(1);
    expect(offer).toMatchObject({ credentialId: old.id, expiresInSeconds: 300 });
    const code = codeOf(offer!.qrContent);
    expect(JSON.stringify((await getCase(caseId)).body)).not.toContain(code); // never again
    const oldRow = await credentialRow(old.id);
    expect(oldRow).toMatchObject({ status: 'revoked', revocationReason: 'device_lost' });
    const replacement = await credentialRow(offer!.replacementCredentialId);
    expect(replacement).toMatchObject({
      status: 'pending',
      replacesCredentialId: old.id,
      claimsSnapshot: oldRow.claimsSnapshot,
      expiresAt: oldRow.expiresAt,
    });
    expect(
      await t.database.db
        .select()
        .from(holderKeyDeactivations)
        .where(eq(holderKeyDeactivations.keyThumbprint, old.key.thumbprint)),
    ).toEqual([expect.objectContaining({ orgId: 'employer-a', caseId, reason: 'device_lost' })]);

    // the old phone: verifiers see "revoked"; with its status mocked active, the key still fails
    const revokedResult = await verify(old.sdJwt, old.key);
    expect(revokedResult).toMatchObject({ outcome: 'rejected', reasonCode: 'credential_revoked' });
    // the key is not asked about for a revoked credential: the verifier never learns why
    expect(JSON.stringify(revokedResult)).not.toContain('holder_key_deactivated');
    expect(revokedResult.binding).toMatchObject({ status: 'not_checked', reasonCode: null });
    live.statusMockedValid = true;
    const mocked = await verify(old.sdJwt, old.key);
    expect(mocked).toMatchObject({ outcome: 'rejected', reasonCode: 'holder_key_deactivated' });
    expect(mocked.binding).toMatchObject({
      status: 'failed',
      reasonCode: 'holder_key_deactivated',
    });
    live.statusMockedValid = false;
    // the live channel refuses the old key, and tells only its holder why
    expect(await subscribeAnswer(port, [old])).toEqual({
      type: 'subscribed',
      accepted: 0,
      rejected: 0,
      deactivated: [old.id],
    });
    // the public status: revoked, no reason
    const status = await request(t.app).get(`/api/v1/status/${old.id}`);
    expect(status.text).not.toContain('device_lost');

    // a thief with the old phone cannot collect the replacement with the old key
    const stolen = await receive(code, old.key);
    expect(stolen.granted.status).toBe(400);
    expect(stolen.granted.body.error).toBe('invalid_dpop_proof');
    expect(await credentialRow(replacement.id)).toMatchObject({ status: 'pending' });

    // the new phone collects it with a NEW key; the case is completed
    const newKey = holderKey();
    const collected = await receive(code, newKey);
    expect(collected.issued?.status, collected.issued?.text).toBe(200);
    const fresh = await credentialRow(replacement.id);
    expect(fresh).toMatchObject({ status: 'valid', holderKeyThumbprint: newKey.thumbprint });
    expect(await verify(collected.sdJwt!, newKey)).toMatchObject({ outcome: 'accepted' });
    const done = await getCase(caseId);
    expect(done.body).toMatchObject({
      status: 'completed',
      credentials: [{ replacementCredentialId: replacement.id, redeemedAt: expect.any(String) }],
    });
    expect((await credentialRow(old.id)).status).toBe('revoked'); // never superseded

    // the audit: who and what, never the reference or a code
    const [officer, admin] = [
      await staffId(STAFF.employerOfficer),
      await staffId(STAFF.employerAdmin),
    ];
    expect(await auditOf(caseId)).toEqual([
      { eventType: 'case_opened', staffId: officer, credentialIds: [old.id], itemCount: null },
      { eventType: 'case_approved', staffId: admin, credentialIds: [], itemCount: null },
      { eventType: 'keys_deactivated', staffId: admin, credentialIds: [], itemCount: 1 },
      {
        eventType: 'credentials_revoked',
        staffId: admin,
        credentialIds: [old.id],
        itemCount: null,
      },
      {
        eventType: 'offers_created',
        staffId: admin,
        credentialIds: [replacement.id],
        itemCount: null,
      },
      {
        eventType: 'replacement_redeemed',
        staffId: null,
        credentialIds: [replacement.id],
        itemCount: null,
      },
      { eventType: 'case_completed', staffId: null, credentialIds: [], itemCount: null },
    ]);
    // the same audit through the API: staff names, never the reference
    const audit = await api('get', `/recovery-cases/${caseId}/events`, 'officer');
    expect(audit.status).toBe(200);
    expect(audit.headers['cache-control']).toBe('no-store');
    expect(audit.body.events.map((e: { eventType: string }) => e.eventType)).toHaveLength(7);
    expect(audit.body.events[0]).toMatchObject({
      eventType: 'case_opened',
      staff: { id: officer, displayName: expect.any(String) },
      credentialIds: [old.id],
    });
    expect(audit.body.events.at(-1)).toMatchObject({ eventType: 'case_completed', staff: null });
    expect(JSON.stringify(audit.body)).not.toContain(REFERENCE);
    expect((await api('get', `/recovery-cases/${caseId}/events`, 'bankAdmin')).status).toBe(404);
    expect(await auditOf(own.body.id as string)).toEqual([
      expect.objectContaining({ eventType: 'case_opened' }),
      { eventType: 'approval_refused', staffId: admin, credentialIds: [], itemCount: null },
    ]);
    const statusEvents = await t.database.db
      .select()
      .from(credentialStatusEvents)
      .where(eq(credentialStatusEvents.credentialId, old.id));
    expect(statusEvents.map((e) => e.reason)).toContain(RECOVERY_REVOCATION_REASON);
  });

  it('the old key cannot get a new credential either (signing refuses a deactivated key)', async () => {
    const old = await delivered();
    const caseId = (await openCase([old.id])).body.id as string;
    expect((await approve(caseId)).status).toBe(200);
    // an ordinary offer of another credential, collected with the lost phone's key
    const other = await pending();
    const offer = await api('post', '/credential-offers', 'officer').send({ credentialId: other });
    const res = await receive(codeOf(offer.body.qrContent as string), old.key);
    expect(res.granted.status).toBe(400);
    expect(res.granted.body).toEqual({
      error: 'invalid_dpop_proof',
      error_description: 'This key was deactivated: the wallet must use a new key',
    });
    expect((await credentialRow(other)).status).toBe('pending');
  });
});

describe('refresh, cancel and expiry', () => {
  it('refresh: only an admin, only after the offer expired unredeemed; the old offer is invalidated', async () => {
    const [old, other] = [await delivered(), await delivered()];
    const caseId = (await openCase([old.id, other.id])).body.id as string;
    const approved = await approve(caseId);
    expect(approved.body.offers).toHaveLength(2);
    const first = (
      approved.body.offers as { credentialId: string; offerId: string; qrContent: string }[]
    ).find((o) => o.credentialId === old.id)!;
    codeOf(first.qrContent);
    expect((await refresh(caseId, old.id, 'officer')).status).toBe(403);
    const early = await refresh(caseId, old.id);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('OFFER_STILL_ACTIVE');
    expect((await refresh(caseId, randomUUID())).status).toBe(404);

    offset = 301_000; // the offers expired
    const refreshed = await refresh(caseId, old.id);
    expect(refreshed.status, refreshed.text).toBe(200);
    expect(refreshed.body.offer).toMatchObject({ credentialId: old.id, expiresInSeconds: 300 });
    expect(refreshed.body.offer.offerId).not.toBe(first.offerId);
    expect(refreshed.body.recoveryCase.version).toBe(3);
    const [oldOffer] = await t.database.db
      .select()
      .from(credentialOffers)
      .where(eq(credentialOffers.id, first.offerId));
    expect(oldOffer).toMatchObject({ invalidationReason: 'replaced' });
    // the old code is dead; the new one works, with a new key
    expect((await receive(codeOf(first.qrContent), holderKey())).granted.status).toBe(400);
    const collected = await receive(codeOf(refreshed.body.offer.qrContent as string), holderKey());
    expect(collected.issued?.status).toBe(200);
    const again = await refresh(caseId, old.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('REPLACEMENT_ALREADY_REDEEMED');
    expect((await getCase(caseId)).body.status).toBe('approved'); // one of two collected

    const second = await refresh(caseId, other.id);
    expect(second.status).toBe(200);
    expect(
      (await receive(codeOf(second.body.offer.qrContent as string), holderKey())).issued?.status,
    ).toBe(200);
    expect((await getCase(caseId)).body.status).toBe('completed');
    expect((await auditOf(caseId)).map((e) => e.eventType)).toEqual([
      'case_opened',
      'case_approved',
      'keys_deactivated',
      'credentials_revoked',
      'offers_created',
      'offer_refreshed',
      'replacement_redeemed',
      'offer_refreshed',
      'replacement_redeemed',
      'case_completed',
    ]);
    // a completed case is not refreshed, approved or cancelled
    expect((await refresh(caseId, other.id)).body.error.code).toBe('RECOVERY_CASE_NOT_OPEN');
    expect((await approve(caseId)).body.error.code).toBe('RECOVERY_CASE_NOT_OPEN');
    expect((await cancel(caseId)).body.error.code).toBe('RECOVERY_CASE_NOT_OPEN');
  });

  it('refresh of a case that is not approved: 409', async () => {
    const old = await delivered();
    const caseId = (await openCase([old.id])).body.id as string;
    const res = await refresh(caseId, old.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('RECOVERY_CASE_NOT_OPEN');
  });

  it('cancel: the opener or an admin, while opened; the credential can be put in a new case', async () => {
    const a = await delivered();
    const caseId = (await openCase([a.id], 'admin')).body.id as string;
    // an officer who did not open it may not
    const forbidden = await cancel(caseId, 'officer');
    expect(forbidden.status).toBe(403);
    const cancelled = await cancel(caseId, 'admin');
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelledBy: expect.any(Object) });
    expect((await cancel(caseId, 'admin')).status).toBe(409);
    expect((await approve(caseId)).status).toBe(409);
    expect((await credentialRow(a.id)).status).toBe('valid'); // nothing happened to it
    const again = await openCase([a.id]);
    expect(again.status).toBe(201);
    expect((await cancel(again.body.id as string, 'officer')).status).toBe(200); // the opener
    expect((await auditOf(caseId)).map((e) => e.eventType)).toEqual([
      'case_opened',
      'case_cancelled',
    ]);
  });

  it('expiry: an unapproved case expires after RECOVERY_CASE_TTL_HOURS, lazily, with its audit entry', async () => {
    const a = await delivered();
    const caseId = (await openCase([a.id])).body.id as string;
    offset = 3_600_000 + 1000;
    const res = await approve(caseId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('RECOVERY_CASE_EXPIRED');
    expect((await cancel(caseId)).body.error.code).toBe('RECOVERY_CASE_EXPIRED');
    const read = await getCase(caseId);
    expect(read.body).toMatchObject({ status: 'expired', expiredAt: expect.any(String) });
    expect((await auditOf(caseId)).map((e) => e.eventType)).toEqual([
      'case_opened',
      'case_expired',
    ]);
    expect((await credentialRow(a.id)).status).toBe('valid');
    // free for a new case
    expect((await openCase([a.id])).status).toBe(201);
  });
});

describe('who may do what: 401, 403, 404, 409, 400, 429', () => {
  it('401: no token, a broken one, or a verifier portal token', async () => {
    expect((await api('get', '/recovery-cases')).status).toBe(401);
    expect(
      (await request(t.app).get('/api/v1/recovery-cases').set('Authorization', 'Bearer x.y.z'))
        .status,
    ).toBe(401);
    expect((await api('get', '/recovery-cases', 'verifier')).status).toBe(401);
  });

  it('404: another organisation’s case or credential looks exactly like a missing one', async () => {
    const a = await delivered();
    const caseId = (await openCase([a.id])).body.id as string;
    const missing = await getCase(randomUUID(), 'bankAdmin');
    const foreign = await getCase(caseId, 'bankAdmin');
    expect(foreign.status).toBe(404);
    const same = (body: { error: Record<string, unknown> }) => ({ ...body.error, requestId: null });
    expect(same(foreign.body)).toEqual(same(missing.body));
    expect((await approve(caseId, 'bankAdmin')).status).toBe(404);
    expect((await cancel(caseId, 'bankOfficer')).status).toBe(404);
    expect((await refresh(caseId, a.id, 'bankAdmin')).status).toBe(404);
    const otherCredential = await openCase([a.id], 'bankOfficer');
    const nobody = await openCase([randomUUID()], 'bankOfficer');
    expect(otherCredential.status).toBe(404);
    expect(same(otherCredential.body)).toEqual(same(nobody.body));
    const listed = await api('get', '/recovery-cases', 'bankAdmin');
    expect(listed.body.cases.map((c: { id: string }) => c.id)).not.toContain(caseId);
    await cancel(caseId);
  });

  it('409: revoked, replaced, not delivered, expired, or already in an open case', async () => {
    const revoked = await delivered();
    const revoking = await api('post', `/credentials/${revoked.id}/revoke`, 'admin').send({
      reason: 'employment_ended',
    });
    expect(revoking.status, revoking.text).toBe(200);
    expect((await openCase([revoked.id])).body.error.code).toBe('CREDENTIAL_ALREADY_REVOKED');
    const superseded = await delivered();
    await api('post', `/credentials/${superseded.id}/reissue`, 'officer').send({
      reason: 'details_changed',
    });
    expect((await openCase([superseded.id])).body.error.code).toBe('CREDENTIAL_SUPERSEDED');
    const notDelivered = await pending();
    expect((await openCase([notDelivered])).body.error.code).toBe('CREDENTIAL_NOT_RECOVERABLE');
    const busy = await delivered();
    const first = await openCase([busy.id]);
    const second = await openCase([busy.id]);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('CREDENTIAL_IN_RECOVERY_CASE');
    await cancel(first.body.id as string);
    const expiring = await delivered();
    offset = 400 * 86_400_000; // past every credential's expiry
    expect((await openCase([expiring.id])).body.error.code).toBe('CREDENTIAL_EXPIRED');
  });

  it('400: a method outside the list, a reference that is personal data, bad ids', async () => {
    const a = await delivered();
    const bad = async (over: object) => {
      const res = await openCase([a.id], 'officer', over);
      expect(res.status, JSON.stringify(over)).toBe(400);
      return res;
    };
    await bad({ identityCheckMethod: 'phone_call' });
    for (const reference of [
      'ab',
      'x'.repeat(49),
      'holder@example.com',
      'NIC 851234567V',
      '199012345678',
      '077 123 4567',
      'ticket;drop',
    ])
      // the error itself never repeats it (not the whole body: its random requestId may contain "ab")
      expect(
        JSON.stringify((await bad({ identityCheckReference: reference })).body.error.details),
      ).not.toContain(reference);
    await bad({ credentialIds: [] });
    await bad({ credentialIds: [a.id, a.id] });
    await bad({ credentialIds: ['not-a-uuid'] });
    await bad({ note: 'extra field' });
    expect((await api('get', '/recovery-cases/not-a-uuid', 'officer')).status).toBe(400);
    expect((await api('get', '/recovery-cases?status=lost', 'officer')).status).toBe(400);
    expect((await api('get', '/recovery-cases?cursor=%%%', 'officer')).status).toBe(400);
  });

  it('429: the per-staff limit', async () => {
    const captured = captureLogger(testConfig({ LOG_LEVEL: 'silent' }));
    const small = await authedTestApp(
      { RECOVERY_RATE_LIMIT_MAX: '2', PUBLIC_BASE_URL: BASE },
      captured.logger,
    );
    const token = await small.tokenFor(STAFF.employerOfficer);
    const call = () =>
      request(small.app).get('/api/v1/recovery-cases').set('Authorization', `Bearer ${token}`);
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    const limited = await call();
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    // another staff member has their own counter
    const other = await small.tokenFor(STAFF.employerAdmin);
    expect(
      (
        await request(small.app)
          .get('/api/v1/recovery-cases')
          .set('Authorization', `Bearer ${other}`)
      ).status,
    ).toBe(200);
    await small.database.close();
  });
});

describe('the list', () => {
  it('newest first, by status, in pages with a cursor; no reference in a row', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      offset = i * 1000;
      ids.push((await openCase([(await delivered()).id])).body.id as string);
    }
    offset = 5000;
    const first = await api('get', '/recovery-cases?status=opened&limit=2', 'admin');
    expect(first.status).toBe(200);
    expect(first.body.cases).toHaveLength(2);
    expect(first.body.cases[0]).toEqual({
      id: ids[2],
      status: 'opened',
      identityCheckMethod: 'in_person_id_document',
      openedBy: { id: expect.any(String), displayName: expect.any(String) },
      openedAt: expect.any(String),
      expiresAt: expect.any(String),
      credentialCount: 1,
      holders: [{ fullName: EMPLOYEE.full_name, externalRef: expect.any(String) }],
    });
    expect(JSON.stringify(first.body)).not.toContain(REFERENCE);
    const next = await api(
      'get',
      `/recovery-cases?status=opened&limit=2&cursor=${first.body.nextCursor}`,
      'admin',
    );
    expect(next.body.cases.map((c: { id: string }) => c.id)).toContain(ids[0]);
    for (const id of ids) await cancel(id);
    const cancelled = await api('get', '/recovery-cases?status=cancelled&limit=100', 'officer');
    expect(cancelled.body.cases.map((c: { id: string }) => c.id)).toEqual(
      expect.arrayContaining(ids),
    );
  });

  it('the cursor is read strictly', () => {
    const id = randomUUID();
    const at = new Date('2026-12-13T08:00:00.000Z');
    expect(decodeCursor(encodeCursor(at, id))).toEqual({ openedAt: at, id });
    const bad = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    for (const cursor of [
      '!!',
      Buffer.from('{').toString('base64url'),
      bad(null),
      bad([1]),
      bad({ o: at.toISOString(), i: id, x: 1 }),
      bad({ o: 1, i: id }),
      bad({ o: 'yesterday', i: id }),
      bad({ o: at.toISOString(), i: 'nope' }),
      `${encodeCursor(at, id)}A`,
    ])
      expect(() => decodeCursor(cursor), cursor).toThrow(AppError);
  });
});

describe('referenceProblem()', () => {
  it.each([
    ['HR-DESK 2026/118', null],
    ['KYC#55-a', null],
    ['ab', 'must be 3–48 characters'],
    ['me@bank.example', 'must not be an e-mail address'],
    ['851234567v', 'must not contain an NIC or phone number (9 or more digits)'],
    ['0771-234-567', 'must not contain an NIC or phone number (9 or more digits)'],
    ['-dash first', 'may contain only letters, digits, spaces and . _ / # -'],
  ])('%s → %s', (reference, problem) => {
    expect(referenceProblem(reference)).toBe(problem);
  });
});

describe('one transaction', () => {
  it('a failure while making the offers undoes everything: nothing revoked, no key deactivated, still opened', async () => {
    const [a, b] = [await delivered(), await delivered()];
    const caseId = (await openCase([a.id, b.id])).body.id as string;
    const realOffers = createCredentialOffersService(t.database.db, {
      publicBaseUrl: BASE,
      ttlSeconds: 300,
      now,
    });
    const credentials = createCredentialsService(t.database.db, loadCredentialSchemas(), {
      keyStore: createKeyStore({
        db: t.database.db,
        source: 'file',
        keysDir,
        passphrase: PASSPHRASE,
      }),
      publicBaseUrl: BASE,
      now,
    });
    let calls = 0;
    const failing = createRecoveryCasesService(t.database.db, {
      credentials,
      offers: {
        ...realOffers,
        async createOfferWithin(...args) {
          calls += 1;
          if (calls === 2) throw new Error('the offer store failed');
          return realOffers.createOfferWithin(...args);
        },
      },
      ttlHours: 1,
      now,
    });
    // the service reads the staff member's id, organisation and role only
    const staff = {
      id: await staffId(STAFF.employerAdmin),
      email: STAFF.employerAdmin,
      displayName: 'Admin',
      role: 'issuer_admin' as const,
      issuer: { id: 'employer-a', name: 'Serendib Trading', type: 'employer' as const },
    };
    await expect(failing.approve(staff, caseId)).rejects.toThrow('the offer store failed');
    expect(calls).toBe(2);
    for (const { id } of [a, b]) expect((await credentialRow(id)).status).toBe('valid');
    expect(
      await t.database.db
        .select()
        .from(holderKeyDeactivations)
        .where(eq(holderKeyDeactivations.caseId, caseId)),
    ).toEqual([]);
    const [row] = await t.database.db
      .select()
      .from(recoveryCases)
      .where(eq(recoveryCases.id, caseId));
    expect(row).toMatchObject({ status: 'opened', approvedBy: null });
    const items = await t.database.db
      .select()
      .from(recoveryCaseCredentials)
      .where(eq(recoveryCaseCredentials.caseId, caseId));
    expect(items.every((i) => i.replacementCredentialId === null)).toBe(true);
    expect((await auditOf(caseId)).map((e) => e.eventType)).toEqual(['case_opened']);
    // and the real approval still works afterwards
    expect((await approve(caseId)).status).toBe(200);
  });
});

describe('privacy', () => {
  it('no log line holds the reference, a code, a token, a proof or a credential', () => {
    const text = JSON.stringify(logs());
    expect(text).not.toContain(REFERENCE);
    for (const secret of secrets) expect(text).not.toContain(secret);
    const recovery = logs().filter((l) => String(l.action ?? '').startsWith('recovery_'));
    expect(recovery.length).toBeGreaterThan(0);
    for (const line of recovery) expect(JSON.stringify(line)).not.toContain('qrContent');
  });

  it('the audit table has no column for personal data, and the database refuses a reference that is one', async () => {
    const columns = (
      (await t.database.db.execute(
        sql`select column_name from information_schema.columns where table_name = 'recovery_case_events' order by 1`,
      )) as unknown as { rows: { column_name: string }[] }
    ).rows.map((r) => r.column_name);
    expect(columns).toEqual([
      'case_id',
      'changed_fields', // claim NAMES of details_corrected only (CHECK, migration 0032)
      'created_at',
      'credential_ids',
      'event_type',
      'id',
      'item_count',
      'org_id',
      'staff_id',
    ]);
    await expect(
      t.database.db.execute(
        sql`update recovery_case_events set event_type = 'case_opened' where false`,
      ),
    ).resolves.toBeDefined();
    await expect(
      t.database.db.execute(
        sql`delete from recovery_case_events where id = (select min(id) from recovery_case_events)`,
      ),
    ).rejects.toThrow();
  });
});

describe('recovery-cases router without a request logger or a service', () => {
  const pass: AuthMiddleware = {
    requireAuth: (_req, _res, next) => next(),
    requireRole: () => (_req, _res, next) => next(),
    requireOwnIssuer: (_req, _res, next) => next(),
  };
  const bare = (cases?: RecoveryCasesService) =>
    express()
      .use(express.json())
      .use((req, _res, next) => {
        (req as unknown as { auth: unknown }).auth = { id: 'staff-x', issuer: { id: 'issuer-x' } };
        next();
      })
      .use(
        '/recovery-cases',
        recoveryCasesRouter({
          auth: pass,
          ...(cases ? { cases } : {}),
          rateLimit: { max: 100, windowMinutes: 1 },
        }),
      )
      .use(createErrorHandler({ exposeInternalErrors: false }));
  const ID = randomUUID();
  const CRED = randomUUID();

  it('answers 503 SERVICE_UNAVAILABLE when no recovery service is configured', async () => {
    const res = await request(bare()).get('/recovery-cases');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('answers every action when the request has no logger (req.log absent)', async () => {
    const recoveryCase = { id: ID, credentials: [{ credentialId: CRED }] };
    const offer = { offerId: randomUUID() };
    const stub = {
      open: async () => recoveryCase,
      approve: async () => ({ recoveryCase, offers: [offer] }),
      refreshOffer: async () => ({ recoveryCase, offer }),
      cancel: async () => recoveryCase,
    } as unknown as RecoveryCasesService;
    const app = bare(stub);
    const open = await request(app)
      .post('/recovery-cases')
      .send({
        credentialIds: [CRED],
        identityCheckMethod: 'existing_hr_record',
        identityCheckReference: 'HR-2026-0042',
      });
    expect(open.status).toBe(201);
    expect(open.headers.location).toBe(`/recovery-cases/${ID}`);
    expect((await request(app).post(`/recovery-cases/${ID}/approve`)).status).toBe(200);
    expect((await request(app).post(`/recovery-cases/${ID}/offers/${CRED}/refresh`)).status).toBe(
      200,
    );
    expect((await request(app).post(`/recovery-cases/${ID}/cancel`)).status).toBe(200);
  });
});
