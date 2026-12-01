# Evidence guide: verifier profile and identity (S3)

What to do for each screenshot (Decision 039, [verifier-identity.md](../../security/verifier-identity.md)). Save each one in this folder under the file name given.

## Before you start

1. `cd backend; npm run db:seed; npm run keys:init; npm run dev` (http://localhost:4000) and `cd verifier-portal; npm run dev` (http://localhost:5174).
2. Logins (synthetic, **development only**): `admin@ceylon-mobile.example`, `officer@ceylon-mobile.example`.
3. The commands `org:verify` / `org:unverify` need the **backend stopped** (PGlite is single-process).
4. Never show a password. Key IDs and public keys may be shown; there are no private keys on any screen.

## Screenshots

| #   | File name                                | What to do                                                                                   | What must be visible                                                                 |
| --- | ---------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1   | `s3-profile-keys-init.png`               | `npm run keys:init` on a fresh database                                                      | `generated` lines for issuers, `verifier:…` and `platform`, with kids only           |
| 2   | `s3-profile-verified.png`                | Sign in as the admin, Organisation profile                                                   | "Verified by UniVault on …", the form, the preview with the badge                    |
| 3   | `s3-profile-preview-sinhala.png`         | Preview: **Sinhala**                                                                         | The Sinhala name, host, badge                                                        |
| 4   | `s3-profile-validation.png`              | Website `http://x`, Sinhala name in Latin letters, Save                                      | The problem list and the marked fields                                               |
| 5   | `s3-profile-notice.png`                  | Discard; change the display name (do not save)                                               | "Saving this removes the verified badge …" and "Pending verification" in the preview |
| 6   | `s3-profile-unverified.png`              | Save                                                                                         | "Not verified by UniVault yet …"                                                     |
| 7   | `s3-profile-history.png`                 | Scroll to Change history                                                                     | "Changed: Display name" with staff and time, "Verification removed"; no values       |
| 8   | `s3-profile-key-rotate.png`              | Create a new key                                                                             | The confirmation                                                                     |
| 9   | `s3-profile-key-rotated.png`             | Confirm                                                                                      | Another key ID, "Retired keys 1"                                                     |
| 10  | `s3-profile-officer.png`                 | Sign in as the officer                                                                       | Read-only fields; no Save, no Create a new key                                       |
| 11  | `s3-profile-metadata.png`                | Browser: `http://localhost:4000/.well-known/univault-verifier/api/v1/verifiers/phone-shop-a` | The JSON with `"verification_status": "unverified"` and the new kid                  |
| 12  | `s3-profile-metadata-signed.png`         | PowerShell: `curl.exe -s -i -H "Accept: application/jwt" <the same address>`                 | `Content-Type: application/jwt`, `Vary: Accept`, the JWS                             |
| 13  | `s3-profile-platform-key.png`            | Browser: `http://localhost:4000/.well-known/univault-platform`                               | `platform` and one public key                                                        |
| 14  | `s3-profile-org-verify.png`              | Stop the backend: `npm run org:verify -- phone-shop-a --by "<your name>"`                    | Who and when, and the table of what was verified                                     |
| 15  | `s3-profile-verified-again.png`          | Start the backend, reload the profile                                                        | The badge again; "Verified by UniVault" in the history                               |
| 16  | `s3-wallet-verifier-card-light.png`      | Wallet (development build): Settings → UI kit → Verifier identity                            | Verified, unverified and invalid cards                                               |
| 17  | `s3-wallet-verifier-card-dark.png`       | The same in dark                                                                             | The same                                                                             |
| 18  | `s3-wallet-verifier-privacy-confirm.png` | Press Privacy policy on the verified card                                                    | The confirmation with the host                                                       |
| 19  | `s3-wallet-verifier-card-sinhala.png`    | Wallet in Sinhala                                                                            | The Sinhala name and texts                                                           |
