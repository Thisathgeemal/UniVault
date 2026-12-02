# Evidence guide: the live verification screen (S3, part 2)

What to do for each screenshot of the verifier portal's live screen and Active verifications (Decision 042, [verifier-portal.md](../../frontend/verifier-portal.md) §6, [verification-sessions-api.md](../../api/verification-sessions-api.md) §2–§4). Save each one
in this folder under the file name given (`s3-vwait-*.png`).

## Before you start

1. Backend as in [s3-verification-request-guide.md](s3-verification-request-guide.md) steps 1 and 6 (`db:seed`, `keys:init`, `PUBLIC_BASE_URL` and the wallet's `EXPO_PUBLIC_API_BASE_URL` on the same LAN address, Metro restarted with `-c`). Start the backend **with the
   development-only outcome route switched on in this shell only, never in `.env`**:

   ```powershell
   cd backend
   $env:DEV_SIMULATE_VERIFICATION = 'true'
   npm run dev
   ```

   The start-up log has one warning, "DEV_SIMULATE_VERIFICATION=true – development-only simulated verification outcomes are enabled". Close this shell (or `Remove-Item Env:DEV_SIMULATE_VERIFICATION`) when you are done. The backend refuses the flag in production.

2. `cd verifier-portal; npm run dev` (http://localhost:5174). Logins (synthetic, development only, [backend/seed-data/README.md](../../../backend/seed-data/README.md)): `officer@lanka-talent-bridge.example` (Employment verification) and
   `admin@lanka-talent-bridge.example`; the password is the seed password (never show it).
3. The holder's wallet has an Employment credential (issuer portal). The wallet cannot share yet: a **presentation is sent from PowerShell** (below) to bring a session to "Checking response…". Nothing in it is a real credential, and the backend does not check it
   yet (`verifyPresentation()` is the next task).

### PowerShell: a response, then a simulated outcome

**Do all of it within the 5 minutes the session lives.** After its end the answer is refused and the session is `expired`.

```powershell
# 1. Sign in (the password is asked for and not shown)
$api = 'http://localhost:4000/api/v1'
$password = [Net.NetworkCredential]::new('', (Read-Host 'Seed password' -AsSecureString)).Password
$login = Invoke-RestMethod -Method Post -Uri "$api/auth/login" -ContentType 'application/json' `
  -Body (@{ email = 'officer@lanka-talent-bridge.example'; password = $password; portal = 'verifier' } | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.accessToken)" }

# 2. As a wallet would: fetch the request of the QR code and answer it (read the request_uri with any QR reader app)
$requestUri = Read-Host 'request_uri of the QR code'
$raw = Invoke-WebRequest -Uri $requestUri -UseBasicParsing
$jws = [Text.Encoding]::ASCII.GetString($raw.RawContentStream.ToArray())
$part = $jws.Split('.')[1].Replace('-', '+').Replace('_', '/'); $part += '=' * ((4 - $part.Length % 4) % 4)
$request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($part)) | ConvertFrom-Json
Invoke-RestMethod -Method Post -Uri $request.response_uri -ContentType 'application/x-www-form-urlencoded' `
  -Body @{ vp_token = '{"employment-verification":["evidence-only~not-a-credential"]}'; state = $request.state }
# the portal now shows "Checking response…"

# 3. The outcome (development only): the newest session waiting for a check
$session = (Invoke-RestMethod -Uri "$api/verifier/sessions?status=active" -Headers $headers).sessions |
  Where-Object state -eq 'response_received' | Select-Object -First 1
Invoke-RestMethod -Method Post -Uri "$api/dev/verification-sessions/$($session.id)/simulate-outcome" -Headers $headers `
  -ContentType 'application/json' -Body '{"outcome":"verified"}'
# or: -Body '{"outcome":"rejected","reasonCode":"issuer_not_accepted"}'
```

The screen shows only a short reference; the full id comes from the list (step 3). Fetching the request in step 2 counts as one of its three fetches. Never put the password, the token or the request_uri in a screenshot.

## Screenshots

| #   | File name                    | What to do                                                                         | What must be visible                                                                                                      |
| --- | ---------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-vwait-list-empty.png`    | Officer: Active verifications, nothing started                                     | "No verification in progress", **Start verification**; "No verification ended in the last 24 hours."                      |
| 2   | `s3-vwait-waiting.png`       | New verification → Employment verification → Start verification                    | Template name, start time, reference, badge "Waiting", steps (1 current), QR code, countdown, Cancel                      |
| 3   | `s3-vwait-opened.png`        | Scan the QR code with the wallet                                                   | Badge "Opened", step 2, "Opened on the holder's phone – the wallet opened the request", the QR code still there           |
| 4   | `s3-vwait-declined.png`      | Decline in the wallet                                                              | Red panel with the hand icon, "The holder declined to share", no QR code, the heading focused, **Start new verification** |
| 5   | `s3-vwait-checking.png`      | Start again; PowerShell steps 1 and 2 with this code's request_uri                 | Badge "Checking", step 3, "Checking response…" with the spinner                                                           |
| 6   | `s3-vwait-verified.png`      | PowerShell step 3 with `verified`; hover **View result**                           | Green panel, "Verification successful", the tooltip "Available in the next release"                                       |
| 7   | `s3-vwait-rejected.png`      | Start again, steps 1–3 with `rejected` and `issuer_not_accepted`                   | Red panel, "Verification failed", "The credential was issued by an organisation this check does not accept."              |
| 8   | `s3-vwait-cancel-dialog.png` | Start again, **Cancel verification**                                               | The in-page dialog "Cancel this verification?"                                                                            |
| 9   | `s3-vwait-cancelled.png`     | Confirm                                                                            | Amber panel with the ban icon, "Verification cancelled", no QR code                                                       |
| 10  | `s3-vwait-expired.png`       | Start again and wait 5 minutes (the countdown turns amber in the last minute)      | "This request expired", no QR code                                                                                        |
| 11  | `s3-vwait-list.png`          | Start one more (leave it running); Active verifications                            | One row in progress (time left), the ended ones with their badges and end times, "Started by …"                           |
| 12  | `s3-vwait-list-live.png`     | Open the running row                                                               | The live screen without the QR code: "The QR code can't be shown again", Cancel, Back to active verifications             |
| 13  | `s3-vwait-reconnecting.png`  | On a running live screen stop the backend (Ctrl+C), wait 10 s; then start it again | "Reconnecting… The status shown may be out of date." with the last state; it disappears after the restart                 |
| 14  | `s3-vwait-not-found.png`     | Open `http://localhost:5174/sessions/00000000-0000-4000-8000-000000000000`         | "Session not found", Back to active verifications                                                                         |
| 15  | `s3-vwait-mobile.png`        | DevTools device toolbar, 360 × 780, a running live screen                          | Everything readable, no sideways scrolling                                                                                |
| 16  | `s3-vwait-sinhala.png`       | Language: සිංහල, a live screen and a result                                         | The steps, badge and panel in Sinhala                                                                                     |
| 17  | `s3-vwait-tests.png`         | `cd verifier-portal; npm run test:coverage`                                        | 135 passed, coverage above the thresholds                                                                                 |

Screen reader check (optional, NVDA): on screenshot 3 the change is read once ("Opened on the holder's phone"); the countdown is read only with one minute left and at the end; on 4 the focus lands on the heading.
