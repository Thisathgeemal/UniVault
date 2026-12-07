/**
 * The WALLET's verifier code (wallet/src/verifier, unchanged) against the REAL backend over HTTP: platform key, signed
 * metadata, a signed request object, re-verification and rotation (Decision 039); a verification session started by
 * staff, scanned, fetched, verified and read (Decision 041); the wallet's sharing (src/verifier/share.ts: its claim choice, its
 * presentation and KB-JWT signed by its own key manager, its sending) checked by the backend's verifyPresentationForSession() (Decision 043).
 *
 * OPTIONAL like wallet-receive.test.ts: skipped with a message without the wallet's dependencies.
 */
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findTemplate } from '@univault/claims-validation/templates';
import { decodeSdJwt } from '@univault/crypto-core';
import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { verificationSessions } from '../src/db/schema.js';
import { createKeyStore, type KeyStore } from '../src/keys/key-store.js';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import { createCredentialsService } from '../src/services/credentials.service.js';
import { createRequestObjectSigner } from '../src/services/request-object.js';
import { createVerifierKeysService } from '../src/services/verifier-keys.service.js';
import { createVerifierMetadataService } from '../src/services/verifier-metadata.service.js';
import { setVerification } from '../src/services/verifier-profile.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger, testConfig } from './helpers.js';
import { WALLET_NOT_INSTALLED, walletInstalled } from './wallet-installed.js';

vi.mock('../../wallet/src/config/app-info.ts', () => ({
  privateHttpOffersAllowed: () => true,
  // the wallet's own header (Decision 063), as an Android phone sends it
  walletHeader: () => ({ 'UniVault-Wallet': 'android/1.0.0' }),
}));
// Only what needs a phone is replaced (as in wallet-receive.test.ts): the secure store and its randomness
const secureStore = vi.hoisted(() => new Map<string, string>());
vi.mock('../../wallet/node_modules/expo-secure-store/build/SecureStore.js', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (key: string) => secureStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void secureStore.set(key, value),
  deleteItemAsync: async (key: string) => void secureStore.delete(key),
}));
vi.mock('../../wallet/src/lib/crypto-setup.ts', async () => {
  const { randomBytes } = await import('node:crypto');
  return { secureRandomBytes: (length: number) => new Uint8Array(randomBytes(length)) };
});
vi.mock('../../wallet/src/security/secure-items.ts', () => ({
  SECURE_STORE_OPTIONS: {},
  SECURE_STORE_PREFIX: 'univault.',
  readSecureItem: async (key: string) => ({ state: 'ok', value: secureStore.get(key) ?? null }),
}));

interface WalletKeys {
  createKey(purpose: 'credential'): Promise<{ kid: string }>;
  getPublicJwk(kid: string): Promise<object>;
}
/** The wallet's AuthProof (Decision 048): made here as authenticateForShare() makes it after the holder's check. */
interface WalletAuthProof {
  mintAuthProof(input: { nonce: string; signatures: number; now: number }): object;
}
interface WalletShare {
  claimsToShare(
    query: unknown,
    credential: { disclosed: ReadonlySet<string>; visible: ReadonlySet<string> },
    chosen?: ReadonlySet<string>,
  ): string[] | null;
  buildPresentation(input: {
    sdJwt: string;
    holderKid: string;
    claimNames: readonly string[];
    clientId: string;
    nonce: string;
    proof: object;
  }): Promise<string>;
  vpTokenOf(presentations: ReadonlyMap<string, string>): string;
  sendPresentation(
    request: { responseUri: string; state: string | null },
    vpToken: string,
  ): Promise<string>;
}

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

