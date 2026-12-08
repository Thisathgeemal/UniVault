# End-to-end test report: KYC and age verification

Plan and cases: [kyc-age-e2e-test-plan.md](kyc-age-e2e-test-plan.md) · Tester script and file names: [s3-e2e-kyc-age-guide.md](../../dev-log/evidence/s3-e2e-kyc-age-guide.md) ·
Bugs: [jira-bug-template.md](../jira-bug-template.md). Evidence images are in [docs/dev-log/evidence/](../../dev-log/evidence/) (links below open once the files exist).

## 1. Header

| Field                                                      | Value                                                                 |
| ---------------------------------------------------------- | --------------------------------------------------------------------- |
| Date (manual run)                                          |                                                                       |
| Tester                                                     |                                                                       |
| Build / commit (`git rev-parse --short HEAD`; tree clean?) |                                                                       |
| PC (model, Windows version)                                |                                                                       |
| PC's LAN address (`PUBLIC_BASE_URL`)                       | `http://192.168.___.___:4000`                                         |
| Phone model                                                |                                                                       |
| Android version                                            |                                                                       |
| Expo Go version                                            |                                                                       |
| Wallet build info (Settings → About)                       |                                                                       |
| Portal browser and version                                 |                                                                       |
| Synthetic holders used (plan §3)                           | adult `KYC-REC-0004` · minor `KYC-REC-0011` (or spare `KYC-REC-0012`) |
| Dates of birth / ages on the run date                      | 1974-12-04 (**) · 2010-08-21 (**)                                     |

## 2. Results

| ID         | Manual result | Automated companion                         | Evidence files                                                            | Notes                                        |
| ---------- | ------------- | ------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------- |
| E2E-KYC-01 |               | – (wallet screens)                          | `s3-e2e-kyc-01-issue-portal`, `s3-e2e-kyc-01-wallet-credential`           |                                              |
| E2E-KYC-02 |               | **Passed** (8 Dec 2026, §3)                 | `s3-e2e-kyc-02-*` (6 files)                                               | Reference: · data minimisation 4 / 4 ☐       |
| E2E-KYC-03 |               | **Passed** (8 Dec 2026, §3)                 | `s3-e2e-kyc-03-consent-nationality-on`, `s3-e2e-kyc-03-result-attributes` | Reference:                                   |
| E2E-KYC-04 | **N/A**       | –                                           | none                                                                      | KYC v1 not used for new requests (plan §6.4) |
| E2E-KYC-05 |               | **Passed** (8 Dec 2026, §3)                 | `s3-e2e-kyc-05-declined-wallet`, `s3-e2e-kyc-05-declined-portal`          | Reference:                                   |
| E2E-KYC-06 |               | **Passed** (8 Dec 2026, in the KYC-02 test) | `s3-e2e-kyc-06-status-limit`                                              | limit 60 s                                   |
| E2E-AGE-01 |               | **Passed** (8 Dec 2026, §3)                 | `s3-e2e-age-01-*` (6 files)                                               | Reference: · data minimisation 4 / 4 ☐       |
| E2E-AGE-02 |               | **Passed** (8 Dec 2026, §3)                 | `s3-e2e-age-02-wallet-not-accepted`, `s3-e2e-age-02-result-rejected`      | Reference: (minor issued: yes, plan §3)      |
| E2E-AGE-03 |               | **Passed** (server twin: `wrong_vct`, §3)   | `s3-e2e-age-03-no-match`                                                  | Reference:                                   |
| Automated  | –             | 6 / 6 passed                                | `s3-e2e-kyc-age-auto-run`                                                 | §3                                           |

## 3. Automated companion: actual run

`verifier-portal/e2e/kyc-age-verification.spec.ts`, Windows 11, PowerShell, Chromium (Playwright 1.65.1), throwaway backend on port 4101 (`VERIFICATION_SESSION_TTL_SECONDS=30`), portal on 5181. Commit: the working tree on
top of `ab5a4e6` (UN-79), not yet committed. Dates of birth relative to the run day (adult 30 years, minor 16 years, each + 100 days).

