# End-to-end test plan and cases: KYC and age verification

|                  |                                                                                                                                                                                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Flow**         | Issuer portal → wallet offer → wallet (KYC credential) · verifier portal → QR code → wallet scan → identity and purpose → consent → PIN / biometric → presentation → verification → result page                                                                        |
| **Credential**   | KYC credential (`urn:univault:vct:KYCCredential:1`), issued by UniVault Demo Bank (`bank-a`)                                                                                                                                                                           |
| **Verifiers**    | UniVault Demo Bank (`bank-a`), template `kyc-verification` **v2** · Ceylon Mobile House (Demo) (`phone-shop-a`), template `age-verification` v1                                                                                                                        |
| **Sprint**       | Sprint 3 follow-up, prepared 8 Dec 2026                                                                                                                                                                                                                                |
| **Cases**        | 9: E2E-KYC-01 to -06, E2E-AGE-01 to -03 (E2E-KYC-04 not applicable, §6.4). E2E-KYC-02, -03, -05, -06 and E2E-AGE-01, -02, -03 also have an automated companion (§7)                                                                                                    |
| **Status**       | Manual cases **prepared, not executed**. Automated companion: run, see [kyc-age-e2e-test-report.md](kyc-age-e2e-test-report.md)                                                                                                                                        |
| **Tester guide** | [s3-e2e-kyc-age-guide.md](../../dev-log/evidence/s3-e2e-kyc-age-guide.md) (what to capture, file names) · **Bugs:** [jira-bug-template.md](../jira-bug-template.md)                                                                                                    |
| **Related**      | [employment-e2e-test-plan.md](employment-e2e-test-plan.md) (same structure, same helpers), [templates.md](../../verification/templates.md) §2.2–§2.3, §4.3, [verification-test-matrix.md](../../verification/verification-test-matrix.md) §13, Decisions 005, 047, 060 |

## 1. Scope

**In scope:** the whole trust triangle for the KYC credential with a real phone: the bank issues a KYC credential to the wallet (issuer → holder), then the holder proves their identity to the bank
(KYC v2, with and without the optional nationality) and their age to a phone shop (age only) (holder → verifier); declining; the status evidence with the KYC template's 60 s limit; an under-18 holder;
a wallet without a KYC credential; and **data minimisation**, proved at four points (§1.1).

**Out of scope:** forged or tampered presentations (automated: [security-test-plan.md](../security-test-plan.md)); revocation during consent, cancelled authentication, expiry and unverified verifiers
(the same wallet and portal code as the Employment cases E2E-EMP-04 to -07: not repeated per credential type); iOS; release builds; performance.

### 1.1 Data minimisation proof (E2E-KYC-02 and E2E-AGE-01)

Nothing beyond the approved claims may leave the phone. Checked at four points; **all four** must hold for a Pass:

| Point | Where                                                                  | E2E-KYC-02 (KYC v2, nationality off)                                                                                                   | E2E-AGE-01 (age)                                                                                      |
| ----- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1     | Wallet consent list                                                    | Full name, ID document type, ID document number, Date of birth, Permanent address (Required) + Nationality (Optional, **off**); 5 of 6 | **Over 18** only (Required); 1 of 1                                                                   |
| 2     | Wallet History (claim names)                                           | the five names; no Nationality                                                                                                         | Over 18 only                                                                                          |
| 3     | Portal result, attributes table                                        | six rows: five values + Nationality "Not shared (optional)"; no other label (Over 18, Mobile number, Email, Occupation…)               | one row, Over 18 = Yes; no Date of birth, Full name, ID number                                        |
| 4     | Result API (`GET /verifier/sessions/<id>/result`, DevTools → Response) | `disclosedClaims` keys = the five; no `nationality`, no other claim                                                                    | `disclosedClaims` = `{ "age_over_18": true }`; **no `date_of_birth`** and no other KYC claim anywhere |

## 2. Environment

Fill in before the run (the report repeats these fields).

