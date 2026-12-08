# End-to-end test plan and cases: Employment credential verification

|                  |                                                                                                                                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Flow**         | Verifier portal → QR code → wallet scan → identity and purpose → consent → PIN / biometric → presentation → verification → result page                                                                                          |
| **Credential**   | Employment credential (`urn:univault:vct:EmploymentCredential:1`), issued by Serendib Trading Company (Demo)                                                                                                                    |
| **Verifier**     | Lanka Talent Bridge (Demo) (`agency-a`), template `employment-verification` v1                                                                                                                                                  |
| **Sprint**       | Sprint 3 follow-up, prepared 7 Dec 2026                                                                                                                                                                                         |
| **Cases**        | 7: E2E-EMP-01 to E2E-EMP-07 (E2E-EMP-02 not applicable, §6.2). E2E-EMP-01, -03 and -06 also have an automated companion (§7)                                                                                                    |
| **Status**       | Manual cases **prepared, not executed**. Automated companion: run, see [employment-e2e-test-report.md](employment-e2e-test-report.md)                                                                                           |
| **Tester guide** | [s3-e2e-employment-guide.md](../../dev-log/evidence/s3-e2e-employment-guide.md) (what to capture, file names) · **Bugs:** [jira-bug-template.md](../jira-bug-template.md)                                                       |
| **Related**      | [templates.md](../../verification/templates.md) §2.1, [verification-test-matrix.md](../../verification/verification-test-matrix.md) §12, [e2e-issuance-test-cases.md](../e2e-issuance-test-cases.md) (receiving the credential) |

## 1. Scope

**In scope:** one holder proving their employment to Lanka Talent Bridge with a real phone: starting the verification in the verifier portal, scanning, the wallet's identity and purpose screen, consent,
authentication, sending the presentation, the backend's five checks, the portal's live screen and result page, the result API, and the wallet's History. The negative paths a holder or a verifier
can cause by hand: declining, cancelling authentication, a revocation while the consent is open, an expired request, and an unverified verifier.

**Out of scope:** forged or tampered presentations (automated: [security-test-plan.md](../security-test-plan.md), `npm run test:security`); the KYC and age templates; iOS (Expo Go on iOS has PIN only);
release builds; performance ([mobile-crypto-performance.md](../mobile-crypto-performance.md)).

**The nine activities of the Jira story** (the happy path, E2E-EMP-01). The Jira text is not in the repository; these are the nine stages of the flow above, used as the step groups of E2E-EMP-01:

| #   | Activity                                                      | Where                         |
| --- | ------------------------------------------------------------- | ----------------------------- |
| A1  | Staff start a verification and choose the Employment template | Verifier portal `/verify`     |
| A2  | The portal shows the request QR code                          | Verifier portal live screen   |
| A3  | The holder scans the QR code                                  | Wallet → Scan                 |
| A4  | The wallet shows who asks (verified identity) and why         | Wallet request screen         |
| A5  | The holder reviews what will be shared (consent)              | Wallet consent                |
| A6  | The holder authenticates (fingerprint or PIN)                 | Wallet, system prompt / PIN   |
| A7  | The wallet builds and sends the presentation                  | Wallet → backend              |
| A8  | The backend checks it (five checks)                           | Backend                       |
| A9  | Staff see the outcome and the result page                     | Verifier portal live + result |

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

Configuration as in [e2e-issuance-test-cases.md](../e2e-issuance-test-cases.md) §3.1 (`PUBLIC_BASE_URL` on the LAN address, firewall TCP 4000 and 8081, `EXPO_PUBLIC_API_BASE_URL` in `wallet/.env`).
Verification requests live `VERIFICATION_SESSION_TTL_SECONDS` (default **300 s**); E2E-EMP-06 may shorten it for the run (§6.6).

## 3. Test data (synthetic only)

Everyone is fictional (`backend/seed-data`, [README](../../../backend/seed-data/README.md)). **No real person's data is used.**

