# Evidence guide: status synchronisation and live notifications (S2, 30 Nov 2026)

The wallet learns about a revocation or a reissue, live and after being away ([mobile-wallet.md](../../frontend/mobile-wallet.md) section 28).
Save each screenshot in this folder under the file name given. **Use synthetic holders only.** No offer QR code in a screenshot unless it was
used, cancelled or has expired.

## Before you start

1. Phone, PC, firewall and `PUBLIC_BASE_URL` (the PC's LAN address) as in [s2-wallet-receive-guide.md](s2-wallet-receive-guide.md), steps 1 to 5.
   **Phone and PC clocks set automatically** (receiving needs 60 seconds; the live channel and the checks allow 10 minutes).
2. Backend **and** wallet of 30 Nov or later; `npm run build` in `crypto-core/` first. The live channel uses the same port as the API (4000): nothing to open
   in the firewall. A tunnel must pass WebSockets.
3. The privacy text changed (`privacy-v3`): the first start shows onboarding once more; PIN, keys and credentials stay.
4. Portal: an employee and a bank customer; receive both credentials on the phone. Sign in to the portal as the employer's **administrator** (revoke) and in a second
   browser profile as the bank's officer (reissue).

## Steps

| #   | Step                  | What to do and capture                                                                                                                                                        | File name                   |
| --- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 1   | Wallet tests          | `cd wallet; npm run test:coverage`: 1872 passed, 44 suites, the "All files" row                                                                                               | `s2-sync-1872-tests.png`    |
| 2   | Real backend          | `cd backend; npx vitest run --project fast test/wallet-sync.test.ts`: 3 passed                                                                                                | `s2-sync-integration.png`   |
| 3   | Privacy details       | Onboarding → Privacy details: "Checking whether credentials are valid"                                                                                                        | `s2-sync-privacy.png`       |
| 4   | Start                 | Open and unlock the wallet: both cards "Valid", "Checked just now", without touching anything                                                                                 | `s2-sync-start.png`         |
| 5   | **Revoked, live**     | Wallet open on the Credentials tab. Portal: revoke the Employment credential. Within a second or two: the toast "Your Employment credential from … was revoked" and the badge | `s2-sync-live-revoked.png`  |
| 6   | View                  | Press **View** in the toast: the credential's detail, Revoked                                                                                                                 | `s2-sync-live-view.png`     |
| 7   | **Replaced, live**    | Portal (bank): reissue the KYC credential. Toast "… was replaced by a newer version"; the card is dimmed, Replaced                                                            | `s2-sync-live-replaced.png` |
| 8   | History               | History tab: both changes, newest first; open one                                                                                                                             | `s2-sync-history.png`       |
| 9   | **While away**        | Receive a new credential. Close the wallet (home). Portal: revoke it. Open and unlock the wallet: the banner "Since your last visit: 1 credential was revoked"                | `s2-sync-banner.png`        |
| 10  | Not repeated          | Dismiss. Lock and unlock, pull to refresh: no banner, no toast                                                                                                                | `s2-sync-banner-gone.png`   |
| 11  | Offline               | Receive another one. Flight mode. Portal: revoke it. The wallet still says Valid, with the age and the offline banner; Check now is off                                       | `s2-sync-offline.png`       |
| 12  | Online again          | Flight mode off: the status and the banner come by themselves                                                                                                                 | `s2-sync-online-again.png`  |
| 13  | Check now             | A valid credential → Check now: "Last checked just now"                                                                                                                       | `s2-sync-check-now.png`     |
| 14  | Server stopped        | Stop the backend, Check now: "Couldn’t check the status. The last known status is shown."; the age stays                                                                      | `s2-sync-failed.png`        |
| 15  | Reconnect             | Start the backend, wait up to a minute (the delays grow to 60 s), then revoke in the portal: the toast comes                                                                  | `s2-sync-reconnect.png`     |
| 16  | Locked                | Lock now, revoke in the portal: nothing on the lock screen. Unlock: the banner                                                                                                | `s2-sync-locked.png`        |
| 17  | Sinhala and dark mode | Steps 5 and 9 in Sinhala, and one in dark mode                                                                                                                                | `s2-sync-sinhala.png`       |
| 18  | Server log            | `LOG_LEVEL=debug`: connection opened, subscription (ids), event sent; no nonce, proof or address                                                                              | `s2-sync-server-log.png`    |

## What cannot be shown

**No system notification while the wallet is closed or locked:** Expo Go on Android has no remote push since SDK 53 (Decision 034). It is future work with a development build.

## After the screenshots

Record the file names, the phone model and how long step 5 took in the "status synchronisation" entry of [sprint-2.md](../sprint-2.md).
