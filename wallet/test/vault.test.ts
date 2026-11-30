/**
 * The credential vault (src/vault, Decision 028): AES-256-GCM known-answer vectors through
 * expo-crypto's JavaScript layer (its WebCrypto backend in Jest; the native one is checked on the
 * phone by the self-test), file format, nonces, associated data, locking, cache, index, atomic
 * writes, unreadable records, the key, wiping, and that no plaintext is ever written or logged.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { decodeSdJwt } from '@univault/crypto-core';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { createDecipheriv } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCredentialSections } from '../src/credentials/sections';
import * as cryptoSetup from '../src/lib/crypto-setup';
import { readSecurityStatus } from '../src/onboarding/security-setup';
import * as keys from '../src/security/keys';
import { SECURE_ITEMS, SECURE_STORE_OPTIONS } from '../src/security/secure-items';
import { ensureInstallation, resetWallet } from '../src/security/wallet-reset';
import * as cipher from '../src/vault/cipher';
import { gcmDecrypt, gcmEncrypt, importKey, open, seal } from '../src/vault/cipher';
import {
  addMixedSamples,
  addSampleCredential,
  corruptOneRecord,
  runVaultSelfTest,
  showRawFile,
} from '../src/vault/dev-tools';
import {
  VaultKeyMissing,
  VaultLockedError,
  VaultRecordUnreadable,
  VaultRolledBack,
  VaultStoreError,
} from '../src/vault/errors';
import { GCM_VECTORS } from '../src/vault/gcm-vectors';
import { parseIndex, parseRecord } from '../src/vault/record';
import * as vault from '../src/vault/vault';
import { PREFERENCE_KEYS } from '../src/lib/preferences';
import { secureStore, seedOnboardedWithoutSecurity, seedPinWithoutKey } from './setup-state';
import {
  deleteRaw,
  documentFiles,
  newRecord,
  readRaw,
  SECRETS,
  STATUS,
  vaultFileNames,
  writeRaw,
} from './vault-helpers';

const setItem = SecureStore.setItemAsync as jest.Mock;
const getItem = SecureStore.getItemAsync as jest.Mock;
const realSet = setItem.getMockImplementation()!;
const realGet = getItem.getMockImplementation()!;
const storedKey = () => secureStore.get(SECURE_ITEMS.vaultKey);
const rawKey = () => Buffer.from(storedKey()!, 'base64url');

/** Decrypts a vault file independently (Node's crypto). */
function nodeDecrypt(name: string, key = rawKey()): string {
  const { id, iv, ct } = JSON.parse(readRaw(name)) as Record<string, string>;
  const sealed = Buffer.from(ct!, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv!, 'base64url'));
  decipher.setAAD(Buffer.from(`univault-vault|v1|${id}`));
  decipher.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]).toString();
}

beforeEach(() => vault.openVault());
afterEach(() => {
  setItem.mockImplementation(realSet);
  getItem.mockImplementation(realGet);
  jest.restoreAllMocks();
});

describe('AES-256-GCM known-answer vectors', () => {
  it.each(GCM_VECTORS.map((v) => [v.name, v] as const))('%s', async (_name, v) => {
    const key = await importKey(hexToBytes(v.key));
    const [iv, aad] = [hexToBytes(v.iv), hexToBytes(v.aad)];
    const sealed = await gcmEncrypt(key, iv, hexToBytes(v.plaintext), aad);
    expect(bytesToHex(sealed)).toBe(v.ciphertext + v.tag);
    const opened = await gcmDecrypt(key, iv, hexToBytes(v.ciphertext + v.tag), aad);
    expect(bytesToHex(new Uint8Array(opened))).toBe(v.plaintext);
    // a wrong tag, and (case 16) missing associated data, are refused
    const wrong = hexToBytes(v.ciphertext + v.tag);
    wrong[wrong.length - 1]! ^= 1;
    await expect(gcmDecrypt(key, iv, wrong, aad)).rejects.toBeDefined();
    if (v.aad) {
      const noAad = gcmDecrypt(key, iv, hexToBytes(v.ciphertext + v.tag), new Uint8Array());
      await expect(noAad).rejects.toBeDefined();
    }
  });
});

describe('file encryption', () => {
  const ID = 'a'.repeat(32);
  const OTHER = 'b'.repeat(32);
  const newKey = () => importKey(cryptoSetup.secureRandomBytes(32));

  it('round trip; { v, alg, id, iv, ct } in base64url', async () => {
    const key = await newKey();
    const content = await seal(key, ID, 'text ආයුබෝවන්');
    const envelope = JSON.parse(content) as Record<string, string>;
    expect(Object.keys(envelope)).toEqual(['v', 'alg', 'id', 'iv', 'ct']);
    expect(envelope).toMatchObject({ v: 1, alg: 'A256GCM', id: ID });
    expect(envelope.iv).toMatch(/^[A-Za-z0-9_-]{16}$/); // 12 bytes
    expect(envelope.ct).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(await open(key, ID, content)).toBe('text ආයුබෝවන්');
  });

  it('a wrong key fails', async () => {
    const content = await seal(await newKey(), ID, 'text');
    await expect(open(await newKey(), ID, content)).rejects.toThrow(VaultRecordUnreadable);
  });

  const flip = (text: string, index: number) => {
    const bytes = Buffer.from(text, 'base64url');
    bytes[index < 0 ? bytes.length + index : index]! ^= 1;
    return bytes.toString('base64url');
  };
  it.each<[string, (e: Record<string, unknown>) => unknown]>([
    ['ciphertext', (e) => ({ ...e, ct: flip(e.ct as string, 0) })],
    ['tag', (e) => ({ ...e, ct: flip(e.ct as string, -1) })],
    ['iv', (e) => ({ ...e, iv: flip(e.iv as string, 0) })],
    ['iv length', (e) => ({ ...e, iv: 'AAAA' })],
    ['ct too short', (e) => ({ ...e, ct: 'AAAA' })],
    ['version', (e) => ({ ...e, v: 2 })],
    ['algorithm', (e) => ({ ...e, alg: 'none' })],
    ['missing iv', ({ iv: _iv, ...e }) => e],
    ['not an object', () => null],
  ])('changed %s fails with VaultRecordUnreadable', async (_name, change) => {
    const key = await newKey();
    const envelope = JSON.parse(await seal(key, ID, 'text')) as Record<string, unknown>;
    const changed = JSON.stringify(change(envelope));
    await expect(open(key, ID, changed)).rejects.toThrow(VaultRecordUnreadable);
  });

  it('bad JSON fails without quoting the content', async () => {
    const error = await open(await newKey(), ID, 'secret text').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VaultRecordUnreadable);
    expect(String(error) + ((error as Error).stack ?? '')).not.toContain('secret text');
  });

  it('the file of another id fails, also with the inner id changed to match (associated data)', async () => {
    const key = await newKey();
    const content = await seal(key, ID, 'text');
    await expect(open(key, OTHER, content)).rejects.toThrow(VaultRecordUnreadable);
    const renamed = JSON.stringify({ ...JSON.parse(content), id: OTHER });
    await expect(open(key, OTHER, renamed)).rejects.toThrow(VaultRecordUnreadable);
  });

  it('a fresh nonce for every encryption, from the secure source only', async () => {
    const key = await newKey();
    const random = jest.spyOn(cryptoSetup, 'secureRandomBytes');
    const nonces = new Set<string>();
    for (let i = 0; i < 400; i++) {
      nonces.add((JSON.parse(await seal(key, ID, 'the same text')) as { iv: string }).iv);
    }
    expect(nonces.size).toBe(400);
    expect(random).toHaveBeenCalledTimes(400);
    expect(new Set(random.mock.calls.map(([n]) => n))).toEqual(new Set([12]));
    random.mockImplementationOnce(() => {
      throw new Error('no randomness');
    });
    await expect(seal(key, ID, 'text')).rejects.toThrow('no randomness'); // never without a nonce
  });
});

