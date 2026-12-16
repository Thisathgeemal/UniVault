# Issuer Portal: Sign-in, Session and Application Layout

**Sprint:** S2 (Sprint 1 carry-over) · **Requirements:** FR-ISS-01, NFR-02, NFR-04, NFR-05, NFR-08
**Decisions:** [015](../dev-log/decisions.md#decision-015-frontend-stack-react--vite--ts-react-router-tanstack-query-tailwind--shadcnui-react-i18next-shared-portal-ui-package)
(frontend stack), [016](../dev-log/decisions.md#decision-016-staff-token-in-memory--sessionstorage-never-localstorage-httponly-cookie-as-future-work)
(token storage), 009 (staff authentication, backend)
**Code:** `issuer-portal/src/`, `portal-ui/src/` · **Tests:** `issuer-portal/test/`,
`issuer-portal/e2e/login.spec.ts`, `portal-ui/test/`

## 1. What exists

The issuer portal now has:

- staff sign-in;
- a restorable session;
- the **dashboard** (section 8): credential totals, a status breakdown and recent activity
  from `GET /dashboard/summary`;
- **credential issuance** (section 10): a four-step flow previewed by the server, from the
  holder page or the Credentials page's "Issue credential" (holder picker);
- the **credentials table, revoke and reissue** (section 12): every credential with status tabs,
  search, sort and paging; the credential page with its status history; revoke and reissue /
  renew dialogs with a server-side reissue preview;
- the **wallet offer screen** (section 11): a one-time OpenID4VCI QR code with a countdown on
  the server's clock, live status, full screen, regenerate and cancel (Decision 021);
- **holder management** (section 9): list with search and paging, registration form generated
  from the credential schema (validated with the backend's rules), and the holder's detail page;
- the protected application frame (header, role-filtered sidebar, content);
- **issuer keys and staff** for administrators (section 14);
- English and Sinhala.

The shared, app-agnostic looks live in **`@univault/portal-ui`**. Sign-in, session, guards, layout, API client, staff page, dates and
the texts that go with them live in **[`@univault/portal-core`](../../portal-core/README.md)**, shared with the
[verifier portal](verifier-portal.md) since 1 Dec 2026 (Decision 038). `src/portal.ts` is what makes this portal the issuer portal: portal `issuer`,
storage key, session schema. Nothing a user sees changed with the move.

## 2. Route map

| Path                       | Page                                    | Roles          | Notes                                             |
| -------------------------- | --------------------------------------- | -------------- | ------------------------------------------------- |
| `/login`                   | Sign-in                                 | public         | Signed in → `returnTo` (if safe) or the dashboard |
| `/`                        | Dashboard (counts, breakdown, activity) | admin, officer | Landing page after sign-in (section 8)            |
| `/holders`                 | Holder list (search, paging, sorting)   | admin, officer | Section 9; state in the URL                       |
| `/holders/new`             | Register a holder                       | admin, officer | Form for the issuer type (section 9.1)            |
| `/holders/:holderId`       | One holder and its credentials          | admin, officer | Another issuer's holder → "Holder not found"      |
| `/holders/:holderId/edit`  | Change a holder record                  | admin, officer | Section 9.7                                       |
| `/credentials`             | Credentials table (tabs, search, sort)  | admin, officer | Section 12; state in the URL                      |
| `/credentials/new`         | Issue a credential (4 steps)            | admin, officer | `?holderId=&step=&validUntil=` (section 10)       |
| `/credentials/:id`         | One credential, timeline, actions       | admin, officer | Section 12.4; success page with `?issued=1`       |
| `/credentials/:id/reissue` | Reissue / renew (server preview)        | admin, officer | Section 12.3; valid or expired credentials only   |
| `/credentials/:id/offer`   | Wallet offer (QR code)                  | admin, officer | Section 11; pending credentials only              |
| `/issuer-keys`             | Signing keys, rotation                  | **admin**      | Section 14.1. Officer → "Not permitted"           |
| `/staff`                   | Staff list (read-only)                  | **admin**      | Section 14.2. Officer → "Not permitted"           |
| anything else              | 404 (inside the layout)                 | signed in      | Signed out → `/login?returnTo=…` first            |

**One source of truth:** `src/routes/app-routes.tsx` lists the protected pages with their
roles. The router wraps each page in `RequireRole` with those roles, and the sidebar filters
the same list by the user's role. The menu and the guards cannot disagree.

The guards are **UI only**. The backend checks the role and the organisation on every API call
(`requireRole`, `requireOwnIssuer`, Decision 009).

**Error boundaries:** every route has a React Router `errorElement`. A crashing page shows
"This page could not be shown" with Reload and Back-to-dashboard buttons, never the error text.
The whole app is also wrapped in portal-ui's `ErrorBoundary`.

## 3. Session flow

```mermaid
sequenceDiagram
    autonumber
    actor Staff
    participant Portal as Issuer portal (browser)
    participant SS as sessionStorage
    participant API as Backend /api/v1

    Staff->>Portal: open /holders (not signed in)
    Portal-->>Staff: redirect /login?returnTo=%2Fholders
    Staff->>Portal: email + password
    Portal->>API: POST /auth/login (no token; portal: issuer)
    API-->>Portal: 200 { accessToken, expiresIn, staff }
    Portal->>SS: store token (copy; the live one is in memory)
    Portal-->>Staff: /holders (returnTo checked: internal paths only)

    Note over Staff,Portal: page refresh
    Portal->>SS: read token
    Portal->>API: GET /auth/me (Bearer)
    API-->>Portal: 200 { staff: organisation, name, role }

    Staff->>Portal: use the portal
    Portal->>API: any request (Bearer)
    API-->>Portal: 401 TOKEN_EXPIRED / INVALID_TOKEN / UNAUTHENTICATED
    Portal->>SS: remove token
    Portal->>Portal: clear TanStack Query cache
    Portal-->>Staff: /login?returnTo=<page> + "Your session has expired, please sign in again"
    Staff->>Portal: sign in again
    Portal->>API: POST /auth/login (portal: issuer)
    API-->>Portal: 200 (new token)
    Portal-->>Staff: back to <page>
```

**Rules (Decision 016):**

- **Token storage:** the token is held in memory (portal-core `PortalProvider`), with one copy in
  **sessionStorage** (`univault.issuer-portal.token`) so a refresh keeps the session. It is
  **never written to localStorage**; a test spies on `localStorage.setItem` to prove this.
- **Restore:** with a stored token, the portal calls `GET /auth/me`. The organisation, name and
  role come from the server, not from the token.
  - A 401 clears the token and goes to `/login`.
  - A network failure shows "We could not load your session" with Try again, and keeps the
    token.
- **Session end:** any request that gets a 401 with `TOKEN_EXPIRED`, `INVALID_TOKEN` or
  `UNAUTHENTICATED` ends the session. Token, storage and the query cache are cleared, and the
  page goes to `/login` with a `returnTo` and the session-expired message.
  - `INVALID_CREDENTIALS` (wrong login) and `403` never end a session.
- **Expiry timer:** the portal also signs out at the token's `exp`. It reads `exp` from the JWT
  payload **for UI timing only**: the signature is not checked in the browser, and the backend
  enforces expiry.
- **Logout:**
  - calls `POST /auth/logout` (the backend logs it);
  - clears memory, sessionStorage and the TanStack Query cache;
  - goes to plain `/login`.

  It still signs out locally when the backend cannot be reached.

- **returnTo** accepts **internal paths only** (portal-core `src/auth/return-to.ts`). Anything else gives
  the dashboard, so the login page can't be used for open redirects. Rejected values include:
  - absolute URLs and `//host`;
  - `/\host`, control characters and `/login`;
  - values over 2048 characters.
- **A session of the verifier portal** (a token of the other audience, which `/auth/me` also answers) ends like an expired one.
- **One redirect path:** `PortalProvider` never navigates. `RequireAuth` (around the protected layout) is the only place
  that sends a signed-out user to `/login`: with `returnTo` after an expiry or a first visit,
  plain after a logout. This prevents two navigations racing.
- **Password:** it lives only in the login form's state. It is never logged or stored, and the
  login mutation has `gcTime: 0`.

## 4. Sign-in messages

| Backend response                                | Message (en)                                                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `401 INVALID_CREDENTIALS`                       | The email address or password is not correct. (generic: never says which field)                                                                                                            |
| `423 ACCOUNT_LOCKED` with `details.lockedUntil` | This account is locked after too many failed sign-in attempts. Try again after _24 Nov 2026, 3:30 pm_ (Sri Lanka time). The time is shown in **Asia/Colombo**, whatever the browser's zone |
| `423 ACCOUNT_LOCKED` without a usable time      | This account is locked after too many failed sign-in attempts. Try again later.                                                                                                            |
| `429 RATE_LIMITED` (or any 429)                 | Too many sign-in attempts from this device. Wait a few minutes, then try again.                                                                                                            |
| `400 VALIDATION_ERROR`                          | Enter a valid email address and your password.                                                                                                                                             |
| No response (offline, server down, CORS)        | Cannot reach the UniVault server. Check your connection and try again.                                                                                                                     |
| Anything else (e.g. 500)                        | Something went wrong. Please try again. Reference: _requestId_                                                                                                                             |
| Client-side checks (before any request)         | Enter your email address. / Enter a valid email address, like name@example.com. / Enter your password. / The password is too long.                                                         |

The client-side rules equal the backend's `loginBody`:

- the email is **trimmed** and must be a valid address of at most 254 characters;
- the password must have 1–200 characters.

Field errors use `aria-invalid` and `aria-describedby`, and focus moves to the first invalid
field. Server messages are in an `role="alert"` box, and the session-expired notice in
`role="status"`.

**Form details:**

- **Autocomplete:** the email field has `autocomplete="username"` (`type="email"`) and the
  password field `autocomplete="current-password"`.
- **Show/hide toggle:** a button with `aria-pressed` and `aria-controls`.
- **Submit:** the button is disabled and `aria-busy` while the request is pending.

## 5. Internationalisation (NFR-02)

**Set-up:**

- **Library:** react-i18next with bundled resources, `src/i18n/locales/en.ts` and `si.ts`.
  They are TypeScript files, so `si.ts` can carry the required top comment
  `// needs native-speaker review`.
- **Same shape:** `si` is typed as `Messages` (the shape of `en`). A test checks:
  - the keys are equal;
  - every Sinhala value contains Sinhala script;
  - placeholders such as `{{time}}` are kept.
- **Typed keys:** translation keys are type-checked through i18next's `CustomTypeOptions`, so a
  misspelt key fails `npm run typecheck`.

**Rules:**

- **Every UI string goes through `t()`**, including ARIA labels.
- **portal-ui holds no text.** The portal passes translated labels in.

**Language choice:**

- **Switcher:** a labelled `<select>` in the header and on the login page.
- **Saved preference:** stored in localStorage as `univault.language`. This is a preference
  only, never anything secret.
- **`<html lang>`:** follows the language, so screen readers and line height (`:lang(si)`)
  switch with it.

**Fonts:**

- **Sinhala:** Noto Sans Sinhala, self-hosted through `@fontsource/noto-sans-sinhala` (only the
  Sinhala subset, weights 400 and 600, bundled as files). No CDN is used, so the CSP stays
  `font-src 'self'`.
- **Latin:** the system UI font.
- **Fallbacks:** Nirmala UI and Iskoola Pota (Windows).

**Times** are formatted with `Intl.DateTimeFormat` (`en-LK` / `si-LK`, `Asia/Colombo`).

**Sinhala wording** was drafted by the developer and **needs native-speaker review** (Sprint
1 log). Terms used: issuer නිකුත්කරු, credential අක්තපත්‍රය, holder හිමිකරු, session සැසිය,
sign in පිවිසෙන්න.

## 6. Security and hosting

**Content-Security-Policy:** portal-core's `cspMetaTag()` (`src/vite/csp.ts`) is injected as a `<meta>` tag into **production builds
only**. The dev server needs inline scripts for hot reload.

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self';
connect-src 'self' <origin of VITE_API_BASE_URL>; object-src 'none'; base-uri 'self'; form-action 'self'
```

- **No inline scripts or styles, and no eval.** Vite emits only external files, and
  `assetsInlineLimit: 0` keeps fonts as files.
- **The API origin** is taken from `VITE_API_BASE_URL` at build time. Rebuild when the API moves.

**Security headers the static host must send** (a `<meta>` CSP cannot carry `frame-ancestors`):

| Header                      | Value                                                                     | Why                                           |
| --------------------------- | ------------------------------------------------------------------------- | --------------------------------------------- |
| `Content-Security-Policy`   | `frame-ancestors 'none'` (plus the policy above, if the host supports it) | Clickjacking: the portal must not be framed   |
| `X-Frame-Options`           | `DENY`                                                                    | The same for older browsers                   |
| `Referrer-Policy`           | `no-referrer`                                                             | No URLs leak to other sites (also a `<meta>`) |
| `X-Content-Type-Options`    | `nosniff`                                                                 |                                               |
| `Strict-Transport-Security` | `max-age=31536000`                                                        | HTTPS only                                    |

**VITE\_ variables are public.** Everything prefixed `VITE_` is compiled into the JavaScript
bundle and readable by anyone. The portal uses only `VITE_API_BASE_URL`. Never put a secret in
a `VITE_` variable.

**SPA fallback:** every path must serve `index.html`, so a refresh on `/holders` works. The
static host is **not chosen yet**, so the portal ships `public/_redirects` (`/* /index.html
200`), which Netlify and Cloudflare Pages read. On other hosts:

| Host                  | Equivalent                                                                       |
| --------------------- | -------------------------------------------------------------------------------- |
| Vercel                | `vercel.json`: `{ "rewrites": [{ "source": "/(.*)", "destination": "/" }] }`     |
| Azure Static Web Apps | `staticwebapp.config.json`: `"navigationFallback": { "rewrite": "/index.html" }` |
| nginx                 | `try_files $uri /index.html;`                                                    |
| Firebase Hosting      | `"rewrites": [{ "source": "**", "destination": "/index.html" }]`                 |

**Backend CORS:** the backend must list the portal's origin in `CORS_ORIGINS`. The default
and `backend/.env.example` already include `http://localhost:5173`. In production, add the
deployed portal origin.

## 7. Tests

| Suite                                      | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/login.test.tsx`                      | Success, every error code, lockout time in Asia/Colombo, client validation, pending state, show/hide, autocomplete, signed-in redirect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `test/session.test.tsx`                    | returnTo redirect and back, open-redirect rejection, restore via `/auth/me`, invalid token, offline restore + retry, 401 mid-session (3 codes), 403 keeps the session, expiry timer, logout (online and offline), localStorage spy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `test/routes.test.tsx`                     | Officer cannot see or open admin pages; admin can; placeholders; 404; route error boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/design-system.test.tsx`              | Status mapping table (set, icon, word in en and si, holder page words); each badge's icon + word + status set; navy top bar with the "Issuer portal" role tag and navy sidebar with the active-item style; page title in `text`; `surface-sunken` table headers; at most one primary button on every page (list, register, detail, issue, credential pages per status, reissue, offer, login); Revoke is destructive                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `test/i18n.test.tsx`                       | Switch changes text and `<html lang>`, preference stored, key parity, Sinhala script, placeholders                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `test/dashboard.test.tsx`                  | Every count (Intl-formatted), card links and accessible names/descriptions, the stacked bar (named figure, legend with numbers), activity wording per event type and reason, loading skeletons, error + Try again (reference shown), network and 429 messages, empty state, refresh, staleTime / refetch on focus, Sinhala, officer and admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `test/holders-validation.test.ts`          | Portal validator = backend validator on every seed record and 28 invalid claims; every schema claim in the form or omitted on purpose; input types, if/then rules, conditional fields, `toClaims`; server issues mapped; messages; English text for every field and option                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/holders-register.test.tsx`           | Employee form for an employer, customer form for a bank; required errors with the summary (focus, links); blur validation; employee ID and customer-number patterns; NIC vs passport; residential address; P.O. Box; success → detail + toast; server field errors; 409 link; other failures; no double submit; unsaved-changes prompt; Sinhala                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `test/holders-list.test.tsx`               | Columns, masked ID, bank column label, row click, debounced search with `search=`, URL `q`, sorting (`aria-sort`, URL, request), paging and page size (offset, limit), Back keeps the state, both empty states, loading, error + retry                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `test/holders-edit.test.tsx`               | Pre-filled form, read-only reference, only what changed with the version, validation, conflict and Reload, unsaved changes, notice and reissue with the reason chosen, change history                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `test/portrait.test.tsx`                   | Size and quality steps, schema limit, files by content, no metadata, the field (preview, Remove, problems, keyboard)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `e2e/holder-edit.spec.ts` (Playwright)     | Edit → notice → reissue difference → Replaced; conflict in two windows; a photo with EXIF in Chromium                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `test/holders-detail.test.tsx`             | Grouped fields, full ID number, option labels, Over 18, added by, credential summary and list, Issue credential starts the flow, 404 page, load errors, nothing in the console, Sinhala                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `portal-core/test/`                        | The shared foundation, for both portals: API client, retry policy, CSP, session, sign-in, guards, staff list, dates, texts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/issuer-admin.test.tsx`               | Role gating (menu, route, no request), key list and links, rotation (confirm, success, 409 guidance, 503, busy once), no key material; staff states                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `test/defects.test.tsx`                    | No sprint wording, Sinhala dates without the browser's data, tab titles, photo in the reissue comparison                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `e2e/issuer-admin.spec.ts` (Playwright)    | Rotation and the JWKS with both keys, staff list, officer refused, Sinhala dates in Chromium                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `e2e/status-delivery.spec.ts` (Playwright) | Click in the portal → a test wallet (OpenID4VCI, subscribed with its holder key) is told within 5 s and pulls `revoked` / `superseded`; result messages; no presence in the answers; notification numbers. Alone: `npm run test:e2e:delivery`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `e2e/login.spec.ts` (Playwright)           | Real backend on a throwaway database. The steps:<br>1. `/holders` → login.<br>2. Wrong password shows the error.<br>3. Admin signs in → `/holders` with the admin menu.<br>4. Dashboard: every card equals the backend's `/dashboard/summary` (demo data seeded).<br>5. Logout.<br>6. Officer signs in without admin items.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `e2e/holders.spec.ts` (Playwright)         | Employer admin registers an employee (validation error first, then fixed), finds them by search, opens the detail page; bank admin registers a customer with a passport; a duplicate reference shows the 409 message and its link                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `test/issuance.test.tsx`                   | Employer sees only Employment, bank only KYC; the picker (direct and from `/credentials`); values come from the preview response, not the holder record, and the requests carry no claims; read-only details; validity range, out-of-range input, debounced re-preview, every cap message; card sections and badges match the schemas response; derived label; confirmation required; no double submit; result page; every error; refused date; Back / forward; leave prompt; Sinhala                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `test/issuance-helpers.test.tsx`           | API bodies, error mapping, grouping and formatting of preview claims, cap texts, picker states                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `test/offer.test.tsx`                      | Offer screen (fake timers): the QR SVG decodes (jsQR on a rasterised render) to exactly the backend URI; countdown on the server clock with a PC clock 3 h fast and 2 min slow; amber last minute; announcements once a minute and at 1 minute left; expiry by countdown and by status; every polled status (redeemed, replaced, cancelled, withdrawn); polling every 5 s and on focus, stopping in final states; the server status wins over the countdown; regenerate (confirm, replace) and cancel (confirm, 409); full screen (Esc); reload / return message; the code absent from the URL, both storages, the query caches and the console (spies); developer panel only outside production; entry points; not-pending and error states; Sinhala                                                                                                                                                                                                                                                                                                                                                 |
| `scripts/check-production-bundle.mjs`      | Run by `npm run build` after `vite build`: the developer panel is not in the production bundle; no `eval` / `new Function`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `e2e/offer.spec.ts` (Playwright)           | Employer admin issues a credential and opens the offer; the QR on screen (screenshot, jsQR) is a valid `openid-credential-offer://` URI (OpenID4VCI fields, no `tx_code`); "Generate new QR code" → the backend reports the first offer `invalidated` / `replaced`; with `CREDENTIAL_OFFER_TTL_SECONDS=15` the screen shows the expired state                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `e2e/issuance.spec.ts` (Playwright)        | Employer admin issues an Employment credential to a seed employee end to end, the dashboard's Awaiting wallet count rises by 1, issuing again shows ACTIVE_CREDENTIAL_EXISTS and its link; bank admin previews a KYC credential (Over 18, badges)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `test/credentials-table.test.tsx`          | Columns and status badges (Valid, Awaiting wallet, Revoked, Replaced, Expired), short id + copy, holder link, "Expires in n days" within 30 days only; no ID numbers or other claims in the page; tab counts and filtering; debounced search, sort by every sortable column both ways, paging and page size, all in the URL and sent to the backend; state read back from the URL; unknown URL values ignored; a dashboard card lands on its tab; empty state per tab and for a search; error + retry; "Issue credential" opens the picker; other organisations' credentials not shown; Sinhala                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `test/credential-actions.test.tsx`         | `credentialActions()` for every status x role (15 cases) and the labelled items; officer sees Revoke disabled with the reason; view-only for revoked / replaced; menu navigation; revoke dialog (reason options, disabled until chosen, note required for Other, 500 limit, trimmed note sent, success toast + badge and tab count updated, pending warning, no double submit, Cancel); each 409 message for revoke and reissue followed by a refetch; other refusals; reissue page (server preview, changed field highlighted, changed count, expiry text, confirmation required, success → the replacement's offer; "No details changed"; Other needs a note; Valid until re-previews; Renew for expired; not offered for revoked / replaced / pending; unknown → not found; refused preview); credential page (summary, Replaced by / Replaces links, timeline wording, staff, reason and Asia/Colombo time, active offer expiry and link, officer's disabled Revoke, admin revoke updates the page, stored vs effective status, not found for unknown and other issuers, timeline retry, Sinhala) |
| `e2e/credentials.spec.ts` (Playwright)     | Admin revokes a demo active credential (badge Revoked; dashboard Revoked +1, Valid −1, the card shows it); officer sees Revoke disabled, reissues STC-00003 after its record changed (the launcher runs `db:holder:set` before the server starts), the preview highlights the designation, lands on the replacement's offer, the old credential shows Replaced with a link                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `portal-ui/test/`                          | AppShell, Sidebar (active item, role filtering, keyboard menu toggle, ARIA), Header, page blocks, primitives; StatCard, StackedBar, Skeleton (`dashboard-widgets.test.tsx`); DataTable, Pagination, SearchInput, FormField, ErrorSummary, StatusBadge, Toast, ConfirmDialog, Tooltip, Select (`forms-and-tables.test.tsx`); Stepper, CredentialCardPreview (`credential-widgets.test.tsx`); QrCode (decodes to its value, quiet zone, error correction M, nothing but the drawing in the DOM), Countdown, FullscreenOverlay (`offer-widgets.test.tsx`); Dialog, ActionMenu, FilterTabs, CopyButton (`action-widgets.test.tsx`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

**Mock backend:** MSW mocks the backend in unit tests (`test/mock-backend.ts`, with
`onUnhandledFrame: 'error'`, so nothing reaches a real server).

## 8. Dashboard

**Route:** `/` (the landing page after sign-in), admin and officer. **Data:** one call to
`GET /api/v1/dashboard/summary` ([dashboard-api.md](../api/dashboard-api.md)); the backend
scopes it to the staff member's organisation. **Code:** `src/pages/DashboardPage.tsx`,
`src/api/dashboard.ts`, `src/lib/activity.ts`.

### 8.1 Layout

| Part             | Content                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Header           | Organisation name (`<h1>`), "Last updated _time_ (Sri Lanka time)" from `generatedAt` in Asia/Colombo, **Refresh** button                                          |
| Primary cards    | **Issued**, **Valid**, **Revoked**: large numbers with one plain-language sentence each                                                                            |
| Secondary cards  | **Awaiting wallet**, **Replaced**, **Expired**, **Expiring in 30 days**, **Holders**                                                                               |
| Status breakdown | Horizontal stacked bar of active / revoked / superseded / expired with a legend: label, number and share (e.g. "8 (73%)")                                          |
| Recent activity  | Up to 10 events: action in plain words, credential type, shortened id ("8a01c2aa…", full id as tooltip), staff name or "Holder's wallet", relative + absolute time |

- **Card links:** every card is a link (portal-ui `StatCard` with the React Router adapter):

  | Card                | Opens                                                                  |
  | ------------------- | ---------------------------------------------------------------------- |
  | Issued              | `/credentials` (no single status matches)                              |
  | Valid               | `/credentials?effectiveStatus=valid`                                   |
  | Revoked             | `/credentials?effectiveStatus=revoked`                                 |
  | Awaiting wallet     | `/credentials?effectiveStatus=pending`                                 |
  | Replaced            | `/credentials?effectiveStatus=superseded`                              |
  | Expired             | `/credentials?effectiveStatus=expired`                                 |
  | Expiring in 30 days | `/credentials?effectiveStatus=valid` (no "expiring" filter exists yet) |
  | Holders             | `/holders`                                                             |

  The credentials page is still a placeholder; the links are ready for it. The list's
  `revoked` filter also shows credentials revoked while pending, which the dashboard's
  "Revoked" does not count.

- **Numbers:** `Intl.NumberFormat` for the language (`formatNumber`, `formatPercent` in
  `lib/format.ts`). A zero is shown as `0`.
- **Relative times** are measured from the server's `generatedAt`, not the browser clock, so
  they agree with "Last updated" (and the render stays pure for the React Compiler lint).
- **Responsive:** one column on phones; primary cards in 3 columns from `sm`; secondary cards
  in 2 columns from `sm` and 5 from `lg`; breakdown and activity side by side from `lg`.

### 8.2 States

| State             | When                                            | Shown                                                                                                                                                                                       |
| ----------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading           | First fetch                                     | Header at once (organisation from the session); cards with skeleton numbers; two skeleton blocks; a screen-reader status "Loading the dashboard…" (`aria-busy` on the content)              |
| Error, no data    | Fetch failed (after the query client's retries) | Alert: "The dashboard could not be loaded." + the shared ApiError message (`lib/api-errors.ts`: network, 429, or generic with "Reference: _requestId_") + **Try again**                     |
| Error, stale data | A refresh failed                                | The same alert above the last numbers                                                                                                                                                       |
| Empty             | `issued = 0` and `awaitingWallet = 0`           | Cards with 0; "No credentials issued yet", short guidance and a **Go to Holders** button instead of the breakdown; activity only if there is any (e.g. a credential revoked before signing) |
| Only pending      | `issued = 0`, `awaitingWallet > 0`              | The breakdown card says "No credential has been signed into a wallet yet."                                                                                                                  |
| Session ended     | 401 from the summary                            | The API client signs out with returnTo (section 3), like any other call                                                                                                                     |

**Freshness (TanStack Query):** key `['dashboard', 'summary', <issuerId>]`, `staleTime` 30 s,
refetch on window focus; **Refresh** refetches at once (the button shows "Refreshing…" and a
spinning icon). The cache is cleared on sign-out.

### 8.3 Activity wording

| Event (`fromStatus → toStatus`, reason)   | English                              | Sinhala (draft, needs review)              |
| ----------------------------------------- | ------------------------------------ | ------------------------------------------ |
| `null → pending`                          | Created – waiting for the wallet     | සාදන ලදී – පසුම්බිය සඳහා රැඳී ඇත                |
| `pending → valid`                         | Signed into wallet                   | පසුම්බියට අත්සන් කර ලබා දෙන ලදී                  |
| `valid → superseded` (any reason)         | Replaced by a new credential         | නව අක්තපත්‍රයකින් ප්‍රතිස්ථාපනය කරන ලදී            |
| `→ revoked`, `details_changed`            | Revoked – details changed            | අවලංගු කරන ලදී – විස්තර වෙනස් විය                |
| `→ revoked`, `employment_ended`           | Revoked – employment ended           | අවලංගු කරන ලදී – රැකියාව අවසන් විය              |
| `→ revoked`, `relationship_ended`         | Revoked – relationship ended         | අවලංගු කරන ලදී – සම්බන්ධතාවය අවසන් විය           |
| `→ revoked`, `wallet_lost_or_compromised` | Revoked – wallet lost or compromised | අවලංගු කරන ලදී – පසුම්බිය නැති වී හෝ අනාරක්ෂිත වී ඇත |
| `→ revoked`, `issued_in_error`            | Revoked – issued in error            | අවලංගු කරන ලදී – වැරදීමකින් නිකුත් කළ              |
| `→ revoked`, `other`                      | Revoked – other reason               | අවලංගු කරන ලදී – වෙනත් හේතුවක්                  |
| `→ revoked`, missing or unknown code      | Revoked – no reason given            | අවලංගු කරන ලදී – හේතුවක් දක්වා නැත              |
| `valid → valid`, `dev_simulated_expiry`   | Expiry simulated (development)       | කල් ඉකුත්වීම අනුකරණය කරන ලදී (සංවර්ධන)            |
| `valid → valid`, `redelivered`            | Delivered to the same wallet again   | එම පසුම්බියටම නැවත ලබා දුන්නා                   |
| anything else                             | Status changed                       | තත්ත්වය වෙනස් විය                              |

The reason code is never shown raw, and the API never sends the revocation note. Credential
types read "Employment credential" / "KYC credential". Wallet events show "Holder's wallet"
instead of a staff name.

### 8.4 Accessibility

- Each card is one link whose **name is "_label_ _number_"** (e.g. "Valid 8") and whose
  **description** is the sentence (`aria-labelledby` / `aria-describedby`); icons are hidden.
- The two card rows are lists named "Credential totals" and "More figures".
- The stacked bar is a `<figure>` named "Status of issued credentials". The SVG bar itself is
  `aria-hidden`; the legend list carries every label, number and percentage in text, so nothing
  depends on colour. Segments are SVG `<rect>` widths, not inline styles, because the
  production CSP is `style-src 'self'`.
- Times are `<time datetime="…">`.

### 8.5 Shared components (portal-ui)

`StatCard`, `StackedBar` and `Skeleton` live in `@univault/portal-ui` for the verifier portal
(Sprint 3). Like the rest of portal-ui they take every label already translated, plus a
pluggable link component; they contain no text, routes or API calls.

### 8.6 Sinhala dates

Chromium has no Sinhala data for month names and relative times and silently writes English. portal-core's `src/lib/format.ts` therefore has its own (the words of the
Unicode CLDR): "2026 නොවැම්බර් 24, ප.ව. 3.30", "මිනිත්තු 30කට පෙර". English uses `Intl`.

## 9. Holders

**Routes** (admin and officer; the guards reuse the Holders route's roles from
`app-routes.tsx`):

| Path                      | Page                                    | Code                                       |
| ------------------------- | --------------------------------------- | ------------------------------------------ |
| `/holders`                | List, search, paging                    | `src/pages/holders/HoldersListPage.tsx`    |
| `/holders/new`            | Register a holder                       | `src/pages/holders/HolderRegisterPage.tsx` |
| `/holders/:holderId`      | One holder, credentials, change history | `src/pages/holders/HolderDetailPage.tsx`   |
| `/holders/:holderId/edit` | Change a record                         | `src/pages/holders/HolderEditPage.tsx`     |

**Data:** `GET /holders`, `POST /holders`, `GET /holders/:holderId`
([holders-api.md](../api/holders-api.md)) and `GET /credentials?holderId=` for the credential
summary. The backend scopes all of them to the staff member's organisation; another issuer's
holder is a `404`, shown as "Holder not found".

### 9.1 Form generated from the schema

The form type comes from the signed-in issuer's type (`/auth/me` → `issuer.type`):
employer → **employee** form (Employment credential), bank → **customer** form (KYC
credential). `src/holders/form-model.ts` builds it from the credential JSON Schema of that type
(the files in `docs/schemas`, compiled into the build, Decision 018) plus a small UI config:

| From the schema                                                                    | From the UI config (`FORM_UI`)                                  |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Input type (`enum` → select, `format: date` → date, `format: email` → email)       | Group and order of the fields                                   |
| Options of a select, `maxLength`                                                   | `tel` input for phone numbers (the schema only says "string")   |
| Required fields (`required`, nested address `required`, the `allOf` if/then rules) | `autocomplete` hints                                            |
| Conditional fields (shown only while the schema requires them)                     | Which object claim is an optional section (residential address) |
| Constants (address `country` = `LK`, filled in, never typed)                       | Labels, hints and messages: i18n keys (`holders.fields.*`)      |

- **Groups:** employee: Personal details, Employment details, Contact details, Photograph. Customer:
  Account details (customer number), Personal details, Identity document, Contact details,
  Permanent address, Residential address (switched on by a checkbox).
- **Not in the form:** `age_over_18` (calculated by the server, Decision 005) and, for customers, `portrait`
  (photo upload for employees only so far). A test fails if a schema property is neither in the form nor in this
  list (`OMITTED_CLAIMS`).
- **KYC rules, live:** with **NIC** the expiry date is hidden; **passport** or **driving
  licence** shows it as required, and the ID-number hint and error text change to that
  document's format. A different residential address makes its fields and the proof of
  residence required. The P.O. Box rule has its own message.
- **Reference (`externalRef`):** bank customers enter the customer number (3–30 capital letters,
  digits or hyphens, the backend's `CUSTOMER_REF_PATTERN`). For employees the reference **is**
  the employee ID, so there is no separate field; its hint says so.
- **Defaults:** ID document type NIC and nationality LK (ordinary choices, not rules).

### 9.2 Validation flow

```mermaid
sequenceDiagram
    participant U as Officer
    participant F as Form (browser)
    participant V as Precompiled validators<br/>(same schema files)
    participant B as POST /holders
    participant S as Backend validator<br/>(same schema files)
    U->>F: types, leaves a field (blur)
    F->>V: claims (age_over_18 placeholder)
    V-->>F: issues {path, code}
    F-->>U: error under the touched field (en / si)
    U->>F: Register holder
    F->>V: whole form
    alt problems in the browser
        V-->>F: issues
        F-->>U: error summary (takes focus) + every field marked
    else valid
        F->>B: {externalRef?, claims}
        B->>S: claims (+ age_over_18 calculated)
        alt 400 VALIDATION_ERROR
            S-->>B: details[] {path, code, message}
            B-->>F: 400
            F-->>U: errors on their fields; unknown paths in the summary
        else 409 HOLDER_ALREADY_EXISTS
            B-->>F: 409 details.holderId
            F-->>U: message + link to the existing holder
        else 201
            B-->>F: the new record
            F-->>U: detail page + toast "… was registered."
        end
    end
```

- **When errors show:** after a field loses focus (blur), and for every field after a submit.
  Editing a field removes the server's error for it.
- **Error summary** (portal-ui `ErrorSummary`): at the top, `role="alert"`, takes focus after
  each failed submit, each item links to (and focuses) its field. Fields carry `aria-invalid`,
  `aria-required` and `aria-describedby` (hint + error).
- **Messages** come from the issue `code` (`holders.errors.*`), with the field's own text for
  pattern problems (`holders.fields.<field>.patternError`; for the ID number one per document
  type), so the browser and the server problems read the same, in English and Sinhala.
- **No double submit:** the button is disabled and shows "Registering…" while the request runs,
  and the submit handler ignores a second submit.
- **Unsaved changes:** a changed form asks "Leave without saving?" before an in-app navigation
  (React Router `useBlocker`, portal-ui `ConfirmDialog`) and before closing the tab
  (`beforeunload`). Not after a successful save.

**Same rules as the server:** `test/holders-validation.test.ts` runs every record of
`backend/seed-data` plus 28 crafted invalid claims through the portal validator and the
backend validator and expects identical issues.

### 9.3 List

- **Columns:** name (link), reference (label "Employee ID" or "Customer number"), ID number
  **masked**, date added (Asia/Colombo), credential count. A row click opens the holder.
- **Masking rule:** the list shows only the last 4 characters of the ID number
  (`•••• 0063`, read as "ID number ending in 0063"). The backend sends nothing more
  (`idNumberLast4`); the full number appears on the detail page only.
- **Search:** debounced (300 ms, Enter searches at once) through the backend's `search`
  (name or reference).
- **URL state:** `q`, `page`, `size` (10 / 20 / 50) and `sort` (`newest`, `oldest`, `name`,
  `name_desc`, `ref`, `ref_desc`) live in the query string, so Back and refresh keep the list.
  Defaults are left out (`/holders` stays plain); invalid values fall back to the defaults.
  Sorting is done by the backend; the column headings carry `aria-sort`.
- **States:** loading skeleton rows; "No holders yet" with **Register holder**; "No holders
  match “…”" with **Clear search**; error with **Try again**.

### 9.4 Detail

- Every registered field, grouped like the form, with option labels and dates in the
  language's style; **the full ID number** (only here).
- KYC: **Over 18: Yes / No**, the server's `age_over_18`, with "Calculated by the server from
  the date of birth".
- Date added and the staff member who added the record.
- **Credentials:** counts by effective status (badges) and a list (type, status badge, signed,
  expires). Links to each credential come with the credentials page.
- **Issue credential:** opens `/credentials/new?holderId=<id>` (section 10). **Edit details:** section 9.7.
- **Photograph**, and **Change history**: the changed fields by their labels, who and when (Asia/Colombo), newest first.

### 9.5 Privacy

Nothing about a holder is written to the browser console (a test spies on every console
method). The list carries no full ID numbers. Holder data is kept only in the TanStack Query
cache, which is cleared on sign-out.

### 9.6 Shared components (portal-ui)

`DataTable` (sortable headings, row click, loading rows), `Pagination`, `SearchInput`
(debounced), `FormField`, `ErrorSummary`, `StatusBadge`, `ToastProvider` / `useToast`,
`ConfirmDialog`, `Tooltip` and `Select`. All labels are passed in, so the verifier portal can
reuse them.

### 9.7 Editing a record (Decision 035)

`src/holders/HolderForm.tsx` is the one form: the registration page and the edit page give it the starting values, the texts and what to do with the claims.

- **Pre-filled** from the record (`formStateOf()`); the reference (employee ID or customer number) is read-only and says why.
- **Only what differs is sent** (`changedClaims()`: changed claims, `null` for an emptied one, never a claim the form does not have), with the version the form
  was filled from. Nothing changed: nothing is sent.
- **The version is the one the form shows:** the page has a query of its own that never refetches behind the form.
- **409 `HOLDER_CHANGED`:** "Someone else changed this record. Reload to see the latest version." The typed text stays until **Reload**, which fills the form
  with the latest version.
- **After saving:** the holder page with a toast. If the holder has an active credential, a notice: in the wallet → **Reissue credential**
  (`/credentials/:id/reissue?reason=details_changed`: the reason is chosen, the preview shows the difference); still waiting for the wallet → an
  administrator must revoke it, link to the credential. The notice comes from the navigation state, so it is there after a reload, not on a later visit.
- Unsaved changes, error summary, double submit: as at registration. "Wrong details?" in the issuing flow leads here.

### 9.8 Photograph (employees; Decision 020)

`src/holders/portrait.ts` (no React) and `PortraitField.tsx`.

1. **JPEG or PNG by content** (first bytes), not by name; at most 20 MB.
2. Decoded with `createImageBitmap` (turned as the camera meant it); no object URL, so the CSP stays as it is.
3. Drawn on a white canvas, longest side 480, 400, 320 or 240 pixels, JPEG quality 0.9 to 0.4: the first result within the **schema's** `maxLength`. None: "could
   not be made smaller than 40 KB".
4. **No metadata:** a canvas writes no EXIF, and every APP1–APP15 and comment segment is removed from the result as well. (Found in Chromium by the e2e test: it adds
   a colour profile of its own.) The original file is never sent.
5. The data URI is the `portrait` claim: the shared validator checks it in the browser and on the server.

The field is a labelled native file input (keyboard, screen reader), with a status line, a preview, **Remove photograph** (focus goes back to the input) and problems
as alerts linked to the input. While a photo is prepared the form cannot be sent.

## 10. Issuing a credential

**Routes** (admin and officer; the Credentials route's roles):

| Path                                           | Page                                                          | Code                                            |
| ---------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------- |
| `/credentials`                                 | The credentials table (section 12); header "Issue credential" | `src/pages/credentials/CredentialsPage.tsx`     |
| `/credentials/new?holderId=&step=&validUntil=` | The four steps (without `holderId`: the picker)               | `src/pages/credentials/IssueCredentialPage.tsx` |
| `/credentials/:credentialId`                   | One credential's metadata; the success page with `?issued=1`  | `src/pages/credentials/CredentialPage.tsx`      |

**Entry points:** the holder page's **Issue credential** button, **Issue credential** in the
`/credentials` header (opens `/credentials/new`, whose picker uses the existing
`GET /holders?search=`), and **Issue another** on the success page.

**Rule (Decision 019):** claims are **never** assembled or edited in the portal. Every value shown
comes from `POST /credentials/preview`, which runs the same backend function as `POST
/credentials`. The issue request carries only `holderId`, `credentialType` and the optional
`validUntil`. A test asserts both request bodies and that the page shows the preview's values,
not the holder record's.

### 10.1 Flow

```mermaid
sequenceDiagram
    participant S as Staff (portal)
    participant SC as GET /credential-schemas
    participant P as POST /credentials/preview
    participant C as POST /credentials
    participant DB as Database
    S->>SC: which schemas may we issue?
    SC-->>S: one schema for the issuer type (fields: required, selectivelyDisclosable, derived; alwaysVisible)
    S->>P: {holderId, credentialType}
    P->>DB: read holder (no lock), check record, caps, no active credential, active key (no writes)
    P-->>S: alwaysVisible (iat planned), disclosable, derived, expiry {cappedBy, validUntilRange}
    Note over S: Step 2: read-only details, optional "Valid until"
    S->>P: {…, validUntil} (debounced 400 ms)
    P-->>S: new expiry (cappedBy validUntil)
    Note over S: Step 3: wallet card · Step 4: "checked against the original documents"
    S->>C: {holderId, credentialType, validUntil?}
    C->>DB: the same checks with the holder locked, then INSERT pending + status event
    C-->>S: 201 metadata (status pending)
    Note over S: /credentials/:id?issued=1 – "Awaiting wallet", wallet offer next
```

### 10.2 Steps

| Step              | Shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Holder and type | Holder card (name, reference, ID number masked to the last 4); the schemas from `GET /credential-schemas` as radio buttons (one today, pre-selected) with "Your organisation issues Employment / KYC credentials."                                                                                                                                                                                                                                                                                              |
| 2 Details         | The preview's claims, read-only, grouped like the holder form (no inputs); "Wrong details? Update the holder record". Validity: expiry, default expiry, the cap in plain words, optional **Valid until** (`min` / `max` from `validUntilRange`)                                                                                                                                                                                                                                                                 |
| 3 Preview         | portal-ui `CredentialCardPreview`, styled like a wallet card. "Always shown to verifiers": issuer, credential type, issued on ("Set when the holder accepts it"), expires on, credential ID "Assigned on issue". "Holder chooses what to share": every claim, each with a **Selectively disclosable** badge when the schemas response says so, and an info tooltip; derived claims "Calculated by UniVault" (`age_over_18` as "Over 18: Yes / No"). Footer: "Bound to the holder's wallet when they accept it." |
| 4 Confirm         | Summary, required checkbox "I confirm these details were checked against the original documents", **Issue credential** (disabled and "Issuing…" while the request runs; a second click is ignored)                                                                                                                                                                                                                                                                                                              |
| Result            | `/credentials/:id?issued=1`: "Credential created", **Awaiting wallet** badge, id, type, expiry, holder link, the "Wallet offer (QR code) – next step" card with **Create wallet offer** (section 11), **Back to holder**, **Issue another**                                                                                                                                                                                                                                                                     |

**Cap explanations** (`expiry.cappedBy`): `id_document_expiry` → "Limited to the passport's
expiry date" (or "the driving licence's", by `id_document_type`); `18th_birthday` →
"Limited to the holder's 18th birthday"; `validUntil` → "Ends on the date you chose."

### 10.3 State and navigation

- **In the URL:** `holderId`, `step` (1–4) and `validUntil`. Back / forward move between steps;
  a refresh keeps them. Completed steps can be chosen in the `Stepper`.
- **Valid until:** typed dates outside the range show "Choose a date from … to …" and send
  nothing. A date in range asks for a new preview after 400 ms (the URL is replaced, not
  pushed). A date the server refuses is dropped from the URL and the field shows the error, so
  the page falls back to the default preview.
- **Leaving after step 1** (another page, Cancel) asks "Leave without issuing?". Not after
  issuing.
- **Cache:** the preview query has `gcTime: 0` (it holds claims); the backend sends `no-store`.

### 10.4 Errors

| Problem (preview or issue)                             | Shown                                                                                                                                                       |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `409 ACTIVE_CREDENTIAL_EXISTS`                         | "…already has an active or pending credential of this type. Revoke or reissue it first." + link to `/credentials/<details.credentialId>`. **Next** disabled |
| `422 HOLDER_DATA_INVALID`                              | "The holder record no longer meets the credential rules…" + link to the holder record                                                                       |
| `409 ISSUER_KEY_MISSING`, `503 ISSUER_KEY_UNAVAILABLE` | "Issuing is unavailable – contact your administrator."                                                                                                      |
| `404 HOLDER_NOT_FOUND`                                 | "This holder was not found."                                                                                                                                |
| Network failure, anything else                         | The usual message (with the request reference) and **Try again**                                                                                            |
| `400` on `validUntil`                                  | On the date field (above)                                                                                                                                   |

Code: `src/issuance/problems.ts`, `src/issuance/IssuanceProblemAlert.tsx`.

### 10.5 Shared components (portal-ui)

`Stepper` (numbered steps, `aria-current="step"`, the state in words for screen readers,
completed steps selectable) and `CredentialCardPreview` (a card with sections and items passed
in). The badge and tooltip are the existing `Badge` and `Tooltip`.

## 11. Wallet offer (QR code)

**Route:** `/credentials/:credentialId/offer` (admin and officer; the Credentials route's
roles), `src/pages/credentials/CredentialOfferPage.tsx`. **Entry points:** **Create wallet
offer** on the issuance success page and on the credential page, shown only while the
credential is `pending`. **API:** [credential-offers-api.md](../api/credential-offers-api.md).
**Decision:** [021](../dev-log/decisions.md#decision-021-pre-authorised-code-kept-only-in-portal-memory-qr-never-re-shown).

Opening the page reads the credential (`GET /credentials/:id`, fresh each visit) and, if it is
pending with no active offer, creates one (`POST /credential-offers`). Beside the QR code:
holder name, credential type, "Expires at HH:MM (Asia/Colombo)" and a mm:ss countdown.

### 11.1 States

```mermaid
stateDiagram-v2
    [*] --> creating: pending, no active offer
    [*] --> reload: pending, active offer, code not in memory
    [*] --> notPending: valid / revoked / superseded / expired
    reload --> creating: Generate new QR code
    creating --> active: 201 (code kept in memory)
    creating --> failed: error (expired credential, network…)
    failed --> creating: Generate new QR code
    active --> active: poll every 5 s / on focus
    active --> redeemed: status redeemed
    active --> expired: countdown 0 or status expired
    active --> replaced: invalidated, reason replaced
    active --> cancelled: Cancel offer (confirmed) or reason cancelled
    active --> withdrawn: reason credential_revoked / credential_superseded
    active --> creating: Generate new QR code (confirmed)
    expired --> creating: Generate new QR code
    replaced --> creating: Generate new QR code
    cancelled --> creating: Generate new QR code
    redeemed --> [*]
    withdrawn --> [*]
```

| State      | Shows                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| active     | QR code (≥ 288 px), countdown, **Show full screen**, **Generate new QR code** (asks first), **Cancel offer** (asks first)            |
| redeemed   | "Accepted by the holder's wallet", QR removed, link to the credential                                                                |
| expired    | QR removed (not blurred: a blurred code can still be in the DOM), "This QR code has expired", **Generate new QR code** (no question) |
| replaced   | "A newer QR code was generated for this credential" (e.g. another tab), QR removed                                                   |
| cancelled  | "Offer cancelled", QR removed                                                                                                        |
| withdrawn  | "This credential can no longer be offered" (revoked or reissued meanwhile), no Generate                                              |
| reload     | "For security, this QR code can't be shown again. Generate a new one to continue." The code is never fetched again                   |
| notPending | "Only a credential awaiting the wallet can be offered" and the credential's status                                                   |

**Polling:** `GET /credential-offers/:offerId` every 5 s and on window focus while the last
status was `active`; it stops in every final state (`redeemed`, `expired`, `invalidated`).
The **server status is authoritative**: when the countdown reaches zero but the server last
said `active`, the page asks at once and keeps polling until the server confirms; if the
server answers `active` (with a later `serverTime`), the QR stays.

### 11.2 The countdown and clock skew

Every offer response carries `serverTime`. The portal measures
`offset = serverTime − (sentAt + receivedAt) / 2` (`measureClockOffset` in
portal-core `src/lib/server-clock.ts`, shared with the verifier portal) on creation and again on every poll, and counts down
`expiresAt − (Date.now() + offset)`, rounded **down** (never more time than the server
allows). A PC clock hours fast or slow therefore still shows the full lifetime (05:00 with the
default `CREDENTIAL_OFFER_TTL_SECONDS=300`) for a new offer (tested with
`±` skew). It ticks once a second (`useNow`).

- **Last minute:** the countdown turns amber and "Less than a minute left. Generate a new QR
  code if the holder needs more time." appears.
- **Screen readers:** the visible mm:ss is `role="timer"` (not live). A separate polite live
  region says "N minutes left to scan the QR code", which changes once a minute, and "1 minute
  left – the QR code expires soon" at one minute. Only the visible countdown (main or full
  screen) has the live region.

### 11.3 Secret handling (the QR text holds the one-time code)

- `createOffer()` is called **directly, not through TanStack Query**: no query or mutation
  cache ever holds the code. The response lives in the page's React state only.
- Never in the URL (the route has only the credential id), `sessionStorage`, `localStorage`
  or the console. A test spies on `Storage.prototype.setItem` and every `console` method and
  searches the query caches and the URL for each code issued.
- The status and cancel responses hold no code; their queries (`['credential-offers', id]`)
  have `gcTime: 0` and are **removed when the page unmounts**. The credential query of this
  page has its own key with `gcTime: 0`, so returning to the page reads `activeOffer` fresh.
- **Never re-shown:** opened without the code in memory while an offer is active (reload, back
  button, second tab), the page shows the reload state; "Generate new QR code" replaces the old
  offer.
- **QR alt text:** "QR code to add this credential to a UniVault wallet", never the URI. The
  SVG holds only the drawing (no `<title>`, no data attribute with the text).
- **Developer details** (collapsible `<details>`, the decoded `credential_offer` with a
  warning that it contains the one-time code) render only when `import.meta.env.PROD` is
  false. The check is inline at the render site, so the production build removes the panel's
  code; `scripts/check-production-bundle.mjs` (run by `npm run build`) checks the bundle.

### 11.4 The QR code

Generated in the browser by portal-ui `QrCode` from the `qrcode` library's module matrix
(`qrcode` 1.5.4, no network calls): error correction **M**, a 4-module quiet zone, black on
white, drawn as one SVG path with `shape-rendering="crispEdges"` and no inline styles (CSP).
The size is at least the requested 288 px and always a whole number of pixels per module,
because fractional scaling gives uneven modules (the e2e screenshot did not decode at 3.4 px
per module). The encoded text is exactly the backend's `qrContent`; unit tests decode the
rendered SVG with jsQR, and the e2e test decodes a screenshot.

**Full screen:** portal-ui `FullscreenOverlay` (dialog, focus on Close, Tab trapped, Esc
closes) with a QR code of at least 560 px and the large countdown.

### 11.5 Shared components (portal-ui)

`QrCode` (+ `qrMatrix`, `qrPath`), `Countdown` (+ `formatCountdown`), `FullscreenOverlay`.
The confirmations use the existing `ConfirmDialog`.

## 12. Credentials table, revoke and reissue

**Routes** (admin and officer; the Credentials route's roles. The backend enforces the roles:
revoke is admin only):

| Path                                                 | Page                                                             | Code                                              |
| ---------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------- |
| `/credentials?effectiveStatus=&q=&sort=&page=&size=` | The table; "Issue credential" (holder picker) in the header      | `src/pages/credentials/CredentialsPage.tsx`       |
| `/credentials/:credentialId`                         | Summary, wallet offer, Replaces / Replaced by, timeline, actions | `src/pages/credentials/CredentialPage.tsx`        |
| `/credentials/:credentialId/reissue`                 | Reissue (valid) or Renew (expired) with the server preview       | `src/pages/credentials/ReissueCredentialPage.tsx` |

Shared code is in `src/credentials/`: `actions.ts` (the rule), `action-items.ts` (labelled
items), `RevokeDialog.tsx`, `CredentialStatusBadge.tsx`, `conflicts.ts` (409 messages),
`invalidate.ts` (query invalidation) and `list-params.ts` (the URL state).

### 12.1 The table

- **Data:** one `GET /credentials` per page (filters, `q`, `sort`, `limit`, `offset`). Each row
  carries what the table needs, plus `hasActiveOffer`, and the response has the tab `counts`
  (docs/api/credentials-api.md). No call per row.
- **Columns:** short id (first 8 characters, a link to the credential, with a copy button for
  the full id), holder (name as a link to the holder, reference underneath), type, status badge,
  issued (signing date, or "Not yet accepted"), expires (with "Expires in n days" / "Expires
  today" for active credentials within 30 days, the dashboard's window), actions menu.
- **Status badge:** the **effective** status as icon + word: Valid (`valid`), Awaiting wallet
  (`pending`), Revoked, Replaced (`superseded`), Expired. The page shows the stored status next
  to it when the two differ.
- **No ID numbers or claims:** rows have the holder's name and reference only. A test checks
  that NIC numbers, their last four characters and other claim values never appear.
- **Tabs:** All, Valid, Awaiting wallet, Expired, Revoked, Replaced, each with its count from
  `counts` (same search, no status filter). portal-ui `FilterTabs`: toggle buttons with
  `aria-pressed`, not ARIA tabs, because the same list is filtered.
- **Search:** holder name, reference or the start of the credential id; debounced (portal-ui
  `SearchInput`, 300 ms), Enter searches at once.
- **Sort:** Holder, Issued (creation time) and Expires, both ways, through the column headers
  (`aria-sort`).
- **Paging:** 10 / 20 / 50 per page.
- **URL:** `effectiveStatus`, `q`, `sort`, `page`, `size` (defaults are left out; unknown values
  are ignored), so Back, refresh and links keep the view. A new tab, search or sort goes back
  to page 1.
- **Dashboard links:** each card opens its tab (`/credentials?effectiveStatus=valid`, …).
  "Expiring in 30 days" opens the Valid tab sorted by expiry (`&sort=expires`). There is no
  separate expiring filter.
- **States:** skeleton rows while loading (the previous page stays visible while the next one
  loads); an error with "Try again"; an empty state per tab ("No credentials yet" offers
  "Issue credential"); "No credentials match …" with "Clear search".

### 12.2 Action rules (one function)

`credentialActions(credential, role)` in `src/credentials/actions.ts` is **the** rule. The
table menu, the credential page buttons, the reissue page guard and the tests all use it
(through `credentialActionItems()` for the labels):

| Effective status | Admin                              | Officer                                                                          |
| ---------------- | ---------------------------------- | -------------------------------------------------------------------------------- |
| Valid (`valid`)  | Revoke, Reissue                    | Reissue; Revoke shown **disabled**: "Only administrators can revoke credentials" |
| Awaiting wallet  | Revoke, Create / Show wallet offer | Create / Show wallet offer; Revoke disabled (same reason)                        |
| Expired          | Revoke, **Renew** (= reissue)      | Renew; Revoke disabled (same reason)                                             |
| Revoked          | View only                          | View only                                                                        |
| Replaced         | View only                          | View only                                                                        |

The table menu also has "View details". "Show wallet offer" appears when `hasActiveOffer` is
true: the offer screen then explains that the code can't be shown again and offers a new one
(Decision 021). The expired rules follow the backend (docs/api/credentials-api.md §6.5). A
disabled item stays focusable (`aria-disabled`) and has its reason as visible text linked with
`aria-describedby`, so it works as a tooltip that keyboard and touch users can also read. The
rule is a convenience: the backend still refuses (403 for an officer's revoke).

### 12.3 Dialogs

**Revoke** (`RevokeDialog`, portal-ui `Dialog`: focus inside, Tab trapped, Escape closes unless
busy):

- the reason is a select of the backend enum in plain words;
- the note is required for "Other", at most 500 characters (the backend's limit), and trimmed;
- the warning: "This cannot be undone. The holder's wallet and verifiers will see this
  credential as revoked.", plus "The wallet offer will stop working." for a pending credential;
- the confirm button reads "Revoke <holder name>'s credential". It is disabled until a reason is
  chosen and while the request runs (no double submit);
- success shows a toast (12.3.1) and closes the dialog.

**Reissue / Renew** (a page, `/credentials/:id/reissue`):

1. Choose a reason (the backend enum). A note is needed for "Other", and the page says so until
   one is entered. "Valid until" is optional, with the same range, out-of-range message and cap
   explanation as issuance.
2. `POST /credentials/:id/reissue/preview` (debounced on "Valid until", `gcTime: 0` because it
   holds claims) shows **Current vs Replacement**, field by field in the holder form's order.
   Changed fields are highlighted and labelled "Changed", with a count. When nothing changed it
   says "No details changed…": the reissue is still allowed (lost wallet, validity extension).
   Then the expiry row and "Expiry moves from … to …".
3. The issuance confirmation checkbox is required. On success: a toast, the invalidations below,
   then `/credentials/<newId>/offer` (the replacement's wallet offer), with the note of 12.3.1.

Claims are never assembled in the portal (Decision 019): both sides come from the preview
response.

#### 12.3.1 What the result says (Decision 036, 1 Dec 2026)

| Action                             | Message                                                                                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Revoke, a wallet had it            | Toast: "Credential revoked. The holder's wallet will show this immediately if it's open, or the next time it's opened."                 |
| Revoke, no wallet ever had it      | Toast: "Credential revoked. It was never added to a wallet, so its QR code has been cancelled."                                         |
| Reissue / renew                    | Note on the new offer screen: "The previous credential will show as replaced in the holder's wallet. Give the holder this new QR code." |
| Refused, or the server not reached | The existing messages (12.5; "Cannot reach the UniVault server…"), in the dialog, which stays open. **Never a success message**         |

- Which of the two revoke messages is shown follows the **server's answer** (`issuedAt`), not the status on the screen: a wallet may have collected the credential while the dialog was open.
- The note is shown while a QR code of a replacement (`replacesCredentialId`) is on the screen, so not after a reload or when the holder has it.
- **Never whether a wallet is open, connected or was told**, not even a hint: the same words in every case. The server does not say it, and the schemas drop anything it might send.
  Tests search for such wording in English; the Sinhala texts were checked for the words used for "online" and are **marked for native-speaker review**.

### 12.4 Credential page

The page shows a summary (type, status badge and the stored status if it differs, the full id
with a copy button, the holder link and reference, created by whom, accepted by the wallet,
expires, revoked when / by whom / why) and the "Replaces" / "Replaced by" links. While the
credential is pending it has a wallet offer card with the active offer's expiry only (never the
code) and a link to the offer screen.

The **status timeline** comes from `GET /credentials/:id/events` and uses plain wording
("Created – awaiting the wallet", "Accepted by the holder's wallet", "Revoked", "Replaced by a
reissued credential"), the staff name ("by the holder's wallet" for signing), the reason in
plain words and the time in Asia/Colombo. Notes are never shown.

The page has the same actions as the table, as buttons. An unknown credential or another
issuer's (404) shows "Credential not found".

### 12.5 After an action: invalidation and conflicts

After a revoke, a reissue, or a refused one (409 or 404: the data on screen is out of date),
`invalidateAfterCredentialChange()` invalidates:

| Query key prefix           | Covers                                                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `['credentials']`          | the table (every page and tab), each credential's detail, events, reissue preview, a holder's credential summary (`['credentials', 'holder', id]`) |
| `['dashboard', 'summary']` | the dashboard counts and activity                                                                                                                  |
| `['holders']`              | the holder list and detail (credential counts)                                                                                                     |

**409 conflicts** are explained in plain words, and the page refreshes:

| Code                         | Message                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `CREDENTIAL_ALREADY_REVOKED` | Another staff member already revoked this credential. The page has been refreshed.                     |
| `CREDENTIAL_SUPERSEDED`      | This credential was already replaced by a reissued one. The page has been refreshed.                   |
| `CREDENTIAL_NOT_REISSUABLE`  | A credential that is still awaiting the wallet cannot be reissued. Revoke it and issue a new one.      |
| `ACTIVE_CREDENTIAL_EXISTS`   | The holder already has another active or pending credential of this type. The page has been refreshed. |

`HOLDER_DATA_INVALID` (422), `ISSUER_KEY_*`, `FORBIDDEN` and `CREDENTIAL_NOT_FOUND` have their
own messages; anything else uses the general API error messages.

### 12.6 Shared components (portal-ui)

`Dialog` (a modal with content: a form or more than a yes/no; use `ConfirmDialog` for yes/no),
`ActionMenu` (a disclosure button with a list of actions; disabled items keep their reason),
`FilterTabs` (toggle buttons with counts) and `CopyButton` (copies, then announces "Copied").
They take translated labels only, so portal-ui stays app-agnostic.

## 13. Design system and theming

**Rules:** [docs/design/design-system.md](../design/design-system.md) ("Navy and azure",
Decision 024). **Values:** `portal-ui/src/tokens.ts` only, generated into `portal-ui/theme.css`
as CSS variables with the design names (`var(--brand)`) and Tailwind utilities with the same
names (`bg-brand`, `text-text-muted`, `border-border-strong`, `ring-focus-ring`). No hex colour in
any component (`portal-ui/test/tokens.test.ts` scans every app). The portals are light-only.

### 13.1 Frame (portal-ui AppShell)

| Part              | Tokens                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top bar           | `brand`, 64 px; "UniVault" + **role tag** pill (`role-tag-bg`, `on-brand`, `radius-pill`): "Issuer portal" with the lucide `Certificate` icon, passed as `header.roleTag` (the verifier portal passes "Verifier portal" + shield-check); organisation in `on-brand-muted`; user role badge and Sign out as on-brand controls; the language switcher in its on-brand style |
| Sidebar           | `brand`, 240 px; labels `on-brand`, hover `brand-hover`; the active item is a `brand-hover` fill + `on-brand` label + 3 px `on-brand` left bar (not azure: azure on navy is below 3:1); optional section label `on-brand-muted`                                                                                                                                           |
| Focus inside navy | `focus-ring-on-brand` (= `on-brand`); everywhere else `focus-ring` (2 px ring, 2 px offset)                                                                                                                                                                                                                                                                               |
| Page              | `bg`; page titles `text-h1` in `text` (not navy); cards, tables, dialogs on `surface` (`radius-md`); table header rows and read-only fields `surface-sunken`; inputs `surface` with a `border-strong` edge (`radius-sm`, 16 px text)                                                                                                                                      |
| Type              | Noto Sans + Noto Sans Sinhala (`--font-sans`), JetBrains Mono for ids (`--font-mono`), self-hosted with @fontsource (the CSP forbids CDNs); steps `text-display`, `text-h1` … `text-caption` with the design line heights (body 16/26); dense tables and helper text `text-body-sm` (14/22), forms 16 px                                                                  |

### 13.2 Buttons

`Button` / `buttonVariants` kinds (min 40 px, `radius-md`, `text-label`): **primary** (`accent`,
hover `accent-hover`, `on-accent`), **secondary** (`surface` + `border-strong`, `text`), **text**
(`accent-text`), **destructive** (`status-revoked`, `on-status-revoked`; Revoke, always behind its
confirmation dialog), **onBrand** (`role-tag-bg`, `on-brand`; top bar only).

**One primary per page** (`test/design-system.test.tsx` renders every page and counts azure
buttons and links). Review on 27 Nov 2026: every page already had at most one primary per view
except two empty states that repeated the header's primary link: **Credentials** (empty "All"
tab: "Issue credential") and **Holders** (empty list: "Register holder"). Both now show the
repeat as a secondary button.

### 13.3 Status badges

`src/credentials/status.ts` (`STATUS_PRESENTATION`) maps each effective status to one of the four
status colour sets, with its own lucide icon and word; portal-ui `StatusBadge` takes the set and
the icon (it has no icon library). The dashboard's stacked bar colours each status segment with
its status set (a segment is a status, never a decorative series).

| Effective status | Colour set | Icon                    | English         | Sinhala           |
| ---------------- | ---------- | ----------------------- | --------------- | ----------------- |
| `valid`          | valid      | `CircleCheck`           | Valid           | වලංගුයි             |
| `pending`        | pending    | `Hourglass`             | Awaiting wallet | පසුම්බිය සඳහා රැඳී ඇති |
| `revoked`        | revoked    | `Ban`                   | Revoked         | අවලංගු කළ          |
| `superseded`     | pending    | `ArrowLeftRight` (swap) | Replaced        | ප්‍රතිස්ථාපනය කළ     |
| `expired`        | expired    | `Clock`                 | Expired         | කල් ඉකුත් වූ          |

The holder page (`holders.statuses`) and the dashboard use the same words. Errors (form errors,
the error summary, error toasts and alerts) use the revoked colours; success toasts the valid
colours; info banners `brand-soft`. Status colours are used for nothing else.

## 14. Administration and the defects sweep (30 Nov 2026)

### 14.1 Issuer keys (`/issuer-keys`, `src/pages/IssuerKeysPage.tsx`)

- **List** (`GET /issuers/:id/signing-keys`): key id shortened (the whole one in the title and on the clipboard), Active or Retired **in words** (a key's status is not a
  credential's: no status colours), algorithm, created, retired.
- **Published documents:** links to the public key set (JWKS) and the `jwt-vc-issuer` metadata, as the backend names them.
- **Generate new key:** a confirmation explains the rotation: new credentials and status answers are signed with the new key; the old one is retired but stays published, so issued
  credentials stay valid; verifiers may cache the old set for five minutes. (Checked: `GET /issuers/:id/keys` returns every key, retired ones too;
  `backend/test/issuer-keys.test.ts`, e2e.) The first key has its own text.
- **Problems:** `409 KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE` shows the **backend's own guidance**; `503 KEY_PASSPHRASE_NOT_CONFIGURED` and `ISSUER_KEY_UNAVAILABLE` a plain message with the
  request's reference. The list is read again after a failure as well: a key that could not be loaded back is published all the same.
- **No key material, not even the public part:** the response has none, and the schema drops anything else.

- **Notifications** (card, 1 Dec 2026; `src/components/NotificationsCard.tsx`, `GET /issuers/:id/notifications/stats`, [status-events-api.md](../api/status-events-api.md) §11): status changes
  published and not published, numbers only, with the note that they start at zero when the server restarts. Nothing that depends on a wallet: no deliveries, no connections (Decision 036); the
  schema drops anything else. Read once per visit. The page is for administrators only, so officers never ask for them.

### 14.2 Staff (`/staff`, `src/pages/StaffPage.tsx`)

Read-only: name ("(you)"), email, role, account (Active, Disabled, "Locked until …" in Colombo time; Disabled wins), last sign-in or "Never signed in". The backend sends `lockedUntil` only while the
lock lasts, and never the number of failed attempts. Creating and changing staff is backlog.

### 14.3 Defects sweep

Open issues and backlog items of Sprints 1 and 2 that affect the portal:

| #   | Item (source)                                                                             | Outcome                                                                                                                        |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1   | "Coming soon" pages with sprint wording: Issuer keys, Staff (issuer-portal.md §2)         | **Fixed:** both are real pages                                                                                                 |
| 2   | "Coming soon … Sprint 2": Credential offers (§2)                                          | **Fixed:** menu entry and page removed; offers belong to a credential (§11). A test finds no sprint wording in either language |
| 3   | Sinhala dates and relative times were English in Chromium (§8.6)                          | **Fixed:** own month names and relative times (CLDR words), same in every browser; checked in Chromium by e2e                  |
| 4   | The dashboard and holder list tests' own 5 s waits (Sprint 1, Issues 31 and 36)           | **Fixed:** one `asyncUtilTimeout` in `test/setup.ts`; the fixed ones are gone. It is a limit, not a wait                       |
| 5   | Every page had the same browser tab title (accessibility, WCAG 2.4.2; found in the sweep) | **Fixed:** title per page, in the portal's language                                                                            |
| 6   | A changed photo could not be seen in the reissue comparison (found in part 1)             | **Fixed:** the photo itself on both sides; only a JPEG data URI is ever an image source                                        |
| 7   | Field lists in the change history used the browser's Sinhala (found in part 1)            | **Fixed** with 3                                                                                                               |
| 8   | Holder update endpoint and form; portrait upload (Sprint 1 and 2 backlog)                 | **Done** in part 1                                                                                                             |
| 9   | OpenID4VCI issuer metadata (Sprint 1 backlog)                                             | **Already done** in Sprint 2 (Decision 029); entry removed                                                                     |
| 10  | Native-speaker review of the portal's Sinhala                                             | **Left:** needs a native speaker; this task adds strings to review                                                             |
| 11  | `tx_code` for offers (Decision 021)                                                       | **Left:** needs an SMS or e-mail channel to the holder                                                                         |
| 12  | Sinhala organisation names                                                                | **Left:** the issuer record has one name: database, seed and metadata change                                                   |
| 13  | Photograph for customers (KYC)                                                            | **Left:** the field is ready; the bank form and its evidence are a task of their own                                           |
| 14  | Create, edit, disable staff                                                               | **Left:** not in this sprint (task); needs invitations and password setting                                                    |
| 15  | Announcing a page change to screen readers                                                | **Left:** focus handling on navigation must be tried with a real screen reader first; the tab title helps meanwhile            |
| 16  | Dev simulate routes, `demo:sdjwt` (backend)                                               | **Left:** removed when the wallet flow is verified on a phone; not portal code                                                 |
| 17  | `frame-ancestors` and other headers at the host                                           | **Left:** part of the deployment (issuer-portal.md §6)                                                                         |
| 18  | Jira field list                                                                           | **Left:** outside the repository                                                                                               |

**Sinhala strings for review, 13 Dec 2026 (Decision 087, lost-device recovery):** `dashboard.activity.reasons.device_lost` and `credentials.reasons.device_lost` (marked `// needs native-speaker review` in `si.ts`). The recovery screens followed on 14 Dec (§15).

## 15. Recovery cases (14–15 Dec 2026, Decisions 085–087, 091, 093)

The staff workflow of lost-device recovery: queues, the holder, credential selection, per-credential reissuance tracking, detail
corrections at approval, the timeline and an export ([recovery-cases-api.md](../api/recovery-cases-api.md),
[device-recovery.md](../security/device-recovery.md) §3 and §11). Menu **Recovery cases** (`LifeBuoy`), officers and administrators
(`APP_ROUTES` id `recovery-cases`). Code: `src/pages/recovery/`, `src/recovery/` (CorrectionsEditor, RecoveryTimeline, ExportDialog,
corrections.ts, export.ts), `src/api/recovery-cases.ts`.

### 15.1 List and queues (`/recovery-cases`, `RecoveryCasesPage.tsx`)

- **Queues** (`FilterTabs` with the server's counts; `?queue=` in the URL, unknown = All): All, Awaiting approval (opened), Waiting for
  holder (approved, replacements not all collected), Completed, Cancelled or expired.
- **Search** by holder name or reference (`SearchInput`, debounced; `?q=`, sent as `q`). Empty states per case: no cases, none in the
  queue, none for the search.
- **Pages** of 50 by **Load more** (`useInfiniteQuery`, the server's `nextCursor`); the counts come from the first page.
- Columns: Opened (link), Holder (name + reference), Status (outline badge: a case's state is not a credential status, so no status
  colours), Identity check, Credentials, Opened by, Expires (open cases only). "Open case" is the page's one primary action.
- **Export** (administrators only, secondary button): a dialog with From / To (Colombo days; defaults: the first of this month to
  today); checked before sending (both dates, order, at most 366 days); the CSV comes through the API client (`responseType: 'text'`,
  portal-core) and is handed to the browser as a download (`saveTextFile()`: a Blob URL released at once). Nothing is cached or
  stored. The file has no holder data, claims or references (backend rule).

### 15.2 Open a case (`/recovery-cases/new`, `OpenRecoveryCasePage.tsx`), holder first

1. **Holder:** search the holder list (`GET /holders?search=`, 10 results, ID numbers masked `•••• 0063`), **Choose**; "Choose another
   holder" starts again.
2. **Credentials:** `GET /recovery-cases/holders/:id/credentials`: the holder's recoverable credentials, **all pre-selected** (the
   selection is "all minus the ones staff untick", so no effect copies server data into state); one already in a case is shown
   disabled ("Already in an open recovery case"). The note, verbatim: _"UniVault cannot show which phone held a credential — each
   credential has its own key so holders can't be tracked. Select the credentials the holder says were on the lost phone."_
3. **Identity check:** method (fixed list), the issuer's reference (`recoveryReferenceProblem()` of `@univault/claims-validation`: no
   personal data), optionally the holder's recovery request code (`readRecoveryCode()`: format and check character). `ErrorSummary` +
   field errors; the server's refusals in words (`recovery.open.server.*`).

**Why no device view:** UniVault does not know which credentials were on a phone (one key per credential, Decision 027), and a device
identifier would make holders trackable; staff choose the credentials the holder names (device-recovery.md §11.2).

### 15.3 The case (`/recovery-cases/:caseId`, `RecoveryCasePage.tsx`)

- **Case** card: status, method, reference, who opened / approved and when, completed / cancelled time, the linked request
  (`RQ-····-XXXX` and its status).
- **Holder** card: name (link to the holder), reference and the ID number's LAST FOUR characters (`•••• 0063`; masked by the server,
  the full number never reaches this page; tested).
- **Credentials**: per credential the old credential (link, status badge, "Revoked <time>: The holder's device was reported lost"),
  the replacement offer (Waiting for the holder until … · Collected by the new wallet … · Expired unused), the new credential (link,
  status badge, issued at), the **new key fingerprint** (first 8 characters of the RFC 7638 thumbprint, once collected) and the
  supersession line "<old> is replaced by <new>" once collected. **Make a new offer** (admin) for an expired one.
- **Update details** (administrators who may approve: not the opener; case opened): fetches the credential's claims
  (`fetchCorrectionClaims()`, called directly, kept in page state, never cached) and opens `CorrectionsEditor`: the holder form's
  fields (`FORM_UI`, `visibleFields()`), validated with `validateHolderForm()` (same schema and rules as the backend, Decision 018);
  the reference is shown read-only and the photo is not offered. Save keeps only `changedClaims()` (null removes); the credential
  then shows "Updated at approval: Designation" with Undo. Approve is disabled while a form is open; the confirmation says how many
  credentials get new details. A 422 `CORRECTION_INVALID` is explained, marked on the credential ("Not accepted: …") and shown on the
  field when the form is opened again.
- **Approve**: administrators who did not open the case (officers: disabled + "Only administrators…"; the opener: the four-eyes
  sentence, `aria-describedby`; the server's 403 explained the same way); through `ConfirmDialog`. The offers are shown ONCE as QR
  codes (page state only: `approveRecoveryCase()` / `refreshRecoveryOffer()` are called directly; tested), with the note that a
  linked request gets them too. **Cancel**: the opener or an administrator.
- **Timeline** (`RecoveryTimeline`, `GET …/events`): each event in words with the staff member and time; `details_corrected` lists the
  corrected field LABELS (names only). Refreshed after every action.
- Layout: cards with `dl` grids (one column under 640 px), wrapping button rows: usable at 360 px.

### 15.4 Tests and texts

- `test/recovery-cases.test.tsx` (40): menu for both roles; queues with counts and the URL; search; Load more; export (officer: none; period
  checks; the request; the Blob; nothing cached; a refusal); opening holder first (pre-selection, a credential in another case, the
  note, deselecting, every one deselected, no holder / no credentials, the code's check character, an NIC in the reference, the 404 in
  words); the case (masking, four-eyes for officer / opener, 403, approval with offers once and never stored, corrections: required
  field, only changes sent, Undo, nothing sent when unchanged, the server's 422 mapped, claims not readable; completed with fingerprint
  and supersession; refresh by admins only; cancel; timeline; failures and edge cases). `test/recovery-helpers.test.ts` (13): period
  rules, Colombo days, corrections helpers.
- `e2e/recovery.spec.ts` (Playwright): officer opens → another administrator corrects and approves → the test wallet collects with a NEW
  key → completed, fingerprint, revoked + replaced, timeline → a verifier rejects the old credential (`credential_revoked`) and accepts
  the new one.
- **Sinhala:** `nav.recoveryCases` and the whole `recovery.*` block (incl. `queues`, `export`, `corrections`, `timeline`) need
  native-speaker review (Decisions 091, 093).

## 16. English and Sinhala (16 Dec 2026, Decision 094)

The portal's bilingual rules and how they are enforced; the shared mechanics (start language, switcher, profile preference,
pseudo-locale, review) are in [portal-i18n.md](../i18n/portal-i18n.md).

- **Every screen in both languages:** `test/i18n.test.tsx` renders the dashboard, holders (list, register), credentials (list, issue),
  recovery cases (list, open), issuer keys, staff and settings in Sinhala (heading, tab title, menu, `<html lang="si">`) and checks that
  a backend error shows the portal's own words, never the backend's text.
- **Profile preference:** `PORTAL.languagePreference` is on and the staff schema reads `preferredLanguage`. At sign-in the profile's
  language is applied; choosing a language in Settings saves it (`PATCH /auth/me`) and says "Saved to your profile" or that it failed.
  Tests: `test/settings.test.tsx` (saved, failed, applied at sign-in over the browser's choice).
- **Sinhala data entry:** names, designation, department, work location, occupation, employer, public position and address lines
  accept Sinhala, Tamil and English letters and their mixes; a mix with another alphabet shows `holders.errors.mixedScripts` (both
  languages), from the shared `scriptIssues()` (the backend gives the same issue). The ID, employee number, NIC, codes and e-mail keep
  their ASCII patterns. Tests: `test/holders-validation.test.ts` ("Sinhala data entry", two mixed-script agreement cases).
- **Claim labels:** `fieldLabel()` uses `holders.fields.<name>.label`; a field without one shows the schema's `x-univault.display` name
  in the language (else English) and warns in development (`schemaLabel()`).
- **Font:** `html:lang(si)` puts Noto Sans Sinhala first; headings line-height 1.45 (`src/index.css`).
- **Development:** `main.tsx` sets up i18n with the pseudo-locale and missing-key warnings only when `import.meta.env.DEV`.
- **Lint:** `univault/no-literal-ui-string` covers `src/**/*.tsx` and `src/**/*.ts` (locales excluded): 0 violations.
- **e2e:** `e2e/sinhala.spec.ts` (Playwright): login page switched to Sinhala → sign in → register an employee with a Sinhala name and
  designation → issue → the credentials list finds it by the Sinhala name → revoke → reload keeps Sinhala → saved from Settings, a fresh
  browser signs in in Sinhala; `afterAll` sets the admin's profile back to English for the other specs. Every text comes from the
  locale files.
- **Sinhala:** the new keys need native-speaker review ([portal-i18n-si.md](../i18n/review/portal-i18n-si.md)); the portal's texts are
  in the review package (`npm run i18n:export-review`, sheets `portal-core-strings` and `issuer-portal-strings`).
