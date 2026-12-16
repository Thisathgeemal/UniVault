/**
 * A real backend for the response and result tests (verification-response-limits.test.ts,
 * verification-data-encryption.test.ts): a seeded database, verifier, platform and issuer keys in a temporary folder,
 * one Employment credential signed to a test holder by the backend's own issuance path, and the wallet's side (fetch a
 * request, present, answer). The clock is injectable; every log line is captured; one lookup of verifyPresentationForSession()
 * can be slowed down (`world.delayMs`) for the time limit.
 */
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { pino } from 'pino';
import request from 'supertest';
import { expect } from 'vitest';
import {
  issuers,
  verificationDisclosures,
  verificationResults,
  verificationSessions,
} from '../src/db/schema.js';
import { createKeyStore, VERIFICATION_DATA_KEY, type KeyStore } from '../src/keys/key-store.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import { createCredentialStatusService } from '../src/services/credential-status.js';
import { createCredentialsService } from '../src/services/credentials.service.js';
import type { AnomalyScoring } from '../src/services/anomaly-scoring.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { presentClaims, type TestHolderKey } from './presentations.js';

export const BASE = 'https://univault.example';
export const PASSPHRASE = 'verification-world-passphrase';
export const EMPLOYMENT = 'employment-verification';
export const EMPLOYMENT_NAMES = ['full_name', 'employee_id', 'designation'];
export const UNKNOWN_HANDLE = 'A'.repeat(43);

const EMPLOYEE = (
  JSON.parse(
    readFileSync(new URL('./fixtures/seed-data/employees.json', import.meta.url), 'utf8'),
  ) as { records: { claims: Record<string, unknown> }[] }
).records[0]!.claims;

export interface Fetched {
  sessionId: string;
  path: string;
  answerPath: string;
  nonce: string;
  state: string;
  clientId: string;
}

export interface VerificationWorld {
  t: AuthedTestApp;
  keysDir: string;
  /** The key store over the same folder (the data key the app made is readable through it). */
  store: KeyStore;
  logged: string[];
  /** Employment credential of the holder (an SD-JWT with every claim disclosable). */
  employment: { id: string; sdJwt: string };
  /** The holder's key (cnf.jwk of `employment`): for the attacker's forged KB-JWTs of the security tests only. */
  holder: TestHolderKey;
  now: Date;
  /** Milliseconds every issuer lookup of verifyPresentationForSession() waits (0 = none). */
  delayMs: number;
  /** When set, the status lookup of verifyPresentationForSession() throws (fail closed). */
  statusLookupFails: boolean;
  /** When set, the status lookup answers "valid" whatever is stored (SEC-RECOVERY-01: a status mocked active). */
  statusMockedValid: boolean;
  bearer(email: string, portal?: 'verifier' | 'issuer'): Promise<{ Authorization: string }>;
  opened(email?: string): Promise<Omit<Fetched, 'nonce' | 'state' | 'clientId'>>;
  fetchRequest(path: string): Promise<{ nonce: string; state: string; clientId: string }>;
  fetched(email?: string): Promise<Fetched>;
  presentation(names: string[], to: Pick<Fetched, 'nonce' | 'clientId'>): Promise<string>;
  answer(session: Pick<Fetched, 'answerPath'>, form: Record<string, string>): request.Test;
  sessionRow(id: string): Promise<typeof verificationSessions.$inferSelect>;
  resultRow(id: string): Promise<typeof verificationResults.$inferSelect | undefined>;
  disclosureRow(id: string): Promise<typeof verificationDisclosures.$inferSelect | undefined>;
  resultOf(id: string, email?: string): Promise<request.Response>;
  close(): Promise<void>;
}

const vpTokenOf = (token: string) => JSON.stringify({ [EMPLOYMENT]: [token] });
export { vpTokenOf as vpToken };

