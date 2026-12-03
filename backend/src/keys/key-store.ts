/**
 * Key store (issuers, verifiers, the platform) – the ONLY code in the backend that reads private-key files, the
 * ISSUER_KEYS_BUNDLE environment variable or ISSUER_KEY_PASSPHRASE (Decision 014).
 *
 * Signing (credentials.service), key generation and rotation (issuer-keys.service), the
 * start-up check (server.ts), /health and the keys:bundle CLI all go through it. Routes and
 * other services never touch private keys.
 *
 * Owners: an issuer is named by its organisation id, a verifier by `verifier:<organisation id>`
 * (verifierKeyOwner(): a bank has a key of each kind) and the platform by PLATFORM_KEY_OWNER. Issuers sign
 * with RS256, verifiers and the platform with ES256 (Decision 039). Everything below holds for all of them;
 * "issuer id" in names and log fields is the owner.
 *
 * Sources (ISSUER_KEY_SOURCE):
 *   file  encrypted PKCS#8 PEM files in ISSUER_KEYS_DIR (<kid>.private.pem), written by
 *         keys:init or POST /issuers/:id/keys
 *   env   ISSUER_KEYS_BUNDLE = base64 of JSON [{ issuerId, kid, encryptedPrivateKeyPem }],
 *         made with `npm run keys:bundle`, for hosts with an ephemeral filesystem
 * Either way the PEM must be an ENCRYPTED PKCS#8 private key; the passphrase always comes from
 * ISSUER_KEY_PASSPHRASE.
 *
 * Every key is decrypted ONCE, checked (RFC 7638 thumbprint = stored kid, derived public key =
 * stored public JWK) and kept as a KeyObject in a private Map. The KeyObject is handed to the
 * signer only; it is never serialised, logged or returned by an API. Rotation clears and
 * reloads the issuer's entry. A failed load is remembered for KEY_RETRY_BACKOFF_SECONDS, so
 * repeated signings don't retry decryption on every request; reload() clears it.
 *
 * Data keys (Decision 050, docs/security/verification-data-encryption.md): 256-bit AES keys for data the backend
 * keeps encrypted, today only VERIFICATION_DATA_KEY (the disclosed claims of accepted verifications). In file mode
 * one file per key in ISSUER_KEYS_DIR (data-<name>.key.json: the key encrypted with AES-256-GCM under a scrypt key of
 * ISSUER_KEY_PASSPHRASE); in env mode an entry of ISSUER_KEYS_BUNDLE. Outside production a missing key file is made on
 * first use; in production it must exist (server.ts refuses to start without it). getDataKey() hands the KeyObject to
 * the caller's cipher only: never log, serialise or return it.
 *
 * Errors are KeyStoreError (code + issuer id + kid only). Their messages never contain file
 * paths, PEM text, the passphrase, the bundle or library error text. The API maps them all to
 * 503 ISSUER_KEY_UNAVAILABLE (middleware/error-handler.ts).
 */
import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  createSecretKey,
  randomBytes,
  scrypt,
  type KeyObject,
} from 'node:crypto';
import { chmod, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  computeEcJwkThumbprint,
  computeRsaJwkThumbprint,
  generateEs256Keys,
  generateIssuerKeys,
  issuerKeyFileNames,
  saveIssuerKeyPair,
  type EcPublicJwk,
  type IssuerPublicJwk,
} from '@univault/crypto-core/node';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { issuerKeys, platformKeys, verifierKeys } from '../db/schema.js';
import { AppError } from '../lib/errors.js';

export type KeySource = 'file' | 'env';

/** The owner of a verifier's keys (an organisation that issues too has another key for that). */
const VERIFIER_PREFIX = 'verifier:';
export const verifierKeyOwner = (organisationId: string): string =>
  `${VERIFIER_PREFIX}${organisationId}`;
/** The owner of the platform's keys. No organisation id contains a colon. */
export const PLATFORM_KEY_OWNER = 'platform:univault';

export type KeyAlg = 'RS256' | 'ES256';

export const KEY_STORE_ERROR_CODES = [
  'KEY_NOT_FOUND',
  'KEY_DECRYPT_FAILED',
  'KEY_UNENCRYPTED',
  'KEY_KID_MISMATCH',
  'KEY_PUBLIC_MISMATCH',
  'KEY_SOURCE_INVALID',
] as const;
export type KeyStoreErrorCode = (typeof KEY_STORE_ERROR_CODES)[number];

