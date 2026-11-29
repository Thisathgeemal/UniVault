# Evidence guide: credential vault (S2, 29 Nov 2026)

What to run, open and capture for the encrypted vault
([docs/security/credential-vault.md](../../security/credential-vault.md)). Save each screenshot in this
folder under the file name given. Only the synthetic sample credential is used.

## Before you start

1. Android phone (Expo Go); `cd wallet; npm start` (PowerShell), scan the QR code.
2. The privacy text changed (`privacy-v2`), so the first start shows onboarding once more; your PIN and
   keys stay. Plug the laptop in before running the tests (on battery they can time out).

## Steps

| #   | Step                   | What to do and capture                                                                                                                              | File name                              |
| --- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1   | Tests                  | `cd wallet; npm run test:coverage`: "Tests: 1049 passed, 1049 total", "Test Suites: 30 passed", the "All files" row (99.36 / 96.79 / 99.21 / 99.91) | `s2-2026-11-29-vault-tests.png`        |
| 2   | Known-answer vectors   | `npx jest test/vault.test.ts -t "known-answer" --verbose`: GCM spec test cases 13–16                                                                | `s2-2026-11-29-vault-vectors.png`      |
| 3   | Privacy details        | Onboarding → Privacy details: the new "What stays on this phone" text and `privacy-v2`                                                              | `s2-2026-11-29-vault-privacy.png`      |
| 4   | Empty vault            | Credentials tab: "No credentials yet"                                                                                                               | `s2-2026-11-29-vault-empty.png`        |
| 5   | Self-test on the phone | Settings → Diagnostics → Vault → Run vault self-test: Pass and the time (this runs the vectors through the phone's native AES-GCM)                  | `s2-2026-11-29-vault-self-test.png`    |
| 6   | Add a sample           | Add sample credential to vault: the count goes to 1                                                                                                 | `s2-2026-11-29-vault-add.png`          |
| 7   | Raw file               | Show raw file: `v`, `alg`, `id`, `iv`, `ct` only                                                                                                    | `s2-2026-11-29-vault-raw.png`          |
| 8   | Credentials and detail | Credentials tab: the sample card; tap it: the detail                                                                                                | `s2-2026-11-29-vault-credential.png`   |
| 9   | Lock                   | Lock now, then unlock: the list is read again                                                                                                       | `s2-2026-11-29-vault-lock.png`         |
| 10  | Restart                | Close Expo Go, reopen, unlock: the credential is still there                                                                                        | `s2-2026-11-29-vault-restart.png`      |
| 11  | Unreadable record      | Add a second sample, Corrupt one record; Credentials tab: the error card "This credential can't be read" next to the working one                    | `s2-2026-11-29-vault-unreadable.png`   |
| 12  | Remove                 | Remove → confirm: the error card is gone; Holder keys shows one key fewer                                                                           | `s2-2026-11-29-vault-remove.png`       |
| 13  | Reset                  | Reset onboarding, set up again: empty vault                                                                                                         | `s2-2026-11-29-vault-reset.png`        |
| 14  | Dark and Sinhala       | Appearance Dark, language Sinhala: the error card                                                                                                   | `s2-2026-11-29-vault-dark-sinhala.png` |

## After the screenshots

Record the file names and the self-test time with the phone model in the 29 Nov "credential vault"
entry of [sprint-2.md](../sprint-2.md). If the self-test shows `VECTORS`, the phone's AES-GCM differs
from the specification: stop and add an "Issues and resolutions" entry.
