/**
 * The WALLET's receive flow (wallet/src/offers/receive-flow.ts, unchanged: metadata, key, proof,
 * verification) against the REAL backend over HTTP. Only what needs a phone is replaced: the secure store
 * (a Map), the random source (Node's), the build flags and the vault's storage (a list).
 * The wallet files are loaded by a computed path, so that the backend's TypeScript settings do not apply.
 *
 * OPTIONAL: the backend suite does not depend on wallet/. Without the wallet's dependencies every test here
 * is skipped, with a message.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifySdJwt, type IssuerPublicJwk } from '@univault/crypto-core/node';
import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { credentialRecords, holders, issuanceAccessTokens } from '../src/db/schema.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { WALLET_NOT_INSTALLED, walletInstalled } from './wallet-installed.js';

const mocks = vi.hoisted(() => ({
  store: new Map<string, string>(),
  saved: [] as { record: Record<string, unknown>; status: unknown }[],
}));
vi.mock('../../wallet/node_modules/expo-secure-store/build/SecureStore.js', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (key: string) => mocks.store.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mocks.store.set(key, value),
  deleteItemAsync: async (key: string) => void mocks.store.delete(key),
}));
vi.mock('../../wallet/src/lib/crypto-setup.ts', async () => {
  const { randomBytes } = await import('node:crypto');
  return { secureRandomBytes: (length: number) => new Uint8Array(randomBytes(length)) };
});
vi.mock('../../wallet/src/config/app-info.ts', () => ({
  privateHttpOffersAllowed: () => true,
  // the wallet's own header (Decision 063), as an Android phone sends it
  walletHeader: () => ({ 'UniVault-Wallet': 'android/1.0.0' }),
}));
vi.mock('../../wallet/src/security/secure-items.ts', () => ({
  SECURE_STORE_OPTIONS: {},
  SECURE_STORE_PREFIX: 'univault.',
  readSecureItem: async (key: string) => ({ state: 'ok', value: mocks.store.get(key) ?? null }),
}));
vi.mock('../../wallet/src/vault/vault.ts', () => ({
  put: async (record: Record<string, unknown>, status: unknown) => {
    mocks.saved.push({ record, status });
    return 'vault-id';
  },
}));

interface Flow {
  startReceiving(offer: unknown): void;
  acceptOffer(): void;
  endReceiving(): void;
  getReceiveState(): {
    step: string;
    reason?: string;
    plan?: Record<string, unknown>;
    received?: { disclosed: { name: string }[] };
  };
}
interface Parser {
  parseOffer(
    raw: string,
    options: { allowPrivateHttp: boolean },
  ): Promise<{ ok: boolean; offer: { preAuthorizedCode: string } }>;
}
interface StatusClient {
  fetchStatuses(
    issuer: string,
    ids: string[],
  ): Promise<{ serverTime: string; statuses: { credentialId: string; status: string }[] }>;
}
interface Keys {
  listKeys(): Promise<{ kid: string; publicJwk: Record<string, string> }[]>;
}
const wallet = <T>(file: string): Promise<T> => {
  const path = fileURLToPath(new URL(`../../wallet/src/${file}`, import.meta.url)).replaceAll(
    '\\',
    '/',
  );
  return import(/* @vite-ignore */ path) as Promise<T>;
};

let server: Server;
let origin: string;
let keysDir: string;
let t: AuthedTestApp;
let flow: Flow;
let parser: Parser;
let keys: Keys;
let app: Express | null = null;
const tokens: Record<string, string> = {};