export async function createVerificationWorld(
  overrides: Record<string, string> = {},
  options: {
    timeoutMs?: number;
    anomalyScoring?: AnomalyScoring;
    /** Claims of the holder record that replace the seed employee's (e.g. a Sinhala name, Decision 094). */
    employee?: Record<string, unknown>;
  } = {},
): Promise<VerificationWorld> {
  const keysDir = await mkdtemp(join(tmpdir(), 'univault-world-'));
  const logged: string[] = [];
  const holderKeys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = holderKeys.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const holderJwk = { kty: 'EC' as const, crv: 'P-256' as const, x, y };
  const holderSign = (data: Uint8Array) =>
    new Uint8Array(
      sign('sha256', data, {
        key: holderKeys.privateKey as KeyObject,
        dsaEncoding: 'ieee-p1363',
      }),
    );

  // The clock and the injected faults, read by the app's closures from the first request on
  const live = { now: new Date(), delayMs: 0, statusLookupFails: false, statusMockedValid: false };
  const t = await authedTestApp(
    {
      PUBLIC_BASE_URL: BASE,
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: PASSPHRASE,
      VERIFICATION_RATE_LIMIT_MAX: '10000',
      VERIFIER_STATUS_RATE_LIMIT_MAX: '10000',
      LOG_LEVEL: 'debug',
      ...overrides,
    },
    pino({ level: 'debug' }, { write: (line: string) => void logged.push(line) }),
    {
      now: () => live.now,
      verification: {
        presentationDeps: {
          async findIssuer(issuerId) {
            if (live.delayMs > 0) await new Promise((r) => setTimeout(r, live.delayMs));
            const [issuer] = await t.database.db
              .select({ id: issuers.id })
              .from(issuers)
              .where(eq(issuers.id, issuerId));
            return issuer ?? null;
          },
          async lookupStatus(issuerId, credentialId, at) {
            if (live.statusLookupFails) throw new Error('status lookup unavailable');
            if (live.statusMockedValid) return { status: 'valid', source: 'live', checkedAt: at };
            const [entry] = await createCredentialStatusService(t.database.db, {
              now: () => live.now,
            }).lookupMany(issuerId, [credentialId], at);
            return { status: entry!.status, source: 'live' as const, checkedAt: at };
          },
        },
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      },
      ...(options.anomalyScoring === undefined ? {} : { anomalyScoring: options.anomalyScoring }),
    },
  );
  const store = createKeyStore({
    db: t.database.db,
    source: 'file',
    keysDir,
    passphrase: PASSPHRASE,
  });
  const bearer = async (email: string, portal: 'verifier' | 'issuer' = 'verifier') => ({
    Authorization: `Bearer ${await t.tokenFor(email, portal)}`,
  });
  const verifierKeys = createVerifierKeysService(t.database.db, { keyStore: store });
  for (const id of await verifierKeys.verifiersWithoutActiveKey())
    await verifierKeys.generateForVerifier(id);
  await verifierKeys.generateForPlatform();
  const key = await request(t.app)
    .post('/api/v1/issuers/employer-a/keys')
    .set(await bearer(STAFF.employerAdmin, 'issuer'));
  expect(key.status).toBe(201);

  const officer = await bearer(STAFF.employerOfficer, 'issuer');
  const holder = await request(t.app)
    .post('/api/v1/holders')
    .set(officer)
    .send({ claims: { ...EMPLOYEE, employee_id: 'VW-00001', ...options.employee } });
  expect(holder.status).toBe(201);
  const pending = await request(t.app)
    .post('/api/v1/credentials')
    .set(officer)
    .send({ holderId: holder.body.id });
  expect(pending.status).toBe(201);
  const signer = createCredentialsService(t.database.db, loadCredentialSchemas(), {
    keyStore: store,
    publicBaseUrl: BASE,
    now: () => live.now,
  });
  const signed = await signer.signCredential(pending.body.id, holderJwk);

  const fetchRequest = async (path: string) => {
    const res = await request(t.app)
      .get(path)
      .buffer(true)
      .parse((r, done) => {
        let text = '';
        r.setEncoding('utf8');
        r.on('data', (chunk: string) => (text += chunk));
        r.on('end', () => done(null, text));
      });
    expect(res.status).toBe(200);
    const payload = JSON.parse(
      Buffer.from((res.body as string).split('.')[1]!, 'base64url').toString('utf8'),
    ) as { nonce: string; state: string; client_id: string };
    return { nonce: payload.nonce, state: payload.state, clientId: payload.client_id };
  };
  const opened = async (email: string = STAFF.agencyOfficer) => {
    const res = await request(t.app)
      .post('/api/v1/verifier/sessions')
      .set(await bearer(email))
      .send({ templateId: EMPLOYMENT });
    expect(res.status).toBe(201);
    const qr = new URL(res.body.qrContent as string);
    const { pathname } = new URL(qr.searchParams.get('request_uri')!);
    return {
      sessionId: res.body.sessionId as string,
      path: pathname,
      answerPath: pathname.replace(/request$/, 'response'),
    };
  };

  const world: VerificationWorld = {
    t,
    keysDir,
    store,
    logged,
    employment: { id: pending.body.id as string, sdJwt: signed.sdJwt },
    holder: { jwk: holderJwk, sign: holderSign },
    get now() {
      return live.now;
    },
    set now(value: Date) {
      live.now = value;
    },
    get delayMs() {
      return live.delayMs;
    },
    set delayMs(value: number) {
      live.delayMs = value;
    },
    get statusLookupFails() {
      return live.statusLookupFails;
    },
    set statusLookupFails(value: boolean) {
      live.statusLookupFails = value;
    },
    get statusMockedValid() {
      return live.statusMockedValid;
    },
    set statusMockedValid(value: boolean) {
      live.statusMockedValid = value;
    },
    bearer,
    opened,
    fetchRequest,
    async fetched(email) {
      const session = await opened(email);
      return { ...session, ...(await fetchRequest(session.path)) };
    },
    async presentation(names, to) {
      // createPresentation() (Decision 065), as the wallet makes it
      return presentClaims(
        signed.sdJwt,
        names,
        { jwk: holderJwk, sign: holderSign },
        { audience: to.clientId, nonce: to.nonce, issuedAt: Math.floor(live.now.getTime() / 1000) },
      );
    },
    answer: (session, form) => request(t.app).post(session.answerPath).type('form').send(form),
    async sessionRow(id) {
      return (
        await t.database.db
          .select()
          .from(verificationSessions)
          .where(eq(verificationSessions.id, id))
      )[0]!;
    },
    async resultRow(id) {
      return (
        await t.database.db
          .select()
          .from(verificationResults)
          .where(eq(verificationResults.sessionId, id))
      )[0];
    },
    async disclosureRow(id) {
      return (
        await t.database.db
          .select()
          .from(verificationDisclosures)
          .where(eq(verificationDisclosures.sessionId, id))
      )[0];
    },
    async resultOf(id, email = STAFF.agencyOfficer) {
      return request(t.app)
        .get(`/api/v1/verifier/sessions/${id}/result`)
        .set(await bearer(email));
    },
    async close() {
      await t.database.close();
      await rm(keysDir, { recursive: true, force: true });
    },
  };
  return world;
}

/** The data key the app made in the world's folder. */
export const worldDataKey = (world: VerificationWorld) =>
  world.store.getDataKey(VERIFICATION_DATA_KEY);

/** Every value of a claim set that must never be logged. */
export const claimValues = (claims: Record<string, unknown>) =>
  Object.values(claims)
    .filter((v): v is string => typeof v === 'string' && v.length >= 4)
    .map((v) => JSON.stringify(v).slice(1, -1));