/** The data key of the disclosed claims of accepted verifications (verification_disclosures, migration 0021). */
export const VERIFICATION_DATA_KEY = 'verification';
/** The owner named in a KeyStoreError of a data key. */
export const dataKeyOwner = (name: string): string => `data:${name}`;
/** File of a data key in ISSUER_KEYS_DIR (git-ignored like the folder). */
export const dataKeyFileName = (name: string): string => `data-${name}.key.json`;
/** The new key while a rotation is in progress (Decision 055): `data-<name>.next.key.json`. */
export const nextDataKeyFileName = (name: string): string => `data-${name}.next.key.json`;
/** A retired key, kept so older backups stay readable: `data-<name>.<kid>.retired.key.json`. */
export const retiredDataKeyFileName = (name: string, kid: string): string =>
  `data-${name}.${kid}.retired.key.json`;
const DATA_KEY_NAME = /^[a-z][a-z0-9-]{0,30}$/;
const DATA_KID = /^[A-Za-z0-9_-]{22}$/;
/** scrypt of the passphrase for a data key file (N 2^15: one derivation per process and key). */
const DATA_KEY_SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

/** File name of the bundle written by `npm run keys:bundle`, inside ISSUER_KEYS_DIR. */
export const KEY_BUNDLE_FILE_NAME = 'issuer-keys.bundle.b64';

const DESCRIPTIONS: Record<KeyStoreErrorCode, string> = {
  KEY_NOT_FOUND: 'the private key was not found in the key source',
  KEY_DECRYPT_FAILED: 'the private key could not be decrypted with ISSUER_KEY_PASSPHRASE',
  KEY_UNENCRYPTED: 'the private key is not an encrypted PKCS#8 key and was refused',
  KEY_KID_MISMATCH: 'the private key does not belong to this key ID (thumbprint differs)',
  KEY_PUBLIC_MISMATCH: 'the private key does not match the stored public key',
  KEY_SOURCE_INVALID: 'the key source is invalid or unreadable',
};

/**
 * A key could not be loaded. Carries only the code, the issuer id and the kid: never a path,
 * PEM text, passphrase, bundle content or the underlying library error (no `cause`).
 */
export class KeyStoreError extends Error {
  constructor(
    public readonly code: KeyStoreErrorCode,
    public readonly issuerId: string,
    public readonly kid: string,
  ) {
    super(`Signing key ${kid} of ${issuerId}: ${DESCRIPTIONS[code]} (${code})`);
    this.name = 'KeyStoreError';
  }
}

export interface SigningKey {
  kid: string;
  /** Decrypted private key. Pass to the signer only; never log, serialise or return it. */
  privateKey: KeyObject;
}

export interface DataKey {
  /** Random, 22 characters (16 bytes base64url); names the key in every stored value. */
  kid: string;
  /** The 256-bit AES key. Pass to the cipher only; never log, serialise or return it. */
  key: KeyObject;
}

export interface KeyFailure {
  issuerId: string;
  kid: string;
  code: KeyStoreErrorCode;
}

export interface KeyStoreInitReport {
  activeKeys: number;
  loaded: number;
  failures: KeyFailure[];
  /** File mode only: key files readable by group or others (POSIX). */
  insecureFiles: { issuerId: string; kid: string }[];
  permissionCheck: 'checked' | 'skipped_windows' | 'not_applicable';
}

export interface KeyStoreStatus {
  status: 'ok' | 'degraded';
  activeKeys: number;
  loaded: number;
  failed: number;
}

export interface NewKeyPair<A extends KeyAlg = KeyAlg> {
  kid: string;
  publicJwk: A extends 'ES256' ? EcPublicJwk : IssuerPublicJwk;
  createdAt: string;
  /** Deletes the key files again (used when publishing the key fails). */
  discard(): Promise<void>;
}

