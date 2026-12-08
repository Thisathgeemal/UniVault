# Evidence guide: end-to-end KYC and age verification (E2E-KYC-01 to -06, E2E-AGE-01 to -03, 8 Dec 2026)

A step-by-step script for the tester with a real Android phone. The cases, expected results and entry/exit criteria are in
[kyc-age-e2e-test-plan.md](../../testing/e2e/kyc-age-e2e-test-plan.md); record results in [kyc-age-e2e-test-report.md](../../testing/e2e/kyc-age-e2e-test-report.md). Save every screenshot **in this folder**
under the exact name given (`.png`). Commands are for **PowerShell** from the repository root unless a `cd` is shown.

**Privacy:** only synthetic seed customers (adult `KYC-REC-0004` Chamara Wijesinghe, minor `KYC-REC-0011` Lahiru Chathura Wickramaratne). Never show a password, the wallet PIN, a `.env` file or a terminal
with a token; crop the DevTools Headers tab (it holds the staff token). A QR code may be visible: it has expired by the time the picture is published.

## Before you start

1. Backend on the LAN address: `backend/.env` has `PUBLIC_BASE_URL=http://<LAN IP>:4000` and the passphrase; `cd backend; npm run keys:init; npm run db:seed; npm run dev`.
2. `cd issuer-portal; npm run dev` (http://localhost:5173) and `cd verifier-portal; npm run dev` (http://localhost:5174), each in its own terminal.
3. Wallet: `wallet/.env` with `EXPO_PUBLIC_API_BASE_URL=http://<LAN IP>:4000/api/v1`; `cd wallet; npx expo start -c`; open it in Expo Go. Wallet set up with a PIN; fingerprint on.
4. Verifier portal, check both verifiers (after the Employment run's E2E-EMP-07 the bank must be **verified again**: `cd backend; npm run org:verify -- bank-a --by e2e-test` with the backend stopped, if needed):
   - `admin@bank-a.example` → Profile **Verified by UniVault**; Templates: **KYC verification** enabled (five Required, Nationality Optional).
   - `admin@ceylon-mobile.example` → Profile **Verified by UniVault**; Templates: **Age verification (18+)** enabled.
5. Fill the environment table of the report, and the two dates of birth with the ages on the run date (plan §3).

### Which account for which portal

| Portal                  | Account                           | Used for                                               |
| ----------------------- | --------------------------------- | ------------------------------------------------------ |
| Issuer portal (:5173)   | `officer@bank-a.example`          | issue KYC credentials and wallet offers                |
| Issuer portal (:5173)   | `admin@bank-a.example`            | revoke an old credential of the holder, only if needed |
| Verifier portal (:5174) | `verifier-officer@bank-a.example` | KYC verification (E2E-KYC-02 to -06)                   |
| Verifier portal (:5174) | `officer@ceylon-mobile.example`   | Age verification (E2E-AGE-01 to -03)                   |
| Verifier portal (:5174) | `admin@…` of either               | Profile / Templates checks above; sees every session   |

Password: the seed password (never in a screenshot).

### Order of the run

The wallet's content matters, so run in this order: **E2E-AGE-03** (no KYC credential yet) → issue the **adult** credential (**E2E-KYC-01**) → **E2E-KYC-02, -03, -05, -06**, **E2E-AGE-01** → remove the adult
credential → issue the **minor's** credential → **E2E-AGE-02**.

### Issue the adult's KYC credential (E2E-KYC-01)

1. Issuer portal as `officer@bank-a.example` → **Credentials** → search `KYC-REC-0004`.
   - If Chamara Wijesinghe already has a **Valid** or **Awaiting wallet** KYC credential: **Reissue** it (an expired one: **Renew**), or ask `admin@bank-a.example` to **Revoke** it (one active credential per
     holder and type).
2. **Issue** to Chamara Wijesinghe → step 2 (Valid until about 2 years ahead, no cap) → step 3 card (**Over 18: Yes**, "Calculated by UniVault") → tick the confirmation → **Issue credential** → **Create wallet offer**.
3. Wallet → **Scan** → the offer → Continue → Accept → fingerprint / PIN → "Credential received".

### Issue the minor's KYC credential (before E2E-AGE-02)

1. Wallet → Credentials → the adult's KYC credential → **Remove credential** → confirm → authenticate (so the age request matches only the minor's).
2. Issuer portal as `officer@bank-a.example` → Credentials → `KYC-REC-0011` Lahiru Chathura Wickramaratne (born 2010-08-21) → **Issue**. Step 2: Valid until **21 Aug 2028** and "Limited to the holder's 18th
   birthday. It can then be reissued with “Over 18: Yes”."; step 3: **Over 18: No**. The portal does not refuse a minor (no minimum age). Issue → Create wallet offer → receive it in the wallet as above.
3. (Only if `KYC-REC-0011` cannot be used: `KYC-REC-0012` Nuwan Herath, born 2009-10-12, ends 12 Oct 2027; note it in the report.)

### Session summary (after a case that reached the backend)

The result page and History show an 8-character **Reference**. Stop the backend (`Ctrl+C`; PGlite is single-process), then:

```powershell
npm run evidence:session-summary -- <reference>
```

It prints a Markdown block (names, codes and times only: never values, tokens, nonces or keys). For a KYC v2 session it says which optional claim was **not shared (optional)**; for a rejected age session it names
the **value rule** (`age_over_18` must be `true` → `claim_value_not_accepted`), never the value. Paste it into the report under the case, screenshot the terminal where asked, and start the backend again.

## E2E-AGE-03 Wallet with no KYC credential (run first)

The wallet holds no KYC credential (only the Employment credential of the Employment run, or nothing).

| #   | File name                    | What to do                                                                                                                | What must be visible                                                                                                                                                                               |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-age-03-no-match.png` | Verifier portal as `officer@ceylon-mobile.example` → New verification → **Age verification (18+)** → Start; wallet → Scan | "Ceylon Mobile House (Demo)", Verified by UniVault, Purpose "Confirm you are 18 or older", Over 18 (Required); **"You don't have a credential that matches this request."**; Continue **disabled** |

Then **Decline** ("Declined. Nothing was shared."; portal "The holder declined to share") and the session summary (`declined`, `access_denied`).

## E2E-KYC-01 Issuance

| #   | File name                             | What to do                                                         | What must be visible                                                                                                                                  |
| --- | ------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-kyc-01-issue-portal.png`      | "Issue the adult's KYC credential" above, at step 3 (before Issue) | KYC credential card for Chamara Wijesinghe: **Over 18: Yes** "Calculated by UniVault", Date of birth, the selectively disclosable badges, Valid until |
| 2   | `s3-e2e-kyc-01-wallet-credential.png` | After "Credential received": Credentials → the KYC credential      | "KYC credential", UniVault Demo Bank, **Valid**; **ID document number masked** (`••••` and the last 4 characters, with **Show**); Over 18 Yes         |

## E2E-KYC-02 KYC v2, nationality OFF (data minimisation proof)

| #   | File name                                   | What to do                                                                                                                           | What must be visible                                                                                                                                                                                                                                                         |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-kyc-02-consent-nationality-off.png` | Verifier portal as `verifier-officer@bank-a.example` → New verification → **KYC verification** → Start; wallet → Scan → **Continue** | "Check what you share", "From your KYC credential, issued by UniVault Demo Bank"; Full name, ID document type, ID document number, Date of birth, Permanent address (Required); **Nationality (Optional) off**, "Off: not shared"; "You're sharing 5 of 6 requested details" |
| 2   | `s3-e2e-kyc-02-wallet-accepted.png`         | Leave Nationality off → **Share** → touch the sensor ("Share 5 details with UniVault Demo Bank")                                     | "Accepted by UniVault Demo Bank"                                                                                                                                                                                                                                             |
| 3   | `s3-e2e-kyc-02-result-checks.png`           | Portal: "Verification successful" → **View result**                                                                                  | **Accepted**, the reference, five checks **Passed**; under Revocation status: "Status: Active", "Status checked at … (live)", **"Must be no older than 60 seconds."**                                                                                                        |
| 4   | `s3-e2e-kyc-02-result-not-shared.png`       | Scroll to **Shared details**                                                                                                         | Six rows; five with values; **Nationality: "Not shared (optional)"**; no Over 18, Mobile number, Email, Occupation, Employer                                                                                                                                                 |
| 5   | `s3-e2e-kyc-02-result-api.png`              | `F12` → Network → reload → the `result` request → **Response**                                                                       | `"outcome": "accepted"`, `template` `kyc-verification` / 2, `disclosedClaims` with **only** the five (no `nationality`), `status.maxAgeSeconds: 60`. Crop the Headers tab out                                                                                                |
| 6   | `s3-e2e-kyc-02-session-summary.png`         | Wallet History → newest entry (tick point 2 in the report: the five names); note the reference; stop the backend; session summary    | `verified`, five passed, "limit 60 s", shown claims = the five, "Optional: `nationality` not shared (optional)", chain OK                                                                                                                                                    |

## E2E-KYC-03 KYC v2, nationality ON

| #   | File name                                  | What to do                                                     | What must be visible                                                             |
| --- | ------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1   | `s3-e2e-kyc-03-consent-nationality-on.png` | New KYC verification; scan; Continue; turn **Nationality on**  | Nationality's value (Sri Lanka) shown; "You're sharing 6 of 6 requested details" |
| 2   | `s3-e2e-kyc-03-result-attributes.png`      | **Share**, authenticate; portal → View result → Shared details | Six rows, **Nationality = LK**, no "Not shared (optional)"                       |

Then: session summary ("Optional: `nationality` shared").

## E2E-KYC-04 KYC v1

**Not applicable:** new requests use KYC v2 (plan §6.4). No `s3-e2e-kyc-04-result` file.

## E2E-KYC-05 Holder declines

| #   | File name                           | What to do                              | What must be visible                               |
| --- | ----------------------------------- | --------------------------------------- | -------------------------------------------------- |
| 1   | `s3-e2e-kyc-05-declined-wallet.png` | New KYC verification; scan; **Decline** | "Declined. Nothing was shared."                    |
| 2   | `s3-e2e-kyc-05-declined-portal.png` | Look at the portal                      | **"The holder declined to share"**, no View result |

Then: session summary (`declined`, `access_denied`).

## E2E-KYC-06 Status evidence with the 60 s limit

| #   | File name                        | What to do                                                                                                   | What must be visible                                                                                                                             |
| --- | -------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `s3-e2e-kyc-06-status-limit.png` | Open E2E-KYC-02's result page (History → the session → View result); expand **Details of Revocation status** | "Status at the time of verification", Status: Active, checked (live), **"Must be no older than 60 seconds."**, "Status checked recently: Passed" |

## E2E-AGE-01 Age, adult (data minimisation proof)

| #   | File name                             | What to do                                                                                                                           | What must be visible                                                                                                |
| --- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-age-01-consent-only-age.png`  | Verifier portal as `officer@ceylon-mobile.example` → New verification → Age verification (18+) → Start; wallet → Scan → **Continue** | **Only Over 18: Yes** (Required); no Date of birth, Full name, ID number; "You're sharing 1 of 1 requested details" |
| 2   | `s3-e2e-age-01-wallet-accepted.png`   | **Share**, authenticate ("Share 1 detail with Ceylon Mobile House (Demo)")                                                           | "Accepted by Ceylon Mobile House (Demo)"                                                                            |
| 3   | `s3-e2e-age-01-result-attributes.png` | Portal → View result → Shared details                                                                                                | Accepted, five Passed; **one row Over 18 = Yes**; limit 300 seconds                                                 |
| 4   | `s3-e2e-age-01-result-api.png`        | `F12` → Network → reload → `result` → Response; `Ctrl+F` `date_of_birth`                                                             | `"disclosedClaims": { "age_over_18": true }`; the search finds **nothing**. Crop the Headers tab out                |
| 5   | `s3-e2e-age-01-wallet-history.png`    | Wallet → History → newest entry                                                                                                      | "Accepted by Ceylon Mobile House (Demo)", Details: **Over 18** only, "Only the names of the details are kept here…" |
| 6   | `s3-e2e-age-01-session-summary.png`   | Stop the backend; session summary                                                                                                    | `verified`, shown claims `age_over_18` only, limit 300 s, chain OK for `org:phone-shop-a`                           |

## E2E-AGE-02 Age, under 18

First: "Issue the minor's KYC credential" above (adult's credential removed).

| #   | File name                               | What to do                                                                                                  | What must be visible                                                                                                                                                                                         |
| --- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `s3-e2e-age-02-wallet-not-accepted.png` | Shop officer: new Age verification; scan; Continue (consent shows **Over 18: No**); **Share**; authenticate | **"Not accepted by Ceylon Mobile House (Demo)"**, "Contact the verifier if you think this is wrong."; no reason given                                                                                        |
| 2   | `s3-e2e-age-02-result-rejected.png`     | Portal: "Verification failed" → View result                                                                 | **Rejected**; What failed "Request policy: A shared detail does not have the value this check requires."; four Passed, Request policy Failed; "Details are not shown because the verification was rejected." |

Then: session summary (rejected, `claim_value_not_accepted`, "Value rule failed: `age_over_18` must be `true` …"). If the minor's credential could not be issued, write **N/A** for this case (the automated
test covers it) and save no `s3-e2e-age-02-result-rejected` file.

## Automated companion

| #   | File name                     | What to do                                                                 | What must be visible                                                                                                                |
| --- | ----------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-e2e-kyc-age-auto-run.png` | `cd verifier-portal; npm run test:e2e -- e2e/kyc-age-verification.spec.ts` | Six tests `E2E-KYC-02 …`, `E2E-KYC-03 …`, `E2E-KYC-05 …`, `E2E-AGE-01 …`, `E2E-AGE-02 …`, `E2E-AGE-03 …`, each `ok`, and "6 passed" |

## Notes

- The automated run needs no phone and no `.env`: its own backend (port 4101, throwaway database, random password and keys) and portal (5181); dates of birth relative to the run day.
- Expo Go allows screenshots (release builds block them); take every wallet screenshot in Expo Go.
- After the run: issue the adult's credential again if the wallet should keep one; nothing else to restore.
