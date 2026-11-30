/**
 * Diagnostics → "Vault" (DEVELOPMENT BUILDS ONLY). Every function starts with an inline `!__DEV__`
 * check, so a release bundle drops its body (and it could not run there anyway).
 * Nothing here returns credential plaintext: counts, pass / fail, and a file's ciphertext.
 */
import { base64UrlToBytes, bytesToBase64Url, decodeSdJwt } from '@univault/crypto-core';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { DIAGNOSTICS_CREDENTIAL } from '../fixtures/diagnostics-credential';
import { secureRandomBytes } from '../lib/crypto-setup';
import { createKey, deleteKey } from '../security/keys';
import { gcmDecrypt, gcmEncrypt, importKey, type Envelope } from './cipher';
import { VaultRecordUnreadable } from './errors';
import { deleteVaultFile, listRecordIds, readVaultFile, writeVaultFile } from './files';
import { GCM_VECTORS } from './gcm-vectors';
import type { NewVaultRecord, StatusCache } from './record';
import * as vault from './vault';

export class DevOnlyError extends Error {
  constructor() {
    super('Development builds only');
    this.name = 'DevOnlyError';
  }
}

/** The synthetic Diagnostics SD-JWT as a vault record, with a holder key of its own. */
async function sampleRecord(
  now: Date,
  overrides: Partial<NewVaultRecord> = {},
): Promise<NewVaultRecord> {
  if (!__DEV__) throw new DevOnlyError();
  const { claims } = await decodeSdJwt(DIAGNOSTICS_CREDENTIAL.sdJwt);
  const instant = (seconds: unknown) => new Date(Number(seconds) * 1000).toISOString();
  return {
    sdJwt: DIAGNOSTICS_CREDENTIAL.sdJwt,
    // not the key in the fixture's `cnf` (that one was thrown away): for storage tests only
    holderKid: (await createKey('credential')).kid,
    credentialId: 'diagnostics-sample',
    credentialType: 'EmploymentCredential',
    issuer: { id: String(claims.iss), name: String(claims.issuer_name) },
    holderDisplayName: String(claims.full_name),
    issuedAt: instant(claims.iat),
    expiresAt: instant(claims.exp),
    receivedAt: now.toISOString(),
    ...overrides,
  };
}

/** Stores a sample; its holder key does not outlive a failure. */
async function storeSample(record: NewVaultRecord, status: StatusCache | null): Promise<string> {
  if (!__DEV__) throw new DevOnlyError();
  try {
    return await vault.put(record, status);
  } catch (error) {
    await deleteKey(record.holderKid).catch(() => undefined);
    throw error;
  }
}

/** "Add sample credential to vault". */
export async function addSampleCredential(now: Date = new Date()): Promise<string> {
  if (!__DEV__) throw new DevOnlyError();
  return storeSample(await sampleRecord(now), null);
}

/**
 * "Add mixed samples": one credential per state of the list, from two invented organisations (an
 * employer and a bank), and one that cannot be read. All carry the synthetic Diagnostics SD-JWT.
 */
export async function addMixedSamples(now: Date = new Date()): Promise<void> {
  if (!__DEV__) throw new DevOnlyError();
  const minute = 60_000;
  const day = 24 * 60 * minute;
  const at = (offset: number) => new Date(now.getTime() + offset).toISOString();
  const checked = (value: StatusCache['value'], ago: number) => ({ value, checkedAt: at(-ago) });
  const employer = {
    credentialType: 'EmploymentCredential',
    issuer: {
      id: 'https://serendib-trading.example/issuers/sample-employer',
      name: 'Serendib Trading Company (Demo)',
    },
  } as const;
  const bank = {
    credentialType: 'KYCCredential',
    issuer: { id: 'https://demo-bank.example/issuers/sample-bank', name: 'UniVault Demo Bank' },
  } as const;
  // organisation, expires in, received ago (days), cached status
  const samples = [
    [employer, 365, 1, checked('valid', 5 * minute)],
    [employer, 200, 160, checked('superseded', 2 * day)],
    [bank, -10, 380, checked('valid', 12 * day)], // cached "valid", but past its date
    [bank, 300, 60, checked('revoked', 3 * 60 * minute)],
    [bank, 700, 2, null],
    [employer, 365, 3, null], // made unreadable below
  ] as const;
  let last = '';
  for (const [organisation, expiresIn, receivedAgo, status] of samples) {
    const record = await sampleRecord(now, {
      ...organisation,
      holderDisplayName: 'Sample Holder One',
      issuedAt: at(-receivedAgo * day),
      receivedAt: at(-receivedAgo * day),
      expiresAt: at(expiresIn * day),
    });
    last = await storeSample(record, status);
  }
  await flipByte(last);
}

