/**
 * DEVELOPMENT ONLY: POST /dev/verification-sessions/:id/simulate-outcome (DEV_SIMULATE_VERIFICATION, Decision 042)
 * stands in for verifyPresentation(): off by default, refused in production, verifier login, own organisation, only for
 * a session that received an answer.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { devVerificationRouter } from '../src/routes/dev-verification.routes.js';
import type { VerificationSessionsService } from '../src/services/verification-sessions.service.js';
import { createKeyStore } from '../src/keys/key-store.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger } from './helpers.js';

const BASE = 'https://univault.example';
const PASSPHRASE = 'dev-verification-passphrase';
const VP_TOKEN = JSON.stringify({ employment: ['header.payload.signature~disclosure~kb'] });

let enabled: AuthedTestApp;
let disabled: AuthedTestApp;
let keysDir: string;
let enabledLogs: () => Record<string, unknown>[];
let disabledLogs: () => Record<string, unknown>[];

beforeAll(async () => {
  keysDir = await mkdtemp(join(tmpdir(), 'univault-dev-verification-'));
  const config = {
    PUBLIC_BASE_URL: BASE,
    ISSUER_KEYS_DIR: keysDir,
    ISSUER_KEY_PASSPHRASE: PASSPHRASE,
  };
  const enabledLogger = captureLogger();
  const disabledLogger = captureLogger();
  enabledLogs = enabledLogger.lines;
  disabledLogs = disabledLogger.lines;
  [enabled, disabled] = await Promise.all([
    authedTestApp({ ...config, DEV_SIMULATE_VERIFICATION: 'true' }, enabledLogger.logger),
    authedTestApp(config, disabledLogger.logger),
  ]);
  const store = createKeyStore({
    db: enabled.database.db,
    source: 'file',
    keysDir,
    passphrase: PASSPHRASE,
  });
  const keys = createVerifierKeysService(enabled.database.db, { keyStore: store });
  for (const id of await keys.verifiersWithoutActiveKey()) await keys.generateForVerifier(id);
  await keys.generateForPlatform();
});
afterAll(async () => {
  await Promise.all([enabled.database.close(), disabled.database.close()]);
  await rm(keysDir, { recursive: true, force: true });
});

const bearer = async (
  app: AuthedTestApp,
  email: string,
  portal: 'verifier' | 'issuer' = 'verifier',
) => ({
  Authorization: `Bearer ${await app.tokenFor(email, portal)}`,
});
const simulate = async (
  app: AuthedTestApp,
  id: string,
  body: object,
  email: string = STAFF.agencyOfficer,
) =>
  request(app.app)
    .post(`/api/v1/dev/verification-sessions/${id}/simulate-outcome`)
    .set(await bearer(app, email))
    .send(body);

/** A session of agency-a in response_received (a wallet fetched the request and answered). */
async function answered(): Promise<string> {
  const created = await request(enabled.app)
    .post('/api/v1/verifier/sessions')
    .set(await bearer(enabled, STAFF.agencyOfficer))
    .send({ templateId: 'employment-verification' });
  const qr = new URL(created.body.qrContent as string);
  const { pathname } = new URL(qr.searchParams.get('request_uri')!);
  const jws = await request(enabled.app)
    .get(pathname)
    .buffer(true)
    .parse((res, done) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => done(null, text));
    });
  const payload = JSON.parse(
    Buffer.from((jws.body as string).split('.')[1]!, 'base64url').toString(),
  ) as { state: string };
  const res = await request(enabled.app)
    .post(pathname.replace(/request$/, 'response'))
    .type('form')
    .send({ vp_token: VP_TOKEN, state: payload.state });
  expect(res.status).toBe(200);
  return created.body.sessionId as string;
}

