# Evidence guide: the live verification screen (S3, part 2)

What to do for each screenshot of the verifier portal's live screen and Active verifications (Decision 042, [verifier-portal.md](../../frontend/verifier-portal.md) §6, [verification-sessions-api.md](../../api/verification-sessions-api.md) §2–§4). Save each one
in this folder under the file name given (`s3-vwait-*.png`).

## Before you start

1. Backend as in [s3-verification-request-guide.md](s3-verification-request-guide.md) steps 1 and 6 (`db:seed`, `keys:init`, `PUBLIC_BASE_URL` and the wallet's `EXPO_PUBLIC_API_BASE_URL` on the same LAN address, Metro restarted with `-c`), then
   `cd backend; npm run dev`. **No development flag is needed any more:** the backend checks every presentation itself (`verifyPresentationForSession()`, [presentation-verification.md](../../verification/presentation-verification.md)); the former
   `DEV_SIMULATE_VERIFICATION` route was removed on 2 Dec 2026 (an old value in a shell or `.env` is ignored).
2. `cd verifier-portal; npm run dev` (http://localhost:5174). Logins (synthetic, development only, [backend/seed-data/README.md](../../../backend/seed-data/README.md)): `officer@lanka-talent-bridge.example` (Employment verification) and
   `admin@lanka-talent-bridge.example`; the password is the seed password (never show it).
3. **The wallet can share now** (2 Dec 2026, [mobile-wallet.md](../../frontend/mobile-wallet.md) §31): screenshots 6 and 7 can be taken with the phone (an Employment credential in the wallet; Continue, Share, PIN). Without a phone, a presentation is sent by
   **`scripts/evidence/s3-present.mjs`**, which acts as a wallet: it receives a new synthetic Employment credential of Serendib Trading through the real
   OpenID4VCI endpoints (own generated key), fetches the request of the QR code and answers it with a real presentation and key-binding JWT. Read the `request_uri` of the QR code with any QR reader app on a phone (the wallet is not needed for these screenshots).

### PowerShell: a presentation

**Do it within the 5 minutes the session lives.** After its end the answer is refused and the session is `expired`.

```powershell
cd D:\FYP\univault
$env:SEED_STAFF_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Seed password' -AsSecureString)).Password
node scripts/evidence/s3-present.mjs "<request_uri of the QR code>" verified   # or: extra, revoked
Remove-Item Env:SEED_STAFF_PASSWORD
```

| Mode       | What it sends                                                        | Portal                                                                                      |
| ---------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `verified` | The template's three claims                                          | "Verification successful"                                                                   |
| `extra`    | One claim more (`department`): over-disclosure (Decision 044)        | "Verification failed", "More details were shared than this check asks for." (`extra_claim`) |
| `revoked`  | The employer's admin revokes the new credential first, then presents | "Verification failed", "The credential has been revoked by its issuer."                     |

It prints the steps and HTTP statuses only (never the credential, a disclosure, the nonce or the state). The check takes a moment: "Checking response…" (`response_received`) is usually gone before the next poll, so it has no screenshot of its own any
more. Fetching the request counts as one of its three fetches. Never put the password, a token or the request_uri in a screenshot.

## Screenshots

| #   | File name                    | What to do                                                                                                                                       | What must be visible                                                                                                                           |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-vwait-list-empty.png`    | Officer: Active verifications, nothing started                                                                                                   | "No verification in progress", **Start verification**; "No verification ended in the last 24 hours."                                           |
| 2   | `s3-vwait-waiting.png`       | New verification → Employment verification → Start verification                                                                                  | Template name, start time, reference, badge "Waiting", steps (1 current), QR code, countdown, Cancel                                           |
| 3   | `s3-vwait-opened.png`        | Scan the QR code with the wallet                                                                                                                 | Badge "Opened", step 2, "Opened on the holder's phone – the wallet opened the request", the QR code still there                                |
| 4   | `s3-vwait-declined.png`      | Decline in the wallet                                                                                                                            | Red panel with the hand icon, "The holder declined to share", no QR code, the heading focused, **Start new verification**                      |
| 5   | (none)                       | "Checking response…" lasts only while the backend checks (a moment)                                                                              | Shown by `verifier-portal/test/verify.test.tsx` instead                                                                                        |
| 6   | `s3-vwait-verified.png`      | Start again; `s3-present.mjs` with this code's request_uri and `verified`; then **View result**                                                  | Green panel, "Verification successful", **View result** (it opens the result page: [s3-response-result-guide.md](s3-response-result-guide.md)) |
| 7   | `s3-vwait-rejected.png`      | Start again, `s3-present.mjs` with `revoked`                                                                                                     | Red panel, "Verification failed", "The credential has been revoked by its issuer."                                                             |
| 8   | `s3-vwait-cancel-dialog.png` | Start again, **Cancel verification**                                                                                                             | The in-page dialog "Cancel this verification?"                                                                                                 |
| 9   | `s3-vwait-cancelled.png`     | Confirm                                                                                                                                          | Amber panel with the ban icon, "Verification cancelled", no QR code                                                                            |
| 10  | `s3-vwait-expired.png`       | Start again and wait 5 minutes (the countdown turns amber in the last minute)                                                                    | "This request expired", no QR code                                                                                                             |
| 11  | `s3-vwait-list.png`          | Start one more (leave it running); Active verifications                                                                                          | One row in progress (time left), the ended ones with their badges and end times, "Started by …"                                                |
| 12  | `s3-vwait-list-live.png`     | Open the running row                                                                                                                             | The live screen without the QR code: "The QR code can't be shown again", Cancel, Back to active verifications                                  |
| 13  | `s3-vwait-reconnecting.png`  | On a running live screen stop the backend (Ctrl+C), wait 10 s; then start it again                                                               | "Reconnecting… The status shown may be out of date." with the last state; it disappears after the restart                                      |
| 14  | `s3-vwait-not-found.png`     | Open `http://localhost:5174/sessions/00000000-0000-4000-8000-000000000000`                                                                       | "Session not found", Back to active verifications                                                                                              |
| 15  | `s3-vwait-mobile.png`        | DevTools device toolbar, 360 × 780, a running live screen                                                                                        | Everything readable, no sideways scrolling                                                                                                     |
| 16  | `s3-vwait-sinhala.png`       | Language: සිංහල, a live screen and a result                                                                                                       | The steps, badge and panel in Sinhala                                                                                                          |
| 17  | `s3-vwait-tests.png`         | `cd verifier-portal; npm run test:coverage`                                                                                                      | 135 passed, coverage above the thresholds                                                                                                      |
| 18  | `s3-vwait-result-api.png`    | After 6: `GET /api/v1/verifier/sessions/<id>/result` with the officer's token (PowerShell `Invoke-RestMethod`; the id from Active verifications) | `outcome: accepted`, five checks `passed`, `disclosedClaims`, `retentionExpiresAt`; **blur the claim values**                                  |

Screen reader check (optional, NVDA): on screenshot 3 the change is read once ("Opened on the holder's phone"); the countdown is read only with one minute left and at the end; on 4 the focus lands on the heading.
