# Evidence guide: end-to-end Employment credential verification (E2E-EMP-01 to -07, 7 Dec 2026)

A step-by-step script for the tester with a real Android phone. The cases, expected results and entry/exit criteria are in
[employment-e2e-test-plan.md](../../testing/e2e/employment-e2e-test-plan.md); record results in
[employment-e2e-test-report.md](../../testing/e2e/employment-e2e-test-report.md). Save every screenshot **in this folder** under the exact name given (`.png`). Commands are for **PowerShell**
from the repository root unless a `cd` is shown.

**Privacy:** only synthetic seed people (holder `STC-00049` Nuwan Pasindu Jayasinghe). Never show a password, the wallet PIN, a `.env` file or a terminal with a token. A QR code may be visible: it has
expired by the time the picture is published.

## Before you start

1. Backend on the LAN address: `backend/.env` has `PUBLIC_BASE_URL=http://<LAN IP>:4000` and the passphrase; `cd backend; npm run keys:init; npm run db:seed; npm run dev`.
2. `cd verifier-portal; npm run dev` (http://localhost:5174) and `cd issuer-portal; npm run dev` (http://localhost:5173), each in its own terminal.
3. Wallet: `wallet/.env` with `EXPO_PUBLIC_API_BASE_URL=http://<LAN IP>:4000/api/v1`; `cd wallet; npx expo start -c`; open it in Expo Go. Wallet set up with a PIN; Settings → Security → "Unlock with
   fingerprint" on (for the fingerprint screenshots).
4. Verifier portal as `admin@lanka-talent-bridge.example`: Profile shows **Verified by UniVault**; Templates shows Employment verification **enabled**.
5. Fill the environment table of the report (commit, PC, LAN IP, phone model, Android, Expo Go, wallet build info).

### Issue a fresh Employment credential (before E2E-EMP-01, and again after E2E-EMP-05)

1. Issuer portal as `officer@serendib-trading.example` → **Credentials** → search `STC-00049`.
   - If the holder already has a **Valid** or **Awaiting wallet** credential: open it and **Reissue** (any reason; an expired one: **Renew**), or ask `admin@serendib-trading.example` to **Revoke** it. One
     active credential per holder and type (409 otherwise).
2. **Issue to Nuwan Pasindu Jayasinghe** → Next through the preview → tick the confirmation → **Issue credential** → **Create wallet offer**.
3. Wallet → **Scan** → scan the offer → Continue → Accept → PIN / fingerprint → "Credential received". Credentials tab: the Employment credential from Serendib Trading Company (Demo), **Valid**.
4. (Only if `STC-00049` cannot be used: use `STC-00029` Rashmi Chamodi Silva and note it in the report.)

### Session summary (after a case that reached the backend)

The result page and History show an 8-character **Reference**. Stop the backend (`Ctrl+C`; PGlite is single-process), then:

```powershell
npm run evidence:session-summary -- <reference>
```

It prints a Markdown block (names, codes and times only: never values, tokens, nonces or keys). Paste it into the report under the case, screenshot the terminal where asked, and start the backend again.
It refuses to run while the backend answers on port 4000.

## E2E-EMP-01 Happy path

| #   | File name                               | What to do                                                                                                           | What must be visible                                                                                                                                                                             |
| --- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `s3-e2e-emp-01-portal-start.png`        | Verifier portal as `officer@lanka-talent-bridge.example` → **New verification** → choose **Employment verification** | The template card selected (its claims Full name, Employee ID, Designation) and **Start verification**                                                                                           |
| 2   | `s3-e2e-emp-01-qr.png`                  | **Start verification**                                                                                               | The live screen: QR code, "Waiting for the holder…", countdown, step 1 of the stepper                                                                                                            |
| 3   | `s3-e2e-emp-01-wallet-identity.png`     | Wallet → **Scan** → the QR code; wait for the request screen                                                         | "Lanka Talent Bridge (Demo)" with **Verified by UniVault**, Purpose "Confirm your employment details", "Asks for: Employment credential", the three details (Required), Time left                |
| 4   | `s3-e2e-emp-01-wallet-consent.png`      | Tap **Continue**                                                                                                     | "Check what you share", "From your Employment credential, issued by Serendib Trading Company (Demo)", **exactly** Full name, Employee ID, Designation, "You're sharing 3 of 3 requested details" |
| 5   | `s3-e2e-emp-01-wallet-auth.png`         | Tap **Share**                                                                                                        | The fingerprint sheet "Share 3 details with Lanka Talent Bridge (Demo)" over the consent                                                                                                         |
| 6   | `s3-e2e-emp-01-wallet-accepted.png`     | Touch the sensor                                                                                                     | "Accepted by Lanka Talent Bridge (Demo)", "Only the details you saw were shared, and … accepted them", Done                                                                                      |
| 7   | `s3-e2e-emp-01-portal-live-success.png` | Look at the portal (no click)                                                                                        | **"Verification successful"**, the stepper complete, **View result**                                                                                                                             |
| 8   | `s3-e2e-emp-01-result-checks.png`       | **View result**                                                                                                      | **Accepted**, the reference, the five checks all **Passed**, the status evidence, issuer Serendib Trading Company (Demo)                                                                         |
| 9   | `s3-e2e-emp-01-result-attributes.png`   | Scroll to **Shared details**                                                                                         | Three rows only: Full name, Employee ID, Designation with values; the deletion date                                                                                                              |
| 10  | `s3-e2e-emp-01-result-api.png`          | `F12` → Network → reload → the `result` request → **Response** (or Preview)                                          | `"outcome": "accepted"`, `checks` (five, `passed`), `disclosedClaims` with **only** `full_name`, `employee_id`, `designation`. Crop the Headers tab out (it holds the staff token)               |
| 11  | `s3-e2e-emp-01-wallet-history.png`      | Wallet → Done → **History** → the newest entry → open it                                                             | "Accepted by Lanka Talent Bridge (Demo)", Details: Full name, Employee ID, Designation, "Only the names of the details are kept here, never their values"                                        |
| 12  | `s3-e2e-emp-01-session-summary.png`     | Note the reference; stop the backend; `npm run evidence:session-summary -- <reference>`                              | The block: `verified` (accepted), five checks passed, status `active`, the three claim names, timings, five event types, "OK" for `org:agency-a`; paste it into the report                       |

## E2E-EMP-02 Optional attribute left off

**Not applicable:** the Employment template has no optional claim (plan §6.2). No screenshots.

## E2E-EMP-03 Holder declines

| #   | File name                           | What to do                                                                 | What must be visible                                                      |
| --- | ----------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1   | `s3-e2e-emp-03-declined-wallet.png` | Start a new Employment verification; scan; **Continue**; Back; **Decline** | "Declined. Nothing was shared."                                           |
| 2   | `s3-e2e-emp-03-declined-portal.png` | Look at the portal                                                         | **"The holder declined to share"**, "Nothing was shared…", no View result |

Then: session summary (`declined`, `access_denied`), pasted into the report.

## E2E-EMP-04 Authentication cancelled, then retried

| #   | File name                               | What to do                                                                                            | What must be visible                                                                                                                                                             |
| --- | --------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-emp-04-auth-cancel.png`         | New verification; scan; Continue; **Share**; **Cancel** the fingerprint sheet; **Cancel** the PIN pad | Back on the consent with "Not shared. You didn't confirm it's you, so nothing was sent."; portal still "Opened on the holder's phone" (a second photo or a split screen is fine) |
| 2   | `s3-e2e-emp-04-auth-retry-accepted.png` | **Share** again within the time left; authenticate                                                    | "Accepted by Lanka Talent Bridge (Demo)" (and the portal's "Verification successful")                                                                                            |

Then: session summary (one `request_retrieved`, one `response_received`, `verified`).

## E2E-EMP-05 Credential revoked while the consent is open

| #   | File name                           | What to do                                                                                                                                                                                        | What must be visible                                                                                                                                                          |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-emp-05-revoked-blocked.png` | New verification; scan; Continue; **stay on the consent**. Issuer portal as `admin@serendib-trading.example`: the credential of `STC-00049` → **Revoke** → "Employment ended". Wait a few seconds | The wallet's revoked toast and "This credential is no longer valid. Choose another." (or "Your matching credential is no longer valid, so it can't be used."); Share disabled |

Then **Decline** (portal: declined), and **issue a fresh credential** (above) before E2E-EMP-06. If the wallet shares anyway, the portal shows "Verification failed" (`credential_revoked`): record a **Fail**.

## E2E-EMP-06 Request expires before scanning

Optional, to avoid waiting 5 minutes: add `VERIFICATION_SESSION_TTL_SECONDS=60` to `backend/.env`, restart the backend; **remove it after this case** and restart again.

| #   | File name                          | What to do                                                                                                                       | What must be visible                                                                                                                |
| --- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-emp-06-expired-portal.png` | New verification; take a photo of the QR code with another device (or keep the full-screen QR open elsewhere); do NOT scan; wait | **"This request expired"**, "Nobody answered in time…", no QR code                                                                  |
| 2   | `s3-e2e-emp-06-expired-wallet.png` | Wallet → Scan → the photographed QR code                                                                                         | "This request is no longer available", "It has expired, was cancelled or was already used. Ask the organisation for a new QR code." |

## E2E-EMP-07 Unverified verifier

Stop the backend; `cd backend; npm run org:unverify -- bank-a --by e2e-test`; start it. **Do not rename or unverify Lanka Talent Bridge.**

| #   | File name                              | What to do                                                                                                        | What must be visible                                                                                                          |
| --- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-emp-07-unverified-warning.png` | Verifier portal as `admin@bank-a.example` → New verification → **Employment verification** → Start; wallet → scan | "UniVault Demo Bank" with the amber "This organisation hasn't been verified by UniVault", **no** "Verified by UniVault" badge |

Then **Decline**, stop the backend, `npm run org:verify -- bank-a --by e2e-test`, start it again.

## Automated companion

| #   | File name                 | What to do                                                                                                                                               | What must be visible                                                                  |
| --- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-emp-auto-run.png` | Stop `npm run dev` of the portal if it uses 5181 (it does not by default); `cd verifier-portal; npm run test:e2e -- e2e/employment-verification.spec.ts` | Three tests `E2E-EMP-01 …`, `E2E-EMP-03 …`, `E2E-EMP-06 …`, each `ok`, and "3 passed" |

## Notes

- The automated run needs no phone and no `.env`: it starts its own backend (port 4101, throwaway database, random password and keys) and portal (5181).
- Expo Go allows screenshots (release builds block them); take every wallet screenshot in Expo Go.
- After the run: `backend/.env` without `VERIFICATION_SESSION_TTL_SECONDS`, UniVault Demo Bank verified again.