describe('put, get, list, delete', () => {
  it('an empty vault: nothing listed, no key, no files', async () => {
    expect(await vault.list()).toEqual([]);
    expect(await vault.get('a'.repeat(32))).toBeNull();
    expect(storedKey()).toBeUndefined();
    expect(vaultFileNames()).toEqual([]);
  });

  it('stores a credential under a random id and returns it', async () => {
    const record = await newRecord();
    const id = await vault.put(record, STATUS);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(await vault.get(id)).toEqual({ ...record, v: 1, status: STATUS });
    expect(await vault.list()).toEqual([
      {
        id,
        state: 'readable',
        summary: {
          credentialType: record.credentialType,
          issuerId: record.issuer.id,
          credentialId: record.credentialId,
          issuerName: record.issuer.name,
          holderDisplayName: record.holderDisplayName,
          expiresAt: record.expiresAt,
          receivedAt: record.receivedAt,
          status: STATUS,
        },
      },
    ]);
    // the file really is AES-256-GCM with the stored key (Node as the independent implementation)
    expect(JSON.parse(nodeDecrypt(`${id}.json`))).toEqual({ ...record, v: 1 });
  });

  it('lists in the order stored; unknown and malformed ids are "not found"', async () => {
    const ids = [await vault.put(await newRecord()), await vault.put(await newRecord())];
    expect((await vault.list()).map((item) => item.id)).toEqual(ids);
    expect(await vault.get('f'.repeat(32))).toBeNull();
    expect(await vault.get('../univault')).toBeNull();
    await expect(vault.delete('index')).resolves.toBeUndefined(); // no record id: nothing happens
    expect(vaultFileNames()).toHaveLength(3);
  });

  it('keeps the issuer’s claim labels; records without them are fine; bad ones are refused', async () => {
    const claimLabels = [
      { name: 'a', en: 'A', si: 'අ' },
      { name: 'b', en: 'B' },
      { name: 'c', si: 'ක' },
    ];
    const id = await vault.put({ ...(await newRecord()), claimLabels });
    expect((await vault.get(id))!.claimLabels).toEqual(claimLabels);
    const plain = await vault.put(await newRecord());
    expect(await vault.get(plain)).not.toHaveProperty('claimLabels');
    const extra = [{ name: 'a', en: 'A', more: 'x' }] as never;
    const cleaned = await vault.put({ ...(await newRecord()), claimLabels: extra });
    expect((await vault.get(cleaned))!.claimLabels).toEqual([{ name: 'a', en: 'A' }]);
    for (const bad of [
      'x',
      [null],
      [{ en: 'A' }],
      [{ name: '', en: 'A' }],
      [{ name: 'a', en: 1 }],
      [{ name: 'a', si: '' }],
      Array.from({ length: 101 }, () => ({ name: 'a' })),
    ]) {
      await expect(
        vault.put({ ...(await newRecord()), claimLabels: bad as never }),
      ).rejects.toThrow(VaultRecordUnreadable);
    }
  });

  it('forget drops one credential from the cache', async () => {
    const [a, b] = [await vault.put(await newRecord()), await vault.put(await newRecord())];
    await vault.get(a);
    await vault.get(b);
    vault.forget(a);
    const decrypt = jest.spyOn(cipher, 'open');
    await vault.get(b);
    expect(decrypt).not.toHaveBeenCalled();
    await vault.get(a);
    expect(decrypt.mock.calls.map(([, id]) => id)).toContain(a);
  });

  it('refuses a record it could not read back, before writing anything', async () => {
    const bad = { ...(await newRecord()), expiresAt: 'soon' };
    await expect(vault.put(bad)).rejects.toThrow(VaultRecordUnreadable);
    expect(vaultFileNames()).toEqual([]);
  });

  it('delete removes the file, the index entry and the holder key, and only those', async () => {
    const [a, b] = [await newRecord(), await newRecord()];
    const idA = await vault.put(a);
    const idB = await vault.put(b);
    await vault.delete(idA);
    expect(vaultFileNames()).toEqual([`${idB}.json`, 'index.json'].sort());
    expect((await vault.list()).map((item) => item.id)).toEqual([idB]);
    expect(await vault.get(idA)).toBeNull();
    const kids = (await keys.listKeys()).map((k) => k.kid);
    expect(kids).not.toContain(a.holderKid);
    expect(kids).toContain(b.holderKid);
    expect(nodeDecrypt('index.json')).not.toContain(a.holderKid);
    await expect(vault.delete(idA)).resolves.toBeUndefined();
  });

  it('delete finds the holder key of a file the index does not know', async () => {
    const record = await newRecord();
    const id = await vault.put(record);
    deleteRaw('index.json');
    await vault.delete(id);
    expect((await keys.listKeys()).map((k) => k.kid)).not.toContain(record.holderKid);
  });

  it('simultaneous puts are all kept', async () => {
    const records = [await newRecord(), await newRecord(), await newRecord()];
    const ids = await Promise.all(records.map((record) => vault.put(record)));
    expect((await vault.list()).map((item) => item.id).sort()).toEqual([...ids].sort());
  });
});

