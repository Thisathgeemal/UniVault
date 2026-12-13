/**
 * Status synchronisation without screens (Decisions 033 and 034): refreshStatuses(), what the vault keeps, the live
 * channel, and the sync that holds them together. Screens: test/status-sync-ui.test.tsx. The real backend:
 * backend/test/wallet-sync.test.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as connectivity from '../src/lib/connectivity';
import * as appInfo from '../src/config/app-info';
import { abortRefreshes, refreshStatuses } from '../src/credentials/refresh-statuses';
import { loadEventsEndpoint } from '../src/offers/issuer-metadata';
import * as keys from '../src/security/keys';
import { announcing } from '../src/status/announcing';
import {
  MAX_RECONNECT_MS,
  openLiveChannel,
  PING_INTERVAL_MS,
  PONG_TIMEOUT_MS,
  reconnectDelay,
  STABLE_AFTER_MS,
  SUBSCRIBE_TIMEOUT_MS,
  type LiveChannel,
} from '../src/status/live-channel';
import { startStatusSync } from '../src/status/sync';
import { MAX_HISTORY, nextStatus, type StatusChange } from '../src/vault/record';
import * as vault from '../src/vault/vault';
import { ORIGIN } from './receive-helpers';
import { secureStore } from './setup-state';
import {
  BANK,
  checkedProof,
  EMPLOYER,
  FakeSocket,
  installWorld,
  jti,
  StatusWorld,
} from './status-helpers';
import { documentFiles, newRecord } from './vault-helpers';

let world: StatusWorld;
let uninstall: () => void;
beforeEach(() => {
  world = new StatusWorld();
  uninstall = installWorld(world);
  vault.openVault();
  announcing.clear();
});
afterEach(() => {
  uninstall();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const statusOf = async (id: string) => (await vault.get(id))!.status;
const offline = () => jest.spyOn(connectivity, 'connectivityNow').mockReturnValue('offline');
const ISO = (seconds: number) => new Date(seconds * 1000).toISOString();

describe('refreshStatuses()', () => {
  it('one request per issuer, each only about its own credentials', async () => {
    const [a, b, c] = [
      await world.stored(1, EMPLOYER),
      await world.stored(2, BANK),
      await world.stored(3, EMPLOYER),
    ];
    world.statuses.set(jti(3), 'revoked');
    const result = await refreshStatuses();
    expect(world.pulls.sort((x, y) => x.issuer.localeCompare(y.issuer))).toEqual([
      { issuer: 'bank-a', ids: [jti(2)] },
      { issuer: 'employer-a', ids: [jti(1), jti(3)] },
    ]);
    expect(result).toMatchObject({ asked: true, problems: [] });
    expect(result.changes).toMatchObject([{ credential: c, status: 'revoked' }]);
    for (const [id, value] of [
      [a, 'valid'],
      [b, 'valid'],
      [c, 'revoked'],
    ] as const) {
      expect(await statusOf(id)).toMatchObject({ value });
    }
  });

  it('only the credentials asked about', async () => {
    await world.stored(1, EMPLOYER);
    const b = await world.stored(2, EMPLOYER);
    await refreshStatuses([b]);
    expect(world.pulls).toEqual([{ issuer: 'employer-a', ids: [jti(2)] }]);
    await refreshStatuses(['nobody']);
    expect(world.pulls).toHaveLength(1);
  });

  it('51 credentials of one issuer: two requests', async () => {
    const targets = Array.from({ length: 51 }, (_, i) => ({
      id: String(i),
      credentialId: jti(i + 1),
      issuerId: EMPLOYER.id,
      holderKid: 'k',
      status: null,
    }));
    for (const { credentialId } of targets) world.statuses.set(credentialId, 'valid');
    jest.spyOn(vault, 'statusTargets').mockResolvedValue(targets);
    const apply = jest.spyOn(vault, 'applyStatuses').mockResolvedValue([]);
    await refreshStatuses();
    expect(world.pulls.map(({ ids }) => ids.length)).toEqual([50, 1]);
    expect(apply).toHaveBeenCalledTimes(1); // one save
  });

  it('a credential held twice is asked about once and updated twice', async () => {
    const [a, b] = [await world.stored(1), await world.stored(1)];
    world.statuses.set(jti(1), 'superseded');
    await refreshStatuses();
    expect(world.pulls).toEqual([{ issuer: 'employer-a', ids: [jti(1)] }]);
    expect((await statusOf(a))!.value).toBe('superseded');
    expect((await statusOf(b))!.value).toBe('superseded');
  });

  it.each([-540, 540])(
    'checkedAt is the issuer’s time, not the phone’s (%d s apart)',
    async (offset) => {
      const id = await world.stored(1);
      const server = Math.floor(Date.now() / 1000) + offset;
      world.serverTime = () => server;
      await refreshStatuses();
      expect(await statusOf(id)).toEqual({ value: 'valid', checkedAt: ISO(server) });
    },
  );

  it.each(['revoked', 'superseded'] as const)(
    '%s is never made usable again, whatever an issuer answers',
    async (value) => {
      const known = { value, checkedAt: '2026-11-29T08:00:00.000Z' };
      const id = await world.stored(1, EMPLOYER, known);
      for (const answer of ['valid', 'expired']) {
        world.statuses.set(jti(1), answer);
        expect((await refreshStatuses()).changes).toEqual([]);
        expect(await statusOf(id)).toEqual(known);
      }
      world.statuses.set(jti(1), value);
      await refreshStatuses();
      expect((await statusOf(id))!.checkedAt).not.toBe(known.checkedAt); // confirmed
    },
  );

  it('replaced may become revoked, revoked not replaced', () => {
    const at = (value: 'revoked' | 'superseded', checkedAt = 'b') => ({ value, checkedAt });
    expect(nextStatus(at('superseded', 'a'), at('revoked')).value).toBe('revoked');
    expect(nextStatus(at('revoked', 'a'), at('superseded'))).toEqual(at('revoked', 'a'));
  });

  it('all or nothing per issuer: a bad answer changes nothing there, the other issuer is stored', async () => {
    const [a, b] = [await world.stored(1, EMPLOYER), await world.stored(2, BANK)];
    const before = await statusOf(a);
    world.statuses.set(jti(1), 'revoked');
    world.statuses.set(jti(2), 'revoked');
    world.override = (path) =>
      path.endsWith('employer-a/status') ? { status: 503, json: {} } : undefined;
    const result = await refreshStatuses();
    expect(result.problems).toEqual(['unavailable']);
    expect(await statusOf(a)).toEqual(before);
    expect((await statusOf(b))!.value).toBe('revoked');
  });

  it.each<[string, object, string]>([
    ['429', { status: 429, json: {} }, 'rate-limited'],
    ['a page', { text: '<html>', type: 'text/html' }, 'network'],
    ['not signed', { text: 'a.b.c', type: 'application/jwt' }, 'malformed'],
  ])('%s: the last status and its age stay', async (_name, answer, problem) => {
    const id = await world.stored(1);
    const before = await statusOf(id);
    world.override = (path) => (path.endsWith('/status') ? answer : undefined);
    expect((await refreshStatuses()).problems).toEqual([problem]);
    expect(await statusOf(id)).toEqual(before);
    expect(await vault.history()).toEqual([]);
  });

  it('a credential the issuer does not know keeps its status; the others are updated', async () => {
    const [a, b] = [await world.stored(1), await world.stored(2)];
    const before = await statusOf(a);
    world.statuses.delete(jti(1));
    world.statuses.set(jti(2), 'revoked');
    const result = await refreshStatuses();
    expect(result.problems).toEqual(['unknown']);
    expect(await statusOf(a)).toEqual(before);
    expect((await statusOf(b))!.value).toBe('revoked');
    world.statuses.clear();
    const save = jest.spyOn(vault, 'applyStatuses');
    await refreshStatuses();
    expect(save).not.toHaveBeenCalled(); // nothing is known at all
  });

  it('offline: nothing is asked', async () => {
    await world.stored(1);
    offline();
    expect(await refreshStatuses()).toEqual({ asked: false, changes: [], problems: [] });
    expect(world.paths).toEqual([]);
  });

  it('nothing to ask about: an empty wallet, or samples whose ids no issuer knows', async () => {
    expect(await refreshStatuses()).toMatchObject({ asked: false });
    await vault.put(await newRecord({ credentialId: 'sample-1' }));
    expect(await refreshStatuses()).toMatchObject({ asked: false, problems: [] });
    expect(world.paths).toEqual([]);
  });

  it('locked: stopped, before and while asking; nothing is stored', async () => {
    const id = await world.stored(1);
    world.statuses.set(jti(1), 'revoked');
    vault.closeVault();
    expect(await refreshStatuses()).toEqual({ asked: false, changes: [], problems: ['stopped'] });
    vault.openVault();
    world.override = (path) => {
      if (path.endsWith('/status')) {
        vault.closeVault();
        abortRefreshes();
      }
      return undefined;
    };
    expect((await refreshStatuses()).problems).toEqual(['stopped']);
    vault.openVault();
    expect((await statusOf(id))!.value).toBe('valid');
  });

  it('aborted while waiting for its turn: not asked any more', async () => {
    await world.stored(1);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    world.override = async (path) => {
      if (path.includes('openid-credential-issuer')) await gate;
      return undefined as never;
    };
    const both = [refreshStatuses(), refreshStatuses()];
    await jest.requireActual<typeof import('../src/lib/timing')>('../src/lib/timing').delay(20);
    abortRefreshes();
    release();
    expect((await Promise.all(both)).map((r) => r.problems)).toEqual([['stopped'], ['stopped']]);
    expect(world.pulls).toEqual([]);
  });

  it('two refreshes of one issuer run one after the other', async () => {
    const id = await world.stored(1);
    const order: string[] = [];
    const real = vault.applyStatuses;
    jest.spyOn(vault, 'applyStatuses').mockImplementation(async (...args) => {
      order.push('save');
      return real(...args);
    });
    world.override = (path) => {
      if (path.endsWith('/status')) order.push('ask');
      return undefined;
    };
    await Promise.all([refreshStatuses(), refreshStatuses([id])]);
    expect(order).toEqual(['ask', 'save', 'ask', 'save']);
  });

  it('reads the index only: no credential is decrypted for it, once the index is complete', async () => {
    await world.stored(1);
    await refreshStatuses();
    const cipher = jest.requireActual<typeof import('../src/vault/cipher')>('../src/vault/cipher');
    const decrypt = jest.spyOn(cipher, 'open');
    await refreshStatuses();
    expect(new Set(decrypt.mock.calls.map(([, id]) => id))).toEqual(new Set(['index']));
  });

  it('logs nothing, and keeps nonces and answers nowhere', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    const sent: string[] = [];
    world.fetch.mockImplementation(
      ((real) => async (url: string, init?: RequestInit) => {
        if (init?.body)
          sent.push((JSON.parse(String(init.body)) as { nonce: string }).nonce, String(init.body));
        return real(url, init);
      })(world.fetch.getMockImplementation()!),
    );
    await world.stored(1);
    await refreshStatuses();
    world.override = () => ({ status: 500, json: {} });
    await refreshStatuses();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    const stored = JSON.stringify([
      documentFiles(),
      [...secureStore],
      await AsyncStorage.getAllKeys(),
    ]);
    expect(sent.length).toBeGreaterThan(1);
    for (const value of sent) expect(stored).not.toContain(value);
    expect(JSON.stringify(documentFiles())).not.toContain(jti(1));
  });
});

describe('the vault: history and news', () => {
  it('an entry per change: type, organisation, new status, the issuer’s time; not for a first "valid"', async () => {
    const [a, b, c] = [
      await world.stored(1, EMPLOYER, null),
      await world.stored(2, BANK),
      await world.stored(3, EMPLOYER, null),
    ];
    const server = Math.floor(Date.now() / 1000) - 30;
    world.serverTime = () => server;
    world.statuses.set(jti(2), 'expired');
    world.statuses.set(jti(3), 'revoked');
    await refreshStatuses([a]);
    expect(await vault.history()).toEqual([]);
    await refreshStatuses();
    const history = await vault.history();
    expect(history).toHaveLength(2);
    expect(history).toEqual(
      expect.arrayContaining([
        {
          id: expect.stringMatching(/^[0-9a-f]{32}$/),
          credential: b,
          credentialType: 'KYCCredential',
          issuerName: BANK.name,
          status: 'expired',
          at: ISO(server),
          seen: false,
        },
        expect.objectContaining({ credential: c, status: 'revoked' }),
      ]),
    );
    await refreshStatuses(); // nothing new
    expect(await vault.history()).toHaveLength(2);
  });

  it('newest first, at most 200; markSeen() is remembered', async () => {
    const id = await world.stored(1);
    const answer = (value: 'valid' | 'expired', second: number) =>
      vault.applyStatuses([
        { id, credentialId: jti(1), issuerId: EMPLOYER.id, value, checkedAt: ISO(second) },
      ]);
    for (let i = 1; i <= MAX_HISTORY + 2; i += 1)
      await answer(i % 2 ? 'expired' : 'valid', 1_796_000_000 + i);
    const history = await vault.history();
    expect(history).toHaveLength(MAX_HISTORY);
    expect(history[0]!.at).toBe(ISO(1_796_000_000 + MAX_HISTORY + 2));
    const changes: string[] = [];
    const off = vault.onVaultChange((change) => void changes.push(change));
    await vault.markSeen([history[0]!.id]);
    await vault.markSeen([history[0]!.id]); // again: nothing to write
    await vault.markSeen(['nobody']);
    off();
    expect(changes).toEqual(['statuses']);
    expect((await vault.history()).filter((c) => c.seen)).toHaveLength(1);
  });

  it('an empty wallet has no history', async () => {
    expect(await vault.history()).toEqual([]);
    await vault.markSeen(['x']);
  });

  it('an answer about another credential or issuer, or one that is gone, changes nothing', async () => {
    const id = await world.stored(1);
    const good = { id, credentialId: jti(1), issuerId: EMPLOYER.id, checkedAt: ISO(1_796_000_000) };
    const before = await statusOf(id);
    for (const wrong of [{ credentialId: jti(2) }, { issuerId: BANK.id }, { id: 'f'.repeat(32) }]) {
      expect(await vault.applyStatuses([{ ...good, value: 'revoked', ...wrong }])).toEqual([]);
    }
    expect(await statusOf(id)).toEqual(before);
  });

  it('survives what else happens: another credential is stored, one is removed, the app restarts', async () => {
    const [a, b] = [await world.stored(1), await world.stored(2)];
    world.statuses.set(jti(1), 'revoked');
    world.statuses.set(jti(2), 'revoked');
    await refreshStatuses();
    await world.stored(3);
    await vault.remove(a);
    vault.closeVault();
    vault.openVault();
    const history = await vault.history();
    expect(history.map(({ credential, seen }) => [credential, seen])).toEqual(
      expect.arrayContaining([
        [a, true], // removed: no news
        [b, false],
      ]),
    );
  });

  it('a credential removed while the answer is on its way: its entry is not made', async () => {
    const id = await world.stored(1);
    world.statuses.set(jti(1), 'revoked');
    world.override = async (path) => {
      if (path.endsWith('/status')) await vault.remove(id);
      return undefined as never;
    };
    const result = await refreshStatuses();
    expect(result.changes).toEqual([]);
    expect(await vault.history()).toEqual([]);
  });

  it('an unreadable or missing credential is not asked about', async () => {
    const id = await world.stored(1);
    const { deleteRaw } = jest.requireActual<typeof import('./vault-helpers')>('./vault-helpers');
    deleteRaw(`${id}.json`);
    vault.dropVaultCache();
    expect(await vault.statusTargets()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
/** Moves fake time and lets everything that waits run. */
const advance = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
/** Node's crypto answers on the real event loop, which fake timers do not move. */
const realTimeout = globalThis.setTimeout;
const realTurn = () => new Promise((resolve) => realTimeout(resolve, 2));
const settle = async () => {
  for (let i = 0; i < 12; i += 1) {
    await advance(1);
    await realTurn();
  }
};