/** "Show raw file": the JSON of one credential file (ciphertext), or null for an empty vault. */
export async function showRawFile(): Promise<string | null> {
  if (!__DEV__) throw new DevOnlyError();
  const [id] = await listRecordIds();
  return id === undefined ? null : readVaultFile(id);
}

/** Flips one bit of a file's ciphertext. */
async function flipByte(id: string): Promise<void> {
  if (!__DEV__) throw new DevOnlyError();
  const envelope = JSON.parse((await readVaultFile(id)) ?? '{}') as Envelope;
  const ct = base64UrlToBytes(envelope.ct);
  ct[0] = ct[0]! ^ 1;
  const content = JSON.stringify({ ...envelope, ct: bytesToBase64Url(ct) });
  await writeVaultFile(id, content, { replace: true });
  vault.dropVaultCache();
}

/** "Corrupt one record"; false for an empty vault. */
export async function corruptOneRecord(): Promise<boolean> {
  if (!__DEV__) throw new DevOnlyError();
  const [id] = await listRecordIds();
  if (id === undefined) return false;
  await flipByte(id);
  return true;
}

export interface VaultSelfTestResult {
  pass: boolean;
  durationMs: number;
  /** VECTORS, ROUND_TRIP, SWAP, TAMPER, CLEANUP or ERROR; null on pass. */
  failure: string | null;
}

/** The published vectors through this phone's AES-GCM implementation. */
async function vectorsPass(): Promise<boolean> {
  if (!__DEV__) throw new DevOnlyError();
  for (const vector of GCM_VECTORS) {
    const key = await importKey(hexToBytes(vector.key));
    const iv = hexToBytes(vector.iv);
    const aad = hexToBytes(vector.aad);
    const expected = vector.ciphertext + vector.tag;
    const sealed = await gcmEncrypt(key, iv, hexToBytes(vector.plaintext), aad);
    if (bytesToHex(sealed) !== expected) return false;
    const opened = await gcmDecrypt(key, iv, hexToBytes(expected), aad);
    if (bytesToHex(new Uint8Array(opened)) !== vector.plaintext) return false;
  }
  return true;
}

const isUnreadable = (id: string): Promise<boolean> =>
  vault.get(id).then(
    () => false,
    (error: unknown) => error instanceof VaultRecordUnreadable,
  );

/**
 * "Run vault self-test": the vectors, then a temporary credential in the real vault: round trip, the
 * same file under another id (swap), one flipped byte (tamper). Removes everything it made.
 */
export async function runVaultSelfTest(now: () => number = Date.now): Promise<VaultSelfTestResult> {
  if (!__DEV__) throw new DevOnlyError();
  const started = now();
  let failure: string | null = null;
  let id: string | null = null;
  const copy = bytesToHex(secureRandomBytes(16));
  try {
    if (!(await vectorsPass())) failure ??= 'VECTORS';
    id = await addSampleCredential();
    const record = await vault.get(id);
    if (record?.sdJwt !== DIAGNOSTICS_CREDENTIAL.sdJwt) failure ??= 'ROUND_TRIP';
    vault.dropVaultCache();
    await writeVaultFile(copy, (await readVaultFile(id)) ?? '');
    if (!(await isUnreadable(copy))) failure ??= 'SWAP';
    await flipByte(id);
    if (!(await isUnreadable(id))) failure ??= 'TAMPER';
  } catch {
    failure ??= 'ERROR';
  }
  try {
    await deleteVaultFile(copy);
    if (id !== null) await vault.remove(id);
  } catch {
    failure ??= 'CLEANUP';
  }
  return { pass: failure === null, durationMs: now() - started, failure };
}
