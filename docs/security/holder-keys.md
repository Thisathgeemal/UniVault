# Holder keys

**Sprint:** 2 · **Requirements:** FR-WAL-03 (holder control), FR-WAL-06, NFR-01 (signatures), NFR-08
(PDPA) · **Decisions:** 027, 010, 007 (ES256), 023 (storage tiers) · **Code:**
[`wallet/src/security/keys.ts`](../../wallet/src/security/keys.ts) · **Tests:**
`wallet/test/keys.test.ts`, `keys-flow.test.tsx`, `crypto-core/test/base64url.test.ts`,
`holder-binding.test.ts`, `key-binding.test.ts`

The wallet makes its own key pairs on the phone. The private keys stay there; everything else in
UniVault only ever sees public keys and signatures.

## 1. What the keys are for

| Use                                     | What is signed                                                                                                       | Who checks it                                            | Built in                                   |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------ |
| **OpenID4VCI proof** (receiving)        | A `openid4vci-proof+jwt` with the issuer's nonce and audience; its header carries the public `jwk`                   | The backend at redemption                                | Next wallet task                           |
| **DPoP proof** (receiving)              | A `dpop+jwt` for one request (method, URL, token, server nonce): binds the access token to the key (Decision 031)    | The backend, token and credential endpoints              | S2 (30 Nov)                                |
| **`cnf` binding** (inside a credential) | Nothing: the issuer puts the public key (`kty`, `crv`, `x`, `y`) in `cnf.jwk`, so the credential belongs to that key | The wallet before it stores the credential; the verifier | Backend (S1), crypto-core (30 Nov)         |
| **Key-binding JWT** (presenting)        | A `kb+jwt` with the verifier's nonce and audience and the hash of what is shown: proves possession and stops replay  | The verifier (`verifyKeyBinding()`)                      | crypto-core (30 Nov); presenting: Sprint 3 |

All of them use **ES256** (ECDSA, P-256, SHA-256; Decision 007). Issuers keep RS256.

**One check for every holder key:** crypto-core's `validateHolderPublicJwk()`, used for the key proof, the DPoP proof, the
status subscription, the signing of `cnf`, the wallet's check of what it received, and the verifier. A private member, another key type or curve, a
coordinate that is not exactly 32 bytes of canonical Base64URL, a point off the curve, or `key_ops` other than `["verify"]` is
refused. Only `kty`, `crv`, `x`, `y` go on (RFC 7800 section 3.2, RFC 7518 section 6.2.1).

**How the uses fit together:**

```mermaid
sequenceDiagram
    participant W as Wallet (holder key)
    participant I as Issuer
    participant V as Verifier
    Note over W,I: Issuance binds the key (Sprint 2)
    W->>I: key proof (openid4vci-proof+jwt) with the public jwk
    I->>I: validateHolderPublicJwk(), then createSdJwt(…, { holderJwk })
    I-->>W: SD-JWT, signed RS256, with cnf.jwk = kty, crv, x, y
    W->>W: verifySdJwt(expectedHolderJwk = the key it made), then store
    Note over W,V: Presentation proves possession (Sprint 3)
    V->>W: nonce and audience
    W->>W: createPresentation() (Decision 065): chosen claims + KB-JWT, signer = keyBindingSigner()
    W-->>V: issuer JWT ~ disclosures ~ KB-JWT (iat, aud, nonce, sd_hash)
    V->>V: verifySdJwt() with typ dc+sd-jwt: issuer signature, disclosures, cnf
    V->>V: verifyKeyBinding(): KB-JWT with the key in cnf
```

## 2. Key types and why there are several

- **Installation key** (`purpose: installation`): exactly one, created by setup right after the PIN
  is stored. It identifies this **wallet installation only**. It is never put in a credential and
  never shown to a verifier.
- **Credential keys** (`purpose: credential`): **each received credential gets its own key**
  (`createKey('credential')`; the receive flow calls it, section 10).

The reason is correlation. `cnf.jwk` is always visible to every verifier. With one key for all
credentials, two verifiers (or an issuer and a verifier) could compare it and learn that the
Employment credential and the KYC credential belong to the same person, even when no shared claim
was disclosed. Separate keys have nothing in common.

**Limit of this protection:** one credential shown twice carries the same `cnf.jwk`, `jti` and issuer
signature both times, so those two showings can be linked. Preventing that needs batch issuance
(several copies, each with its own key) or a different signature scheme; future work.

## 3. Generation

