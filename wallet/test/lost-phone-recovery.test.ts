/**
 * Recovering credentials from a lost phone, holder side (FR-WAL-04, Decision 091; src/recovery): the request key in
 * the secure store, the signed poll (proof contents), the items per organisation, the restore through the NORMAL
 * receive path (a new key per credential, verification, vault) for several issuers, a partial failure and its retry,
 * cancel, expiry, offline, the History entry, the lock, and nothing secret logged or stored. The screens:
 * test/lost-phone-recovery-ui.test.tsx. The backend: backend/test/recovery-requests.test.ts.
 */
import * as appInfo from '../src/config/app-info';
import {
  checkRecovery,
  closeRecoveryRequest,
  dropRecoveryOffers,
  FIRST_BACKOFF_MS,
  forgetRecoveryRequest,
  getRecoveryState,
  loadRecovery,
  restoreRecovered,
  startRecoveryRequest,
} from '../src/recovery/recovery';
import { isRecoveryRecord, readPollAnswer } from '../src/recovery/record';
import * as keys from '../src/security/keys';
import * as vault from '../src/vault/vault';
import { CODE, DEACTIVATED_AT, FakeMailbox, MAILBOX, PLATFORM_API } from './recovery-helpers';
import { secureStore } from './setup-state';

// the minimum time of the progress screen is tested with the screen
jest.mock('../src/lib/timing', () => ({
  ...jest.requireActual<object>('../src/lib/timing'),
  PROCESSING_MIN_MS: 0,
}));

const realFetch = globalThis.fetch;
const ORIGINAL_API = process.env.EXPO_PUBLIC_API_BASE_URL;
let mailbox: FakeMailbox;
let logged: unknown[][];

