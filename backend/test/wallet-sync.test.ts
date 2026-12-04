/**
 * The WALLET's status synchronisation (wallet/src: the receive flow, the REAL vault, refreshStatuses(), the live
 * channel and the sync, unchanged) against the REAL backend over HTTP and WebSocket: receive two credentials,
 * subscribe with their holder keys, revoke one and reissue the other through the staff API, and look into the
 * wallet's vault. Only what needs a phone is replaced: the secure store and the files (Maps), AES (Node's
 * WebCrypto), the random source, NetInfo and the build flags.
 *
 * OPTIONAL like wallet-receive.test.ts: skipped with a message without the wallet's dependencies.
 */
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { holders } from '../src/db/schema.js';
import { attachStatusEvents, type StatusEventsServer } from '../src/events/events-server.js';
import { createInProcessStatusEvents } from '../src/events/status-events.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { captureLogger, testConfig } from './helpers.js';
import { WALLET_NOT_INSTALLED, walletInstalled } from './wallet-installed.js';

const phone = vi.hoisted(() => ({
  store: new Map<string, string>(),
  files: new Map<string, string>(),
  online: true,
}));
vi.mock('../../wallet/node_modules/expo-secure-store/build/SecureStore.js', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (key: string) => phone.store.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void phone.store.set(key, value),
  deleteItemAsync: async (key: string) => void phone.store.delete(key),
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
vi.mock('../../wallet/src/lib/connectivity.ts', () => ({
  connectivityNow: () => (phone.online ? 'online' : 'offline'),
}));
// expo-file-system: what src/vault/files.ts uses of it
vi.mock('../../wallet/node_modules/expo-file-system/build/index.js', () => {
  class File {
    readonly uri: string;
    constructor(parent: { uri: string }, name: string) {
      this.uri = `${parent.uri}/${name}`;
    }
    get exists() {
      return phone.files.has(this.uri);
    }
    text = async () => phone.files.get(this.uri)!;
    write = async (content: string) => void phone.files.set(this.uri, content);
    delete = () => void phone.files.delete(this.uri);
    move = async (target: File) => {
      phone.files.set(target.uri, phone.files.get(this.uri)!);
      phone.files.delete(this.uri);
    };
  }
  class Directory {
    readonly uri: string;
    constructor(parent: { uri: string }, name: string) {
      this.uri = `${parent.uri}/${name}`;
    }
    get exists() {
      return true;
    }
    create = () => undefined;
    list = () =>
      [...phone.files.keys()]
        .filter((uri) => uri.startsWith(`${this.uri}/`))
        .map((uri) => ({ uri }));
  }
  return { File, Directory, Paths: { document: { uri: 'file:///documents' } } };
});
// expo-crypto's AES-GCM, as src/vault/cipher.ts uses it, on Node's WebCrypto
vi.mock('../../wallet/node_modules/expo-crypto/build/Crypto.js', async () => {
  const { webcrypto } = await import('node:crypto');
  const { subtle } = webcrypto;
  const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'));
  const gcm = (iv: Uint8Array, aad: string | undefined) => ({
    name: 'AES-GCM',
    iv,
    tagLength: 128,
    ...(aad ? { additionalData: bytes(aad) } : {}),
  });
  type Key = { key: Awaited<ReturnType<typeof subtle.importKey>> };
  type Options = { nonce: { bytes: string }; additionalData?: string };
  return {
    AESEncryptionKey: {
      import: async (raw: Uint8Array): Promise<Key> => ({
        key: await subtle.importKey('raw', Uint8Array.from(raw), 'AES-GCM', false, [
          'encrypt',
          'decrypt',
        ]),
      }),
    },
    AESSealedData: { fromParts: (iv: Uint8Array, data: Uint8Array) => ({ iv, data }) },
    aesEncryptAsync: async (plain: Uint8Array, { key }: Key, options: Options) => {
      const algorithm = gcm(bytes(options.nonce.bytes), options.additionalData);
      const sealed = await subtle.encrypt(algorithm, key, Uint8Array.from(plain));
      return { ciphertext: async () => new Uint8Array(sealed) };
    },
    aesDecryptAsync: async (
      { iv, data }: { iv: Uint8Array; data: Uint8Array },
      { key }: Key,
      options: { additionalData?: string },
    ) =>
      new Uint8Array(
        await subtle.decrypt(gcm(iv, options.additionalData), key, Uint8Array.from(data)),
      ),
  };
});

interface Change {
  credential: string;
  status: string;
  issuerName: string;
  seen: boolean;
}
interface Vault {
  openVault(): void;
  closeVault(): void;
  list(): Promise<
    {
      id: string;
      state: string;
      summary: { credentialId: string; status: { value: string; checkedAt: string } | null };
    }[]
  >;
  history(): Promise<Change[]>;
}
interface Flow {
  startReceiving(offer: unknown): void;
  acceptOffer(): void;
  endReceiving(): void;
  getReceiveState(): { step: string; reason?: string };
}
interface Parser {
  parseOffer(raw: string, options: object): Promise<{ ok: boolean; offer: object }>;
}
interface Sync {
  startStatusSync(announce: (changes: readonly Change[]) => void): () => void;
}
interface Refresh {
  refreshStatuses(
    ids?: string[],
  ): Promise<{ asked: boolean; changes: Change[]; problems: string[] }>;
}
const wallet = <T>(file: string): Promise<T> => {
  const path = fileURLToPath(new URL(`../../wallet/src/${file}`, import.meta.url)).replaceAll(
    '\\',
    '/',
  );
  return import(/* @vite-ignore */ path) as Promise<T>;
};

const title = walletInstalled
  ? "the wallet's status sync against the real backend"
  : WALLET_NOT_INSTALLED;
describe.skipIf(!walletInstalled)(title, () => {
  let server: Server;
  let origin: string;
  let keysDir: string;
  let t: AuthedTestApp;
  let channel: StatusEventsServer;
  let app: Express;
  let vault: Vault;
  let refresh: Refresh;
  let logs: () => Record<string, unknown>[];
  const tokens: Record<string, string> = {};
  const realSocket = globalThis.WebSocket;
  const stops: (() => void)[] = [];
  const sockets = new Set<Socket>();

  async function api(method: string, path: string, token: string, body?: object) {
    const res = await fetch(`${origin}/api/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as Record<string, never> };
  }
  /** Staff issue a credential, and the wallet receives it into its vault. */
  async function received(issuerId: 'employer-a' | 'bank-a'): Promise<string> {
    const flow = await wallet<Flow>('offers/receive-flow.ts');
    const parser = await wallet<Parser>('offers/parse-offer.ts');
    const token = tokens[issuerId]!;
    const [holder] = await t.database.db
      .select()
      .from(holders)
      .where(eq(holders.issuerId, issuerId));
    const made = await api('POST', '/credentials', token, { holderId: holder!.id });
    expect(made.status).toBe(201);
    const credentialId = String(made.body.id);
    const offer = await api('POST', '/credential-offers', token, { credentialId });
    const parsed = await parser.parseOffer(String(offer.body.qrContent), {
      allowPrivateHttp: true,
    });
    flow.startReceiving(parsed.offer);
    const until = (step: string) =>
      vi.waitFor(() => expect(flow.getReceiveState()).toMatchObject({ step }), { timeout: 15_000 });
    await until('review');
    flow.acceptOffer();
    await until('success');
    flow.endReceiving();
    return credentialId;
  }
  const statuses = async () =>
    Object.fromEntries(
      (await vault.list()).map(({ summary }) => [summary.credentialId, summary.status?.value]),
    );
  const pulls = () => logs().filter((line) => line.msg === 'Credential statuses requested').length;
  const within = { timeout: 15_000, interval: 50 };

  beforeAll(async () => {
    server = createServer((req, res) => void app(req, res));
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    keysDir = await mkdtemp(join(tmpdir(), 'univault-wallet-sync-'));
    const events = createInProcessStatusEvents();
    const captured = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
    logs = captured.lines;
    t = await authedTestApp(
      {
        ISSUER_KEYS_DIR: keysDir,
        ISSUER_KEY_PASSPHRASE: 'test-key-passphrase-123',
        PUBLIC_BASE_URL: origin,
      },
      captured.logger,
      { statusEvents: events },
    );
    app = t.app;
    channel = attachStatusEvents(server, {
      db: t.database.db,
      events,
      publicBaseUrl: origin,
      logger: captured.logger,
      limits: {
        connectionsPerIp: 20,
        connections: 20,
        attempts: { max: 100, windowMinutes: 1 },
      },
    });
    for (const [issuerId, admin] of [
      ['employer-a', STAFF.employerAdmin],
      ['bank-a', STAFF.bankAdmin],
    ] as const) {
      tokens[issuerId] = await t.tokenFor(admin);
      expect((await api('POST', `/issuers/${issuerId}/keys`, tokens[issuerId])).status).toBe(201);
    }
    // React Native has a WebSocket of its own; Node has one from 22 on
    globalThis.WebSocket = WebSocket as never;
    vault = await wallet<Vault>('vault/vault.ts');
    refresh = await wallet<Refresh>('credentials/refresh-statuses.ts');
    vault.openVault();
  });
  afterAll(async () => {
    for (const stop of stops) stop();
    globalThis.WebSocket = realSocket;
    await channel.close();
    await new Promise((resolve) => server.close(resolve));
    await t.database.close();
    await rm(keysDir, { recursive: true, force: true });
  });

  it('receive two, subscribe, revoke one, reissue the other: the vault follows, live', async () => {
    const { startStatusSync } = await wallet<Sync>('status/sync.ts');
    const employment = await received('employer-a');
    const kyc = await received('bank-a');
    expect(await statuses()).toEqual({ [employment]: 'valid', [kyc]: 'valid' });
    expect(await vault.history()).toEqual([]);

    const told: Change[] = [];
    stops.push(startStatusSync((changes) => void told.push(...changes)));
    const subscriptions = () => logs().filter((line) => line.msg === 'Status subscription');
    await vi.waitFor(() => expect(subscriptions()).toHaveLength(2), within);
    expect(subscriptions().map((line) => line.rejected)).toEqual([0, 0]);
    expect(channel.connections()).toBe(2); // one per issuer
    // the pulls of the start and of both subscriptions are over: what comes now comes live
    await vi.waitFor(() => expect(pulls()).toBeGreaterThanOrEqual(4), within);
    await refresh.refreshStatuses();

    const revoked = await api('POST', `/credentials/${employment}/revoke`, tokens['employer-a']!, {
      reason: 'employment_ended',
    });
    expect(revoked.status).toBe(200);
    await vi.waitFor(
      async () => expect(await statuses()).toEqual({ [employment]: 'revoked', [kyc]: 'valid' }),
      within,
    );
    const reissued = await api('POST', `/credentials/${kyc}/reissue`, tokens['bank-a']!, {
      reason: 'details_changed',
    });
    expect(reissued.status).toBe(201);
    await vi.waitFor(
      async () =>
        expect(await statuses()).toEqual({ [employment]: 'revoked', [kyc]: 'superseded' }),
      within,
    );
    await vi.waitFor(() => expect(told).toHaveLength(2), within);
    expect(told).toMatchObject([
      { status: 'revoked', issuerName: 'Serendib Trading Company (Demo)' },
      { status: 'superseded' },
    ]);
    expect((await vault.history()).map(({ status }) => status)).toEqual(['superseded', 'revoked']);
    // the server's time, from the signed answer
    const [first] = await vault.list();
    expect(Date.parse(first!.summary.status!.checkedAt) % 1000).toBe(0);
    // nothing of it in readable form on the "phone"
    const stored = JSON.stringify([...phone.files, ...phone.store]);
    for (const secret of [employment, kyc, 'Serendib', 'revoked']) {
      expect(stored).not.toContain(secret);
    }
  });

  it('stopped (locked, background, offline): the channels are closed; the next pull catches up', async () => {
    const { startStatusSync } = await wallet<Sync>('status/sync.ts');
    for (const stop of stops.splice(0)) stop();
    await vi.waitFor(() => expect(channel.connections()).toBe(0), within);

    const employment = await received('employer-a'); // the first one was revoked
    expect((await statuses())[employment]).toBe('valid');
    await api('POST', `/credentials/${employment}/revoke`, tokens['employer-a']!, {
      reason: 'issued_in_error',
    });
    expect((await statuses())[employment]).toBe('valid'); // nobody told the wallet
    phone.online = false;
    expect(await refresh.refreshStatuses()).toMatchObject({ asked: false });
    expect((await statuses())[employment]).toBe('valid');
    phone.online = true;

    const told: Change[] = [];
    stops.push(startStatusSync((changes) => void told.push(...changes)));
    await vi.waitFor(async () => expect((await statuses())[employment]).toBe('revoked'), within);
    expect(told).toEqual([]); // found by a pull: the banner's
    expect((await vault.history())[0]).toMatchObject({ status: 'revoked', seen: false });
    // revoked stays revoked, and there is nothing left to listen for
    expect(await refresh.refreshStatuses()).toMatchObject({ changes: [], problems: [] });
  });

  it('the server restarts its channel: the wallet reconnects and asks again', async () => {
    for (const stop of stops.splice(0)) stop();
    const { startStatusSync } = await wallet<Sync>('status/sync.ts');
    const employment = await received('employer-a');
    stops.push(startStatusSync(() => undefined));
    const subscribed = () => logs().filter((line) => line.msg === 'Status subscription').length;
    const before = subscribed();
    await vi.waitFor(() => expect(subscribed()).toBeGreaterThan(before), within);
    const asked = pulls();
    // every connection is lost, as with a restart
    for (const socket of sockets) socket.destroy();
    await vi.waitFor(() => expect(subscribed()).toBeGreaterThan(before + 1), within);
    await vi.waitFor(() => expect(pulls()).toBeGreaterThan(asked), within);
    await api('POST', `/credentials/${employment}/revoke`, tokens['employer-a']!, {
      reason: 'issued_in_error',
    });
    await vi.waitFor(async () => expect((await statuses())[employment]).toBe('revoked'), within);
  });
});