1. `secureRandomBytes(48)` (`wallet/src/lib/crypto-setup.ts`). Before **every** generation it checks
   that `crypto.getRandomValues` exists and is the very function set up at app start (on Hermes the
   `expo-crypto` polyfill), and that the result is not all zeros. Otherwise generation fails with
   `RANDOMNESS_UNAVAILABLE`. There is no fallback and no `Math.random`.
2. The 48 bytes are reduced to a scalar in 1 … n−1 (FIPS 186-5 A.2.1, `@noble/curves` 2.4.0
   `randomSecretKey`), so the result has no measurable bias. Seed and scalar bytes are overwritten.
3. Public JWK `{ kty, crv, x, y, kid, alg: "ES256", use: "sig" }`; `kid` = the RFC 7638 thumbprint
   from crypto-core's `computeEcJwkThumbprint` (the backend stores the same value as
   `holder_key_thumbprint`).

## 4. Storage

Everything is in `expo-secure-store` (iOS Keychain, Android Keystore-encrypted) with
`WHEN_UNLOCKED_THIS_DEVICE_ONLY` and `requireAuthentication: false`; nothing is in AsyncStorage
(Decision 023). App-level `authenticate()` (Decision 026) gates the sensitive actions.

| Item                          | Content                                                                                                   | Size                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `univault.holderKey.<kid>`    | One private scalar, base64url, nothing else                                                               | 43 bytes                                   |
| `univault.holderKeyIndex.<n>` | Page n: `{ v, page, count, entries }`, entry = `{ kid, purpose, publicJwk, createdAt, state }`, at most 3 | about 350 bytes an entry, 1,094 bytes full |
| `univault.holderKeyNames.<n>` | The kids of page n again                                                                                  | at most 139 bytes                          |

Every name starts with the fixed prefix `univault.` (`src/security/secure-items.ts`), as every
secure-store item of the wallet does. The secure store cannot list its items, so a wipe must be able
to derive every name: the fixed ones from `SECURE_ITEMS`, private keys from the kids.

**Why the index is paged:** one item holding every entry would pass the 2 KB guidance at about six
keys. There are at most 16 pages (48 keys, then `INDEX_FULL`), so the start-up check and a wipe can
visit every possible page. A deleted entry leaves a free place that the next key fills.

### Order of writes

| Create                           | Delete                           |
| -------------------------------- | -------------------------------- |
| 1. page with the entry `pending` | 1. page with the entry `pending` |
| 2. names                         | 2. private key item removed      |
| 3. private key item              | 3. page without the entry        |
| 4. page with the entry `active`  | 4. names                         |

A private key item therefore never exists without an entry and a name that lead to it. A `pending`
entry is never listed or used. **At start-up** `inspectKeys()` removes the private key item of every
pending entry, then the entry. If the app is killed between any two writes, the next start leaves no
orphan (tested for every position). A failed write in a running app is undone at once if possible,
otherwise at the next start.

### Damaged index

`INDEX_INVALID`, never "no keys", never overwritten, and the Recovery screen at start-up
([wallet-authentication.md](wallet-authentication.md) §10). Damage is:

- a page that cannot be parsed, or can never be read although the store works;
- a wrong version, page number, or `count` that differs from the entries;
- an entry whose kid is not the thumbprint of its key, or with an unknown purpose or state; a kid
  listed twice;
- a missing page: its names item exists without it (this also finds the first and the last page), or
  a later page exists after a gap.

The names item is the reason a wipe still finds the private keys of a page that is lost: kids are
collected from the page text, however damaged, and from the names.

## 5. Rules

- **Private keys never leave `src/security/keys.ts`.** There is no function that returns or exports
  one. The API is `createKey`, `listKeys`, `getPublicJwk`, `getInstallationKey`,
  `inspectKeys`, `sign`, `signJwt`, `deleteKey`, `deleteAllKeys`. A test checks the exports
  and every return value, and that no other file names the stored keys or signs with P-256.
- A stored private key is read only inside `sign()`. Its byte array is overwritten afterwards.
  **Best effort only:** the secure store hands over a JavaScript string, which cannot be overwritten,
  and the engine or noble's big-integer arithmetic may leave copies until garbage collection.
- Nothing is logged: not keys, not signatures, not the index.
- `HolderKeyError` has a code and a fixed message, no cause: `RANDOMNESS_UNAVAILABLE`,
  `KEY_NOT_FOUND`, `INDEX_INVALID`, `INDEX_FULL`, `STORE_FAILED`, `SIGN_FAILED`.
- `signJwt()` always sets `alg: ES256` and adds no `kid` (an OpenID4VCI proof may not carry both
  `jwk` and `kid`).

