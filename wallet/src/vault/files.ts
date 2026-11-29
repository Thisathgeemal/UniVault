/**
 * The vault's files (docs/security/credential-vault.md §3): <documents>/vault/<id>.json and
 * index.json, ciphertext only. Nothing in a name says anything about a credential: an id is 16
 * random bytes in hex.
 *
 * WRITES are atomic for a new file: written to <name>.tmp, then moved into place. Replacing an
 * existing file is NOT atomic on iOS (expo-file-system removes the old file, then moves), so
 * credential files are only ever written once; the index, the only file that is replaced, can be
 * rebuilt from them. Left-over .tmp files are deleted at start-up,
 * except an index.json.tmp whose index.json is gone (a replacement interrupted on iOS): it is the new
 * index and is moved into place.
 * Every function throws VaultStoreError when the file system fails.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { VaultStoreError } from './errors';

export const INDEX_ID = 'index';
const RECORD_FILE = /^([0-9a-f]{32})\.json$/;
const TEMP_SUFFIX = '.tmp';

export const isRecordId = (id: string): boolean => /^[0-9a-f]{32}$/.test(id);

const directory = () => new Directory(Paths.document, 'vault');
const fileOf = (id: string) => new File(directory(), `${id}.json`);

async function guarded<T>(task: () => T | Promise<T>): Promise<T> {
  try {
    return await task();
  } catch {
    throw new VaultStoreError();
  }
}

/** The names of the files in the vault directory ([] when there is none yet). */
function names(): string[] {
  const dir = directory();
  if (!dir.exists) return [];
  return dir
    .list()
    .map((entry) => decodeURIComponent(entry.uri).replace(/\/$/, '').split('/').pop()!);
}

/** The ids of the stored credentials. */
export const listRecordIds = (): Promise<string[]> =>
  guarded(() => names().flatMap((name) => RECORD_FILE.exec(name)?.[1] ?? []));

/** Any credential or index file? */
export const hasVaultFiles = (): Promise<boolean> =>
  guarded(() => names().some((name) => RECORD_FILE.test(name) || name === `${INDEX_ID}.json`));

/** The content of a file, or null if it does not exist. */
export const readVaultFile = (id: string): Promise<string | null> =>
  guarded(async () => {
    const file = fileOf(id);
    return file.exists ? file.text() : null;
  });

/** Writes a file through a temporary one. `replace` only for the index (see above). */
export const writeVaultFile = (
  id: string,
  content: string,
  { replace = false }: { replace?: boolean } = {},
): Promise<void> =>
  guarded(async () => {
    directory().create({ intermediates: true, idempotent: true });
    const temp = new File(directory(), `${id}.json${TEMP_SUFFIX}`);
    await temp.write(content);
    await temp.move(fileOf(id), { overwrite: replace });
  });

/** Deletes a file (a missing one is not an error). */
export const deleteVaultFile = (id: string): Promise<void> =>
  guarded(() => {
    const file = fileOf(id);
    if (file.exists) file.delete();
  });

/** Finishes an interrupted index replacement and deletes other left-overs (start-up). */
export const settleTempFiles = (): Promise<void> =>
  guarded(async () => {
    const found = names();
    const index = `${INDEX_ID}.json`;
    for (const name of found) {
      if (!name.endsWith(TEMP_SUFFIX)) continue;
      const file = new File(directory(), name);
      if (name === index + TEMP_SUFFIX && !found.includes(index)) await file.move(fileOf(INDEX_ID));
      else file.delete();
    }
  });

/** Deletes the whole vault directory. */
export const deleteAllVaultFiles = (): Promise<void> =>
  guarded(() => {
    const dir = directory();
    if (dir.exists) dir.delete();
  });