| Item                                                                       | Value                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------ |
| Backend commit (`git rev-parse --short HEAD`; `git status --short` clean?) |                                                  |
| PC (model, Windows version)                                                |                                                  |
| PC's LAN address = `PUBLIC_BASE_URL` host                                  | `http://192.168.___.___:4000` (DHCP reservation) |
| Phone model                                                                |                                                  |
| Android version                                                            |                                                  |
| Expo Go version                                                            |                                                  |
| Wallet build info (Settings → About → Copy build info)                     |                                                  |
| Portal browser and version                                                 |                                                  |
| Date, tester                                                               |                                                  |

Configuration as in [e2e-issuance-test-cases.md](../e2e-issuance-test-cases.md) §3.1. Verification requests live `VERIFICATION_SESSION_TTL_SECONDS` (default 300 s). `STATUS_MAX_AGE_SECONDS` stays at its default
(300 s): the KYC template's own limit (60 s) is stricter and wins (Decision 060).

## 3. Test data (synthetic only)

Everyone is fictional (`backend/seed-data/customers.json`, [README](../../../backend/seed-data/README.md)). **No real person's data is used.** Ages are stated for the test date **8 Dec 2026**; recompute them for
another date (the adult is far from 18 either way; the minor stays under 18 until 21 Aug 2028).

| What             | Value                                                                                                                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Adult holder     | `KYC-REC-0004` **Chamara Wijesinghe**, born **1974-12-04** (52 on the test date), NIC; seeded customer of UniVault Demo Bank. Over 18 = **Yes**                                                                 |
| Minor holder     | `KYC-REC-0011` **Lahiru Chathura Wickramaratne**, born **2010-08-21** (16 on the test date; 18th birthday **2028-08-21**), NIC. Over 18 = **No**; the credential expires on **21 Aug 2028** (18th birthday cap) |
| Spare minor      | `KYC-REC-0012` Nuwan Herath, born 2009-10-12 (17; 18 on 12 Oct 2027). Used by the issuance cases (K2), so use it only if `KYC-REC-0011` cannot be used                                                          |
| Issuer staff     | `officer@bank-a.example` (`issuer_officer`: issue, offer) · `admin@bank-a.example` (`issuer_admin`: revoke, if a holder already has a credential)                                                               |
| KYC verifier     | UniVault Demo Bank, `verifier-officer@bank-a.example` (`verifier_officer`; KYC, Employment and Age verification enabled) · `admin@bank-a.example` (`verifier_admin`) sees every session                         |
| Age verifier     | Ceylon Mobile House (Demo), `officer@ceylon-mobile.example` (`verifier_officer`; Age verification only)                                                                                                         |
| Password         | the seed password (`SEED_STAFF_PASSWORD` or the default); never in a screenshot                                                                                                                                 |
| KYC v2 asks for  | `full_name`, `id_document_type`, `id_document_number`, `date_of_birth`, `permanent_address` (**required**), `nationality` (**optional**, off by default in the wallet). The issuer is always visible            |
| KYC: never asked | `age_over_18`, `mobile_number`, `email`, `occupation`, `employer_name`, `public_position`, `residential_address`, `residence_proof_type`, `id_document_expiry`, `portrait`                                      |
| Age v1 asks for  | `age_over_18` **only** (required; value rule: must be `true`, else `claim_value_not_accepted`). Never `date_of_birth`                                                                                           |

**Under-18 issuance:** neither the issuer portal nor the schema has a minimum age: a date of birth only has to be a valid date. A minor's KYC credential is issued normally, with `age_over_18` **false** (calculated
by the server, Decision 005) and the expiry capped at the 18th birthday ("Limited to the holder's 18th birthday. It can then be reissued with “Over 18: Yes”."). So E2E-AGE-02 runs manually.

## 4. Preconditions (every case unless it says otherwise)