describe('deleting and missing files', () => {
  const kids = async () => (await keys.listKeys()).map((k) => k.kid);
  const index = () => JSON.parse(nodeDecrypt('index.json')) as { entries: { state: string }[] };

  it('a missing file is listed as missing: its entry and its holder key stay', async () => {
    const record = await newRecord();
    const [gone, other] = [await vault.put(record, STATUS), await vault.put(await newRecord())];
    deleteRaw(`${gone}.json`);
    vault.dropVaultCache();
    for (let i = 0; i < 2; i++) {
      expect(await vault.list()).toEqual([
        {
          id: gone,
          state: 'missing',
          summary: expect.objectContaining({ issuerName: record.issuer.name, status: STATUS }),
        },
        expect.objectContaining({ id: other, state: 'readable' }),
      ]);
    }
    expect(await kids()).toContain(record.holderKid);
    expect(index().entries).toHaveLength(2);
    expect(await vault.get(gone)).toBeNull();
    // also after a restart (start-up check, then a new session)
    vault.closeVault();
    await vault.inspectVault();
    vault.openVault();
    await vault.list();
    expect(await kids()).toContain(record.holderKid);
  });

  it('all files missing: still listed, nothing deleted', async () => {
    const record = await newRecord();
    const id = await vault.put(record);
    deleteRaw(`${id}.json`);
    expect(await vault.list()).toMatchObject([{ id, state: 'missing' }]);
    expect(await kids()).toContain(record.holderKid);
  });

  it('a file that comes back is readable again', async () => {
    const id = await vault.put(await newRecord());
    const content = readRaw(`${id}.json`);
    deleteRaw(`${id}.json`);
    expect(await vault.list()).toMatchObject([{ id, state: 'missing' }]);
    writeRaw(`${id}.json`, content);
    expect(await vault.list()).toMatchObject([{ id, state: 'readable' }]);
  });

  it('only Remove deletes the entry and the holder key of a missing credential', async () => {
    const record = await newRecord();
    const id = await vault.put(record);
    deleteRaw(`${id}.json`);
    await vault.delete(id);
    expect(await vault.list()).toEqual([]);
    expect(await kids()).not.toContain(record.holderKid);
    expect(index().entries).toEqual([]);
  });

  it('the entry is marked "deleting" before anything is deleted', async () => {
    const record = await newRecord();
    const id = await vault.put(record);
    const seen: string[] = [];
    jest.spyOn(keys, 'deleteKey').mockImplementationOnce(async () => {
      seen.push(index().entries[0]!.state);
    });
    await vault.delete(id);
    expect(seen).toEqual(['deleting']);
  });

  it('marking failed: nothing is deleted', async () => {
    const record = await newRecord();
    const id = await vault.put(record);
    jest.spyOn(File.prototype, 'move').mockRejectedValueOnce(new Error('disk'));
    await expect(vault.delete(id)).rejects.toThrow(VaultStoreError);
    expect(await vault.list()).toMatchObject([{ id, state: 'readable' }]);
    expect(await kids()).toContain(record.holderKid);
  });

  it.each(['file', 'key'] as const)(
    'a deletion interrupted at the %s is finished by list(), and not shown meanwhile',
    async (step) => {
      const record = await newRecord();
      const id = await vault.put(record);
      const fail = () => {
        if (step === 'key')
          jest
            .spyOn(keys, 'deleteKey')
            .mockRejectedValueOnce(new keys.HolderKeyError('STORE_FAILED'));
        else
          jest.spyOn(File.prototype, 'delete').mockImplementationOnce(() => {
            throw new Error('disk');
          });
      };
      fail();
      await expect(vault.delete(id)).rejects.toThrow(VaultStoreError);
      expect(index().entries).toMatchObject([{ state: 'deleting' }]);
      fail();
      expect(await vault.list()).toEqual([]); // still failing: kept for the next time, not shown
      expect(await kids()).toContain(record.holderKid);
      expect(await vault.list()).toEqual([]);
      expect(await kids()).not.toContain(record.holderKid);
      expect(vaultFileNames()).toEqual(['index.json']);
      expect(index().entries).toEqual([]);
    },
  );
});