| What         | Value                                                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Holder       | `STC-00049` **Nuwan Pasindu Jayasinghe**, Branch Supervisor, Serendib Trading (seeded synthetic employee; not used by the demo data or the issuance cases). Spare: `STC-00029` Rashmi Chamodi Silva                            |
| Issuer staff | `officer@serendib-trading.example` (issue, offer), `admin@serendib-trading.example` (revoke, E2E-EMP-05)                                                                                                                       |
| Verifier     | Lanka Talent Bridge (Demo), `officer@lanka-talent-bridge.example` (`verifier_officer`); `admin@…` sees every session                                                                                                           |
| Unverified   | UniVault Demo Bank (`bank-a`), made unverified for E2E-EMP-07 only, with `org:unverify` / `org:verify` (no seed organisation is unverified; **never rename Lanka Talent Bridge**)                                              |
| Bank login   | `admin@bank-a.example` (`verifier_admin`; Employment verification is enabled for the bank)                                                                                                                                     |
| Password     | the seed password (`SEED_STAFF_PASSWORD` or the default); never in a screenshot                                                                                                                                                |
| Asked for    | `full_name`, `employee_id`, `designation`: all **required**; the employer (issuer) is always visible. Not asked: `nic_number`, `department`, `employment_type`, `date_of_joining`, `work_location`, `work_email`, `work_phone` |

## 4. Preconditions (every case unless it says otherwise)

1. Backend running on the LAN address (`cd backend; npm run dev`) after `npm run keys:init` and `npm run db:seed`; `/api/v1/health` = `ok`, keys `loaded`.
2. Verifier portal (`cd verifier-portal; npm run dev`, :5174) and issuer portal (:5173) running.
3. **Lanka Talent Bridge is verified** (Profile → "Verified by UniVault"); Employment verification is enabled (Templates).
4. Wallet set up (PIN; fingerprint on for A6 screenshots), holder keys initialised (Settings → Diagnostics → key self-test passes in dev builds).
5. **A fresh Employment credential** of `STC-00049` is in the wallet with status **Valid** (guide, "Issue a fresh credential"). After E2E-EMP-05 issue another one.
6. Phone and PC on the same Wi-Fi; the phone's clock automatic.

## 5. Entry and exit criteria, roles

**Entry:** preconditions met; the automated companion (§7) passes on the commit under test; backend, wallet and verifier-portal unit suites green on that commit.

**Exit:** every applicable case has a result (Pass, Fail with a Jira key, or Blocked with a reason); E2E-EMP-01 **passes**, including all four "only approved attributes" points; every Fail has a defect row in the report;
the evidence files of the guide exist; the session-summary block of each case that reached the backend is pasted into the report.

| Role                | Who                        | Does                                                                 |
| ------------------- | -------------------------- | -------------------------------------------------------------------- |
| Tester              | the developer              | runs the cases, captures evidence, fills the report                  |
| Holder (simulated)  | the tester, with the phone | wallet steps                                                         |
| Verifier staff      | the tester, in the browser | portal steps (`officer@lanka-talent-bridge.example`)                 |
| Issuer staff        | the tester, in the browser | issue, offer, revoke (`officer@` / `admin@serendib-trading.example`) |
| Reviewer / sign-off | the supervisor             | reviews the report on the Sunday review                              |

## 6. Test cases

Results: **Pass** exactly as expected · **Fail** anything else (open a bug, write its key) · **Blocked** could not be run (why) · **N/A** not applicable (why). Evidence names are the files of the
[guide](../../dev-log/evidence/s3-e2e-employment-guide.md) (`.png`, in `docs/dev-log/evidence/`). Each case that reached the backend: note the **reference** (8 characters, result page or History)
and paste `npm run evidence:session-summary -- <reference>` into the report (backend stopped).

### 6.1 E2E-EMP-01 Happy path (all nine activities)

- **Objective:** a holder proves their employment; Lanka Talent Bridge sees "Verification successful", five passed checks and **only** the three asked-for attributes, at all four points.
- **Preconditions:** §4 (fresh, valid credential; verifier verified).