beforeEach(() => {
  process.env.EXPO_PUBLIC_API_BASE_URL = PLATFORM_API;
  mailbox = new FakeMailbox();
  globalThis.fetch = mailbox.fetch as unknown as typeof fetch;
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
  vault.openVault();
  logged = [];
  for (const level of ['log', 'info', 'debug'] as const)
    jest.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (ORIGINAL_API === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
  else process.env.EXPO_PUBLIC_API_BASE_URL = ORIGINAL_API;
  jest.restoreAllMocks();
});

/** The public members a proof or a create carries. */
const publicOf = async (kid: string) => {
  const { kty, crv, x, y } = await keys.getPublicJwk(kid);
  return { kty, crv, x, y };
};
const recoveryKeys = async () => (await keys.listKeys()).filter((k) => k.purpose === 'recovery');
const credentialKeys = async () =>
  (await keys.listKeys()).filter((k) => k.purpose === 'credential');
const polls = () => mailbox.requests.filter((r) => r.method === 'GET' && r.url.startsWith(MAILBOX));

async function started() {
  expect(await startRecoveryRequest()).toBeNull();
  return getRecoveryState().record!;
}

describe('creating a request', () => {
  it('makes a NEW ES256 request key (purpose recovery) in the secure store and sends only its public JWK', async () => {
    const record = await started();
    const [key] = await recoveryKeys();
    expect(key).toBeDefined();
    expect(record).toMatchObject({
      kid: key!.kid,
      requestId: mailbox.requestId,
      publicCode: CODE,
      status: 'open',
    });
    expect(Object.keys(mailbox.creates[0]!.request_public_jwk as object).sort()).toEqual([
      'crv',
      'kty',
      'x',
      'y',
    ]);
    expect(mailbox.creates[0]!.request_public_jwk).toEqual(await publicOf(key!.kid));
    // the record is kept in the vault (encrypted index), never the key's private part
    expect(await vault.recoveryRequest()).toEqual(record);
    expect(JSON.stringify(record)).not.toMatch(/"d"/);
  });

  it.each([
    ['offline', 'network'],
    [503, 'network'],
    [400, 'failed'],
  ] as const)(
    'a failed create (%s) deletes the new key and keeps nothing',
    async (answer, problem) => {
      mailbox.createAnswer = answer;
      expect(await startRecoveryRequest()).toBe(problem);
      expect(await recoveryKeys()).toEqual([]);
      expect(await vault.recoveryRequest()).toBeNull();
    },
  );

  it('without an API address the wallet says so and keeps nothing', async () => {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    expect(await startRecoveryRequest()).toBe('not-configured');
    expect(await recoveryKeys()).toEqual([]);
    expect(mailbox.requests).toEqual([]);
  });
});

describe('the signed poll', () => {
  it('proves the request key: typ dpop+jwt, ES256, the public jwk, htm GET, the exact htu, iat now, a fresh jti', async () => {
    const record = await started();
    await checkRecovery();
    await checkRecovery({ force: true });
    expect(polls()).toHaveLength(2);
    const [first, second] = mailbox.proofs;
    expect(first!.header).toEqual({
      typ: 'dpop+jwt',
      alg: 'ES256',
      jwk: await publicOf(record.kid!),
    });
    expect(Object.keys(first!.payload).sort()).toEqual(['htm', 'htu', 'iat', 'jti']);
    expect(first!.payload).toMatchObject({ htm: 'GET', htu: `${MAILBOX}/${record.requestId}` });
    expect(Math.abs(Number(first!.payload.iat) - Date.now() / 1000)).toBeLessThan(5);
    expect(String(first!.payload.jti)).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(second!.payload.jti).not.toBe(first!.payload.jti);
    expect(getRecoveryState().problem).toBeNull();
  });

  it('shows each organisation: opened, then approved with an offer in memory only', async () => {
    const item = mailbox.add('Serendib Trading');
    await started();
    await checkRecovery();
    expect(getRecoveryState().record!.items).toEqual([
      expect.objectContaining({
        itemId: item.itemId,
        issuerName: 'Serendib Trading',
        caseStatus: 'opened',
        restored: false,
      }),
    ]);
    expect(getRecoveryState().ready).toEqual([]);

    const issuer = mailbox.approve(item);
    await checkRecovery({ force: true });
    expect(getRecoveryState().ready).toEqual([item.itemId]);
    const kept = await vault.recoveryRequest();
    expect(kept!.items[0]).toMatchObject({ caseStatus: 'approved', deactivatedAt: DEACTIVATED_AT });
    // the offer's one-time code is never stored
    expect(JSON.stringify(kept)).not.toContain(issuer.code);
    expect(JSON.stringify([...secureStore.values()])).not.toContain(issuer.code);
  });

  it('a refused proof (401) is a failure, not an empty list', async () => {
    mailbox.add('Serendib Trading');
    await started();
    mailbox.pollAnswer = 401;
    await checkRecovery();
    expect(getRecoveryState().problem).toBe('failed');
  });

  it('offline: the last known state stays, with the problem; then a growing pause, which pull to refresh skips', async () => {
    const item = mailbox.add('Serendib Trading');
    await started();
    await checkRecovery();
    mailbox.pollAnswer = 'offline';
    let now = Date.now();
    await checkRecovery({ force: true, now: () => now });
    expect(getRecoveryState().problem).toBe('network');
    expect(getRecoveryState().record!.items[0]!.itemId).toBe(item.itemId);
    const count = polls().length;
    now += FIRST_BACKOFF_MS - 1;
    await checkRecovery({ now: () => now }); // during the pause: nothing sent
    expect(polls()).toHaveLength(count);
    await checkRecovery({ force: true, now: () => now }); // pull to refresh
    expect(polls()).toHaveLength(count + 1);
    now += 2 * FIRST_BACKOFF_MS; // the pause doubled
    mailbox.pollAnswer = null;
    await checkRecovery({ now: () => now });
    expect(getRecoveryState().problem).toBeNull();
  });

  it('answers that are not what the API promises are refused as a whole', () => {
    const good = { status: 'open', expires_at: new Date().toISOString(), items: [] };
    expect(readPollAnswer(JSON.stringify(good))).not.toBeNull();
    for (const bad of [
      '[]',
      'not json',
      JSON.stringify({ ...good, status: 'closed' }),
      JSON.stringify({ ...good, items: [{ item_id: 'x' }] }),
      JSON.stringify({ ...good, items: Array.from({ length: 51 }, () => ({})) }),
    ])
      expect(readPollAnswer(bad)).toBeNull();
    // an offer that is not a credential offer is dropped (never followed)
    const answer = readPollAnswer(
      JSON.stringify({
        ...good,
        items: [
          {
            item_id: 'A'.repeat(22),
            issuer_name: 'Serendib Trading',
            credential_type: 'EmploymentCredential',
            case_status: 'approved',
            offer: 'https://evil.example/offer',
            restored: false,
            replaced: null,
          },
        ],
      }),
    );
    expect(answer!.items[0]!.offer).toBeNull();
  });
});

describe('restoring', () => {
  it('several issuers: each through the normal receive path with its OWN new key, verified, in the vault, with a History entry', async () => {
    const employer = mailbox.add('Serendib Trading');
    const bank = mailbox.add('Lanka Bank');
    await started();
    mailbox.approve(employer);
    mailbox.approve(bank);
    await checkRecovery();
    expect(getRecoveryState().ready.sort()).toEqual([employer.itemId, bank.itemId].sort());

    await restoreRecovered();
    const state = getRecoveryState();
    expect(state.results).toEqual({
      [employer.itemId]: { state: 'restored' },
      [bank.itemId]: { state: 'restored' },
    });
    // the normal path: token, nonce, credential at each issuer
    for (const issuer of mailbox.issuers) {
      expect(issuer.count('token')).toBe(1);
      expect(issuer.count('credential')).toBe(1);
    }
    const credentialKids = (await credentialKeys()).map((k) => k.kid);
    expect(new Set(credentialKids).size).toBe(2);
    expect(credentialKids).not.toContain(state.record!.kid);
    const stored = await vault.list();
    expect(stored).toHaveLength(2);
    for (const item of state.record!.items) {
      expect(item).toMatchObject({ restored: true, caseStatus: 'completed' });
      expect(stored.map((s) => s.id)).toContain(item.vaultId);
    }
    // History: kind recovery, the organisation's name and the credential's type, nothing else
    const entries = (await vault.activity()).filter((e) => e.kind === 'recovery');
    expect(entries.map((e) => e.verifier.displayName).sort()).toEqual([
      'Lanka Bank',
      'Serendib Trading',
    ]);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        outcome: null,
        template: null,
        sharedClaimNames: [],
        withheldOptionalClaimNames: [],
      });
      expect(entry.credentials[0]).toMatchObject({ type: 'EmploymentCredential' });
    }
    expect(JSON.stringify(entries)).not.toContain(CODE);
  });

  it('a partial failure: the other credential is restored; Try again gets a fresh offer and restores it', async () => {
    const employer = mailbox.add('Serendib Trading');
    const bank = mailbox.add('Lanka Bank');
    await started();
    mailbox.approve(employer);
    const failing = mailbox.approve(bank);
    failing.on('token', () => ({ status: 400, json: { error: 'invalid_grant' } }));
    await checkRecovery();
    await restoreRecovered();
    expect(getRecoveryState().results).toEqual({
      [employer.itemId]: { state: 'restored' },
      [bank.itemId]: { state: 'failed', reason: 'used' },
    });
    // the failed one's key was deleted; one credential key left
    expect(await credentialKeys()).toHaveLength(1);
    expect(getRecoveryState().ready).toEqual([]);

    // the platform mints a fresh offer on the next poll
    mailbox.approve(bank);
    await checkRecovery({ force: true });
    expect(getRecoveryState().ready).toEqual([bank.itemId]);
    await restoreRecovered();
    expect(getRecoveryState().results[bank.itemId]).toEqual({ state: 'restored' });
    expect(await vault.list()).toHaveLength(2);
  });

  it('a lock drops the offers in memory and stops a restore', async () => {
    const item = mailbox.add('Serendib Trading');
    await started();
    mailbox.approve(item);
    await checkRecovery();
    expect(getRecoveryState().ready).toHaveLength(1);
    dropRecoveryOffers();
    expect(getRecoveryState().ready).toEqual([]);
    await restoreRecovered(); // nothing to restore
    expect(mailbox.issuers[0]!.count('token')).toBe(0);
    // the record stays in the vault for the next unlock
    await loadRecovery();
    expect(getRecoveryState().record!.items[0]!.itemId).toBe(item.itemId);
  });
});

