# Evidence guide: offline listing and viewing (S2, 30 Nov 2026)

The wallet without a connection ([mobile-wallet.md](../../frontend/mobile-wallet.md) section 27). Save each screenshot in
this folder under the file name given. **Use the mixed samples or synthetic holders only.**

## What can be shown in Expo Go, and what cannot

- **In Expo Go the app itself (the JavaScript bundle, and fonts and icons in development) comes from Metro on the PC.** So a
  **cold start while offline is not possible in development**: Expo Go cannot load the app. This is Expo Go, not UniVault.
- **Offline use is shown by going offline after the app has loaded**, including lock and unlock while offline. Do not
  reload or close the app while offline.
- A **cold start offline** is checked with the release Android build (Sprint 5, task 5.6; in the Sprint 5 testing
  checklist in [sprint-2.md](../sprint-2.md), Backlog).
- **Offline in these steps:** flight mode **with Wi-Fi off**. On a Wi-Fi without internet Android shows the banner too, but
  receiving works if the PC is on that Wi-Fi (step 13a).

## Before you start

1. `cd wallet; npm start` (PowerShell, **on mains power**); open the app with Expo Go, unlock it and open every tab once.
2. Settings → Diagnostics → Vault → **Add mixed samples**.
3. For steps 12 and 13: the backend and an offer ([s2-wallet-receive-guide.md](s2-wallet-receive-guide.md)).

## Steps

| #   | Step                   | What to do and capture                                                                                                                                           | File name                      |
| --- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 1   | Tests                  | `cd wallet; npm run test:coverage`: "Tests: 1611 passed", 40 suites, the "All files" row                                                                         | `s2-offline-1611-tests.png`    |
| 2   | Offline tests          | `npx jest test/offline --verbose` (includes the no-network audit)                                                                                                | `s2-offline-test-cases.png`    |
| 3   | Online                 | Credentials: no banner; the never-checked card has "May be out of date", the one checked 5 minutes ago has not                                                   | `s2-offline-before.png`        |
| 4   | Flight mode            | Turn it on: the banner appears by itself, with the most recent check                                                                                             | `s2-offline-banner.png`        |
| 5   | Badges                 | Valid, Expired, Revoked and Replaced badges are unchanged; no marker on the last three                                                                           | `s2-offline-badges.png`        |
| 6   | Detail                 | The Not checked yet card: banner, sentence, Check now off with "You’re offline"                                                                                  | `s2-offline-detail.png`        |
| 7   | Photo                  | Open the photo                                                                                                                                                   | `s2-offline-photo.png`         |
| 8   | Unlock (PIN)           | Lock now, unlock with the PIN, still in flight mode                                                                                                              | `s2-offline-unlock-pin.png`    |
| 9   | Unlock (finger)        | Leave the app, come back, unlock with the fingerprint, still in flight mode                                                                                      | `s2-offline-unlock-finger.png` |
| 10  | Back online            | Flight mode off: the banner goes by itself                                                                                                                       | `s2-offline-back.png`          |
| 11  | Stale after 24 h       | Set the phone's date two days ahead: "May be out of date" on the Valid card; its detail, offline: "Connect to the internet to check it again." Set it back       | `s2-offline-stale.png`         |
| 12  | Scan offline           | Flight mode, scan an offer: the summary opens, Continue is off with the reason                                                                                   | `s2-offline-scan.png`          |
| 13  | Review offline         | Online: Continue; on the review turn flight mode on: Accept is off with the reason                                                                               | `s2-offline-review.png`        |
| 13a | Wi-Fi without internet | Phone and PC on a Wi-Fi without internet: the banner shows, Continue and Accept work, the credential arrives. Backend stopped: "Couldn’t reach the organisation" | `s2-offline-lan-only.png`      |
| 14  | Dark                   | Appearance → Dark, flight mode                                                                                                                                   | `s2-offline-dark.png`          |
| 15  | Largest font           | Banner and marker wrap                                                                                                                                           | `s2-offline-large-font.png`    |
| 16  | Sinhala                | Language Sinhala, flight mode                                                                                                                                    | `s2-offline-sinhala.png`       |
| 17  | Screen reader          | TalkBack: turn flight mode on (the banner is announced); a stale card ends with "May be out of date"                                                             | `s2-offline-talkback.png`      |

## After the screenshots

Record the file names and the phone model in the "offline" entry of [sprint-2.md](../sprint-2.md).