| Test                                                                                                                                                                    | Result     | Time   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------ |
| E2E-KYC-02 KYC v2 with the nationality left OFF: accepted, "Not shared (optional)", only the five required claims; E2E-KYC-06 status checked against the 60 s KYC limit | **passed** | 19.4 s |
| E2E-KYC-03 KYC v2 with the nationality ON: accepted with the nationality, exactly the six asked-for claims                                                              | **passed** | 6.5 s  |
| E2E-KYC-05 the holder declines a KYC request: declined on both sides, nothing shared, no result                                                                         | **passed** | 6.2 s  |
| E2E-AGE-01 age verification with the adult credential: ONLY age_over_18 (true) leaves the phone; accepted; no date of birth anywhere                                    | **passed** | 6.3 s  |
| E2E-AGE-02 age verification with the under-18 credential: age_over_18 = false is shared; rejected claim_value_not_accepted; the holder is told "rejected"               | **passed** | 6.4 s  |
| E2E-AGE-03 a credential of the wrong type (Employment) answers an age request: rejected wrong_vct (the server twin of the wallet's "no matching credential")            | **passed** | 6.7 s  |

The spec alone (`npm run test:e2e -- e2e/kyc-age-verification.spec.ts`): **6 passed in 1.7 min** (the first test includes the backend's first KYC issuance). Evidence:
![automated run](../../dev-log/evidence/s3-e2e-kyc-age-auto-run.png)

### 3.1 Whole suite

**23 passed in 2.9 min** (8 Dec 2026, `cd verifier-portal; npm run test:e2e`), on the first run: the six new tests and the 17 existing ones. The new spec creates sessions of UniVault Demo Bank and Ceylon
Mobile House only, so the history test (Lanka Talent Bridge) and `verify.spec.ts` (it opens the newest card, which it creates itself) are not affected.

| Spec                              | Tests | Result                                                 |
| --------------------------------- | ----- | ------------------------------------------------------ |
| `kyc-age-verification.spec.ts`    | 6     | 6 passed                                               |
| `employment-verification.spec.ts` | 3     | 3 passed                                               |
| the other five specs              | 14    | 14 passed (history, login, profile, templates, verify) |

### 3.2 Session summaries of the automated flow (sample)

The e2e backend's database is deleted after the run, so the same three presentations were made against a second throwaway backend (port 4130, same seed, the same `wallet-client.mjs` /
`verifier-wallet.mjs` calls, the result opened once through the API), which was then stopped and summarised with
`npm run evidence:session-summary -- <reference> --db pglite://<folder> --port 4130` (8 Dec 2026). No claim value, name, date of birth, ID number, token or nonce appears in any of them.

<details><summary>KYC v2, nationality off (as E2E-KYC-02 / -06): accepted, limit 60 s, nationality not shared (optional)</summary>

#### Session summary: reference 98C994B0

_Generated 2026-12-08 23:14:16 +05:30 by `npm run evidence:session-summary -- 98C994B0`. Names, codes and times only: no claim values, tokens, nonces or keys._

| Field                | Value                                       |
| -------------------- | ------------------------------------------- |
| Reference            | 98C994B0                                    |
| Template             | KYC verification (`kyc-verification` v2)    |
| Organisation         | UniVault Demo Bank (`bank-a`, verified now) |
| Created              | 2026-12-08 23:13:04 +05:30                  |
| Request retrieved    | 2026-12-08 23:13:05 +05:30 (fetches: 1)     |
| Response received    | 2026-12-08 23:13:05 +05:30                  |
| Completed            | 2026-12-08 23:13:05 +05:30                  |
| Expires / expired at | 2026-12-08 23:18:04 +05:30                  |
| Outcome              | **verified** (result: accepted), reason –   |
| Credential type      | `urn:univault:vct:KYCCredential:1`          |
| Issuer               | UniVault Demo Bank (`bank-a`)               |
| Verified at          | 2026-12-08 23:13:05 +05:30                  |

**Checks**

| #   | Check                  | Status | Reason code | Failed sub-checks |
| --- | ---------------------- | ------ | ----------- | ----------------- |
| 1   | `issuer_signature`     | passed | –           | –                 |
| 2   | `credential_integrity` | passed | –           | –                 |
| 3   | `holder_binding`       | passed | –           | –                 |
| 4   | `revocation_status`    | passed | –           | –                 |
| 5   | `policy`               | passed | –           | –                 |

First failure: –

**Status evidence (at the time of verification)**

Result `active`, source `live`, checked at 2026-12-08 23:13:05 +05:30, age 0 s, limit 60 s.

**Disclosed claims (names only; nothing decrypted)**

- Asked for by the template: required `full_name`, `id_document_type`, `id_document_number`, `date_of_birth`, `permanent_address`; optional `nationality`
- Shown to staff (result-view audit, 2026-12-08 23:13:05 +05:30): `full_name`, `id_document_type`, `id_document_number`, `date_of_birth`, `permanent_address`
- Optional: `nationality` not shared (optional)
- Stored (encrypted): yes, deleted after 2026-12-09 23:13:05 +05:30
- Result views: 1

**Timings (verification_events)**

| Measure                      | Value   |
| ---------------------------- | ------- |
| Request fetched after create | 212 ms  |
| Response after fetch         | 31 ms   |
| Verification duration        | 13 ms   |
| Wallet (device hint)         | unknown |

**Events in order**

| #   | Time (+05:30)              | Event type          | Outcome  | Reason codes |
| --- | -------------------------- | ------------------- | -------- | ------------ |
| 1   | 2026-12-08 23:13:04 +05:30 | `session_created`   | –        | –            |
| 2   | 2026-12-08 23:13:05 +05:30 | `request_retrieved` | –        | –            |
| 3   | 2026-12-08 23:13:05 +05:30 | `response_received` | –        | –            |
| 4   | 2026-12-08 23:13:05 +05:30 | `verified`          | accepted | –            |
| 5   | 2026-12-08 23:13:05 +05:30 | `result_viewed`     | accepted | –            |

**Hash chain `org:bank-a`** (`analytics:verify-chain` for this organisation)

OK: 5 events after the checkpoint recomputed, sequence and hashes intact.

</details>

<details><summary>Age, adult (as E2E-AGE-01): accepted, only <code>age_over_18</code></summary>

#### Session summary: reference 5751CADE

_Generated 2026-12-08 23:14:29 +05:30 by `npm run evidence:session-summary -- 5751CADE`. Names, codes and times only: no claim values, tokens, nonces or keys._

| Field                | Value                                                     |
| -------------------- | --------------------------------------------------------- |
| Reference            | 5751CADE                                                  |
| Template             | Age verification (18+) (`age-verification` v1)            |
| Organisation         | Ceylon Mobile House (Demo) (`phone-shop-a`, verified now) |
| Created              | 2026-12-08 23:13:05 +05:30                                |
| Request retrieved    | 2026-12-08 23:13:05 +05:30 (fetches: 1)                   |
| Response received    | 2026-12-08 23:13:05 +05:30                                |
| Completed            | 2026-12-08 23:13:05 +05:30                                |
| Expires / expired at | 2026-12-08 23:18:05 +05:30                                |
| Outcome              | **verified** (result: accepted), reason –                 |
| Credential type      | `urn:univault:vct:KYCCredential:1`                        |
| Issuer               | UniVault Demo Bank (`bank-a`)                             |
| Verified at          | 2026-12-08 23:13:05 +05:30                                |

**Checks**

| #   | Check                  | Status | Reason code | Failed sub-checks |
| --- | ---------------------- | ------ | ----------- | ----------------- |
| 1   | `issuer_signature`     | passed | –           | –                 |
| 2   | `credential_integrity` | passed | –           | –                 |
| 3   | `holder_binding`       | passed | –           | –                 |
| 4   | `revocation_status`    | passed | –           | –                 |
| 5   | `policy`               | passed | –           | –                 |

First failure: –

**Status evidence (at the time of verification)**

Result `active`, source `live`, checked at 2026-12-08 23:13:05 +05:30, age 0 s, limit 300 s.

**Disclosed claims (names only; nothing decrypted)**

- Asked for by the template: required `age_over_18`; optional none
- Shown to staff (result-view audit, 2026-12-08 23:13:05 +05:30): `age_over_18`
- Stored (encrypted): yes, deleted after 2026-12-09 23:13:05 +05:30
- Result views: 1

**Timings (verification_events)**

| Measure                      | Value   |
| ---------------------------- | ------- |
| Request fetched after create | 21 ms   |
| Response after fetch         | 22 ms   |
| Verification duration        | 6 ms    |
| Wallet (device hint)         | unknown |

**Events in order**

| #   | Time (+05:30)              | Event type          | Outcome  | Reason codes |
| --- | -------------------------- | ------------------- | -------- | ------------ |
| 1   | 2026-12-08 23:13:05 +05:30 | `session_created`   | –        | –            |
| 2   | 2026-12-08 23:13:05 +05:30 | `request_retrieved` | –        | –            |
| 3   | 2026-12-08 23:13:05 +05:30 | `response_received` | –        | –            |
| 4   | 2026-12-08 23:13:05 +05:30 | `verified`          | accepted | –            |
| 5   | 2026-12-08 23:13:05 +05:30 | `result_viewed`     | accepted | –            |

**Hash chain `org:phone-shop-a`** (`analytics:verify-chain` for this organisation)

OK: 10 events after the checkpoint recomputed, sequence and hashes intact.

</details>

<details><summary>Age, minor (as E2E-AGE-02): rejected <code>claim_value_not_accepted</code>, value rule named, no value</summary>

#### Session summary: reference 3BE9F699

_Generated 2026-12-08 23:14:42 +05:30 by `npm run evidence:session-summary -- 3BE9F699`. Names, codes and times only: no claim values, tokens, nonces or keys._

| Field                | Value                                                              |
| -------------------- | ------------------------------------------------------------------ |
| Reference            | 3BE9F699                                                           |
| Template             | Age verification (18+) (`age-verification` v1)                     |
| Organisation         | Ceylon Mobile House (Demo) (`phone-shop-a`, verified now)          |
| Created              | 2026-12-08 23:13:05 +05:30                                         |
| Request retrieved    | 2026-12-08 23:13:05 +05:30 (fetches: 1)                            |
| Response received    | 2026-12-08 23:13:05 +05:30                                         |
| Completed            | 2026-12-08 23:13:05 +05:30                                         |
| Expires / expired at | 2026-12-08 23:18:05 +05:30                                         |
| Outcome              | **rejected** (result: rejected), reason `claim_value_not_accepted` |
| Credential type      | `urn:univault:vct:KYCCredential:1`                                 |
| Issuer               | UniVault Demo Bank (`bank-a`)                                      |
| Verified at          | 2026-12-08 23:13:05 +05:30                                         |

**Checks**

| #   | Check                  | Status | Reason code                | Failed sub-checks                       |
| --- | ---------------------- | ------ | -------------------------- | --------------------------------------- |
| 1   | `issuer_signature`     | passed | –                          | –                                       |
| 2   | `credential_integrity` | passed | –                          | –                                       |
| 3   | `holder_binding`       | passed | –                          | –                                       |
| 4   | `revocation_status`    | passed | –                          | –                                       |
| 5   | `policy`               | failed | `claim_value_not_accepted` | claim_values `claim_value_not_accepted` |

First failure: `claim_value_not_accepted`

**Status evidence (at the time of verification)**

Result `active`, source `live`, checked at 2026-12-08 23:13:05 +05:30, age 0 s, limit 300 s.

**Disclosed claims (names only; nothing decrypted)**

- Asked for by the template: required `age_over_18`; optional none
- None stored: claims are kept for accepted results only (Decision 043).
- Value rule failed: `age_over_18` must be `true` → `claim_value_not_accepted` (sub-check `claim_values`); the presented value is not stored

**Timings (verification_events)**

| Measure                      | Value   |
| ---------------------------- | ------- |
| Request fetched after create | 69 ms   |
| Response after fetch         | 42 ms   |
| Verification duration        | 10 ms   |
| Wallet (device hint)         | unknown |

**Events in order**

| #   | Time (+05:30)              | Event type          | Outcome  | Reason codes               |
| --- | -------------------------- | ------------------- | -------- | -------------------------- |
| 1   | 2026-12-08 23:13:05 +05:30 | `session_created`   | –        | –                          |
| 2   | 2026-12-08 23:13:05 +05:30 | `request_retrieved` | –        | –                          |
| 3   | 2026-12-08 23:13:05 +05:30 | `response_received` | –        | –                          |
| 4   | 2026-12-08 23:13:05 +05:30 | `rejected`          | rejected | `claim_value_not_accepted` |
| 5   | 2026-12-08 23:13:05 +05:30 | `result_viewed`     | rejected | `claim_value_not_accepted` |

**Hash chain `org:phone-shop-a`** (`analytics:verify-chain` for this organisation)

OK: 10 events after the checkpoint recomputed, sequence and hashes intact.

</details>

## 4. Cases

For each step: **Expected** is the plan's; write the **Actual** and **Pass** (✓ / ✗). Paste the `npm run evidence:session-summary -- <reference>` block where shown (backend stopped).

### 4.1 E2E-KYC-01 Issuance

| #   | Step                               | Expected (short)                                                        | Actual | Pass | Evidence                                                        |
| --- | ---------------------------------- | ----------------------------------------------------------------------- | ------ | ---- | --------------------------------------------------------------- |
| 1   | Issue for `KYC-REC-0004` (preview) | KYC card, Over 18: Yes (calculated), no expiry cap                      |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-01-issue-portal.png)      |
| 2   | Issue, wallet offer                | Pending; offer QR                                                       |        |      | –                                                               |
| 3   | Wallet receives                    | "Credential received"                                                   |        |      | –                                                               |
| 4   | Credential detail                  | Valid; ID document number **masked** (last 4), Show / Hide; Over 18 Yes |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-01-wallet-credential.png) |

