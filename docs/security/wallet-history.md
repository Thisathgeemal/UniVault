# Wallet verification history: threat model

**Sprint:** 5 · **Requirements:** FR-WAL-03 (holder control), NFR-08 (PDPA) · **Decisions:** 090 (this model), 028 (vault), 049
(outcome), 046 (purpose), 047 (optional claims) · **Code:** [`wallet/src/history/`](../../wallet/src/history/),
[`wallet/src/vault/vault.ts`](../../wallet/src/vault/vault.ts) (`recordActivity`, `purgeHistory`, `onUnlocked`),
[`wallet/src/verifier/pending-request.ts`](../../wallet/src/verifier/pending-request.ts) · **Tests:** `wallet/test/history-record.test.ts`,
`history-vault.test.ts`, `history-ui.test.tsx`, `verification-request-ui.test.tsx`, `share.test.ts`

The wallet keeps a record of every verification attempt so the holder can see who asked for what and what happened. This document
says what is kept, where, and what the design protects against. The screens are in [mobile-wallet.md](../frontend/mobile-wallet.md)
§31.4.

## 1. What an entry holds

| Member                       | Content                                                                                      | Why                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `id`, `createdAt`            | 32 random hex characters; ISO instant                                                        | Delete one entry; order and retention                 |
| `kind`, `outcome`            | shared / declined / not_sent; accepted / not_accepted / delivered_unknown / null             | What happened (Decision 049: accepted or not, no why) |
| `notSentReason`              | auth_cancelled, auth_failed, network, request_expired, credential_invalid, app_locked, other | Why nothing was sent                                  |
| `verifier`                   | display name (en, si), legal name, domain, verified / unverified / unknown, as shown then    | Who asked, as the holder saw it                       |
| `template`                   | template id and version                                                                      | Purpose in the wallet's own words (Decision 046)      |
| `credentials`                | type, issuer name, vault id                                                                  | Which credential; "View credential"                   |
| `sharedClaimNames`           | names of the claims sent                                                                     | What was disclosed                                    |
| `withheldOptionalClaimNames` | names of optional claims asked for but not sent                                              | Selective disclosure made visible (Decision 047)      |
| `sessionReference`           | 8 lowercase hex or null (always null today, §6)                                              | Matching the verifier's record                        |
| `migratedFrom`               | 1 or null                                                                                    | "Not recorded" for fields v1 did not keep             |

**Never kept:** claim values, the request object, request_uri, nonce, `state`, response address, the presentation, `vp_token`,
disclosures, KB-JWT, keys or thumbprints, the verifier's free-text purpose (never shown either), error messages.

## 2. Storage

- In the **encrypted vault index** (`activity`, at most 500 entries, newest kept), AES-256-GCM with the vault key from the secure store
  (`univault.vaultKey`, this device only), rollback-protected by the index version counter (Decision 028,
  [credential-vault.md](credential-vault.md)). Nothing in AsyncStorage, logs, route params or the network.
- **Device-only:** never synced or sent; Android backup is off (`with-no-android-backup.js`), iOS secure-store items are this device
  only, so a restored phone has no vault key and no History.
- Readable only while the wallet is unlocked; screens read it through `useVaultActivity()` (dropped on lock).
- Reset wallet deletes it with the vault.

## 3. Threats and controls

| Threat                                                            | Control                                                                                                                                                                                    |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A bug or future change stores a value, token or key in History    | The vault is the gate: `recordActivity()` accepts only allow-listed members (`checkNewEntry`), each with its own rule, and a deny-list (§4); anything else is a TypeError, nothing written |
| A tampered or damaged index injects other data                    | `parseIndex()` applies the same strict validator (`isHistoryEntry`: no unknown keys, consistent kind / outcome / reason); an entry that fails makes the index damaged (Recovery)           |
| Someone with the unlocked phone reads where the holder has shared | Holder controls: delete one entry, Clear all, retention (default 12 months); the app lock and privacy cover as everywhere                                                                  |
| Someone with the locked phone or a file copy                      | Encrypted index; the key never leaves the secure store                                                                                                                                     |
| The verifier later changes its name or loses verification         | Snapshot: the entry keeps what the holder saw, with the verified status at that time                                                                                                       |
| The holder is misled about what was shared                        | Shared and withheld names come from the same objects the presentation was built from (`claimsToShare`, `optionalClaims`)                                                                   |
| An entry lost when the vault is locked mid-attempt                | Deferred in memory (names only) and written at the next unlock before the purge                                                                                                            |
| Linking across verifiers through History                          | History never leaves the phone; no credential id, holder key or thumbprint in it                                                                                                           |

## 4. The deny-list and its limits

`deniedPattern()` (`entry.ts`) refuses a text that looks like: a JWT or dotted Base64URL token; PEM or JWK key material (`-----BEGIN`,
`"kty"`, `"d"`); an e-mail address; a Sri Lankan NIC (nine digits and V / X, or twelve digits) or any run of nine or more digits after
removing spaces, brackets, `+` and `-` (phone numbers); a run of 16 or more token characters that holds both letters and digits. Hosts
are checked without the digit rule (an IP address is a valid host).

It is a **safety net behind the allow-list**, not the main control. Known gaps: a value of letters only (a name, a pure-letter token)
passes the pattern check where a text is allowed at all (display and legal names, issuer names), and a value shorter than the patterns
is not recognised. The main control is that claim VALUES are never passed to `recordActivity()`: only names come from the DCQL query and
the claim selection, and claim names must be snake case.

## 5. Retention

Retention `3m`, `6m`, `12m` (default) or `forever` (off by default), stored in the vault index (only when not the default).
`purgeHistory()` drops entries older than the cutoff (calendar months, UTC) at every unlock (`onUnlocked()` via `VaultLockBridge`), when
an entry is added and when the setting changes. The credential status changes (`history`) follow Clear all, not the retention.

## 6. Known limitations

- **Deferred entries are in memory only:** if the app process ends while the wallet is locked, an attempt that ended during the lock is
  not recorded. Writing it unencrypted would break §2.
- **No session reference:** the wallet knows the request handle, not the backend's session id, so `sessionReference` is null; the
  backend would have to put the 8-character reference into the signed request object.
- Retention runs on unlock: a wallet that is never unlocked keeps old entries (encrypted) until it is.
- A holder can delete History; it is the holder's record, not an audit trail (the verifier keeps its own, Decisions 043, 062).
- Not run on a phone yet.
