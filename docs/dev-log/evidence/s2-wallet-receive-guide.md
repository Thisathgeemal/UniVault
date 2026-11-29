# Evidence guide: receiving a credential on the phone (S2, 29 Nov 2026)

The whole flow on a real phone: issuer portal → QR code → wallet → verified and stored
([mobile-wallet.md](../../frontend/mobile-wallet.md) section 24). Save each screenshot in this folder under the file
name given. **Use a synthetic holder.** The portal's QR code holds a one-time code: screenshot it only after it was
used, cancelled or has expired (5 minutes).

## Before you start

1. Phone and PC on the same Wi-Fi (network profile **Private**), firewall rules as in
   [wallet/README.md](../../../wallet/README.md). `ipconfig` → the PC's IPv4 address, e.g. 192.168.1.20.
2. `backend/.env`: `PUBLIC_BASE_URL=http://192.168.1.20:4000` (not localhost), `ISSUER_KEY_PASSPHRASE` set. Then
   `cd backend; npm run dev` (it applies migration 0009 at the first start). Keys and data: `npm run keys:init`,
   `npm run db:seed` if not done.
3. From the phone's browser: `http://192.168.1.20:4000/.well-known/openid-credential-issuer/api/v1/issuers/employer-a`
   shows JSON. If not, the phone cannot reach the PC.
4. **Phone and PC clocks set automatically** (the proof is accepted within 60 seconds).
5. `cd wallet; npm start` (PowerShell, **on mains power**); scan Metro's QR code with Expo Go. `cd issuer-portal; npm run dev`.
6. Portal: an employee with a pending Employment credential.

## Steps

| #   | Step                   | What to do and capture                                                                                                                                   | File name                        |
| --- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| 1   | Tests                  | `cd wallet; npm run test:coverage`: "Tests: 1382 passed", 35 suites, the "All files" row                                                                 | `s2-receive-tests.png`           |
| 2   | RS256 vectors          | `cd crypto-core; npm test`: 454 passed                                                                                                                   | `s2-receive-rs256-tests.png`     |
| 3   | Wallet against backend | `cd backend; npx vitest run --project fast test/wallet-receive.test.ts`: 5 passed                                                                        | `s2-receive-integration.png`     |
| 3a  | RS256 on the phone     | Settings → Diagnostics → Signature check (RS256) → Run: Pass, "6 of 6", the average time                                                                 | `s2-receive-rs256-phone.png`     |
| 4   | Review                 | Portal: Create wallet offer. Phone: Scan → Continue: organisation, host, claim names, Accept and Decline                                                 | `s2-receive-review.png`          |
| 5   | Decline                | Decline: back at the scanner; the portal still says waiting                                                                                              | `s2-receive-decline.png`         |
| 6   | Authentication         | Scan again → Accept: fingerprint or PIN with "Accept credential"                                                                                         | `s2-receive-auth.png`            |
| 7   | Adding                 | "Adding your credential…" (short: a screen recording is easiest)                                                                                         | `s2-receive-adding.png`          |
| 8   | Added                  | "Credential added" with the values and the badges                                                                                                        | `s2-receive-added.png`           |
| 9   | View credential        | Detail, status Valid                                                                                                                                     | `s2-receive-detail.png`          |
| 10  | Portal                 | The offer screen says collected; the credential is Valid; the dashboard's issued count rose                                                              | `s2-receive-portal-redeemed.png` |
| 11  | Used code              | Scan the same QR code again (keep a photo of it): "has expired or was already used"                                                                      | `s2-receive-used.png`            |
| 12  | Cancelled offer        | New offer, Continue, cancel it in the portal, Accept: the same message                                                                                   | `s2-receive-cancelled.png`       |
| 13  | No connection          | Continue with the backend stopped: "Couldn’t reach the organisation"; start it, Try again                                                                | `s2-receive-network.png`         |
| 14  | Lock while adding      | New offer: Accept, then at once lock the phone (or Lock now): after the unlock "nothing was saved", or, if it was quicker, the credential is in the list | `s2-receive-lock.png`            |
| 15  | Wrong clock            | Set the phone's clock 10 minutes ahead, new offer, Accept: "Check that the date and time on your phone are right". Set it back                           | `s2-receive-clock.png`           |
| 16  | KYC                    | The same with a bank and a KYC credential: groups and Over 18                                                                                            | `s2-receive-kyc.png`             |
| 17  | Sinhala                | Language Sinhala: review and success                                                                                                                     | `s2-receive-sinhala.png`         |
| 18  | After a restart        | Close the app, open it: the credential is still there                                                                                                    | `s2-receive-restart.png`         |

## After the screenshots

Record the file names and the phone model in the "wallet receive flow" entry of [sprint-2.md](../sprint-2.md), and how long
"Adding your credential…" took. When step 9 and 10 pass, the dev simulate routes can be removed (CLAUDE.md removal note).