### 4.2 E2E-KYC-02 KYC v2, nationality off

| #   | Step                             | Expected (short)                                                                         | Actual | Pass | Evidence                                                              |
| --- | -------------------------------- | ---------------------------------------------------------------------------------------- | ------ | ---- | --------------------------------------------------------------------- |
| 1–2 | Start KYC verification, scan     | UniVault Demo Bank, Verified; "Confirm your identity"; 5 Required + Nationality Optional |        |      | –                                                                     |
| 3   | Consent, **point 1 of 4**        | Five Required; Nationality off; 5 of 6                                                   |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-02-consent-nationality-off.png) |
| 4   | Share                            | "Accepted by UniVault Demo Bank"                                                         |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-02-wallet-accepted.png)         |
| 5   | Result page checks               | Accepted; five Passed; limit 60 s                                                        |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-02-result-checks.png)           |
| 6   | Attributes, **point 3 of 4**     | Six rows; Nationality "Not shared (optional)"; no other label                            |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-02-result-not-shared.png)       |
| 7   | Result API, **point 4 of 4**     | `disclosedClaims` = the five; no `nationality`; `maxAgeSeconds` 60                       |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-02-result-api.png)              |
| 8   | Wallet History, **point 2 of 4** | The five names                                                                           |        |      | –                                                                     |
| 9   | Session summary                  | verified; "`nationality` not shared (optional)"; limit 60 s; no value                    |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-02-session-summary.png)         |

