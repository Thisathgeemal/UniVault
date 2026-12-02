# Evidence guide: verification requests (S3)

What to do for each screenshot (Decision 041, [verification-sessions-api.md](../../api/verification-sessions-api.md)). Save each one in this folder under the file name given.

## Before you start

1. Backend: `cd backend; npm run db:seed; npm run keys:init` (`db:seed` also applies migration 0017; `keys:init` creates the missing verifier and platform keys). In `backend/.env`, `PUBLIC_BASE_URL` must be the PC's **LAN address**, e.g. `http://192.168.1.3:4000` (PowerShell `ipconfig`: the IPv4 address of the Wi-Fi
   adapter; never `localhost`: it goes into the QR code, the `client_id`, the attestation and the metadata). Then `npm run dev` (restart it after `keys:init` or a change of `.env`). Check: `curl.exe http://<LAN address>:4000/.well-known/univault-platform` shows `"platform":"http://<LAN address>:4000"`.
2. Verifier portal: `cd verifier-portal; npm run dev` (http://localhost:5174).
3. Logins (synthetic, **development only**): `officer@ceylon-mobile.example`, `admin@lanka-talent-bridge.example`.
4. Never show a password. The QR code may be shown: it has ended when the picture is published.
5. For "Opened on the holder's phone": scan the code with the wallet (below), or copy the `request_uri` from any QR reader and open it (decoded) with `curl.exe`. The wallet cannot answer yet.
6. Wallet: create `wallet/.env` (copy `.env.example`) with `EXPO_PUBLIC_API_BASE_URL=http://<the same LAN address>:4000/api/v1`: exactly the backend's `PUBLIC_BASE_URL` plus `/api/v1`. Without it every request is "UniVault can't check this request"; with another address (or `localhost`) it is
   "We can't confirm who is asking". Then **restart Metro with a clear cache**: stop it and run `cd wallet; npx expo start -c` (`EXPO_PUBLIC_*` values are read when Metro starts; reloading the app is not enough). The wallet fetches the platform key at every check, so `keys:init` needs no
   wallet restart. Phone and PC on the same Wi-Fi, firewall open for TCP 4000 and 8081. The holder has an Employment credential (issuer portal) and no KYC credential.
7. If the wallet still refuses: development builds show **Details** under the message with the failed check (e.g. `wallet-api-base-url`: step 6; `request-uri-platform` or `client-id-platform`: the two addresses differ; `platform-keys-other-platform`: `PUBLIC_BASE_URL` is not the wallet's address;
   `attestation-key-unknown`: restart the backend after `keys:init`). The codes are in `RequestCheck` (`wallet/src/verifier/verifier-identity.ts`).
8. The wallet blocks screenshots in release builds only; take these in Expo Go.

## Screenshots

| #   | File name                             | What to do                                                                                    | What must be visible                                                                                          |
| --- | ------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-verify-choose.png`                | New verification, choose a template                                                           | The enabled templates as cards with purpose and attributes, one selected                                      |
| 2   | `s3-verify-waiting.png`               | Start verification                                                                            | QR code, countdown, "Waiting for the holder…"                                                                 |
| 3   | `s3-verify-fullscreen.png`            | Show full screen                                                                              | Large QR code and countdown                                                                                   |
| 4   | `s3-verify-opened.png`                | Fetch the `request_uri` (step 5 above)                                                        | "Opened on the holder's phone"                                                                                |
| 5   | `s3-verify-cancel.png`                | Cancel verification                                                                           | The confirmation                                                                                              |
| 6   | `s3-verify-cancelled.png`             | Confirm                                                                                       | "Verification cancelled", no QR code                                                                          |
| 7   | `s3-verify-expired.png`               | Start again and wait 5 minutes                                                                | "This QR code has expired"                                                                                    |
| 8   | `s3-verify-none.png`                  | Disable all templates as an administrator, New verification                                   | "No template is enabled" (enable them again)                                                                  |
| 9   | `s3-verify-sinhala.png`               | Language: Sinhala                                                                             | The page with a QR code in Sinhala                                                                            |
| 10  | `s3-verification-request-session.png` | `powershell -ExecutionPolicy Bypass -File scripts/evidence/s3-verification-request.ps1`       | SESSION CREATED and QR CONTENT                                                                                |
| 11  | `s3-verification-request-object.png`  | The same run                                                                                  | REQUEST OBJECT with "verified" checks                                                                         |
| 12  | `s3-verification-request-refused.png` | The same run                                                                                  | NONCE UNIQUE, EXPIRED SESSION, TEMPLATE NOT ENABLED, LEAK CHECK, "All sections returned …"                    |
| 13  | `s3-wallet-request-employment.png`    | Agency: Employment verification; scan with the wallet                                         | Name, host, badge, purpose, three claims with Required, the Employment credential, time left                  |
| 14  | `s3-wallet-request-no-match.png`      | Phone shop: Age verification; scan                                                            | "You don't have a matching credential.", Continue off                                                         |
| 15  | `s3-wallet-request-unverified.png`    | `npm run org:unverify -- agency-a` (backend stopped), start again, scan                       | The warning instead of the badge (`org:verify` afterwards)                                                    |
| 16  | `s3-wallet-request-continue.png`      | Continue on 13                                                                                | The consent: "Check what you share", the three claims with their values, "Only these details will be shared." |
| 17  | `s3-wallet-share-auth.png`            | Share on 16                                                                                   | The PIN prompt (or fingerprint) with "Confirm it's you to share these details"                                |
| 18  | `s3-wallet-shared.png`                | Authenticate                                                                                  | "Shared with Lanka Talent Bridge (Demo)"; the portal's live screen shows "Verification successful"            |
| 19  | `s3-wallet-share-history.png`         | History tab, then the entry                                                                   | "Shared with …", the claim NAMES only and "Only the names of the details are kept here"                       |
| 20  | `s3-wallet-share-expired.png`         | Open a request, wait until the portal shows it expired, then Share                            | "This request has expired or is no longer valid", nothing technical                                           |
| 21  | `s3-wallet-request-declined.png`      | Decline                                                                                       | The scanner, "Declined. Nothing was shared."                                                                  |
| 22  | `s3-wallet-request-ended.png`         | Cancel in the portal, then scan the old code (a photo of it)                                  | "This request is no longer available"                                                                         |
| 23  | `s3-wallet-request-untrusted.png`     | Set the wallet's `EXPO_PUBLIC_API_BASE_URL` to another address, restart Metro with `-c`, scan | "We can't confirm who is asking", no name                                                                     |
| 24  | `s3-wallet-request-sinhala.png`       | Wallet in Sinhala, 13 again                                                                   | The Sinhala name and labels                                                                                   |
| 25  | `s3-wallet-request-locked.png`        | Lock the wallet on 13, unlock                                                                 | "No request to show"                                                                                          |