| #   | Act. | Step                                                                                                                                       | Expected result                                                                                                                                                                                                                                                                                                           | Evidence                            |
| --- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 1   | A1   | Portal: sign in as `officer@lanka-talent-bridge.example`, **New verification**, choose **Employment verification**, **Start verification** | One template offered (Employment verification); the live screen opens with "Waiting for the holder…" and step 1 current                                                                                                                                                                                                   | `s3-e2e-emp-01-portal-start`        |
| 2   | A2   | Look at the live screen                                                                                                                    | A QR code, the countdown (about 5:00), New QR code / Cancel; the page names the template                                                                                                                                                                                                                                  | `s3-e2e-emp-01-qr`                  |
| 3   | A3   | Wallet: **Scan** tab, point at the QR code                                                                                                 | "Checking who is asking…", then the request screen; portal turns to "Opened on the holder's phone"                                                                                                                                                                                                                        | –                                   |
| 4   | A4   | Read the request screen                                                                                                                    | Identity card "Lanka Talent Bridge (Demo)" with **Verified by UniVault**; Purpose "Confirm your employment details" (set by UniVault); "Asks for: Employment credential"; Details requested: Full name, Employee ID, Designation (Required); "The organisation that issued the credential is always shown too"; Time left | `s3-e2e-emp-01-wallet-identity`     |
| 5   | A5   | Tap **Continue**                                                                                                                           | "Check what you share", "From your Employment credential, issued by Serendib Trading Company (Demo)"; **point 1 of 4: exactly Full name, Employee ID, Designation**, each Required with its value; nothing else (no NIC number, department, joining date…); "You're sharing 3 of 3 requested details"                     | `s3-e2e-emp-01-wallet-consent`      |
| 6   | A6   | Tap **Share**                                                                                                                              | Fingerprint sheet (or PIN pad) "Share 3 details with Lanka Talent Bridge (Demo)"                                                                                                                                                                                                                                          | `s3-e2e-emp-01-wallet-auth`         |
| 7   | A7   | Authenticate                                                                                                                               | "Sharing…", then **"Accepted by Lanka Talent Bridge (Demo)"**, "Only the details you saw were shared, and … accepted them", Done                                                                                                                                                                                          | `s3-e2e-emp-01-wallet-accepted`     |
| 8   | A8   | Portal live screen (no action)                                                                                                             | **"Verification successful"** (focus on the heading), QR gone, **View result**                                                                                                                                                                                                                                            | `s3-e2e-emp-01-portal-live-success` |
| 9   | A9   | **View result**                                                                                                                            | Heading **Accepted**, "Every check passed"; Checks: Issuer signature, Credential integrity, Holder binding, Revocation status, Request policy, **all five Passed**; status evidence "Valid … live"; issuer Serendib Trading Company (Demo), verified                                                                      | `s3-e2e-emp-01-result-checks`       |
| 10  | A9   | Scroll to **Shared details**                                                                                                               | **Point 3 of 4:** a table with **exactly three rows** Full name, Employee ID, Designation, with the values the credential holds; no "Not shared (optional)"; no other attribute; the deletion date (24 h)                                                                                                                 | `s3-e2e-emp-01-result-attributes`   |
| 11  | A9   | Browser DevTools → Network, reload the result page, open `…/verifier/sessions/<id>/result` → Response                                      | **Point 4 of 4:** `outcome: "accepted"`; five `checks` with `status: "passed"`; `disclosedClaims` has **only** `full_name`, `employee_id`, `designation`; `template` `employment-verification` v1                                                                                                                         | `s3-e2e-emp-01-result-api`          |
| 12  | –    | Wallet: **History** tab → the newest entry → open it                                                                                       | "Accepted by Lanka Talent Bridge (Demo)"; **point 2 of 4:** Details = Full name, Employee ID, Designation (names only, "Only the names of the details are kept here, never their values")                                                                                                                                 | `s3-e2e-emp-01-wallet-history`      |
| 13  | –    | Stop the backend; `npm run evidence:session-summary -- <reference>`; start it again                                                        | `verified` / accepted; five checks passed; status `active`; claim names = the three; events `session_created`, `request_retrieved`, `response_received`, `verified`, `result_viewed`; chain OK; **no value** in the output                                                                                                | `s3-e2e-emp-01-session-summary`     |