## 6. Setup and the gate

- `/setup/security` creates the installation key right after `savePin()`, behind the same "Securing
  your PIN…" screen and before the biometric step. `createKey('installation')` returns the existing
  key if there is one, so a repeat never makes a second one.
- **Failure:** "Something went wrong. Please try again." with **Try again**. The PIN stays; only the
  key is created again.
- **Gate:** the tabs need the security status `complete`: a PIN verifier **and** the installation key
  (`readSecurityStatus()`; all states and Recovery: wallet-authentication.md §10).
- **Never a new PIN in front of existing keys:** the first PIN is saved by `createFirstPin()`, which
  writes only when the status is `fresh`.
- **PIN without a key** (the app was closed in between, or the wallet was set up before this
  feature): setup opens at "Finish setting up", not at "Create PIN". Its button asks for the PIN
  (`authenticate({ pinOnly: true })`) first, so nobody can replace the PIN or get past it here; then
  the key is created and the wallet opens.
- **Reset wallet** (Recovery) and **Reset onboarding** (development builds only) delete every
  UniVault secure-store item.

## 7. No export, and a new phone

There is no key export or backup, by design: a key that can be copied no longer proves that the
credential is on this phone. The items are this-device-only, so a device backup or a phone
migration does not carry them. **A lost, replaced or reset phone loses the keys, and with them the
credentials bound to them; recovery is by the issuer (FR-WAL-04)**: since 13 Dec 2026 a **recovery case**
([device-recovery.md](device-recovery.md), Decision 085) revokes the old credential (`device_lost`), offers one with the same
claims to the new phone, bound to the new phone's key, and **deactivates the old key** (Decision 086): the old key is refused by
the token and credential endpoints, by signing, by verification (`holder_binding` / `holder_key_active` /
`holder_key_deactivated`) and by the live status channel. A deactivated key is never used again: the wallet always makes a new key
per credential, so nothing changes on the phone's side.

iOS keeps Keychain items when an app is deleted. They are **not** reused: a new installation has no
`installationId`, so everything left over is wiped at the first start (wallet-authentication.md §10).

## 8. Limitations

- **Both a page and its names item lost** (and every page after them): not noticeable, because
  nothing is left to notice. With the PIN still readable the wallet then looks like an interrupted
  setup, and the private keys of that page are unreachable. If the wallet holds credentials this is
  noticed (vault data without holder keys is damaged).
- **An active entry whose private key item is missing** is only found when it has to sign
  (`KEY_NOT_FOUND`): private items are never read outside `sign()`.
- **Software keys.** The keys are protected at rest by the OS secure store, but to sign, the private
  scalar is in the app's JavaScript memory for a few milliseconds. On a rooted or jailbroken phone,
  code running inside the app could read it. A **hardware-backed, non-exportable** key (Secure
  Enclave on iOS, StrongBox or TEE Keystore on Android) signs inside the hardware and never exposes
  the scalar. That needs a native module, so a development build instead of Expo Go (Decision 022):
  future work. The API already works by `kid`, so callers would not change.
- **No OS prompt per signature.** The app's `authenticate()` is the gate, not the keystore.
- **No side-channel protection:** JavaScript big-integer arithmetic is not constant time.
- **Performance:** pure JavaScript; the spike measured 212 ms for the first key on the test phone.

## 9. Diagnostics (development builds only)

The "Holder keys" card shows the number of keys, the shortened installation kid, the algorithm and
the creation date. **Run key self-test** creates a temporary key, signs a test message, verifies it
with the public key, checks that a changed message fails, deletes the temporary key and shows Pass /
Fail. Private material is never shown.

## 10. The key proof when receiving (OpenID4VCI Appendix F.1)

`receive-flow.ts` makes one credential key per accepted offer, **before the token request**, and signs everything of that
redemption with it: the DPoP proofs (`src/offers/dpop.ts`, [token-binding.md](token-binding.md)) and one key proof (`signJwt`):

```
header   { "typ": "openid4vci-proof+jwt", "alg": "ES256", "jwk": { kty, crv, x, y } }
payload  { "aud": "<credential issuer>", "iat": <now>, "nonce": "<c_nonce>" }
```

- `jwk` has the four public members only: no kid (the specification forbids both), no `iss` (anonymous access).
- A proof is used for one issuer (`aud`) and one nonce, and lives in memory for one request.
- The received credential must name exactly this key in `cnf.jwk` (`verifySdJwt()` with `expectedHolderJwk`), or it is
  refused and the key deleted.