describe('index version (rollback protection)', () => {
  const counter = () => secureStore.get(SECURE_ITEMS.vaultIndexVersion);
  const version = () =>
    (JSON.parse(nodeDecrypt('index.json')) as { indexVersion: number }).indexVersion;

  it('every save is one higher, in the index and in the counter (this device only)', async () => {
    for (let n = 1; n <= 3; n++) {
      await vault.put(await newRecord());
      expect([version(), counter()]).toEqual([n, String(n)]);
    }
    expect(setItem).toHaveBeenCalledWith('univault.vaultIndexVersion', '3', SECURE_STORE_OPTIONS);
    expect(readRaw('index.json')).not.toContain('indexVersion'); // inside the ciphertext
  });

  it('equal: accepted, nothing written', async () => {
    await vault.put(await newRecord());
    setItem.mockClear();
    expect(await vault.list()).toHaveLength(1);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('an older index is refused by every operation, and stays refused', async () => {
    const first = await vault.put(await newRecord());
    const old = readRaw('index.json');
    const record = await newRecord();
    await vault.put(record);
    writeRaw('index.json', old);
    vault.dropVaultCache();
    const before = documentFiles();
    for (let i = 0; i < 2; i++) {
      await expect(vault.list()).rejects.toThrow(VaultRolledBack);
      await expect(vault.get(first)).rejects.toThrow(VaultRolledBack);
      await expect(vault.put(record)).rejects.toThrow(VaultRolledBack);
      await expect(vault.delete(first)).rejects.toThrow(VaultRolledBack);
    }
    expect(documentFiles()).toEqual(before);
    expect(counter()).toBe('2');
  });

  it('a deletion cannot be undone by putting the old index and file back', async () => {
    const id = await vault.put(await newRecord());
    const [oldIndex, oldFile] = [readRaw('index.json'), readRaw(`${id}.json`)];
    await vault.delete(id);
    writeRaw('index.json', oldIndex);
    writeRaw(`${id}.json`, oldFile);
    await expect(vault.list()).rejects.toThrow(VaultRolledBack);
  });

  it('ahead by one (stopped between the two writes): accepted, the counter repaired', async () => {
    await vault.put(await newRecord());
    setItem.mockImplementation(async (key: string, ...rest: unknown[]) => {
      if (key === SECURE_ITEMS.vaultIndexVersion) throw new Error('killed');
      return realSet(key, ...rest) as Promise<void>;
    });
    const second = await vault.put(await newRecord());
    expect([version(), counter()]).toEqual([2, '1']);
    // while the counter cannot be repaired nothing further is written
    await expect(vault.put(await newRecord())).rejects.toThrow(VaultStoreError);
    expect(version()).toBe(2);
    setItem.mockImplementation(realSet);
    expect(await vault.list()).toMatchObject([{}, { id: second, state: 'readable' }]);
    expect([version(), counter()]).toEqual([2, '2']);
  });

  it('the very first save, stopped before the counter: accepted and repaired', async () => {
    await vault.put(await newRecord());
    secureStore.delete(SECURE_ITEMS.vaultIndexVersion);
    expect(await vault.list()).toHaveLength(1);
    expect(counter()).toBe('1');
  });

  it('a missing counter later, or one further behind, is refused', async () => {
    for (let i = 0; i < 3; i++) await vault.put(await newRecord());
    secureStore.delete(SECURE_ITEMS.vaultIndexVersion);
    await expect(vault.list()).rejects.toThrow(VaultRolledBack);
    secureStore.set(SECURE_ITEMS.vaultIndexVersion, '1');
    await expect(vault.list()).rejects.toThrow(VaultRolledBack);
  });

  it.each(['', '0', '-1', '1.5', 'x', '01'])(
    'a malformed counter (%j) is damage',
    async (value) => {
      await vault.put(await newRecord());
      secureStore.set(SECURE_ITEMS.vaultIndexVersion, value);
      await expect(vault.list()).rejects.toThrow(VaultRolledBack);
      expect(await vault.inspectVault()).toEqual({ state: 'damaged' });
    },
  );

  it('a counter that cannot be read now is unavailable', async () => {
    await vault.put(await newRecord());
    getItem.mockImplementation(async (key: string, ...rest: unknown[]) => {
      if (key === SECURE_ITEMS.vaultIndexVersion)
        throw new Error('User interaction is not allowed.');
      return realGet(key, ...rest) as Promise<string | null>;
    });
    expect(await vault.inspectVault()).toEqual({ state: 'unavailable' });
    await expect(vault.list()).rejects.toThrow(VaultStoreError);
  });

  it('a missing or damaged index is rebuilt above the counter, with no status', async () => {
    const id = await vault.put(await newRecord(), STATUS);
    await vault.put(await newRecord());
    for (const damage of [() => deleteRaw('index.json'), () => writeRaw('index.json', '{')]) {
      const before = Number(counter());
      damage();
      vault.dropVaultCache();
      expect(await vault.list()).toHaveLength(2);
      expect([version(), counter()]).toEqual([before + 1, String(before + 1)]);
      expect(await vault.get(id)).toMatchObject({ status: null }); // never a stale "valid"
    }
  });

  it('an index replacement interrupted on iOS (old file gone, new one still temporary) is finished', async () => {
    const id = await vault.put(await newRecord(), STATUS);
    const second = await vault.put(await newRecord());
    const content = readRaw('index.json');
    deleteRaw('index.json');
    writeRaw('index.json.tmp', content);
    secureStore.set(SECURE_ITEMS.vaultIndexVersion, '1'); // the counter was not written yet
    await vault.inspectVault();
    expect(vaultFileNames()).toEqual([`${id}.json`, `${second}.json`, 'index.json'].sort());
    vault.dropVaultCache();
    expect(await vault.get(id)).toMatchObject({ status: STATUS });
    expect(counter()).toBe('2');
    // with an index in place the temporary one is only deleted
    writeRaw('index.json.tmp', 'old');
    await vault.inspectVault();
    expect(readRaw('index.json')).toBe(content);
    expect(vaultFileNames()).not.toContain('index.json.tmp');
  });

  it('wipe deletes the counter', async () => {
    await vault.put(await newRecord());
    await vault.wipe();
    expect(counter()).toBeUndefined();
  });
});

describe('status', () => {
  it('lives in the index summary (value, checkedAt), never in the credential file', async () => {
    const id = await vault.put(await newRecord(), STATUS);
    expect(nodeDecrypt(`${id}.json`)).not.toContain('checkedAt');
    expect(JSON.parse(nodeDecrypt('index.json'))).toMatchObject({
      entries: [{ summary: { status: { value: 'valid', checkedAt: STATUS.checkedAt } } }],
    });
    expect(await vault.get(id)).toMatchObject({ status: STATUS });
  });

  it('is null until it was checked', async () => {
    const id = await vault.put(await newRecord());
    expect(await vault.list()).toMatchObject([{ summary: { status: null } }]);
    expect(await vault.get(id)).toMatchObject({ status: null });
  });

  it('a file that changed but is readable keeps its status', async () => {
    const record = await newRecord();
    const id = await vault.put(record, STATUS);
    const key = await importKey(new Uint8Array(rawKey()));
    writeRaw(`${id}.json`, await seal(key, id, JSON.stringify({ ...record, v: 1 })));
    expect(await vault.list()).toMatchObject([
      { id, state: 'readable', summary: { status: STATUS } },
    ]);
  });

  it('an index with a bad status is damaged', async () => {
    const entry = {
      id: 'a'.repeat(32),
      sha256: 's',
      holderKid: 'k',
      state: 'active',
      summary: {
        credentialType: SECRETS.type,
        issuerName: 'i',
        holderDisplayName: 'h',
        expiresAt: '2026-11-29T08:00:00Z',
        status: STATUS as unknown,
      },
    };
    const text = (value: unknown) => JSON.stringify({ v: 1, indexVersion: 1, entries: [value] });
    expect(parseIndex(text(entry)).entries).toHaveLength(1);
    for (const status of [
      undefined,
      'valid',
      { value: 'maybe', checkedAt: STATUS.checkedAt },
      { value: 'valid' },
    ]) {
      const bad = { ...entry, summary: { ...entry.summary, status } };
      expect(() => parseIndex(text(bad))).toThrow(VaultRecordUnreadable);
    }
    expect(() => parseIndex(text({ ...entry, state: 'gone' }))).toThrow(VaultRecordUnreadable);
    // issuerId and receivedAt: both (since 30 Nov 2026), or neither (older); anything else is damage
    const grouped = (more: object) => text({ ...entry, summary: { ...entry.summary, ...more } });
    const receivedAt = '2026-11-29T08:00:00Z';
    expect(parseIndex(grouped({ issuerId: 'x', receivedAt })).entries).toHaveLength(1);
    expect(
      parseIndex(grouped({ issuerId: 'x', receivedAt, credentialId: 'c' })).entries,
    ).toHaveLength(1);
    for (const bad of [
      { issuerId: 'x' },
      { receivedAt },
      { issuerId: '', receivedAt },
      { credentialId: 'c' },
      { issuerId: 'x', receivedAt, credentialId: '' },
      { issuerId: 'x', receivedAt: 'soon' },
    ]) {
      expect(() => parseIndex(grouped(bad))).toThrow(VaultRecordUnreadable);
    }
  });
});

describe('locked', () => {
  it('every operation throws VaultLockedError and touches nothing', async () => {
    const id = await vault.put(await newRecord());
    const record = await newRecord();
    vault.closeVault();
    getItem.mockClear();
    const before = documentFiles();
    for (const call of [
      () => vault.put(record),
      () => vault.get(id),
      () => vault.list(),
      () => vault.delete(id),
    ]) {
      await expect(call()).rejects.toThrow(VaultLockedError);
    }
    expect(getItem).not.toHaveBeenCalled(); // the key was not even read
    expect(documentFiles()).toEqual(before);
    vault.openVault();
    expect(await vault.get(id)).not.toBeNull();
  });

  it('a lock clears the cache: the next get decrypts again', async () => {
    const id = await vault.put(await newRecord());
    await vault.get(id);
    getItem.mockClear();
    await vault.get(id); // cached
    expect(getItem).not.toHaveBeenCalled();
    vault.closeVault();
    vault.openVault();
    await vault.get(id);
    expect(getItem).toHaveBeenCalledWith(SECURE_ITEMS.vaultKey, SECURE_STORE_OPTIONS);
  });

  it('a decryption still running when the lock comes delivers nothing', async () => {
    const id = await vault.put(await newRecord());
    for (const call of [() => vault.get(id), () => vault.list()]) {
      const running = call();
      getItem.mockImplementationOnce(async (...args: unknown[]) => {
        vault.closeVault();
        return realGet(...args) as Promise<string>;
      });
      await expect(running).rejects.toThrow(VaultLockedError);
      vault.openVault();
    }
  });

  it('a quick lock and unlock in between does not let it through either', async () => {
    const id = await vault.put(await newRecord());
    const running = vault.get(id);
    vault.closeVault();
    vault.openVault();
    await expect(running).rejects.toThrow(VaultLockedError);
  });

  it('a put that is overtaken by a lock writes nothing', async () => {
    const record = await newRecord();
    const running = vault.put(record);
    vault.closeVault();
    await expect(running).rejects.toThrow(VaultLockedError);
    expect(vaultFileNames()).toEqual([]);
  });
});

describe('vault key', () => {
  it('32 random bytes, created by the first put only, this device only, no OS prompt', async () => {
    const ids = [await vault.put(await newRecord())];
    const key = storedKey();
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(rawKey()).toHaveLength(32);
    expect(setItem).toHaveBeenCalledWith('univault.vaultKey', key, SECURE_STORE_OPTIONS);
    ids.push(await vault.put(await newRecord()));
    expect(storedKey()).toBe(key);
    expect(await vault.list()).toHaveLength(2);
  });

  it('its bytes are overwritten after use', async () => {
    const wiped: Uint8Array[] = [];
    const fill = jest.spyOn(Uint8Array.prototype, 'fill').mockImplementation(function (
      this: Uint8Array,
      value,
      start = 0,
      end = this.length,
    ) {
      for (let i = start; i < end; i++) this[i] = value;
      if (value === 0 && end - start === this.length) wiped.push(this);
      return this;
    });
    const record = await newRecord();
    wiped.length = 0;
    await vault.put(record);
    fill.mockRestore();
    // the new bytes, and the copy read for importing
    expect(wiped.filter((a) => a.length === 32).length).toBeGreaterThanOrEqual(2);
  });

  it('missing while files exist: VaultKeyMissing, and no new key is made', async () => {
    const id = await vault.put(await newRecord());
    secureStore.delete(SECURE_ITEMS.vaultKey);
    vault.dropVaultCache();
    await expect(vault.get(id)).rejects.toThrow(VaultKeyMissing);
    await expect(vault.list()).rejects.toThrow(VaultKeyMissing);
    await expect(vault.put(await newRecord())).rejects.toThrow(VaultKeyMissing);
    expect(storedKey()).toBeUndefined();
  });

  it('malformed: VaultKeyMissing', async () => {
    await vault.put(await newRecord());
    secureStore.set(SECURE_ITEMS.vaultKey, 'short');
    await expect(vault.list()).rejects.toThrow(VaultKeyMissing);
  });

  it('a failing secure store is VaultStoreError, without its message', async () => {
    await vault.put(await newRecord());
    getItem.mockRejectedValueOnce(new Error(`boom ${storedKey()!}`));
    const error = await vault.list().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VaultStoreError);
    expect(String(error)).not.toContain('boom');
  });

  it('never without secure randomness', async () => {
    const record = await newRecord();
    jest.spyOn(cryptoSetup, 'secureRandomBytes').mockImplementation(() => {
      throw new cryptoSetup.SecureRandomUnavailableError();
    });
    await expect(vault.put(record)).rejects.toThrow(VaultStoreError);
    expect(storedKey()).toBeUndefined();
    expect(vaultFileNames()).toEqual([]);
  });
});

describe('index', () => {
  it('is encrypted and holds summaries, holder kids and file hashes; listing decrypts only it', async () => {
    const record = await newRecord();
    const id = await vault.put(record);
    await vault.put(await newRecord());
    const { entries } = JSON.parse(nodeDecrypt('index.json')) as { entries: { id: string }[] };
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ id, holderKid: record.holderKid });
    expect(readRaw('index.json')).not.toContain(id);
    const before = documentFiles();
    const decrypt = jest.spyOn(cipher, 'open');
    await vault.list();
    expect(decrypt.mock.calls.map(([, fileId]) => fileId)).toEqual(['index']);
    expect(documentFiles()).toEqual(before); // nothing rewritten
  });

  /** Rewrites the index as the version before 30 Nov 2026 saved it. */
  async function makeIndexOld(): Promise<void> {
    const index = JSON.parse(nodeDecrypt('index.json')) as {
      entries: { summary: Record<string, unknown> }[];
    };
    for (const entry of index.entries) {
      delete entry.summary.issuerId;
      delete entry.summary.receivedAt;
      delete entry.summary.credentialId;
    }
    const key = await importKey(new Uint8Array(rawKey()));
    writeRaw('index.json', await seal(key, 'index', JSON.stringify(index)));
    vault.dropVaultCache();
  }

  it('an older index is completed once: statuses, missing and unreadable entries stay', async () => {
    const record = await newRecord();
    const good = await vault.put(record, STATUS);
    const gone = await vault.put(await newRecord(), STATUS);
    const bad = await vault.put(await newRecord());
    deleteRaw(`${gone}.json`);
    writeRaw(`${bad}.json`, '{');
    await makeIndexOld();
    const decrypt = jest.spyOn(cipher, 'open');
    const expected = [
      {
        id: good,
        state: 'readable',
        summary: { issuerId: record.issuer.id, receivedAt: record.receivedAt, status: STATUS },
      },
      { id: gone, state: 'missing', summary: { issuerName: record.issuer.name } },
      { id: bad, state: 'unreadable' },
    ];
    expect(await vault.list()).toMatchObject(expected);
    expect(decrypt.mock.calls.map(([, id]) => id)).toContain(good);
    decrypt.mockClear();
    expect(await vault.list()).toMatchObject(expected);
    expect(decrypt.mock.calls.map(([, id]) => id)).not.toContain(good); // from the index now
    await vault.delete(bad); // its holder key is still known
    expect(await keys.listKeys()).toHaveLength(3); // installation key, good, gone
  });

  it('an older index also finishes a deletion that was interrupted', async () => {
    const record = await newRecord();
    const id = await vault.put(record);
    jest.spyOn(keys, 'deleteKey').mockRejectedValueOnce(new keys.HolderKeyError('STORE_FAILED'));
    await expect(vault.delete(id)).rejects.toThrow(VaultStoreError);
    await makeIndexOld();
    expect(await vault.list()).toEqual([]);
    expect((await keys.listKeys()).map((k) => k.kid)).not.toContain(record.holderKid);
  });

  it.each<[string, () => void]>([
    ['missing', () => deleteRaw('index.json')],
    ['not JSON', () => writeRaw('index.json', '{')],
    [
      'tampered',
      () => writeRaw('index.json', readRaw('index.json').replace('"ct":"', '"ct":"AAAA')),
    ],
  ])('%s: rebuilt from the credential files', async (_name, damage) => {
    const ids = [await vault.put(await newRecord()), await vault.put(await newRecord())];
    damage();
    expect((await vault.list()).map((item) => item.id).sort()).toEqual([...ids].sort());
    const { entries } = JSON.parse(nodeDecrypt('index.json')) as { entries: unknown[] };
    expect(entries).toHaveLength(2);
  });

  it('a wrong index content is rebuilt too', async () => {
    const id = await vault.put(await newRecord());
    const key = await importKey(new Uint8Array(rawKey()));
    for (const text of [
      'x',
      '[]',
      '{"v":2,"indexVersion":1,"entries":[]}',
      '{"v":1,"entries":[]}', // no version
      '{"v":1,"indexVersion":0,"entries":[]}',
      '{"v":1,"indexVersion":1.5,"entries":[]}',
      '{"v":1,"indexVersion":1,"entries":[{"id":"x"}]}',
    ]) {
      writeRaw('index.json', await seal(key, 'index', text));
      expect(await vault.list()).toMatchObject([{ id, state: 'readable' }]);
    }
  });

  it('a credential stored when the index could not be written appears in the list', async () => {
    const move = File.prototype.move;
    jest.spyOn(File.prototype, 'move').mockImplementation(async function (this: File, ...args) {
      if (args[0].uri.endsWith('index.json')) throw new Error('disk');
      return move.apply(this, args);
    });
    const id = await vault.put(await newRecord());
    expect(await vault.list()).toMatchObject([{ id, state: 'readable' }]); // index still failing
    jest.restoreAllMocks();
    expect(await vault.list()).toMatchObject([{ id, state: 'readable' }]);
    expect(vaultFileNames()).toContain('index.json');
  });
});

