# Evidence guide: wallet English / Sinhala (S4 carry-over, 15 Dec 2026)

This guide lists the screenshots for the wallet's bilingual support (NFR-02) and how to take each one on a real phone. Background:
Decision 092, [docs/frontend/mobile-wallet.md](../../frontend/mobile-wallet.md) §34, [docs/i18n/review-guide.md](../../i18n/review-guide.md).

Save each screenshot in this folder under the file name given (PNG). Run every command in **PowerShell** on the development PC.

## Before you start

1. **Backend:** `cd backend; npm run db:seed; npm run keys:init` (once), then `npm run dev`. `PUBLIC_BASE_URL` = the PC's LAN address.
2. **Wallet:** `cd wallet; npm start` (development build of Metro, so the pseudo-locale exists), Expo Go on an **Android** phone
   with a fingerprint enrolled (the biometric prompt needs it; iOS Expo Go is PIN only).
3. **Portals:** issuer portal http://localhost:5173 (`officer@serendib-trading.example`), verifier portal http://localhost:5174
   (a verifier officer of the seed). Seed password from `$env:SEED_STAFF_PASSWORD` if changed; never on screen.
4. Have one Employment credential in the wallet, issued from the issuer portal (Holders → a holder → Issue → Show wallet offer → scan),
   and one verification in its History (step 7 creates one).
5. Phone language: leave it English unless a step says otherwise. Never show a PIN, offer QR or token in a screenshot.

## Screenshots

| #   | File name                           | What to do                                                                                                                                                                                                                                                                                                         |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `s4-i18n-select-onboarding.png`     | First start: Expo Go → long-press the project → Clear data (or Settings → Apps → Expo Go → Storage → Clear storage), open the wallet again. The first onboarding screen is **Choose your language**. Tap **සිංහල** so the radio is filled and the screen is already in Sinhala. Screenshot.                         |
| 2   | `s4-i18n-settings-switch.png`       | Finish onboarding and the PIN setup, then **Settings → Language** (සැකසුම් → භාෂාව). Switch to English and back to Sinhala; screenshot right after choosing සිංහල, with the toast visible and the header already in Sinhala.                                                                                          |
| 3   | `s4-i18n-home-si.png`               | With Sinhala chosen: **Credentials** tab (අක්තපත්‍ර). The header, the four tab labels and the card's expiry date (e.g. "2027 නොවැම්බර් 30 දින කල් ඉකුත් වේ") are in Sinhala. Screenshot.                                                                                                                                   |
| 4   | `s4-i18n-auth-si.png`               | Settings → Security → Lock after leaving the app → **Immediately**. Press Home, open the wallet again: the lock screen asks for the PIN in Sinhala. Screenshot before typing (no digits entered).                                                                                                                  |
| 5   | `s4-i18n-biometric-prompt-si.png`   | Settings → Security → turn **fingerprint unlock** on (enter the PIN). The system fingerprint sheet opens with the Sinhala title "ඇඟිලි සලකුණ මඟින් අගුළු හැරීම සක්‍රිය කරන්න". Screenshot the sheet (its Cancel button is in the phone's language: the documented limitation).                                                |
| 6   | `s4-i18n-consent-si.png`            | Verifier portal → **New verification** → Employment verification → the QR code. Wallet → **Scan** (ස්කෑන්) → scan it → review screen → Continue. The consent screen ("ඔබ බෙදා ගන්නා දේ පරීක්ෂා කරන්න") with the details to share. Screenshot. Then Share (fingerprint or PIN) for step 7.                                |
| 7   | `s4-i18n-history-dates-si.png`      | **History** tab (ඉතිහාසය): the entry from step 6 with its date and time in Sinhala ("2026 දෙසැම්බර් 15, 14.05"). Open it; screenshot the detail with the date.                                                                                                                                                        |
| 8   | `s4-i18n-error-si.png`              | Scan → **Paste** after copying the text `hello` on the phone (any text that is not a UniVault code), or scan any shop's QR code. The wallet shows its own Sinhala reason (never a raw error). Screenshot.                                                                                                          |
| 9   | `s4-i18n-persist-after-restart.png` | With Sinhala chosen: close the wallet from the recent-apps list, in Metro press `r` (reload) or reopen it from Expo Go. Unlock: the first screen is already Sinhala (no English flash). Screenshot the Credentials tab.                                                                                            |
| 10  | `s4-i18n-pseudo-locale.png`         | Development build only: Settings → Language → **Pseudo-locale (development)**. Open Credentials and Settings: text is accented and longer, in brackets ("[Ćŕéðéñţîåļš ·····]"). Screenshot a screen where nothing is cut off (or note any that is). Choose English again afterwards; restart = the saved language. |
| 11  | `s4-i18n-lint-parity-tests.png`     | PC, PowerShell: `cd wallet; npm run lint; npx jest test/i18n-rules.test.tsx test/i18n.test.tsx`. Screenshot the terminal showing lint with no problems and both suites passing.                                                                                                                                    |
| 12  | `s4-i18n-review-sheet.png`          | PC: `npm run i18n:export-review` (repository root), open `docs/i18n/review/wallet-strings.xlsx` in Excel or LibreOffice: frozen header, the status drop-down open on one row. Screenshot.                                                                                                                          |

## Notes

- If Expo Go's own UI is in English while the wallet is in Sinhala, that is expected: the wallet's language is its own setting.
- iOS only: the camera and Face ID permission texts follow the **phone's** language; to show the Sinhala one, set the iPhone's
  language to Sinhala in a development build (Expo Go uses its own permission texts).
- Record anything cut off in the pseudo-locale (screen and text) in the sprint log as an issue.
