# Evidence guide: device testing campaign (S2, prepared 1 Dec 2026)

What to capture while running [device-test-report.md](../../testing/device-test-report.md) (111 cases) on an Android phone and an iPhone in Expo Go.

## File names

`s2-device-<android|ios>-<TC id>.png` in this folder, for example `s2-device-android-TC-DEV-38.png` or `s2-device-ios-TC-DEV-30.png`. More than one picture: `…-2.png`. A photo of the phone (screen capture
blocked) has the same name with `.jpg`, a recording `.mp4`. Write the name into the Evidence column of the case.

## Rules

- **Synthetic data only**, and no real person's name in a notification bar; "do not disturb" on.
- **No usable secret in a picture:** a real offer QR code holds a one-time code. Cancel the offer or let it expire (5 minutes) first. Never photograph a PIN being typed.
- Screenshots work in development mode; in production mode they are blocked: photograph the phone.
- Every **Fail** gets a picture and an entry in the issue log. Passes: the cases below.

## Passes that need a picture

| Case       | What                                             | Android | iOS |
| ---------- | ------------------------------------------------ | ------- | --- |
| TC-DEV-02  | About with the build info                        | yes     | yes |
| TC-DEV-06  | Onboarding in Sinhala                            | yes     | yes |
| TC-DEV-11  | The weak-PIN message                             | yes     | yes |
| TC-DEV-17  | The countdown after a restart                    | yes     | yes |
| TC-DEV-23  | The wallet’s PIN prompt after the system’s sheet | yes     | –   |
| TC-DEV-25  | "settings changed"                               | yes     | –   |
| TC-DEV-30  | "needs the full UniVault app"                    | –       | yes |
| TC-DEV-32  | The camera explanation                           | yes     | yes |
| TC-DEV-35  | Open settings                                    | yes     | yes |
| TC-DEV-38  | The summary (offer cancelled afterwards)         | yes     | yes |
| TC-DEV-44  | Website refused                                  | yes     | yes |
| TC-DEV-46  | The clipboard toast                              | yes     | yes |
| TC-DEV-51  | Credential added                                 | yes     | yes |
| TC-DEV-52  | The portal: Accepted (PC screenshot)             | yes     | yes |
| TC-DEV-59  | Self-test Pass                                   | yes     | yes |
| TC-DEV-60  | Ciphertext only                                  | yes     | yes |
| TC-DEV-63  | Pass                                             | yes     | yes |
| TC-DEV-66  | 6 of 6                                           | yes     | yes |
| TC-DEV-67  | Lock screen                                      | yes     | yes |
| TC-DEV-73  | The recent apps                                  | yes     | yes |
| TC-DEV-80  | Offline detail with the banner                   | yes     | yes |
| TC-DEV-82  | "May be out of date"                             | yes     | yes |
| TC-DEV-87  | The toast, portal beside it                      | yes     | yes |
| TC-DEV-89  | Replaced and the new card                        | yes     | yes |
| TC-DEV-90  | The banner                                       | yes     | yes |
| TC-DEV-96  | Masked number                                    | yes     | yes |
| TC-DEV-99  | The prompt                                       | yes     | yes |
| TC-DEV-100 | List in dark mode                                | yes     | yes |
| TC-DEV-101 | Detail at the largest font                       | yes     | yes |
| TC-DEV-102 | Detail in Sinhala                                | yes     | yes |
| TC-DEV-103 | A recording                                      | yes     | yes |
| TC-DEV-108 | Results (photo)                                  | yes     | yes |

## Afterwards

1. Fill sections 3 to 6 and appendix A of the report; the phone columns of [mobile-crypto-performance.md](../../testing/mobile-crypto-performance.md).
2. Add an entry with the date, the phones and the counts to [sprint-2.md](../sprint-2.md); update its "Testing evidence" rows that say "to be recorded".
3. Where a document says "Not run on a phone yet", change it only for what was run.