**Only approved attributes shared:** consent ☐ · History ☐ · result table ☐ · result API ☐ (all four must be ticked for a Pass).

```markdown
(paste npm run evidence:session-summary -- <reference> here)
```

### 4.3 E2E-KYC-03 KYC v2, nationality on

| #   | Step                  | Expected (short)                  | Actual | Pass | Evidence                                                             |
| --- | --------------------- | --------------------------------- | ------ | ---- | -------------------------------------------------------------------- |
| 1   | Start, scan, Continue | Consent                           |        |      | –                                                                    |
| 2   | Nationality on        | Value shown; 6 of 6               |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-03-consent-nationality-on.png) |
| 3   | Share                 | Accepted                          |        |      | –                                                                    |
| 4   | Attributes and API    | Nationality = LK; API has the six |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-03-result-attributes.png)      |
| 5   | Session summary       | "`nationality` shared"            |        |      | (below)                                                              |

```markdown
(paste the session summary here)
```

### 4.4 E2E-KYC-04 KYC v1 (all required)

**N/A.** `kyc-verification` v1 is not used for new requests: a session always takes the newest version of an enabled template id (plan §6.4). Nothing to run; no `s3-e2e-kyc-04-result` file.

### 4.5 E2E-KYC-05 Holder declines

| #   | Step             | Expected (short)                               | Actual | Pass | Evidence                                                      |
| --- | ---------------- | ---------------------------------------------- | ------ | ---- | ------------------------------------------------------------- |
| 1   | Start, scan      | Request screen                                 |        |      | –                                                             |
| 2   | Decline          | "Declined. Nothing was shared."                |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-05-declined-wallet.png) |
| 3   | Portal           | "The holder declined to share", no View result |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-05-declined-portal.png) |
| 4   | History, summary | No share entry; declined, `access_denied`      |        |      | (below)                                                       |

