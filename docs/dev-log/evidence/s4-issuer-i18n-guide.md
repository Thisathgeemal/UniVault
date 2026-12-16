# Evidence guide: issuer portal English / Sinhala (S5, 16 Dec 2026)

This guide lists the screenshots for the issuer portal's bilingual support (NFR-02) and how to take each one. Background: Decision 094,
[docs/i18n/portal-i18n.md](../../i18n/portal-i18n.md), [issuer-portal.md](../../frontend/issuer-portal.md) §16.

Save each screenshot in this folder under the file name given (PNG). Run every command in **PowerShell** on the development PC.

## Before you start

1. **Backend:** `cd backend; npm run db:migrate; npm run db:seed; npm run keys:init` (once; `db:migrate` applies migration 0033),
   then `npm run dev`.
2. **Issuer portal:** `cd issuer-portal; npm run dev` → http://localhost:5173. Use Chrome or Edge in a normal window, browser language
   English. Staff: `admin@serendib-trading.example`; the seed password from `$env:SEED_STAFF_PASSWORD` if changed. Never show a
   password, token or offer QR code in a screenshot.
3. **A second browser** for step 9: another browser (Firefox or Edge if you used Chrome) or a Chrome guest window, with no UniVault
   data.
4. **Wallet** (step 11 only): Expo Go on a phone as in [s4-i18n-guide.md](s4-i18n-guide.md), `EXPO_PUBLIC_API_BASE_URL` = the PC's
   LAN address; `PUBLIC_BASE_URL` of the backend the same.
5. Before you start, clear the portal's saved language: DevTools (F12) → Application → Local storage → `http://localhost:5173` →
   delete `univault.language`.

## Screenshots

| #   | File name                               | What to do                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s4-iss-i18n-login-switch.png`          | Open http://localhost:5173/login. Open the language menu at the top right (globe icon) and choose **සිංහල**. The sign-in form is now in Sinhala ("පිවිසෙන්න"). Screenshot with the menu closed and the email field empty.                                                                                                                                                                                   |
| 2   | `s4-iss-i18n-dashboard-si.png`          | Sign in as the admin. The dashboard opens in Sinhala: menu (උපකරණ පුවරුව, හිමිකරුවන්, අක්තපත්‍ර …), cards, the recent activity with Sinhala dates. Screenshot the whole page.                                                                                                                                                                                                                                   |
| 3   | `s4-iss-i18n-holders-si.png`            | Menu **හිමිකරුවන්** (Holders): the list with its search box, column headings and paging in Sinhala. Screenshot.                                                                                                                                                                                                                                                                                             |
| 4   | `s4-iss-i18n-issue-form-si.png`         | Menu **අක්තපත්‍ර** → **අක්තපත්‍රය නිකුත් කරන්න** (Issue credential) → choose a seeded holder (e.g. search `STC-0000`) → step 2 of 4, the server's preview with Sinhala claim labels and the expiry date. Screenshot.                                                                                                                                                                                            |
| 5   | `s4-iss-i18n-sinhala-name-entry.png`    | Holders → **හිමිකරුවෙකු ලියාපදිංචි කරන්න** (Register holder). Full name `කසුන් ජයසූරිය`, employee ID `STC-SI101`, designation `ජ්‍යෙෂ්ඨ මෘදුකාංග ඉංජිනේරු`, department `තොරතුරු තාක්ෂණ`, employment type, date of joining. First type `Kаsun` with a Cyrillic "а" in the name (copy it from this guide) and submit: the Sinhala mixed-alphabet message. Screenshot that. Then fix the name to the Sinhala one and register. |
| 6   | `s4-iss-i18n-credential-list-si.png`    | From the new holder: **අක්තපත්‍රය නිකුත් කරන්න** → Next × 3 → tick the confirmation → issue. Then Credentials → tab **පසුම්බිය සඳහා රැඳී ඇති** (Awaiting wallet) → search `කසුන්`: the row shows the Sinhala name exactly. Screenshot.                                                                                                                                                                               |
| 7   | `s4-iss-i18n-recovery-si.png`           | Menu **ප්‍රතිසාධන සිද්ධි** (Recovery cases): the queue tabs with counts in Sinhala. Then **සිද්ධියක් විවෘත කරන්න** (Open case) → choose a holder with a valid credential: the no-device note in Sinhala. Screenshot the open-case page.                                                                                                                                                                            |
| 8   | `s4-iss-i18n-error-si.png`              | Stop the backend (Ctrl+C in its terminal). In the portal open Holders (or press refresh on the dashboard): the Sinhala error message from the portal's own texts (with a reference, never the backend's text). Screenshot. Start the backend again.                                                                                                                                                     |
| 9   | `s4-iss-i18n-persist-other-browser.png` | In the first browser: **සැකසුම්** (Settings) → language → choose English, then **සිංහල** again: "ඔබගේ පැතිකඩෙහි සුරකින ලදී." (Saved to your profile) appears. In the second browser (no saved language, English): open /login, sign in as the same admin: the portal switches to Sinhala at sign-in. Screenshot the second browser.                                                                             |
| 10  | `s4-iss-i18n-html-lang.png`             | In Sinhala: DevTools (F12) → Elements: the `<html lang="si">` tag selected, and in the Computed styles of a heading the font "Noto Sans Sinhala" (Rendered Fonts at the bottom). Screenshot with the page and DevTools side by side.                                                                                                                                                                    |
| 11  | `s4-iss-i18n-wallet-sinhala-name.png`   | The credential of step 6: **පසුම්බියට එක් කිරීමේ QR කේතය පෙන්වන්න** (Show wallet offer) → scan the QR with the wallet → accept. In the wallet open the credential: the name and designation are shown exactly as typed in Sinhala (the conjuncts ්‍ය intact). Screenshot the phone (not the QR code).                                                                                                            |
| 12  | `s4-iss-i18n-e2e-si.png`                | PC: `cd issuer-portal; npx playwright test e2e/sinhala.spec.ts` (first time: `npx playwright install chromium`). Screenshot the terminal showing `1 passed`.                                                                                                                                                                                                                                            |
| 13  | `s4-iss-i18n-lint-parity.png`           | PC: `npx eslint issuer-portal verifier-portal portal-core portal-ui --max-warnings 0` (repository root, no output = clean), then `cd issuer-portal; npx vitest run test/i18n.test.tsx test/holders-validation.test.ts`. Screenshot the terminal showing no lint problems and both files passing (parity, placeholders, every screen in Sinhala).                                                        |

## Notes

- The exact Sinhala button names may change after the native-speaker review; follow the English meaning in brackets.
- Step 9 changes the admin's saved language in the profile: choose English in Settings afterwards if other evidence needs English.
- Step 5's Cyrillic letter: `Kаsun` here contains U+0430 (Cyrillic small a), which looks like the Latin "a".
- The development pseudo-locale (Settings → language → "ව්‍යාජ (සංවර්ධනය)" / "Pseudo (development)", `npm run dev` only) is an optional
  extra screenshot for clipping; it is never saved.
