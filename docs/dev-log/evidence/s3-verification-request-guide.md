# Evidence guide: verification requests (S3)

What to do for each screenshot (Decision 041, [verification-sessions-api.md](../../api/verification-sessions-api.md)). Save each one in this folder under the file name given.

## Before you start

1. `cd backend; npm run db:seed; npm run keys:init; npm run dev` (http://localhost:4000; `db:seed` also applies migration 0017) and `cd verifier-portal; npm run dev` (http://localhost:5174).
2. Logins (synthetic, **development only**): `officer@ceylon-mobile.example`, `admin@lanka-talent-bridge.example`.
3. Never show a password. The QR code may be shown: it has ended when the picture is published.
4. For "Opened on the holder's phone": scan the code with any QR reader, copy the `request_uri`, and open it (decoded) in a browser or with `curl.exe`. The wallet cannot answer yet.

## Screenshots

| #   | File name                             | What to do                                                                              | What must be visible                                                                       |
| --- | ------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 1   | `s3-verify-choose.png`                | New verification, choose a template                                                     | The enabled templates as cards with purpose and attributes, one selected                   |
| 2   | `s3-verify-waiting.png`               | Start verification                                                                      | QR code, countdown, "Waiting for the holder…"                                              |
| 3   | `s3-verify-fullscreen.png`            | Show full screen                                                                        | Large QR code and countdown                                                                |
| 4   | `s3-verify-opened.png`                | Fetch the `request_uri` (step 4 above)                                                  | "Opened on the holder's phone"                                                             |
| 5   | `s3-verify-cancel.png`                | Cancel verification                                                                     | The confirmation                                                                           |
| 6   | `s3-verify-cancelled.png`             | Confirm                                                                                 | "Verification cancelled", no QR code                                                       |
| 7   | `s3-verify-expired.png`               | Start again and wait 5 minutes                                                          | "This QR code has expired"                                                                 |
| 8   | `s3-verify-none.png`                  | Disable all templates as an administrator, New verification                             | "No template is enabled" (enable them again)                                               |
| 9   | `s3-verify-sinhala.png`               | Language: Sinhala                                                                       | The page with a QR code in Sinhala                                                         |
| 10  | `s3-verification-request-session.png` | `powershell -ExecutionPolicy Bypass -File scripts/evidence/s3-verification-request.ps1` | SESSION CREATED and QR CONTENT                                                             |
| 11  | `s3-verification-request-object.png`  | The same run                                                                            | REQUEST OBJECT with "verified" checks                                                      |
| 12  | `s3-verification-request-refused.png` | The same run                                                                            | NONCE UNIQUE, EXPIRED SESSION, TEMPLATE NOT ENABLED, LEAK CHECK, "All sections returned …" |