- **Actual result:** _(tester)_ · **Pass / Fail:** _(tester)_ · **Notes:** reference ________

### 6.2 E2E-EMP-02 Optional attribute left off: **not applicable**

`employment-verification` has one version, **v1, and all three claims are required** ([templates.md](../../verification/templates.md) §2.1). There is deliberately no v2: the Employment credential's
other claims are either banned from templates (`department`, `portrait`) or not needed to confirm an employment, and an optional claim v1 did not ask for would be asking for **more**, which needs a new
template id, not a version (templates.md §2.2.1, §4). The only template with an optional claim is `kyc-verification` v2 (`nationality`); its evidence is
[s3-rr-result-optional-not-shared.png](../../dev-log/evidence/s3-rr-result-optional-not-shared.png). **Result: N/A.** No `s3-e2e-emp-02-*` files.

### 6.3 E2E-EMP-03 Holder declines on the consent screen

- **Objective:** declining sends nothing; the portal shows the decline; no result exists.
- **Preconditions:** §4.

| #   | Step                                                                                | Expected result                                                                                                      | Evidence                        |
| --- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 1   | Portal: start an Employment verification (as 6.1 steps 1–2)                         | QR code, "Waiting for the holder…"                                                                                   | –                               |
| 2   | Wallet: scan, tap **Continue**                                                      | Consent with the three details                                                                                       | –                               |
| 3   | Go back to the request screen and tap **Decline** (Decline is on the review screen) | "Declined. Nothing was shared."; the wallet leaves the request; no authentication prompt                             | `s3-e2e-emp-03-declined-wallet` |
| 4   | Portal live screen                                                                  | **"The holder declined to share"**, "Nothing was shared…"; no View result; Active verifications lists it as Declined | `s3-e2e-emp-03-declined-portal` |
| 5   | Wallet History                                                                      | No "Shared with / Accepted by" entry for this request                                                                | –                               |
| 6   | Session summary (backend stopped)                                                   | `declined`, reason `access_denied`; no result; events `session_created`, `request_retrieved`, `declined`             | (paste in report)               |

- **Actual result:** · **Pass / Fail:** · **Notes:**

### 6.4 E2E-EMP-04 Authentication cancelled, then retried in the same session

- **Objective:** a cancelled authentication sends nothing and keeps the request; a second Share in the same session succeeds.
- **Preconditions:** §4; fingerprint on (or PIN only).

| #   | Step                                                                        | Expected result                                                                                                                       | Evidence                            |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 1   | Portal: start an Employment verification; wallet: scan, **Continue**        | Consent; portal "Opened on the holder's phone"                                                                                        | –                                   |
| 2   | **Share**, then **Cancel** the fingerprint sheet and **Cancel** the PIN pad | Back on the consent: "Not shared. You didn't confirm it's you, so nothing was sent."; the portal stays "Opened on the holder's phone" | `s3-e2e-emp-04-auth-cancel`         |
| 3   | Within the time left, **Share** again and authenticate                      | The prompt again (no shortcut); then "Accepted by Lanka Talent Bridge (Demo)"; portal "Verification successful"                       | `s3-e2e-emp-04-auth-retry-accepted` |
| 4   | Result page                                                                 | Accepted, five passed, the three attributes only                                                                                      | –                                   |
| 5   | Session summary                                                             | ONE `request_retrieved`, ONE `response_received`, `verified`; no `submission_refused`                                                 | (paste in report)                   |

- **Actual result:** · **Pass / Fail:** · **Notes:**

### 6.5 E2E-EMP-05 Credential revoked while the consent is open → the wallet blocks sharing

- **Objective:** a credential revoked by the employer while the holder is on the consent cannot be shared (sprint-3.md Issue 6, Decision 034 live channel).
- **Preconditions:** §4; the wallet online and unlocked (the live channel connects only then); this is the holder's only Employment credential.

