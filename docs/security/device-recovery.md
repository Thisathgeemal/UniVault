# Lost-device recovery

**Sprint:** S4 (13 Dec 2026) · **Requirement:** FR-WAL-04 · **Decisions:** [085](../dev-log/decisions.md#decision-085-lost-device-recovery-is-issuer-assisted-with-four-eyes-approval)
(issuer-assisted, four eyes), [086](../dev-log/decisions.md#decision-086-a-recovered-devices-holder-keys-are-deactivated-and-refused-everywhere)
(key deactivation), [087](../dev-log/decisions.md#decision-087-the-reason-device_lost-is-told-to-the-key-holder-and-the-issuer-only)
(who learns the reason) · **API:** [recovery-cases-api.md](../api/recovery-cases-api.md) · **Schema:** migration 0029,
[database-design.md](../database/database-design.md) · **Tests:** `backend/test/recovery-cases.test.ts`, SEC-RECOVERY-01
([security-test-plan.md](../testing/security-test-plan.md)) · **Evidence:** `npm run evidence:device-recovery`,
[s4-device-recovery-guide.md](../dev-log/evidence/s4-device-recovery-guide.md)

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
