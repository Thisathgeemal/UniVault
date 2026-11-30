/**
 * Diagnostics → "Vault" (DEVELOPMENT BUILDS ONLY). Every function starts with an inline `!__DEV__`
 * check, so a release bundle drops its body (and it could not run there anyway).
 * Nothing here returns credential plaintext: counts, pass / fail, and a file's ciphertext.
 */
import {
  base64UrlToBytes,
  bytesToBase64Url,
  decodeSdJwt,
  sha256Hasher,
} from '@univault/crypto-core';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { DIAGNOSTICS_CREDENTIAL } from '../fixtures/diagnostics-credential';
import { secureRandomBytes } from '../lib/crypto-setup';
import { createKey, deleteKey, getPublicJwk, type HolderPublicJwk } from '../security/keys';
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
async function sampleRecord(now: Date): Promise<NewVaultRecord> {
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

/** An SD-JWT to look at: real disclosures, but the signature is only a word. */
function unsignedSdJwt(payload: Record<string, unknown>, claims: Record<string, unknown>): string {
  if (!__DEV__) throw new DevOnlyError();
  const text = (value: unknown) =>
    bytesToBase64Url(
      new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)),
    );
  const disclosures = Object.entries(claims).map(([name, value]) =>
    text([bytesToBase64Url(secureRandomBytes(16)), name, value]),
  );
  const digests = disclosures.map((d) => bytesToBase64Url(sha256Hasher(d)));
  const header = { alg: 'RS256', typ: 'dc+sd-jwt', kid: 'sample-issuer-key' };
  const body = { ...payload, _sd_alg: 'sha-256', _sd: digests };
  return `${text(header)}.${text(body)}.${text('unsigned')}~${disclosures.map((d) => `${d}~`).join('')}`;
}

/** Invented claims of a sample, for both types; the photo is a drawing. */
function sampleClaims(type: NewVaultRecord['credentialType']): Record<string, unknown> {
  if (!__DEV__) throw new DevOnlyError();
  const portrait =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABcQERQRDhcUEhQaGBcbIjklIh8fIkYyNSk5UkhXVVFIUE5bZoNvW2F8Yk5QcptzfIeLkpSSWG2grJ+OqoOPko3/2wBDARgaGiIeIkMlJUONXlBejY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY3/wAARCABgAGADASIAAhEBAxEB/8QAGQABAAMBAQAAAAAAAAAAAAAAAAQFBgMC/8QAMhAAAgICAAMFBgQHAAAAAAAAAAECAwQRBSFREkFhkdEiIzEyNMETc4GxQlJxoaLh8P/EABcBAQEBAQAAAAAAAAAAAAAAAAACAwH/xAAYEQEBAQEBAAAAAAAAAAAAAAAAAQIRQf/aAAwDAQACEQMRAD8A0IALSAAAAAAAAAAAAAAAAAADnffXj1Oy16S82+iKa7jGRN+6Ual/Tb/uceI5MsjKn7W4RfZik9rXX9SKaTKbU+ri+TCXtuNi6Na8tFviZdeXV24cmvmj3pmZOuNfPGvjZBvl8Vv4roLlyVqAE1KKcWmnzTXeDNYAAAAAAADJAm8UxZ0ZMrNN12Pafj3ohGsQAEjCxZ5d6ik+wuc5dF6hxoMT6Oj8uP7HUAyaAAAAAAAAPNlcLa3CyKlGXJplVdwR73RatdJ+q9DtlcXqq3GhfiS6/wAK9SBPi2XOW4yjBdIxX3Kkqbx3q4JNy99bFLpDnv0LWiivHqVdS0l5t9WUcOK5cZJuxSXRxWn5EzG4zCXs5Mew/wCaPNeXxO2UnFoAmpRTi00+aa7wQoAAAAAG1GLcmklzbfcUPEeIPJk66m1Sv8v9EvjOU6640QbUp85a6dP1+xSl5nqbQAFpAABLwM6eJZp7lVL5o/deJoK7IW1qdclKMuaaMoWnBcpqx4823F84eD71/wB0I1PVSrkAEKAABm+I2u3Otb3qL7KW961yIwBqgAB1wAAA90Wum+Fi3uLT0nrfgeABrQcsT6Oj8uP7HUxaP//Z';
  if (type === 'EmploymentCredential') {
    return {
      full_name: 'Sample Holder One',
      nic_number: '200000000123',
      employee_id: 'SMP-0001',
      designation: 'Sample Analyst',
      department: 'Testing',
      employment_type: 'permanent',
      date_of_joining: '2024-03-01',
      work_location: 'Colombo',
      work_email: 'sample.one@serendib-trading.example',
      work_phone: '+94110000000',
      portrait,
    };
  }
  return {
    full_name: 'Sample Holder One',
    date_of_birth: '2000-01-01',
    age_over_18: true,
    nationality: 'LK',
    occupation: 'Sample Analyst',
    id_document_type: 'passport',
    id_document_number: 'N0000123',
    id_document_expiry: '2031-05-31',
    mobile_number: '+94700000000',
    email: 'sample.one@demo-bank.example',
    permanent_address: {
      line1: 'No. 1, Sample Road',
      line2: 'Sample Village',
      city: 'Kandy',
      district: 'Kandy',
      postal_code: '20000',
      country: 'LK',
    },
    portrait,
  };
}

/**
 * "Add mixed samples": one credential per state of the list, from two invented organisations (an
 * employer and a bank), and one that cannot be read. Each has an SD-JWT of its own with invented claims
 * (no issuer signed it: for the list and the detail screen only).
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
    const { kid: holderKid } = await createKey('credential');
    const { kty, crv, x, y }: HolderPublicJwk = await getPublicJwk(holderKid);
    const [issuedAt, expiresAt] = [at(-receivedAgo * day), at(expiresIn * day)];
    const seconds = (instant: string) => Math.floor(Date.parse(instant) / 1000);
    const { credentialType, issuer } = organisation;
    const credentialId = `sample-${bytesToHex(secureRandomBytes(12))}`;
    const payload = {
      iss: issuer.id,
      issuer_name: issuer.name,
      vct: `urn:univault:vct:${credentialType}:1`,
      schema_version: '1.0',
      jti: credentialId,
      iat: seconds(issuedAt),
      exp: seconds(expiresAt),
      cnf: { jwk: { kty, crv, x, y } },
      ...(credentialType === 'KYCCredential'
        ? { kyc_verification_date: issuedAt.slice(0, 10) }
        : {}),
    };
    last = await storeSample(
      {
        sdJwt: unsignedSdJwt(payload, sampleClaims(credentialType)),
        holderKid,
        credentialId,
        credentialType,
        issuer,
        holderDisplayName: 'Sample Holder One',
        issuedAt,
        expiresAt,
        receivedAt: issuedAt,
      },
      status,
    );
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
