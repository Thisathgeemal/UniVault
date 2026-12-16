# Verifier Portal: Sign-in, Session and Application Layout

**Sprint:** S3 · **Requirements:** FR-VER-01, NFR-02, NFR-04, NFR-05, NFR-08
**Decisions:** [037](../dev-log/decisions.md#decision-037-one-organisations-table-with-capabilities-and-a-role-per-portal) (organisations, roles per portal),
[038](../dev-log/decisions.md#decision-038-portal-core-the-shared-foundation-of-the-portals) (shared foundation),
040 (request templates), 015 (stack), 016 (token storage), 024 (one palette)
**Code:** `verifier-portal/src/`, `portal-core/src/`, `portal-ui/src/` · **Tests:** `verifier-portal/test/`, `verifier-portal/e2e/login.spec.ts`,
`portal-core/test/` · **API:** [verifier-api.md](../api/verifier-api.md)

## 1. What exists

- Staff sign-in, a restorable session and the protected frame, all from the shared foundation ([portal-core](../../portal-core/README.md));
- the **organisation profile** (section 4): editable for administrators with a live preview, signing key, change history;
- the **staff list** for administrators, read-only;
- the **request templates** (section 5): what may be asked for, why, and which templates the organisation uses;
- **New verification** (section 6): choose a template, show the QR code, follow the status;
- **Flagged activity** (§6.7, Decision 089): the events the activity check flagged, with a review by staff;
- two pages that say **"Coming soon"** and what they will be for;
- English and Sinhala (every Sinhala text needs native-speaker review).

## 2. Route map

| Path            | Page                 | Roles          | Notes                                   |
| --------------- | -------------------- | -------------- | --------------------------------------- |
| `/login`        | Sign in              | public         | Signed in → returnTo or the dashboard   |
| `/welcome`      | Front page           | public         | A signed-out visit to `/` lands here    |
| `/get-started`  | Request access       | public         | Demonstration: sends and stores nothing |
| `/`             | Dashboard            | admin, officer | The organisation's name; "Coming soon"  |
| `/verify`       | New verification     | admin, officer | `POST /verifier/sessions`; section 6    |
| `/sessions`     | Active verifications | admin, officer | `GET /verifier/sessions?status=`; §6.4  |
| `/sessions/:id` | A live screen        | admin, officer | Not in the menu; without the QR code    |
| `/history`      | Verification history | admin, officer | `GET /verifier/sessions/history`; §6.5  |
| `/history/:id`  | A finished session   | admin, officer | Not in the menu; status + events; §6.5  |
| `/flagged`      | Flagged activity     | admin, officer | `GET /verifier/flagged-events`; §6.7    |
| `/templates`    | Request templates    | admin, officer | `GET /verifier/templates`; section 5    |
| `/profile`      | Organisation profile | admin, officer | `GET /verifier/profile`; section 4      |
| `/staff`        | Staff                | admin          | `GET /verifier/staff`; the shared page  |
| anything else   | Page not found       | signed in      | Inside the frame                        |

`src/routes/app-routes.tsx` is the one list: the router wraps each page in `RequireRole` with its roles, and the sidebar filters the same list.
The pages are a `Record` over the route ids, so a route without a page does not compile. No path is below another one (the sidebar marks a path
and everything below it). The guards are UI only: the backend checks audience, role, capability and organisation on every request.

**Public pages** (as in the issuer portal): `/welcome` (`src/pages/landing/LandingPage.tsx`) says what the portal is for, how a verification works
(choose a template, the holder scans, see the result), its features and its privacy, with Log in and Sign up; a signed-in visitor gets "Open
dashboard". `/get-started` is the access request: verifier accounts are set up by the platform, never self-created, so the form only checks its
fields (`src/landing/request.ts`) and thanks the person. The sign-in page links back to `/welcome` and has a navy panel beside the form. The
illustration (`src/landing/Illustration.tsx`) is original, in the design tokens only, and one described image for screen readers; its Accepted
badge uses the status colours of a verified session. A deep link to a protected page still goes to `/login?returnTo=…`.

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

## 4. Organisation profile (Decision 039)

| Part                       | Administrators                                                              | Officers  |
| -------------------------- | --------------------------------------------------------------------------- | --------- |
| Profile (8 fields)         | Form: only what changed is sent; Save is disabled without a change; Discard | Read-only |
| "How holders will see you" | Follows the form while typing                                               | As saved  |
| Signing key                | Key ID, number of retired keys, **Create a new key** (asks first)           | Key ID    |
| Change history             | Field labels, staff, time; verified / verification removed                  | The same  |

- **Notice:** always above the form; a second one (announced, `role="status"`) as soon as a change would take the badge away. The preview then shows "Pending verification".
- **Preview** (`src/profile/IdentityPreview.tsx`): the wallet's VerifierIdentityCard in the portal's tokens: `brand-soft` panel, English / Sinhala (toggle buttons), host, "Verified by UniVault" in the accent or "Pending verification" in the
  expired colours, "Legal name: …" (when it differs from the name shown), privacy link (text: a preview opens nothing). Without a Sinhala name it shows the English one and says so. **Not the profile's purpose:** the wallet does not show it (Decision 046).
- **Internal description** (the API field `purpose`, 3 Dec 2026): labelled "Internal description (not shown to holders)" with the hint "For your staff and UniVault only. Holders see the fixed purpose of the request template instead, never this text." (Sinhala
  for review). Holders see the template's purpose in the wallet's own words ([templates.md](../verification/templates.md) §4.2). The field stays in the profile, the public metadata and the attestation; renaming it in the API is not worth a migration now.
- **Names that mix alphabets** (Latin with Cyrillic or Greek …) are refused by the backend; the form shows "Don't mix alphabets in a name …" on the field ([verifier-identity.md](../security/verifier-identity.md) §1.1).
- **Checks** (`form-model.ts`) say early what the backend would refuse; the backend decides. A refused value is marked on its field; the backend's own text is not shown.
- Addresses from the API must be `https` (zod), or the profile "could not be loaded".
- Leaving the page with unsaved changes does not ask.

## 5. Request templates (Decision 040)

`src/pages/TemplatesPage.tsx`, `src/templates/TemplateCard.tsx`; what the templates are: [templates.md](../verification/templates.md). One card per built-in template, also for those that are not enabled:

| Part                | Administrators and officers                                                                                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Head                | Name, purpose, badge **Enabled** / **Not enabled** (a card that is not enabled is also on the sunken surface)                                                                                                                             |
| Facts               | Credential type(s), accepted issuers ("Any UniVault issuer of this credential type"), for employment "Employer: shown as the issuer"                                                                                                      |
| What is asked for   | The schema's labels with **Required** (asterisk icon) / **Optional** (dashed circle icon), icon + word, never colour alone (Decision 047; Sinhala needs review); opening an entry (`details`: mouse, touch and keyboard) shows the reason |
| Technical details   | Collapsed: id, version and the DCQL query of the backend, with Copy                                                                                                                                                                       |
| "Use this template" | **Administrators only:** a switch, saved at once, locked while saving; a failure says so and the saved state is read again                                                                                                                |
| Latest changes      | Under the switch, for both roles: Enabled / Disabled, who ("Set up by UniVault" for the seed), when; the five newest                                                                                                                      |

Everything but the portal's own words comes from the API in both languages. The portal compiles no query: it shows the backend's (with `claim_sets` for a template with optional claims, e.g. KYC v2). Enabling a new version needs nothing: enabling is per id, the card
shows the newest version (`kyc-verification`, version 2).

## 6. New verification and the live screen (Decisions 041 and 042)

`src/pages/VerifyPage.tsx`, `src/verify/` (`LiveSession.tsx`, `use-session-status.ts`, `use-active-sessions.ts`, `session-states.ts`, `StateBadge.tsx`), `src/pages/ActiveSessionsPage.tsx`, `LiveSessionPage.tsx`;
API: [verification-sessions-api.md](../api/verification-sessions-api.md) §3. For administrators and officers.

### 6.1 Starting

Only **enabled** templates, as a radio group of cards (purpose, attributes); none enabled: what to do. **Start verification** creates the session and opens its live screen on the same page, with the QR code.

**Where the QR content is:** in the page's state only (`createSession()` is called directly; no cache, storage, address or log). It holds no secret of a holder, but whoever has it can fetch the request. The **nonce never reaches the portal**. The same session
opened from Active verifications (`/sessions/:id`) therefore has **no QR code**: "The QR code can't be shown again" (cancel it and start a new one if the holder still needs to scan). After a reload, start again.

### 6.2 The live screen (`LiveSession`)

| Part     | Detail                                                                                                                                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header   | Template name (en / si), start time (Asia/Colombo), a short reference (the first 8 characters of the id, never the whole id), the state badge                                                                                               |
| Progress | portal-ui `Stepper`: Waiting for wallet → Wallet opened request → Response received → Result. An expiry or cancellation stops at the step the session had reached                                                                           |
| QR code  | Only in `pending` and `request_retrieved`: it stays when the wallet has opened the request (it may be fetched again), with "The wallet opened the request". **Show full screen**                                                            |
| Time     | Countdown on the **server's** clock (offset from `serverTime`, `timed()`/`useNow()`), amber in the last minute. At zero the status is asked for at once; only its `expired` ends it ("The time is up. Checking with the server…" meanwhile) |
| Actions  | **Cancel verification** and **New QR code** (cancels the old one first), both after an in-page `ConfirmDialog` (never `window.confirm`). A 409 (the holder answered first) is no error: the next status says what happened                  |

| State               | Badge (set, icon)           | Panel                                                                                                            |
| ------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `pending`           | Waiting (pending, QR)       | QR code, countdown, "Waiting for the holder…"                                                                    |
| `request_retrieved` | Opened (pending, phone)     | QR code, countdown, "Opened on the holder's phone – the wallet opened the request"                               |
| `response_received` | Checking (pending, refresh) | "Checking response…" with a spinner (until `verifyPresentationForSession()`: see the evidence guide's dev route) |
| `verified`          | Verified (valid, check)     | "Verification successful", **Start new verification**, **View result** (the result page, §6.6)                   |
| `rejected`          | Failed (revoked, X)         | "Verification failed", the reason in words (`reasonText()`, §6.6) and **View result**                            |
| `declined`          | Declined (revoked, hand)    | "The holder declined to share"                                                                                   |
| `expired`           | Expired (expired, clock)    | "This request expired", **Start new verification**                                                               |
| `cancelled`         | Cancelled (expired, ban)    | "Verification cancelled", **Start new verification**                                                             |

Final states have **no QR code**; their panel is in the state's status colours (`STATUS_SET_CLASSES`: a verification's status is what they mean) with its own icon and heading. Everything else uses neutral colours.

**Accessibility:** a polite live region names every change of state (once); the focus moves to the result's heading when a running session ends; the ticking digits are a `timer`, never announced: the countdown speaks only with one minute left and at
the end. Every state has its own icon and words (never colour alone).

### 6.3 Polling (`useVerificationSessionStatus`)

- `GET /verifier/sessions/:id/status?sinceVersion=N` **every 2 s**; a `204` (unchanged) keeps the state and the last clock offset. On `/verify` the creation is the first status (version 1); on `/sessions/:id` it is asked for at once.
- **Stops** at a final state. **Never two requests at once:** the next one is planned only when one is over.
- **Hidden tab:** paused, the request in flight aborted; asked at once when visible again. **Leaving:** aborted (`AbortController`).
- **Reconnecting:** no connection, 5xx, 429 or an unreadable answer keep the last known state and show "Reconnecting… The status shown may be out of date."; the next try waits **2, 4, 8, then 15 s** (until one succeeds, which resets it).
- **401:** the portal's API client signs the user out (portal-core, session-ending codes); polling stops. **404 / 400:** "Session not found" with a way back (unknown, another organisation's, or not an id).
- Why polling and not a push: Decision 042.
- **NFR-07 display timing (development only, Decision 067):** when the live screen sees a session change from running to final, `recordDisplayTiming()` (`src/verify/perf-log.ts`) records P6 = (`Date.now()` + the status poll's clock offset) − the server's `completedAt`, with the 8-character reference, the state, both instants and the offset (memory only, at most 200, gone with the page; one console line `[NFR-07] P6 <ref> <state>: <ms> ms`). A quiet **Copy timings (development)** button under the final panel (inline `import.meta.env.DEV`: not in a production build) copies `{ kind: "univault-nfr07-portal", version: 1, timings }` for `npm run perf:report`. Never a claim, reason, staff member or QR content. A session opened after it ended records nothing.

### 6.4 Active verifications (`/sessions`)

Two sections, each a list of cards (template, badge, "Started by" display name, start time; **time left** on the server's clock for those in progress, the end time for those that ended): **In progress** (`?status=active`) and **Ended in the last 24 hours**
(`?status=recent`, at most 50). Both are asked for every 5 s while the tab is visible (TanStack Query). A card opens the live screen. Nothing in progress: "No verification in progress" with **Start verification**.

### 6.5 Verification history (`/history`, Decision 045)

`src/pages/HistoryPage.tsx`, `HistoryDetailPage.tsx`, `src/api/history.ts`, `src/history/ResultBadge.tsx`; API: [verification-sessions-api.md](../api/verification-sessions-api.md) §3.2–§3.3. It replaces the "Coming soon" Verification log. The backend applies the scope:
administrators get the organisation's finished verifications, officers their own.

| Part          | Detail                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Columns       | Date and time (when it ended, Asia/Colombo, with the offset: "1 Dec 2026, 10:00 am (+05:30)"), Reference (the id's first 8 characters, a link), Template (name and version), Credential type ("(requested)" when nothing trusted was presented), Result, **Activity** (§6.6.1), **Started by (administrators only)**                                                                                                              |
| Result        | `ResultBadge`: Accepted / Rejected / Declined / Expired / Cancelled with the state's status colours and icon from `session-states.ts` (`STATE_PRESENTATION`); status colours nowhere else on the page                                                                                                                                                                                                                             |
| Activity      | `ActivityBadge` (`src/anomaly/ActivityCheck.tsx`, Decision 088): the item's `anomalyLabel` only, a small icon + word: **Unusual** (amber, warning triangle), **Normal** (circle-check, neutral), **Not checked** (`not_scored`: info, grey), a dash without a check (declined / expired / cancelled, or a result from before scoring). The word has an sr-only "Activity check:" before it                                        |
| Score         | Decision 089: `ActivityScore` (`src/anomaly/ActivityCheck.tsx`): the item's `anomalyScore` with two decimals ("0.81"), a focusable value with the tooltip "Flagged above 0.62" (the item's `anomalyThreshold`); a dash and "No score" (screen readers) when the result was not scored or has no result. On cards too                                                                                                              |
| Sort          | Decision 089: a Sort select, **Newest** (default, `completed_at`) or **Highest score** (`?sort=score` in the URL, sent as `sort=anomaly_score`: score descending, unscored last, keyset cursor with the id as tie-break). Clear filters keeps the sort; a filter keeps it too                                                                                                                                                     |
| Small screens | Below 640 px (`sm`) cards with the same facts (the Activity badge included), each a link; the table above it                                                                                                                                                                                                                                                                                                                      |
| Filters       | From / To (calendar days; sent as `00:00:00.000` / `23:59:59.999` with the offset, `dayBound()`), Result (checkboxes, several), Template (all built-in templates, from the templates API), Reference (portal-ui `SearchInput`, 300 ms; searched from 4 hexadecimal characters), Started by (administrators only, from the staff list), **Activity** (All / Suspicious / Normal / Not checked → the backend's `?anomaly=suspicious | normal | not_scored`, Decision 088). **All in the URL query** (`from`, `to`, `result`, `template`, `reference`, `createdBy`, `activity`): Back, a reload and a shared link keep them; malformed values are left out. **Clear filters** |
| Pages         | **Load more** with `nextCursor` (TanStack Query `useInfiniteQuery`), newest first. Chosen over Next / Previous: the backend's keyset cursor only goes forward, and a stack of cursors for "Previous" would add state without helping someone looking for a recent verification                                                                                                                                                    |
| States        | Skeleton under the table's headings (cards: blocks), announced; "No verifications match these filters" with Clear filters; "No finished verifications yet"; an error with Try again                                                                                                                                                                                                                                               |
| Count         | "N verifications shown" (and "More are available.") in a polite live region                                                                                                                                                                                                                                                                                                                                                       |

**A finished session** (`/history/:id`): header (reference, template, result badge, started and ended with the offset), **What happened**: an ordered list of the session's events with a label per state ("The holder's wallet opened the request", "Verification failed", …) and
the reason in words (a rejection: `reasonText()` of the shared reason module, §6.6; a decline: `access_denied` or another wallet code), and **View result** for verified and rejected sessions (`ViewResultButton`, shared with the
live screen: a link to the result page that carries where it came from) and, for those, the **activity check as a compact card** (§6.6.1: the label only, looked up in the history list by the session's reference, `fetchHistoryItem()`; no
score, no reasons, never the result endpoint, so still no claim is loaded; a failed lookup shows no card). Back returns to the list with its filters. Unknown or not visible (a colleague's, for an officer): "Verification not found"; other failures: Try again.

- **No claim anywhere:** the history and events endpoints have none (a test checks the fixtures and the page). The data is in the TanStack Query cache (memory) only, never in localStorage or sessionStorage (tested).
- **Accessibility:** the table has a caption and column headers; the reference is a real link (a click anywhere in the row is a mouse convenience); the timeline is a list named by its heading; filters have labels, results a fieldset with a legend.
- Active verifications' "Ended in the last 24 hours" links to **View all history**.
- **Status at the time of verification (Decision 061):** the outcome step of the timeline says "Status at the time of verification: <status>" where the history's own data tell it (`statusAtOutcome()` in `result-checks.ts`): verified = Active (every check passed); a
  rejection whose first failure is the status = Revoked, Replaced by a newer credential, No status on record, Could not be checked or Too old to rely on. Otherwise (another check failed first; `credential_expired`, which the integrity check uses too; a decline) no
  line: the result page has the details. The history and events endpoints carry no status evidence (that stays in the result endpoint), so this is derived, never fetched.

### 6.6 The result page (`/sessions/:id/result`)

`src/pages/ResultPage.tsx`, `src/api/results.ts` (zod schema, `fetchResult()`), `src/verify/reason-texts.ts`, `src/verify/result-checks.ts` (`orderedChecks()`, `isAccepted()`); API: [verification-sessions-api.md](../api/verification-sessions-api.md) (`GET /verifier/sessions/:id/result`); checks and codes:
[presentation-verification.md](../verification/presentation-verification.md).

| Part           | Detail                                                                                                                                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opened from    | **View result** (`ViewResultButton`) on the live screen and the history detail, for `verified` and `rejected` sessions. It passes `state.from` (path, query, state); **Back** returns there (filters kept), without it to the live screen                     |
| Banner         | Accepted (valid set, circle-check) or Rejected (revoked set, X) with one sentence, template and version, issuer (and "Verified issuer"), credential type, time with the offset, short reference. Its heading gets the focus on load                           |
| What failed    | Rejected only, FIRST: every failed check by name with the words of its reason code                                                                                                                                                                            |
| Checks         | An ordered list of the five checks in the fixed order (`orderedChecks()`): status in words and icon (passed, failed, not checked), a sentence for each, the sub-checks in a `<details>` ("Details of …"). The revocation row adds the status evidence (below) |
| Shared details | Accepted only: a table (caption, column headers) of the template's claims; an optional one not shared = **"Not shared (optional)"**; Yes / No for booleans; the retention notice "These details are deleted automatically on …"                               |
| Other messages | Rejected: details are not shown. After the retention: "deleted after the retention period". Unavailable (`disclosuresUnavailable`, e.g. not decryptable, Decision 050): "These details are unavailable."                                                      |
| States         | Loading (spinner); 404 / 400: "Result not found"; 409: "No result yet" with a link to the live screen; any other failure: an error with **Try again** (two automatic retries first, none for 404 / 409)                                                       |

#### 6.6.1 The activity check card (Decision 088)

`src/anomaly/ActivityCheck.tsx` (`ActivityCheckCard`, `ActivityCheckCompact`, `ActivityBadge`), `src/anomaly/activity-check.ts` (`activityCheckOf()`, `formatScore()`), `src/anomaly/anomaly-reason-texts.ts` (the reason words); data: the result's `anomaly`
([integration.md](../ai/integration.md) §7, §10). **Advisory** (Decisions 069, 088): it never changes the banner, the checks or the shared details, and it sits **after the checks, before the shared details**: never above or inside the banner. The
banner's heading keeps the focus; the card follows in the reading and focus order.

| State                                                                                 | Look                                                       | Words                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Normal (`scored`, `normal`)                                                           | Neutral: `surface`, border, circle-check                   | "Normal activity"; score line; model                                                                                                                                                         |
| Suspicious (`scored`, `suspicious`)                                                   | **Amber** warning: `status-expired-bg` / `-text`, triangle | "Unusual activity — review recommended"; one sentence; score line; model; **What was unusual** (the reasons); never the rejected red                                                         |
| Not scored (`not_scored`)                                                             | Grey: `surface-sunken`, info icon                          | "Activity check unavailable"; "Reason: <words>" (timeout → "the activity service did not answer in time", …; unknown → "an unknown problem"); "The verification result above is unaffected." |
| No anomaly (`null`, before scoring)                                                   | Grey, circle-minus                                         | "Not checked — activity checks were not enabled at the time."                                                                                                                                |
| Malformed payload (any other shape, or a label that disagrees with score ≥ threshold) | as Not scored                                              | Reason "the activity service gave an answer that could not be used"                                                                                                                          |

- **Score line:** "Score 0.81 · flagged above 0.64": two decimals (`toFixed(2)`), the threshold, **never a percentage**; the model ("Model iforest-v1") in caption text.
- **Reasons** (`anomaly-reason-texts.ts`, keyed by the request field the service names, or a feature of feature set v1 read as its source): the verification's and the organisation's own fields have specific words without a number
  ("Your organisation started unusually many verifications in the last hour"); **holder-related fields** (`credential_verifications_1h`, `credential_distinct_verifiers_1h`, any other `credential_*` count, `network_hint_sessions_1h`,
  `device_unrecognised`, `device_platform`) are ONE generic sentence, "Unusual usage pattern for this credential", never a count or a value; an unknown name: "Another unusual pattern". Each sentence once, in the service's order.
- **"What is this?"** (`<details>`): a statistical signal from the anomaly model; it can be wrong; it never changes validity or the result; the score runs 0–1, higher = more unusual; not a probability or a percentage; at or above the threshold = flagged.
- **Accessibility:** a region labelled by its h2 "Activity check"; icon + words (icons `aria-hidden`); nothing sideways at 360 px (e2e); English and Sinhala.
- **Defence in depth:** `test/activity-check.test.tsx` renders accepted and rejected results with normal, suspicious, not scored, missing, null, malformed, inconsistent and string payloads and requires the banner, What failed, the checks and the shared
  details to be byte-identical to the page without an anomaly.
- **Screenshots** (not taken yet; steps in [s4-risk-badges-guide.md](../dev-log/evidence/s4-risk-badges-guide.md)): `s4-badge-normal`, `s4-badge-suspicious`, `s4-badge-not-scored`, `s4-badge-rejected-normal`, `s4-badge-explainer`,
  `s4-badge-holder-reason-generic`, `s4-badge-history-filter`, `s4-badge-sinhala`, `s4-badge-tests` (`.png`, in `docs/dev-log/evidence/`).

**Status at the time of verification (Decision 061, revocation row, `StatusEvidenceLines`):** from the result's `status` (API §3.1):

- "Status at the time of verification" (heading; a later revocation does not change a past result, which the row also says: "A later revocation does not change this result.");
- "Status: Active / Revoked / Replaced by a newer credential / Expired / No status on record / Could not be checked / Too old to rely on";
- "Status checked at <local time> (+05:30) (live | cached | signed status list)" in a `<time datetime>`; without a lookup answer: "No status answer was received.";
- the limit applied: "Must be no older than 60 seconds." (the template's or the platform's); for a stale status also its age: "It was 301 seconds old when it was checked.";
- a result recorded before the evidence existed (`status: null` while the check ran, or an older backend without the field): "No status details were recorded for this verification."; not checked (no issuer to ask): nothing.

The template card (§5) shows a template's own limit ("Credential status: Must be no older than 60 seconds", Decision 060).

**Reason words: ONE module.** `reason-texts.ts` has `CHECK_IDS`, `SUB_CHECKS`, `REASON_GROUPS` (each of the backend's 39 codes under the check that uses it first; `internal_error` under `any`), `reasonTextKey()` and `reasonText(t, code)` (unknown or empty → `reasons.generic`). The words are
the top-level `reasons.*` of `en.ts` / `si.ts`. The result page, the live screen and the history timeline use it; the old `verify.reasons`, `reasonKey()`, `KNOWN_REASONS` and the development-only `dev_simulated` words are gone. `test/reason-texts.test.ts` reads the backend's
`REASON_CODES`, `CHECK_IDS` and sub-checks from its source file and fails for a code without words in both languages, or a word without a code.

**Defence in depth:** the page shows Accepted only when the backend says `accepted` AND each of the five checks is there once with `passed` (`isAccepted()`); otherwise Rejected, with no shared details. A missing check is shown as not checked. The answer is parsed by a
zod schema (an unreadable one is the error state).

**Privacy:** the claims are only in the page's query (`gcTime: 0`: gone when the page is left); never in localStorage, sessionStorage, the URL or the console (tests spy on them). Every view is audited by the backend with claim NAMES only.

**Accessibility and screens:** the checklist is a list named by its heading, every status has an icon AND a word (never colour alone; status colours only in the banner), the table scrolls inside its box, nothing scrolls sideways at 360 px (e2e). English and Sinhala.

### 6.7 Flagged activity (`/flagged`, Decision 089)

`src/pages/FlaggedPage.tsx`, `src/api/flagged.ts`, `src/flagged/use-flagged-badge.ts`; API: [verifier-api.md](../api/verifier-api.md) §6b. One row per **event** whose latest activity
check is Suspicious: a verification started (`session_created`), finished (`verified` / `rejected`) or a refused submission (`submission_refused`); background scores included, so a burst of
started sessions shows here although no result exists. The scope is the backend's: administrators see the organisation's flags (also those without a session), officers only the flags of
sessions they started; the page says which (`flagged.scope.*`).

| Part          | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Columns       | Time (Asia/Colombo with "+05:30"; a button that opens the detail), Event in words ("Verification started", "Verification accepted", "Verification rejected", "Submission refused"; other stored types have their own words, an unknown one "Other verification event"), Template (name, version; credential type when known), Score ("0.86 (flagged above 0.62)"), Why flagged (reason words from `anomaly-reason-texts.ts`: holder-related features as ONE generic sentence, never a number), Review state                                                                                |
| Review state  | `ReviewStateBadge`: **New**, **Reviewed: legitimate**, **Reviewed: concern**, each with its icon in NEUTRAL styles (no status colours: a review is not a verification's status). Amber appears only on the detail's Suspicious badge                                                                                                                                                                                                                                                                                                                                                       |
| Filters       | From / To (days with the offset, `dayBound()`), Event type, Review state (New, Reviewed: legitimate, Reviewed: concern), all in the URL (`flaggedFiltersFrom()` / `flaggedFiltersToParams()`); Clear filters                                                                                                                                                                                                                                                                                                                                                                               |
| Pages         | Load more with `nextCursor` (newest first, 25 a page); "N flags shown" in a polite live region                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Small screens | Below 640 px cards (buttons) with the same facts; nothing scrolls sideways at 360 px (e2e)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| States        | Skeleton; "No flagged activity for these filters" (with Clear when filtered); an error with Try again                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Detail        | A dialog (`Dialog`): the Suspicious badge, time, event, template, credential type, reference, score + threshold, model, the reasons and the advisory sentence; a link to the session (the result page for accepted / rejected, the history detail otherwise; without a session: a sentence saying it belongs to no verification); the current review (who, when, category, "(N earlier reviews kept)") and the **Review** form                                                                                                                                                             |
| Review        | Decision (radios: Legitimate / Concern) + category (a select of the decision's categories only: legitimate = known busy period, staff testing, system issue, other; concern = suspected misuse, system issue, other); Save sends `POST /verifier/flagged-events/:id/review`; no free text. A new review replaces the shown state, earlier ones stay in the backend (append-only). Errors in `Alert variant="destructive"` ("no longer available" for 404). The dialog keeps the event it opened with, so a review that removes it from a filtered list ("New") still shows the saved state |
| Menu count    | `useFlaggedBadge()` (`GET /verifier/flagged-events/summary` every 60 s, no retry): a pill with the number of New flags next to "Flagged activity" (99+ above 99); the link's name "Flagged activity 3 new flags". portal-core's `PortalLayout` takes `useSidebarBadges`, portal-ui's `Sidebar` draws `badge`                                                                                                                                                                                                                                                                               |

- **Privacy:** the API never returns a network hint, a credential activity count or a staff id; the page shows the reasons' NAMES as words only. The data lives in the TanStack Query cache (memory), never in browser storage (tested).
- **Accessibility:** a table caption, labelled filters, the time cell a real button (a click anywhere in the row is a mouse convenience), radios in a fieldset with a legend, Escape closes the dialog and focus returns.

## 7. Looks and texts

The frame is portal-ui's `AppShell` in "Navy and azure"; the role tag "Verifier portal" with the shield-check icon is the only difference from the
issuer portal (Decision 024). Placeholders use `ComingSoon`: a badge, a title and what the page will be for; no date and nothing to press. Texts: the shared ones
(`portal-core/src/i18n/locales`) plus `verifier-portal/src/i18n/locales`; a test checks that a portal text never replaces a shared one.

**Sinhala strings for review** (marked `// needs native-speaker review` in `si.ts`): every string of the file; new on 2 Dec 2026 (Decision 042): `nav.activeVerifications`; in `verify`: `announceExpired`, `timeUp`, `loading`, `startedAt`, `reference`,
`unknownTemplate`, `reconnecting`, `notFound.*`, `qrNotShown.*`, `actions.startNew`, `actions.viewResult`, `actions.backToList`, `steps.*`, `badges.*` (8), `states.*` (8 titles and messages; `request_retrieved.message`, `response_received.*`,
`verified.*`, `rejected.*`, `declined.*` and `expired.*` are new or changed); the whole `sessions` section (12). New on 2 Dec 2026 (Decision 045): `nav.verificationHistory` and the whole `history` section (columns, results,
filters, counts, empty and error texts, the detail page, the timeline labels, the declined reasons). New on 3 Dec 2026 (Decision 050, the result page): the whole top-level `reasons` section (35 codes and `generic`, replacing `verify.reasons` and
`verify.viewResultLater`) and the whole `result` section (banner, states, check names, "passed" sentences, sub-check names, shared-details texts). New on 3 Dec 2026 (Task 10, Decisions 057 and 058): `reasons.issuer_signature.issuer_key_revoked`,
`reasons.issuer_signature.issuer_key_not_active`, `reasons.revocation_status.status_stale` and `result.checks.sub.status_fresh`. New on 4 Dec 2026 (Decisions 060 and 061): the whole `result.statusEvidence` section (heading, result, checked at, limit, age, no answer,
not recorded, unchanged, 3 sources, 7 results), `history.detail.statusAtVerification`, `templates.statusAgeLimit`, `templates.statusAgeLimitValue`. New on 13 Dec 2026 (Decision 086, lost-device recovery):
`reasons.holder_binding.holder_key_deactivated` and `result.checks.sub.holder_key_active` ("Wallet key still active"). New on 14 Dec 2026 (Decision 088, the activity check): the whole top-level `activity` section (heading, the four states,
unaffected texts, score and model lines, `compactMore`, `reasonsHeading`, 11 `notScoredReasons`, 27 `reasons` incl. `holder` and `generic`, the three explainer paragraphs, `badges.*`, `filter.*`, `column`). New on 14 Dec 2026 (Decision 089, flagged activity):
`nav.flaggedActivity`, `activity.scoreColumn`, `activity.scoreTooltip`, `activity.noScore`, `activity.sort.*` and the whole top-level `flagged` section (scope, menu count, caption, columns, event types, filters, detail, review states, decisions and categories).

## 8. Security and hosting

- **CSP** in production builds (`cspMetaTag()` of portal-core): the policy of [issuer-portal.md](issuer-portal.md) §6. `npm run build` fails when it is missing,
  when it allows unsafe code, for an inline script and for `eval` / `new Function`.
- **Headers the static host must send, SPA fallback, `VITE_` rule:** as in issuer-portal.md §6. `public/_redirects` is the fallback for Netlify and Cloudflare Pages.
- **Ports:** 5174 (dev), 4174 (preview), 5181 and 4101 (e2e). **CORS:** `http://localhost:5174`, and the deployed origin in production.

## 9. Tests

| Suite                                       | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/login.test.tsx`                       | Request and landing page, one message for wrong password / no role / unknown address, lockout time, redirect and back, storage rule, a token of the issuer portal                                                                                                                                                                                                                                                                                                 |
| `test/pages.test.tsx`                       | Menu and guards by role, staff list admin-only, role tag and icon, the "Coming soon" dashboard, both languages                                                                                                                                                                                                                                                                                                                                                    |
| `test/profile.test.tsx`                     | Form (only changes, notice before and after, discard, checks, server refusals, once), preview (both languages, colours, text is text), officers, key rotation and its refusals, history, loading, form model                                                                                                                                                                                                                                                      |
| `test/templates.test.tsx`                   | Cards, badges, reasons, DCQL, Sinhala, the switch (saving, refusal, no connection), officers, loading                                                                                                                                                                                                                                                                                                                                                             |
| `test/verify.test.tsx`                      | Choice, the QR code decoded and where it is kept, header and steps, all 8 states (panel, colours, icon, words, no QR code when final), server clock, what is read out, focus, cancel, new QR code, races, Sinhala                                                                                                                                                                                                                                                 |
| `test/session-status.test.tsx`              | Polling: every 2 s with sinceVersion, 204, stop at a final state, hidden tab, no overlap, abort on leaving, refresh in flight, backoff 2 → 4 → 8 → 15 s and recovery, 401, 404 / 400                                                                                                                                                                                                                                                                              |
| `test/history.test.tsx`                     | History: every result, time with the zone, requested type, admin vs officer (column, filter, request), each filter in the URL and the request, the URL restoring them, debounced reference, Load more and the end, empty / error / loading, the detail (timeline, reasons, View result, Back with filters, not found, error, a running session), the menu and View all history, keyboard and row click, Sinhala, no claim, no browser storage                     |
| `test/sessions-page.test.tsx`               | Active verifications: both sections, time left on the server's clock, empty state, refresh every 5 s, failures, the menu, a row's live screen without the QR code, cancel there, Sinhala                                                                                                                                                                                                                                                                          |
| `test/result.test.tsx`                      | The result page: accepted and rejected banners, What failed first, the five checks and sub-checks, not shared (optional), rejected / expired / unavailable details, retention, inconsistent answers (`isAccepted()`), 404 / 400 / 409 / error and retry, Back to where it came from, focus, Sinhala, no claim in storage or console                                                                                                                               |
| `test/activity-check.test.tsx`              | The activity check (Decision 088): each state's icon, words and colour class (amber, never revoked), the score line (two decimals, threshold, no "%"), the model, reasons (holder generic, unknown generic), Not Scored reasons, malformed payloads, the explainer, place and focus, Sinhala; the outcome identical for any payload (accepted / rejected × 8 payloads); the history column, filter (URL, request, restore, Sinhala) and the detail's compact card |
| `test/flagged.test.tsx`                     | Decision 089: the history's Score column (two decimals, tooltip, dash), sort in the URL and the request, Clear keeps it; the flagged page (columns, words, neutral review badges, scope texts), filters in the URL, empty and error states, Load more, cards, the detail and its link, the review flow for an admin and an officer (categories per decision, 404 / 500, a filtered list), Escape, the menu count, Sinhala, no browser storage                     |
| `test/anomaly-reason-texts.test.ts`         | Every feature of feature set v1 (read from `docs/ai/features-v1.md` and `ai-service/features/registry.py`) and every field of the score request schema has words in both languages; holder reasons generic without a number; unknown names generic                                                                                                                                                                                                                |
| `test/reason-texts.test.ts`                 | Every backend reason code has words in English and Sinhala, nothing else is there, checks and sub-checks are the backend's, unknown codes are generic                                                                                                                                                                                                                                                                                                             |
| `e2e/templates.spec.ts` (Playwright)        | Real backend: seeded defaults, reason, the query, enabling survives a reload; officer without switches, Sinhala                                                                                                                                                                                                                                                                                                                                                   |
| `e2e/history.spec.ts` (Playwright)          | Real backend with the seeded history: the admin's 25 + Load more, Started by, a result filter in the URL that survives a reload, a rejection's timeline, View result (the result page) and Back; an accepted result (expired details) at 360 px; the officer's own only, no Started by; cards at 360 px without sideways scrolling                                                                                                                                |
| `e2e/activity-check.spec.ts` (Playwright)   | Real backend with the seeded activity checks (no AI service in e2e): Suspicious filter in the URL and after a reload, the Unusual badge, the compact card, the result's amber card under an unchanged Accepted (score, reasons, explainer) at 360 px; a rejected result with a Normal card; Not checked (timeout); a result from before scoring                                                                                                                   |
| `e2e/flagged-activity.spec.ts` (Playwright) | Real backend with the seeded flags (no AI service): the officer's history Score column and Highest score sort; the admin's 8 flags, the burst by event type, the refused submission, a review that lowers the menu count and shows Reviewed: concern; the officer's 6 flags, a review, the empty state, cards at 360 px                                                                                                                                           |
| `e2e/verify.spec.ts` (Playwright)           | Real backend: the QR code on screen is decoded and its request fetched; the portal sees it; a new code and a cancellation end the old one; a wallet's decline reaches the live screen (focus) and the list; no sideways scrolling at 360 px                                                                                                                                                                                                                       |
| `portal-core/test/`                         | The foundation, run for both portals                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `e2e/login.spec.ts` (Playwright)            | Real backend: admin → profile, dashboard, staff, refresh, sign-out; officer without Staff; issuer-only staff refused (two kinds); an issuer token accepted neither by page nor API                                                                                                                                                                                                                                                                                |
| `e2e/profile.spec.ts` (Playwright)          | Real backend: the internal description (`purpose`) keeps the badge, a new name takes it, key rotation, history, the public metadata says the same; officer read-only                                                                                                                                                                                                                                                                                              |
| `scripts/check-production-bundle.mjs`       | Run by `npm run build` (section 8)                                                                                                                                                                                                                                                                                                                                                                                                                                |

## 10. Not done yet

A logo; staff administration; a warning when leaving unsaved changes; pushing updates instead of polling (SSE, Decision 042).

**Languages (Decision 094, [portal-i18n.md](../i18n/portal-i18n.md)):** the portal uses portal-core's shared helpers (start language: saved
choice → browser `si*` → English; the switcher; `<html lang>`; in development the pseudo-locale and missing-key warnings from
`main.tsx`), the Sinhala font rule of `index.css` and the lint rule `univault/no-literal-ui-string` (one reviewed exception: the anomaly
label code in `FlaggedPage.tsx`). Not yet: the staff profile preference (`languagePreference` is off; its staff schema drops
`preferredLanguage`, so the language stays per browser) and the review sheet of its own texts.