describe('unreadable records', () => {
  it('one is listed as such; the others keep working; it can be removed with its holder key', async () => {
    const good = await vault.put(await newRecord());
    const record = await newRecord();
    const bad = await vault.put(record);
    writeRaw(`${bad}.json`, readRaw(`${bad}.json`).replace('"ct":"', '"ct":"AAAA'));
    vault.dropVaultCache();
    expect(await vault.list()).toEqual([
      expect.objectContaining({ id: good, state: 'readable' }),
      { id: bad, state: 'unreadable' },
    ]);
    await expect(vault.get(bad)).rejects.toThrow(VaultRecordUnreadable);
    expect(await vault.get(good)).not.toBeNull();
    await vault.delete(bad);
    expect(await vault.list()).toEqual([expect.objectContaining({ id: good })]);
    expect((await keys.listKeys()).map((k) => k.kid)).not.toContain(record.holderKid);
  });

  it('a file swapped to another id is unreadable', async () => {
    const [a, b] = [await vault.put(await newRecord()), await vault.put(await newRecord())];
    const [contentA, contentB] = [readRaw(`${a}.json`), readRaw(`${b}.json`)];
    writeRaw(`${a}.json`, contentB);
    writeRaw(`${b}.json`, contentA);
    vault.dropVaultCache();
    expect((await vault.list()).every((item) => item.state !== 'readable')).toBe(true);
    await expect(vault.get(a)).rejects.toThrow(VaultRecordUnreadable);
  });

  it('an unreadable file the index never knew: listed, and removable', async () => {
    const good = await vault.put(await newRecord());
    const stray = 'e'.repeat(32);
    writeRaw(`${stray}.json`, 'not json');
    expect(await vault.list()).toEqual([
      expect.objectContaining({ id: good }),
      { id: stray, state: 'unreadable' },
    ]);
    await vault.delete(stray);
    expect(await vault.list()).toHaveLength(1);
  });

  it('deleting without a key deletes the file only', async () => {
    const stray = 'e'.repeat(32);
    writeRaw(`${stray}.json`, 'not json');
    await vault.delete(stray);
    await vault.delete('f'.repeat(32)); // no such file
    expect(vaultFileNames()).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['another version', { v: 2 }],
    ['no SD-JWT', { sdJwt: '' }],
    ['an unknown type', { credentialType: 'OtherCredential' }],
    ['no issuer', { issuer: null }],
  ])('a decrypted payload with %s is unreadable', async (_name, change) => {
    const record = { ...(await newRecord()), v: 1, ...(change as object) };
    expect(() => parseRecord(JSON.stringify(record))).toThrow(VaultRecordUnreadable);
  });

  it('parsers never quote the text in an error', () => {
    for (const parse of [parseRecord, parseIndex]) {
      try {
        parse(SECRETS.holder);
        throw new Error('not reached');
      } catch (error) {
        expect(error).toBeInstanceOf(VaultRecordUnreadable);
        expect(`${String(error)}${(error as Error).stack}`).not.toContain(SECRETS.holder);
      }
    }
  });
});

