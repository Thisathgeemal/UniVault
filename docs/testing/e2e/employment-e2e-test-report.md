# End-to-end test report: Employment credential verification

Plan and cases: [employment-e2e-test-plan.md](employment-e2e-test-plan.md) · Tester script and file names: [s3-e2e-employment-guide.md](../../dev-log/evidence/s3-e2e-employment-guide.md) ·
Bugs: [jira-bug-template.md](../jira-bug-template.md). Evidence images are in [docs/dev-log/evidence/](../../dev-log/evidence/) (links below open once the files exist).

## 1. Header

| Field                                                      | Value                          |
| ---------------------------------------------------------- | ------------------------------ |
| Date (manual run)                                          |                                |
| Tester                                                     |                                |
| Build / commit (`git rev-parse --short HEAD`; tree clean?) |                                |
| PC (model, Windows version)                                |                                |
| PC's LAN address (`PUBLIC_BASE_URL`)                       | `http://192.168.___.___:4000`  |
| Phone model                                                |                                |
| Android version                                            |                                |
| Expo Go version                                            |                                |
| Wallet build info (Settings → About)                       |                                |
| Portal browser and version                                 |                                |
| `VERIFICATION_SESSION_TTL_SECONDS` during E2E-EMP-06       | 300 (default) / 60 (shortened) |

## 2. Results

| ID         | Manual result | Automated companion                  | Evidence files                                                   | Notes                                                         |
| ---------- | ------------- | ------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------- |
| E2E-EMP-01 |               | **Passed** (7 Dec 2026, §3)          | `s3-e2e-emp-01-*` (12 files)                                     | Reference:                                                    |
| E2E-EMP-02 | **N/A**       | –                                    | none                                                             | No optional claim in `employment-verification` v1 (plan §6.2) |
| E2E-EMP-03 |               | **Passed** (7 Dec 2026, §3)          | `s3-e2e-emp-03-declined-wallet`, `s3-e2e-emp-03-declined-portal` | Reference:                                                    |
| E2E-EMP-04 |               | – (needs the phone's authentication) | `s3-e2e-emp-04-auth-cancel`, `s3-e2e-emp-04-auth-retry-accepted` | Reference:                                                    |
| E2E-EMP-05 |               | – (needs the live wallet UI)         | `s3-e2e-emp-05-revoked-blocked`                                  | Reference:                                                    |
| E2E-EMP-06 |               | **Passed** (7 Dec 2026, §3)          | `s3-e2e-emp-06-expired-wallet`, `s3-e2e-emp-06-expired-portal`   | Reference:                                                    |
| E2E-EMP-07 |               | – (needs the wallet's identity card) | `s3-e2e-emp-07-unverified-warning`                               | Reference:                                                    |
| Automated  | –             | 3 / 3 passed                         | `s3-e2e-emp-auto-run`                                            | §3                                                            |

## 3. Automated companion: actual run

`verifier-portal/e2e/employment-verification.spec.ts`, run with every verifier-portal e2e spec (`cd verifier-portal; npm run test:e2e`), Windows 11, PowerShell, Chromium (Playwright 1.65.1), throwaway
backend on port 4101 with `VERIFICATION_SESSION_TTL_SECONDS=30`, portal on 5181. Commit: the working tree on top of `dc1ac55` (UN-78), not yet committed.

| Test                                                                                                                                                   | Result     | Time   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ------ |
| E2E-EMP-01 happy path: portal → QR → wallet checks the request → presentation (required claims only) → "Verification successful" → result page and API | **passed** | 7.8 s  |
| E2E-EMP-03 the holder declines: nothing is shared, the portal shows "The holder declined to share", no result                                          | **passed** | 6.6 s  |
| E2E-EMP-06 the request expires before it is scanned: the wallet gets nothing, the portal shows "This request expired"                                  | **passed** | 33.5 s |

Whole verifier-portal e2e suite in the same run: see §3.1. The spec alone (`npm run test:e2e -- e2e/employment-verification.spec.ts`) also passed earlier the same day (3 / 3, 1.3 min). Evidence: ![automated run](../../dev-log/evidence/s3-e2e-emp-auto-run.png)

### 3.1 Whole suite

17 passed in 2.0 min (7 Dec 2026). The first full run had one failure caused by the new spec: `history.spec.ts` opened the NEWEST accepted session, which was now the fresh one from E2E-EMP-01 (its claims still kept), not a seeded one (claims deleted). The history test now opens the oldest accepted row on the page (a seeded one); no product change.

| Spec                              | Tests | Result                                                 |
| --------------------------------- | ----- | ------------------------------------------------------ |
| `employment-verification.spec.ts` | 3     | 3 passed                                               |
| the other five specs              | 14    | 14 passed (history, login, profile, templates, verify) |

## 4. Cases

For each step: **Expected** is the plan's; write the **Actual** and **Pass** (✓ / ✗). Paste the `npm run evidence:session-summary -- <reference>` block where shown (backend stopped).

### 4.1 E2E-EMP-01 Happy path

| #   | Step (activity)                    | Expected (short)                                                                                   | Actual | Pass | Evidence                                                          |
| --- | ---------------------------------- | -------------------------------------------------------------------------------------------------- | ------ | ---- | ----------------------------------------------------------------- |
| 1   | Start Employment verification (A1) | One template; live screen "Waiting for the holder…"                                                |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-portal-start.png)        |
| 2   | QR code (A2)                       | QR, countdown, New QR code / Cancel                                                                |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-qr.png)                  |
| 3   | Scan (A3)                          | Request screen; portal "Opened on the holder's phone"                                              |        |      | –                                                                 |
| 4   | Identity and purpose (A4)          | Lanka Talent Bridge (Demo), Verified by UniVault, "Confirm your employment details", three details |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-wallet-identity.png)     |
| 5   | Consent (A5), **point 1 of 4**     | Exactly Full name, Employee ID, Designation; 3 of 3                                                |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-wallet-consent.png)      |
| 6   | Authentication (A6)                | "Share 3 details with Lanka Talent Bridge (Demo)"                                                  |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-wallet-auth.png)         |
| 7   | Presentation sent (A7)             | "Accepted by Lanka Talent Bridge (Demo)"                                                           |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-wallet-accepted.png)     |
| 8   | Verification (A8), live screen     | "Verification successful", View result                                                             |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-portal-live-success.png) |
| 9   | Result page checks (A9)            | Accepted, five Passed, status Valid / live                                                         |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-result-checks.png)       |
| 10  | Attributes table, **point 3 of 4** | Exactly three rows                                                                                 |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-result-attributes.png)   |
| 11  | Result API, **point 4 of 4**       | `disclosedClaims` = `full_name`, `employee_id`, `designation` only                                 |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-result-api.png)          |
| 12  | Wallet History, **point 2 of 4**   | Accepted entry; Details = the three names                                                          |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-wallet-history.png)      |
| 13  | Session summary                    | verified, five passed, three names, chain OK, no values                                            |        |      | ![](../../dev-log/evidence/s3-e2e-emp-01-session-summary.png)     |