interface RequestLink {
  clientId: string;
  requestUri: string;
}
interface WalletRequest {
  parseRequestLink(
    raw: string,
    options: { allowPrivateHttp: boolean },
  ): { ok: true; link: RequestLink } | { ok: false; reason: string };
  loadVerificationRequest(link: RequestLink): Promise<
    | {
        ok: true;
        request: {
          identity: Identity;
          queries: {
            id: string;
            claims: { name: string; required: boolean }[];
            vcts: string[];
            sets: readonly (readonly string[])[];
          }[];
          clientId: string;
          nonce: string;
          state: string;
          responseUri: string;
          endsAt: number;
        };
      }
    | { ok: false; problem: string; check: string }
  >;
  sendDecline(request: { responseUri: string; state: string | null }): Promise<boolean>;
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
  let walletRequest: WalletRequest;
  let walletKeys: WalletKeys;
  let walletShare: WalletShare;
  let walletAuth: WalletAuthProof;
  let app: Express;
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
    store = createKeyStore({
      db: t.database.db,
      source: 'file',
      keysDir,
      passphrase: PASSPHRASE,
      createDataKeys: true,
    });
    keys = createVerifierKeysService(t.database.db, { keyStore: store });
    for (const id of await keys.verifiersWithoutActiveKey()) await keys.generateForVerifier(id);
    await keys.generateForPlatform();
    server = createServer((req, res) => app(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    app = createApp(
      testConfig({
        JWT_SECRET: 'test-jwt-secret-that-is-long-enough-123456',
        PUBLIC_BASE_URL: origin,
      }),
      captureLogger().logger,
      { database: t.database, keyStore: store },
    );
    process.env.EXPO_PUBLIC_API_BASE_URL = `${origin}/api/v1`;
    const load = (file: string, folder = 'verifier'): Promise<unknown> => {
      const path = fileURLToPath(
        new URL(`../../wallet/src/${folder}/${file}.ts`, import.meta.url),
      ).replaceAll('\\', '/');
      return import(/* @vite-ignore */ path);
    };
    walletKeys = (await load('keys', 'security')) as WalletKeys;
    walletShare = (await load('share')) as WalletShare;
    walletAuth = (await load('auth-proof', 'security')) as WalletAuthProof;
    wallet = (await load('verifier-identity')) as Wallet;
    walletRequest = {
      ...((await load('parse-request')) as Pick<WalletRequest, 'parseRequestLink'>),
      ...((await load('verification-request')) as Pick<
        WalletRequest,
        'loadVerificationRequest' | 'sendDecline'
      >),
    };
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

  // --- verification sessions (Decision 041) ---------------------------------------------------
  const startSession = async (email: string, templateId: string) => {
    const token = await t.tokenFor(email, 'verifier');
    const res = await request(app)
      .post('/api/v1/verifier/sessions')
      .set('Authorization', `Bearer ${token}`)
      .send({ templateId });
    expect(res.status).toBe(201);
    return { token, ...(res.body as { sessionId: string; qrContent: string }) };
  };
  const scan = (qrContent: string) => {
    const result = walletRequest.parseRequestLink(qrContent, { allowPrivateHttp: true });
    if (!result.ok) throw new Error(result.reason);
    return result.link;
  };

  it.each([
    [STAFF.agencyOfficer, 'employment-verification', 'Lanka Talent Bridge (Demo)'],
    [STAFF.shopOfficer, 'age-verification', 'Ceylon Mobile House (Demo)'],
    [STAFF.bankVerifierOfficer, 'kyc-verification', 'UniVault Demo Bank'],
  ])('%s starts %s: the wallet scans, fetches and verifies it', async (email, id, name) => {
    const { qrContent, sessionId } = await startSession(email, id);
    const started = Date.now();
    const result = await walletRequest.loadVerificationRequest(scan(qrContent));
    if (!result.ok) throw new Error(result.problem);
    const { identity: who, queries, nonce, state, responseUri, endsAt } = result.request;
    expect(who).toMatchObject({ displayName: name, isVerified: true });
    const template = findTemplate(id)!;
    expect(queries).toHaveLength(1);
    expect(queries[0]!.vcts).toEqual([...template.credentialTypes]);
    expect(queries[0]!.claims).toEqual(
      template.attributes.map(({ path, required }) => ({ name: path[0], required })),
    );
    const [row] = await t.database.db
      .select()
      .from(verificationSessions)
      .where(eq(verificationSessions.id, sessionId));
    expect(row).toMatchObject({
      status: 'request_retrieved',
      nonceHash: hashBase64Url(nonce),
      state,
    });
    expect(responseUri.startsWith(`${origin}/api/v1/verifications/`)).toBe(true);
    // 5 minutes, by the phone's own clock
    expect(endsAt - started).toBeGreaterThan(290_000);
    expect(endsAt - started).toBeLessThan(310_000);
  });

  it('Decline: the wallet tells the verifier access_denied and the session is declined; a second time is refused', async () => {
    const { qrContent, sessionId, token } = await startSession(
      STAFF.agencyOfficer,
      'employment-verification',
    );
    const result = await walletRequest.loadVerificationRequest(scan(qrContent));
    if (!result.ok) throw new Error(result.problem);
    expect(await walletRequest.sendDecline(result.request)).toBe(true);
    const status = await request(app)
      .get(`/api/v1/verifier/sessions/${sessionId}/status`)
      .set('Authorization', `Bearer ${token}`);
    expect(status.body).toMatchObject({
      state: 'declined',
      outcome: { result: 'declined', reasonCode: 'access_denied' },
    });
    expect(await walletRequest.sendDecline(result.request)).toBe(false);
  });

  it("Share: the wallet's presentation passes the backend's verifyPresentationForSession(): verified, the template's claims only; a second send is refused", async () => {
    // A credential of the employer, bound to a key of the wallet's own key manager (as a redemption makes it)
    const admin = await t.tokenFor(STAFF.employerAdmin);
    const officer = await t.tokenFor(STAFF.employerOfficer);
    expect(
      (
        await request(app)
          .post('/api/v1/issuers/employer-a/keys')
          .set('Authorization', `Bearer ${admin}`)
      ).status,
    ).toBe(201);
    const employee = (
      JSON.parse(
        readFileSync(new URL('./fixtures/seed-data/employees.json', import.meta.url), 'utf8'),
      ) as { records: { claims: Record<string, unknown> }[] }
    ).records[0]!.claims;
    const holder = await request(app)
      .post('/api/v1/holders')
      .set('Authorization', `Bearer ${officer}`)
      .send({ claims: { ...employee, employee_id: 'WSHARE-00001' } });
    const pending = await request(app)
      .post('/api/v1/credentials')
      .set('Authorization', `Bearer ${officer}`)
      .send({ holderId: holder.body.id });
    expect(pending.status).toBe(201);
    const { kid } = await walletKeys.createKey('credential');
    const signer = createCredentialsService(t.database.db, loadCredentialSchemas(), {
      keyStore: store,
      publicBaseUrl: origin,
      now: () => new Date(),
    });
    const { sdJwt } = await signer.signCredential(
      pending.body.id,
      await walletKeys.getPublicJwk(kid),
    );

    // The wallet: scan, check, choose the claims, build, send
    const { qrContent, sessionId, token } = await startSession(
      STAFF.agencyOfficer,
      'employment-verification',
    );
    const loaded = await walletRequest.loadVerificationRequest(scan(qrContent));
    if (!loaded.ok) throw new Error(loaded.problem);
    const [query] = loaded.request.queries;
    const decoded = await decodeSdJwt(sdJwt);
    const names = walletShare.claimsToShare(query, {
      disclosed: new Set(decoded.disclosures.map(({ name }) => name)),
      visible: new Set(Object.keys(decoded.payload)),
    });
    expect(names).toEqual(['full_name', 'employee_id', 'designation']);
    const presentation = await walletShare.buildPresentation({
      sdJwt,
      holderKid: kid,
      claimNames: names!,
      clientId: loaded.request.clientId,
      nonce: loaded.request.nonce,
      proof: walletAuth.mintAuthProof({
        nonce: loaded.request.nonce,
        signatures: 1,
        now: Date.now(),
      }),
    });
    const vpToken = walletShare.vpTokenOf(new Map([[query!.id, presentation]]));
    // the verifier tells the holder its outcome, never why (Decision 049)
    expect(await walletShare.sendPresentation(loaded.request, vpToken)).toBe('accepted');

    const status = await request(app)
      .get(`/api/v1/verifier/sessions/${sessionId}/status`)
      .set('Authorization', `Bearer ${token}`);
    expect(status.body).toMatchObject({
      state: 'verified',
      outcome: { result: 'verified', reasonCode: null },
    });
    const result = await request(app)
      .get(`/api/v1/verifier/sessions/${sessionId}/result`)
      .set('Authorization', `Bearer ${token}`);
    expect(result.body.outcome).toBe('accepted');
    expect(result.body.checks.map((c: { status: string }) => c.status)).toEqual(
      Array(5).fill('passed'),
    );
    // JSONB keeps its own key order
    expect(Object.keys(result.body.disclosedClaims).sort()).toEqual([...names!].sort());
    // never twice: the verifier refuses a second answer, and the wallet does not call that shared
    expect(await walletShare.sendPresentation(loaded.request, vpToken)).toBe('refused');
  });

  it('Share of a credential the issuer revoked: delivered, and the wallet is told "rejected" (no reason); the verifier sees credential_revoked', async () => {
    const admin = await t.tokenFor(STAFF.employerAdmin);
    const officer = await t.tokenFor(STAFF.employerOfficer);
    await request(app)
      .post('/api/v1/issuers/employer-a/keys')
      .set('Authorization', `Bearer ${admin}`);
    const employee = (
      JSON.parse(
        readFileSync(new URL('./fixtures/seed-data/employees.json', import.meta.url), 'utf8'),
      ) as { records: { claims: Record<string, unknown> }[] }
    ).records[1]!.claims;
    const holder = await request(app)
      .post('/api/v1/holders')
      .set('Authorization', `Bearer ${officer}`)
      .send({ claims: { ...employee, employee_id: 'WSHARE-REVOKED-1' } });
    const pending = await request(app)
      .post('/api/v1/credentials')
      .set('Authorization', `Bearer ${officer}`)
      .send({ holderId: holder.body.id });
    expect(pending.status).toBe(201);
    const { kid } = await walletKeys.createKey('credential');
    const signer = createCredentialsService(t.database.db, loadCredentialSchemas(), {
      keyStore: store,
      publicBaseUrl: origin,
      now: () => new Date(),
    });
    const { sdJwt } = await signer.signCredential(
      pending.body.id,
      await walletKeys.getPublicJwk(kid),
    );
    const revoked = await request(app)
      .post(`/api/v1/credentials/${pending.body.id}/revoke`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ reason: 'employment_ended' });
    expect(revoked.status).toBe(200);

    const { qrContent, sessionId, token } = await startSession(
      STAFF.agencyOfficer,
      'employment-verification',
    );
    const loaded = await walletRequest.loadVerificationRequest(scan(qrContent));
    if (!loaded.ok) throw new Error(loaded.problem);
    const [query] = loaded.request.queries;
    const decoded = await decodeSdJwt(sdJwt);
    const names = walletShare.claimsToShare(query, {
      disclosed: new Set(decoded.disclosures.map(({ name }) => name)),
      visible: new Set(Object.keys(decoded.payload)),
    })!;
    const presentation = await walletShare.buildPresentation({
      sdJwt,
      holderKid: kid,
      claimNames: names,
      clientId: loaded.request.clientId,
      nonce: loaded.request.nonce,
      proof: walletAuth.mintAuthProof({
        nonce: loaded.request.nonce,
        signatures: 1,
        now: Date.now(),
      }),
    });
    expect(
      await walletShare.sendPresentation(
        loaded.request,
        walletShare.vpTokenOf(new Map([[query!.id, presentation]])),
      ),
    ).toBe('rejected');
    const status = await request(app)
      .get(`/api/v1/verifier/sessions/${sessionId}/status`)
      .set('Authorization', `Bearer ${token}`);
    expect(status.body).toMatchObject({
      state: 'rejected',
      outcome: { result: 'rejected', reasonCode: 'credential_revoked' },
    });
  });

  it('KYC v2 (Decision 047): the wallet reads both claim sets; the backend verifies an answer with the nationality and one without', async () => {
    const admin = await t.tokenFor(STAFF.bankAdmin);
    const officer = await t.tokenFor(STAFF.bankOfficer);
    expect(
      (
        await request(app)
          .post('/api/v1/issuers/bank-a/keys')
          .set('Authorization', `Bearer ${admin}`)
      ).status,
    ).toBe(201);
    const customer = (
      JSON.parse(
        readFileSync(new URL('./fixtures/seed-data/customers.json', import.meta.url), 'utf8'),
      ) as { records: { claims: Record<string, unknown> }[] }
    ).records[0]!.claims;
    const holder = await request(app)
      .post('/api/v1/holders')
      .set('Authorization', `Bearer ${officer}`)
      .send({ externalRef: 'WSHARE-CUST-0001', claims: customer });
    expect(holder.status).toBe(201);
    const pending = await request(app)
      .post('/api/v1/credentials')
      .set('Authorization', `Bearer ${officer}`)
      .send({ holderId: holder.body.id });
    expect(pending.status).toBe(201);
    const { kid } = await walletKeys.createKey('credential');
    const signer = createCredentialsService(t.database.db, loadCredentialSchemas(), {
      keyStore: store,
      publicBaseUrl: origin,
      now: () => new Date(),
    });
    const { sdJwt } = await signer.signCredential(
      pending.body.id,
      await walletKeys.getPublicJwk(kid),
    );
    const decoded = await decodeSdJwt(sdJwt);
    const required = [
      'full_name',
      'id_document_type',
      'id_document_number',
      'date_of_birth',
      'permanent_address',
    ];

    /** As the consent screen: the holder's switches (`chosen`), off by default (Decision 047). */
    const answer = async (chosen?: string[]) => {
      const { qrContent, sessionId, token } = await startSession(
        STAFF.bankVerifierOfficer,
        'kyc-verification',
      );
      const loaded = await walletRequest.loadVerificationRequest(scan(qrContent));
      if (!loaded.ok) throw new Error(loaded.problem);
      const [query] = loaded.request.queries;
      expect(query!.sets.map((set) => [...set].sort())).toEqual([
        [...required, 'nationality'].sort(),
        [...required].sort(),
      ]);
      const names = walletShare.claimsToShare(
        query!,
        {
          disclosed: new Set(decoded.disclosures.map(({ name }) => name)),
          visible: new Set(Object.keys(decoded.payload)),
        },
        chosen ? new Set(chosen) : undefined,
      )!;
      const presentation = await walletShare.buildPresentation({
        sdJwt,
        holderKid: kid,
        claimNames: names,
        clientId: loaded.request.clientId,
        nonce: loaded.request.nonce,
        proof: walletAuth.mintAuthProof({
          nonce: loaded.request.nonce,
          signatures: 1,
          now: Date.now(),
        }),
      });
      expect(
        await walletShare.sendPresentation(
          loaded.request,
          walletShare.vpTokenOf(new Map([[query!.id, presentation]])),
        ),
      ).toBe('accepted');
      const result = await request(app)
        .get(`/api/v1/verifier/sessions/${sessionId}/result`)
        .set('Authorization', `Bearer ${token}`);
      expect(result.body).toMatchObject({ outcome: 'accepted', template: { version: 2 } });
      return Object.keys(result.body.disclosedClaims).sort();
    };

    // the default: the optional claim off, the required ones only
    expect(await answer()).toEqual([...required].sort());
    // the holder turned the nationality on
    expect(await answer(['nationality'])).toEqual([...required, 'nationality'].sort());
  });

  it('a cancelled session is gone for the wallet, and so is one fetched too often', async () => {
    const cancelled = await startSession(STAFF.agencyOfficer, 'employment-verification');
    await request(app)
      .post(`/api/v1/verifier/sessions/${cancelled.sessionId}/cancel`)
      .set('Authorization', `Bearer ${cancelled.token}`);
    const gone = { ok: false, problem: 'ended', check: 'request-gone' };
    expect(await walletRequest.loadVerificationRequest(scan(cancelled.qrContent))).toEqual(gone);
    const often = await startSession(STAFF.agencyOfficer, 'employment-verification');
    const link = scan(often.qrContent);
    for (let i = 0; i < 3; i += 1)
      expect((await walletRequest.loadVerificationRequest(link)).ok).toBe(true);
    expect(await walletRequest.loadVerificationRequest(link)).toEqual(gone);
  });

  it('the request of one verifier does not pass under the client_id of another', async () => {
    const link = scan((await startSession(STAFF.shopOfficer, 'age-verification')).qrContent);
    const other = { ...link, clientId: `verifier_attestation:${idOf('bank-a')}` };
    expect(await walletRequest.loadVerificationRequest(other)).toEqual({
      ok: false,
      problem: 'untrusted',
      check: 'attestation-subject',
    });
  });

  it('an organisation that was not verified can ask, and is shown as unverified', async () => {
    const decide = (to: 'verified' | 'unverified') =>
      setVerification(t.database.db, { organisationId: 'agency-a', to, operator: 'test' });
    await decide('unverified');
    const { qrContent } = await startSession(STAFF.agencyOfficer, 'employment-verification');
    const result = await walletRequest.loadVerificationRequest(scan(qrContent));
    if (!result.ok) throw new Error(result.problem);
    expect(result.request.identity.isVerified).toBe(false);
    await decide('verified');
  });

  it('an organisation that only issues, and one that does not exist, are no verifiers', async () => {
    for (const id of ['employer-a', 'nobody-x'])
      expect(await wallet.fetchVerifierIdentity(idOf(id))).toEqual({
        ok: false,
        problem: 'unknown-verifier',
      });
  });
});