describe('atomic writes', () => {
  it('a file is written to a temporary name, then moved; nothing temporary stays', async () => {
    const written: string[] = [];
    const write = File.prototype.write;
    jest.spyOn(File.prototype, 'write').mockImplementation(async function (this: File, ...args) {
      written.push(this.uri);
      return write.apply(this, args);
    });
    const id = await vault.put(await newRecord());
    expect(written.map((uri) => uri.split('/').pop())).toEqual([
      `${id}.json.tmp`,
      'index.json.tmp',
    ]);
    expect(vaultFileNames()).toEqual([`${id}.json`, 'index.json'].sort());
  });

  it('killed before the move: no credential, and the start-up check deletes the temporary file', async () => {
    const good = await vault.put(await newRecord());
    const record = await newRecord();
    jest.spyOn(File.prototype, 'move').mockRejectedValueOnce(new Error('killed'));
    await expect(vault.put(record)).rejects.toThrow(VaultStoreError);
    expect(vaultFileNames().some((name) => name.endsWith('.tmp'))).toBe(true);
    expect(await vault.list()).toHaveLength(1); // ignored meanwhile
    expect(await vault.inspectVault()).toEqual({ state: 'ok', hasData: true });
    expect(vaultFileNames()).toEqual([`${good}.json`, 'index.json'].sort());
  });

  it('a credential file is never replaced', async () => {
    const id = await vault.put(await newRecord());
    const content = readRaw(`${id}.json`);
    jest
      .spyOn(cryptoSetup, 'secureRandomBytes')
      .mockImplementation((n) => (n === 16 ? hexToBytes(id) : new Uint8Array(n).fill(7)));
    await expect(vault.put(await newRecord({ holderKid: 'x' }))).rejects.toThrow(VaultStoreError);
    expect(readRaw(`${id}.json`)).toBe(content);
  });
});