export interface KeyStore {
  readonly source: KeySource;
  /** Loads and checks every active key (start-up). Never throws for a bad key: it reports it. */
  init(options?: { checkFilePermissions?: boolean }): Promise<KeyStoreInitReport>;
  /** The issuer's active signing key, decrypted once and cached. Throws KeyStoreError. */
  getSigningKey(issuerId: string): Promise<SigningKey>;
  /** Clears the issuer's cached key and loads its current active key again (after rotation). */
  reload(issuerId: string): Promise<void>;
  status(): Promise<KeyStoreStatus>;
  /**
   * Generates a new encrypted key pair and stores its private key (file mode only; env mode →
   * 409 KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE). The caller publishes it in issuer_keys,
   * verifier_keys or platform_keys.
   */
  createKeyPair(alg: 'RS256'): Promise<NewKeyPair<'RS256'>>;
  createKeyPair(alg: 'ES256'): Promise<NewKeyPair<'ES256'>>;
  /**
   * keys:bundle: reads every ACTIVE encrypted key FILE, checks it like start-up does, and writes
   * the base64 bundle to `outPath` (mode 0600; refuses to overwrite unless `force`). Returns ids
   * and kids only – the bundle itself is never returned.
   */
  writeBundle(
    outPath: string,
    options?: { force?: boolean },
  ): Promise<{ path: string; keys: { issuerId: string; kid: string }[] }>;
  /**
   * A data key (VERIFICATION_DATA_KEY), decrypted once and cached. File mode: made on first use when
   * `createDataKeys` (outside production), else KEY_NOT_FOUND. Throws KeyStoreError with the owner `data:<name>`.
   */
  getDataKey(name: string): Promise<DataKey>;
  /** keys:init: makes the data key file if there is none (file mode only). */
  ensureDataKey(name: string): Promise<'created' | 'exists'>;
  /**
   * A data key by its kid: the active one, the one of a rotation in progress, or a retired one (file mode; env mode:
   * the active one only). null when there is none. For values encrypted before a rotation (Decision 055).
   */
  findDataKey(name: string, kid: string): Promise<DataKey | null>;
  /**
   * Starts (or resumes) a rotation of a data key (file mode only): makes `data-<name>.next.key.json` if there is none.
   * `resumed`: it was already there (an earlier run stopped half-way).
   */
  beginDataKeyRotation(name: string): Promise<{ active: DataKey; next: DataKey; resumed: boolean }>;
  /**
   * Ends a rotation: the active key is kept as a retired file, then the new key becomes the active one (one rename,
   * atomic). Safe to repeat after a crash at any point. Returns the retired kid, or null when no rotation was open.
   */
  finishDataKeyRotation(name: string): Promise<{ retiredKid: string; activeKid: string } | null>;
}

export interface KeyStoreOptions {
  db: Pick<Db, 'select'>;
  source: KeySource;
  keysDir: string;
  passphrase: string | undefined;
  /** ISSUER_KEYS_BUNDLE (env mode). */
  bundle?: string | undefined;
  /** Tests only: replaces the PEM decryption step (e.g. to count calls). */
  decrypt?: (pem: string, passphrase: string) => KeyObject;
  /** Tests only: the platform used for the file-permission check. */
  platform?: NodeJS.Platform;
  /**
   * KEY_RETRY_BACKOFF_SECONDS: how long a failed key load is remembered. Within that window
   * getSigningKey throws the cached KeyStoreError without reading or decrypting again; after it,
   * the next call retries. reload() clears it at once. 0 = retry on every call. Default 30.
   */
  retryBackoffSeconds?: number;
  /** Tests only: clock in milliseconds (for the retry backoff). */
  now?: () => number;
  /** File mode: make a missing data key file on first use (keyStoreFromConfig: outside production only). */
  createDataKeys?: boolean;
}

const DEFAULT_RETRY_BACKOFF_SECONDS = 30;

const KID = /^[A-Za-z0-9_-]{43}$/;
const ENCRYPTED_PKCS8 =
  /^-----BEGIN ENCRYPTED PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END ENCRYPTED PRIVATE KEY-----\s*$/;

const signingEntrySchema = z.object({
  issuerId: z.string().regex(/^(verifier:[a-z0-9-]{3,40}|platform:univault|[a-z0-9-]{3,40})$/),
  kid: z.string().regex(KID),
  encryptedPrivateKeyPem: z.string().min(1).max(20_000),
});
/** A data key file's content (dataKeyFileSchema), as text: still encrypted with the passphrase. */
const dataEntrySchema = z.object({
  dataKey: z.string().regex(DATA_KEY_NAME),
  encryptedDataKey: z.string().min(1).max(2_000),
});
const bundleSchema = z
  .array(z.union([signingEntrySchema, dataEntrySchema]))
  .min(1)
  .refine(
    (entries) =>
      new Set(
        entries.map((e) => ('issuerId' in e ? `${e.issuerId}/${e.kid}` : `data/${e.dataKey}`)),
      ).size === entries.length,
  );
type BundleEntry = z.infer<typeof bundleSchema>[number];
type SigningBundleEntry = z.infer<typeof signingEntrySchema>;

/** The file of a data key: the 32-byte key under AES-256-GCM with a scrypt key of the passphrase. */
const dataKeyFileSchema = z.object({
  v: z.literal(1),
  kid: z.string().regex(DATA_KID),
  salt: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  ciphertext: z.string().regex(/^[A-Za-z0-9_-]{64}$/), // 32-byte key + 16-byte tag
});

const deriveFileKey = (passphrase: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(passphrase, salt, 32, DATA_KEY_SCRYPT, (err, key) => (err ? reject(err) : resolve(key))),
  );
/** Associated data of a data key file: its name and kid cannot be swapped. */
const dataKeyAad = (name: string, kid: string) => Buffer.from(`univault-data-key:${name}:${kid}`);

