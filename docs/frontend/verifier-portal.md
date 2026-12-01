# Verifier Portal: Sign-in, Session and Application Layout

**Sprint:** S3 · **Requirements:** FR-VER-01, NFR-02, NFR-04, NFR-05, NFR-08
**Decisions:** [037](../dev-log/decisions.md#decision-037-one-organisations-table-with-capabilities-and-a-role-per-portal) (organisations, roles per portal),
[038](../dev-log/decisions.md#decision-038-portal-core-the-shared-foundation-of-the-portals) (shared foundation), 015 (stack), 016 (token storage), 024 (one palette)
**Code:** `verifier-portal/src/`, `portal-core/src/`, `portal-ui/src/` · **Tests:** `verifier-portal/test/`, `verifier-portal/e2e/login.spec.ts`,
`portal-core/test/` · **API:** [verifier-api.md](../api/verifier-api.md)

## 1. What exists

- Staff sign-in, a restorable session and the protected frame, all from the shared foundation ([portal-core](../../portal-core/README.md));
- the **organisation profile**, read-only, with the note "This is how holders will see your organisation.";
- the **staff list** for administrators, read-only;
- four pages that say **"Coming soon"** and what they will be for;
- English and Sinhala (every Sinhala text needs native-speaker review).

## 2. Route map

| Path             | Page                 | Roles          | Notes                                  |
| ---------------- | -------------------- | -------------- | -------------------------------------- |
| `/login`         | Sign in              | public         | Signed in → returnTo or the dashboard  |
| `/`              | Dashboard            | admin, officer | The organisation's name; "Coming soon" |
| `/verify`        | New verification     | admin, officer | "Coming soon"                          |
| `/verifications` | Verification log     | admin, officer | "Coming soon"                          |
| `/templates`     | Request templates    | admin, officer | "Coming soon"                          |
| `/profile`       | Organisation profile | admin, officer | `GET /verifier/profile`; section 4     |
| `/staff`         | Staff                | admin          | `GET /verifier/staff`; the shared page |
| anything else    | Page not found       | signed in      | Inside the frame                       |

`src/routes/app-routes.tsx` is the one list: the router wraps each page in `RequireRole` with its roles, and the sidebar filters the same list.
The pages are a `Record` over the route ids, so a route without a page does not compile. No path is below another one (the sidebar marks a path
and everything below it). The guards are UI only: the backend checks audience, role, capability and organisation on every request.

## 3. Session

As in the issuer portal ([issuer-portal.md](issuer-portal.md) §3), with these values:

| Item                 | Value                                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Login request        | `{ email, password, portal: "verifier" }`                                                                             |
| Token                | Audience `univault-verifier-portal`; memory + sessionStorage `univault.verifier-portal.token`, **never localStorage** |
| Roles                | `verifier_admin` → Administrator, `verifier_officer` → Officer                                                        |
| Staff without access | The message of a wrong password: the portal does not know the difference, because the backend does not tell           |

**A token of the issuer portal:** the backend refuses it on every verifier route. `GET /auth/me` answers for either portal, so the portal compares the
session's `portal` with its own: another one ends the session before anything else is asked. The issuer portal does the same.

## 4. Organisation profile

Display name, website and description as holders will see them, then the registered name of the organisation and the last change. The texts are
the organisation's own claims and are shown as text. The website becomes a link only if it is `https` (checked by the portal too; anything else is
"could not be loaded"), in a new tab with `rel="noopener noreferrer"`. No editing yet, although the API has `PATCH`.

## 5. Looks and texts

The frame is portal-ui's `AppShell` in "Navy and azure"; the role tag "Verifier portal" with the shield-check icon is the only difference from the
issuer portal (Decision 024). Placeholders use `ComingSoon`: a badge, a title and what the page will be for; no date and nothing to press. Texts: the shared ones
(`portal-core/src/i18n/locales`) plus `verifier-portal/src/i18n/locales`; a test checks that a portal text never replaces a shared one.

## 6. Security and hosting

- **CSP** in production builds (`cspMetaTag()` of portal-core): the policy of [issuer-portal.md](issuer-portal.md) §6. `npm run build` fails when it is missing,
  when it allows unsafe code, for an inline script and for `eval` / `new Function`.
- **Headers the static host must send, SPA fallback, `VITE_` rule:** as in issuer-portal.md §6. `public/_redirects` is the fallback for Netlify and Cloudflare Pages.
- **Ports:** 5174 (dev), 4174 (preview), 5181 and 4101 (e2e). **CORS:** `http://localhost:5174`, and the deployed origin in production.

## 7. Tests

| Suite                                 | Covers                                                                                                                                                                             |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/login.test.tsx`                 | Request and landing page, one message for wrong password / no role / unknown address, lockout time, redirect and back, storage rule, a token of the issuer portal                  |
| `test/pages.test.tsx`                 | Menu and guards by role, staff list admin-only, role tag and icon, "Coming soon" pages, profile (values, never saved, unsafe website, text, retry, session end), both languages    |
| `portal-core/test/`                   | The foundation, run for both portals                                                                                                                                               |
| `e2e/login.spec.ts` (Playwright)      | Real backend: admin → profile, dashboard, staff, refresh, sign-out; officer without Staff; issuer-only staff refused (two kinds); an issuer token accepted neither by page nor API |
| `scripts/check-production-bundle.mjs` | Run by `npm run build` (section 6)                                                                                                                                                 |

## 8. Not done yet

Verification requests, results and log; request templates; editing the profile; a logo; staff administration.