describe('start-up check and wipe', () => {
  it('inspectVault: empty, data, key without files, key missing, malformed, unavailable', async () => {
    expect(await vault.inspectVault()).toEqual({ state: 'ok', hasData: false });
    const id = await vault.put(await newRecord());
    expect(await vault.inspectVault()).toEqual({ state: 'ok', hasData: true });
    await vault.delete(id);
    deleteRaw('index.json');
    expect(await vault.inspectVault()).toEqual({ state: 'ok', hasData: true }); // the key
    secureStore.delete(SECURE_ITEMS.vaultKey);
    expect(await vault.inspectVault()).toEqual({ state: 'ok', hasData: false });
    writeRaw('index.json', '{}');
    expect(await vault.inspectVault()).toEqual({ state: 'damaged' });
    secureStore.set(SECURE_ITEMS.vaultKey, 'x');
    expect(await vault.inspectVault()).toEqual({ state: 'damaged' });
    jest.spyOn(File.prototype, 'delete').mockImplementation(() => {
      throw new Error('disk');
    });
    writeRaw('x.json.tmp', '');
    expect(await vault.inspectVault()).toEqual({ state: 'unavailable' });
  });

  it('a vault that cannot be read now is unavailable, not damaged', async () => {
    await vault.put(await newRecord());
    getItem.mockImplementation(async (key: string, ...rest: unknown[]) => {
      if (key === SECURE_ITEMS.vaultKey) throw new Error('User interaction is not allowed.');
      return realGet(key, ...rest) as Promise<string | null>;
    });
    expect(await vault.inspectVault()).toEqual({ state: 'unavailable' });
    expect(await readSecurityStatus()).toBe('unavailable');
  });

  it('the security status: vault data needs its key, a PIN and holder keys', async () => {
    await vault.put(await newRecord());
    expect(await readSecurityStatus()).toBe('complete');
    const key = storedKey()!;
    secureStore.delete(SECURE_ITEMS.vaultKey);
    expect(await readSecurityStatus()).toBe('damaged');
    await seedPinWithoutKey(); // no holder keys
    secureStore.set(SECURE_ITEMS.vaultKey, key);
    expect(await readSecurityStatus()).toBe('damaged');
    await seedOnboardedWithoutSecurity(); // no PIN either
    secureStore.set(SECURE_ITEMS.vaultKey, key);
    expect(await readSecurityStatus()).toBe('damaged'); // never "fresh"
  });

  it('wipe works while locked and deletes every file, the key and the cache', async () => {
    const id = await vault.put(await newRecord());
    await vault.get(id);
    vault.closeVault();
    await vault.wipe();
    expect(vaultFileNames()).toEqual([]);
    expect(storedKey()).toBeUndefined();
    vault.openVault();
    expect(await vault.get(id)).toBeNull();
    await expect(vault.wipe()).resolves.toBeUndefined(); // nothing left
  });

  it('Reset wallet deletes every vault file and the key', async () => {
    await vault.put(await newRecord());
    expect(await resetWallet()).toBe(true);
    expect(vaultFileNames()).toEqual([]);
    expect(storedKey()).toBeUndefined();
    expect(await readSecurityStatus()).toBe('fresh');
  });

  it('the fresh-install wipe deletes them too', async () => {
    await vault.put(await newRecord());
    await AsyncStorage.removeItem(PREFERENCE_KEYS.installationId);
    expect(await ensureInstallation()).toBe(true);
    expect(vaultFileNames()).toEqual([]);
    expect(storedKey()).toBeUndefined();
  });

  it('a failed wipe is a failed reset; the next start finishes it', async () => {
    await vault.put(await newRecord());
    const del = SecureStore.deleteItemAsync as jest.Mock;
    const realDelete = del.getMockImplementation()!;
    del.mockImplementation(async (key: string, ...rest: unknown[]) => {
      if (key === SECURE_ITEMS.vaultKey) throw new Error('keystore');
      return realDelete(key, ...rest) as Promise<void>;
    });
    expect(await resetWallet()).toBe(false);
    del.mockImplementation(realDelete);
    expect(await ensureInstallation()).toBe(true);
    expect(storedKey()).toBeUndefined();
  });
});

describe('no plaintext anywhere', () => {
  it('not in files, file names, AsyncStorage, the secure store, logs or errors', async () => {
    const logged: string[] = [];
    for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
      jest.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    }
    const temporary: string[] = [];
    const write = File.prototype.write;
    jest.spyOn(File.prototype, 'write').mockImplementation(async function (this: File, ...args) {
      temporary.push(this.uri, String(args[0]));
      return write.apply(this, args);
    });
    const id = await vault.put(await newRecord());
    await vault.get(id);
    await vault.list();
    const errors: unknown[] = [];
    writeRaw(`${id}.json`, readRaw(`${id}.json`).replace('"ct":"', '"ct":"AAAA'));
    vault.dropVaultCache();
    errors.push(await vault.get(id).catch((e: unknown) => e));
    errors.push(
      await vault.put({ ...(await newRecord()), expiresAt: '' }).catch((e: unknown) => e),
    );
    vault.closeVault();
    errors.push(await vault.get(id).catch((e: unknown) => e));

    const key = storedKey()!;
    const secureValues = [...secureStore].filter(([name]) => name !== SECURE_ITEMS.vaultKey);
    const haystack = [
      JSON.stringify(documentFiles()),
      ...temporary,
      JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())),
      JSON.stringify(secureValues),
      ...logged,
      ...errors.map((e) => `${String(e)} ${(e as Error).stack} ${JSON.stringify(e)}`),
    ].join('\n');
    for (const secret of [...Object.values(SECRETS), key, rawKey().toString('hex')]) {
      expect([secret, haystack.includes(secret)]).toEqual([secret, false]);
    }
    for (const part of SECRETS.sdJwt.split(/[.~]/).filter((p) => p.length > 8)) {
      expect(haystack.includes(part)).toBe(false);
    }
    expect(logged).toEqual([]);
    expect(
      Object.keys(documentFiles()).every((p) => /^vault\/([0-9a-f]{32}|index)\.json$/.test(p)),
    ).toBe(true);
  });

  it('only src/vault uses the file system and the cipher; only the lock bridge opens the vault', () => {
    const root = join(__dirname, '..');
    const files = ['src', 'app'].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => join(dir, file).replaceAll('\\', '/')),
    );
    const matching = (pattern: RegExp) =>
      files.filter((file) => pattern.test(readFileSync(join(root, file), 'utf8'))).sort();
    expect(matching(/from 'expo-file-system/)).toEqual(['src/vault/files.ts']);
    expect(matching(/aesEncryptAsync|aesDecryptAsync/)).toEqual(['src/vault/cipher.ts']);
    expect(matching(/\bopenVault\(/)).toEqual([
      'src/vault/VaultLockBridge.tsx',
      'src/vault/vault.ts',
    ]);
  });
});

