# Evidence guide: verifier portal login and layout (S3)

What to open and click for each screenshot (Decisions 037 and 038, [docs/frontend/verifier-portal.md](../../frontend/verifier-portal.md)).
Save each one in this folder under the file name given.

## Before you start

1. Three PowerShell terminals:
   - `cd backend; npm run db:seed; npm run dev`: API on http://localhost:4000.
   - `cd verifier-portal; npm install; npm run dev`: verifier portal on http://localhost:5174 (once before: `npm install` in `portal-ui` and `portal-core`).
   - `cd issuer-portal; npm run dev`: issuer portal on http://localhost:5173 (shots 8 and 9).
2. Seed logins (synthetic, **development only**; the password is printed by `npm run db:seed`):
   - **Admin:** `admin@lanka-talent-bridge.example`
   - **Officer:** `officer@lanka-talent-bridge.example`
   - **Issuer only:** `admin@serendib-trading.example`
   - **Both portals:** `admin@bank-a.example`
3. Chrome or Edge, about 1280 × 800, zoom 100%.
4. **Never show the password or a token value.** In DevTools blur the token: the key name is enough. Five wrong sign-ins lock an account for 15 minutes.

## Screenshots

| #   | File name                                  | What to do                                                                                                                                                              | What must be visible                                                                                                     |
| --- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1   | `s3-verifier-redirect-returnto.png`        | Signed out, type `http://localhost:5174/profile`                                                                                                                        | `/login?returnTo=%2Fprofile`; "UniVault Verifier Portal" with the shield                                                 |
| 2   | `s3-verifier-login-issuer-only.png`        | Sign in as **issuer only** with the **correct** password                                                                                                                | "The email address or password is not correct."                                                                          |
| 3   | `s3-verifier-profile.png`                  | Sign in as **admin** (you land on the profile)                                                                                                                          | The form (display name, website, purpose) and the preview; role tag "Verifier portal"                                    |
| 4   | `s3-verifier-dashboard-admin.png`          | Click **Dashboard**                                                                                                                                                     | The organisation's name, "Coming soon", the sidebar with **Staff**                                                       |
| 5   | `s3-verifier-staff.png`                    | Click **Staff**                                                                                                                                                         | Two members of the own organisation, "(you)"                                                                             |
| 6   | `s3-verifier-new-verification.png`         | Click **New verification**                                                                                                                                              | "Coming soon" and what it will be for                                                                                    |
| 7   | `s3-verifier-session-storage-devtools.png` | F12 → **Application** → Session storage and Local storage                                                                                                               | `univault.verifier-portal.token` in session storage only (**blur the value**); local storage at most `univault.language` |
| 8   | `s3-verifier-issuer-token-refused.png`     | Issuer portal: sign in as **both portals**, copy its token from session storage. Verifier portal: sign out, add it as `univault.verifier-portal.token`, open `/profile` | The sign-in page with "Your session has expired, please sign in again."                                                  |
| 9   | `s3-verifier-dual-role.png`                | Sign in to both portals as **both portals**, windows side by side                                                                                                       | "Issuer portal" with the certificate and "Verifier portal" with the shield; UniVault Demo Bank in both                   |
| 10  | `s3-verifier-officer-menu.png`             | Sign in as **officer**                                                                                                                                                  | The **Officer** badge; no **Staff** in the sidebar                                                                       |
| 11  | `s3-verifier-officer-not-permitted.png`    | Still as officer, type `http://localhost:5174/staff`                                                                                                                    | "Not permitted" inside the frame                                                                                         |
| 12  | `s3-verifier-sinhala.png`                  | Choose **සිංහල** on the profile page                                                                                                                                     | Frame and page in Sinhala                                                                                                |
| 13  | `s3-verifier-csp-production.png`           | `npm run build`, `npm run preview`, open http://localhost:4174/login, F12 → Elements → `<head>`; then Console                                                           | The Content-Security-Policy `<meta>` tag; no CSP errors                                                                  |
| 14  | `s3-verifier-tests-pass.png`               | `cd verifier-portal; npm run test:coverage`                                                                                                                             | `Tests 51 passed (51)` and the coverage table                                                                            |
| 15  | `s3-portal-core-tests-pass.png`            | `cd portal-core; npm run test:coverage`                                                                                                                                 | `Tests 63 passed (63)` and the coverage table                                                                            |
| 16  | `s3-verifier-e2e-pass.png`                 | `cd verifier-portal; npm run test:e2e` (own ports: the dev servers may run)                                                                                             | `7 passed`                                                                                                               |

After shot 8 sign out of the issuer portal. Empty the clipboard.
