/**
 * The WALLET's verifier identity (wallet/src/verifier/verifier-identity.ts, unchanged) against the REAL backend over
 * HTTP: platform key, signed metadata, a signed request object, re-verification and rotation (Decision 039).
 *
 * OPTIONAL like wallet-receive.test.ts: skipped with a message without the wallet's dependencies.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { createKeyStore, type KeyStore } from '../src/keys/key-store.js';
import { createRequestObjectSigner } from '../src/services/request-object.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import { createVerifierMetadataService } from '../src/services/verifier-metadata.service.js';
import { setVerification } from '../src/services/verifier-profile.service.js';
import { authedTestApp, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger, testConfig } from './helpers.js';
import { WALLET_NOT_INSTALLED, walletInstalled } from './wallet-installed.js';

vi.mock('../../wallet/src/config/app-info.ts', () => ({ privateHttpOffersAllowed: () => true }));

interface Identity {
  displayName: string;
  displayNameSi: string | null;
  host: string | null;
  isVerified: boolean;
  keys: { kid: string }[];
}
type Result = { ok: true; identity: Identity } | { ok: false; problem: string };
interface Wallet {
  fetchVerifierIdentity(id: string): Promise<Result>;
  verifyRequestObject(
    token: string,
    identity: Identity,
  ): { ok: boolean; problem?: string; payload?: Record<string, unknown> };
}

const title = walletInstalled
  ? "the wallet's verifier identity against the real backend"
  : WALLET_NOT_INSTALLED;
describe.skipIf(!walletInstalled)(title, () => {
  let server: Server;
  let origin: string;
  let keysDir: string;
  let t: AuthedTestApp;
  let store: KeyStore;
  let wallet: Wallet;
  let keys: ReturnType<typeof createVerifierKeysService>;
  const PASSPHRASE = 'wallet-verifier-passphrase';
  const idOf = (organisation: string) => `${origin}/api/v1/verifiers/${organisation}`;
  const identity = async (organisation = 'agency-a') => {
    const result = await wallet.fetchVerifierIdentity(idOf(organisation));
    if (!result.ok) throw new Error(result.problem);
    return result.identity;
  };
  const sign = (organisation: string) =>
    createRequestObjectSigner(t.database.db, {
      keyStore: store,
      metadata: createVerifierMetadataService(t.database.db, {
        keys,
        keyStore: store,
        publicBaseUrl: origin,
        now: () => new Date(),
      }),
      publicBaseUrl: origin,
      now: () => new Date(),
    }).signRequestObject(
      organisation,
      { response_type: 'vp_token', response_uri: `${origin}/answer`, nonce: 'n-1' },
      new Date(Date.now() + 300_000),
    );

  beforeAll(async () => {
    keysDir = await mkdtemp(join(tmpdir(), 'univault-wallet-verifier-'));
    t = await authedTestApp();
    store = createKeyStore({ db: t.database.db, source: 'file', keysDir, passphrase: PASSPHRASE });
    keys = createVerifierKeysService(t.database.db, { keyStore: store });
    for (const id of await keys.verifiersWithoutActiveKey()) await keys.generateForVerifier(id);
    await keys.generateForPlatform();
    server = createServer((req, res) => app(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const app: Express = createApp(
      testConfig({
        JWT_SECRET: 'test-jwt-secret-that-is-long-enough-123456',
        PUBLIC_BASE_URL: origin,
      }),
      captureLogger().logger,
      { database: t.database, keyStore: store },
    );
    process.env.EXPO_PUBLIC_API_BASE_URL = `${origin}/api/v1`;
    const path = fileURLToPath(
      new URL('../../wallet/src/verifier/verifier-identity.ts', import.meta.url),
    ).replaceAll('\\', '/');
    wallet = (await import(/* @vite-ignore */ path)) as Wallet;
  });
  afterAll(async () => {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    await new Promise((resolve) => server.close(resolve));
    await t.database.close();
    await rm(keysDir, { recursive: true, force: true });
  });

  it('a verified verifier: its names, host and key', async () => {
    const found = await identity();
    expect(found).toMatchObject({
      displayName: 'Lanka Talent Bridge (Demo)',
      displayNameSi: expect.stringMatching(/[඀-෿]/),
      host: 'lanka-talent-bridge.example',
      isVerified: true,
    });
    expect(found.keys).toHaveLength(1);
  });

  it('takes the verification away as soon as the operator does', async () => {
    const decide = (to: 'verified' | 'unverified') =>
      setVerification(t.database.db, { organisationId: 'agency-a', to, operator: 'test' });
    await decide('unverified');
    expect((await identity()).isVerified).toBe(false);
    await decide('verified');
    expect((await identity()).isVerified).toBe(true);
  });

  it('a request of the verifier is accepted, another verifier’s is not', async () => {
    const agency = await identity();
    const accepted = wallet.verifyRequestObject(await sign('agency-a'), agency);
    expect(accepted).toMatchObject({
      ok: true,
      payload: { client_id: `verifier_attestation:${idOf('agency-a')}`, nonce: 'n-1' },
    });
    expect(wallet.verifyRequestObject(await sign('phone-shop-a'), agency)).toEqual({
      ok: false,
      problem: 'not-signed-by-verifier',
    });
  });

  it('after a rotation of either key: the new one counts, a request of the old one does not', async () => {
    const before = await sign('agency-a');
    await keys.generateForVerifier('agency-a');
    await keys.generateForPlatform();
    const found = await identity();
    expect(wallet.verifyRequestObject(before, found).ok).toBe(false);
    expect(wallet.verifyRequestObject(await sign('agency-a'), found).ok).toBe(true);
  });

  it('an organisation that only issues, and one that does not exist, are no verifiers', async () => {
    for (const id of ['employer-a', 'nobody-x'])
      expect(await wallet.fetchVerifierIdentity(idOf(id))).toEqual({
        ok: false,
        problem: 'unknown-verifier',
      });
  });
});