| #   | Step                                                                                                               | Expected result                                                                                                                                                                                                                                             | Evidence                        |
| --- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 1   | Portal: start an Employment verification; wallet: scan, **Continue**; stay on the consent                          | Consent with the credential                                                                                                                                                                                                                                 | –                               |
| 2   | Issuer portal as `admin@serendib-trading.example`: the holder's credential → **Revoke**, reason "Employment ended" | Revoked badge in the issuer portal                                                                                                                                                                                                                          | –                               |
| 3   | Watch the wallet (a few seconds)                                                                                   | A toast that the Employment credential was revoked; the consent shows "This credential is no longer valid. Choose another." or, with no other credential, "Your matching credential is no longer valid, so it can't be used."; **Share disabled**; no crash | `s3-e2e-emp-05-revoked-blocked` |
| 4   | If Share was tapped just before the change: authenticate                                                           | Nothing is sent ("no longer valid" notice); the portal does **not** show a response                                                                                                                                                                         | –                               |
| 5   | **Decline** (or wait for the request to expire)                                                                    | Portal "The holder declined to share" (or "This request expired"); **no** result; History has no share entry                                                                                                                                                | –                               |
| 6   | **Issue a new credential** for the holder (guide) before the next case                                             | The wallet holds a new Valid Employment credential; the revoked one shows Revoked                                                                                                                                                                           | –                               |

- **Actual result:** · **Pass / Fail:** · **Notes:** If the wallet still shares (no live update), the backend must reject it with `credential_revoked` (portal "Verification failed"); record that as a **Fail** of this case: the wallet should have blocked it.

### 6.6 E2E-EMP-06 Request expires before scanning

- **Objective:** an expired request is refused by the wallet and shown as expired by the portal.
- **Preconditions:** §4. To avoid a 5-minute wait, set `VERIFICATION_SESSION_TTL_SECONDS=60` in `backend/.env` and restart for this case only (remove it afterwards).

| #   | Step                                                                                      | Expected result                                                                                                                                         | Evidence                       |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 1   | Portal: start an Employment verification; **do not scan**                                 | Countdown from the lifetime                                                                                                                             | –                              |
| 2   | Wait until the countdown ends                                                             | Live screen **"This request expired"**, "Nobody answered in time…"; QR code gone; history Result Expired                                                | `s3-e2e-emp-06-expired-portal` |
| 3   | Wallet: scan the old QR code (photograph it before step 2, or keep it on a second screen) | **"This request is no longer available"**, "It has expired, was cancelled or was already used. Ask the organisation for a new QR code."; nothing shared | `s3-e2e-emp-06-expired-wallet` |
| 4   | Session summary                                                                           | `expired`; no `request_retrieved`; events `session_created`, `expired`                                                                                  | (paste in report)              |

- **Variant (also expected):** a request opened in the wallet and left until "Time left" ends shows "This request has expired. Ask the organisation for a new QR code." and sends nothing.
- **Actual result:** · **Pass / Fail:** · **Notes:**

### 6.7 E2E-EMP-07 Unverified verifier → warning shown

- **Objective:** the wallet warns when the verifier's identity is not verified by UniVault; it never shows the badge.
- **Preconditions:** §4, with UniVault Demo Bank made **unverified**: stop the backend, `cd backend; npm run org:unverify -- bank-a --by e2e-test`, start it again. **Lanka Talent Bridge stays verified and keeps its name.**

| #   | Step                                                                                              | Expected result                                                                                                                                                              | Evidence                           |
| --- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1   | Verifier portal as `admin@bank-a.example`: New verification → **Employment verification** → Start | QR code (an unverified organisation may still ask)                                                                                                                           | –                                  |
| 2   | Wallet: scan                                                                                      | Identity card "UniVault Demo Bank" with the amber **"This organisation hasn't been verified by UniVault"**, **no** "Verified by UniVault" badge; purpose and claims as usual | `s3-e2e-emp-07-unverified-warning` |
| 3   | **Decline**                                                                                       | "Declined. Nothing was shared."; portal "The holder declined to share"                                                                                                       | –                                  |
| 4   | Restore: stop the backend, `npm run org:verify -- bank-a --by e2e-test`, start it                 | The bank's profile shows Verified again                                                                                                                                      | –                                  |

