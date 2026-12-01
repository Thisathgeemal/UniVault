# End-to-end test cases: credential issuance

|                  |                                                                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Flow**         | Issuer portal → backend → mobile wallet (Android), and status changes back to the wallet                                            |
| **Sprint**       | Sprint 2 (follow-up, prepared 1 Dec 2026)                                                                                           |
| **Cases**        | 51: 25 positive, 17 negative (manual), 9 automated (TC-E2E-01 to TC-E2E-51)                                                         |
| **Status**       | **Prepared, not executed.** Every result is empty until the tester fills it                                                         |
| **Desk version** | [e2e-issuance-checklist.md](e2e-issuance-checklist.md)                                                                              |
| **Bugs**         | [jira-bug-template.md](jira-bug-template.md) · **Evidence:** [s2-e2e-testing-guide.md](../dev-log/evidence/s2-e2e-testing-guide.md) |

## 1. Scope

**In scope:** creating an offer in the portal, scanning, reviewing, accepting and storing the credential in the wallet on an **Android phone in Expo Go (development mode)**, what portal and wallet show
afterwards, status changes, and what must not work. What cannot be provoked by hand (stolen tokens, tampered answers) is referenced as **Automated**, with the exact script section and test.

**Out of scope:** presenting to a verifier (Sprint 3); iOS and phone-specific behaviour ([device-test-report.md](device-test-report.md), moved to the end of Sprint 4); the release APK (Sprint 5).

**Results:** **Pass** exactly as expected · **Fail** anything else: open a Jira bug and write its key into the case · **Blocked** could not be run (say why) · **Automated** covered by the named tests;
passed or failed is what the tester's own run of them showed. Cases build on each other: run them in order.

## 2. Environment

| Item                                                                       | Value |
| -------------------------------------------------------------------------- | ----- |
| Phone (model)                                                              |       |
| Android version                                                            |       |
| Expo Go version                                                            |       |
| Wallet build info (Settings → About → Copy build info)                     |       |
| Backend commit (`git rev-parse --short HEAD`; `git status --short` clean?) |       |
| Portal browser and version                                                 |       |
| PC's LAN address = `PUBLIC_BASE_URL`                                       |       |
| Date                                                                       |       |
| Tester                                                                     |       |

## 3. Test data and reset

All people are synthetic (`backend/seed-data`). Commands are for **PowerShell**. **Stop the backend before every `db:` or `keys:` command:** the embedded database (PGlite) allows one process.

### 3.1 Configuration (`backend/.env`)

```
PUBLIC_BASE_URL=http://192.168.1.20:4000      # the PC's LAN address (ipconfig), not localhost
CREDENTIAL_OFFER_TTL_SECONDS=300
```