**Only approved attributes shared:** consent ☐ · History ☐ · result table ☐ · result API ☐ (all four must be ticked for a Pass).

Session summary:

```markdown
(paste npm run evidence:session-summary -- <reference> here)
```

### 4.2 E2E-EMP-02 Optional attribute left off

**N/A.** `employment-verification` v1 has no optional claim and there is no v2 (templates.md §2.1, §2.2.1). Nothing to run.

### 4.3 E2E-EMP-03 Holder declines

| #   | Step                  | Expected (short)                               | Actual | Pass | Evidence                                                      |
| --- | --------------------- | ---------------------------------------------- | ------ | ---- | ------------------------------------------------------------- |
| 1–2 | Start, scan, Continue | Consent                                        |        |      | –                                                             |
| 3   | Decline               | "Declined. Nothing was shared."                |        |      | ![](../../dev-log/evidence/s3-e2e-emp-03-declined-wallet.png) |
| 4   | Portal                | "The holder declined to share", no View result |        |      | ![](../../dev-log/evidence/s3-e2e-emp-03-declined-portal.png) |
| 5   | Wallet History        | No share entry                                 |        |      | –                                                             |
| 6   | Session summary       | declined, `access_denied`, no result           |        |      | (below)                                                       |

```markdown
(paste the session summary here)
```

### 4.4 E2E-EMP-04 Authentication cancelled, then retried