describe('ending a request', () => {
  it('Cancel: a POST with a proof (htm POST, …/cancel), cancelled, the request key deleted', async () => {
    const record = await started();
    expect(await closeRecoveryRequest()).toBeNull();
    const proof = mailbox.proofs.at(-1)!;
    expect(proof.payload).toMatchObject({
      htm: 'POST',
      htu: `${MAILBOX}/${record.requestId}/cancel`,
    });
    expect(getRecoveryState().record).toMatchObject({ status: 'cancelled', kid: null });
    expect(await recoveryKeys()).toEqual([]);
    expect(await vault.recoveryRequest()).toMatchObject({ status: 'cancelled', kid: null });
    // an ended request makes no more requests
    const count = mailbox.requests.length;
    await checkRecovery({ force: true });
    expect(mailbox.requests).toHaveLength(count);
    await forgetRecoveryRequest();
    expect(await vault.recoveryRequest()).toBeNull();
  });

  it('Finish after restoring: fulfilled, key deleted', async () => {
    const item = mailbox.add('Serendib Trading');
    await started();
    mailbox.approve(item);
    await checkRecovery();
    await restoreRecovered();
    expect(await closeRecoveryRequest()).toBeNull();
    expect(getRecoveryState().record).toMatchObject({ status: 'fulfilled', kid: null });
    expect(await recoveryKeys()).toEqual([]);
  });

  it('expiry: an unknown request (404) ends as expired and its key is deleted', async () => {
    await started();
    mailbox.pollAnswer = 404;
    await checkRecovery();
    expect(getRecoveryState().record).toMatchObject({ status: 'expired', kid: null });
    expect(await recoveryKeys()).toEqual([]);
  });

  it('expiry past the date: found at load, without asking the platform', async () => {
    await started();
    const count = mailbox.requests.length;
    await loadRecovery(Date.now() + 8 * 24 * 3600_000);
    expect(getRecoveryState().record).toMatchObject({ status: 'expired', kid: null });
    expect(await recoveryKeys()).toEqual([]);
    expect(mailbox.requests).toHaveLength(count);
  });
});

