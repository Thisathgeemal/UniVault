/**
 * The verification history in the vault (Decision 090, src/vault/vault.ts): recordActivity() with the allow-list and
 * deny-list, encrypted storage (read only through the vault), deferred entries after a lock, delete, Clear all,
 * retention and its purge (on unlock), the size limit and the migration of a stored version 1 index.
 */
import * as SecureStore from 'expo-secure-store';
import { MAX_ENTRIES } from '../src/history/entry';
import { INDEX_ID } from '../src/vault/files';
import { serializeIndex } from '../src/vault/record';
import { open, seal, importKey } from '../src/vault/cipher';
import * as vault from '../src/vault/vault';
import { SECURE_ITEMS, SECURE_STORE_OPTIONS } from '../src/security/secure-items';
import { base64UrlToBytes } from '@univault/crypto-core';
import { DECLINED, newEntry, notSent, V1_SHARE, VERIFIER } from './history-helpers';
import { documentFiles, newRecord, readRaw, writeRaw } from './vault-helpers';

const NOW = Date.parse('2026-12-14T10:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

/** Decrypts the stored index the way the vault does (only to look inside in a test). */
async function storedIndex(): Promise<Record<string, unknown>> {
  const stored = await SecureStore.getItemAsync(SECURE_ITEMS.vaultKey, SECURE_STORE_OPTIONS);
  const key = await importKey(base64UrlToBytes(stored!));
  return JSON.parse(await open(key, INDEX_ID, readRaw(`${INDEX_ID}.json`))) as Record<
    string,
    unknown
  >;
}

/** Replaces the stored index's members (as an older app would have written them). */
async function writeIndex(members: Record<string, unknown>): Promise<void> {
  const current = await storedIndex();
  const stored = await SecureStore.getItemAsync(SECURE_ITEMS.vaultKey, SECURE_STORE_OPTIONS);
  const key = await importKey(base64UrlToBytes(stored!));
  const text = JSON.stringify({ ...current, ...members });
  writeRaw(`${INDEX_ID}.json`, await seal(key, INDEX_ID, text));
}

beforeEach(() => {
  vault.openVault();
});

describe('recordActivity()', () => {
  it('stores an entry (newest first), with an id and the time; claim NAMES only, encrypted on disk', async () => {
    const first = await vault.recordActivity(newEntry(), { now: () => NOW - 1000 });
    const second = await vault.recordActivity(DECLINED, { now: () => NOW });
    expect(first.deferred).toBe(false);
    expect(first.entry.id).toMatch(/^[0-9a-f]{32}$/);
    expect(first.entry.createdAt).toBe(new Date(NOW - 1000).toISOString());
    const entries = await vault.activity();
    expect(entries.map((e) => e.id)).toEqual([second.entry.id, first.entry.id]);
    expect(entries[1]).toMatchObject({
      v: 2,
      kind: 'shared',
      verifier: VERIFIER,
      sharedClaimNames: ['full_name', 'employee_id'],
      withheldOptionalClaimNames: ['designation'],
      migratedFrom: null,
    });
    // on disk: ciphertext only (the names of the verifier and claims nowhere in the files)
    const files = JSON.stringify(documentFiles());
    for (const text of [VERIFIER.displayName, VERIFIER.legalName, 'full_name', 'designation'])
      expect(files).not.toContain(text);
    expect(Object.keys(await storedIndex())).toContain('activity');
  });

  it('a given time is kept', async () => {
    const { entry } = await vault.recordActivity(newEntry({ createdAt: daysAgo(1) }));
    expect(entry.createdAt).toBe(daysAgo(1));
  });

  it.each<[string, unknown]>([
    ['a claim value', newEntry({ sharedClaimNames: ['Zyx Request Person'] })],
    ['a member not on the allow-list', { ...newEntry(), presentation: 'eyJ.x.y' }],
    [
      'a JWT-like verifier name',
      newEntry({ verifier: { ...VERIFIER, displayName: 'eyJhbGciOiJFUzI1NiJ9.eyJ4IjoxfQ.c2ln' } }),
    ],
    [
      'a nonce-like legal name',
      newEntry({ verifier: { ...VERIFIER, legalName: 'Nonce-fixture-0123456789-0123456789' } }),
    ],
    ['a NIC', newEntry({ verifier: { ...VERIFIER, legalName: '912345678V' } })],
    [
      'an e-mail address',
      newEntry({ credentials: [{ type: 'KYCCredential', issuerName: 'a@b.lk', vaultId: null }] }),
    ],
    ['a phone number', newEntry({ verifier: { ...VERIFIER, displayNameSi: '0771234567' } })],
  ])('refuses %s (TypeError naming no value); nothing is written', async (_label, entry) => {
    const error = await vault.recordActivity(entry as never).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TypeError);
    expect(String(error)).not.toMatch(/Zyx|eyJ|Nonce|912345678|a@b|077/);
    expect(await vault.activity()).toEqual([]);
  });

  it('while locked: deferred in memory (nothing on disk), written after the next unlock; a wipe drops it', async () => {
    vault.closeVault();
    const { deferred, entry } = await vault.recordActivity(notSent('app_locked'));
    expect(deferred).toBe(true);
    expect(vault.deferredActivityCount()).toBe(1);
    expect(documentFiles()).toEqual({});
    vault.openVault();
    await vault.onUnlocked();
    expect(vault.deferredActivityCount()).toBe(0);
    expect((await vault.activity()).map((e) => e.id)).toEqual([entry.id]);
    // the next one written while unlocked takes any waiting ones along
    vault.closeVault();
    await vault.recordActivity(DECLINED);
    vault.openVault();
    await vault.recordActivity(newEntry());
    expect(await vault.activity()).toHaveLength(3);
    vault.closeVault();
    await vault.recordActivity(DECLINED);
    await vault.wipe();
    expect(vault.deferredActivityCount()).toBe(0);
  });

  it('a lock while it is being written: deferred, not lost', async () => {
    const recording = vault.recordActivity(DECLINED);
    vault.closeVault();
    expect((await recording).deferred).toBe(true);
    expect(vault.deferredActivityCount()).toBe(1);
  });

  it('a vault failure: thrown, and what was waiting stays waiting', async () => {
    vault.closeVault();
    await vault.recordActivity(DECLINED);
    vault.openVault();
    jest.spyOn(SecureStore, 'getItemAsync').mockRejectedValueOnce(new Error('store down'));
    await expect(vault.recordActivity(newEntry())).rejects.toBeInstanceOf(vault.VaultStoreError);
    expect(vault.deferredActivityCount()).toBe(1);
  });

  it(`keeps at most ${MAX_ENTRIES} entries: the oldest go`, async () => {
    vault.closeVault();
    for (let i = 0; i < MAX_ENTRIES; i += 1)
      await vault.recordActivity(newEntry({ createdAt: daysAgo(100 - i / 10) }));
    vault.openVault();
    await vault.onUnlocked(() => NOW);
    const { entry: newest } = await vault.recordActivity(DECLINED);
    const entries = await vault.activity();
    expect(entries).toHaveLength(MAX_ENTRIES);
    expect(entries[0]!.id).toBe(newest.id);
  });

  it('an entry already older than the retention is not written', async () => {
    await vault.setHistoryRetention('3m', NOW);
    await vault.recordActivity(newEntry({ createdAt: daysAgo(200) }));
    expect(await vault.activity()).toEqual([]);
  });
});

