# Evidence guide: holder keys (S2, 29 Nov 2026)

What to run, open and capture for the holder keys
([docs/security/holder-keys.md](../../security/holder-keys.md)). Save each screenshot in this folder
under the file name given. Use a throwaway PIN; never show it. Nothing on these screens is secret:
the kid and the date are public.

## Before you start

1. Android phone (Expo Go); `cd wallet; npm start` (PowerShell), scan the QR code.
2. Note the Holder keys card of the wallet you have now, if any, for step 2.

## Steps

| #   | Step                        | What to do and capture                                                                                                                                            | File name                               |
| --- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 1   | Tests                       | `cd wallet; npm run test:coverage`: "Tests: 920 passed, 920 total", "Test Suites: 28 passed", the "All files" row (99.42 / 96.66 / 99.21 / 99.9); `keys.ts` 100 % | `s2-2026-11-29-keys-tests.png`          |
| 2   | Wallet from before          | First start of a wallet set up before the installationId: onboarding (everything was wiped once)                                                                  | `s2-2026-11-29-keys-fresh-install.png`  |
| 3   | New setup                   | Go through onboarding and create a PIN: only "Securing your PIN…" and "PIN set", nothing about keys                                                               | `s2-2026-11-29-keys-setup.png`          |
| 4   | Holder keys card            | Settings → Diagnostics → Holder keys: 1 key, the shortened installation key, ES256 (P-256), today's date, "Not run"                                               | `s2-2026-11-29-keys-card.png`           |
| 5   | Self-test                   | Run key self-test: Pass and the time in ms; still 1 key                                                                                                           | `s2-2026-11-29-keys-self-test.png`      |
| 6   | Same key after restart      | Close Expo Go completely, reopen, unlock: the same shortened installation key, no wipe                                                                            | `s2-2026-11-29-keys-restart.png`        |
| 7   | Reset makes a new key       | Reset onboarding and set up again: a different installation key, 1 key                                                                                            | `s2-2026-11-29-keys-reset.png`          |
| 8   | Dark and Sinhala            | Appearance Dark, language Sinhala: the Holder keys card                                                                                                           | `s2-2026-11-29-keys-dark-sinhala.png`   |
| 9   | Public data only            | `npx jest test/keys.test.ts -t "private material" --verbose`                                                                                                      | `s2-2026-11-29-keys-no-private.png`     |
| 10  | Recovery and unavailable    | `npx jest test/recovery.test.tsx --verbose` (a phone cannot be made to show these states without changing code)                                                   | `s2-2026-11-29-keys-recovery-tests.png` |
| 11  | iOS only, development build | Delete the app, install it again: onboarding, then a different installation key                                                                                   | `s2-2026-11-29-keys-ios-reinstall.png`  |

## After the screenshots

Record the file names in the 29 Nov "holder keys" entry of [sprint-2.md](../sprint-2.md), and the
self-test time with the phone model. If the self-test fails, setup shows "Something went wrong" or Recovery appears,
add an "Issues and resolutions" entry with the phone model and the code shown.
