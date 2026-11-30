# Evidence guide: credential detail and claims (S2, 30 Nov 2026)

The credential detail screen ([mobile-wallet.md](../../frontend/mobile-wallet.md) section 26). Save each screenshot in
this folder under the file name given. **Use the mixed samples or synthetic holders only:** steps 5 and 6 show a full ID
number.

## Before you start

1. `cd wallet; npm start` (PowerShell, **on mains power**); scan Metro's QR code with Expo Go.
2. Settings → Diagnostics → Vault → **Add mixed samples**. Samples added before this version have the same claims for
   every card: remove them first (Reset onboarding deletes the whole wallet). No backend is needed except for step 16.

## Steps

| #   | Step              | What to do and capture                                                                                                                                                            | File name                    |
| --- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 1   | Tests             | `cd wallet; npm run test:coverage`: "Tests: 1549 passed", 39 suites, the "All files" row                                                                                          | `s2-detail-1549-tests.png`   |
| 2   | Detail test cases | `npx jest test/claim-view test/credential-detail --verbose`                                                                                                                       | `s2-detail-test-cases.png`   |
| 3   | Employment        | Employer → the Valid card: header card, "Valid. Verifiers will accept it.", "Last checked …", "Check now" disabled, "Always shown …"                                              | `s2-detail-employment.png`   |
| 4   | What you choose   | Scroll: personal, employment and contact details; the NIC number hidden except the last 4                                                                                         | `s2-detail-choose.png`       |
| 5   | Show              | Show → the full (synthetic) number, Hide                                                                                                                                          | `s2-detail-nic-shown.png`    |
| 6   | Hidden again      | Show, go to Settings and back: hidden. Show, Lock now, unlock: hidden (screen recording)                                                                                          | `s2-detail-remasked.png`     |
| 7   | KYC               | Bank → Not checked yet: Over 18 "Yes", "Calculated by the issuer"; the address as lines; the passport number hidden; KYC verification date                                        | `s2-detail-kyc.png`          |
| 8   | Photo             | Other details → the thumbnail; tap: full size; Close; Android back closes it too                                                                                                  | `s2-detail-photo.png`        |
| 9   | Statuses          | The sentence of the Expired, Revoked and Replaced cards                                                                                                                           | `s2-detail-statuses.png`     |
| 10  | Copy              | Credential ID → Copy: the toast; paste it into a note                                                                                                                             | `s2-detail-copy.png`         |
| 11  | Technical details | Collapsed, then open: format, vct, RS256, issuer key, wallet key, issuer, received on                                                                                             | `s2-detail-technical.png`    |
| 12  | Remove            | Remove credential: the dialog; Remove: fingerprint or PIN (Cancel: nothing happens); again with the PIN: the list with "Credential removed"; Diagnostics → Holder keys: one fewer | `s2-detail-remove.png`       |
| 13  | Dark              | Settings → Appearance → Dark                                                                                                                                                      | `s2-detail-dark.png`         |
| 14  | Largest font      | Phone settings → largest font: labels and values wrap, nothing is cut off                                                                                                         | `s2-detail-large-font.png`   |
| 15  | Sinhala           | Language Sinhala                                                                                                                                                                  | `s2-detail-sinhala.png`      |
| 16  | Real credential   | Receive one ([s2-wallet-receive-guide.md](s2-wallet-receive-guide.md)): the labels are the issuer's; in Sinhala too                                                               | `s2-detail-real-labels.png`  |
| 17  | Older credential  | Only if this phone has one from before this version: the labels are the wallet's own                                                                                              | `s2-detail-older-labels.png` |
| 18  | Screen reader     | TalkBack: "NIC number, hidden", "Show NIC number, button", "Photo of …" (screen recording)                                                                                        | `s2-detail-talkback.png`     |
| 19  | Recents           | With the photo open, open the recent apps: the privacy cover, not the photo                                                                                                       | `s2-detail-recents.png`      |

## After the screenshots

Record the file names and the phone model in the "credential detail" entry of [sprint-2.md](../sprint-2.md).