```markdown
(paste the session summary here)
```

### 4.6 E2E-KYC-06 Status evidence, 60 s limit

| #   | Step                             | Expected (short)                                                    | Actual | Pass | Evidence                                                   |
| --- | -------------------------------- | ------------------------------------------------------------------- | ------ | ---- | ---------------------------------------------------------- |
| 1   | KYC-02 result, Revocation status | Active, live, "Must be no older than 60 seconds.", recently: Passed |        |      | ![](../../dev-log/evidence/s3-e2e-kyc-06-status-limit.png) |
| 2   | AGE-01 result for comparison     | 300 seconds                                                         |        |      | –                                                          |
| 3   | KYC-02 session summary           | limit 60 s                                                          |        |      | (4.2)                                                      |

### 4.7 E2E-AGE-01 Age, adult

| #   | Step                             | Expected (short)                                                        | Actual | Pass | Evidence                                                        |
| --- | -------------------------------- | ----------------------------------------------------------------------- | ------ | ---- | --------------------------------------------------------------- |
| 1–2 | Start (shop), scan               | Ceylon Mobile House (Demo); "Confirm you are 18 or older"; Over 18 only |        |      | –                                                               |
| 3   | Consent, **point 1 of 4**        | Over 18: Yes only; 1 of 1                                               |        |      | ![](../../dev-log/evidence/s3-e2e-age-01-consent-only-age.png)  |
| 4   | Share                            | "Accepted by Ceylon Mobile House (Demo)"                                |        |      | ![](../../dev-log/evidence/s3-e2e-age-01-wallet-accepted.png)   |
| 5   | Attributes, **point 3 of 4**     | One row, Over 18 = Yes                                                  |        |      | ![](../../dev-log/evidence/s3-e2e-age-01-result-attributes.png) |
| 6   | Result API, **point 4 of 4**     | `{ "age_over_18": true }`; no `date_of_birth`                           |        |      | ![](../../dev-log/evidence/s3-e2e-age-01-result-api.png)        |
| 7   | Wallet History, **point 2 of 4** | Over 18 only                                                            |        |      | ![](../../dev-log/evidence/s3-e2e-age-01-wallet-history.png)    |
| 8   | Session summary                  | verified; `age_over_18` only; no value                                  |        |      | ![](../../dev-log/evidence/s3-e2e-age-01-session-summary.png)   |

