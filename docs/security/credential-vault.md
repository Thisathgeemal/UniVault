# Credential vault

**Sprint:** 2 · **Requirements:** FR-WAL-03 (holder control), NFR-08 (PDPA) · **Decisions:** 028, 023
(storage tiers), 026 (app lock), 027 (holder keys) · **Code:**
[`wallet/src/vault/`](../../wallet/src/vault/),
[`wallet/plugins/with-no-android-backup.js`](../../wallet/plugins/with-no-android-backup.js) ·
**Tests:** `wallet/test/vault.test.ts`, `vault-ui.test.tsx`

The wallet keeps each received credential in its own encrypted file. The files can be opened only on
this phone and only while the wallet is unlocked.

## 1. Cipher

**AES-256-GCM from `expo-crypto` 58.0.9** (native: CryptoKit on iOS, `javax.crypto` on Android).

| Candidate                  | Expo Go | Assessment                                                                                                                          |
| -------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **`expo-crypto` (chosen)** | yes     | Native code of the operating system, already a dependency, takes our nonce and associated data. Its tag length is fixed at 16 bytes |
| `@noble/ciphers`           | yes     | Pure JavaScript: a new dependency, slower, and its timing depends on the JavaScript engine. It would have been the fallback         |

**Known-answer tests:** test cases 13, 14, 15 and 16 (256-bit key, 96-bit IV; 16 with associated
data) of the GCM specification by McGrew and Viega, Appendix B, submitted to NIST for SP 800-38D
(`src/vault/gcm-vectors.ts`). In Jest they run through expo-crypto's JavaScript layer on its WebCrypto
backend, because native modules do not exist there. **On a phone, Diagnostics → Run vault self-test
runs the same vectors through the native implementation.** One Jest test also decrypts a vault file
with Node's own crypto.

## 2. Keys and nonces

- **Vault key:** 32 bytes from `secureRandomBytes()` (the checked secure source, holder-keys.md §3), in
  the secure store as `univault.vaultKey`, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, no OS prompt: access is
  gated by the app lock. Created by the first `put()`, and **never while vault files exist** (a new key
  would make them unreadable for good). Read for one operation at a time; its bytes are overwritten
  after import (best effort: the stored string, and the native key object until it is collected,
  remain). Never logged or exported.
- **Nonce:** 12 bytes from the same source for **every** encryption. `seal()` draws it itself, so no
  caller can choose, derive or reuse one. If secure randomness is unavailable nothing is encrypted.
  NIST SP 800-38D allows random 96-bit nonces for up to 2^32 encryptions under one key; a wallet makes a
  few per credential.

## 3. Format

`<documents>/vault/<id>.json` and `<documents>/vault/index.json`:

```json
{ "v": 1, "alg": "A256GCM", "id": "<id>", "iv": "<12 bytes>", "ct": "<ciphertext and 16-byte tag>" }
```

- **Names:** `<id>` is 16 random bytes in hex. No name says anything about issuer, holder or type.
- **Associated data:** UTF-8 of `univault-vault|v1|<id>`, with the id from the **file name**. A file
  copied or renamed to another id fails, also when the inner `id` is changed to match.
- **Payload (inside the ciphertext), versioned and immutable:** `{ v: 1, sdJwt, holderKid, credentialId,
credentialType, issuer { id, name }, holderDisplayName, issuedAt, expiresAt, receivedAt, claimLabels? }`. The
  disclosures are part of the compact `sdJwt` and are not stored twice. Anything unexpected makes the
  record unreadable; unknown members are dropped.