and `ISSUER_KEY_PASSPHRASE` as it was when the keys were made. Firewall, Wi-Fi and `wallet/.env`: [wallet/README.md](../../wallet/README.md). **Keep the LAN address for the whole run** (a DHCP reservation):
it is inside **every credential** (the issuer's identifier), so credentials issued under another address can no longer be checked or notified.

### 3.2 Normal reset (keeps wallet credentials of earlier runs)

```powershell
cd backend
npm run keys:init                  # only creates a missing key; safe to repeat
npm run db:seed:demo -- --reset    # removes the demo credentials and their replacements, nothing else
npm run db:seed:demo               # creates them again (Serendib Trading only)
npm run dev
```

`db:seed:demo` needs `db:seed` and `keys:init`. It uses the first 14 free employees by reference; on a fresh database these are `STC-00001` to `STC-00027` (odd numbers), **so the holders of section 3.3 stay free**.
**`--reset` does not remove credentials that staff created by hand in an earlier run.** Open each holder of section 3.3 in the portal: no credential may be Valid, Expired or Awaiting wallet. If one is: revoke it
(administrator), or use another free holder and note it.

### 3.3 Holders

| Id    | Holder (reference)                                                 | Organisation | Used by                                                |
| ----- | ------------------------------------------------------------------ | ------------ | ------------------------------------------------------ |
| E1    | `STC-00031` Arun Thevarajah                                        | employer     | 01, 04, 05, 06, 07, 08, 09, 12, 13, 14, 15, 16, 17, 18 |
| E2    | `STC-00033` Dilini Thilini Rathnayake                              | employer     | 20                                                     |
| E3    | `STC-00035` Sachini Nadeesha Wijesinghe                            | employer     | 22, 24                                                 |
| E4    | `STC-00037` Piumi Fernando                                         | employer     | 23, 47, 48, 49, 50                                     |
| E5    | `STC-00039` Karthik Paramanathan                                   | employer     | 25                                                     |
| E6    | `STC-00041` Nusra Hameed                                           | employer     | 31, 32                                                 |
| E7    | `STC-00043` Piumi Sachini Senanayake                               | employer     | 33                                                     |
| E8    | `STC-00045` Sanduni Piumi Dissanayake                              | employer     | 34                                                     |
| E9    | `STC-00047` Shafna Ayesha Marikar                                  | employer     | 44, 45                                                 |
| K1    | `KYC-REC-0002` Keerthana Janani Navaratnam (adult, NIC)            | bank         | 02, 10, 12, 14, 19                                     |
| K2    | `KYC-REC-0012` Nuwan Herath (born 12 Oct 2009: under 18)           | bank         | 03, 11, 12, 21, 46                                     |
| K3    | `KYC-REC-0007` Nusra Shafna Cassim (passport)                      | bank         | 46                                                     |
| New   | `STC-90001`, registered in TC-E2E-51 (no reset removes it but 3.6) | employer     | 51                                                     |
| Spare | `STC-00029`, `STC-00049`, `KYC-REC-0013`                           |              |                                                        |

Employer: Serendib Trading Company (Demo), `employer-a`; bank: `bank-a`. Logins: `officer@…` and `admin@…` of `serendib-trading.example` and `bank-a.example`, with the development password that `npm run db:seed` prints (do not
copy it into this document or Jira). Only an **administrator** can revoke.

### 3.4 Offer lifetime for TC-E2E-22

1. Stop the backend, set `CREDENTIAL_OFFER_TTL_SECONDS=60` in `backend/.env`, `npm run dev`. New offers then live one minute.
2. Run TC-E2E-22.
3. Set it back to `300` and restart. ☐ done

### 3.5 Test QR codes

```powershell
node scripts/evidence/s2-test-qr-codes.mjs http://192.168.1.20:4000
start docs\dev-log\evidence\test-qr\index.html
```

Every code is fake. Scroll to one code at a time.

### 3.6 Full reset (only when 3.2 is not enough; deletes everything)

```powershell
cd backend
npm run db:reset                   # DELETES the development database, then seeds
npm run keys:init                  # the new database has no keys
npm run db:seed:demo
```

and on the phone Diagnostics → **Reset onboarding** (deletes the PIN, the keys and **all credentials** of the wallet): credentials of the old database are unknown to the new one.

### 3.7 Start

1. `cd backend; npm run dev` · `cd issuer-portal; npm run dev` (http://localhost:5173) · `cd wallet; npm start`.
2. Phone's browser: `http://192.168.1.20:4000/.well-known/openid-credential-issuer/api/v1/issuers/employer-a` shows JSON.
3. Phone and PC clocks automatic (receiving allows 60 seconds). A strong fingerprint is saved on the phone and **Unlock with fingerprint is on**; lock delay as you like.
4. **Never** paste a token, offer link, code or key anywhere.
5. **Photos of a live QR code** (TC-E2E-23, and TC-E2E-45 if one was needed) hold a one-time code: take them only where the case says so and **delete them afterwards**, also from the phone's bin and cloud album. ☐ done

### 3.8 Direct revoke call as an officer (TC-E2E-48)

PowerShell; the password is asked for and the token is never shown. It prints the HTTP status and the error code only.

```powershell
$api = 'http://localhost:4000/api/v1'
$id = Read-Host 'Credential id'
$pw = [Net.NetworkCredential]::new('', (Read-Host 'Officer password' -AsSecureString)).Password
$login = @{ email = 'officer@serendib-trading.example'; password = $pw; portal = 'issuer' } | ConvertTo-Json
$token = (Invoke-RestMethod "$api/auth/login" -Method Post -ContentType 'application/json' -Body $login).accessToken
try {
  Invoke-WebRequest "$api/credentials/$id/revoke" -Method Post -UseBasicParsing -ContentType 'application/json' -Headers @{ Authorization = "Bearer $token" } -Body '{"reason":"issued_in_error"}' | Out-Null
  'UNEXPECTED: the credential was revoked'
} catch {
  $body = $_.ErrorDetails.Message
  if (-not $body) { $body = [IO.StreamReader]::new($_.Exception.Response.GetResponseStream()).ReadToEnd() }
  "{0} {1}" -f [int]$_.Exception.Response.StatusCode, ($body | ConvertFrom-Json).error.code
}
Remove-Variable pw, login, token
```

## 4. Positive cases (TC-E2E-01 – TC-E2E-21)

#### TC-E2E-01 Create an Employment offer

- **Type:** Positive · **Requirements:** FR-ISS-01, FR-ISS-02
- **Preconditions:** Portal: officer of the employer; note the dashboard’s Issued and Awaiting wallet numbers (A).
- **Test data:** E1 `STC-00031`

1. Portal: Holders → STC-00031 → Issue credential.
2. Read the details (they cannot be edited), Next.
3. Preview: what is always shown, what the holder chooses.
4. Tick the confirmation, Issue credential.
5. Create wallet offer.

**Expected:** "Credential created"; status Awaiting wallet. The offer page shows a QR code, the holder, the type, "Expires at …" and a countdown of at most 5:00. Dashboard: Awaiting wallet = A + 1, Issued = A.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-01.png` |          |

#### TC-E2E-02 Create a KYC offer (bank, adult)

- **Type:** Positive · **Requirements:** FR-ISS-01, FR-ISS-02
- **Preconditions:** Portal: officer of the bank.
- **Test data:** K1 `KYC-REC-0002`

1. Holders → KYC-REC-0002 → Issue credential, through the four steps.
2. Create wallet offer.

**Expected:** KYC credential; "Over 18: Yes, Calculated by UniVault"; expiry two years ahead (no ID expiry date on a NIC); the QR code.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-02.png` |          |

#### TC-E2E-03 Create a KYC offer (holder under 18)

- **Type:** Positive · **Requirements:** FR-ISS-01, FR-ISS-02
- **Preconditions:** Portal: officer of the bank. The holder is 17 until 12 Oct 2027.
- **Test data:** K2 `KYC-REC-0012` (born 12 Oct 2009)

1. Holders → KYC-REC-0012 → Issue credential.
2. Look at the validity and at Over 18.
3. Issue, Create wallet offer.

**Expected:** "Over 18: No"; expires 12 Oct 2027 with "Limited to the holder’s 18th birthday. It can then be reissued with “Over 18: Yes”."; the QR code.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-03.png` |          |

#### TC-E2E-04 Scan the portal’s QR code

- **Type:** Positive · **Requirements:** FR-WAL-06, NFR-01
- **Preconditions:** Wallet onboarded, unlocked, online, camera allowed; the offer of TC-E2E-01 (generate a new QR code if it expired).
- **Test data:** E1

1. Scan tab, point at the QR code on the PC.

**Expected:** One vibration; "Credential offer": the LAN host and port in large text, the full address, "Employment credential", "Only accept credentials from organisations you trust."

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-04.png` |          |

#### TC-E2E-05 Review before accepting

- **Type:** Positive · **Requirements:** FR-WAL-06, FR-WAL-03, NFR-08
- **Preconditions:** Continuing from TC-E2E-04.
- **Test data:** E1

1. Continue.

**Expected:** **Serendib Trading Company (Demo)** and the host; the type; "This credential will contain:" with the claim names in the wallet’s language and **no values**; "You choose which of these to share …"; Accept and Decline. The portal still waits.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-05.png` |          |

#### TC-E2E-06 Accept with the fingerprint

- **Type:** Positive · **Requirements:** FR-WAL-06, FR-WAL-07
- **Preconditions:** Unlock with fingerprint is on; on the review of TC-E2E-05; note the number of holder keys (B).
- **Test data:** E1

1. Accept.
2. Touch the sensor.
3. Note the seconds of "Adding your credential…".

**Expected:** The system’s sheet says "Accept credential"; "Adding your credential…"; success. Number of holder keys = B + 1.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-06.png` |          |

#### TC-E2E-07 Credential added: values and badges

- **Type:** Positive · **Requirements:** FR-WAL-06, FR-WAL-03
- **Preconditions:** The success screen of TC-E2E-06.
- **Test data:** E1

1. Read the screen, compare with the holder record in the portal.
2. View credential.

**Expected:** "Credential added", "Employment credential from Serendib Trading Company (Demo)"; what is always visible; the values in the portal’s groups, the same as in the portal, each with "You choose what to share". View credential opens the detail.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-07.png` |          |

#### TC-E2E-08 Portal: the offer is accepted

- **Type:** Positive · **Requirements:** FR-ISS-01, FR-ISS-03
- **Preconditions:** The offer page stayed open in the portal during TC-E2E-06.
- **Test data:** E1

1. Look at the offer page within 5 seconds.
2. View credential.

**Expected:** "Accepted by the holder’s wallet", the QR code is gone. The credential is **Valid**; history "Accepted by the holder’s wallet … by the holder’s wallet".

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-08.png` |          |

#### TC-E2E-09 Dashboard: Issued +1, Awaiting wallet −1

- **Type:** Positive · **Requirements:** FR-ISS-03
- **Preconditions:** Numbers just before the acceptance: Issued A, Awaiting wallet A + 1.
- **Test data:** E1

1. Dashboard → Refresh.

**Expected:** Issued = A + 1 (one more than before), Awaiting wallet one fewer; Valid one more; Recent activity "Signed into wallet".

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-09.png` |          |

#### TC-E2E-10 Accept with the PIN as fallback (KYC)

- **Type:** Positive · **Requirements:** FR-WAL-06, FR-WAL-07
- **Preconditions:** Unlock with fingerprint is on; offer of TC-E2E-02 (new QR code if expired).
- **Test data:** K1

1. Scan, Continue, Accept.
2. Cancel the system’s fingerprint sheet.
3. Enter the PIN.

**Expected:** After the cancel the wallet’s own PIN prompt ("Accept credential", Use fingerprint, Cancel); with the PIN "Credential added".

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-10.png` |          |

#### TC-E2E-11 Under-18 credential in the wallet

- **Type:** Positive · **Requirements:** FR-WAL-06, FR-ISS-02
- **Preconditions:** Offer of TC-E2E-03 (new QR code if expired).
- **Test data:** K2

1. Scan and accept.
2. View credential.

**Expected:** Over 18: **No**, "Calculated by the issuer"; expires 12 Oct 2027; Valid.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-11.png` |          |

#### TC-E2E-12 List grouped by issuer

- **Type:** Positive · **Requirements:** FR-WAL-03
- **Preconditions:** E1, K1 and K2 received.
- **Test data:** E1, K1, K2

1. Credentials tab.

**Expected:** "3 credentials from 2 organisations" (plus what was there before); one section per organisation with its host; in each, Valid cards, newest first.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-12.png` |          |

#### TC-E2E-13 Detail: claims, dates, Valid, last checked

- **Type:** Positive · **Requirements:** FR-WAL-03, FR-ISS-02
- **Preconditions:** E1 received.
- **Test data:** E1

1. Open the Employment card.
2. Compare claims and dates with the portal.

**Expected:** "Valid. Verifiers will accept it.", "Last checked …"; issued on and expires on as in the portal (Sri Lanka time); "Always shown to verifiers" and "You choose what to share"; the NIC number masked to the last four until Show.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-13.png` |          |

#### TC-E2E-14 Technical details: the bound wallet key

- **Type:** Positive · **Requirements:** NFR-01, FR-WAL-03
- **Preconditions:** E1 and K1 received.
- **Test data:** E1, K1

1. Detail of E1 → Technical details: note the Wallet key ID.
2. The same for K1.
3. Diagnostics → Holder keys: the installation key.

**Expected:** RS256, the issuer key ID and a **Wallet key ID** in both; the two wallet key IDs are different from each other and from the installation key (one key per credential).

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-14.png` |          |

#### TC-E2E-15 Vault: only ciphertext on the phone

- **Type:** Positive · **Requirements:** NFR-08, FR-WAL-03
- **Preconditions:** Development mode; a credential received.
- **Test data:** E1

1. Diagnostics → Vault → Show raw file.
2. Look for a name, number, type or organisation.

**Expected:** Only `v`, `alg`, `id`, `iv`, `ct`; nothing readable.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-15.png` |          |

#### TC-E2E-16 Offline: list and detail

- **Type:** Positive · **Requirements:** NFR-03
- **Preconditions:** E1 received; the app is loaded. **Do not close or reload Expo Go while offline**.
- **Test data:** E1

1. Flight mode on, Wi-Fi off.
2. Scroll the list, open the detail and Technical details.
3. Lock now, unlock.
4. Flight mode off.

**Expected:** "You’re offline. Your credentials are still available. Status last checked …" by itself; everything opens, Valid stays; Check now is off; unlocking works; online again the notice goes by itself.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-16.png` |          |

#### TC-E2E-17 Offline: a status older than a day

- **Type:** Positive · **Requirements:** NFR-03
- **Preconditions:** Offline as in TC-E2E-16; E1 Valid.
- **Test data:** E1

1. Set the phone’s date two days ahead.
2. List and detail.
3. Date back to automatic, online.

**Expected:** "May be out of date" on the Valid card; in the detail "Connect to the internet to check it again."; the badge still says Valid. Afterwards no marker.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-17.png` |          |

#### TC-E2E-18 Live: revoke in the portal

- **Type:** Positive · **Requirements:** FR-BAK-01, FR-ISS-03
- **Preconditions:** Wallet open on Credentials; portal: administrator of the employer. After TC-E2E-16 and TC-E2E-17.
- **Test data:** E1

1. Portal: Credentials → E1 → Revoke, reason "Employment ended".
2. Note the seconds until the phone reacts.

**Expected:** Wallet within a few seconds, without a touch: "Your Employment credential from … was revoked", badge Revoked. Portal: "Credential revoked. The holder’s wallet will show this immediately if it’s open, or the next time it’s opened." and **nothing about whether the wallet was there**.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-18.png` |          |

#### TC-E2E-19 Live: reissue in the portal

- **Type:** Positive · **Requirements:** FR-BAK-01, FR-ISS-03, FR-WAL-04
- **Preconditions:** Wallet open on Credentials; portal: officer of the bank.
- **Test data:** K1

1. Portal: K1 → Reissue, reason "Extend the validity", confirm.
2. Read the note on the new offer page.
3. Scan the new QR code and accept.

**Expected:** Wallet: "… was replaced by a newer version", the card dimmed, **Replaced**. Portal: "The previous credential will show as replaced in the holder’s wallet. Give the holder this new QR code." The new one is added, Valid; the old one stays Replaced.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-19.png` |          |

#### TC-E2E-20 Changed while the wallet was closed

- **Type:** Positive · **Requirements:** FR-BAK-01
- **Preconditions:** E2 received with the wallet (create and accept as in TC-E2E-01 to TC-E2E-06).
- **Test data:** E2 `STC-00033`

1. Home (wallet in the background), then close it from the recent apps.
2. Portal: revoke E2.
3. Open and unlock the wallet.
4. Dismiss; lock, unlock.

**Expected:** "Since your last visit: 1 credential was revoked" with View and Dismiss; after Dismiss it does not come again. No system notification (Decision 034).

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-20.png` |          |

#### TC-E2E-21 Check now

- **Type:** Positive · **Requirements:** FR-WAL-03
- **Preconditions:** A Valid credential last checked more than a minute ago.
- **Test data:** K2

1. Detail: read "Last checked …".
2. Check now.

**Expected:** The status is read again: "Last checked just now", still Valid.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-21.png` |          |

## 5. Negative cases, manual (TC-E2E-22 – TC-E2E-34)

#### TC-E2E-22 Expired offer

- **Type:** Negative · **Requirements:** FR-WAL-06, NFR-06
- **Preconditions:** Wallet onboarded, unlocked, online; note the number of holder keys; backend with `CREDENTIAL_OFFER_TTL_SECONDS=60` (section 3.4).
- **Test data:** E3 `STC-00035`

1. Create the offer, scan it at once, Continue (review).
2. Wait until the portal says "This QR code has expired".
3. Accept, authenticate.

**Expected:** "This QR code has expired or was already used. Ask the organisation for a new one." under "The credential was not added". Nothing in the list; **the number of holder keys is unchanged** (Diagnostics → Holder keys). Portal: the QR code was removed at the end of the minute; the credential is still Awaiting wallet.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-22.png` |          |

#### TC-E2E-23 Reused offer

- **Type:** Negative · **Requirements:** FR-WAL-06, NFR-06
- **Preconditions:** Wallet onboarded, unlocked, online; note the number of holder keys. Before accepting: photograph the QR code with **another** phone; **delete the photo after this case** (it holds a one-time code).
- **Test data:** E4 `STC-00037`

1. Create the offer, take the photo, scan and accept: added.
2. Scan the photo, Continue, Accept, authenticate.

**Expected:** The first is added. The second: "This QR code has expired or was already used. Ask the organisation for a new one." under "The credential was not added". Only one credential in the list; **the number of holder keys is unchanged** (Diagnostics → Holder keys). Portal: still one Valid credential.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-23.png` |          |

#### TC-E2E-24 Cancelled offer

- **Type:** Negative · **Requirements:** FR-WAL-06, NFR-06
- **Preconditions:** Wallet onboarded, unlocked, online; note the number of holder keys.
- **Test data:** E3

1. Create a new offer, scan, Continue.
2. Portal: Cancel offer, confirm.
3. Accept, authenticate.

**Expected:** "This QR code has expired or was already used. Ask the organisation for a new one." under "The credential was not added". Nothing in the list; **the number of holder keys is unchanged** (Diagnostics → Holder keys). Portal: "Offer cancelled", Awaiting wallet.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-24.png` |          |

#### TC-E2E-25 Credential revoked before redemption

- **Type:** Negative · **Requirements:** FR-WAL-06, FR-ISS-03
- **Preconditions:** Wallet onboarded, unlocked, online; note the number of holder keys; portal: administrator in a second tab.
- **Test data:** E5 `STC-00039`

1. Create the offer, scan, Continue.
2. Second tab: revoke this credential, reason "Issued in error".
3. Accept, authenticate.

**Expected:** "This QR code has expired or was already used. Ask the organisation for a new one." under "The credential was not added". Nothing in the list; **the number of holder keys is unchanged** (Diagnostics → Holder keys). Portal: "This credential can no longer be offered"; the credential is Revoked, never Valid.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-25.png` |          |

#### TC-E2E-26 QR code of a website

- **Type:** Negative · **Requirements:** NFR-06, NFR-08
- **Preconditions:** Test QR page open (section 3.5); Wallet onboarded, unlocked, online.
- **Test data:** `website`

1. Scan it.

**Expected:** "This is not a credential offer. …"; **no browser opens**, the address is not shown; Scan again works.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-26.png` |          |

#### TC-E2E-27 Malformed offer

- **Type:** Negative · **Requirements:** FR-WAL-06, NFR-06
- **Preconditions:** Test QR page open (section 3.5); Wallet onboarded, unlocked, online.
- **Test data:** `missing-grants`

1. Scan it.

**Expected:** "This credential offer is incomplete or damaged. Ask the organisation for a new one."

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-27.png` |          |

#### TC-E2E-28 Offer that needs a transaction code

- **Type:** Negative · **Requirements:** FR-WAL-06
- **Preconditions:** Test QR page open (section 3.5); Wallet onboarded, unlocked, online.
- **Test data:** `tx-code`

1. Scan it.

**Expected:** "This offer needs a one-time code, which UniVault doesn’t support yet."

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-28.png` |          |

#### TC-E2E-29 Authorization code grant only

- **Type:** Negative · **Requirements:** FR-WAL-06
- **Preconditions:** Test QR page open (section 3.5); Wallet onboarded, unlocked, online.
- **Test data:** `authorization-code`

1. Scan it.

**Expected:** "This organisation uses a sign-in method UniVault doesn’t support yet."

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-29.png` |          |

#### TC-E2E-30 Verification request (openid4vp)

- **Type:** Negative · **Requirements:** FR-WAL-06
- **Preconditions:** Test QR page open (section 3.5); Wallet onboarded, unlocked, online.
- **Test data:** `verification-request`

1. Scan it.

**Expected:** "This code asks you to show a credential. UniVault can’t do that yet." (Coming soon)

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-30.png` |          |

#### TC-E2E-31 Accepting while offline is blocked

- **Type:** Negative · **Requirements:** NFR-03, FR-WAL-06
- **Preconditions:** Wallet onboarded, unlocked, online; note the number of holder keys.
- **Test data:** E6 `STC-00041`

1. Create the offer, scan, Continue (review).
2. Flight mode on, Wi-Fi off.
3. Look at Accept.
4. Flight mode off.

**Expected:** Accept is off with "You need an internet connection to add a credential."; Decline works. Nothing received, keys unchanged; online again Accept is on while the offer lives.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-31.png` |          |

#### TC-E2E-32 Cancel the fingerprint and the PIN prompt

- **Type:** Negative · **Requirements:** FR-WAL-07, FR-WAL-06
- **Preconditions:** Wallet onboarded, unlocked, online; note the number of holder keys; Unlock with fingerprint is on.
- **Test data:** E6 (new QR code if expired)

1. Scan, Continue, Accept.
2. Cancel the system’s sheet.
3. Cancel the PIN prompt.
4. Decline.
5. Diagnostics → Holder keys.

**Expected:** Back on the review after both cancels; the portal still waits; nothing received; **number of holder keys unchanged: no key is left.** The offer still works afterwards.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-32.png` |          |

#### TC-E2E-33 Flight mode right after Accept

- **Type:** Negative · **Requirements:** NFR-03, FR-WAL-06, NFR-06
- **Preconditions:** Wallet onboarded, unlocked, online; note the number of holder keys.
- **Test data:** E7 `STC-00043`

1. Create the offer, scan, Continue, Accept.
2. Authenticate and **at once** flight mode on (from the quick settings, so that the app stays open).
3. Read the message, flight mode off.
4. Wallet list, holder keys; the portal’s offer and credential.

**Expected:** A plain message under "The credential was not added": "Couldn’t reach the organisation. …" (before the code was used; Try again works) **or** "The connection was lost after the QR code was used …". Nothing saved, keys unchanged. In the second case the portal may already say Accepted / Valid although the wallet has nothing: revoke it and note it (known limit, Decision 032). If it was quicker and the credential was added, repeat; three tries, else Blocked.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-33.png` |          |

#### TC-E2E-34 Revoke a credential awaiting the wallet

- **Type:** Negative · **Requirements:** FR-ISS-03, NFR-08
- **Preconditions:** Wallet open on Credentials; portal: administrator.
- **Test data:** E8 `STC-00045`

1. Create the credential and the offer; do not scan.
2. Portal: Revoke, reason "Issued in error".
3. Watch the wallet for 30 seconds.

**Expected:** Portal: "Credential revoked. It was never added to a wallet, so its QR code has been cancelled."; Issued count unchanged. Wallet: no toast, no banner, no change.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-34.png` |          |

## 6. Negative cases, automated (TC-E2E-35 – TC-E2E-43)

The evidence scripts are run from the repository root with `powershell -ExecutionPolicy Bypass -File <script>`; each starts its own throwaway backend. Vitest and Jest from PowerShell. With `-t` the other tests of a file are skipped.

#### TC-E2E-35 Stolen access token used with another key (DPoP)

- **Type:** Negative, **Automated** · **Requirements:** NFR-01, NFR-06
- **Where:**
  - `scripts/evidence/s2-openid4vci.ps1`, sections STOLEN TOKEN - DIFFERENT KEY / WRONG KEY (rejected) and BEARER INSTEAD OF DPOP (rejected)
  - `backend/test/openid4vci.test.ts`, DPoP (RFC 9449): one key per redemption: "a stolen token with another key’s proof is refused, and stays usable for its owner"; "a stolen token and a captured proof: the proof is single use and not for another request"; "an intercepted, unused proof does not help either: the key proof must use its key"
- **Run:** Run the script; run `cd backend; npx vitest run --project fast test/openid4vci.test.ts -t "one key per redemption"`

**Expected:** Both sections [OK]; the tests pass: refused, and the token stays usable for its owner.

| Result                       | Date, commit and outcome of the run | Evidence file          | Jira bug |
| ---------------------------- | ----------------------------------- | ---------------------- | -------- |
| Automated: ☐ passed ☐ failed |                                     | `s2-e2e-TC-E2E-35.png` |          |

#### TC-E2E-36 Credential proof key differs from the DPoP key

- **Type:** Negative, **Automated** · **Requirements:** NFR-01, NFR-06
- **Where:**
  - `scripts/evidence/s2-openid4vci.ps1`, section KEY MISMATCH CREDENTIAL PROOF / PROOF KEY MISMATCH (rejected)
  - `backend/test/openid4vci.test.ts`, DPoP (RFC 9449): one key per redemption: "key proof of another key: refused; the c_nonce and the token stay usable"
- **Run:** Run the script; the same test command as TC-E2E-35

**Expected:** `invalid_proof`; nothing used up.

| Result                       | Date, commit and outcome of the run | Evidence file          | Jira bug |
| ---------------------------- | ----------------------------------- | ---------------------- | -------- |
| Automated: ☐ passed ☐ failed |                                     | `s2-e2e-TC-E2E-36.png` |          |

#### TC-E2E-37 Tampered cnf

- **Type:** Negative, **Automated** · **Requirements:** NFR-01, NFR-06
- **Where:**
  - `crypto-core/test/holder-binding.test.ts`, verifySdJwt(): holder_binding and holder_match: "a tampered cnf fails the signature check"; "another key fails holder_match, and only that"
  - `crypto-core` `npm run demo:binding`, sections CNF IS SIGNED and BINDING MATCH / MISMATCH
  - `wallet/test/receive-flow.test.ts`, verification before saving: "another holder key"
- **Run:** `cd crypto-core; npx vitest run test/holder-binding.test.ts; npm run demo:binding`; `cd wallet; npx jest test/receive-flow.test.ts -t "verification before saving"`

**Expected:** All pass: never valid, never stored.

| Result                       | Date, commit and outcome of the run | Evidence file          | Jira bug |
| ---------------------------- | ----------------------------------- | ---------------------- | -------- |
| Automated: ☐ passed ☐ failed |                                     | `s2-e2e-TC-E2E-37.png` |          |

#### TC-E2E-38 Tampered signature, payload or disclosure

- **Type:** Negative, **Automated** · **Requirements:** NFR-01, NFR-06
- **Where:**
  - `wallet/test/receive-flow.test.ts`, verification before saving: "a changed payload", "a changed signature", "a changed disclosure", "an added disclosure"
  - `crypto-core/test/security-scenarios.test.ts`, S2 – Tampered credential payload fails; S3 – Tampered disclosure fails
- **Run:** `cd wallet; npx jest test/receive-flow.test.ts -t "verification before saving"`; `cd crypto-core; npx vitest run test/security-scenarios.test.ts`

**Expected:** All pass: "This credential couldn’t be verified, so it wasn’t saved." (reason `unverified`), no key left.

| Result                       | Date, commit and outcome of the run | Evidence file          | Jira bug |
| ---------------------------- | ----------------------------------- | ---------------------- | -------- |
| Automated: ☐ passed ☐ failed |                                     | `s2-e2e-TC-E2E-38.png` |          |

#### TC-E2E-39 Key-binding JWT negatives

- **Type:** Negative, **Automated** · **Requirements:** NFR-01, NFR-06, FR-VER-02
- **Where:**
  - `crypto-core/test/key-binding.test.ts`, verifyKeyBinding(): "no KB-JWT: refused, whatever else is right"; "signed by another key"; the 23 cases "… → refused" (audience, nonce, time, sd_hash, typ, alg); "made for other disclosures: more, fewer, another order, another credential"
  - `crypto-core` `npm run demo:binding`, sections KB-JWT WRONG KEY, WRONG NONCE, WRONG AUD, CHANGED DISCLOSURES, STALE (rejected) and NO KB-JWT (rejected)
- **Run:** `cd crypto-core; npx vitest run test/key-binding.test.ts; npm run demo:binding`

**Expected:** All pass. (The wallet presents from Sprint 3 on; this is the library.)

| Result                       | Date, commit and outcome of the run | Evidence file          | Jira bug |
| ---------------------------- | ----------------------------------- | ---------------------- | -------- |
| Automated: ☐ passed ☐ failed |                                     | `s2-e2e-TC-E2E-39.png` |          |

#### TC-E2E-40 Lost credential response, re-delivery

- **Type:** Negative, **Automated** · **Requirements:** NFR-01, FR-WAL-06
- **Where:**
  - `scripts/evidence/s2-openid4vci.ps1`, sections REDELIVERY SAME KEY (same jti, new salts), REDELIVERY LIMIT (4th refused), REVOKED THEN REQUEST (refused)
  - `backend/test/openid4vci.test.ts`, re-delivery (Decision 032)
  - `backend/test/wallet-receive.test.ts`: "the credential response is lost: the wallet asks again and stores the one credential"
  - `wallet/test/receive-flow.test.ts`, a lost credential response (Decision 032)
- **Run:** Run the script; `cd backend; npx vitest run --project fast test/openid4vci.test.ts test/wallet-receive.test.ts`; `cd wallet; npx jest test/receive-flow.test.ts -t "a lost credential response"`

**Expected:** The same credential once more (same id, new salts), stored once; the 4th request is refused.

| Result                       | Date, commit and outcome of the run | Evidence file          | Jira bug |
| ---------------------------- | ----------------------------------- | ---------------------- | -------- |
| Automated: ☐ passed ☐ failed |                                     | `s2-e2e-TC-E2E-40.png` |          |

#### TC-E2E-41 Status answer tampered

- **Type:** Negative, **Automated** · **Requirements:** NFR-01, NFR-06
- **Where:**
  - `scripts/evidence/s2-status-batch.ps1`, sections SIGNATURE VERIFIED and TAMPERED RESPONSE (rejected by the client)
  - `wallet/test/status-client.test.ts`, the signed answer: "a tampered payload (revoked → valid) → refused", "a tampered header → refused", "another key under the same kid → refused"
  - `crypto-core/test/jwt.test.ts`, verifyJwt(): "a changed header, payload or signature"
- **Run:** Run the script; `cd wallet; npx jest test/status-client.test.ts -t "the signed answer"`; `cd crypto-core; npx vitest run test/jwt.test.ts`

**Expected:** Refused; the last status stays.

| Result                       | Date, commit and outcome of the run | Evidence file          | Jira bug |
| ---------------------------- | ----------------------------------- | ---------------------- | -------- |
| Automated: ☐ passed ☐ failed |                                     | `s2-e2e-TC-E2E-41.png` |          |

#### TC-E2E-42 Status answer replayed

- **Type:** Negative, **Automated** · **Requirements:** NFR-01, NFR-06
- **Where:**
  - `scripts/evidence/s2-status-batch.ps1`, section REPLAYED RESPONSE (rejected by the client)
  - `wallet/test/status-client.test.ts`, the signed answer: "a replayed answer is refused: its nonce was for an earlier request"
- **Run:** Run the script; the wallet tests of TC-E2E-41

**Expected:** `wrong-nonce`; the real answer is believed.

| Result                       | Date, commit and outcome of the run | Evidence file          | Jira bug |
| ---------------------------- | ----------------------------------- | ---------------------- | -------- |
| Automated: ☐ passed ☐ failed |                                     | `s2-e2e-TC-E2E-42.png` |          |

#### TC-E2E-43 Subscription with the wrong holder key

- **Type:** Negative, **Automated** · **Requirements:** FR-BAK-01, NFR-06, NFR-08
- **Where:**
  - `scripts/evidence/s2-status-events.ps1`, section WRONG KEY (rejected)
  - `backend/test/status-events.test.ts`, subscribing: "wrong key, pending, never signed, unknown, other issuer, malformed: identical answers"; "a proof with signed by another key is rejected"
- **Run:** Run the script; `cd backend; npx vitest run --project fast test/status-events.test.ts -t "subscribing"`

**Expected:** Rejected with the same answer as for an unknown credential; no event.

| Result                       | Date, commit and outcome of the run | Evidence file          | Jira bug |
| ---------------------------- | ----------------------------------- | ---------------------- | -------- |
| Automated: ☐ passed ☐ failed |                                     | `s2-e2e-TC-E2E-43.png` |          |

## 7. Further cases, manual (TC-E2E-44 – TC-E2E-51)

Added on 1 Dec 2026. Run them after sections 4 and 5, in this order: TC-E2E-47 to TC-E2E-50 use the credential of E4 from TC-E2E-23. TC-E2E-45 is Automated when there is no second phone.

#### TC-E2E-44 Replaced offer: a new QR code while the old one is in review

- **Type:** Negative · **Requirements:** FR-WAL-06, NFR-06
- **Preconditions:** Wallet onboarded, unlocked, online; note the number of holder keys.
- **Test data:** E9 `STC-00047`

1. Create the credential and the offer, scan, Continue (review).
2. Portal: Generate new QR code, confirm ("The current QR code stops working immediately.").
3. Wallet, still on the old review: Accept, authenticate.
4. Scan the new QR code as far as the review, then Decline.

**Expected:** "This QR code has expired or was already used. Ask the organisation for a new one." under "The credential was not added". Nothing in the list; **the number of holder keys is unchanged** (Diagnostics → Holder keys). The old code is not redeemed: the portal still shows the new QR code as active and the credential as Awaiting wallet. The new code opens the review.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-44.png` |          |

#### TC-E2E-45 Two wallets, one offer

- **Type:** Negative · **Requirements:** FR-WAL-06, NFR-01, NFR-06
- **Preconditions:** Two phones, each with its own onboarded wallet, online; note the number of holder keys on both. **Without a second phone: run the automated test below and tick "Automated".** If a photo of the QR code was needed, delete it afterwards.
- **Test data:** E9 (new QR code)

1. Show the QR code in the portal; scan it with phone A and with phone B, Continue on both (review on both).
2. Accept and authenticate on both as close together as possible.
3. Compare both lists and holder key counts, and the portal.
4. Without a second phone: `cd backend; npx vitest run --project fast test/openid4vci.test.ts -t "concurrent redemptions of one code by two keys"` ("concurrent redemptions of one code by two keys: one token, of the winner’s key").

**Expected:** Exactly **one** phone says "Credential added"; the other says "This QR code has expired or was already used. …", with nothing in its list and its key count unchanged. Portal: accepted once, one Valid credential. Automated: 1 passed, the others skipped.

| Result                              | Actual result / notes | Evidence file          | Jira bug |
| ----------------------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked ☐ Automated |                       | `s2-e2e-TC-E2E-45.png` |          |

#### TC-E2E-46 Issuer key rotation

- **Type:** Positive · **Requirements:** FR-ISS-02, NFR-01, FR-WAL-03
- **Preconditions:** K2 Valid in the wallet; portal: administrator of the bank; keys in file mode (`ISSUER_KEY_SOURCE=file`).
- **Test data:** K2 (issued before), K3 `KYC-REC-0007` (issued after)

1. Wallet: K2 → Technical details: note the Issuer key ID (old).
2. Portal: Issuer keys → Generate new key, confirm; copy the key ID of the Active row (new).
3. Wallet: K2 → Check now.
4. Portal: issue K3 and create the offer; scan and accept it.
5. Wallet: K3 → Technical details.

**Expected:** Issuer keys: the new key Active, the old one Retired. K2: "Last checked just now", still **Valid**, its Issuer key ID is still the old one. K3: added, Valid, its **Issuer key ID is the new one**. (The status answer is signed by the new key already; the rotation is not undone by the reset.)

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-46.png` |          |

#### TC-E2E-47 Organisation isolation

- **Type:** Negative · **Requirements:** FR-ISS-01, NFR-06, NFR-08
- **Preconditions:** Portal: as the employer’s officer open the credential of E4 and its holder, and keep both addresses; sign out; sign in as the **bank’s officer**.
- **Test data:** E4 (credential and holder of the employer)

1. Open `/credentials/<id of E4’s credential>`.
2. Open `/credentials/<id>/offer` and `/credentials/<id>/reissue`.
3. Open `/holders/<id of E4’s holder>`.
4. Search STC-00037 in Holders and Credentials.

**Expected:** "Credential not found" for the first three ("This credential does not exist, or it belongs to another organisation."), "Holder not found" for the holder, nothing in the searches. **The same as for an id that does not exist; no name, status or number is shown.**

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-47.png` |          |

#### TC-E2E-48 An officer tries to revoke

- **Type:** Negative · **Requirements:** FR-ISS-03, NFR-06
- **Preconditions:** Portal: **officer** of the employer; E4 Valid.
- **Test data:** E4; its credential id

1. Open the credential: look at Revoke; click it.
2. The same in the actions menu of the Credentials table.
3. Direct call: run the script of section 3.8 with the credential’s id.
4. Reload the credential in the portal; Check now in the wallet.

**Expected:** Revoke is shown disabled with "Only administrators can revoke credentials" and does nothing. The script prints **403 FORBIDDEN**. The credential is still Valid in portal and wallet, its history unchanged.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-48.png` |          |

#### TC-E2E-49 Reissue with changed details

- **Type:** Positive · **Requirements:** FR-ISS-03, FR-BAK-01, FR-WAL-04, FR-WAL-06
- **Preconditions:** E4 Valid in the wallet, wallet open on Credentials; portal: officer of the employer.
- **Test data:** E4 `STC-00037`; new designation: "Senior Officer" (or another than now)

1. Portal: Holders → STC-00037 → Edit details: change Designation, Save changes.
2. Notice about the active credential → Reissue credential: reason "The holder’s details changed", look at the comparison.
3. Confirm and reissue.
4. Wallet: scan the new QR code, accept.
5. Open the new and the old credential.

**Expected:** Comparison: Designation is marked Changed, nothing else. Wallet: live "… was replaced by a newer version"; the new credential has the **new designation**, Valid; the old one shows **Replaced** and still the old value. Portal: the two are linked (Replaces / Replaced by).

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-49.png` |          |

#### TC-E2E-50 Remove from the wallet, then reissue

- **Type:** Positive · **Requirements:** FR-WAL-04, FR-WAL-07, FR-WAL-03, FR-ISS-03
- **Preconditions:** The new credential of TC-E2E-49 is Valid in the wallet; note the number of holder keys (B).
- **Test data:** E4

1. Wallet: new credential → Remove credential → Remove; **cancel** the authentication.
2. Again, and authenticate.
3. Portal: look at the credential.
4. Portal: Reissue, reason "The holder’s wallet was lost or compromised"; create the offer.
5. Wallet: scan and accept.

**Expected:** Cancelled: it is still there. Then "Credential removed", holder keys B − 1. The portal **still says Valid** (removing is not told to the issuer). After the reissue: old one Replaced in the portal, no message in the wallet (it does not hold it); the replacement is received, Valid, holder keys B.

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-50.png` |          |

#### TC-E2E-51 Credential with a portrait

- **Type:** Positive · **Requirements:** FR-ISS-01, FR-WAL-06, FR-WAL-03, NFR-07
- **Preconditions:** Portal: officer of the employer; wallet online over Wi-Fi. **A drawing or a photo of an object, never of a real person**.
- **Test data:** New holder `STC-90001` (if it exists from an earlier run: the next number); every other detail invented; a JPEG or PNG of several MB

1. Holders → Register holder: fill in the form, choose the photograph, note the size it reports, register.
2. Issue the credential; preview: "Photograph on record".
3. Create the offer, scan; the review lists the photograph by name only.
4. Accept; note the seconds of "Adding your credential…".
5. Detail → Other details: the thumbnail; tap it, close it.

**Expected:** The portal reduces the photo to at most 40 KB ("Photograph ready: … KB."). The receive completes over Wi-Fi; the success screen says that a photo is included; in the detail the photo is the right one, full size on tap, closed again. Offered as "You choose what to share".

| Result                  | Actual result / notes | Evidence file          | Jira bug |
| ----------------------- | --------------------- | ---------------------- | -------- |
| ☐ Pass ☐ Fail ☐ Blocked |                       | `s2-e2e-TC-E2E-51.png` |          |

## 8. Traceability

Short names only; the exact wording of the requirements is in the mid-point report (verify).

| Requirement | Short name                                       | Manual cases                                                                                                                                                                                                                          | Automated cases                                                                        |
| ----------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| FR-BAK-01   | Status change notifications (push and pull)      | TC-E2E-18, TC-E2E-19, TC-E2E-20, TC-E2E-49                                                                                                                                                                                            | TC-E2E-43                                                                              |
| FR-ISS-01   | Issuing credentials to holders                   | TC-E2E-01, TC-E2E-02, TC-E2E-03, TC-E2E-08, TC-E2E-47, TC-E2E-51                                                                                                                                                                      | –                                                                                      |
| FR-ISS-02   | Signed SD-JWT credentials                        | TC-E2E-01, TC-E2E-02, TC-E2E-03, TC-E2E-11, TC-E2E-13, TC-E2E-46                                                                                                                                                                      | –                                                                                      |
| FR-ISS-03   | Status management: revoke, reissue               | TC-E2E-08, TC-E2E-09, TC-E2E-18, TC-E2E-19, TC-E2E-25, TC-E2E-34, TC-E2E-48, TC-E2E-49, TC-E2E-50                                                                                                                                     | –                                                                                      |
| FR-VER-02   | Verification of credentials                      | –                                                                                                                                                                                                                                     | TC-E2E-39                                                                              |
| FR-WAL-03   | Holder control: stored and viewed in the wallet  | TC-E2E-05, TC-E2E-07, TC-E2E-12, TC-E2E-13, TC-E2E-14, TC-E2E-15, TC-E2E-21, TC-E2E-46, TC-E2E-50, TC-E2E-51                                                                                                                          | –                                                                                      |
| FR-WAL-04   | Recovery by reissue                              | TC-E2E-19, TC-E2E-49, TC-E2E-50                                                                                                                                                                                                       | –                                                                                      |
| FR-WAL-06   | Receiving credentials from an offer (OpenID4VCI) | TC-E2E-04, TC-E2E-05, TC-E2E-06, TC-E2E-07, TC-E2E-10, TC-E2E-11, TC-E2E-22, TC-E2E-23, TC-E2E-24, TC-E2E-25, TC-E2E-27, TC-E2E-28, TC-E2E-29, TC-E2E-30, TC-E2E-31, TC-E2E-32, TC-E2E-33, TC-E2E-44, TC-E2E-45, TC-E2E-49, TC-E2E-51 | TC-E2E-40                                                                              |
| FR-WAL-07   | Wallet lock and authentication                   | TC-E2E-06, TC-E2E-10, TC-E2E-32, TC-E2E-50                                                                                                                                                                                            | –                                                                                      |
| NFR-01      | Standards and cryptography                       | TC-E2E-04, TC-E2E-14, TC-E2E-45, TC-E2E-46                                                                                                                                                                                            | TC-E2E-35, TC-E2E-36, TC-E2E-37, TC-E2E-38, TC-E2E-39, TC-E2E-40, TC-E2E-41, TC-E2E-42 |
| NFR-03      | Offline use                                      | TC-E2E-16, TC-E2E-17, TC-E2E-31, TC-E2E-33                                                                                                                                                                                            | –                                                                                      |
| NFR-06      | Security                                         | TC-E2E-22, TC-E2E-23, TC-E2E-24, TC-E2E-26, TC-E2E-27, TC-E2E-33, TC-E2E-44, TC-E2E-45, TC-E2E-47, TC-E2E-48                                                                                                                          | TC-E2E-35, TC-E2E-36, TC-E2E-37, TC-E2E-38, TC-E2E-39, TC-E2E-41, TC-E2E-42, TC-E2E-43 |
| NFR-07      | Performance                                      | TC-E2E-51                                                                                                                                                                                                                             | –                                                                                      |
| NFR-08      | Privacy (PDPA)                                   | TC-E2E-05, TC-E2E-15, TC-E2E-26, TC-E2E-34, TC-E2E-47                                                                                                                                                                                 | TC-E2E-43                                                                              |

## 9. Summary

To be filled by the tester. **Not filled yet.**

| Type              | Cases  | Pass | Fail | Blocked | Automated: passed | Automated: failed | Not run |
| ----------------- | ------ | ---- | ---- | ------- | ----------------- | ----------------- | ------- |
| Positive          | 25     |      |      |         | –                 | –                 |         |
| Negative (manual) | 17     |      |      |         | –                 | –                 |         |
| Automated         | 9      | –    | –    | –       |                   |                   |         |
| **Total**         | **51** |      |      |         |                   |                   |         |

**Conclusion:** …

## 10. Issues

| Jira bug | Test case | Severity | Short description | Status | Retested (date, result) |
| -------- | --------- | -------- | ----------------- | ------ | ----------------------- |
|          |           |          |                   |        |                         |
|          |           |          |                   |        |                         |
|          |           |          |                   |        |                         |