describe('POST /dev/verification-sessions/:id/simulate-outcome', () => {
  it('is not mounted unless DEV_SIMULATE_VERIFICATION=true (404)', async () => {
    const res = await simulate(disabled, '00000000-0000-4000-8000-000000000000', {
      outcome: 'verified',
    });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('logs exactly one warning at start-up when enabled, and none when disabled', () => {
    const warnings = (lines: Record<string, unknown>[]) =>
      lines.filter((l) => String(l.msg).startsWith('DEV_SIMULATE_VERIFICATION=true'));
    expect(warnings(enabledLogs())).toHaveLength(1);
    expect(warnings(disabledLogs())).toHaveLength(0);
  });

  it('is refused in production: by the configuration, and by the handler should it ever be mounted', async () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'x'.repeat(40),
        ISSUER_KEY_PASSPHRASE: 'production-passphrase',
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        PUBLIC_BASE_URL: 'https://univault.example',
        DEV_SIMULATE_VERIFICATION: 'true',
      }),
    ).toThrow(/DEV_SIMULATE_VERIFICATION: must not be enabled in production/);
    const sessions = { simulateOutcome: () => Promise.reject(new Error('never')) };
    const app = express();
    app.use(express.json());
    app.use(
      devVerificationRouter({
        auth: {
          requireAuth: ((req, _res, next) => {
            (req as { verifier?: unknown }).verifier = {
              id: 'x',
              organisation: { id: 'agency-a' },
            };
            next();
          }) as express.RequestHandler,
          requireRole: () => ((_req, _res, next) => next()) as express.RequestHandler,
        } as never,
        sessions: sessions as unknown as VerificationSessionsService,
        nodeEnv: 'production',
      }),
    );
    app.use(((err, _req, res, _next) => {
      res.status((err as { status: number }).status).json({ code: (err as { code: string }).code });
    }) as express.ErrorRequestHandler);
    const res = await request(app)
      .post('/00000000-0000-4000-8000-000000000000/simulate-outcome')
      .send({ outcome: 'verified' });
    expect([res.status, res.body.code]).toEqual([404, 'NOT_FOUND']);
  });

  it.each(['verified', 'rejected'] as const)(
    'moves a session with an answer to %s (reason dev_simulated or the one given); either role',
    async (outcome) => {
      const id = await answered();
      const res = await simulate(enabled, id, { outcome }, STAFF.agencyAdmin);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({
        simulated: true,
        session: {
          id,
          state: outcome,
          version: 4,
          outcome: { result: outcome, reasonCode: 'dev_simulated' },
        },
      });
      const status = await request(enabled.app)
        .get(`/api/v1/verifier/sessions/${id}/status`)
        .set(await bearer(enabled, STAFF.agencyOfficer));
      expect(status.body.outcome).toEqual({ result: outcome, reasonCode: 'dev_simulated' });
      const other = await answered();
      const named = await simulate(enabled, other, { outcome, reasonCode: 'issuer_not_accepted' });
      expect(named.body.session.outcome.reasonCode).toBe('issuer_not_accepted');
      const warning = enabledLogs().find(
        (l) => l.action === 'simulate-outcome' && l.sessionId === id,
      );
      expect(warning).toMatchObject({ level: 40, to: outcome });
    },
  );

  it('only from response_received (409 with the state); a final outcome stays', async () => {
    const id = await answered();
    await simulate(enabled, id, { outcome: 'verified' });
    const again = await simulate(enabled, id, { outcome: 'rejected' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({
      code: 'VERIFICATION_SESSION_STATE_CONFLICT',
      details: { status: 'verified' },
    });
    const created = await request(enabled.app)
      .post('/api/v1/verifier/sessions')
      .set(await bearer(enabled, STAFF.agencyOfficer))
      .send({ templateId: 'employment-verification' });
    const pending = await simulate(enabled, created.body.sessionId as string, {
      outcome: 'verified',
    });
    expect(pending.body.error.details).toEqual({ status: 'pending' });
  });

  it('another organisation’s session: 404; without a verifier token: 401; a bad body or code: 400', async () => {
    const id = await answered();
    expect((await simulate(enabled, id, { outcome: 'verified' }, STAFF.shopOfficer)).status).toBe(
      404,
    );
    const issuer = await request(enabled.app)
      .post(`/api/v1/dev/verification-sessions/${id}/simulate-outcome`)
      .set(await bearer(enabled, STAFF.bankAdmin, 'issuer'))
      .send({ outcome: 'verified' });
    expect(issuer.status).toBe(401);
    for (const body of [
      {},
      { outcome: 'declined' },
      { outcome: 'verified', reasonCode: 'Free text' },
      { outcome: 'verified', extra: 1 },
    ])
      expect((await simulate(enabled, id, body)).status).toBe(400);
    expect((await simulate(enabled, 'not-a-uuid', { outcome: 'verified' })).status).toBe(400);
  });
});
