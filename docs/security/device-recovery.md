# Lost-device recovery

**Sprint:** S4 (13 Dec 2026) · **Requirement:** FR-WAL-04 · **Decisions:** [085](../dev-log/decisions.md#decision-085-lost-device-recovery-is-issuer-assisted-with-four-eyes-approval)
(issuer-assisted, four eyes), [086](../dev-log/decisions.md#decision-086-a-recovered-devices-holder-keys-are-deactivated-and-refused-everywhere)
(key deactivation), [087](../dev-log/decisions.md#decision-087-the-reason-device_lost-is-told-to-the-key-holder-and-the-issuer-only)
(who learns the reason), [091](../dev-log/decisions.md#decision-091-pseudonymous-recovery-requests-deliver-recovery-offers-to-the-new-phone)
(the holder's recovery request, §10) · **API:** [recovery-cases-api.md](../api/recovery-cases-api.md),
[recovery-requests-api.md](../api/recovery-requests-api.md) · **Schema:** migrations 0029, 0031,
[database-design.md](../database/database-design.md) · **Tests:** `backend/test/recovery-cases.test.ts`, `backend/test/recovery-requests.test.ts`,
`wallet/test/lost-phone-recovery*.test.ts*`, `issuer-portal/test/recovery-cases.test.tsx`, SEC-RECOVERY-01
([security-test-plan.md](../testing/security-test-plan.md)) · **Evidence:** `npm run evidence:device-recovery`,
[s4-device-recovery-guide.md](../dev-log/evidence/s4-device-recovery-guide.md),
[s4-wallet-recovery-guide.md](../dev-log/evidence/s4-wallet-recovery-guide.md) (real phone)

## 1. The problem

UniVault has no holder accounts. Every credential is bound to its own ES256 holder key (`cnf.jwk`), generated in the phone's secure
hardware and never exported ([holder-keys.md](holder-keys.md)). That is what makes a stolen credential useless without the phone; it
also means a lost phone takes every credential with it. There is nothing the holder can log in to, and no copy of the keys anywhere.

Recovery therefore has to (a) give the holder working credentials on a NEW phone with NEW keys, and (b) make the OLD phone's
credentials and keys worthless, without (c) creating an easier way to take over someone's identity than stealing their phone.

## 2. Threat model

| Attacker                                                        | Wants                                                          | Stopped by                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Thief with the phone** (unlocked, or the PIN shoulder-surfed) | Keep presenting the holder's credentials                       | Approval revokes them (`credential_revoked`) AND deactivates their keys: a verifier refuses even with a stale "valid" status (`holder_key_deactivated`, §4). The live channel refuses the old keys.                                                                               |
| Thief with the phone                                            | Collect the replacement (scan the QR code shown to the holder) | The token endpoint refuses a deactivated DPoP key before the code is used, the credential endpoint a deactivated proof key, `signCredential()` checks again: the code stays usable for the real new phone.                                                                        |
| **Malicious staff member** (officer)                            | Move a holder's credentials to a phone they control            | An officer can only OPEN a case; approval needs an administrator who did not open it (API 403 + database CHECK). Every step is in the append-only audit with the staff id.                                                                                                        |
| Malicious administrator                                         | The same, alone                                                | They cannot approve a case they opened; they need a second person. Collusion of two remains possible and is recorded (who opened, who approved, which credentials, when).                                                                                                         |
| **Social engineer** (calls the HR desk as the holder)           | Get a recovery for someone else's credentials                  | The identity check is the issuer's own process (`in_person_id_document`, `existing_hr_record`, `bank_kyc_callback`): the method is recorded, the reference ties the case to the issuer's own file. The second person sees the method before approving. The case expires (7 days). |
| Anyone                                                          | Learn that a holder lost a phone                               | The reason `device_lost` is visible to the issuer and to the old phone's key holder only; verifiers and the public status see `revoked` (§5).                                                                                                                                     |
| Anyone reading the audit                                        | Personal data                                                  | The audit stores types, staff ids, credential ids and counts. The reference is the issuer's own short code (no e-mail, NIC or phone number: API and database refuse them) and is never logged.                                                                                    |

Out of scope: a compromised issuer (it can issue anything anyway), a phone that is lost but never reported (nothing to recover), the
old phone's credentials of OTHER issuers (§6).

## 3. The case

```text
 officer/admin           admin (≠ opener)                 wallet (new phone)
     │ open                   │ approve (ONE transaction)        │ scan QR, new key
     ▼                        ▼                                  ▼
  opened ──────────────▶ approved ─────────────────────────▶ completed
     │ cancel (opener/admin)   │ refresh offer (admin, after expiry)
     ▼                         │
  cancelled               (each replacement redeemed → the last one completes)
     │
  expired (unapproved after RECOVERY_CASE_TTL_HOURS, lazily)
```

- **Open** (officer or admin): 1–20 credentials of the staff member's organisation, each `valid` and delivered to a wallet, none in
  another open or approved case; `identityCheckMethod` from the fixed list; `identityCheckReference` 3–48 characters, the issuer's
  own reference (e.g. `HR-DESK 2026/118`).
- **Approve** (an administrator, not the opener), in ONE transaction, per credential: revoke (`device_lost`), deactivate the holder
  key, a pending replacement with the same claims snapshot, type and expiry (`replaces_credential_id` = old), an offer. The offers
  (QR content with the one-time code) are in this response only. A failure anywhere rolls everything back (tested).
- **Refresh** (admin): a new offer for one replacement whose offer expired unredeemed; the old offer is invalidated (`replaced`).
- **Cancel** (the opener or an admin): only while `opened`; nothing else changes.
- **Redemption**: the wallet's normal OpenID4VCI receive; the replacement is bound to the NEW key; the last one completes the case.

## 4. Deactivation: four layers

| Layer               | Where                                                                                | A deactivated key gets                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Token endpoint      | `openid4vci.service.ts` `token()`, after the DPoP proof, before the code             | 400 `invalid_dpop_proof` "This key was deactivated: the wallet must use a new key"; the code stays unused |
| Credential endpoint | `openid4vci.service.ts` `issueCredential()`, proof key = token's `jkt`               | 400 `invalid_proof` (same text)                                                                           |
| Signing             | `credentials.service.ts` `signCredential()`, before and inside its transaction       | 409 `HOLDER_KEY_DEACTIVATED`                                                                              |
| Verification        | `presentation-verification.ts` `keyActive()`: `holder_binding` / `holder_key_active` | `holder_key_deactivated` (if the status is not revoked / replaced, see §5)                                |
| Live status channel | `events-server.ts` `allowed()`                                                       | not subscribed; listed in `deactivated`                                                                   |

The list is `holder_key_deactivations` (RFC 7638 thumbprint, organisation, case, time, reason `device_lost`; append-only). It is
asked per ISSUER: the issuer that deactivated a key is the one whose credentials it refuses. crypto-core stays pure: which keys are
deactivated is a fact of the platform, like which issuer keys are trusted.

The public `GET /status/:id` and the signed batch `POST <issuer>/status` are not signed by a holder key (Decision 033: nonce + ids):
there is no key to refuse. They answer `revoked` for the old credential, as for any revoked one.

## 5. Who learns what

| Party                         | Sees                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The issuer's staff            | The case, its audit, `revocationReason: device_lost` on the old credential                                                                                                                  |
| The old phone (key holder)    | `revoked` on its next status pull; on its next live-channel subscription `deactivated: [id]` → **Deactivated — this device was reported lost**                                              |
| The new phone                 | A normal new credential                                                                                                                                                                     |
| A verifier                    | `credential_revoked` (holder_binding "not checked": the key is not asked about a revoked credential). Only a status that still looks valid (a cache, a race) gives `holder_key_deactivated` |
| Anyone with the credential id | `revoked` (no reason)                                                                                                                                                                       |

## 6. Several issuers

A phone usually holds credentials of more than one issuer (an employer, a bank). Each issuer recovers ITS credentials, with its own
identity check, its own four eyes and its own audit; deactivation is per organisation. This is deliberate: no issuer can revoke or
deactivate another's credentials, and no central party learns which organisations a holder deals with. The cost is one recovery per
issuer (see §8 for the self-service design that would reduce it).

## 7. Privacy of the record

- `recovery_cases`: method, reference (CHECK: 3–48 characters, no `@`, no 9+ digits, no old NIC), staff ids, times. No name, no
  claim, no NIC, no phone number, no free-text note.
- `recovery_case_credentials`: credential ids, the OLD key's thumbprint (already stored on the credential), the replacement and its
  offer ids.
- `recovery_case_events`: event type, staff id, credential ids (at most 50), a count. Never the reference.
- `recovery_case_events.changed_fields` (migration 0032, Decision 093): only on `details_corrected`, the corrected claim NAMES (at most
  50, each `^[a-z][a-z0-9_]{0,63}# Lost-device recovery

**Sprint:** S4 (13 Dec 2026) · **Requirement:** FR-WAL-04 · **Decisions:** [085](../dev-log/decisions.md#decision-085-lost-device-recovery-is-issuer-assisted-with-four-eyes-approval)
(issuer-assisted, four eyes), [086](../dev-log/decisions.md#decision-086-a-recovered-devices-holder-keys-are-deactivated-and-refused-everywhere)
(key deactivation), [087](../dev-log/decisions.md#decision-087-the-reason-device_lost-is-told-to-the-key-holder-and-the-issuer-only)
(who learns the reason), [091](../dev-log/decisions.md#decision-091-pseudonymous-recovery-requests-deliver-recovery-offers-to-the-new-phone)
(the holder's recovery request, §10) · **API:** [recovery-cases-api.md](../api/recovery-cases-api.md),
[recovery-requests-api.md](../api/recovery-requests-api.md) · **Schema:** migrations 0029, 0031,
[database-design.md](../database/database-design.md) · **Tests:** `backend/test/recovery-cases.test.ts`, `backend/test/recovery-requests.test.ts`,
`wallet/test/lost-phone-recovery*.test.ts*`, `issuer-portal/test/recovery-cases.test.tsx`, SEC-RECOVERY-01
([security-test-plan.md](../testing/security-test-plan.md)) · **Evidence:** `npm run evidence:device-recovery`,
[s4-device-recovery-guide.md](../dev-log/evidence/s4-device-recovery-guide.md),
[s4-wallet-recovery-guide.md](../dev-log/evidence/s4-wallet-recovery-guide.md) (real phone)

## 1. The problem

UniVault has no holder accounts. Every credential is bound to its own ES256 holder key (`cnf.jwk`), generated in the phone's secure
hardware and never exported ([holder-keys.md](holder-keys.md)). That is what makes a stolen credential useless without the phone; it
also means a lost phone takes every credential with it. There is nothing the holder can log in to, and no copy of the keys anywhere.

Recovery therefore has to (a) give the holder working credentials on a NEW phone with NEW keys, and (b) make the OLD phone's
credentials and keys worthless, without (c) creating an easier way to take over someone's identity than stealing their phone.

## 2. Threat model

| Attacker                                                        | Wants                                                          | Stopped by                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Thief with the phone** (unlocked, or the PIN shoulder-surfed) | Keep presenting the holder's credentials                       | Approval revokes them (`credential_revoked`) AND deactivates their keys: a verifier refuses even with a stale "valid" status (`holder_key_deactivated`, §4). The live channel refuses the old keys.                                                                               |
| Thief with the phone                                            | Collect the replacement (scan the QR code shown to the holder) | The token endpoint refuses a deactivated DPoP key before the code is used, the credential endpoint a deactivated proof key, `signCredential()` checks again: the code stays usable for the real new phone.                                                                        |
| **Malicious staff member** (officer)                            | Move a holder's credentials to a phone they control            | An officer can only OPEN a case; approval needs an administrator who did not open it (API 403 + database CHECK). Every step is in the append-only audit with the staff id.                                                                                                        |
| Malicious administrator                                         | The same, alone                                                | They cannot approve a case they opened; they need a second person. Collusion of two remains possible and is recorded (who opened, who approved, which credentials, when).                                                                                                         |
| **Social engineer** (calls the HR desk as the holder)           | Get a recovery for someone else's credentials                  | The identity check is the issuer's own process (`in_person_id_document`, `existing_hr_record`, `bank_kyc_callback`): the method is recorded, the reference ties the case to the issuer's own file. The second person sees the method before approving. The case expires (7 days). |
| Anyone                                                          | Learn that a holder lost a phone                               | The reason `device_lost` is visible to the issuer and to the old phone's key holder only; verifiers and the public status see `revoked` (§5).                                                                                                                                     |
| Anyone reading the audit                                        | Personal data                                                  | The audit stores types, staff ids, credential ids and counts. The reference is the issuer's own short code (no e-mail, NIC or phone number: API and database refuse them) and is never logged.                                                                                    |

Out of scope: a compromised issuer (it can issue anything anyway), a phone that is lost but never reported (nothing to recover), the
old phone's credentials of OTHER issuers (§6).

## 3. The case

```text
 officer/admin           admin (≠ opener)                 wallet (new phone)
     │ open                   │ approve (ONE transaction)        │ scan QR, new key
     ▼                        ▼                                  ▼
  opened ──────────────▶ approved ─────────────────────────▶ completed
     │ cancel (opener/admin)   │ refresh offer (admin, after expiry)
     ▼                         │
  cancelled               (each replacement redeemed → the last one completes)
     │
  expired (unapproved after RECOVERY_CASE_TTL_HOURS, lazily)
```

- **Open** (officer or admin): 1–20 credentials of the staff member's organisation, each `valid` and delivered to a wallet, none in
  another open or approved case; `identityCheckMethod` from the fixed list; `identityCheckReference` 3–48 characters, the issuer's
  own reference (e.g. `HR-DESK 2026/118`).
- **Approve** (an administrator, not the opener), in ONE transaction, per credential: revoke (`device_lost`), deactivate the holder
  key, a pending replacement with the same claims snapshot, type and expiry (`replaces_credential_id` = old), an offer. The offers
  (QR content with the one-time code) are in this response only. A failure anywhere rolls everything back (tested).
- **Refresh** (admin): a new offer for one replacement whose offer expired unredeemed; the old offer is invalidated (`replaced`).
- **Cancel** (the opener or an admin): only while `opened`; nothing else changes.
- **Redemption**: the wallet's normal OpenID4VCI receive; the replacement is bound to the NEW key; the last one completes the case.

## 4. Deactivation: four layers

| Layer               | Where                                                                                | A deactivated key gets                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Token endpoint      | `openid4vci.service.ts` `token()`, after the DPoP proof, before the code             | 400 `invalid_dpop_proof` "This key was deactivated: the wallet must use a new key"; the code stays unused |
| Credential endpoint | `openid4vci.service.ts` `issueCredential()`, proof key = token's `jkt`               | 400 `invalid_proof` (same text)                                                                           |
| Signing             | `credentials.service.ts` `signCredential()`, before and inside its transaction       | 409 `HOLDER_KEY_DEACTIVATED`                                                                              |
| Verification        | `presentation-verification.ts` `keyActive()`: `holder_binding` / `holder_key_active` | `holder_key_deactivated` (if the status is not revoked / replaced, see §5)                                |
| Live status channel | `events-server.ts` `allowed()`                                                       | not subscribed; listed in `deactivated`                                                                   |

The list is `holder_key_deactivations` (RFC 7638 thumbprint, organisation, case, time, reason `device_lost`; append-only). It is
asked per ISSUER: the issuer that deactivated a key is the one whose credentials it refuses. crypto-core stays pure: which keys are
deactivated is a fact of the platform, like which issuer keys are trusted.

The public `GET /status/:id` and the signed batch `POST <issuer>/status` are not signed by a holder key (Decision 033: nonce + ids):
there is no key to refuse. They answer `revoked` for the old credential, as for any revoked one.

## 5. Who learns what

| Party                         | Sees                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The issuer's staff            | The case, its audit, `revocationReason: device_lost` on the old credential                                                                                                                  |
| The old phone (key holder)    | `revoked` on its next status pull; on its next live-channel subscription `deactivated: [id]` → **Deactivated — this device was reported lost**                                              |
| The new phone                 | A normal new credential                                                                                                                                                                     |
| A verifier                    | `credential_revoked` (holder_binding "not checked": the key is not asked about a revoked credential). Only a status that still looks valid (a cache, a race) gives `holder_key_deactivated` |
| Anyone with the credential id | `revoked` (no reason)                                                                                                                                                                       |

## 6. Several issuers

A phone usually holds credentials of more than one issuer (an employer, a bank). Each issuer recovers ITS credentials, with its own
identity check, its own four eyes and its own audit; deactivation is per organisation. This is deliberate: no issuer can revoke or
deactivate another's credentials, and no central party learns which organisations a holder deals with. The cost is one recovery per
issuer (see §8 for the self-service design that would reduce it).

## 7. Privacy of the record

- `recovery_cases`: method, reference (CHECK: 3–48 characters, no `@`, no 9+ digits, no old NIC), staff ids, times. No name, no
  claim, no NIC, no phone number, no free-text note.
- `recovery_case_credentials`: credential ids, the OLD key's thumbprint (already stored on the credential), the replacement and its
  offer ids.
  , CHECK); never a value. The holder record's own audit (`holder_change_events`) gets the same names.
- Logs: case, credential, offer and staff ids and the action. Never the reference, an offer code, QR content or a token
  (`recovery-cases.test.ts` "privacy" searches every log line for every secret of the run).

## 8. Future work: self-service recovery (designed, not built)

**Idea.** At set-up the wallet shows a **recovery code** (e.g. 128 bits as 24 words) that the holder writes down. Each holder key is
then DERIVED per issuer: `k_issuer = HKDF(recovery_secret, info = "univault/holder-key/" || issuer_id || "/" || counter)`; the
issuer stores the public key as today. On a new phone the holder enters the code; the wallet re-derives the key for each issuer and
answers a **challenge-response** (`POST <issuer>/recovery/challenge` → nonce; a JWS over the nonce by the re-derived OLD key) plus a
proof of a NEW key. The issuer then runs the same approval effects (revoke, deactivate the old key, offer to the new key), without
staff, possibly with a waiting period and a notice to the old phone.

**Privacy analysis.**

- _Unlinkability between issuers_ is kept: `issuer_id` in the derivation gives unrelated keys; two issuers comparing thumbprints
  learn nothing. A single key for all issuers would be a global identifier (rejected).
- _Unlinkability within an issuer_ across credentials needs the counter (one key per credential, as today); the issuer must not be
  able to enumerate it from the code — the wallet keeps the counters and proves each key separately.
- _Secure hardware is lost_: a derived key exists in software at derivation time. Mitigation: derive only during recovery, then
  generate fresh hardware keys and move the credentials to them (the recovered key is deactivated right after use).
- _The recovery code is a bearer secret_: whoever has it can recover. It must be shown once, never stored by the wallet or sent to
  an issuer, and rate-limited per issuer; a waiting period with a notice to the old phone limits a thief who found the paper.
- _Issuer-side_: nothing new about the holder is stored (the public key is already there).

**Why not now.** It adds a secret the holder must keep safe, a software key path next to the hardware one, and a staff-free path that
needs its own abuse controls. The issuer-assisted path covers FR-WAL-04 for the prototype.

## 9. Configuration

| Variable                             | Default | Meaning                                          |
| ------------------------------------ | ------- | ------------------------------------------------ |
| `RECOVERY_CASE_TTL_HOURS`            | 168     | An unapproved case expires after this (1–720)    |
| `RECOVERY_RATE_LIMIT_MAX`            | 30      | Requests to `/recovery-cases` per staff member … |
| `RECOVERY_RATE_LIMIT_WINDOW_MINUTES` | 1       | … per this window (429 `RATE_LIMITED`)           |
| `CREDENTIAL_OFFER_TTL_SECONDS`       | 300     | A replacement's offer lifetime (then refresh)    |

## 10. The holder's side: the recovery request (Decision 091)

Until 14 Dec the holder's new phone had to scan the QR codes staff showed once at approval. The **recovery request** lets the new
phone collect its replacements itself, from every issuer, without an account and without telling the platform who the holder is.

### 10.1 The holder flow (wallet, mobile-wallet.md §33)

```text
 new phone                         platform (mailbox)                     issuer staff (portal)
 1 explanation
 2 PIN / biometric of THIS wallet
 3 new ES256 request key ─────────▶ POST /wallet/recovery-requests
   (secure store, purpose recovery)   { request_public_jwk } → id, RQ-7K3M-9QX2, expires (7 days)
   code shown large + QR ─────────────────── holder reads it out / shows it ─▶ Open case + recoveryRequestCode
                                                                              (format + check character, must be open)
 4 signed poll  ──────────────────▶ GET  /wallet/recovery-requests/:id      admin ≠ opener: Approve
   (pull to refresh, on open)         DPoP-style proof of the request key   → offers attached to the request
                                      → items per issuer (opened, approved,    (sealed) AND shown once to staff
                                        offer, replaced.deactivated_at)
 5 ONE PIN, then per credential: the NORMAL receive (new holder key, DPoP token, proof, verify, vault)
 6 "Employment credential (Serendib Trading) restored. Your old phone's key was switched off on 14 Dec 2026, 10:42."
   Finish / Cancel ───────────────▶ POST /wallet/recovery-requests/:id/cancel → fulfilled | cancelled; request key deleted
```

- The request key is a holder key of purpose `recovery` (`keys.ts`): it signs only mailbox proofs, never a credential, a DPoP proof
  of issuance or a presentation, and is deleted when the request is fulfilled, cancelled or expired.
- The request (id, code, expiry, status, per item: issuer NAME, credential type, case status, restored, deactivation time, the vault
  id of the restored copy) is kept in the vault's encrypted index (`recovery`, strict allow-list); offers live ONLY in memory and are
  dropped on every lock.
- No background loop: one signed poll when the screen opens, on pull to refresh, and when the app becomes active; after a failure a
  pause of 30 s doubling to 15 min (pull to refresh ignores it). Offline, the last known state stays with "could not check".
- Restore = `redeemOffer()`: the same steps as scanning an offer, one credential after the other, each with its OWN new key; one
  failure does not stop the others; "Try again" polls (the platform mints a fresh offer) and repeats only the failed ones.
- History: one entry per restored credential, `kind: recovery`, the issuer's name and the credential type only.

### 10.2 The mailbox (backend, migration 0031)

| Table                     | Holds                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recovery_requests`       | random id, `public_code` (unique), the request's PUBLIC JWK and its thumbprint, status, created / expires (7 days) / last polled / closed. Nothing else |
| `recovery_case_requests`  | case → request (a case links at most one request; a request may link cases at several issuers)                                                          |
| `recovery_request_offers` | per case credential: the CURRENT offer, sealed (AES-256-GCM, data key `recovery-mailbox`, AAD = request + credential), collected time                   |
| `recovery_request_events` | append-only audit: request_created, request_linked, offers_attached, offers_collected, request_cancelled, request_fulfilled, request_expired            |

- **The code** `RQ-XXXX-XXXX`: 7 random Crockford base32 characters + a Luhn mod 32 check character (`@univault/claims-validation`
  `readRecoveryCode()`, shared by the backend and the portal: a mistyped character is refused before any lookup). It identifies a
  request; it is NOT a secret and never releases anything by itself. Logs carry the request id and `RQ-····-XXXX` at most.
- **Linking**: `POST /issuer/recovery-cases { …, recoveryRequestCode }`. A malformed code or a wrong check character → 400; an
  unknown, closed or expired request → the same 404 `RECOVERY_REQUEST_NOT_FOUND`, and no case is created.
- **Attaching**: approval (and refresh) seal each new offer to the request in the SAME transaction; staff still get the QR codes once.
- **Collecting**: a poll returns, per linked case credential, the attached offer while it is usable, otherwise (expired) a NEW offer
  minted for the approving administrator (the old one is invalidated `replaced`, so only one code is ever usable).
- **Closing**: the holder cancels (→ `fulfilled` if any case completed, else `cancelled`), or it expires (lazily on access and by the
  purge scheduler, which also deletes the sealed offers).

### 10.3 Proof of possession

Every poll and cancel carries a header `DPoP: <JWS>` signed by the request key: `typ` `dpop+jwt`, `alg` ES256, the public `jwk`
(must be the registered one: thumbprint), and `htm`, `htu` (the exact URL, `PUBLIC_BASE_URL` + `/api/v1/wallet/recovery-requests/:id`),
`iat` (± 60 s) and a fresh `jti`. It is checked by the same `verifyDpopProof()` as issuance (method `GET` or `POST`) and the `jti` is
recorded in `issuance_dpop_proofs` (a replay → 401). Without a valid proof: 401; an unknown or expired id: the same 404 as a wrong
key. **The wallet's `EXPO_PUBLIC_API_BASE_URL` must equal the backend's `PUBLIC_BASE_URL` + `/api/v1`, or every proof fails `htu`.**

### 10.4 Threat model of the request

| Threat                                                               | Stopped by                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Code shoulder-surfed** (someone sees RQ-… on the screen)           | The code only lets STAFF link a case to the request; offers are released only to a poll signed by the request key, which never leaves the new phone. An attacker with the code but not the phone gets 401 / 404. Linking a case to a wrong request still needs staff, an identity check and four eyes.                                                                                    |
| **Attacker creates their own request** and gets it linked            | The same as a social engineer today (§2): staff check identity before opening, a second administrator approves. The request adds no authority: it only carries what the approved case already allows.                                                                                                                                                                                     |
| **Stolen NEW phone** (with an open request)                          | The wallet's PIN / biometric is asked before a request is made AND once before restoring; offers are memory-only and dropped on lock; the restored credentials are bound to new keys in that phone's secure hardware as usual. The holder can report the new phone lost: a new case.                                                                                                      |
| **Old phone still in a thief's hands**                               | Unchanged (§2, §4): approval deactivates the old keys; the thief cannot poll a request whose key they do not have.                                                                                                                                                                                                                                                                        |
| **Rogue staff member** links a case to their own request             | Opening needs an identity check record; approval needs another administrator; every link is audited (`request_linked` with the staff id and the case). Collusion of two is possible and recorded, as for QR codes shown in person.                                                                                                                                                        |
| **Typo in the code**                                                 | The check character catches every single-character mistake and most swaps; a valid-looking wrong code hits another open request with negligible probability (35 random bits) and still needs that request's key to collect anything.                                                                                                                                                      |
| **Multi-issuer correlation** (the platform learns "employer + bank") | The platform operates the mailbox and sees which organisations link to one request: a pseudonymous link (no name, no identity data) that lasts until the request is closed or expires (7 days); the audit keeps ids and counts only. Issuers do not see each other's cases or the request's other links. Accepted for the prototype; the alternative (QR in person only) stays available. |
| **Replay of a poll**                                                 | `jti` stored (`issuance_dpop_proofs`), `iat` ± 60 s, `htu` exact: a captured proof works once, for that URL only.                                                                                                                                                                                                                                                                         |
| **Enumeration / flooding**                                           | Per-IP rate limits on the wallet endpoints (`RECOVERY_REQUEST_RATE_LIMIT_*`); ids are random UUIDs; unknown and expired look identical; requests expire after 7 days and are purged.                                                                                                                                                                                                      |
| **Offer at rest on the server**                                      | Sealed with the key store's data key; deleted when the request closes; only hashes of the code are stored elsewhere (Decision 021).                                                                                                                                                                                                                                                       |

| Variable                                     | Default | Meaning                                                 |
| -------------------------------------------- | ------- | ------------------------------------------------------- |
| `RECOVERY_REQUEST_TTL_HOURS`                 | 168     | A request expires after this (1–720)                    |
| `RECOVERY_REQUEST_RATE_LIMIT_MAX`            | 30      | Wallet requests to `/wallet/recovery-requests` per IP … |
| `RECOVERY_REQUEST_RATE_LIMIT_WINDOW_MINUTES` | 1       | … per this window (429 `RATE_LIMITED`)                  |

## 11. Reissuance tracking, supersession timing and detail corrections (Decision 093, 15 Dec 2026)

### 11.1 Revoke at approval, supersede on redemption

| Moment                     | Old credential                                                            | Replacement                                                         | Link and what staff see                                                      |
| -------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Case opened                | `valid`                                                                   | none                                                                | none                                                                         |
| Approved (one transaction) | `revoked`, reason `device_lost`, `revoked_at` = approval; key deactivated | `pending`, `replaces_credential_id` = old id, an offer (shown once) | stored now; `offerState: pending`; `replacedBy: null`                        |
| Offer expired unused       | `revoked` (unchanged)                                                     | `pending`                                                           | `offerState: expired` → an administrator refreshes it                        |
| Collected by the new phone | `revoked` (unchanged: never `superseded`)                                 | `valid`, bound to the NEW key; `issuedAt`; `keyFingerprint`         | `replacedBy` = new id (case API), `replacedByCredentialId` (credentials API) |

- **Revoked at approval, not at redemption:** the old phone may be in a thief's hands; from the approval on, every verifier gets
  `credential_revoked` and the old key gets nothing new (§4), whatever the new phone does. The holder is without a valid credential
  from approval to collection (minutes with a QR code at the desk, at most the offer's life plus a refresh otherwise): accepted.
- **Supersession is a link, not a status:** `superseded` means "replaced by a reissue, the holder still has the old one" (Decision 012)
  and has its own CHECK (`superseded_at`, staff). Turning the old credential `superseded` on redemption would hide the reason
  (`device_lost`) and, because effective status ranks revoked above superseded, change nothing for verifiers. The stored link
  (`replaces_credential_id` of the replacement, unique) is enough: the case API reports it as `replacedBy` once the replacement is
  collected, so staff see "old → new" only for a replacement that exists in a wallet.
- **Key fingerprint:** the first 8 characters of the RFC 7638 thumbprint of the replacement's holder key, shown to staff as evidence
  that the replacement is bound to a NEW key (it differs from the old one; the e2e test compares them). It identifies a key, not a
  person or a phone; the full thumbprint is never in an answer.

### 11.2 Why there is no "device" view

The case is a list of credentials, chosen by staff from the holder's valid credentials of this issuer (all pre-selected in the portal).
UniVault cannot show which credentials were on the lost phone: each credential has its own holder key (Decision 027: unlinkability), so
nothing links two credentials to one phone, and adding a device identifier (an installation id, a device key in every credential) would
let issuers and verifiers track holders across credentials. Staff select the credentials the holder says were on the lost phone; a
credential left out stays valid on whatever phone holds it, and can be put in a later case.

### 11.3 Detail corrections at approval

The approving administrator may correct the holder's details per credential (`corrections` of the approve request). Rules:

- Only fields of the credential's schema; never a derived claim (`age_over_18`, recomputed) or the holder's reference (`employee_id`);
  the merged claims must pass the credential schema AND the holder record's validation, and an ID document must not be expired. Any
  refusal (422 `CORRECTION_INVALID`) rolls back the whole approval: nothing is revoked.
- The corrected claims go into the replacement and the holder record in the same transaction (holder version + 1); the replacement's
  expiry is the earlier of the old credential's and the type's default from now.
- Four eyes still apply: the corrections are part of the approval, so the opener cannot make them.
- Audit: claim NAMES only (`details_corrected` with `changed_fields`, `holder_change_events`); values are never logged or audited.
  The portal fetches the credential's claims for the form only from `GET …/credentials/:id/claims` (admin, case still opened,
  `no-store`) and keeps them in the page's state, never in a cache.

### 11.4 Queues, search and export

- Queues are views of the case status (`awaiting_approval` = opened, `waiting_for_holder` = approved, `completed`, `closed` =
  cancelled or expired), counted per organisation. The holder search matches name or reference through the case's credentials.
- The CSV export (administrators) holds ids, times, statuses, counts, the method code and staff ids: no claim, name, reference, ID
  number, identity check reference, code or offer (tested by searching the file for each). A period is at most 366 days and 10 000 rows.
