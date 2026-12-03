# Verification data: encryption at rest and threat model

How UniVault protects what it keeps of a verification: the disclosed claims of accepted results encrypted at rest ([Decision 050](../dev-log/decisions.md#decision-050-disclosed-claims-are-encrypted-at-rest-with-a-data-key-of-the-key-store)), and the threats to verification sessions, answers and results, with what stops them and what is accepted ([Decisions 051–053](../dev-log/decisions.md)).

Related: [verification-sessions-api.md](../api/verification-sessions-api.md), [presentation-verification.md](../verification/presentation-verification.md), [issuer-key-management.md](issuer-key-management.md) (the key store), [verifier-identity.md](verifier-identity.md).

## 1. What is stored, and where

| Table                       | What                                                                                          | Encrypted                                         |
| --------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `verification_sessions`     | Template, status, times, HASHES of the handle and nonce, the state                            | No (no holder data)                               |
| `verification_results`      | Outcome, the five checks as codes, credential type, issuer, time                              | No (no claim; a CHECK refuses anything but codes) |
| `verification_disclosures`  | The template's claims of an ACCEPTED result, for `VERIFICATION_RESULT_RETENTION_HOURS` (24 h) | **Yes**: `ciphertext` (migration 0021)            |
| `verification_result_views` | Who looked, the NAMES of the claims shown, and what was shown (`disclosures`)                 | No (names only; a CHECK)                          |

## 2. The cipher

`backend/src/services/disclosure-cipher.ts` (`sealClaims()`, `openClaims()`), called only by `verification-results.service.ts`.

- **AES-256-GCM** (`node:crypto`), 128-bit tag.
- **IV:** 96 random bits for every value (never reused: 2^-32 collision risk only after ~2^32 values with one key; UniVault stores a few per verification).
- **Associated data:** `univault-disclosures:<session id>`. A value copied into another session's row fails authentication.
- **Plaintext:** the JSON of the template's claims (`{ "full_name": …, … }`).
- **Stored form:** `v1.<kid>.<iv>.<ciphertext+tag>`, each part base64url (`kid` 22 characters, `iv` 16). Migration 0021's CHECK requires exactly this shape, so a plain value is refused by the database.
- **Errors:** `DisclosureCipherError` with a reason only (`format`, `kid`, `authentication`, `content`), never a value.

## 3. The data key

- **One 256-bit random key**, named `verification` (`VERIFICATION_DATA_KEY`), owned by the key store (`backend/src/keys/key-store.ts`, `getDataKey()`), the same owner as every private key (Decision 014).
- **File mode:** `ISSUER_KEYS_DIR/data-verification.key.json` = `{ v, kid, salt, iv, ciphertext }`: the key encrypted with AES-256-GCM under `scrypt(ISSUER_KEY_PASSPHRASE, salt)` (N 2^15, r 8, p 1), with the name and kid as associated data. Written with mode 0600, never over an existing file. The folder is git-ignored; `check:secrets` scans it.
- **Env mode:** an entry `{ dataKey: "verification", encryptedDataKey }` of `ISSUER_KEYS_BUNDLE`, added by `npm run keys:bundle` (still encrypted with the passphrase).
- **Made:** by `npm run keys:init` (prints only "generated the verification data key"), or on first use outside production.
- **Production:** never made automatically; the start-up check (`checkIssuerKeysAtStartup()`) reads it and **refuses to start** (exit 1, one fatal log line with the owner and code) when it is missing or does not decrypt. Outside production a missing key is a warning, and accepted results are recorded without their claims.
- **Never** in `.env`, a log, an API answer or the repository. The `VERIFICATION_DATA_KEY` environment fallback the task allowed was not needed and does not exist.
- Decrypted once per process and cached as a `KeyObject` (a failure is not cached: the next use tries again).

## 4. Where it is used

| When                                        | What happens                                                                                                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An answer is accepted (`receiveResponse()`) | `sealDisclosures()` encrypts the claims BEFORE the transaction; `recordResult()` stores the value. No key → the result without claims, warning "Verification disclosures not stored" (ids only)         |
| `GET /verifier/sessions/:id/result`         | The ONLY decryption. Fails (other kid, tampering, moved value, no key) → `disclosedClaims: null`, `disclosuresUnavailable: true`, view audit `disclosures = 'unavailable'`, warning with the session id |
| Lists, history, status, events, the session | Never read `verification_disclosures` (tests check that no claim value is in their answers)                                                                                                             |
| Retention                                   | Unchanged: `purgeExpiredDisclosures()` on every result read and at start-up (no scheduler exists)                                                                                                       |
| Migration 0021                              | DELETES every plaintext row of before (they lived 24 h at most); their results show the claims as unavailable                                                                                           |

The portal shows "These details are unavailable." for an unavailable value and "These details were deleted after the retention period." after the retention ([verifier-portal.md](../frontend/verifier-portal.md) §6.6).

## 5. Limits and future work

- Protects data **at rest** (a dump, a backup, the PGlite folder, a stray query). A running backend with the key and the passphrase can decrypt, as it can sign.
- **One active data key, no rotation command.** A new key makes stored values unavailable (24 h at most). Future: several kids (`data-verification.<kid>.key.json`), re-encryption on read.
- KMS/HSM for the key: future work, as for the signing keys (Decision 014).

## 6. Threat model of verification sessions and results

| Threat                                                                            | What stops it                                                                                                                                                                                        | What remains (accepted)                                                                                                              |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Someone learns a **session id** (address bar, logs, a screenshot)                 | **Decision 051:** the id (UUID v4, 122 random bits) is a label, not a secret. Staff endpoints need a portal token and the scope (`visibleTo()`); else the same 404. Wallet endpoints never take it   | Nothing: an id opens nothing                                                                                                         |
| Someone guesses a **request handle, nonce or state**                              | 256 random bits each; handle and nonce stored as hashes; state compared in constant time                                                                                                             | None in practice                                                                                                                     |
| Someone **photographs the QR code** and fetches the request                       | **Decision 052:** at most 3 fetches, each with a new nonce; only the newest counts. The request holds no personal data; the photographer cannot answer with the holder's credential (holder binding) | **Accepted denial of service:** the holder's later answer fails (`wrong_nonce`) or the address is used up; the verifier starts again |
| A **replayed presentation** (another session's answer)                            | Nonce and audience in the KB-JWT (`wrong_nonce`, `wrong_audience`)                                                                                                                                   | Nothing                                                                                                                              |
| **Oversized or deeply nested answers**, many queries or disclosures (CPU, memory) | **Decision 053:** body 256 KB, `vp_token` 200 000 characters, 5 queries, 10 presentations, 64 disclosures, depth 16 → `malformed_presentation` before any signature; rate limit per IP               | Nothing beyond one bounded request per IP and window                                                                                 |
| A **slow lookup** keeps answers open or is used to stall                          | **Decision 053:** 5 s time limit → `internal_error` (fail closed)                                                                                                                                    | A database slower than 5 s rejects valid answers                                                                                     |
| A **status lookup that fails** lets a revoked credential pass                     | `status_unavailable` fails the check (fail closed)                                                                                                                                                   | Nothing                                                                                                                              |
| **Duplicate or concurrent answers** (a second answer overrides the first)         | Conditional transitions: only the first moves `request_retrieved` → `response_received`; the rest get the same refusal                                                                               | Nothing                                                                                                                              |
| The wallet's answer **tells a forger which check failed**                         | Decision 049: `univault_outcome` only (accepted / rejected); refusals have two fixed texts                                                                                                           | One bit per presentation                                                                                                             |
| A **database dump or backup** shows claims                                        | **Decision 050:** AES-256-GCM with a key outside the database (key file or bundle + passphrase)                                                                                                      | Whoever has the database AND the key file AND the passphrase                                                                         |
| A stored value is **changed or moved** to another session                         | GCM tag; the session id is the associated data → "unavailable", audited, never another person's data                                                                                                 | The claims of that result cannot be shown                                                                                            |
| **Claims in logs**                                                                | Nothing of the answer is logged (tests capture every log line: vp_token, disclosures, KB-JWT, nonce, state, claim values, the ciphertext, the key)                                                   | Nothing                                                                                                                              |
| **Claims in the browser**                                                         | The result page keeps them in memory only (query `gcTime: 0`), never in localStorage, sessionStorage or the console (tests spy on them)                                                              | Whatever is on screen while the page is open                                                                                         |
| A staff member **sees another organisation's or a colleague's result**            | Scope rule (Decision 045): the same 404                                                                                                                                                              | An administrator sees the whole organisation (by design)                                                                             |
