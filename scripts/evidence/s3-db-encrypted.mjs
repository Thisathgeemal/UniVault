/**
 * EVIDENCE ONLY (read-only): shows that the disclosed claims of an accepted verification are stored ENCRYPTED
 * (Decision 050, docs/security/verification-data-encryption.md, docs/dev-log/evidence/s3-response-result-guide.md).
 *
 *   node scripts/evidence/s3-db-encrypted.mjs                                  (backend/.data/univault, the dev default)
 *   node scripts/evidence/s3-db-encrypted.mjs pglite://./backend/.data/univault
 *   node scripts/evidence/s3-db-encrypted.mjs postgres://user@host/db           (password from PGPASSWORD, never an argument)
 *
 * It runs ONE SELECT on verification_disclosures and prints, for the newest row: the session id's first 8 characters,
 * the first 20 characters of the stored value, its length and whether it has the v1.<kid>.<iv>.<ct> shape, plus the
 * number of rows. It NEVER decrypts, never reads .env, a key file or the passphrase, and writes nothing (PGlite opens the
 * folder, so stop `npm run dev` first: PGlite is single-process).
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BACKEND = fileURLToPath(new URL('../../backend/', import.meta.url));
const SHAPE = /^v1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{24,}$/;
const SQL =
  'SELECT session_id::text AS session_id, ciphertext, (SELECT count(*)::int FROM verification_disclosures) AS total ' +
  'FROM verification_disclosures ORDER BY expires_at DESC LIMIT 1';

const target = process.argv[2] ?? 'pglite://./backend/.data/univault';

async function query() {
  if (/^postgres(ql)?:\/\//.test(target)) {
    const pg = await import(pathToFileURL(resolve(BACKEND, 'node_modules/pg/lib/index.js')).href);
    const client = new (pg.default ?? pg).Client({ connectionString: target });
    await client.connect();
    try {
      await client.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
      return (await client.query(SQL)).rows;
    } finally {
      await client.end();
    }
  }
  if (!target.startsWith('pglite://') || target === 'pglite://memory') {
    console.error(
      'Usage: node scripts/evidence/s3-db-encrypted.mjs [pglite://<folder> | postgres://…]',
    );
    process.exit(2);
  }
  const folder = resolve(target.slice('pglite://'.length));
  if (!existsSync(folder)) {
    console.error(
      `No database folder at ${folder} (run the backend once, or pass pglite://<folder>).`,
    );
    process.exit(2);
  }
  const { PGlite } = await import(
    pathToFileURL(resolve(BACKEND, 'node_modules/@electric-sql/pglite/dist/index.js')).href
  );
  const db = new PGlite(folder);
  try {
    return (await db.query(SQL)).rows;
  } finally {
    await db.close();
  }
}

let rows;
try {
  rows = await query();
} catch (error) {
  // the message of a driver error may quote SQL, never a value: still print its class only
  console.error(
    `The query failed (${error?.constructor?.name ?? 'Error'}). Is the backend stopped and migrated (0021)?`,
  );
  process.exit(1);
}

if (rows.length === 0) {
  console.log('verification_disclosures: 0 rows (accept a verification first: see the guide).');
  process.exit(0);
}
const [{ session_id: sessionId, ciphertext, total }] = rows;
console.log(`verification_disclosures: ${total} row(s); the newest:`);
console.log(`  session         ${sessionId.slice(0, 8)}…`);
console.log(`  stored value    ${ciphertext.slice(0, 20)}…`);
console.log(`  length          ${ciphertext.length} characters`);
console.log(
  `  shape           ${SHAPE.test(ciphertext) ? 'v1.<kid>.<iv>.<ciphertext> (encrypted)' : 'NOT the encrypted shape'}`,
);
console.log(
  `  starts with {   ${ciphertext.trimStart().startsWith('{') ? 'yes (plaintext JSON!)' : 'no'}`,
);