| #   | Step                       | Expected (short)                                                | Actual | Pass | Evidence                                                          |
| --- | -------------------------- | --------------------------------------------------------------- | ------ | ---- | ----------------------------------------------------------------- |
| 1   | Start, scan, Continue      | Consent; portal Opened                                          |        |      | –                                                                 |
| 2   | Share, cancel both prompts | "Not shared. You didn't confirm it's you…"; portal still Opened |        |      | ![](../../dev-log/evidence/s3-e2e-emp-04-auth-cancel.png)         |
| 3   | Share again, authenticate  | Prompt again; Accepted; portal "Verification successful"        |        |      | ![](../../dev-log/evidence/s3-e2e-emp-04-auth-retry-accepted.png) |
| 4   | Result page                | Accepted, five passed, three attributes                         |        |      | –                                                                 |
| 5   | Session summary            | one fetch, one response, verified                               |        |      | (below)                                                           |

```markdown
(paste the session summary here)
```

### 4.5 E2E-EMP-05 Credential revoked while the consent is open

| #   | Step                        | Expected (short)                                   | Actual | Pass | Evidence                                                      |
| --- | --------------------------- | -------------------------------------------------- | ------ | ---- | ------------------------------------------------------------- |
| 1   | Start, scan, Continue; stay | Consent                                            |        |      | –                                                             |
| 2   | Revoke in the issuer portal | Revoked                                            |        |      | –                                                             |
| 3   | Wallet                      | Toast; "no longer valid"; Share disabled; no crash |        |      | ![](../../dev-log/evidence/s3-e2e-emp-05-revoked-blocked.png) |
| 4   | (Share tapped just before)  | Nothing sent; no response at the portal            |        |      | –                                                             |
| 5   | Decline / expire            | Portal declined or expired; no result              |        |      | –                                                             |
| 6   | New credential issued       | New Valid Employment credential in the wallet      |        |      | –                                                             |

```markdown
(paste the session summary here)
```

### 4.6 E2E-EMP-06 Request expires before scanning

| #   | Step                 | Expected (short)                                      | Actual | Pass | Evidence                                                     |
| --- | -------------------- | ----------------------------------------------------- | ------ | ---- | ------------------------------------------------------------ |
| 1   | Start; do not scan   | Countdown                                             |        |      | –                                                            |
| 2   | Wait                 | "This request expired"; no QR code                    |        |      | ![](../../dev-log/evidence/s3-e2e-emp-06-expired-portal.png) |
| 3   | Scan the old QR code | "This request is no longer available"; nothing shared |        |      | ![](../../dev-log/evidence/s3-e2e-emp-06-expired-wallet.png) |
| 4   | Session summary      | expired; no `request_retrieved`                       |        |      | (below)                                                      |

```markdown
(paste the session summary here)
```

### 4.7 E2E-EMP-07 Unverified verifier

| #   | Step                                   | Expected (short)                                               | Actual | Pass | Evidence                                                         |
| --- | -------------------------------------- | -------------------------------------------------------------- | ------ | ---- | ---------------------------------------------------------------- |
| 0   | `org:unverify -- bank-a`               | Bank unverified; Lanka Talent Bridge unchanged                 |        |      | –                                                                |
| 1   | Bank starts an Employment verification | QR code                                                        |        |      | –                                                                |
| 2   | Scan                                   | "This organisation hasn't been verified by UniVault", no badge |        |      | ![](../../dev-log/evidence/s3-e2e-emp-07-unverified-warning.png) |
| 3   | Decline                                | Declined in wallet and portal                                  |        |      | –                                                                |
| 4   | `org:verify -- bank-a`                 | Verified again                                                 |        |      | –                                                                |

```markdown
(paste the session summary here)
```

## 5. Defects

| ID (Jira) | Case | Description | Severity (blocker / major / minor / trivial) | Status | Sprint log issue                                                |
| --------- | ---- | ----------- | -------------------------------------------- | ------ | --------------------------------------------------------------- |
|           |      |             |                                              |        | [sprint-3.md](../../dev-log/sprint-3.md#issues-and-resolutions) |

## 6. Summary and sign-off

| Item                                  | Value   |
| ------------------------------------- | ------- |
| Cases passed / failed / blocked / N/A | / / / 1 |
| Exit criteria met (plan §5)?          |         |
| Open defects                          |         |
| Summary (what worked, what did not)   |         |
| Tester (name, date)                   |         |
| Reviewed by (supervisor, date)        |         |