describe('reconnectDelay()', () => {
  it('1 s, doubled up to 60 s, half of it random', () => {
    const at = (random: number) =>
      [0, 1, 2, 3, 4, 5, 6, 7, 50].map((n) => reconnectDelay(n, () => random));
    expect(at(1)).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
    expect(at(0)).toEqual([500, 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
    for (let i = 0; i < 50; i += 1) {
      expect(reconnectDelay(2)).toBeGreaterThanOrEqual(2000);
      expect(reconnectDelay(2)).toBeLessThanOrEqual(4000);
    }
  });
});

describe('live channel', () => {
  let channel: LiveChannel | null = null;
  const onSubscribed = jest.fn();
  const onChanged = jest.fn();
  let credentials: { credentialId: string; holderKid: string }[] = [];

  beforeEach(async () => {
    credentials = [
      { credentialId: jti(1), holderKid: (await keys.createKey('credential')).kid },
      { credentialId: jti(2), holderKid: (await keys.createKey('credential')).kid },
    ];
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(1); // the longest delays
  });
  afterEach(() => {
    channel?.close();
    channel = null;
  });
  const open = async () => {
    channel = openLiveChannel({ issuerId: EMPLOYER.id, credentials, onSubscribed, onChanged });
    await settle();
  };
  const socket = () => FakeSocket.all.at(-1)!;
  const live = async () => {
    await open();
    socket().challenge();
    await settle();
    socket().subscribed(2);
  };

  it('answers the challenge with one proof per credential, each signed by its own key', async () => {
    await open();
    expect(socket().url).toBe(`${EMPLOYER.id.replace('http', 'ws')}/events`);
    expect(socket().sent).toEqual([]); // nothing before the challenge
    const nonce = 'c'.repeat(43);
    socket().challenge(nonce);
    await settle();
    expect(socket().sent).toHaveLength(1);
    const { subscriptions } = socket();
    expect(subscriptions.map((s) => s.credentialId)).toEqual([jti(1), jti(2)]);
    for (const [i, { proof }] of subscriptions.entries()) {
      const { valid, header, payload } = checkedProof(proof);
      expect(valid).toBe(true);
      const { kty, crv, x, y } = await keys.getPublicJwk(credentials[i]!.holderKid);
      expect(header).toEqual({
        typ: 'univault-subscribe+jwt',
        alg: 'ES256',
        jwk: { kty, crv, x, y }, // public members only
      });
      expect(payload).toEqual({
        aud: EMPLOYER.id,
        credential_id: subscriptions[i]!.credentialId,
        nonce,
        iat: Math.floor(Date.now() / 1000),
      });
    }
    expect(onSubscribed).not.toHaveBeenCalled();
    socket().subscribed(2);
    expect(onSubscribed).toHaveBeenCalledTimes(1);
  });

  it('status-changed names a credential: only that is passed on, and only a subscribed one', async () => {
    await live();
    socket().receive({
      type: 'status-changed',
      credentialId: jti(2),
      status: 'valid',
      note: 'ignored',
    });
    socket().changed(jti(9));
    expect(onChanged.mock.calls).toEqual([[jti(2)]]);
  });

  it('at most 50 subscriptions', async () => {
    const [first] = credentials;
    credentials = Array.from({ length: 51 }, (_, i) => ({ ...first!, credentialId: jti(i + 1) }));
    await open();
    socket().challenge();
    await settle();
    expect(socket().subscriptions).toHaveLength(50);
  });

  it('deactivated keys (Decision 087): handed on before onSubscribed, only subscribed ids; the rest stays live', async () => {
    const onAnswered = jest.fn();
    channel = openLiveChannel({
      issuerId: EMPLOYER.id,
      credentials,
      onSubscribed,
      onChanged,
      onAnswered,
    });
    await settle();
    socket().challenge();
    await settle();
    socket().subscribed(1, 0, [jti(2), jti(9)]);
    await settle();
    expect(onAnswered).toHaveBeenCalledWith([jti(2)]);
    expect(onAnswered.mock.invocationCallOrder[0]).toBeLessThan(
      onSubscribed.mock.invocationCallOrder[0]!,
    );
    expect(socket().closed).toBe(false);
  });

  it('every key deactivated: answered, then closed for good (never tried again)', async () => {
    const onAnswered = jest.fn();
    channel = openLiveChannel({
      issuerId: EMPLOYER.id,
      credentials,
      onSubscribed,
      onChanged,
      onAnswered,
    });
    await settle();
    socket().challenge();
    await settle();
    socket().subscribed(0, 0, [jti(1), jti(2)]);
    await settle();
    expect(onAnswered).toHaveBeenCalledWith([jti(1), jti(2)]);
    expect(onSubscribed).not.toHaveBeenCalled();
    expect(FakeSocket.all[0]!.closed).toBe(true);
    await advance(MAX_RECONNECT_MS);
    await settle();
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('nothing accepted, some deactivated and some refused: answered, then tried again', async () => {
    const onAnswered = jest.fn();
    channel = openLiveChannel({
      issuerId: EMPLOYER.id,
      credentials,
      onSubscribed,
      onChanged,
      onAnswered,
    });
    await settle();
    socket().challenge();
    await settle();
    socket().subscribed(0, 1, [jti(1)]);
    await settle();
    expect(onAnswered).toHaveBeenCalledWith([jti(1)]);
    expect(FakeSocket.all[0]!.closed).toBe(true);
    await advance(1000);
    await settle();
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('a deactivated list that is not a list of ids is not the protocol', async () => {
    await open();
    socket().challenge();
    await settle();
    socket().receive({ type: 'subscribed', accepted: 1, rejected: 0, deactivated: 'all' });
    await settle();
    expect(FakeSocket.all[0]!.closed).toBe(true);
    expect(onSubscribed).not.toHaveBeenCalled();
  });

  it('a credential whose key is gone is left out; without any, the connection is given up', async () => {
    await keys.deleteKey(credentials[0]!.holderKid);
    await open();
    socket().challenge();
    await settle();
    expect(socket().subscriptions.map((s) => s.credentialId)).toEqual([jti(2)]);
    channel!.close();
    await keys.deleteKey(credentials[1]!.holderKid);
    await open();
    socket().challenge();
    await settle();
    expect(socket()).toMatchObject({ closed: true, sent: [] });
  });

  it('reconnects after 1, 2, 4 … s, and pulls every time it is subscribed again', async () => {
    await live();
    expect(onSubscribed).toHaveBeenCalledTimes(1);
    for (const [i, seconds] of [1, 2, 4, 8].entries()) {
      socket().drop();
      await advance(seconds * 1000 - 1);
      expect(FakeSocket.all).toHaveLength(i + 1);
      await advance(1);
      await settle();
      expect(FakeSocket.all).toHaveLength(i + 2);
      socket().challenge();
      await settle();
      socket().subscribed(2);
      expect(onSubscribed).toHaveBeenCalledTimes(i + 2);
    }
  });

  it('never waits longer than a minute, and starts anew after a connection that lasted', async () => {
    await open();
    for (let i = 0; i < 9; i += 1) {
      socket().onerror?.();
      const delay = Math.min(MAX_RECONNECT_MS, 1000 * 2 ** i);
      await advance(delay - 1);
      expect(FakeSocket.all).toHaveLength(i + 1);
      await advance(1);
      await settle();
      expect(FakeSocket.all).toHaveLength(i + 2);
    }
    socket().challenge();
    await settle();
    socket().subscribed(1, 1);
    await advance(STABLE_AFTER_MS);
    const count = FakeSocket.all.length;
    socket().drop();
    await advance(1000);
    await settle();
    expect(FakeSocket.all).toHaveLength(count + 1);
  });

  it.each<[string, () => void | Promise<void>]>([
    ['nothing accepted', () => socket().subscribed(0, 2)],
    ['a second challenge', () => socket().challenge()],
    ['an event before the subscription', () => socket().changed(jti(1))],
    ['not JSON', () => socket().receive('{')],
    ['an unknown type', () => socket().receive({ type: 'hello' })],
    ['too long', () => socket().receive(JSON.stringify({ type: 'x', y: 'z'.repeat(2000) }))],
    ['not text', () => socket().onmessage?.({ data: new ArrayBuffer(2) })],
    [
      'a send that fails',
      () => {
        socket().send = () => {
          throw new Error('not open');
        };
        socket().receive({ type: 'nothing' });
      },
    ],
  ])('%s: closed and tried again later, nothing is passed on', async (_name, act) => {
    await open();
    socket().challenge();
    await settle();
    await act();
    await settle();
    expect(FakeSocket.all[0]!.closed).toBe(true);
    expect(onSubscribed).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    await advance(1000);
    await settle();
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('the subscription cannot be sent: closed and tried again', async () => {
    await open();
    socket().send = () => {
      throw new Error('not open');
    };
    socket().challenge();
    await settle();
    expect(socket().closed).toBe(true);
  });

  it.each([
    ['a malformed challenge', { type: 'challenge', nonce: 'short' }],
    ['subscribed first', { type: 'subscribed', accepted: 1, rejected: 0 }],
  ])('%s: closed, nothing signed', async (_name, message) => {
    const sign = jest.spyOn(keys, 'signJwt');
    await open();
    socket().receive(message);
    await settle();
    expect(socket().closed).toBe(true);
    expect(sign).not.toHaveBeenCalled();
  });

  it('pings every 30 s once subscribed, never before; pongs keep the connection', async () => {
    await open();
    socket().challenge();
    await settle();
    await advance(SUBSCRIBE_TIMEOUT_MS - 1000);
    expect(socket().pings).toBe(0);
    socket().subscribed(2);
    await advance(PING_INTERVAL_MS - 1);
    expect(socket().pings).toBe(0);
    for (let i = 1; i <= 5; i += 1) {
      await advance(i === 1 ? 1 : PING_INTERVAL_MS);
      expect(socket().pings).toBe(i);
    }
    expect(FakeSocket.all).toHaveLength(1);
    expect(socket().closed).toBe(false);
    expect(onSubscribed).toHaveBeenCalledTimes(1);
    socket().changed(jti(1));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('a pong that takes 9.9 s is in time', async () => {
    await live();
    FakeSocket.autoPong = false;
    await advance(PING_INTERVAL_MS);
    await advance(PONG_TIMEOUT_MS - 100);
    socket().receive({ type: 'pong' });
    await advance(PING_INTERVAL_MS);
    expect(FakeSocket.all).toHaveLength(1);
    expect(socket().pings).toBe(2);
  });

  it('no pong within 10 s: closed, reconnected with the backoff, and subscribed (pulled) again', async () => {
    await live();
    FakeSocket.autoPong = false;
    const dead = socket();
    await advance(PING_INTERVAL_MS + PONG_TIMEOUT_MS - 1);
    expect(dead.closed).toBe(false);
    await advance(1);
    expect(dead.closed).toBe(true);
    dead.changed(jti(1)); // too late
    expect(onChanged).not.toHaveBeenCalled();
    await advance(999);
    expect(FakeSocket.all).toHaveLength(1);
    await advance(1);
    await settle();
    expect(FakeSocket.all).toHaveLength(2);
    socket().challenge();
    await settle();
    socket().subscribed(2);
    expect(onSubscribed).toHaveBeenCalledTimes(2);
  });

  it('a message does not replace the pong; a ping that cannot be sent ends the connection', async () => {
    await live();
    FakeSocket.autoPong = false;
    await advance(PING_INTERVAL_MS);
    socket().changed(jti(1));
    await advance(PONG_TIMEOUT_MS);
    expect(socket().closed).toBe(true);
    channel!.close();
    await live();
    socket().send = () => {
      throw new Error('not open');
    };
    await advance(PING_INTERVAL_MS);
    expect(socket().closed).toBe(true);
  });

  it('a pong that nobody asked for is not the protocol', async () => {
    await live();
    socket().receive({ type: 'pong' });
    expect(socket().closed).toBe(true);
  });

  it('close() ends the pings', async () => {
    await live();
    FakeSocket.autoPong = false;
    const last = socket();
    await advance(PING_INTERVAL_MS);
    channel!.close();
    await advance(10 * PING_INTERVAL_MS);
    expect(last.pings).toBe(1);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('a server that says nothing is given up after 15 s', async () => {
    await open();
    await advance(SUBSCRIBE_TIMEOUT_MS - 20);
    expect(socket().closed).toBe(false);
    await advance(20);
    expect(socket().closed).toBe(true);
  });

  it('no connection, or no WebSocket: tried again; an issuer without the channel: not', async () => {
    world.override = () => ({ status: 500, json: {} });
    await open();
    expect(FakeSocket.all).toHaveLength(0);
    world.override = () => undefined;
    FakeSocket.fail = new Error('no socket');
    await advance(1000);
    await settle();
    expect(FakeSocket.all).toHaveLength(0);
    FakeSocket.fail = null;
    await advance(2000);
    await settle();
    expect(FakeSocket.all).toHaveLength(1);
    channel!.close();

    world.override = (path) =>
      path.includes('openid') ? { json: { credential_issuer: EMPLOYER.id } } : undefined;
    const asked = world.paths.length;
    await open();
    await advance(10 * MAX_RECONNECT_MS);
    expect(FakeSocket.all).toHaveLength(1);
    expect(world.paths).toHaveLength(asked + 1);
  });

  it('close() ends it at every step: before the socket, while signing, live, and while waiting', async () => {
    channel = openLiveChannel({ issuerId: EMPLOYER.id, credentials, onSubscribed, onChanged });
    channel.close();
    await settle();
    expect(FakeSocket.all).toHaveLength(0);

    await open();
    socket().challenge();
    channel!.close(); // the proofs are being signed
    await settle();
    expect(socket()).toMatchObject({ closed: true, sent: [], onmessage: null, onclose: null });

    await live();
    const last = socket();
    channel!.close();
    last.changed(jti(1));
    expect(onChanged).not.toHaveBeenCalled();

    await open();
    const count = FakeSocket.all.length;
    socket().drop();
    channel!.close();
    channel!.close(); // twice is harmless
    await advance(MAX_RECONNECT_MS);
    expect(FakeSocket.all).toHaveLength(count);
  });

  it('a socket that cannot be closed is forgotten all the same', async () => {
    await open();
    socket().close = () => {
      throw new Error('never open');
    };
    channel!.close();
    expect(socket().onmessage).toBeNull();
  });

  it('no proof or nonce is logged or stored', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    await live();
    socket().receive('{');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    const stored = JSON.stringify([documentFiles(), [...secureStore]]);
    for (const { proof } of FakeSocket.all[0]!.subscriptions) expect(stored).not.toContain(proof);
    expect(stored).not.toContain('N'.repeat(43));
  });
});

describe('the events endpoint', () => {
  const load = (endpoint: unknown, issuer = EMPLOYER.id, allowPrivateHttp = true) => {
    world.override = () => ({
      json: { credential_issuer: issuer, univault_events_endpoint: endpoint },
    });
    return loadEventsEndpoint(issuer, { allowPrivateHttp });
  };
  it.each<[string, unknown]>([
    ['missing', undefined],
    ['another origin', 'ws://192.168.1.99/events'],
    ['another port', `${ORIGIN.replace('http', 'ws').replace('4000', '4001')}/events`],
    ['wss for an http issuer', `${EMPLOYER.id.replace('http', 'wss')}/events`],
    ['http', `${EMPLOYER.id}/events`],
    ['user info', `ws://a@192.168.1.20:4000/events`],
    ['not a URL', 'ws://'],
  ])('%s: unsupported', async (_name, endpoint) => {
    expect(await load(endpoint)).toEqual({ ok: false, reason: 'unsupported' });
  });
  it('of another issuer, or ws in a release build: unsupported', async () => {
    world.override = () => ({
      json: { credential_issuer: BANK.id, univault_events_endpoint: 'ws://x/' },
    });
    expect(await loadEventsEndpoint(EMPLOYER.id, { allowPrivateHttp: true })).toMatchObject({
      ok: false,
    });
    expect(await load(`${EMPLOYER.id}/events`, EMPLOYER.id, false)).toMatchObject({ ok: false });
  });
  it('wss for an https issuer', async () => {
    const issuer = 'https://api.example.lk/api/v1/issuers/employer-a';
    const endpoint = 'wss://api.example.lk/api/v1/issuers/employer-a/events';
    expect(await load(endpoint, issuer, false)).toEqual({ ok: true, endpoint });
  });
});

// ---------------------------------------------------------------------------------------------
describe('startStatusSync()', () => {
  let stop: () => void = () => undefined;
  const announce = jest.fn((_changes: readonly StatusChange[]) => undefined);
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(1);
  });
  afterEach(() => stop());
  const start = async () => {
    stop = startStatusSync(announce);
    await wait();
  };
  const subscribe = async (issuer: typeof EMPLOYER, accepted = 1) => {
    await until(() => FakeSocket.to(issuer).length === 1);
    const [socket] = FakeSocket.to(issuer);
    socket!.challenge();
    await until(() => socket!.sent.length === 1);
    const before = world.pulls.length;
    socket!.subscribed(accepted);
    await until(() => world.pulls.length > before);
    await wait();
    return socket!;
  };
  const wait = async () => {
    for (let i = 0; i < 6; i += 1) await settle();
  };
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 100 && !done(); i += 1) await settle();
    expect(done()).toBe(true);
  };

  it('pulls at once, opens one channel per issuer, and pulls that issuer when it is subscribed', async () => {
    await world.stored(1, EMPLOYER);
    await world.stored(2, BANK);
    await world.stored(3, EMPLOYER);
    await start();
    expect(world.pulls.map((p) => p.issuer).sort()).toEqual(['bank-a', 'employer-a']);
    expect(FakeSocket.to(EMPLOYER)).toHaveLength(1);
    expect(FakeSocket.to(BANK)).toHaveLength(1);
    world.pulls.length = 0;
    const socket = await subscribe(EMPLOYER, 2);
    expect(socket.subscriptions.map((s) => s.credentialId)).toEqual([jti(1), jti(3)]);
    expect(world.pulls).toEqual([{ issuer: 'employer-a', ids: [jti(1), jti(3)] }]);
    // and again after a reconnect
    socket.drop();
    await advance(1000);
    await wait();
    await subscribe(EMPLOYER, 2);
    expect(world.pulls).toHaveLength(2);
  });

  it('a connection that died without a word: noticed, reconnected, and that issuer pulled', async () => {
    const a = await world.stored(1, EMPLOYER);
    await world.stored(2, BANK);
    await start();
    const dead = await subscribe(EMPLOYER);
    world.statuses.set(jti(1), 'revoked'); // its message never arrives
    FakeSocket.autoPong = false;
    world.pulls.length = 0;
    await advance(PING_INTERVAL_MS + PONG_TIMEOUT_MS);
    expect(dead.closed).toBe(true);
    expect(world.pulls).toEqual([]);
    await advance(1000);
    await subscribe(EMPLOYER);
    expect(world.pulls).toEqual([{ issuer: 'employer-a', ids: [jti(1)] }]);
    expect((await statusOf(a))!.value).toBe('revoked');
  });

  it('an event leads to a pull of that one credential, announced from its signed status', async () => {
    const a = await world.stored(1);
    await world.stored(2);
    await start();
    const socket = await subscribe(EMPLOYER, 2);
    world.pulls.length = 0;
    world.statuses.set(jti(1), 'revoked');
    socket.changed(jti(1));
    await wait();
    expect(world.pulls).toEqual([{ issuer: 'employer-a', ids: [jti(1)] }]);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls[0]![0]).toMatchObject([{ credential: a, status: 'revoked' }]);
    expect((await statusOf(a))!.value).toBe('revoked');
  });

  it('an event that is not true changes nothing', async () => {
    const a = await world.stored(1);
    await start();
    const socket = await subscribe(EMPLOYER);
    socket.receive({ type: 'status-changed', credentialId: jti(1), status: 'revoked' });
    await wait();
    expect((await statusOf(a))!.value).toBe('valid');
    expect(announce).toHaveBeenLastCalledWith([]);
  });

  it('what a pull finds is not announced: the banner tells it', async () => {
    await world.stored(1);
    world.statuses.set(jti(1), 'revoked');
    await start();
    expect((await vault.history()).map((c) => c.seen)).toEqual([false]);
    expect(announce).not.toHaveBeenCalled();
  });

  it('no channel for credentials that are final, or samples', async () => {
    await world.stored(1, EMPLOYER, {
      value: 'revoked',
      checkedAt: '2026-11-29T08:00:00.000Z',
      keyChecked: true,
    });
    await world.stored(2, EMPLOYER, { value: 'superseded', checkedAt: '2026-11-29T08:00:00.000Z' });
    await vault.put(await newRecord({ credentialId: 'sample', issuer: EMPLOYER }));
    await start();
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('a lost device (Decision 087): the issuer names the credential, it becomes revoked with device_lost', async () => {
    const a = await world.stored(1, EMPLOYER);
    const b = await world.stored(2, EMPLOYER);
    await start();
    await until(() => FakeSocket.to(EMPLOYER).length === 1);
    const [socket] = FakeSocket.to(EMPLOYER);
    socket!.challenge();
    await until(() => socket!.sent.length === 1);
    socket!.subscribed(1, 0, [jti(1)]);
    await until(() => announce.mock.calls.length > 0);
    await wait();
    expect(await statusOf(a)).toMatchObject({
      value: 'revoked',
      reason: 'device_lost',
      keyChecked: true,
    });
    expect((await statusOf(b))!.value).toBe('valid');
    expect(announce.mock.calls.at(-1)![0]).toMatchObject([{ credential: a, status: 'revoked' }]);
    // a's key is final now: the channel is opened again for b alone
    await until(() => socket!.closed && FakeSocket.to(EMPLOYER).length === 1);
    const [again] = FakeSocket.to(EMPLOYER);
    again!.challenge();
    await until(() => again!.sent.length === 1);
    expect(again!.subscriptions.map((s) => s.credentialId)).toEqual([jti(2)]);
  });

  it('a revoked credential is asked about once: not deactivated, it is final from then on', async () => {
    const a = await world.stored(1, EMPLOYER, {
      value: 'revoked',
      checkedAt: '2026-11-29T08:00:00.000Z',
    });
    world.statuses.set(jti(1), 'revoked');
    await start();
    await until(() => FakeSocket.to(EMPLOYER).length === 1);
    const [socket] = FakeSocket.to(EMPLOYER);
    socket!.challenge();
    await until(() => socket!.sent.length === 1);
    expect(socket!.subscriptions.map((s) => s.credentialId)).toEqual([jti(1)]);
    socket!.subscribed(1, 0);
    await until(() => socket!.closed);
    await wait();
    const status = await statusOf(a);
    expect(status).toMatchObject({ value: 'revoked', keyChecked: true });
    expect(status!.reason).toBeUndefined();
    expect(FakeSocket.all).toHaveLength(1); // nothing left to listen for: not opened again
    expect(FakeSocket.to(EMPLOYER)).toHaveLength(0);
  });

  it('a revoked credential already known as deactivated keeps its reason when the issuer confirms revoked', () => {
    const known = {
      value: 'revoked' as const,
      checkedAt: '2026-12-13T08:00:00.000Z',
      reason: 'device_lost' as const,
      keyChecked: true as const,
    };
    expect(nextStatus(known, { value: 'revoked', checkedAt: '2026-12-13T09:00:00.000Z' })).toEqual({
      ...known,
      checkedAt: '2026-12-13T09:00:00.000Z',
    });
    expect(nextStatus(known, { value: 'valid', checkedAt: '2026-12-13T09:00:00.000Z' })).toBe(
      known,
    );
    expect(
      nextStatus(
        { value: 'superseded', checkedAt: known.checkedAt },
        { value: 'revoked', checkedAt: known.checkedAt, reason: 'device_lost' },
      ),
    ).toEqual({ value: 'revoked', checkedAt: known.checkedAt, reason: 'device_lost' });
  });

  it('a credential received or removed meanwhile: the channel follows', async () => {
    const a = await world.stored(1, EMPLOYER);
    await start();
    const before = FakeSocket.to(EMPLOYER)[0]!;
    const b = await world.stored(2, BANK);
    await wait();
    expect(FakeSocket.to(BANK)).toHaveLength(1);
    expect(FakeSocket.to(EMPLOYER)).toEqual([before]); // untouched
    const c = await world.stored(3, EMPLOYER);
    await wait();
    expect(before.closed).toBe(true);
    expect((await subscribe(EMPLOYER, 2)).subscriptions).toHaveLength(2);
    await vault.remove(b);
    await wait();
    expect(FakeSocket.to(BANK)).toHaveLength(0);
    await vault.remove(a);
    await vault.remove(c);
    await wait();
    expect(FakeSocket.open).toEqual([]);
  });

  it('stop(): every channel closed at once, running requests ended, nothing opens again', async () => {
    await world.stored(1, EMPLOYER);
    await world.stored(2, BANK);
    await start();
    const socket = await subscribe(EMPLOYER);
    stop();
    stop();
    expect(FakeSocket.open).toEqual([]);
    const requests = world.paths.length;
    socket.changed(jti(1));
    await world.stored(3, EMPLOYER);
    await advance(10 * MAX_RECONNECT_MS);
    await wait();
    expect(world.paths).toHaveLength(requests);
    expect(FakeSocket.open).toEqual([]);
  });

  it('stopped between the event and its answer: not announced, and left to the banner', async () => {
    await world.stored(1);
    await start();
    const socket = await subscribe(EMPLOYER);
    world.statuses.set(jti(1), 'revoked');
    const real = vault.applyStatuses;
    jest.spyOn(vault, 'applyStatuses').mockImplementation(async (...args) => {
      const changes = await real(...args);
      stop();
      return changes;
    });
    socket.changed(jti(1));
    await wait();
    expect(announce).not.toHaveBeenCalled();
    const [change] = await vault.history();
    expect(change!.seen).toBe(false);
    expect(announcing.has(change!.id)).toBe(false);
  });

  it('a vault that cannot be read: no channels', async () => {
    await world.stored(1);
    jest.spyOn(vault, 'statusTargets').mockRejectedValue(new vault.VaultStoreError());
    await start();
    expect(FakeSocket.all).toEqual([]);
  });

  it('stopped before the vault was read: no channels', async () => {
    await world.stored(1);
    stop = startStatusSync(announce);
    stop();
    await wait();
    expect(FakeSocket.all).toEqual([]);
  });
});

it('the sync is always on in the app', () => {
  jest.restoreAllMocks();
  expect(appInfo.statusSyncEnabled()).toBe(true);
});