- **Claim labels:** `claimLabels` = `[{ name, en?, si? }]` (at most 100), the issuer's names for the claims from its
  metadata at the time of receiving, for the detail screen. Cleaned (no invisible characters, 100 characters); other
  languages are dropped. They are **not signed**: display only, never used to decide anything (masking goes by the
  claim's own name). Optional: files from before 30 Nov 2026 have none and stay as they are (a file is never replaced).
- **Index (same format, id `index`):** `{ v: 1, indexVersion, entries, history? }`, entry = `{ id, sha256,
holderKid, state, summary }`. `sha256` (of the file content) notices a changed file, so listing decrypts
  only the index and what changed. `state` is `active` or `deleting` (§4).
- **Summary:** `{ credentialType, issuerId, credentialId, issuerName, holderDisplayName, expiresAt, receivedAt, status }`: all the
  list screen and the status requests need. `issuerId`, `receivedAt` and `credentialId` were added on 30 Nov 2026. An index without them is not damaged:
  `list()` decrypts those credentials once and completes their entries (statuses, missing entries and unfinished
  removals stay). Rejecting it would have rebuilt the index, which loses all three.
- **Status:** `summary.status` = `{ value, checkedAt }` or `null` (never checked). **Status values live in
  the index summary, which can be replaced, and never in the immutable credential files.** `put(record,
status)` stores a first status; `applyStatuses()` (only `refreshStatuses()` calls it) rewrites the index only, in one save.
  A rebuilt index has no statuses, so a stale "valid" can never come back.
- **History:** `history` = the status changes the wallet learned, `{ id, credential, credentialType, issuerName, status, at, seen }`, at most 200, in the same save as the
  status. Absent in an older index. A rebuilt index has none: the history is lost with a damaged index. Removing a credential keeps its entries (marked as seen).
- **Final states stay:** `nextStatus()` never turns revoked or replaced into something usable, whatever an answer says.

## 4. Writes

- A new file is written to `<name>.tmp` and then moved into place. Left-over `.tmp` files are ignored
  and deleted at start-up, except an `index.json.tmp` whose `index.json` is gone: that is a replacement
  interrupted on iOS, and it is moved into place.
- **Replacing a file is not atomic on iOS** (expo-file-system removes the old one, then moves). So a
  credential file is written once and never replaced; the index, the only replaced file, is rebuilt
  from the credential files when it is missing or damaged.
- **Delete (only when the holder removes a credential):** index entry `deleting` → file → holder key
  (`deleteKey(holderKid)`) → entry removed. If it is interrupted, the next `list()` finishes what is
  marked `deleting`. Marking failed: nothing is deleted.
- **A missing file is not a deletion.** An `active` entry without a file is listed as missing; its entry
  and its holder key stay until the holder presses Remove. If the file comes back it is readable again.
- Not handled: `fsync`. After a power cut the operating system may lose the last file.

### Index version (rollback protection)

Every save writes version n + 1 **inside the encrypted index** and then the same number to the counter
`univault.vaultIndexVersion` in the secure store. On load:

| Index compared with the counter | Meaning                                      | Result                                                          |
| ------------------------------- | -------------------------------------------- | --------------------------------------------------------------- |
| Equal                           | Normal                                       | Accepted                                                        |
| Ahead by one                    | Stopped between the two writes               | Accepted; the counter is repaired before anything else is saved |
| Lower                           | An older index was put back                  | `VaultRolledBack`: Recovery                                     |
| Further ahead                   | The counter was lost or put back             | `VaultRolledBack`: Recovery                                     |
| Counter missing (counts as 0)   | Fine only for version 1, the very first save | Otherwise `VaultRolledBack`                                     |
| Counter malformed               | Damage                                       | Recovery, already at start-up                                   |
| Index missing or unreadable     | Nothing to compare                           | Rebuilt as counter + 1, without statuses                        |

**Why Recovery:** it is the existing rule for damaged security data, and an old index can hide a
revocation or bring back a removed credential. The version can only be read after decryption, so a
rollback shows **after the unlock**, not at start-up, and again after every restart until the wallet is
reset. Every vault operation refuses a rolled-back index and writes nothing.

## 5. Locked and unlocked

- `VaultLockBridge` (inside the `LockProvider`) opens the vault exactly while the wallet is set up and
  unlocked. It is the only caller of `openVault()` (a test checks it).
- **Locked:** `put`, `get`, `list` and `delete` throw `VaultLockedError` before the key is read. An
  operation that is still running when the lock comes delivers nothing, even if the wallet is unlocked
  again at once.
- **Leaving the detail screen** drops that credential too, from the screen and from the cache (`forget(id)`).
- **Every lock** (`onLock`) closes the vault and clears its cache synchronously. Screens stay mounted
  behind the lock screen, so they drop decrypted data too (`src/vault/use-vault.ts`) and read it again
  after the unlock.
- `wipe()` and the start-up check `inspectVault()` work while locked: they decrypt nothing.

## 6. Failures

| Failure                                          | What happens                                                                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| One file damaged, swapped, or of another version | `VaultRecordUnreadable`: its own error card "This credential can't be read" with Remove; the others keep working |
| File missing (the index knows it)                | Error card "This credential is missing from this phone" with Remove; nothing is deleted before that              |
| Index missing or damaged                         | Rebuilt by `list()`; statuses start again at "not checked"                                                       |
| Index older than the counter                     | `VaultRolledBack`: Recovery (§4)                                                                                 |
| Vault files without a usable key                 | `VaultKeyMissing`; status `damaged`: the Recovery screen, at start-up or when noticed later                      |
| Vault data without a PIN verifier or holder keys | Status `damaged`: Recovery; never a new PIN                                                                      |
| Secure store or file system not working now      | `VaultStoreError` ("Try again"), or status `unavailable`; nothing is deleted                                     |
| Reset wallet, fresh-install wipe                 | Every vault file, the vault key and the version counter are deleted (wallet-authentication.md §10)               |

Errors have fixed messages and no cause. Plaintext, ids and key bytes never appear in errors or logs.

## 7. Backups

| Where                                       | What happens to the vault files                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Android, development and release builds** | Excluded. Our config plugin sets `allowBackup="false"` and rules that exclude every domain from cloud backup and device transfer (Android 12+: `dataExtractionRules`; older: `fullBackupContent`). It replaces expo-secure-store's rules                                                                            |
| **Android, Expo Go**                        | Not controllable: Expo Go has its own manifest, so the plugin does not apply                                                                                                                                                                                                                                        |
| **iOS, all builds**                         | The documents folder is part of iCloud and computer backups. Excluding a file needs `isExcludedFromBackup`, which expo-file-system does not offer; it would take a native module (future work, with the development build). The caches folder is not backed up, but iOS may empty it, so it cannot hold credentials |

In every case the **vault key is this-device-only** and never in a backup, so files restored on another
phone are unreadable: the wallet there opens Recovery (files without a key), and recovery is reissue
(FR-WAL-04).

## 8. Threat model

| Threat                                              | What stops it                                                                                          | What remains                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| **Lost or stolen phone**                            | Phone lock, app lock with PIN attempt limits; the key is released only while the phone is unlocked     | A thief with the unlocked phone and the PIN                                       |
| **Malware or a person reading the files**           | Other apps cannot read the app's folder; on a rooted phone they get ciphertext, random names and sizes | File count, sizes and times are visible. Code running as the app can read the key |
| **Backup extraction**                               | Ciphertext only (or nothing, Android builds); the key never leaves the phone                           | –                                                                                 |
| **Tampering, swapping, rolling back files**         | GCM tag and associated data: unreadable, never wrong content; index version: an older index is refused | Deleting files; see §9 for the remaining rollback cases                           |
| **Looking at the phone while the wallet is locked** | Vault closed, caches and screens emptied, privacy cover                                                | –                                                                                 |

## 9. Limitations

- **Software key use.** The key is protected at rest by the Keychain / Keystore, but it is in the
  app's memory during an operation. In Expo Go there is no hardware-bound alternative; a
  development build could keep the AES key inside the Keystore.
- **The vault key is not wrapped with a PIN-derived key.** Considered and rejected for now: a 6-digit
  PIN has only 1,000,000 values, so a wrapped key that has been extracted is opened by trying them all
  (wallet-pin.md §1); biometric unlock would need a second wrapping; and changing the PIN would have to
  re-wrap without ever losing the key. The gain would be small, the risk of losing credentials real.
- **Decrypted data in JavaScript strings** cannot be overwritten; dropping references is all a lock
  can do.
- **Rollback cases that remain:** (1) an attacker who can write files **deletes** the index and puts an old
  credential file back: the credential appears again, with status "not checked"; its holder key was
  deleted with it, so it cannot be presented. (2) While the counter is one behind (stopped between the two
  writes), the previous index would also be accepted. (3) Credential files have no version of their own;
  they are immutable, so there is no older content to go back to.
- **A lost counter** with an index beyond version 1 opens Recovery although the credentials are intact.
  The counter and the vault key are in the same secure store, so losing only the counter is unlikely.
- **A rebuilt index** no longer knows missing files or interrupted removals; their holder keys then stay
  until the wallet is reset.
- **Status updates are planned, not built** (§3): the status task rewrites the index summary.

## 10. Developer tools (development builds only)

Diagnostics → **Vault**: the number of credentials, Add sample credential (the synthetic Diagnostics
SD-JWT with a holder key of its own; the fixture's `cnf` is another, discarded key, so it is for
storage tests only), Add mixed samples (an employer and a bank, one credential per state and one unreadable, each with
an unsigned SD-JWT of invented claims: for the list and the detail only), Run vault self-test (vectors, round trip, swap, tamper; removes what it made),
Show raw file (the JSON with the ciphertext) and Corrupt one record. Inline `__DEV__` gates drop the
card and the tools from release bundles (checked in a minified export; only constants remain, such as the
public test vectors and the synthetic fixture).

## 11. Never store an unverified credential

`verifyReceivedCredential()` (`src/offers/verify-credential.ts`) is the only way to a `vault.put()` of a received
credential (Diagnostics' samples are development only). All of these must hold:

| Check       | Rule                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signature   | RS256, with the key of the header's `kid` from the issuer's key set, found through `jwt-vc-issuer` and read **before** the code is used; same origin only |
| Header      | `typ` is `dc+sd-jwt`, no `crit`; no key-binding JWT attached                                                                                              |
| Issuer      | `iss` is exactly the offer's `credential_issuer`                                                                                                          |
| Type        | `vct` is the offered configuration's                                                                                                                      |
| Holder      | `cnf.jwk` is exactly the new key                                                                                                                          |
| Disclosures | each one's digest is in the signed `_sd`, none twice (crypto-core `validateDisclosures`)                                                                  |
| Time        | `exp` in the future, `nbf` and `iat` not (60 s tolerance)                                                                                                 |
| Id          | `jti` present (status checks need it)                                                                                                                     |

**Stored:** `sdJwt`, `holderKid`, `credentialId` (`jti`), `credentialType`, `issuer { id: iss, name }` (the signed
`issuer_name`, else the metadata name, else the host), `holderDisplayName` (`full_name`), `issuedAt`, `expiresAt`,
`receivedAt`, `claimLabels`; status `{ value: "valid", checkedAt: now }` in the index, because the issuer has just signed it.
**Not stored:** the code, the access token, the nonce, the proof, the issuer's metadata.

`put()` and a lock: before the file is written it throws `VaultLockedError` and nothing is stored; after that it
returns the id, because the credential is there (the result holds nothing decrypted).