/** Parses ISSUER_KEYS_BUNDLE. Returns null when it is missing or malformed (no details kept). */
function parseBundle(bundle: string | undefined): BundleEntry[] | null {
  if (!bundle) return null;
  const compact = bundle.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return null;
  try {
    const parsed = bundleSchema.safeParse(JSON.parse(Buffer.from(compact, 'base64').toString()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

interface ActiveKeyRow {
  issuerId: string;
  kid: string;
  alg: KeyAlg;
  publicJwk: Record<string, unknown>;
}

const isCode = (err: unknown, code: string) =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === code;

export function createKeyStore(options: KeyStoreOptions): KeyStore {
  const decrypt =
    options.decrypt ??
    ((pem: string, passphrase: string) =>
      createPrivateKey({ key: pem, format: 'pem', passphrase }));
  const platform = options.platform ?? process.platform;
  const now = options.now ?? Date.now;
  const backoffMs = (options.retryBackoffSeconds ?? DEFAULT_RETRY_BACKOFF_SECONDS) * 1000;

  // Private state: decrypted keys never leave this closure except to the signer
  const cache = new Map<string, SigningKey>(); // issuerId → active key
  // issuerId → last failure of its active key, with the time it happened (retry backoff)
  const failed = new Map<string, KeyFailure & { at: number }>();
  const inflight = new Map<string, Promise<SigningKey>>(); // `${issuerId}/${kid}` → loading
  let initialised = false;
  const dataKeys = new Map<string, Promise<DataKey>>(); // name → loading or loaded (a failure is not kept)
  let bundleEntries: BundleEntry[] | null | undefined; // parsed lazily, once

  const activeIssuerRows = async (issuerId?: string): Promise<ActiveKeyRow[]> =>
    (
      await options.db
        .select({
          issuerId: issuerKeys.issuerId,
          kid: issuerKeys.kid,
          publicJwk: issuerKeys.publicJwk,
        })
        .from(issuerKeys)
        .where(
          issuerId
            ? and(eq(issuerKeys.status, 'active'), eq(issuerKeys.issuerId, issuerId))
            : eq(issuerKeys.status, 'active'),
        )
    ).map((row) => ({ ...row, alg: 'RS256' }));
  const activeVerifierRows = async (id?: string): Promise<ActiveKeyRow[]> =>
    (
      await options.db
        .select({
          id: verifierKeys.organisationId,
          kid: verifierKeys.kid,
          publicJwk: verifierKeys.publicJwk,
        })
        .from(verifierKeys)
        .where(
          id
            ? and(eq(verifierKeys.status, 'active'), eq(verifierKeys.organisationId, id))
            : eq(verifierKeys.status, 'active'),
        )
    ).map(({ id: organisationId, ...row }) => ({
      ...row,
      issuerId: verifierKeyOwner(organisationId),
      alg: 'ES256',
    }));
  const activePlatformRows = async (): Promise<ActiveKeyRow[]> =>
    (
      await options.db
        .select({ kid: platformKeys.kid, publicJwk: platformKeys.publicJwk })
        .from(platformKeys)
        .where(eq(platformKeys.status, 'active'))
    ).map((row) => ({ ...row, issuerId: PLATFORM_KEY_OWNER, alg: 'ES256' }));

  const activeRows = async (owner?: string): Promise<ActiveKeyRow[]> => {
    if (owner === undefined) {
      return [
        ...(await activeIssuerRows()),
        ...(await activeVerifierRows()),
        ...(await activePlatformRows()),
      ];
    }
    if (owner === PLATFORM_KEY_OWNER) return activePlatformRows();
    if (owner.startsWith(VERIFIER_PREFIX))
      return activeVerifierRows(owner.slice(VERIFIER_PREFIX.length));
    return activeIssuerRows(owner);
  };

  const keyFilePath = (row: ActiveKeyRow) => {
    try {
      return join(options.keysDir, issuerKeyFileNames(row.kid).privateKey);
    } catch {
      throw new KeyStoreError('KEY_SOURCE_INVALID', row.issuerId, row.kid);
    }
  };

  /** The encrypted PEM of one key, from the given source. */
  const readPem = async (row: ActiveKeyRow, source: KeySource): Promise<string> => {
    if (source === 'env') {
      if (bundleEntries === undefined) bundleEntries = parseBundle(options.bundle);
      if (bundleEntries === null)
        throw new KeyStoreError('KEY_SOURCE_INVALID', row.issuerId, row.kid);
      const entry = bundleEntries.find(
        (e): e is SigningBundleEntry =>
          'issuerId' in e && e.issuerId === row.issuerId && e.kid === row.kid,
      );
      if (!entry) throw new KeyStoreError('KEY_NOT_FOUND', row.issuerId, row.kid);
      return entry.encryptedPrivateKeyPem;
    }
    try {
      return await readFile(keyFilePath(row), 'utf8');
    } catch (err) {
      if (err instanceof KeyStoreError) throw err;
      throw new KeyStoreError(
        isCode(err, 'ENOENT') ? 'KEY_NOT_FOUND' : 'KEY_SOURCE_INVALID',
        row.issuerId,
        row.kid,
      );
    }
  };

  /** Reads, refuses unencrypted keys, decrypts once, and checks kid and public key. */
  const loadVerified = async (row: ActiveKeyRow, source: KeySource) => {
    const pem = await readPem(row, source);
    if (!ENCRYPTED_PKCS8.test(pem.trim() + '\n')) {
      throw new KeyStoreError('KEY_UNENCRYPTED', row.issuerId, row.kid);
    }
    if (!options.passphrase) throw new KeyStoreError('KEY_DECRYPT_FAILED', row.issuerId, row.kid);
    let privateKey: KeyObject;
    try {
      privateKey = decrypt(pem, options.passphrase);
    } catch {
      // The library message is dropped on purpose
      throw new KeyStoreError('KEY_DECRYPT_FAILED', row.issuerId, row.kid);
    }
    const usable =
      row.alg === 'RS256'
        ? privateKey.asymmetricKeyType === 'rsa'
        : privateKey.asymmetricKeyType === 'ec' &&
          privateKey.asymmetricKeyDetails?.namedCurve === 'prime256v1';
    if (!usable) throw new KeyStoreError('KEY_SOURCE_INVALID', row.issuerId, row.kid);
    const derived = createPublicKey(privateKey).export({ format: 'jwk' }) as Record<string, string>;
    const thumbprint =
      row.alg === 'RS256'
        ? computeRsaJwkThumbprint({ e: derived.e!, kty: derived.kty!, n: derived.n! })
        : computeEcJwkThumbprint({
            crv: derived.crv!,
            kty: derived.kty!,
            x: derived.x!,
            y: derived.y!,
          });
    if (thumbprint !== row.kid) throw new KeyStoreError('KEY_KID_MISMATCH', row.issuerId, row.kid);
    const stored = row.publicJwk;
    const members = row.alg === 'RS256' ? ['kty', 'n', 'e'] : ['kty', 'crv', 'x', 'y'];
    if (members.some((name) => stored[name] !== derived[name])) {
      throw new KeyStoreError('KEY_PUBLIC_MISMATCH', row.issuerId, row.kid);
    }
    return { pem, privateKey };
  };

  /** Loads an active key into the cache (one decryption, even for concurrent callers). */
  const load = (row: ActiveKeyRow): Promise<SigningKey> => {
    const inflightKey = `${row.issuerId}/${row.kid}`;
    const pending = inflight.get(inflightKey);
    if (pending) return pending;
    const promise = (async () => {
      try {
        const { privateKey } = await loadVerified(row, options.source);
        const key = { kid: row.kid, privateKey };
        cache.set(row.issuerId, key);
        failed.delete(row.issuerId);
        return key;
      } catch (err) {
        cache.delete(row.issuerId);
        if (err instanceof KeyStoreError) {
          failed.set(row.issuerId, {
            issuerId: row.issuerId,
            kid: row.kid,
            code: err.code,
            at: now(),
          });
        }
        throw err;
      } finally {
        inflight.delete(inflightKey);
      }
    })();
    inflight.set(inflightKey, promise);
    return promise;
  };

  const getSigningKey = async (issuerId: string): Promise<SigningKey> => {
    const [row] = await activeRows(issuerId);
    if (!row) throw new KeyStoreError('KEY_NOT_FOUND', issuerId, '(no active key)');
    const cached = cache.get(issuerId);
    if (cached && cached.kid === row.kid) return cached;
    // Retry backoff: a recent failure of this key is answered from memory, without decrypting
    const failure = failed.get(issuerId);
    if (failure && failure.kid === row.kid && now() - failure.at < backoffMs) {
      throw new KeyStoreError(failure.code, issuerId, row.kid);
    }
    return load(row);
  };

  const dataKeyPath = (name: string) => join(options.keysDir, dataKeyFileName(name));

  /** A new data key file (mode 0600, never over an existing one). Returns false when one appeared meanwhile. */
  const writeDataKeyFile = async (
    name: string,
    path: string = dataKeyPath(name),
  ): Promise<boolean> => {
    const owner = dataKeyOwner(name);
    if (!options.passphrase) throw new KeyStoreError('KEY_DECRYPT_FAILED', owner, '(new)');
    const kid = randomBytes(16).toString('base64url');
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', await deriveFileKey(options.passphrase, salt), iv);
    cipher.setAAD(dataKeyAad(name, kid));
    const key = randomBytes(32);
    const sealed = Buffer.concat([cipher.update(key), cipher.final(), cipher.getAuthTag()]);
    key.fill(0);
    const content = JSON.stringify({
      v: 1,
      kid,
      salt: salt.toString('base64url'),
      iv: iv.toString('base64url'),
      ciphertext: sealed.toString('base64url'),
    });
    try {
      await writeFile(path, `${content}\n`, { mode: 0o600, flag: 'wx' });
      return true;
    } catch (err) {
      if (isCode(err, 'EEXIST')) return false;
      throw new KeyStoreError('KEY_SOURCE_INVALID', owner, kid);
    }
  };

  /** The encrypted file content of a data key (file or bundle); null when there is none. */
  const readDataKeyFile = async (name: string, source: KeySource): Promise<string | null> => {
    if (source === 'env') {
      if (bundleEntries === undefined) bundleEntries = parseBundle(options.bundle);
      if (bundleEntries === null)
        throw new KeyStoreError('KEY_SOURCE_INVALID', dataKeyOwner(name), '(bundle)');
      const entry = bundleEntries.find((e) => 'dataKey' in e && e.dataKey === name);
      return entry && 'encryptedDataKey' in entry ? entry.encryptedDataKey : null;
    }
    try {
      return await readFile(dataKeyPath(name), 'utf8');
    } catch (err) {
      if (isCode(err, 'ENOENT')) return null;
      throw new KeyStoreError('KEY_SOURCE_INVALID', dataKeyOwner(name), '(file)');
    }
  };

  /** Decrypts a data key file's content with the passphrase. */
  const openDataKeyFile = async (name: string, content: string): Promise<DataKey> => {
    const owner = dataKeyOwner(name);
    let file: z.infer<typeof dataKeyFileSchema>;
    try {
      const parsed = dataKeyFileSchema.safeParse(JSON.parse(content));
      if (!parsed.success) throw new Error('invalid');
      file = parsed.data;
    } catch {
      throw new KeyStoreError('KEY_SOURCE_INVALID', owner, '(file)');
    }
    if (!options.passphrase) throw new KeyStoreError('KEY_DECRYPT_FAILED', owner, file.kid);
    try {
      const sealed = Buffer.from(file.ciphertext, 'base64url');
      const decipher = createDecipheriv(
        'aes-256-gcm',
        await deriveFileKey(options.passphrase, Buffer.from(file.salt, 'base64url')),
        Buffer.from(file.iv, 'base64url'),
      );
      decipher.setAAD(dataKeyAad(name, file.kid));
      decipher.setAuthTag(sealed.subarray(32));
      const raw = Buffer.concat([decipher.update(sealed.subarray(0, 32)), decipher.final()]);
      const key = createSecretKey(raw);
      raw.fill(0);
      return { kid: file.kid, key };
    } catch {
      throw new KeyStoreError('KEY_DECRYPT_FAILED', owner, file.kid);
    }
  };

  /** The content of a data key file at `path`; null when there is none. */
  const readKeyFileAt = async (name: string, path: string): Promise<string | null> => {
    try {
      return await readFile(path, 'utf8');
    } catch (err) {
      if (isCode(err, 'ENOENT')) return null;
      throw new KeyStoreError('KEY_SOURCE_INVALID', dataKeyOwner(name), '(file)');
    }
  };
  const fileModeOnly = (what: string) => {
    if (options.source === 'env') {
      throw new AppError(
        409,
        'KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE',
        `Keys are loaded from ISSUER_KEYS_BUNDLE (ISSUER_KEY_SOURCE=env): ${what} locally in file mode, then npm run keys:bundle.`,
      );
    }
  };
  const checkName = (name: string) => {
    if (!DATA_KEY_NAME.test(name))
      throw new KeyStoreError('KEY_SOURCE_INVALID', 'data:?', '(name)');
  };

  const loadDataKey = async (name: string): Promise<DataKey> => {
    if (!DATA_KEY_NAME.test(name))
      throw new KeyStoreError('KEY_SOURCE_INVALID', 'data:?', '(name)');
    let content = await readDataKeyFile(name, options.source);
    if (content === null && options.source === 'file' && options.createDataKeys) {
      await writeDataKeyFile(name);
      content = await readDataKeyFile(name, 'file');
    }
    if (content === null) throw new KeyStoreError('KEY_NOT_FOUND', dataKeyOwner(name), '(none)');
    return openDataKeyFile(name, content);
  };

  const getDataKey = (name: string): Promise<DataKey> => {
    let loading = dataKeys.get(name);
    if (!loading) {
      loading = loadDataKey(name);
      dataKeys.set(name, loading);
      // A failure is not cached: the next call tries again (e.g. after keys:init)
      loading.catch(() => dataKeys.delete(name));
    }
    return loading;
  };

  return {
    source: options.source,

    getDataKey,

    async ensureDataKey(name) {
      fileModeOnly('make the data key with npm run keys:init');
      checkName(name);
      if ((await readDataKeyFile(name, 'file')) !== null) return 'exists';
      return (await writeDataKeyFile(name)) ? 'created' : 'exists';
    },

    async findDataKey(name, kid) {
      checkName(name);
      if (!DATA_KID.test(kid)) return null;
      const active = await getDataKey(name).catch(() => null);
      if (active?.kid === kid) return active;
      if (options.source === 'env') return null;
      // the active file again: a rotation by another process may have replaced it (then it is cached anew)
      const current = await readDataKeyFile(name, 'file');
      if (current !== null) {
        const key = await openDataKeyFile(name, current);
        if (key.kid === kid) {
          dataKeys.set(name, Promise.resolve(key));
          return key;
        }
      }
      for (const path of [
        join(options.keysDir, nextDataKeyFileName(name)),
        join(options.keysDir, retiredDataKeyFileName(name, kid)),
      ]) {
        const content = await readKeyFileAt(name, path);
        if (content === null) continue;
        const key = await openDataKeyFile(name, content);
        if (key.kid === kid) return key;
      }
      return null;
    },

    async beginDataKeyRotation(name) {
      fileModeOnly('rotate the data key with npm run keys:rotate-data-key');
      checkName(name);
      const activeContent = await readDataKeyFile(name, 'file');
      if (activeContent === null)
        throw new KeyStoreError('KEY_NOT_FOUND', dataKeyOwner(name), '(none)');
      const active = await openDataKeyFile(name, activeContent);
      const nextPath = join(options.keysDir, nextDataKeyFileName(name));
      const created = await writeDataKeyFile(name, nextPath);
      const nextContent = await readKeyFileAt(name, nextPath);
      /* v8 ignore next -- written just above, or already there */
      if (nextContent === null)
        throw new KeyStoreError('KEY_NOT_FOUND', dataKeyOwner(name), '(next)');
      return { active, next: await openDataKeyFile(name, nextContent), resumed: !created };
    },

    async finishDataKeyRotation(name) {
      fileModeOnly('rotate the data key with npm run keys:rotate-data-key');
      checkName(name);
      const nextPath = join(options.keysDir, nextDataKeyFileName(name));
      const nextContent = await readKeyFileAt(name, nextPath);
      if (nextContent === null) return null;
      const next = await openDataKeyFile(name, nextContent);
      const activeContent = await readDataKeyFile(name, 'file');
      /* v8 ignore next -- beginDataKeyRotation() needs an active key; nothing removes it */
      if (activeContent === null)
        throw new KeyStoreError('KEY_NOT_FOUND', dataKeyOwner(name), '(none)');
      const active = await openDataKeyFile(name, activeContent);
      // 1. keep the old key (never over an existing file: a repeated run finds it there)
      try {
        await writeFile(
          join(options.keysDir, retiredDataKeyFileName(name, active.kid)),
          activeContent,
          {
            mode: 0o600,
            flag: 'wx',
          },
        );
      } catch (err) {
        if (!isCode(err, 'EEXIST'))
          throw new KeyStoreError('KEY_SOURCE_INVALID', dataKeyOwner(name), active.kid);
      }
      // 2. the new key becomes the active one: one rename over the old file (atomic)
      await rename(nextPath, dataKeyPath(name));
      dataKeys.delete(name);
      return { retiredKid: active.kid, activeKid: next.kid };
    },

    async init(initOptions = {}) {
      const rows = await activeRows();
      const failures: KeyFailure[] = [];
      for (const row of rows) {
        try {
          await load(row);
        } catch (err) {
          if (!(err instanceof KeyStoreError)) throw err;
          failures.push({ issuerId: row.issuerId, kid: row.kid, code: err.code });
        }
      }
      initialised = true;

      const insecureFiles: { issuerId: string; kid: string }[] = [];
      let permissionCheck: KeyStoreInitReport['permissionCheck'] = 'not_applicable';
      if (options.source === 'file' && initOptions.checkFilePermissions) {
        if (platform === 'win32') {
          permissionCheck = 'skipped_windows';
        } else {
          permissionCheck = 'checked';
          for (const row of rows) {
            if (!cache.has(row.issuerId)) continue;
            try {
              const { mode } = await stat(keyFilePath(row));
              if ((mode & 0o077) !== 0)
                insecureFiles.push({ issuerId: row.issuerId, kid: row.kid });
            } catch {
              // Already loaded once: a file that vanished since is not a permission problem
            }
          }
        }
      }
      return {
        activeKeys: rows.length,
        loaded: rows.length - failures.length,
        failures,
        insecureFiles,
        permissionCheck,
      };
    },

    getSigningKey,

    async reload(issuerId) {
      cache.delete(issuerId);
      failed.delete(issuerId);
      const [row] = await activeRows(issuerId);
      if (row) await load(row);
    },

    async status() {
      const rows = await activeRows();
      const loaded = rows.filter((r) => cache.get(r.issuerId)?.kid === r.kid).length;
      const failedCount = rows.filter((r) => failed.get(r.issuerId)?.kid === r.kid).length;
      const degraded = failedCount > 0 || (initialised && loaded < rows.length);
      return {
        status: degraded ? 'degraded' : 'ok',
        activeKeys: rows.length,
        loaded,
        failed: failedCount,
      };
    },

    async createKeyPair(alg: KeyAlg) {
      if (options.source === 'env') {
        throw new AppError(
          409,
          'KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE',
          'Keys are loaded from ISSUER_KEYS_BUNDLE (ISSUER_KEY_SOURCE=env), so they cannot be generated here. Generate the key locally with the CLI (npm run keys:init, then npm run keys:bundle), update ISSUER_KEYS_BUNDLE on the host and redeploy.',
        );
      }
      if (!options.passphrase) {
        throw new AppError(
          503,
          'KEY_PASSPHRASE_NOT_CONFIGURED',
          'ISSUER_KEY_PASSPHRASE must be set in backend/.env before signing keys can be generated',
        );
      }
      const keyPair =
        alg === 'ES256'
          ? await generateEs256Keys({ passphrase: options.passphrase })
          : await generateIssuerKeys({ passphrase: options.passphrase });
      await saveIssuerKeyPair(options.keysDir, keyPair);
      const names = issuerKeyFileNames(keyPair.kid);
      return {
        kid: keyPair.kid,
        // each overload's own type: the two algorithms have different members
        publicJwk: keyPair.publicJwk as never,
        createdAt: keyPair.createdAt,
        discard: async () => {
          await Promise.all([
            rm(join(options.keysDir, names.privateKey), { force: true }),
            rm(join(options.keysDir, names.publicJwk), { force: true }),
          ]);
        },
      };
    },

    async writeBundle(outPath, writeOptions = {}) {
      const rows = await activeRows();
      if (rows.length === 0) throw new Error('There is no active key: run npm run keys:init first');
      const entries: BundleEntry[] = [];
      for (const row of [...rows].sort((a, b) => a.issuerId.localeCompare(b.issuerId))) {
        // Same checks as start-up, so a broken key is never bundled
        const { pem } = await loadVerified(row, 'file');
        entries.push({ issuerId: row.issuerId, kid: row.kid, encryptedPrivateKeyPem: pem });
      }
      // The data key, still encrypted with the passphrase (checked by decrypting it once)
      const dataKeyFile = await readDataKeyFile(VERIFICATION_DATA_KEY, 'file');
      let dataKid: string | null = null;
      if (dataKeyFile !== null) {
        dataKid = (await openDataKeyFile(VERIFICATION_DATA_KEY, dataKeyFile)).kid;
        entries.push({ dataKey: VERIFICATION_DATA_KEY, encryptedDataKey: dataKeyFile.trim() });
      }
      const content = Buffer.from(JSON.stringify(entries)).toString('base64');
      try {
        await writeFile(outPath, `${content}\n`, {
          mode: 0o600,
          flag: writeOptions.force ? 'w' : 'wx',
        });
      } catch (err) {
        if (isCode(err, 'EEXIST')) {
          throw new Error(
            `${outPath} already exists. Run with --force to replace it (the old bundle stops matching after a key rotation anyway).`,
          );
        }
        throw new Error('The bundle file could not be written');
      }
      await chmod(outPath, 0o600); // an overwritten file keeps its old mode otherwise
      return {
        path: outPath,
        keys: entries.map((e) =>
          'issuerId' in e
            ? { issuerId: e.issuerId, kid: e.kid }
            : { issuerId: dataKeyOwner(e.dataKey), kid: dataKid ?? '' },
        ),
      };
    },
  };
}

/** The key store described by the configuration (app.ts, server.ts, the CLI). */
export function keyStoreFromConfig(
  db: Pick<Db, 'select'>,
  config: {
    ISSUER_KEY_SOURCE: KeySource;
    ISSUER_KEYS_DIR: string;
    ISSUER_KEY_PASSPHRASE?: string | undefined;
    ISSUER_KEYS_BUNDLE?: string | undefined;
    KEY_RETRY_BACKOFF_SECONDS?: number | undefined;
    NODE_ENV?: 'development' | 'test' | 'production';
  },
): KeyStore {
  return createKeyStore({
    db,
    createDataKeys: config.NODE_ENV !== 'production',
    source: config.ISSUER_KEY_SOURCE,
    keysDir: config.ISSUER_KEYS_DIR,
    passphrase: config.ISSUER_KEY_PASSPHRASE,
    bundle: config.ISSUER_KEYS_BUNDLE,
    ...(config.KEY_RETRY_BACKOFF_SECONDS === undefined
      ? {}
      : { retryBackoffSeconds: config.KEY_RETRY_BACKOFF_SECONDS }),
  });
}