- The key is kept only when the credential has been stored. If deleting it fails, its index entry is already
  `pending` (removed at the next start) or the key stays unused.

## 11. The key-binding JWT when presenting (RFC 9901 section 4.3)

crypto-core builds it, together with the presentation, in ONE function: `createPresentation({ sdJwt, select, signer, nonce,
audience })` (Decision 065). It gets a **signer, never a key**: `keys.ts` `keyBindingSigner(kid, proof)` returns
`{ alg: 'ES256', publicJwk, sign }`, where `publicJwk` is the credential key's public JWK from the index and `sign` is
`signKeyBinding(kid, data, proof)`. So the private key stays in `keys.ts`, every signature still needs the AuthProof, and
crypto-core checks that `publicJwk` is the credential's `cnf.jwk` (RFC 7638 thumbprint) before it asks for a signature:
a refused presentation never spends the proof. `wallet/test/keys.test.ts` does this with a real wallet key;
`wallet/test/share-signer.test.ts` checks that `share.ts` `buildPresentation()` (mobile-wallet.md §31) passes exactly this
signer and nothing private. Tests and scripts outside the wallet use `signerFromPrivateJwkForTesting()` of crypto-core's
Node.js entry, which Metro refuses to bundle.

```
header   { "typ": "kb+jwt", "alg": "ES256" }
payload  { "iat": <now>, "aud": "<verifier>", "nonce": "<the verifier's>", "sd_hash": "<SHA-256 of <JWT>~<disclosures>~>" }
```

- It is signed by the key in that credential's `cnf`, for one verifier, one nonce and one choice of disclosures.
- **Only with an AuthProof (Decision 048):** `signKeyBinding()` requires the proof that `authenticateForShare()` made right after a biometric or PIN check for this share, for the nonce in the payload, unexpired (30 s)
  and not used up; it is checked before the private key is read. `sign()` and `signJwt()` refuse any input whose JOSE header has `typ` kb+jwt (any letter case) with `AUTH_REQUIRED`, so no other path signs one.
- What the verifier checks: [token-binding.md](token-binding.md) section 7.

## 12. Disclosure authorisation, and why the keys are not encrypted per share (Decision 048)

**What is enforced:** a key-binding JWT (the signature that discloses a credential) needs a fresh AuthProof (§11; wallet-authentication.md §12). The gate is in this module, the only owner of private keys, so neither the unlocked app nor a screen, a bug or
another caller can produce a presentation without the holder's check for that share.

**What is not (Level 2, investigated 3 Dec 2026):** encrypting the holder keys with a random 256-bit presentation key (PK) that only the PIN (scrypt, own salt and label) or a biometric-protected secure-store item can release. It was not built because of a real
conflict:

| Use of a credential's holder key                      | Who starts it              | With the holder there?                        |
| ----------------------------------------------------- | -------------------------- | --------------------------------------------- |
| KB-JWT when sharing (§11)                             | The holder, Share          | Yes (the check for the AuthProof)             |
| OpenID4VCI proof and DPoP when receiving (§10)        | The holder, Accept         | Yes (`authenticate()` before `acceptOffer()`) |
| Live status channel subscription proof (Decision 034) | The app, every (re)connect | **No**: in the background while unlocked      |

The backend accepts a subscription only with a proof by the key in the credential's `cnf` (`holder_key_thumbprint`). Under PK the channel would prompt the holder at every reconnect, or need a plain copy of the key, which undoes the encryption. Either breaks a
decided feature or the protection, so it is the author's decision (sprint review), not a side effect of this task.

**Ways forward (each needs a decision):**

1. **A separate subscription key per credential**, registered at issuance next to `cnf` (a new column and migration, the channel checks that thumbprint); the `cnf` key then signs only when the holder is there and can be encrypted under PK as designed
   (wrappings: PIN-derived and biometric item; migration on first start, writing the new wrapping before deleting the plain key; PIN change re-wraps; reset deletes both).
2. **Keys in the phone's hardware with per-use authentication** (Android Keystore `setUserAuthenticationRequired` per use, iOS Secure Enclave with `.biometryCurrentSet`): the OS itself refuses to sign without a check. Needs a development build and a native module
   (Expo Go's secure store keeps strings only), and the same split of the subscription key.
3. **Accept the gate** (today): documented residual risk below.

**Residual risk of the gate:** it protects against everything inside the genuine app; it does not protect against code that runs in the app's process with the phone unlocked (a rooted phone with an injection tool, a repackaged app), which can read
`univault.holderKey.<kid>` and sign directly. That was true before as well; Level 2 would raise the bar to also knowing the PIN or passing the biometric.
