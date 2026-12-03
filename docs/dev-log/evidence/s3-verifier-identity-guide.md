# Evidence guide: who asks and why (S3, verifier identity and purpose)

What to do for each screenshot (Decision 046, [mobile-wallet.md](../../frontend/mobile-wallet.md) §30.1, [verifier-identity.md](../../security/verifier-identity.md) §1.1–§1.2). Save each one in this folder under the file name given.

## Before you start

1. Follow steps 1–8 of [s3-verification-request-guide.md](s3-verification-request-guide.md) (backend on the LAN address with `db:seed` and `keys:init`, verifier portal, wallet with `EXPO_PUBLIC_API_BASE_URL`, Expo Go).
2. Restart the backend after pulling this change: requests now carry `univault_purpose`. Restart Metro with `npx expo start -c` so the wallet has the new words.
3. Logins (synthetic, **development only**): `admin@lanka-talent-bridge.example` (verified; employment), `officer@ceylon-mobile.example` (phone shop; age 18+), the bank's verifier staff for KYC. Never show a password.
4. The holder's wallet has an Employment credential and a KYC credential (issuer portal), so that Continue is available.
5. For the unverified screenshot: `cd backend; npm run org:unverify -- agency-a --by evidence` (backend stopped with PGlite), start it again; afterwards `npm run org:verify -- agency-a --by evidence`.
6. The wallet blocks screenshots in release builds only; take these in Expo Go. The QR code may be shown: it has ended when the picture is published.

## Screenshots

| #   | File name                   | What to do                                                                                                                                  | What must be visible                                                                                                                                                                                            |
| --- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-vid-verified.png`       | Lanka Talent Bridge: New verification, Employment verification; scan with the wallet                                                        | The review screen: "Lanka Talent Bridge (Demo)" large, "Legal name: …", the host, "Verified by UniVault", Purpose "Confirm your employment details", "Asks for: Employment credential" with three claim names   |
| 2   | `s3-vid-unverified.png`     | Step 5 above (unverify), then the same as 1                                                                                                 | The warning "This organisation hasn't been verified by UniVault" (amber), no badge; the rest as in 1                                                                                                            |
| 3   | `s3-vid-purpose-kyc.png`    | The bank's verifier portal: New verification, KYC verification; scan                                                                        | Purpose "Confirm your identity", "Asks for: KYC credential" and the six claim names, no values                                                                                                                  |
| 4   | `s3-vid-decline-wallet.png` | On a review screen tap Decline                                                                                                              | Back on the scanner with "Declined. Nothing was shared."                                                                                                                                                        |
| 5   | `s3-vid-decline-portal.png` | The verifier portal's live screen of the session declined in 4                                                                              | The "Declined" panel (the wallet's `access_denied`)                                                                                                                                                             |
| 6   | `s3-vid-expired.png`        | Start a verification, scan it, wait on the review screen until the countdown ends (5 minutes)                                               | "This request has expired. Ask the organisation for a new QR code.", Continue disabled                                                                                                                          |
| 7   | `s3-vid-name-rule.png`      | Verifier portal as `admin@lanka-talent-bridge.example`: Organisation profile, Display name `Lanka Тalent Bridge` (paste a Cyrillic Т), Save | The error on the field: "Don't mix alphabets in a name (for example Latin with Cyrillic or Greek letters). …"; nothing saved. Put the name back afterwards (a change removes the badge: run `org:verify` again) |
| 8   | `s3-vid-tests.png`          | `cd wallet; npx jest test/verification-request-ui.test.tsx test/purpose.test.ts` (PowerShell)                                               | All passed, with the test names "the review screen (Decision 046)" and "nothing leaves the phone before consent"                                                                                                |

## Notes

- **Back without a choice sends nothing:** pressing Back on the review screen leaves the portal's session at "Opened on the holder's phone" until it expires. That is on purpose (mobile-wallet.md §30.1); a screenshot is optional.
- **Mixed-alphabet caution in the wallet:** the backend refuses such names, so a real one cannot be shown; the caution is covered by `wallet/test/verifier-identity.test.tsx` and `verification-request-ui.test.tsx` and visible in the UI kit only if a sample is added.
- **Not run on a phone yet** when this guide was written (3 Dec 2026). Sinhala strings are not reviewed.