async function api(method: string, path: string, token: string, body?: object) {
  const res = await fetch(`${origin}/api/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: (await res.json()) as Record<string, never> };
}

async function revokeOpen(issuerId: string) {
  const list = await api('GET', '/credentials?limit=100', tokens[issuerId]!);
  const open = (list.body.credentials as unknown as { id: string; status: string }[]).filter(
    ({ status }) => status === 'valid' || status === 'pending',
  );
  for (const { id } of open) {
    await api('POST', `/credentials/${id}/revoke`, tokens[issuerId]!, {
      reason: 'issued_in_error',
    });
  }
}

/** Staff side: a pending credential for a seeded holder and its QR text, read by the wallet's parser. */
async function scannedOffer(issuerId: string) {
  const token = tokens[issuerId]!;
  await revokeOpen(issuerId); // one active credential per holder and type
  const [holder] = await t.database.db.select().from(holders).where(eq(holders.issuerId, issuerId));
  const credential = await api('POST', '/credentials', token, {
    holderId: holder!.id,
  });
  expect(credential.status).toBe(201);
  const credentialId = String(credential.body.id);
  const offer = await api('POST', '/credential-offers', token, { credentialId });
  const parsed = await parser.parseOffer(String(offer.body.qrContent), { allowPrivateHttp: true });
  expect(parsed.ok).toBe(true);
  return { credentialId, offerId: String(offer.body.offerId), offer: parsed.offer };
}
async function until(...steps: string[]) {
  await vi.waitFor(() => expect(steps).toContain(flow.getReceiveState().step), { timeout: 15_000 });
  return flow.getReceiveState();
}
async function receive(offer: unknown) {
  flow.startReceiving(offer);
  expect(await until('review', 'error')).toMatchObject({ step: 'review' });
  flow.acceptOffer();
  return until('success', 'error');
}

const title = walletInstalled
  ? "the wallet's receive flow against the real backend"
  : WALLET_NOT_INSTALLED;
describe.skipIf(!walletInstalled)(title, () => {
  beforeAll(async () => {
    server = createServer((req, res) => void app!(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    keysDir = await mkdtemp(join(tmpdir(), 'univault-wallet-receive-'));
    t = await authedTestApp({
      ISSUER_KEYS_DIR: keysDir,
      ISSUER_KEY_PASSPHRASE: 'test-key-passphrase-123',
      PUBLIC_BASE_URL: origin,
    });
    app = t.app;
    for (const [issuerId, admin] of [
      ['employer-a', STAFF.employerAdmin],
      ['bank-a', STAFF.bankAdmin],
    ] as const) {
      tokens[issuerId] = await t.tokenFor(admin);
      expect((await api('POST', `/issuers/${issuerId}/keys`, tokens[issuerId])).status).toBe(201);
    }
    flow = await wallet<Flow>('offers/receive-flow.ts');
    parser = await wallet<Parser>('offers/parse-offer.ts');
    keys = await wallet<Keys>('security/keys.ts');
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await t.database.close();
    await rm(keysDir, { recursive: true, force: true });
  });
  beforeEach(() => {
    flow.endReceiving();
    mocks.store.clear();
    mocks.saved.length = 0;
  });

  it.each([
    ['employer-a', 'EmploymentCredential'],
    ['bank-a', 'KYCCredential'],
  ])(
    '%s: offer → review → credential, verified and bound to the wallet',
    async (issuerId, type) => {
      const { offer, offerId, credentialId } = await scannedOffer(issuerId);
      const done = await receive(offer);
      expect(done).toMatchObject({ step: 'success', plan: { type } });

      expect(mocks.saved).toHaveLength(1);
      const { record, status } = mocks.saved[0]!;
      expect(status).toMatchObject({ value: 'valid' });
      expect(record).toMatchObject({
        credentialId,
        credentialType: type,
        issuer: { id: `${origin}/api/v1/issuers/${issuerId}` },
      });
      // the only key is the one in cnf, and OpenSSL agrees with the wallet about the signature
      const [key, ...others] = await keys.listKeys();
      expect(others).toEqual([]);
      expect(record.holderKid).toBe(key!.kid);
      const jwks = await api('GET', `/issuers/${issuerId}/keys`, '');
      const published = jwks.body.keys as unknown as IssuerPublicJwk[];
      const verified = await verifySdJwt(String(record.sdJwt), published[0]!);
      expect(verified.errors).toEqual([]);
      const { kty, crv, x, y } = key!.publicJwk;
      expect(verified.claims?.cnf).toEqual({ jwk: { kty, crv, x, y } });

      const [row] = await t.database.db
        .select()
        .from(credentialRecords)
        .where(eq(credentialRecords.id, credentialId));
      expect(row).toMatchObject({ status: 'valid', holderKeyThumbprint: key!.kid });
      // one key for everything: the token was DPoP-bound to it (Decision 031)
      const [token] = await t.database.db
        .select()
        .from(issuanceAccessTokens)
        .where(eq(issuanceAccessTokens.offerId, offerId));
      expect(token!.dpopJkt).toBe(key!.kid);
      const seen = await api('GET', `/credential-offers/${offerId}`, tokens[issuerId]!);
      expect(seen.body.status).toBe('redeemed');
    },
  );

  it('the same code again: used, no key, nothing saved', async () => {
    const { offer } = await scannedOffer('employer-a');
    const again = { ...offer };
    await receive(offer);
    mocks.store.clear();
    mocks.saved.length = 0;
    expect(await receive(again)).toMatchObject({ step: 'error', reason: 'used' });
    expect(mocks.saved).toEqual([]);
    expect(await keys.listKeys()).toEqual([]);
  });

  it('cancelled between review and Accept: used', async () => {
    const { offer, offerId } = await scannedOffer('employer-a');
    flow.startReceiving(offer);
    await until('review');
    await api('POST', `/credential-offers/${offerId}/cancel`, tokens['employer-a']!);
    flow.acceptOffer();
    expect(await until('success', 'error')).toMatchObject({ reason: 'used' });
    expect(await keys.listKeys()).toEqual([]);
  });

  it('the credential response is lost: the wallet asks again and stores the one credential', async () => {
    const { offer, offerId, credentialId } = await scannedOffer('employer-a');
    let lost = 0;
    // the backend does everything; only its answer to the first credential request never arrives
    app = ((req: IncomingMessage, res: ServerResponse) => {
      if (req.url!.endsWith('/credential') && lost === 0) {
        lost += 1;
        res.end = (() => res.destroy()) as never;
      }
      return t.app(req as never, res as never) as unknown;
    }) as unknown as Express;
    try {
      expect(await receive(offer)).toMatchObject({ step: 'success' });
    } finally {
      app = t.app;
    }
    expect(lost).toBe(1);
    expect(mocks.saved).toHaveLength(1);
    const [key, ...others] = await keys.listKeys();
    expect(others).toEqual([]);
    expect(mocks.saved[0]!.record).toMatchObject({ credentialId, holderKid: key!.kid });
    const events = await api('GET', `/credentials/${credentialId}/events`, tokens['employer-a']!);
    const history = events.body.events as unknown as { toStatus: string; reason: string | null }[];
    expect(history.map(({ toStatus, reason }) => [toStatus, reason])).toEqual([
      ['pending', null],
      ['valid', null],
      ['valid', 'redelivered'],
    ]);
    const [token] = await t.database.db
      .select()
      .from(issuanceAccessTokens)
      .where(eq(issuanceAccessTokens.offerId, offerId));
    expect(token).toMatchObject({ deliveries: 2, dpopJkt: key!.kid });
  });

  it('status client: asks the real issuer and believes only its signed answer', async () => {
    const { fetchStatuses } = await wallet<StatusClient>('status/status-client.ts');
    const issuer = `${origin}/api/v1/issuers/employer-a`;
    const { offer, credentialId } = await scannedOffer('employer-a');
    const unknown = '00000000-0000-4000-8000-000000000000';
    const ask = async () => (await fetchStatuses(issuer, [credentialId, unknown])).statuses;
    const is = (status: string) => [
      { credentialId, status },
      { credentialId: unknown, status: 'unknown' },
    ];
    expect(await ask()).toEqual(is('unknown')); // still pending
    await receive(offer);
    expect(await ask()).toEqual(is('valid'));
    await revokeOpen('employer-a');
    expect(await ask()).toEqual(is('revoked'));
    const many = await fetchStatuses(
      issuer,
      Array.from({ length: 51 }, () => randomUUID()),
    );
    expect(many.statuses).toHaveLength(51);
    expect(Math.abs(Date.parse(many.serverTime) - Date.now())).toBeLessThan(60_000);

    // somebody on the way turns "revoked" into "valid"
    app = ((req: IncomingMessage, res: ServerResponse) => {
      if (req.url!.endsWith('/status')) {
        const end = res.end.bind(res) as (text: string) => void;
        res.end = ((body: Buffer) => {
          const [head, payload, signature] = body.toString().split('.');
          const text = Buffer.from(payload!, 'base64url').toString().replace('revoked', 'valid');
          const changed = `${head}.${Buffer.from(text).toString('base64url')}.${signature}`;
          res.setHeader('Content-Length', changed.length);
          end(changed);
        }) as never;
      }
      return t.app(req as never, res as never) as unknown;
    }) as unknown as Express;
    try {
      await expect(ask()).rejects.toMatchObject({ problem: 'bad-signature' });
    } finally {
      app = t.app;
    }
    // ... or repeats an answer of the same issuer that was right earlier; or sends a credential instead
    const right = await fetch(`${issuer}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonce: 'A'.repeat(22), credentialIds: [credentialId, unknown] }),
    });
    const credential = String(mocks.saved[0]!.record.sdJwt);
    for (const [text, problem] of [
      [await right.text(), 'wrong-nonce'],
      [credential.split('~')[0]!, 'malformed'],
      [credential, 'malformed'],
    ] as const) {
      app = ((req: IncomingMessage, res: ServerResponse) => {
        if (!req.url!.endsWith('/status')) return t.app(req as never, res as never) as unknown;
        return res.setHeader('Content-Type', 'application/jwt').end(text);
      }) as unknown as Express;
      try {
        await expect(ask()).rejects.toMatchObject({ problem });
      } finally {
        app = t.app;
      }
    }
    expect(await ask()).toEqual(is('revoked'));
    await expect(
      fetchStatuses(`${origin}/api/v1/issuers/nobody-here`, [unknown]),
    ).rejects.toMatchObject({ problem: 'network' });
  });

  it('a real status answer presented as the credential is refused, and nothing is kept', async () => {
    const { offer } = await scannedOffer('employer-a');
    const answer = await fetch(`${origin}/api/v1/issuers/employer-a/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nonce: 'A'.repeat(22),
        credentialIds: ['00000000-0000-4000-8000-000000000000'],
      }),
    });
    const body = JSON.stringify({ credentials: [{ credential: `${await answer.text()}~` }] });
    app = ((req: IncomingMessage, res: ServerResponse) => {
      if (!req.url!.endsWith('/credential')) return t.app(req as never, res as never) as unknown;
      return res.setHeader('Content-Type', 'application/json').end(body);
    }) as unknown as Express;
    try {
      expect(await receive(offer)).toMatchObject({ step: 'error', reason: 'unverified' });
    } finally {
      app = t.app;
    }
    expect(mocks.saved).toEqual([]);
    expect(await keys.listKeys()).toEqual([]);
  });

  it('the backend cannot be reached', async () => {
    app = ((_req: unknown, res: { destroy: () => void }) => res.destroy()) as unknown as Express;
    try {
      flow.startReceiving({
        credentialIssuer: `${origin}/api/v1/issuers/employer-a`,
        issuerHost: 'x',
        configurationIds: ['EmploymentCredential'],
        preAuthorizedCode: 'A'.repeat(43),
      });
      expect(await until('review', 'error')).toMatchObject({ reason: 'network' });
    } finally {
      app = t.app;
    }
  });
});