**Only approved attributes shared:** consent ☐ · History ☐ · result table ☐ · result API ☐ (all four must be ticked for a Pass).

```markdown
(paste the session summary here)
```

### 4.8 E2E-AGE-02 Age, under 18

| #   | Step                      | Expected (short)                                              | Actual | Pass | Evidence                                                          |
| --- | ------------------------- | ------------------------------------------------------------- | ------ | ---- | ----------------------------------------------------------------- |
| 0   | Minor's credential issued | Preview: Over 18: No; Valid until 21 Aug 2028 (18th birthday) |        |      | –                                                                 |
| 1   | Start, scan, Continue     | Consent: Over 18: No                                          |        |      | –                                                                 |
| 2   | Share                     | "Not accepted by Ceylon Mobile House (Demo)"; no reason       |        |      | ![](../../dev-log/evidence/s3-e2e-age-02-wallet-not-accepted.png) |
| 3   | Result page               | Rejected; What failed: value; four Passed; no details         |        |      | ![](../../dev-log/evidence/s3-e2e-age-02-result-rejected.png)     |
| 4   | Result API                | `claim_value_not_accepted`; `disclosedClaims` null            |        |      | –                                                                 |
| 5   | History, summary          | "Not accepted…"; value rule named, no value                   |        |      | (below)                                                           |

```markdown
(paste the session summary here)
```

### 4.9 E2E-AGE-03 No KYC credential

| #   | Step            | Expected (short)                                                            | Actual | Pass | Evidence                                               |
| --- | --------------- | --------------------------------------------------------------------------- | ------ | ---- | ------------------------------------------------------ |
| 1   | Start, scan     | "You don't have a credential that matches this request."; Continue disabled |        |      | ![](../../dev-log/evidence/s3-e2e-age-03-no-match.png) |
| 2   | Decline         | Declined in wallet and portal                                               |        |      | –                                                      |
| 3   | Session summary | declined, `access_denied`                                                   |        |      | (below)                                                |

```markdown
(paste the session summary here)
```

## 5. Defects

| ID (Jira) | Case | Description | Severity (blocker / major / minor / trivial) | Status | Sprint log issue                                                |
| --------- | ---- | ----------- | -------------------------------------------- | ------ | --------------------------------------------------------------- |
|           |      |             |                                              |        | [sprint-3.md](../../dev-log/sprint-3.md#issues-and-resolutions) |

## 6. Summary and sign-off

| Item                                                    | Value   |
| ------------------------------------------------------- | ------- |
| Cases passed / failed / blocked / N/A                   | / / / 1 |
| Data minimisation proof (E2E-KYC-02, E2E-AGE-01) 4 / 4? |         |
| Exit criteria met (plan §5)?                            |         |
| Open defects                                            |         |
| Known limitation reviewed (plan §8, `age_over_18`)      |         |
| Summary (what worked, what did not)                     |         |
| Tester (name, date)                                     |         |
| Reviewed by (supervisor, date)                          |         |