- **Actual result:** · **Pass / Fail:** · **Notes:**

## 7. Automated companion (no phone)

`verifier-portal/e2e/employment-verification.spec.ts` (Playwright, Chromium, the real backend on a throwaway database, the real portal). A **programmatic wallet** replaces the phone:
`scripts/evidence/wallet-client.mjs` receives a new Employment credential of Serendib Trading through the real OpenID4VCI endpoints (synthetic seed employee `STC-00001`'s claims with a generated employee id, a
generated holder key); `scripts/evidence/verifier-wallet.mjs` reads the request named by the QR code **on screen** (screenshot decoded with jsQR), checks the signed request object as the wallet does (platform
attestation and signature, verifier key, `client_id`, `response_uri`, response type and mode, nonce, state, `iat`, `exp`), then answers with ONE crypto-core `createPresentation()` or declines.

| Test           | Covers (manual case) | Asserts                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E2E-EMP-01 …` | A1–A9 of E2E-EMP-01  | QR on screen = the create response; request checks pass; `univault_purpose` = employment v1; asked claims = the three (point 1); presentation discloses exactly them; holder told `accepted`; "Verification successful"; result page Accepted, 5 × Passed, table of exactly 3 rows with the issued values, no other label (point 3); result API: 5 passed checks, `disclosedClaims` keys = the three (point 4), status `active` |
| `E2E-EMP-03 …` | E2E-EMP-03           | Decline answered `{}`; "The holder declined to share" (focused); no View result; result API 409; the request_uri is gone (404)                                                                                                                                                                                                                                                                                                  |
| `E2E-EMP-06 …` | E2E-EMP-06           | Nobody scans; the live screen turns to "This request expired" by itself; a wallet that scans then gets 404                                                                                                                                                                                                                                                                                                                      |

Not automated (need the phone's UI): point 2 of 4 (wallet History), A6 (authentication), E2E-EMP-04, -05, -07. Their logic is covered by wallet unit tests (`verification-request-ui.test.tsx`,
`share.test.ts`, `share-auth.test.tsx`, `verifier-identity` tests).

**Short lifetime in test config only:** `verifier-portal/playwright.config.ts` sets `E2E_VERIFICATION_SESSION_TTL_SECONDS=30`, which `portal-core/e2e/start-backend.mjs` passes to the throwaway backend as
`VERIFICATION_SESSION_TTL_SECONDS`. The issuer portal's e2e and every real configuration keep the default (300 s).

Run (PowerShell): `cd verifier-portal; npm run test:e2e -- e2e/employment-verification.spec.ts` (about 1.5 minutes: E2E-EMP-06 waits 30 s), or all specs with `npm run test:e2e`.

## 8. Step 0 findings (7 Dec 2026)

- **Template:** `employment-verification` has only v1; `full_name`, `employee_id`, `designation` all required; the issuer is always visible; no optional claim → E2E-EMP-02 not applicable.
- **Seed:** issuer Serendib Trading (`employer-a`, `officer@` / `admin@serendib-trading.example`); verifier Lanka Talent Bridge (`agency-a`, verified, Employment only). **No unverified seed
  organisation**: E2E-EMP-07 makes UniVault Demo Bank unverified for the case with the existing CLI.
- **Existing e2e coverage:** `verifier-portal/e2e/verify.spec.ts` (age template: QR on screen, request fetched, new QR code, cancel, a wallet's decline), `history.spec.ts` (seeded sessions, result page of
  seeded results without claims). Backend HTTP flows (`verification-world.ts`, `security-presentation-http.test.ts`) check presentations end to end without the portal. **Missing:** an e2e run where a
  presentation reaches the portal and its result page with real claims; an Employment-specific plan, cases, report and evidence script; a way to summarise one session for the report.
- **Session lifetime:** one global setting; made short only for the verifier portal's e2e run.