describe('edge cases', () => {
  it('without a request nothing is checked, closed or deleted', async () => {
    await checkRecovery({ force: true });
    expect(await closeRecoveryRequest()).toBeNull();
    expect(mailbox.requests).toEqual([]);
  });

  it('a locked vault at load: NOT loaded (no new request offered), "locked"; the next load clears it', async () => {
    await started();
    vault.closeVault();
    await loadRecovery();
    expect(getRecoveryState()).toMatchObject({ loaded: false, record: null, problem: 'locked' });
    const count = mailbox.requests.length;
    vault.openVault();
    await loadRecovery();
    expect(getRecoveryState()).toMatchObject({
      loaded: true,
      problem: null,
      record: { status: 'open' },
    });
    expect(mailbox.requests).toHaveLength(count);
  });

  it('a vault locked while checking: the answer is dropped, nothing is ready, the next check repeats it', async () => {
    const item = mailbox.add('Serendib Trading');
    await started();
    mailbox.approve(item);
    vault.closeVault();
    await checkRecovery({ force: true });
    expect(getRecoveryState()).toMatchObject({ problem: 'locked', ready: [], checking: false });
    vault.openVault();
    await checkRecovery({ force: true });
    expect(getRecoveryState().ready).toEqual([item.itemId]);
  });

  it('a request past its date found by a check ends as expired without asking the platform', async () => {
    await started();
    const count = mailbox.requests.length;
    await checkRecovery({ now: () => Date.now() + 8 * 24 * 3600_000 });
    expect(getRecoveryState().record).toMatchObject({ status: 'expired', kid: null });
    expect(await recoveryKeys()).toEqual([]);
    expect(mailbox.requests).toHaveLength(count);
  });

  it('a request the platform reports as finished ends here too, and its key is deleted', async () => {
    await started();
    mailbox.status = 'fulfilled';
    await checkRecovery();
    expect(getRecoveryState().record).toMatchObject({ status: 'fulfilled', kid: null });
    expect(await recoveryKeys()).toEqual([]);
  });

  it('Cancel without an answer keeps the request open with its key, and says why', async () => {
    await started();
    mailbox.cancelAnswer = 'offline';
    expect(await closeRecoveryRequest()).toBe('network');
    mailbox.cancelAnswer = 500;
    expect(await closeRecoveryRequest()).toBe('network');
    expect(getRecoveryState().record).toMatchObject({ status: 'open' });
    expect(await recoveryKeys()).toHaveLength(1);
  });

  it('Cancel of a request the platform no longer knows (404) ends it as expired', async () => {
    await started();
    mailbox.cancelAnswer = 404;
    expect(await closeRecoveryRequest()).toBeNull();
    expect(getRecoveryState().record).toMatchObject({ status: 'expired', kid: null });
  });

  it('forgetting an OPEN request deletes its key as well', async () => {
    await started();
    await forgetRecoveryRequest();
    expect(getRecoveryState().record).toBeNull();
    expect(await recoveryKeys()).toEqual([]);
    expect(await vault.recoveryRequest()).toBeNull();
  });

  it('a key that cannot be deleted does not stop a failed start, an ending or forgetting', async () => {
    const deleteKey = jest.spyOn(keys, 'deleteKey').mockRejectedValue(new Error('store'));
    mailbox.createAnswer = 400;
    expect(await startRecoveryRequest()).toBe('failed');
    mailbox.createAnswer = null;
    await started();
    expect(await closeRecoveryRequest()).toBeNull();
    expect(getRecoveryState().record).toMatchObject({ status: 'cancelled', kid: null });
    deleteKey.mockRestore();
    mailbox.status = 'open';
    await forgetRecoveryRequest();
    await started();
    jest.spyOn(keys, 'deleteKey').mockRejectedValue(new Error('store'));
    await forgetRecoveryRequest();
    expect(getRecoveryState().record).toBeNull();
  });

  it('a restore whose vault save fails still restores the credential (the next check repairs the list)', async () => {
    const item = mailbox.add('Serendib Trading');
    await started();
    mailbox.approve(item);
    await checkRecovery();
    jest.spyOn(vault, 'saveRecoveryRequest').mockRejectedValueOnce(new Error('locked'));
    await restoreRecovered();
    expect(getRecoveryState().results[item.itemId]).toEqual({ state: 'restored' });
  });

  it('answers that break the API’s promise are refused: create, poll and cancel', async () => {
    mailbox.createBody = { id: 'not-a-uuid', public_code: CODE, expires_at: 'soon' };
    expect(await startRecoveryRequest()).toBe('failed');
    expect(await recoveryKeys()).toEqual([]);
    mailbox.createBody = null;
    await started();
    mailbox.pollBody = { status: 'open', items: 'none' };
    await checkRecovery({ force: true });
    expect(getRecoveryState().problem).toBe('failed');
    mailbox.cancelBody = { status: 'gone' };
    expect(await closeRecoveryRequest()).toBe('failed');
    expect(getRecoveryState().record).toMatchObject({ status: 'open' });
  });

  it('without an API address a check and a cancel say "not configured" and keep the request', async () => {
    await started();
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    const count = mailbox.requests.length;
    await checkRecovery({ force: true });
    expect(getRecoveryState().problem).toBe('not-configured');
    expect(await closeRecoveryRequest()).toBe('not-configured');
    expect(mailbox.requests).toHaveLength(count);
    expect(getRecoveryState().record).toMatchObject({ status: 'open' });
  });
});

describe('privacy', () => {
  it('the vault refuses a record outside the allow-list', async () => {
    const record = await started();
    expect(isRecoveryRecord({ ...record, offer: 'openid-credential-offer://x' })).toBe(false);
    await expect(
      vault.saveRecoveryRequest({ ...record, offer: 'x' } as unknown as typeof record),
    ).rejects.toThrow(TypeError);
  });

  it('nothing is logged: no code, offer, key, token or credential', async () => {
    const employer = mailbox.add('Serendib Trading');
    const record = await started();
    mailbox.approve(employer);
    await checkRecovery();
    await restoreRecovered();
    await closeRecoveryRequest();
    const text = JSON.stringify(logged);
    for (const secret of [CODE, record.requestId, ...mailbox.secrets()])
      expect(text).not.toContain(secret);
    expect(logged).toEqual([]);
  });
});
