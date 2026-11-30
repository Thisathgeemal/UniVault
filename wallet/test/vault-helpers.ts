/** Vault test data and direct access to the (in-memory) files, behind the vault's back. */
import { Directory, File, Paths } from 'expo-file-system';
import { createKey } from '../src/security/keys';
import type { NewVaultRecord } from '../src/vault/record';

const directory = () => new Directory(Paths.document, 'vault');

/** Every file below the documents directory: path relative to it → content. */
export function documentFiles(): Record<string, string> {
  const found: Record<string, string> = {};
  const root = Paths.document.uri;
  const visit = (dir: Directory) => {
    for (const entry of dir.list()) {
      if (entry instanceof Directory) visit(entry);
      else found[entry.uri.slice(root.length).replace(/^\//, '')] = entry.textSync();
    }
  };
  visit(Paths.document);
  return found;
}

export const vaultFileNames = (): string[] =>
  Object.keys(documentFiles())
    .filter((path) => path.startsWith('vault/'))
    .map((path) => path.slice('vault/'.length))
    .sort();

export const readRaw = (name: string): string => documentFiles()[`vault/${name}`]!;

export function writeRaw(name: string, content: string): void {
  directory().create({ intermediates: true, idempotent: true });
  new File(directory(), name).writeSync(content);
}

export function deleteRaw(name: string): void {
  new File(directory(), name).delete();
}

export function deleteVaultDirectory(): void {
  if (directory().exists) directory().delete();
}

/** Invented values that must never appear outside the ciphertext. */
export const SECRETS = {
  holder: 'Zyx Fixture Holder',
  issuer: 'Qwv Fixture Issuer (Demo)',
  issuerId: 'https://issuer.example/qwv-fixture',
  sdJwt:
    'eyJmaXh0dXJlIjoidmF1bHQifQ.eyJmaXh0dXJlIjoidmF1bHQiLCJfc2RfYWxnIjoic2hhLTI1NiIsIl9zZCI6WyJkU1ozYXpIWVl5a2tmN01adm85d3ZvNkxZdTFPbnZCZWh4c3FNelI4eDRNIl19.c2ln~WyJzYWx0IiwiZnVsbF9uYW1lIiwiWnl4Il0~',
  credentialId: 'fixture-credential-7f3a',
  type: 'KYCCredential',
} as const;

/** A known status, for put(record, STATUS). */
export const STATUS = { value: 'valid', checkedAt: '2026-11-29T08:06:00.000Z' } as const;

/** A record with a holder key of its own. */
export async function newRecord(overrides: Partial<NewVaultRecord> = {}): Promise<NewVaultRecord> {
  return {
    sdJwt: SECRETS.sdJwt,
    holderKid: overrides.holderKid ?? (await createKey('credential')).kid,
    credentialId: SECRETS.credentialId,
    credentialType: SECRETS.type,
    issuer: { id: SECRETS.issuerId, name: SECRETS.issuer },
    holderDisplayName: SECRETS.holder,
    issuedAt: '2026-11-29T08:00:00.000Z',
    expiresAt: '2099-11-29T08:00:00.000Z',
    receivedAt: '2026-11-29T08:05:00.000Z',
    ...overrides,
  };
}