1. Backend running on the LAN address (`cd backend; npm run dev`) after `npm run keys:init` and `npm run db:seed`; `/api/v1/health` = `ok`, keys `loaded`.
2. Issuer portal (:5173) and verifier portal (:5174) running.
3. UniVault Demo Bank and Ceylon Mobile House are **verified** (Profile → "Verified by UniVault"); Templates: the bank has **KYC verification** enabled (it shows v2: five required, Nationality optional), the shop
   has **Age verification (18+)** enabled.
4. Wallet set up (PIN; fingerprint on for the authentication screenshots).
5. **Order of the run** (the wallet's content matters): E2E-AGE-03 (no KYC credential) → E2E-KYC-01 (adult credential) → E2E-KYC-02, -03, -05, -06, E2E-AGE-01 → remove the adult credential → issue the minor's →
   E2E-AGE-02. The guide follows this order.
6. Phone and PC on the same Wi-Fi; the phone's clock automatic.

## 5. Entry and exit criteria, roles

**Entry:** preconditions met; the automated companion (§7) passes on the commit under test; backend, wallet and verifier-portal unit suites green on that commit.

**Exit:** every applicable case has a result (Pass, Fail with a Jira key, Blocked with a reason, N/A with a reason); E2E-KYC-02 and E2E-AGE-01 **pass with all four data minimisation points** (§1.1); every
Fail has a defect row in the report; the guide's evidence files exist; the session-summary block of every case that reached the backend is pasted into the report.

| Role                | Who                        | Does                                                                               |
| ------------------- | -------------------------- | ---------------------------------------------------------------------------------- |
| Tester              | the developer              | runs the cases, captures evidence, fills the report                                |
| Holder (simulated)  | the tester, with the phone | wallet steps                                                                       |
| Issuer staff        | the tester, in the browser | issue, offer (`officer@bank-a.example`); revoke if needed (`admin@bank-a.example`) |
| Verifier staff      | the tester, in the browser | `verifier-officer@bank-a.example` (KYC), `officer@ceylon-mobile.example` (age)     |
| Reviewer / sign-off | the supervisor             | reviews the report on the Sunday review                                            |

## 6. Test cases

Results: **Pass** exactly as expected · **Fail** anything else (open a bug, write its key) · **Blocked** could not be run (why) · **N/A** not applicable (why). Evidence names are the files of the
[guide](../../dev-log/evidence/s3-e2e-kyc-age-guide.md) (`.png`, in `docs/dev-log/evidence/`). Each case that reached the backend: note the **reference** (8 characters) and paste
`npm run evidence:session-summary -- <reference>` into the report (backend stopped).

### 6.1 E2E-KYC-01 Issuance: the bank issues a KYC credential to the wallet

- **Objective:** UniVault Demo Bank issues the adult's KYC credential; the wallet stores it, shows it as Valid with the ID number **masked**.
- **Preconditions:** §4; `KYC-REC-0004` has no active KYC credential (else reissue / revoke first, guide).

| #   | Step                                                                                                                            | Expected result                                                                                                                                                                                                         | Evidence                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| 1   | Issuer portal as `officer@bank-a.example` → Credentials → **Issue** for `KYC-REC-0004` Chamara Wijesinghe → through the preview | Step 3 card: KYC credential, **Over 18: Yes** "Calculated by UniVault", Date of birth = 1974-12-04 (in the portal's date format), Valid until ≈ 2 years (no cap)                                                        | `s3-e2e-kyc-01-issue-portal`      |
| 2   | Confirm → **Issue credential** → **Create wallet offer**                                                                        | Pending credential; wallet offer QR with countdown                                                                                                                                                                      | –                                 |
| 3   | Wallet → Scan → Continue → Accept → PIN / fingerprint                                                                           | "Credential received"                                                                                                                                                                                                   | –                                 |
| 4   | Credentials tab → open the KYC credential                                                                                       | "KYC credential" from UniVault Demo Bank, **Valid**; **ID document number masked** (`••••` + last 4, Show reveals it, Hide masks again); Over 18 Yes; other details as issued; issuer portal shows the credential Valid | `s3-e2e-kyc-01-wallet-credential` |

- **Actual result:** · **Pass / Fail:** · **Notes:**

### 6.2 E2E-KYC-02 KYC v2, nationality left OFF → accepted, "Not shared (optional)"

- **Objective:** the holder proves their identity with the five required claims only; the bank accepts; the result shows Nationality "Not shared (optional)". **Data minimisation proof** (§1.1).
- **Preconditions:** E2E-KYC-01 passed (adult credential Valid).

| #   | Step                                                                                                   | Expected result                                                                                                                                                                                                                                                   | Evidence                                |
| --- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 1   | Verifier portal as `verifier-officer@bank-a.example` → New verification → **KYC verification** → Start | Three templates offered; live screen "Waiting for the holder…", QR code                                                                                                                                                                                           | –                                       |
| 2   | Wallet: Scan                                                                                           | Request screen: "UniVault Demo Bank", **Verified by UniVault**; Purpose "Confirm your identity"; Asks for: KYC credential; Details requested: five Required + Nationality **Optional**; portal "Opened on the holder's phone"                                     | –                                       |
| 3   | **Continue**                                                                                           | "Check what you share"; **point 1 of 4:** Full name, ID document type, ID document number, Date of birth, Permanent address (Required, lock); Nationality (Optional) toggle **off** "Off: not shared"; "You're sharing 5 of 6 requested details"; no other detail | `s3-e2e-kyc-02-consent-nationality-off` |
| 4   | Leave Nationality off → **Share** → authenticate ("Share 5 details with UniVault Demo Bank")           | "Accepted by UniVault Demo Bank"                                                                                                                                                                                                                                  | `s3-e2e-kyc-02-wallet-accepted`         |
| 5   | Portal: "Verification successful" → **View result**                                                    | Accepted; five checks **Passed**; Revocation status evidence "Status: Active", checked … (live), **"Must be no older than 60 seconds."**                                                                                                                          | `s3-e2e-kyc-02-result-checks`           |
| 6   | Scroll to **Shared details**                                                                           | **Point 3 of 4:** six rows in template order; five with the issued values; **Nationality: "Not shared (optional)"**; no Over 18, Mobile number, Email, Occupation, Employer, Residential address                                                                  | `s3-e2e-kyc-02-result-not-shared`       |
| 7   | DevTools → Network → reload → `…/verifier/sessions/<id>/result` → Response                             | **Point 4 of 4:** `outcome` accepted; `template` `kyc-verification` v2; `disclosedClaims` keys exactly `full_name`, `id_document_type`, `id_document_number`, `date_of_birth`, `permanent_address`; **no `nationality`**; `status.maxAgeSeconds` **60**           | `s3-e2e-kyc-02-result-api`              |
| 8   | Wallet History → newest entry                                                                          | "Accepted by UniVault Demo Bank"; **point 2 of 4:** Details = the five names; no Nationality                                                                                                                                                                      | (in the report: tick point 2)           |
| 9   | Stop the backend; `npm run evidence:session-summary -- <reference>`                                    | verified; five passed; status `active`, limit 60 s; shown claims = the five; "Optional: `nationality` not shared (optional)"; chain OK; **no value**                                                                                                              | `s3-e2e-kyc-02-session-summary`         |

- **Actual result:** · **Pass / Fail:** · **Notes:** reference ________

### 6.3 E2E-KYC-03 KYC v2, nationality ON → accepted with nationality

- **Objective:** turning the optional claim on shares it, and only it, in addition to the five.
- **Preconditions:** as 6.2.

| #   | Step                                                         | Expected result                                                                                                                             | Evidence                               |
| --- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1   | Portal: start a KYC verification; wallet: scan, **Continue** | Consent as 6.2 step 3                                                                                                                       | –                                      |
| 2   | Turn **Nationality on**                                      | Its value appears (Sri Lanka); "You're sharing 6 of 6 requested details"                                                                    | `s3-e2e-kyc-03-consent-nationality-on` |
| 3   | **Share**, authenticate ("Share 6 details …")                | "Accepted by UniVault Demo Bank"                                                                                                            | –                                      |
| 4   | Result page → Shared details                                 | Six rows, **Nationality = LK**; no "Not shared (optional)"; no other label. Result API: `disclosedClaims` = the six, `nationality` included | `s3-e2e-kyc-03-result-attributes`      |
| 5   | Session summary                                              | verified; "Optional: `nationality` shared"                                                                                                  | (paste in report)                      |

- **Actual result:** · **Pass / Fail:** · **Notes:**

### 6.4 E2E-KYC-04 KYC v1 (all required): **not applicable**

`kyc-verification` v1 (nationality required) is still in the code, but it is **no longer enabled for new requests**: enabling concerns the template **id**, and a new session always uses the newest version
(`verification-sessions.service.ts` `create()` takes only the id; `templates.md` §2.4). Bank A's KYC requests are v2. v1 exists only so that sessions stored with v1 are still checked with v1 (backend tests).
**Result: N/A.** No `s3-e2e-kyc-04-result` file.

### 6.5 E2E-KYC-05 Holder declines → declined on both sides

| #   | Step                                           | Expected result                                                                                                          | Evidence                        |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| 1   | Portal: start a KYC verification; wallet: scan | Request screen                                                                                                           | –                               |
| 2   | **Decline**                                    | "Declined. Nothing was shared."; no authentication prompt                                                                | `s3-e2e-kyc-05-declined-wallet` |
| 3   | Portal live screen                             | **"The holder declined to share"**; no View result; Active verifications: Declined                                       | `s3-e2e-kyc-05-declined-portal` |
| 4   | Wallet History; session summary                | No share entry; `declined`, reason `access_denied`, no result; events `session_created`, `request_retrieved`, `declined` | (paste in report)               |

- **Actual result:** · **Pass / Fail:** · **Notes:**

### 6.6 E2E-KYC-06 Status evidence with the 60 s KYC limit

- **Objective:** the revocation check of a KYC verification uses the template's own status age limit (60 s, Decision 060), not the platform's 300 s, and the result records it (Decision 061).
- **Preconditions:** a KYC session accepted in this run (E2E-KYC-02 or -03); no separate presentation needed.

| #   | Step                                                               | Expected result                                                                                                                                                          | Evidence                     |
| --- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| 1   | Result page of E2E-KYC-02 → Revocation status (expand its details) | "Status at the time of verification"; Status: Active; "Status checked at … (live)"; **"Must be no older than 60 seconds."**; sub-check "Status checked recently: Passed" | `s3-e2e-kyc-06-status-limit` |
| 2   | Compare: the E2E-AGE-01 result page                                | The same lines with **300 seconds** (age verification has no own limit)                                                                                                  | –                            |
| 3   | Session summary of E2E-KYC-02                                      | "Result `active`, source `live`, … age 0 s, **limit 60 s**"                                                                                                              | (in 6.2's block)             |

- **Actual result:** · **Pass / Fail:** · **Notes:** A **stale** status (older than 60 s → `status_stale`) cannot be produced by hand (the backend asks live); it is covered by backend tests (`presentation-verification.test.ts`, `presentation-negative-matrix.test.ts`; verification-test-matrix.md §8).

### 6.7 E2E-AGE-01 Age verification, adult → ONLY `age_over_18` (true) shared; accepted

- **Objective:** the phone shop learns "18 or older: yes" and nothing else. **Data minimisation proof** (§1.1).
- **Preconditions:** the adult's KYC credential Valid in the wallet.

| #   | Step                                                                                                       | Expected result                                                                                                                                                    | Evidence                          |
| --- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| 1   | Verifier portal as `officer@ceylon-mobile.example` → New verification → **Age verification (18+)** → Start | One template; QR code                                                                                                                                              | –                                 |
| 2   | Wallet: Scan                                                                                               | "Ceylon Mobile House (Demo)", Verified by UniVault; Purpose "Confirm you are 18 or older"; Details requested: **Over 18** (Required) only                          | –                                 |
| 3   | **Continue**                                                                                               | **Point 1 of 4:** one detail, **Over 18: Yes**; no Date of birth, Full name, ID number; "You're sharing 1 of 1 requested details"                                  | `s3-e2e-age-01-consent-only-age`  |
| 4   | **Share**, authenticate ("Share 1 detail with Ceylon Mobile House (Demo)")                                 | "Accepted by Ceylon Mobile House (Demo)"                                                                                                                           | `s3-e2e-age-01-wallet-accepted`   |
| 5   | Portal → View result → Shared details                                                                      | Accepted, five Passed; **point 3 of 4:** one row **Over 18 = Yes**; no other KYC label; status limit 300 s                                                         | `s3-e2e-age-01-result-attributes` |
| 6   | DevTools → result Response                                                                                 | **Point 4 of 4:** `disclosedClaims` = `{ "age_over_18": true }`; search the response for `date_of_birth` and the date of birth: **not found**; no other claim name | `s3-e2e-age-01-result-api`        |
| 7   | Wallet History → newest entry                                                                              | "Accepted by Ceylon Mobile House (Demo)"; **point 2 of 4:** Details = **Over 18** only                                                                             | `s3-e2e-age-01-wallet-history`    |
| 8   | Session summary                                                                                            | verified; shown claims `age_over_18` only; limit 300 s; chain OK; no value                                                                                         | `s3-e2e-age-01-session-summary`   |

- **Actual result:** · **Pass / Fail:** · **Notes:** reference ________

### 6.8 E2E-AGE-02 Age verification, under-18 → `age_over_18` = false shared; rejected `claim_value_not_accepted`

- **Objective:** a minor's wallet answers truthfully (false), the verifier refuses it by its value rule, and the holder is told "Not accepted" (never why).
- **Preconditions:** the adult's credential **removed** from the wallet (credential detail → Remove credential, authenticated); the minor's KYC credential (`KYC-REC-0011`) issued and Valid (guide). Its issuer-portal
  preview shows **Over 18: No** and "Limited to the holder's 18th birthday" with Valid until **21 Aug 2028**.

| #   | Step                                                                | Expected result                                                                                                                                                                                                                                | Evidence                            |
| --- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 1   | Shop officer: start an Age verification; wallet: scan, **Continue** | Consent: **Over 18: No** (the wallet shows the true value; it matches, because matching is by claim name)                                                                                                                                      | –                                   |
| 2   | **Share**, authenticate                                             | **"Not accepted by Ceylon Mobile House (Demo)"**, "Contact the verifier if you think this is wrong."; no reason shown (Decision 049)                                                                                                           | `s3-e2e-age-02-wallet-not-accepted` |
| 3   | Portal: "Verification failed" → View result                         | **Rejected**; What failed: "Request policy: A shared detail does not have the value this check requires."; four checks Passed, Request policy Failed (Required values: Failed); "Details are not shown because the verification was rejected." | `s3-e2e-age-02-result-rejected`     |
| 4   | Result API                                                          | `outcome` rejected, `reasonCode` `claim_value_not_accepted`, `disclosedClaims` null; no `date_of_birth`                                                                                                                                        | –                                   |
| 5   | Wallet History                                                      | "Not accepted by Ceylon Mobile House (Demo)", Details = Over 18                                                                                                                                                                                | –                                   |
| 6   | Session summary                                                     | rejected `claim_value_not_accepted`; "Value rule failed: `age_over_18` must be `true` → `claim_value_not_accepted` …; the presented value is not stored"                                                                                       | (paste in report)                   |

- **Actual result:** · **Pass / Fail:** · **Notes:** (if the issuer could not issue the minor's credential this case would be manual N/A; it can, §3.)

### 6.9 E2E-AGE-03 Wallet with no KYC credential → "no matching credential", Decline works

- **Objective:** a wallet without a KYC credential cannot answer an age request and says so; Decline ends the request.
- **Preconditions:** **run first**, before E2E-KYC-01: the wallet holds no KYC credential (e.g. only the Employment credential of the Employment E2E run). If it already has one: Remove it (authenticated) and issue it again afterwards.

| #   | Step                                                  | Expected result                                                                                                                                 | Evidence                 |
| --- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 1   | Shop officer: start an Age verification; wallet: scan | Request screen with identity and purpose; Your credentials: **"You don't have a credential that matches this request."**; **Continue disabled** | `s3-e2e-age-03-no-match` |
| 2   | **Decline**                                           | "Declined. Nothing was shared."; portal "The holder declined to share"                                                                          | –                        |
| 3   | Session summary                                       | `declined`, `access_denied`; no result                                                                                                          | (paste in report)        |

- **Actual result:** · **Pass / Fail:** · **Notes:** an Employment credential does not match: it has no `age_over_18` and another type.

## 7. Automated companion (no phone)

`verifier-portal/e2e/kyc-age-verification.spec.ts` (Playwright, Chromium, the real backend on a throwaway database, the real portal), with the **same programmatic wallet** as the Employment spec:
`scripts/evidence/wallet-client.mjs` (now also for KYC: `credentialType: 'KYCCredential'`, a bank and a seed customer) receives NEW KYC credentials of UniVault Demo Bank through the real OpenID4VCI endpoints, and
`scripts/evidence/verifier-wallet.mjs` checks the request named by the QR code on screen and answers with ONE crypto-core `createPresentation()` or declines. **Dates of birth are relative to the day of the run**
(adult: 30 years + 100 days ago; minor: 16 years + 100 days ago; NIC numbers generated to match), so the tests never age; the claims come from seed customers `KYC-REC-0004` and `KYC-REC-0011`. The minor's
credential is issued through the API (the portal would allow it too); `age_over_18` is the **issuer's** computation, read back from the signed credential.

| Test           | Covers (manual case)     | Asserts                                                                                                                                                                                                                                                                                                                                                                              |
| -------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `E2E-KYC-02 …` | E2E-KYC-02, E2E-KYC-06   | request: `univault_purpose` kyc v2, the six claims, two claim sets; presentation discloses exactly the five required; holder told `accepted`; result page Accepted, 5 × Passed, **"Must be no older than 60 seconds."**; six rows in order, Nationality "Not shared (optional)", issued values; no other KYC label; API `disclosedClaims` keys = the five, `status.maxAgeSeconds` 60 |
| `E2E-KYC-03 …` | E2E-KYC-03               | presentation discloses the six; Nationality = the issued value; no "Not shared (optional)"; API keys = the six                                                                                                                                                                                                                                                                       |
| `E2E-KYC-05 …` | E2E-KYC-05               | decline answered `{}`; "The holder declined to share" (focused); no View result; result API 409; request_uri 404                                                                                                                                                                                                                                                                     |
| `E2E-AGE-01 …` | E2E-AGE-01               | issuer computed `age_over_18` true; request asks for `age_over_18` alone, no claim sets; ONE disclosure `age_over_18`; Accepted, limit 300 s; one row Over 18 = Yes; no other label or the date of birth on the page; API `disclosedClaims` = `{ age_over_18: true }`; **no `date_of_birth`, other claim name, date of birth or ID number in the whole response**                    |
| `E2E-AGE-02 …` | E2E-AGE-02               | issuer computed `false` for the minor **and capped `exp` at the 18th birthday**; disclosure `age_over_18`; holder told `rejected`; "Verification failed"; Rejected, What failed = policy `claim_value_not_accepted`, sub-check `claim_values`, four passed; no details; API `disclosedClaims` null, no `date_of_birth`                                                               |
| `E2E-AGE-03 …` | E2E-AGE-03 (server twin) | "no match" is a wallet screen; here an **Employment credential** answering the age request is rejected: policy `wrong_vct` (sub-check `credential_type`), credential type Employment                                                                                                                                                                                                 |

Not automated (need the phone's UI): E2E-KYC-01's wallet screen (masked ID number: wallet unit tests `claim-view` / credential detail), consent toggles and History (point 1 and 2 on screen; their logic:
`verification-request-ui.test.tsx`, `share.test.ts`), the wallet's "no matching credential" screen (`dcql` matching tests).

Run (PowerShell): `cd verifier-portal; npm run test:e2e -- e2e/kyc-age-verification.spec.ts` (about 1.7 minutes), or all specs with `npm run test:e2e`.

## 8. Known limitation: `age_over_18` is computed at issuance

`age_over_18` is a value the issuer signs **on the day of issuance** (re-computed when the wallet collects the credential, Decision 005). A credential issued before the 18th birthday says `false` until a new
credential is issued; the opposite (a `true` that becomes wrong) cannot happen, since age only grows.

**How UniVault handles it:** a minor's credential **expires on the 18th birthday** (midnight UTC; `computeExpiry()`, cap `18th_birthday`), so the stale `false` never outlives the birthday: after it the
credential is `expired` and a verifier rejects it (`credential_expired`). The bank then **reissues** (Renew; the portal says "It can then be reissued with “Over 18: Yes”") from the holder record, and the new
credential carries `true`. Between the birthday and the reissue the holder cannot prove their age with UniVault. E2E-AGE-02's automated test asserts the expiry cap.

**Future work:** predicate proofs (a zero-knowledge proof of "date of birth ≤ today − 18 years" from a signed date of birth, e.g. BBS+ / AnonCreds-style credentials); several thresholds
(`age_over_16`, `age_over_21`, as ISO mDL `age_over_NN`); short-lived age credentials issued in batches (also unlinkable); automatic reissue on the birthday (a notification to the holder).
Comparison: [comparison-notes.md](../../thesis/comparison-notes.md) §2.7.

## 9. Step 0 findings (8 Dec 2026)

- **KYC claims:** 16 subject claims, **all selectively disclosable** (`x-univault.selectivelyDisclosable`): full_name, id_document_type, id_document_number, id_document_expiry, date_of_birth, age_over_18,
  nationality, permanent_address, residential_address, residence_proof_type, mobile_number, email, occupation, employer_name, public_position, portrait. Envelope claims (issuer, dates, `kyc_verification_date`) are
  not disclosable.
- **`age_over_18`:** derived by the server from `date_of_birth` (calendar dates, 29 Feb → 1 Mar), on holder save, on pending creation and **again at signing** (redemption); a client value is always replaced.
  Under 18 → `false` and `exp` capped at the 18th birthday (Decision 005).
- **Minor issuance:** allowed. No minimum age in the issuer portal or the schema (a date of birth only has to be a valid `YYYY-MM-DD`); the preview warns (`holder_under_18`, "Limited to the holder's 18th
  birthday…"). Seed minors: `KYC-REC-0011` (2010-08-21), `KYC-REC-0012` (2009-10-12).
- **Templates enabled:** UniVault Demo Bank: KYC (v2 for new requests), Employment, Age; Ceylon Mobile House: Age; Lanka Talent Bridge: Employment only (it cannot run KYC or age). **KYC v1 cannot be started**
  any more (newest version per id) → E2E-KYC-04 N/A.
- **Existing e2e coverage:** `verify.spec.ts` fetches an age request and declines (no presentation); `templates.spec.ts` shows KYC v2 (5 required, 1 optional); `history.spec.ts` has seeded age sessions
  without claims. **Missing:** any presentation of a KYC credential reaching the portal (KYC or age), the minor, the 60 s limit on a result page, and a KYC/age plan, report and guide. The test wallet client
  issued Employment credentials only (now extended); the session summary did not name a left-out optional claim or a value rule (now added).