describe('developer tools', () => {
  const clock = () => {
    let t = 0;
    return () => (t += 9);
  };

  it('adds the synthetic credential with a holder key of its own', async () => {
    const id = await addSampleCredential(new Date('2026-11-29T10:00:00Z'));
    const record = (await vault.get(id))!;
    expect(record).toMatchObject({
      credentialType: 'EmploymentCredential',
      receivedAt: '2026-11-29T10:00:00.000Z',
      status: null, // never checked
    });
    const other = (await vault.get(await addSampleCredential()))!;
    expect(other.holderKid).not.toBe(record.holderKid);
    expect((await keys.listKeys()).map((k) => k.kid)).toContain(record.holderKid);
  });

  it('a sample that cannot be stored leaves no key behind', async () => {
    const before = await keys.listKeys();
    vault.closeVault();
    await expect(addSampleCredential()).rejects.toThrow(VaultLockedError);
    expect(await keys.listKeys()).toEqual(before);
  });

  it('adds mixed samples: two organisations, one per state, one unreadable; synthetic only', async () => {
    const now = new Date('2026-11-30T10:00:00Z');
    await addMixedSamples(now);
    const items = await vault.list();
    const { needsAttention, sections, totals } = buildCredentialSections(items, now.getTime());
    expect(totals).toEqual({ credentials: 5, organisations: 2 });
    expect(needsAttention).toMatchObject([{ state: 'unreadable' }]);
    expect(sections.map((s) => [s.issuerName, s.issuerHost, s.items.map((i) => i.status)])).toEqual(
      [
        ['Serendib Trading Company (Demo)', 'serendib-trading.example', ['valid', 'replaced']],
        ['UniVault Demo Bank', 'demo-bank.example', ['notChecked', 'expired', 'revoked']],
      ],
    );
    const expired = sections[1]!.items[1]!.summary;
    expect(expired.status?.value).toBe('valid'); // only the date says that it has expired
    for (const { id, summary } of sections.flatMap((s) => s.items)) {
      expect(summary.holderDisplayName).toBe('Sample Holder One');
      expect(summary.issuerId).toMatch(/^https:\/\/[a-z-]+\.example\//);
      const record = (await vault.get(id))!;
      const { payload, claims } = await decodeSdJwt(record.sdJwt);
      expect(payload).toMatchObject({ iss: summary.issuerId, jti: record.credentialId });
      expect(Number(payload.exp) * 1000).toBe(Date.parse(summary.expiresAt));
      expect(claims.full_name).toBe('Sample Holder One');
      expect(claims.portrait).toMatch(/^data:image\/jpeg;base64,/);
    }
  });

  it('mixed samples that cannot be stored leave no key behind', async () => {
    const before = await keys.listKeys();
    jest.spyOn(vault, 'put').mockRejectedValueOnce(new Error('disk'));
    await expect(addMixedSamples()).rejects.toThrow('disk');
    expect(await keys.listKeys()).toEqual(before);
  });

  it('shows ciphertext only, and corrupts exactly one record', async () => {
    expect(await showRawFile()).toBeNull();
    expect(await corruptOneRecord()).toBe(false);
    await addSampleCredential();
    await addSampleCredential();
    const raw = (await showRawFile())!;
    expect(Object.keys(JSON.parse(raw) as object)).toEqual(['v', 'alg', 'id', 'iv', 'ct']);
    expect(raw).not.toContain('Diagnostics');
    expect(await corruptOneRecord()).toBe(true);
    expect((await vault.list()).filter((item) => item.state !== 'readable')).toHaveLength(1);
  });

  it('the self-test passes and removes everything it made', async () => {
    await vault.put(await newRecord());
    const ids = (await vault.list()).map((item) => item.id);
    const kids = await keys.listKeys();
    expect(await runVaultSelfTest(clock())).toEqual({ pass: true, durationMs: 9, failure: null });
    expect((await vault.list()).map((item) => item.id)).toEqual(ids);
    expect(await keys.listKeys()).toEqual(kids);
    expect(vaultFileNames()).toHaveLength(2);
  });

  it('the self-test notices a vault that accepts what it must refuse, and cleans up', async () => {
    const get = jest.spyOn(vault, 'get');
    get.mockResolvedValue(null);
    expect(await runVaultSelfTest(clock())).toMatchObject({ pass: false, failure: 'ROUND_TRIP' });
    get.mockRestore();
    const real = vault.get;
    let calls = 0;
    jest.spyOn(vault, 'get').mockImplementation(async (id) => {
      calls += 1;
      return calls === 1 ? real(id) : null; // swap and tamper "succeed"
    });
    expect(await runVaultSelfTest()).toMatchObject({ failure: 'SWAP' });
    jest.restoreAllMocks();
    calls = 0;
    jest.spyOn(vault, 'get').mockImplementation(async (id) => {
      calls += 1;
      return calls <= 2 ? real(id) : null; // only tamper "succeeds"
    });
    expect(await runVaultSelfTest()).toMatchObject({ failure: 'TAMPER' });
    jest.restoreAllMocks();
    expect(await vault.list()).toEqual([]);
  });

  it('the self-test reports a wrong cipher, an error and a failed clean-up', async () => {
    jest.spyOn(cipher, 'gcmEncrypt').mockResolvedValueOnce(new Uint8Array(16));
    expect(await runVaultSelfTest()).toMatchObject({ failure: 'VECTORS' });
    jest.spyOn(cipher, 'gcmDecrypt').mockResolvedValueOnce(new Uint8Array(1));
    expect(await runVaultSelfTest()).toMatchObject({ failure: 'VECTORS' });
    jest.spyOn(vault, 'put').mockRejectedValueOnce(new Error('secret'));
    expect(await runVaultSelfTest()).toMatchObject({ failure: 'ERROR' });
    jest.spyOn(vault, 'remove').mockRejectedValueOnce(new Error('secret'));
    expect(await runVaultSelfTest()).toMatchObject({ failure: 'CLEANUP' });
  });

  it('refuses to run outside development builds', async () => {
    const dev = global as unknown as { __DEV__: boolean };
    dev.__DEV__ = false;
    try {
      for (const tool of [
        addSampleCredential,
        addMixedSamples,
        corruptOneRecord,
        showRawFile,
        runVaultSelfTest,
      ]) {
        await expect(tool()).rejects.toThrow('Development builds only');
      }
    } finally {
      dev.__DEV__ = true;
    }
    expect(vaultFileNames()).toEqual([]);
    // inline gates, so that Metro drops the bodies from release bundles
    const source = readFileSync(join(__dirname, '../src/vault/dev-tools.ts'), 'utf8');
    const functions = source.match(/^(?:export )?(?:async )?function \w+/gm)!.length;
    expect(source.match(/if \(!__DEV__\) throw new DevOnlyError\(\);/g)).toHaveLength(functions);
  });
});