describe('delete, Clear all, retention', () => {
  it('deleteActivity(): one entry; false for an unknown id or an empty vault', async () => {
    expect(await vault.deleteActivity('c'.repeat(32))).toBe(false); // no key yet
    const { entry } = await vault.recordActivity(newEntry());
    const { entry: kept } = await vault.recordActivity(DECLINED);
    expect(await vault.deleteActivity('c'.repeat(32))).toBe(false);
    expect(await vault.deleteActivity(entry.id)).toBe(true);
    expect((await vault.activity()).map((e) => e.id)).toEqual([kept.id]);
  });

  it('clearHistory(): every entry and every status change; deferred ones too; nothing to clear is fine', async () => {
    await vault.clearHistory(); // no key yet
    await vault.recordActivity(newEntry());
    const id = await vault.put(await newRecord());
    await vault.applyStatuses([
      { ...(await vault.statusTargets())[0]!, id, value: 'revoked', checkedAt: daysAgo(1) },
    ]);
    expect(await vault.history()).toHaveLength(1);
    vault.closeVault();
    await vault.recordActivity(DECLINED);
    vault.openVault();
    await vault.clearHistory();
    expect(await vault.activity()).toEqual([]);
    expect(await vault.history()).toEqual([]);
    expect(vault.deferredActivityCount()).toBe(0);
    await vault.clearHistory(); // nothing left: no save
    expect(await vault.list()).toHaveLength(1); // the credential itself stays
  });

  it('retention: 12 months by default; set, read back, and what is now too old is deleted at once', async () => {
    expect(await vault.historyRetention()).toBe('12m'); // no key yet
    await vault.recordActivity(newEntry({ createdAt: daysAgo(300) }));
    await vault.recordActivity(newEntry({ createdAt: daysAgo(10) }));
    expect(await vault.historyRetention()).toBe('12m');
    await vault.setHistoryRetention('6m', NOW);
    expect(await vault.historyRetention()).toBe('6m');
    expect((await vault.activity()).map((e) => e.createdAt)).toEqual([daysAgo(10)]);
    await vault.setHistoryRetention('forever', NOW);
    expect(await vault.historyRetention()).toBe('forever');
    await expect(vault.setHistoryRetention('5y' as never)).rejects.toThrow(TypeError);
  });

  it('the purge on unlock: entries and status changes past the retention go; none: nothing written', async () => {
    expect(await vault.purgeHistory(NOW)).toBe(0); // no key yet
    await vault.setHistoryRetention('forever', NOW);
    await vault.recordActivity(newEntry({ createdAt: daysAgo(400) }));
    await vault.recordActivity(newEntry({ createdAt: daysAgo(5) }));
    const id = await vault.put(await newRecord());
    const [target] = await vault.statusTargets();
    await vault.applyStatuses([{ ...target!, id, value: 'revoked', checkedAt: daysAgo(400) }]);
    await writeIndex({ retention: '12m' }); // as if set earlier
    const version = (await storedIndex()).indexVersion;
    await vault.onUnlocked(() => NOW);
    expect((await vault.activity()).map((e) => e.createdAt)).toEqual([daysAgo(5)]);
    expect(await vault.history()).toEqual([]);
    const after = (await storedIndex()).indexVersion;
    expect(after).toBe((version as number) + 1);
    expect(await vault.purgeHistory(NOW)).toBe(0);
    expect((await storedIndex()).indexVersion).toBe(after); // nothing to purge: not saved again
  });

  it('onUnlocked() never rejects: locked again, or a failing store', async () => {
    vault.closeVault();
    await expect(vault.onUnlocked()).resolves.toBeUndefined();
    vault.openVault();
    await vault.recordActivity(newEntry());
    vault.closeVault();
    await vault.recordActivity(DECLINED);
    vault.openVault();
    // the deferred write fails (the purge after it works): the entry keeps waiting
    jest.spyOn(SecureStore, 'getItemAsync').mockRejectedValueOnce(new Error('store down'));
    await expect(vault.onUnlocked()).resolves.toBeUndefined();
    expect(vault.deferredActivityCount()).toBe(1);
    // the purge fails too: still no rejection
    jest
      .spyOn(SecureStore, 'getItemAsync')
      .mockRejectedValueOnce(new Error('store down'))
      .mockRejectedValueOnce(new Error('store down'));
    await expect(vault.onUnlocked()).resolves.toBeUndefined();
  });
});

describe('a stored version 1 history', () => {
  it('is migrated when read, kept, and written back as version 2 at the next save', async () => {
    await vault.recordActivity(newEntry({ createdAt: daysAgo(1) }));
    await writeIndex({ shares: [{ ...V1_SHARE, at: daysAgo(3) }] });
    const entries = await vault.activity();
    expect(entries.map((e) => [e.kind, e.outcome, e.migratedFrom])).toEqual([
      ['shared', 'accepted', null],
      ['shared', 'delivered_unknown', 1],
    ]);
    await vault.recordActivity(DECLINED);
    const stored = await storedIndex();
    expect(stored.shares).toBeUndefined();
    expect((stored.activity as unknown[]).length).toBe(3);
  });

  it('the index file holds no plaintext before or after', async () => {
    await vault.recordActivity(newEntry());
    await writeIndex({ shares: [V1_SHARE] });
    await vault.recordActivity(DECLINED);
    expect(readRaw(`${INDEX_ID}.json`)).not.toContain('Zyx');
    expect(serializeIndex(1, [])).toBe('{"v":1,"indexVersion":1,"entries":[]}');
  });
});
