# Evidence guide: authorising every share (S3, Decision 048)

How to take each screenshot ([wallet-authentication.md](../../security/wallet-authentication.md) §12, [mobile-wallet.md](../../frontend/mobile-wallet.md) §31.2, [holder-keys.md](../../security/holder-keys.md) §11–§12). Save each one in this folder under the file name given.

## Before you start

1. Follow steps 1–8 of [s3-verification-request-guide.md](s3-verification-request-guide.md): backend on the LAN address with `db:seed` and `keys:init`, the verifier portal, and the wallet started with `EXPO_PUBLIC_API_BASE_URL` in Expo Go.
2. Restart Metro with `npx expo start -c` so the wallet loads the new strings.
3. Logins (synthetic, **development only**): the verifier staff of Lanka Talent Bridge (`officer@lanka-talent-bridge.example`; Employment verification is enabled for it) and the employer's issuer staff, to issue an Employment credential. Never show a password.
4. The holder's wallet has an **Employment credential** (issuer portal → Credentials → issue → offer QR → scan it with the wallet).
5. **Android with a fingerprint** for screenshots 1 and 7. iOS Expo Go cannot store the biometric item, so it always uses the PIN. In Settings → Security turn on "Unlock with fingerprint".
6. The wallet blocks screenshots only in release builds, so take these in Expo Go. A QR code may be visible: it has expired by the time the picture is published.

## Screenshots

| #   | File name                                      | What to do                                                                                                                                                                      | What must be visible                                                                                                                                                            |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-auth-biometric-prompt.png`                 | Portal: New verification → Employment verification. Scan it with the wallet, tap Continue, then Share                                                                           | The system fingerprint sheet with "Share 3 details with Lanka Talent Bridge (Demo)" over the consent screen                                                                     |
| 2   | `s3-auth-pin-fallback.png`                     | Same as 1, but tap **Cancel** on the fingerprint sheet                                                                                                                          | The wallet PIN pad with "Share 3 details with …" and the "Use fingerprint" button                                                                                               |
| 3   | `s3-auth-cancelled.png`                        | On the PIN pad, tap **Cancel**                                                                                                                                                  | Back on the consent screen with "Not shared. You didn't confirm it's you, so nothing was sent."; the portal still shows "Waiting for the wallet" (or similar)                   |
| 4   | `s3-auth-wrong-pin.png`                        | Share again, then enter a wrong PIN once                                                                                                                                        | The wrong-PIN message with the attempts left                                                                                                                                    |
| 5   | `s3-auth-lockout.png`                          | Enter wrong PINs until the wait starts (the 5th wrong PIN in a row, counted together with the unlock), then tap Cancel                                                          | The countdown, then "Not shared: too many wrong PINs. Nothing was sent." on the consent                                                                                         |
| 6   | `s3-auth-second-share.png`                     | Wait for the lockout to end. Share with the right PIN or the fingerprint ("Shared with …"), tap Done, start a new verification in the portal, scan it, tap Continue, then Share | The prompt again for the second share (no "recently authenticated" shortcut)                                                                                                    |
| 7   | `s3-auth-biometric-invalidated.png` (optional) | Add a new fingerprint in the phone's settings, then share in the wallet                                                                                                         | The PIN pad with the "biometrics changed" notice, then after sharing "Biometric unlock was turned off" with **Open Security settings**. Remove the extra fingerprint afterwards |
| 8   | `s3-auth-tests.png`                            | `cd wallet; npx jest test/share-auth.test.tsx test/keys.test.ts -t "AuthProof\|authenticateForShare\|key-binding"` (PowerShell)                                                 | All passed, including "cannot be made or faked", "asks EVERY time" and "the unlocked app alone cannot sign one"                                                                 |

## Notes

- **What is enforced, and what is not:** the key manager signs a presentation only with a fresh single-use proof. The keys themselves are not encrypted per share; holder-keys.md §12 explains why (the live status channel) and the ways forward. Do not describe this as
  "cryptographically enforced".
- **"Use PIN"** is the system sheet's Cancel button. Expo's secure store cannot change its label.
- **Not run on a phone yet** when this guide was written (3 Dec 2026). The Sinhala strings are not reviewed yet (see the review list in mobile-wallet.md §31.2).
