# Sprint 3: Verifier Portal and Selective Disclosure (MVP)

| Item   | Detail                                                                                                   |
| ------ | -------------------------------------------------------------------------------------------------------- |
| Dates  | Mon 30 Nov – Sat 5 Dec 2026                                                                              |
| Goal   | A verifier can ask for claims of a credential, the holder chooses what to share, and the result is shown |
| Review | Sun 6 Dec 2026                                                                                           |

[Back to the dev-log index](README.md)

Sprint 2 follow-up work done in this sprint's dates (30 Nov and 1 Dec) is logged in [sprint-2.md](sprint-2.md).

## Daily log

### Tue 1 Dec (verifier organisations, roles and authentication, part 1: backend)

- **Done:** **Decision 037:** one `organisations` table with capabilities (issues, verifies) and a role per portal. **Migration 0013:** `issuers` and `issuer_staff` are renamed, not copied (ids, foreign keys
  and rows untouched); `issuers` is now a view of the organisations that issue, so a verifier does not exist for wallets; roles mapped to `issuer_admin` / `issuer_officer`; `verifier_profiles`; triggers for
  the capabilities. Compared on a copy of the development database: all rows identical. **Auth:** login names the portal, token audience per portal, guards per route group, one rule (`sessionFor()`) at login and
  with every request; a refused portal looks like a wrong password and counts as one. **API:** `GET` / `PATCH /verifier/profile`, `GET /verifier/staff`. **Seed:** a recruitment agency, a phone shop, and the bank
  in both roles. The issuer portal sends its portal and maps the roles where it reads them; its screens did not change. The evidence scripts log in with a portal.
  Backend 934 → **1040** (31 files; 93.83 / 90.68 / 95.87 / 94.1), issuer portal 541, e2e 19.
- **Found on the way:** a disabled account with the right password did not count towards the lockout, so five tries told whether the password was right; it counts now. Decision 036 was missing from the decision index.
- **Next:** Part 2 (verifier portal, next entry).
- **Blockers:** None.
- **Evidence:** `backend/test/verifier-portal.test.ts`, `backend/test/db/schema.test.ts` (migration 0013), `backend/test/db/seed.test.ts`; `scripts/evidence/s2-openid4vci.ps1` (identifiers unchanged).

### Tue 1 Dec (verifier portal on a shared foundation, part 2)

- **Done:** **Decision 038:** new package `portal-core` with everything the portals share besides their looks (auth provider and session restore, token storage, 401 and expiry handling, returnTo, API client and
  error format, RequireAuth / RequireRole, layout, login page, staff page, status pages, language switcher, dates, shared texts, CSP and build settings, e2e backend), configured per portal. The issuer portal uses it;
  no page, address, storage key or text changed. **Verifier portal:** sign-in, dashboard, new verification, log, templates ("Coming soon"), organisation profile (read-only), staff (admins), English and Sinhala
  (for review), CSP, SPA fallback. Both portals now end a session of the other portal. portal-core **63** tests (98.6 / 94.69 / 98.21 / 99.45), verifier portal **27** (100 / 81.25 / 100 / 100) and **5** e2e, issuer
  portal 541 → **529** (12 moved; 98.21 / 92.86 / 98.48 / 98.83) and 19 e2e, portal-ui 101 → **102**. Both production builds opened in Chromium under their CSP: no console message.
- **Next:** Screenshots; native-speaker review of the new texts; verification requests (OpenID4VP).
- **Blockers:** None.
- **Evidence:** `portal-core/test/`, `verifier-portal/test/`, `verifier-portal/e2e/login.spec.ts`; pictures: [s3-verifier-login-guide.md](evidence/s3-verifier-login-guide.md) (to be taken).

### Tue 1 Dec (follow-up: verifier portal branches, key store 503)

- **Done:** Tests for the three untested branches of the verifier portal (dashboard without a session, `fetchProfile` without a signal, a date that cannot be read): 27 → **30** tests, branches 81.25 → **100%**,
  threshold 81 → **99**. Key store tests five times in a row on mains power: 5 × 35 passed, the 503 of Issue 1 **not reproduced**.
- **Next:** As above.
- **Blockers:** None.
- **Evidence:** `verifier-portal/test/pages.test.tsx`; Issue 1.

### Tue 1 Dec (verifier organisation profile and verifiable identity)

- **Done:** **Decision 039** (after reading OpenID4VP 1.0 Final, sections cited there): UniVault vouches for verifiers. **Migration 0014** (checked on a copy of the development database: organisations, staff, keys, holders and
  credentials identical). **Profile** of eight fields, `verified` / `unverified`; a change of a name, the legal name or the website takes the verification away in the same transaction; audit of field names only;
  `org:verify` / `org:unverify`. **Keys:** ES256 for verifiers and the platform in the key store (start-up check, bundle, rotation; only the active key is published). **Public metadata** at
  `/.well-known/univault-verifier/api/v1/verifiers/<id>`, signed by the platform with `Accept: application/jwt`; platform keys at `/.well-known/univault-platform`. `signRequestObject()` (no endpoint yet). **Portal:** form with
  live preview, notices, key rotation, history; officers read-only. **Wallet:** `fetchVerifierIdentity()`, `verifyRequestObject()`, `VerifierIdentityCard` in the UI kit; no disclosure flow. The wallet's code is tested against the real backend.
  crypto-core 811 → **822** (99.54 / 98 / 100 / 99.74), backend 1040 → **1114** (34 files; 93.24 / 90 / 96.46 / 93.45), verifier portal 30 → **51** (100 / 100 / 100 / 100) and e2e 5 → **7**, wallet 1894 → **1963** (99.49 / 97.58 / 99.3 / 99.95).
- **Found on the way:** the first version of migration 0014 failed on a profile with `<` in a text (a NOT VALID check still applies to the migration's own UPDATE): such characters are replaced by brackets now. Caught by its test.
- **Next:** Verification requests (OpenID4VP) with `signRequestObject()`; the disclosure screen with the card; screenshots; native-speaker review of the new texts.
- **Blockers:** None.
- **Evidence:** `backend/test/verifier-identity.test.ts`, `wallet-verifier.test.ts`, `org-verify-cli.test.ts`, `wallet/test/verifier-identity.test.tsx`, `verifier-portal/test/profile.test.tsx`, `verifier-portal/e2e/profile.spec.ts`;
  [s3-verifier-profile-guide.md](evidence/s3-verifier-profile-guide.md) (pictures to be taken).

### Tue 1 Dec (verification request templates)

- **Done:** **Decision 040** (after reading OpenID4VP 1.0 sections 6, 7, 15, B.3 and Appendix D, and HAIP 1.0 sections 5 to 7). **Templates** in `claims-validation/src/templates.ts` (employment, KYC, age 18+, en and si): claims and labels checked against the schema files by
  tests and at the backend's start; released versions pinned. **DCQL:** `toDcqlQuery()`, tested against the specification's rules and examples. **Migration 0015**, `GET` / `PATCH /verifier/templates`, `assertTemplateEnabled()`, seed (shop: age; agency: employment; bank: all).
  **Portal:** Request templates page (reasons, badges, DCQL, switch for administrators). claims-validation 23 → **56** (99.29 / 93.75 / 100 / 99.18), backend 1114 → **1153** (35 files; 93.38 / 90.16 / 96.57 / 93.59), verifier portal 51 → **63** (100 / 100 / 100 / 100), e2e 7 → **9**.
- **Decided with the developer:** nothing is optional in the KYC template. The optional claims of the draft of 17 Nov (credential-schemas.md §7) are in no template.
- **Found on the way:** the Employment credential has no `age_over_18`; only the KYC credential can answer an age check. Optional claims in DCQL are usually shared whenever they exist (§6.4.1).
- **Next:** Verification requests with `assertTemplateEnabled()` and `signRequestObject()`; screenshots; native-speaker review of the new texts.
- **Blockers:** None.
- **Evidence:** `claims-validation/test/templates.test.ts`, `backend/test/verifier-templates.test.ts`, `verifier-portal/test/templates.test.tsx`, `verifier-portal/e2e/templates.spec.ts`; [s3-templates-guide.md](evidence/s3-templates-guide.md) (pictures to be taken).

### Tue 1 Dec (follow-up: nationality and the history of templates)

- **Done:** `nationality` (required: customer due diligence) in `kyc-verification` v1, which was not in use yet; `department`, `portrait`, `mobile_number` and `occupation` in no template (tested). **Migration 0016:** append-only `organisation_template_events`, written with
  the state in one transaction, filled with the last change of the existing rows; `history` in the API (the five newest) and under the switches of the portal. Disabling what was never enabled stores nothing any more.
  claims-validation 56 → **59**, backend 1153 → **1164** (93.4 / 90.21 / 96.57 / 93.61), verifier portal 63 → **67** (100 / 100 / 100 / 100), e2e 9.
- **Next:** Verification requests; the KYC and test pictures taken before this change have to be taken again.
- **Blockers:** None.
- **Evidence:** as above, and `backend/test/db/schema.test.ts` (migration 0016).

### Tue 1 Dec (verification sessions and request QR codes, part 1)

- **Done:** **Decision 041** (after reading OpenID4VP 1.0 sections 5, 5.7 to 5.11, 8.2, 12 and 14, RFC 9101 and HAIP 1.0): request by reference, signed by the verifier, client identifier prefix `verifier_attestation`, `direct_post`. **Migration 0017** (`verification_sessions`, no holder data).
  **API:** `POST` / `GET /verifier/sessions`, cancel, the public `request_uri` (three fetches, each with a new nonce) and `response_uri` (501). `signRequestObject()` puts the platform's attestation of the key into the header. **Portal:** New verification (templates, QR code, countdown on the
  server's clock, live status, cancel, new code, full screen). The clock helpers of the offer screen moved to portal-core. **Wallet:** accepts the new `client_id`; the attestation is checked in part 2. `s3-verification-request.ps1`: all sections as expected.
  crypto-core 822 → **823**, backend 1164 → **1212** (36 files; 93.66 / 90.39 / 96.73 / 93.87), verifier portal 67 → **95** (100 / 100 / 100 / 100), e2e 9 → **10**, portal-core 63 → **66** (98.64 / 94.71 / 98.31 / 99.46), issuer portal 529 and 19 e2e, wallet 1963 → **1964**.
- **Found on the way:** the general "route not found" error quoted the path, and the log with it: a mistyped request address would have put its secret part into the log. The router answers itself now. Express runs the GET handler for `HEAD`, which would have used up a fetch: refused.
- **Next:** Part 2: the answer (`response_uri`), checking the presentation, the wallet's disclosure screen; screenshots; native-speaker review.
- **Blockers:** None.
- **Evidence:** `backend/test/verification-sessions.test.ts`, `verifier-portal/test/verify.test.tsx`, `verifier-portal/e2e/verify.spec.ts`, `scripts/evidence/s3-verification-request.ps1`; [s3-verification-request-guide.md](evidence/s3-verification-request-guide.md) (pictures to be taken).

### Tue 1 Dec (the wallet scans and verifies verification requests, part 2)

- **Done:** Scanning or pasting `openid4vp://` opens a **Verification request** screen. `parseRequestLink()` (by reference, `verifier_attestation` only), `loadVerificationRequest()` (own platform only, no redirects; attestation, signature, `client_id`, times, mode, address of the answer, nonce, query),
  `parseDcql()` (refuses what it does not support as a whole), `useVaultMatches()` (names of claims only). The screen: verifier card, claims with Required, matching credentials with their status, time left, Continue (placeholder), Decline. In memory only, cleared on every lock.
  `backend/test/wallet-verifier.test.ts` starts real sessions and lets the wallet's code scan, fetch and verify them (all three templates). wallet 1964 → **2128** (48 files; 99.52 / 97.7 / 99.33 / 99.95), backend 1212 → **1218** (93.66 / 90.39 / 96.73 / 93.87); expo-doctor 20/20; Android and iOS bundles export.
- **Decided:** the wallet contacts its own platform only; a query is refused as a whole rather than shown in part; time left counts from the fetch, so that a wrong phone clock does not matter.
- **Next:** The answer: choosing and sharing (with `authenticate()`), `response_uri`, checking the presentation; the error answer for Decline.
- **Blockers:** None.
- **Evidence:** `wallet/test/verification-request.test.ts`, `verification-request-ui.test.tsx`, `backend/test/wallet-verifier.test.ts`; [s3-verification-request-guide.md](evidence/s3-verification-request-guide.md) (pictures 13 to 21 to be taken; not run on a phone).

### Wed 2 Dec (a request on the phone: "We can't confirm who is asking")

- **Done:** The first scan of a verification request on a phone showed "We can't confirm who is asking". The wallet's own code (`parseRequestLink()`, `verifyAttestedRequest()`, `loadVerificationRequest()`) ran against the running dev backend with a real session of Lanka Talent Bridge: every check of the
  backend's data passed (platform key, attestation signature, `iss`, `sub`, request signature, `client_id`, `iat` / `exp`, `response_uri` host and attestation; all hosts `PUBLIC_BASE_URL`). The wallet itself answered `not-configured`: there was no `wallet/.env`, so the bundle Metro served had no
  `EXPO_PUBLIC_API_BASE_URL` (Issue 4). Fixes: a refused request now names the failed check as a fixed code (`RequestCheck`, 29 codes, no address, key or value); `not-configured` has its own message ("UniVault can't check this request") instead of the identity error; development builds
  show a closed **Details** with the code under every refusal (`requestDetailsEnabled()`, inline `__DEV__`; release builds: the generic message only). Evidence guide setup steps rewritten.
- **Decided:** keys:init was not the cause: the wallet fetches the platform key at every check (`/.well-known/univault-platform`); nothing is bundled.
- **Next:** take pictures 13 to 21 on the phone with `wallet/.env` set.
- **Blockers:** None.
- **Evidence:** `wallet/test/verification-request.test.ts` (a code per check), `verification-request-ui.test.tsx` (Details in development, none in release, the configuration message).

### Wed 2 Dec (live verification session, part 1: lifecycle, answers, staff endpoints, the wallet's Decline)

- **Found first (Step 0):** (a) `verification_sessions.status` was an enum of six (`pending`, `request_fetched`, `response_received`, `verified`, `rejected`, `cancelled`), set only in `verification-sessions.service.ts`; `expired` was computed (`sessionStatus()`), never stored. The
  column `state` is OpenID4VP's `state` value, so the lifecycle stays in `status`. (b) `POST response_uri` checked that the session was open and answered 501 without reading the body. (c) No end-to-end presentation check exists: crypto-core has `verifySdJwt()` and
  `verifyKeyBinding()`, but nothing checks a `vp_token` against a session (accepted issuers, nonce, `client_id`, the template's claims, status). (d) The wallet's Decline sent nothing.
- **Done:** migration **0018** (status as text with eight states, `version`, `response_received_at`, `outcome_reason_code`, `request_fetched` → `request_retrieved`, overdue open rows → `expired`, trigger: final sessions never change, append-only `verification_session_events`);
  `verification-session-lifecycle.ts` (one transition table, row lock + conditional UPDATE, typed refusals, lazy expiry in one statement, history). `POST response_uri`: form-encoded, `vp_token` → `response_received`, `error` → `declined` with a whitelisted OpenID4VP error
  code (else `wallet_error`), refusals in OAuth format that change nothing. Staff: `GET /verifier/sessions?status=active|recent`, `GET /verifier/sessions/:id/status` (`?sinceVersion` → 204, 120 a minute per staff member), cancel from any non-final state. Dev only:
  `POST /dev/verification-sessions/:id/simulate-outcome` (`DEV_SIMULATE_VERIFICATION`). Wallet: Decline posts `error=access_denied` + `state` in the background (`sendDecline()`). Portal: `request_retrieved`, `declined` accepted (shown as "received" until part 2).
  backend 1218 → **1347** (38 files; 93.99 / 91.05 / 96.78 / 94.22; `verifier.routes.ts` 100%, the lifecycle module, `verifications.routes.ts` and the dev route 100% branches, the sessions service 95.52%), wallet 2152 → **2157**, verifier portal 95 (unchanged).
- **Decided:** Decision 042 (short polling with `sinceVersion`; one lifecycle module; `expired` stored lazily, amending Decision 041).
- **Next:** part 2, the portal's live waiting screen on `/status`; then `verifyPresentation()` (verified / rejected), which replaces the dev route.
- **Blockers:** None.
- **Evidence:** `backend/test/verification-session-lifecycle.test.ts` (all 64 pairs of states, concurrency, lazy expiry, answers, status, lists, cancel), `dev-verification-routes.test.ts`, `wallet-verifier.test.ts` (the wallet's Decline against the real backend),
  `wallet/test/verification-request(-ui).test.ts(x)`.

### Wed 2 Dec (live verification session, part 2: the verifier portal's waiting screen)

- **Done:** the live screen `LiveSession` replaces the QR panel on `/verify` and also serves `/sessions/:id`: template name, start time and a short reference (never the whole id), the state badge, progress steps (Waiting for wallet → Wallet opened request → Response
  received → Result), the QR code until an answer came (it stays after the wallet opened the request), countdown on the server's clock, Cancel and New QR code with in-page dialogs; "Checking response…" for `response_received`; panels in the state's status colours
  with their own icon for verified (with "View result", disabled with a tooltip), rejected (reason in words, unknown codes generic), declined, expired and cancelled, no QR code. A polite live region names each change, the focus moves to the result's heading, the
  countdown speaks only with one minute left and at the end. `useVerificationSessionStatus()`: 2 s with `sinceVersion` (204), stops when final, pauses in a hidden tab, never two requests at once, aborts on leaving, "Reconnecting…" with 2 → 4 → 8 → 15 s, 401 =
  sign-out, 404 / 400 = "Session not found". **Active verifications** (`/sessions`): in progress (time left) and ended in the last 24 hours, every 5 s while visible; a row opens the live screen, which has no QR code there (it is only in the starting page's state).
  The Part 1 compatibility code ("declined" shown as "received") is gone. Backend: the list answer gained `serverTime`. `npm run lint` added to verifier-portal. verifier-portal 95 → **135** tests (7 files; 99.79 / 100 / 99.34 / 100; the new files 100% branches), e2e 10 →
  **11** (a wallet's decline reaches the live screen and the list; no sideways scrolling at 360 px).
- **Decided:** a session opened from the list shows no QR code rather than asking the backend for it again (Decision 021's rule for offer codes, applied to request codes).
- **Next:** screenshots ([s3-verification-waiting-guide.md](evidence/s3-verification-waiting-guide.md)); `verifyPresentation()` and the result page behind "View result"; Sinhala review of the new strings (verifier-portal.md §7).
- **Blockers:** None.
- **Evidence:** `verifier-portal/test/verify.test.tsx`, `session-status.test.tsx`, `sessions-page.test.tsx`, `e2e/verify.spec.ts`.

### Wed 2 Dec (checking presentations and the verification result API)

- **Done:** `verifyPresentation()` (`backend/src/services/presentation-verification.ts`, [presentation-verification.md](../verification/presentation-verification.md)): five checks (issuer signature on an RS256 allow-list with the issuer from the `issuers` view and
  its key by kid; credential integrity with crypto-core's disclosure check, `typ`, `vct` and times with 60 s skew; holder binding with crypto-core's KB-JWT check against the session's `client_id` and nonce hash, 5 min / 60 s; revocation status looked up inside the
  backend; the template's policy), fixed sub-checks and 35 reason codes, fail closed, `computeOutcome()`. Wired into `receiveResponse()`: `response_received` → `verified` / `rejected` (first failure's reason) in the same request, the wallet told `200 {}` either way;
  a `vp_token` that is no DCQL answer is rejected with `malformed_presentation`. Migration **0019** (results as codes only, CHECK accepted ⇔ all five passed; disclosures of accepted results only, `VERIFICATION_RESULT_RETENTION_HOURS` 24, purged lazily and at start-up;
  view audit with claim names). `GET /verifier/sessions/:id/result` (404 for another organisation, 409 without a result, `no-store`). Template attribute `expected` (age verification: `age_over_18 === true`). The dev-only simulate-outcome route, its flag, warning and
  test are removed. `scripts/evidence/s3-present.mjs` acts as a wallet for the evidence guide (receives a credential through OpenID4VCI, answers a QR code's request). Tests: `presentation-verification.test.ts` (72: every check and reason with real crypto-core
  fixtures, every rejected case with the other checks' statuses, all 243 outcome combinations) and `verification-results.test.ts` (19: per template end to end, replay into another session, revoked, superseded, over-disclosure, the result endpoint, retention, the
  database rules, logs without claims, tokens or nonces).
- **Decided:** Decision 043 (disclosed attributes only for accepted results, for a limited time; status lookup internal; fail closed) and Decision 044 (over-disclosure fails the policy check).
- **Next:** the wallet's presentation screen; the portal's result page behind "View result" with words for the new reason codes; screenshots ([s3-verification-waiting-guide.md](evidence/s3-verification-waiting-guide.md) 6, 7 and 18).
- **Blockers:** None.
- **Evidence:** `backend/test/presentation-verification.test.ts`, `backend/test/verification-results.test.ts`, `backend/test/verification-session-lifecycle.test.ts`.

### Wed 2 Dec (the wallet shares a credential)

- **Done:** Continue now leads to a **consent** step on the same route ([mobile-wallet.md](../frontend/mobile-wallet.md) §31). It shows:
  - who asks, with the verified badge or the unverified warning, and the purpose;
  - a choice when several credentials match;
  - exactly the claims that will be shared, with labels and values;
  - "Only these details will be shared".

  **Share** requires `authenticate()`, then builds the presentation in memory with crypto-core: only the chosen disclosures, plus a KB-JWT with `aud` = the whole `client_id`, the request's nonce, and `sd_hash`, signed by the credential's own key. `vp_token` and `state` are posted form-encoded. The wallet retries once only when no answer came. Outcomes: shared / expired or no longer valid / couldn't reach the verifier / status unknown. The History tab records the verifier, type, time, claim **names** and the result (`shares` in the encrypted index). The "Sharing isn't available yet" stub is gone. `request.noMatch` now reads "You don't have a credential that matches this request."

- **Found and fixed:** the first version of `vpTokenOf()` sent each presentation as a string instead of a one-element list (OpenID4VP §8.1). The new end-to-end test caught it (the backend rejected it as `malformed_presentation`).
- **Next:** run it on a phone; the portal's result page behind "View result"; screenshots ([s3-verification-request-guide.md](evidence/s3-verification-request-guide.md) 16–20); Sinhala review of `share.*` and `history.shares.*`.
- **Blockers:** None.
- **Evidence:**
  - `wallet/test/share.test.ts`
  - `wallet/test/verification-request-ui.test.tsx` ("consent and Share")
  - `wallet/test/status-sync-ui.test.tsx` (History sharings)
  - `backend/test/wallet-verifier.test.ts`: the wallet's presentation passes the backend's `verifyPresentation()`

### Wed 2 Dec (verification session history, part 1: backend and seed)

- **Done:**
  - **Scope rule** (Decision 045): administrators see every session of the organisation, officers only the ones they started. One condition (`visibleTo()`) on the lists, a session, its status, result, events, cancel and the history; a colleague's session is the same 404.
  - **`GET /verifier/sessions/history`:** final sessions newest first. Filters `from` / `to` (ISO with offset, inclusive), `result` (accepted = verified), `templateId`, `reference` prefix, `createdBy` (administrators only), `limit` 1–100 (25). Keyset cursor on `(completed_at, id)`: base64url, read strictly, an edited one is `400 INVALID_CURSOR`. Credential type presented or requested. No claims.
  - **`GET /verifier/sessions/:id/events`:** the status changes with fixed reason codes.
  - **Migration 0020:** history indexes (organisation; organisation + staff), replacing 0018's. Their use is checked with `EXPLAIN`.
  - **Seed:** `seed-data/verification-history.json` adds 30 synthetic final sessions of Lanka Talent Bridge over 30 days, with history and CHECK-safe results, no disclosures; idempotent.
- **Found and fixed:**
  - A cursor of JSON `null` gave a 500 (`Object.keys(null)`); now 400.
  - The seed would have used an issuer-only `officer@` account of an organisation that also issues; it now takes verifier staff only.
- **Next:** part 2, the portal's History page.
- **Blockers:** None.
- **Evidence:** `backend/test/verification-history.test.ts` (48), `backend/test/verification-session-lifecycle.test.ts` (lists under the scope rule).

### Wed 2 Dec (verification session history, part 2: the verifier portal)

- **Done:**
  - **Verification history** (`/history`) replaces the "Coming soon" Verification log ([verifier-portal.md](../frontend/verifier-portal.md) §6.5).
  - **Table:** date and time with "(+05:30)", reference link, template and version, credential type with "(requested)", result badges (Accepted … Cancelled) and Started by for administrators. Cards below 640 px.
  - **Filters:** dates (day bounds with the offset), results, template, reference (debounced, from 4 characters) and Started by (administrators). All in the URL, with Clear filters.
  - **Load more** with the cursor; count in a live region; skeleton, empty, error and Try again.
  - **`/history/:id`:** header and the timeline with labels and reasons in words, View result for verified and rejected (aria-disabled until the result page exists), Back keeps the filters, not found.
  - **Also:** "View all history" on Active verifications; `ViewResultButton` shared with the live screen; `fetchStaff` exported from portal-core; English and Sinhala.
- **Decided:** Load more rather than Next / Previous (the keyset cursor goes forward only).
- **Next:** the result page (with words for every reason code); screenshots ([s3-verification-history-guide.md](evidence/s3-verification-history-guide.md)); Sinhala review of `history.*`.
- **Blockers:** None.
- **Evidence:** `verifier-portal/test/history.test.tsx`, `verifier-portal/e2e/history.spec.ts`.

### Wed 2 Dec (wallet QR scanner: one classifier for every scanned code)

- **Found (audit):** the scanner and the Paste screen shared one reader, but parsing was spread over three functions (`classifyScan()` and `parseOffer()` in `parse-offer.ts`, `parseRequestLink()` in `parse-request.ts`). The offer-by-reference fetch was part of the parser. Compared with the rules:
  - `request_uri_method` was ignored, so POST passed and was fetched with GET.
  - An http `request_uri` passed for any private-network host in development; other origins were refused only on the request screen.
  - Plain links said "This is not a credential offer".
- **Done:**
  - `src/scan/classify.ts` with `classifyScannedCode()`: pure, no network, fixed reasons `SCAN_INVALID_REASONS` (14). The offer rules were moved there unchanged.
  - The reader routes through it; a new code clears the other pending flow.
  - `parseOffer()` keeps the by-reference fetch; `parseRequestLink()` is an adapter over the classifier.
  - Three new messages in English and Sinhala.
  - `scripts/evidence/s3-qr-samples.mjs` writes 6 synthetic codes to the git-ignored `scripts/evidence/out/`.
- **Next:** screenshots ([s3-qr-scanner-guide.md](evidence/s3-qr-scanner-guide.md)) on a phone; Sinhala review of the three messages.
- **Blockers:** None.
- **Evidence:** `wallet/test/classify.test.ts`, `wallet/test/scan-routing.test.tsx`, `wallet/test/scan.test.tsx`, `wallet/test/parse-offer.test.ts`.

### Thu 3 Dec (who asks and why: the verifier identity and purpose screen)

- **Found (audit, Step 0):** the first screen after a scan showed the verifier's display name (h3), host, the badge or the unverified warning, and the **profile's free-text purpose** (written by the verifier, signed by the platform but checked by nobody); no legal name. Every
  value came from the platform-signed attestation or the verifier-signed request, nothing from the QR code. The templates had a purpose for staff (en, si), but the request did not say which template it was for. Decline was on both screens; Back sent nothing (undocumented).
- **Done:**
  - **Purpose (Decision 046):** `holderPurpose` per template (en, si: "Confirm your employment details", "Confirm your identity", "Confirm you are 18 or older"); `univault_purpose: { template_id, version }` in the signed request object; the wallet shows its own words
    (`src/verifier/purpose.ts`), "Purpose not provided" for an unknown one. No new template version (display only, templates.md §4.2 and changelog). The wallet no longer shows the profile's free text.
  - **Review screen** (mobile-wallet.md §30.1): name large, legal name, host, badge / warning, purpose, "Details requested" (type and claim names), credentials, Continue / Decline; expired 5 s early and then nothing is sent (Decline only forgets); Back sends nothing.
  - **Name rule** (verifier-identity.md §1.1): `mixesScripts()` in claims-validation; `PATCH /verifier/profile` refuses mixed alphabets in the three names (Latin, Sinhala, Tamil may be combined); the portal says so on the field; the wallet adds a caution line.
  - **Tests:** only two GETs before consent (request_uri, platform keys), one POST after Decline, matching local; identity states, purpose known / unknown / malformed, Sinhala, expiry on both screens, mixed names; backend: the claim is signed, name-rule tests, every seed name passes.
- **Note:** the task asked for "only GET request_uri" before consent; the wallet also GETs the platform's public keys (`/.well-known/univault-platform`) to check the attestation. No holder data; the test asserts exactly these two.
- **Next:** screenshots ([s3-verifier-identity-guide.md](evidence/s3-verifier-identity-guide.md)) on a phone; Sinhala review of `purposes.*`, `request.purpose*`, `request.fieldsTitle`, `verifier.verifiedLabel`, `verifier.legalName`, `verifier.mixedScripts` and the portal's
  `profile.problems.mixedScripts`.
- **Blockers:** None.
- **Evidence:** `wallet/test/verification-request-ui.test.tsx`, `wallet/test/purpose.test.ts`, `wallet/test/verifier-identity.test.tsx`, `backend/test/verification-sessions.test.ts`, `backend/test/verifier-portal.test.ts`, `claims-validation/test/names.test.ts`,
  `claims-validation/test/templates.test.ts`, `verifier-portal/test/profile.test.tsx`.

### Thu 3 Dec (follow-up: claim name, line endings, internal description, key cache)

- **Done:**
  - `univault_purpose` now carries `template_id` (snake_case, like the other request claims); the wallet maps it to its own `templateId`. Nothing was released, so no shim.
  - `.gitattributes` already had `* text=auto eol=lf`; added binary rules for fonts, webp and zip. The index is all LF, so `git add --renormalize .` would change no line endings, but it would stage every modified file: not run. CLAUDE.md: files use LF.
  - Verifier portal: the profile's `purpose` is "Internal description (not shown to holders)" with a hint (Sinhala for review); the "How holders will see you" preview no longer shows it and shows the legal name, as the wallet does.
  - **Found:** the wallet fetched the platform's keys at every check. Now an in-memory cache of an hour, with one refresh on an unknown `kid`; a later scan makes only the GET of the `request_uri` (tested).
- **Found:** editing files with Python on Windows wrote CRLF (Prettier and an exact-line test failed); scripts now write with `newline=''`.
- **Next:** as above; Sinhala review of `profile.fields.purpose`, `profile.hints.purpose`, `profile.preview.legalName`.
- **Blockers:** None.
- **Evidence:** `wallet/test/verification-request.test.ts` ("the platform keys are cached"), `wallet/test/verification-request-ui.test.tsx`, `verifier-portal/test/profile.test.tsx`.

### Thu 3 Dec (selective disclosure, part 1: optional claims in templates, DCQL claim_sets, policy)

- **Done:**
  - **Audit:** every top-level claim of the Employment and KYC schemas is already its own disclosure (`selectivelyDisclosable` lists all, `alwaysVisible` none): **no issuance change, nothing to re-issue**. No template had an optional claim; `toDcqlQuery()` already made
    `claim_sets` for them (limit 4).
  - Decision 047: optional claims via DCQL `claim_sets` (one per combination, largest first, every claim with an id), **at most 3** per template (`checkTemplate()` / `toDcqlQuery()`), default off in the wallet (part 2). The v1 queries are unchanged (a test pins them byte for byte).
  - **`kyc-verification` v2:** v1's claims with `nationality` optional (same claims, none more: same id). **No `employment-verification` v2:** the remaining claims are banned or not needed to confirm an employment, and a new optional claim is asking for more (a new id).
  - Policy: required claims (`missing_claim`), only template claims (`extra_claim`); "exactly one claim set" follows from both because every combination is listed, so **no `claim_set_not_matched`** (a test goes through every combination). Still 35 reason codes.
  - Seed: enabling is per id, so Bank A's new KYC requests use v2 with no change to `verifiers.json`; Lanka Talent Bridge has no new version. v1 stays for sessions stored with it (tested).
  - Wallet: words for `kyc-verification` v2 (the same as v1). Verifier portal: Required / Optional with an icon and the word.
- **Next:** part 2: the wallet's consent screen with optional claims off until the holder turns them on.
- **Blockers:** None.
- **Evidence:** `claims-validation/test/templates.test.ts`, `backend/test/presentation-verification.test.ts` ("optional claims"), `backend/test/verification-results.test.ts` and `backend/test/wallet-verifier.test.ts` (KYC v2 with and without the nationality),
  `verifier-portal/test/templates.test.tsx`.

### Thu 3 Dec (selective disclosure, part 2: choosing optional claims in the wallet)

- **Done:**
  - DCQL in the wallet: required = in every claim set, optional = the rest; only claim sets that are every combination of the optional claims are supported (others: `dcql-claim-sets-unsupported`, refused as a whole). A credential matches with every required claim; optional ones may be missing. Matching stays local.
  - Consent (mobile-wallet.md §31.1): required claims with their values, a lock and "Required" (read as "required, will be shared"); optional claims behind a switch, **off by default**, the value shown only when on; "Not in your credential" with a disabled switch; "Other details in this credential won't be shared."; a live
    "You're sharing X of Y requested details". Another credential turns every optional claim off again. Share and Decline as before.
  - Presentation: required + the optional claims turned on, checked against the claim sets before anything is signed (`mismatch`: an error, nothing sent); the History names only the claims actually shared.
  - `backend/test/wallet-verifier.test.ts`: the wallet's code answers KYC v2 with the nationality off (the default) and on; `verifyPresentation()` accepts both.
- **Next:** screenshots ([s3-selective-disclosure-guide.md](evidence/s3-selective-disclosure-guide.md)) on a phone; Sinhala review of the new `share.*` strings (mobile-wallet.md §31).
- **Blockers:** None.
- **Evidence:** `wallet/test/verification-request.test.ts`, `wallet/test/share.test.ts`, `wallet/test/verification-request-ui.test.tsx` ("choosing optional claims"), `backend/test/wallet-verifier.test.ts`.

### Thu 3 Dec (biometric / PIN authorisation before every disclosure, Decision 048)

- **Done:**
  - Audit: holder keys are plain scalars in the secure store (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`, no OS prompt), readable whenever the phone is unlocked; the share's `authenticate()` was a boolean gate before `keys.sign()`; no "recently authenticated" window; PIN attempts in one secure-store record
    (4 free, 30 s … 1 h); the biometric item is invalidated by a new enrolment (Android per-use Keystore key, iOS `.biometryCurrentSet`).
  - **Level 2 (holder keys encrypted under a per-share key) not built:** the same keys sign the live status channel's subscription proofs unattended (Decision 034). Written up with the ways forward (holder-keys.md §12) for the sprint review.
  - **Level 1 built:** `authenticateForShare()` (every share asks: biometric first, PIN otherwise; "Share N details with <verifier>", en + si), a single-use 30 s AuthProof for the request's nonce (private constructor, registry of minted proofs), and `keys.signKeyBinding()`
    requires it; `sign()` / `signJwt()` refuse kb+jwt. Cancel, lockout, expiry during the check, a refused proof and a long absence end with nothing built or sent; changed biometrics → PIN, then an offer to turn biometric unlock on again.
  - Docs: wallet-authentication.md §12 with the threat model, holder-keys.md §11–§12, mobile-wallet.md §31.2 (key hierarchy), Decision 048, evidence guide.
- **Next:** decide on a separate subscription key (then Level 2); screenshots ([s3-share-auth-guide.md](evidence/s3-share-auth-guide.md)) on a phone; Sinhala review of the new `share.auth*` / `share.reenable*` strings.
- **Blockers:** None (Level 2 needs a decision, see above).
- **Evidence:** `wallet/test/share-auth.test.tsx`, `wallet/test/keys.test.ts`, `wallet/test/share.test.ts`, `wallet/test/verification-request-ui.test.tsx` ("authorisation of every share"), `backend/test/wallet-verifier.test.ts`.

### Thu 3 Dec (presentation audit, conformance, the holder's outcome, Decision 049)

- **Done:**
  - Audit of presentation building and sending, every step mapped to its code (mobile-wallet.md §31.3). Gaps found: no explicit test of the disclosures' original encoding, of `iat`, of a recomputed `sd_hash` or of a form with exactly two members (only covered through
    crypto-core's own `verifyKeyBinding()`); no check by an independent implementation; the holder was never told the verifier's outcome.
  - **Holder outcome (Decision 049, amends 043):** the backend's 200 answer to a `vp_token` carries `univault_outcome` (`accepted` / `rejected`, never a reason; declines stay `200 {}`); the wallet reads it strictly and shows "Accepted by …", "Not accepted by
    … Contact the verifier if you think this is wrong." or, without one, "Shared with …"; History stores accepted / rejected / shared (en + si).
  - **Conformance test** (`presentation-conformance.test.ts`, node:crypto only) and **independent verification** with `@meeco/sd-jwt` 1.3.2 as a wallet dev dependency (`presentation-interop.test.ts`): it accepts the wallet's presentation and refuses the same
    13 forgeries as UniVault; no disagreement. It does not check `aud` / `nonce` itself (read from its decoder). `@sd-jwt/core` was rejected for this: crypto-core ships it.
  - `scripts/evidence/s3-decode-presentation.mjs`: a synthetic presentation decoded and verified by both.
  - Integration: accepted for a valid presentation, rejected for a credential the issuer revoked (`wallet-verifier.test.ts`).
  - Docs: API doc §4.3 (extension parameter), Decision 049, presentation-verification.md, mobile-wallet.md §31 and §31.3, comparison notes §2.24, evidence guide.
- **Next:** screenshots ([s3-presentation-guide.md](evidence/s3-presentation-guide.md)) on a phone; Sinhala review of the new `share.accepted*` / `share.rejected*` and `history.shares.*` strings.
- **Blockers:** None.
- **Evidence:** `backend/test/verification-results.test.ts`, `backend/test/verification-session-lifecycle.test.ts`, `backend/test/wallet-verifier.test.ts`, `wallet/test/share.test.ts`, `wallet/test/verification-request-ui.test.tsx`, `wallet/test/presentation-conformance.test.ts`,
  `wallet/test/presentation-interop.test.ts`.

### Thu 3 Dec (session creation and request_uri: audit, conformance, docs)

- **Done:**
  - Audit of `POST /api/v1/verifier/sessions` and the `request_uri` (Jira: `POST /verifications`, `GET /verifications/:id/request`; not renamed, mapping in verification-sessions-api.md §0). **No code gap needing a fix:** handle, `state` and `nonce` are 256 bits from
    `randomBytes(32)`, each `UNIQUE` with a CHECK (migration 0017); the request object has every OpenID4VP 1.0 claim and header; the request_uri is rate limited, `no-store`, `application/oauth-authz-req+jwt`, and answers unknown / expired / cancelled / completed /
    used up with the same 404 (only the per-response `requestId` differs); creation checks audience, role, template, `can_verify`, keys and input.
  - **Kept as they are (reported):** the session id is a UUID v4 (122 random bits, `gen_random_uuid()`): an identifier behind login and organisation scope, never in a wallet address, so not widened to 128 bits; the request_uri allows 3 fetches (§4.2, by design);
    no `Idempotency-Key` (no middleware to reuse; the portal's button is disabled while creating, now tested).
  - `backend/test/verification-session-conformance.test.ts` (24 tests, 1,000 sessions included), a portal test for double submission, `scripts/evidence/s3-decode-request.mjs` (decodes a request object and checks signature and attestation against the platform's keys).
  - Docs: API doc §0 (endpoint mapping, identifiers), creation refusals, header table, `aud`, refusals table; evidence guide.
- **Next:** screenshots ([s3-session-api-guide.md](evidence/s3-session-api-guide.md)).
- **Blockers:** None.
- **Evidence:** `backend/test/verification-session-conformance.test.ts`, `verifier-portal/test/verify.test.tsx` ("double submission").

### Thu 3 Dec (presentation response and result APIs: audit, encryption at rest, the result page)

- **Done:**
  - Audit of the `response_uri` (Jira `POST /verifications/:id/response`) and `GET /verifier/sessions/:id/result` (Jira `GET /verifications/:id/result`); not renamed, mapping in verification-sessions-api.md §0. Compliant: Content-Type (other bodies 400, documented), 256 KB body
    (413 in OAuth format), state and newest nonce, `vp_token` XOR `error` with the whitelist, identical refusals for ended sessions, duplicates (conditional transitions, now tested), rate limit and `no-store`, nothing of the answer logged. **Two gaps fixed (Issue 7):** limits on the
    answer and a 5 s time limit (Decision 053).
  - **Encryption at rest (Decision 050):** AES-256-GCM, random 96-bit IV, AAD = session id, `v1.kid.iv.ct`; the key is a data key of the key store (file under the passphrase or in the bundle; `keys:init`; production refuses to start without it). Migration 0021 deletes the
    plaintext rows (24 h at most; no key exists inside a migration) and adds a CHECK that refuses plaintext. Decrypted only by the result endpoint; a failure = "unavailable" + audit + warning. `check:secrets` now refuses `data-*.key.json`.
  - **Decisions 051 and 052** (carried over from the session audit): the session id is a label, not a secret; 3 fetches, newest nonce counts, a photographed QR = accepted denial of service. Threat model: `docs/security/verification-data-encryption.md` §6.
  - **Result page** (`/sessions/:id/result`, verifier-portal.md §6.6): banner, What failed first, five checks with sub-checks, shared details with "Not shared (optional)", rejected / expired / unavailable texts, retention notice, `isAccepted()` against inconsistent answers,
    loading / 404 / 409 / error with retry, Back to where it came from; View result enabled on the live screen and history. ONE reason-words module for all 35 codes (en, si); `dev_simulated` and the four-code list removed.
  - Tests: `backend/test/verification-response-limits.test.ts`, `verification-data-encryption.test.ts`, `verifier-portal/test/result.test.tsx`, `reason-texts.test.ts`, the history e2e.
- **Next:** screenshots ([s3-response-result-guide.md](evidence/s3-response-result-guide.md)); Sinhala review of `reasons` and `result`.
- **Blockers:** None.
- **Evidence:** the tests above, `scripts/evidence/s3-db-encrypted.mjs`.

### Thu 3 Dec (SD-JWT presentation verification engine: audit, RFC 9901 hardening, freshness, negative and interop tests)

- **Done:**
  - **Carried over:** scheduled retention purge (`VERIFICATION_PURGE_INTERVAL_MINUTES`, default 60, stopped on shutdown; Decision 054); `npm run keys:rotate-data-key` (new kid, batches in transactions, conditional updates, old key kept as a retired file, crash-safe and re-runnable,
    refuses while the backend answers on `PORT`; Decision 055). The repository-integrity follow-up (`backend/src/keys/` was ignored) was done before this entry.
  - **Audit** of the ten Jira steps against the five checks (presentation-verification.md §0): steps 1, 5, 6, 7, 10 compliant; gaps in 2, 3, 4, 8, 9, all fixed. The task text asked for ES256 issuer signatures; kept **RS256** (the Jira wording; Decision 056, HAIP ES256 = future work).
  - **Hardening:** `crit` refused and the algorithm bound to the key type (Decision 056); key validity windows and compromised keys, migration 0022, `npm run keys:compromise` (Decision 058, new codes `issuer_key_revoked`, `issuer_key_not_active`); crypto-core `processDisclosures()`
    (nested and array-element disclosures, each referenced once, salts of 16+, `_sd_alg` rules, envelope claims never disclosed; Decision 059); `status_fresh` with `{ status, source, checkedAt }` and `STATUS_MAX_AGE_SECONDS` (Decision 057, new code `status_stale`).
    38 reason codes; portal words en + si. **Issue 8:** a digest twice in `_sd` made `verifySdJwt()` throw.
  - **Tests:** the negative matrix (`presentation-negative-matrix.test.ts`: every case asserts check, sub-check, reason and the other four statuses), interop with `@meeco/sd-jwt` 1.3.2 (backend dev dependency, both directions, nested and array elements; no disagreement),
    key compromise (service, JWKS, trigger, end to end), crypto-core `sd-jwt-claims.test.ts`; Stryker on the engine (not in the normal test script). Test matrix: `docs/verification/verification-test-matrix.md`.
  - **Evidence scripts:** `scripts/evidence/s3-verify-benchmark.mjs` (N = 200: median 2.8 ms on the development laptop) and `s3-attack-demo.mjs` (one valid + 8 attacks, all rejected); guide `docs/dev-log/evidence/s3-verification-engine-guide.md`.
- **Next:** screenshots of the guide; Sinhala review of the three new reasons and `status_fresh`.
- **Blockers:** None.
- **Evidence:** the tests and scripts above.

### Fri 4 Dec (credential status at the verifier: evidence stored with the result, per-template freshness, the result page)

- **Done:**
  - **Carried over:** every evidence script that imports TypeScript runs with one npm command from the repository root (`npm run evidence:attacks | benchmark | status-demo | decode-presentation | decode-request | db-encrypted`; the backend's tsx, crypto-core and
    claims-validation built first); each run on the development laptop (decode-request only to its usage: it needs a request from a running backend); guides and CLAUDE.md updated. No TypeScript check is switched off by a file comment any more (`git grep` for it prints nothing); Stryker's `.stryker-tmp/`,
    `reports/mutation/`, `stryker.log` and `stryker-setup-*.js` are git-ignored.
  - **Audit (Step 0):** the live lookup's `checkedAt` was not stored; `unknown` (no record) and `unavailable` (lookup threw) were already told apart; a `live` status passed whatever its `checkedAt` said; a future `checkedAt` gave `status_stale`; no per-template limit; nothing
    on the result page. No path counted a status error as active.
  - **Status evidence (Decision 061, migration 0023):** `verification_results.status_result`, `status_source`, `status_checked_at`, `status_age_seconds`, `status_max_age_seconds`, with CHECKs (complete or absent; stale ⇒ age > limit; accepted ⇒ active, `NOT VALID`).
    `lookupForVerification()` (one SELECT, no record the issuer can see), lookup timeout 2 s, every source held to the age limit, `checkedAt` > 60 s in the future → `status_unavailable`. Returned only by `GET /verifier/sessions/:id/result`. No soft-fail mode.
  - **Per-template limit (Decision 060):** `maxStatusAgeSeconds` (1 to the platform's 300; `checkTemplate()` refuses more); `kyc-verification` v1 and v2 = 60 s (changelog line, no new version: the limit is the verifier's own rule, not what the holder is asked).
    Effective limit = the smaller one, stored.
  - **Portal:** the Revocation status row of the result page shows "Status at the time of verification", the status, "Status checked at … (+05:30) (live)", the limit and, when stale, the age; history detail shows the status at the outcome step; the KYC template card shows its limit.
    en + si (si for review).
  - **Seed fix:** the synthetic verification history wrote accepted results without status evidence, which migration 0023 refuses: `seededStatus()` adds it (found by the full backend run).
  - **Tests:** `presentation-verification.test.ts` "status rules and evidence" (every rule, boundaries with an injected clock, per-template limit, timeout, skew, 90 "a status error never yields a pass" cases), `verification-results.test.ts` (stored fields, migration rules, only the
    result endpoint, nothing the issuer can see), `credential-status-verification.test.ts`, portal result / history / templates tests; `npm run evidence:status-demo` (10/10). Test matrix §8.
- **Next:** screenshots of `docs/dev-log/evidence/s3-status-freshness-guide.md`; Sinhala review of the status lines; a full run of `evidence:decode-request` against a running backend.
- **Blockers:** None.
- **Evidence:** `docs/dev-log/evidence/s3-status-freshness-guide.md` (7 screenshots, not taken yet).

### Fri 4 Dec (verification events for analytics and audit: the dataset of the Sprint 4 anomaly service)

- **Done:**
  - **Carried over:** `docs/database/database-design.md` documents migrations 0018–0024 (purpose, tables, columns, constraints, indexes) and the ER diagram has every verification table; `backend/tmp-check.mjs` was an unreferenced scratch file and is deleted; the session API
    evidence guide says that `evidence:decode-request` needs a request JWT from a running backend (no code change).
  - **Audit (Step 0):** recorded per verification were the session's status history (one reason code per change), the result (outcome, checks, first failure, status evidence), result views and encrypted disclosures (24 h). Not recorded: every refused submission (unknown
    or closed session, malformed, oversized, wrong media type, rate-limited: log lines only), fetches beyond the limit, fetch counts per fetch, timings, device and network hints, all failed reason codes of a rejection, the verification duration.
  - **Event model (Decision 062, migration 0024):** append-only `verification_events`, 11 event types, `submission_refused` with six codes; an allow-list of columns with a CHECK on each; written by `recordEvent()` only, in the same transaction as every session change
    (lifecycle module), refusals and over-limit fetches in their own transaction after the answer (never changing it; rate-limited once per window). Never claims, tokens, nonces, state, handles, credential ids, keys, addresses, User-Agents or staff ids (deny-list test over
    every row and a full export).
  - **Hints (Decision 063):** the wallet's `UniVault-Wallet: android|ios/x.y.z` header (wallet: request_uri fetch, decline, presentation only); network hint = HMAC of the /24 or /48 with a daily key from the key store data key `network-hint` (`keys:init`).
  - **Tamper evidence and retention (Decision 064):** hash chain per organisation (head row lock; concurrent inserts tested), `npm run analytics:verify-chain`, `VERIFICATION_EVENT_RETENTION_DAYS` (180) through the existing purge scheduler with a checkpoint per chain.
  - **Retrieval:** `GET /verifier/events` (administrators, own organisation, filters, cursor, max 100, no hints or hashes); `npm run analytics:export` (CSV / JSON Lines, per-export pseudonyms unless `--keep-org-ids`, data dictionary; refuses while the backend runs with
    PGlite); `npm run analytics:generate-synthetic` (labelled, deterministic, six anomaly types, never in the table: seed 42 → 13 856 rows, 3.11 % anomalous). The seed's synthetic history writes its events (106 on a fresh database, one chain OK).
  - **Docs:** `docs/analytics/verification-events.md`, `docs/security/verification-events.md` (never logged, hint, tamper evidence, retention, DPIA-style PDPA note), verifier-api.md §6a, mobile-wallet.md §30.2, decisions 062–064, comparison notes §2.28, backend README.
  - **Tests:** `backend/test/verification-events.test.ts` (every flow, every refusal, same transaction, hints, deny-list, chain, API) and `verification-events-unit.test.ts` (hints, canonical JSON, CHECKs, trigger, concurrency, tampering, purge, dataset, synthetic, CLI);
    `wallet/test/wallet-header.test.ts`. Backend 1952 tests (95.1 / 92.93 / 96.95 / 95.24), wallet 2468 (99.58 / 97.79 / 99.39 / 99.95); every new or changed backend file ≥ 90 % branches except `src/db/cli.ts` (untested before, unchanged rule).
- **Next:** screenshots of `docs/dev-log/evidence/s3-verification-events-guide.md`; Sprint 4: the anomaly service on exported data; an external anchor for the chain heads (future work); privacy text line about verification logging at the next `PRIVACY_POLICY_VERSION`.
- **Blockers:** None.
- **Evidence:** `docs/dev-log/evidence/s3-verification-events-guide.md` (9 screenshots, not taken yet).

### Sun 6 Dec (one presentation builder in crypto-core, Decision 065; privacy text privacy-v4)

- **Done:**
  - **Part 0.1 (Decision 063 reviewed):** the network hint's key is already per day: `createNetworkHinter()` derives `HMAC-SHA256(master, "univault-network-hint|v1|<UTC date>")` from the key store data key `network-hint`; two existing tests prove same day → same
    hint, next day → another (`verification-events-unit.test.ts`, `verification-events.test.ts`). No code change; a "Reviewed 6 Dec 2026" line in Decision 063.
  - **Part 0.2 (privacy text):** the wallet's Privacy details has "What is recorded when you share" (when, outcome code, platform and app version, a daily network code, never the holder's details; 180 days), en + si; `PRIVACY_POLICY_VERSION` `privacy-v4` (re-consent once;
    PIN, keys and credentials stay). Closes Fri 4 Dec's "privacy text line about verification logging" next step.
  - **Step 0 (audit):** presentations and KB-JWTs were built in eleven places: crypto-core's two-step `createPresentation(names)` + `createKeyBindingJwt()` (top-level names only, no `cnf` check), the wallet's `share.ts`, four backend test helpers, three evidence
    scripts, the crypto-core bench and binding demo; plus hand-made attack KB-JWTs (kept, now named as forgeries).
  - **Step 1:** crypto-core `createPresentation({ sdJwt, select, signer, nonce, audience, issuedAt? })` (`src/common/presentation.ts`): selection by claim path (`a.b`, `a[2]`) or disclosure, unknown → error, duplicates removed, parents added, issuer order and encoding kept; `cnf.jwk`
    = the signer's key (RFC 7638); nonce / audience 1–512 characters; ES256 only; KB-JWT header exactly `{typ,alg}`, payload exactly `{iat,aud,nonce,sd_hash}`; 13 typed `CreatePresentationError` codes; every check before `sign()`; no logging, no Node API.
    `signerFromPrivateJwkForTesting()` in `/node` for tests and scripts. The old two-step API is removed.
  - **Step 2:** wallet `share.ts` = one call with `keys.keyBindingSigner(kid, proof)` (public JWK + `signKeyBinding()` with the AuthProof; behaviour unchanged); backend `test/presentations.ts` (`presentClaims()`, `forgeKeyBindingJwt()` for attacks only) used by the
    verification, results, world and interop tests; `s3-engine-fixtures.mjs`, `s3-present.mjs`, `s3-decode-presentation.mjs`, the bench and `demo:binding` moved over.
  - **Step 3 (tests):** crypto-core `presentation.test.ts` (every rule and error code, exact KB-JWT, independent `sd_hash`, 2 fast-check properties); backend `create-presentation-property.test.ts` (200 random credentials and subsets per template, seed 20261206,
    `verifyPresentation()` accepts / `missing_claim` / `extra_claim` exactly as predicted); Meeco interop both ways (section D: Meeco verifies ours; we present Meeco-issued flat, nested and array credentials): **no disagreement**; wallet `share-signer.test.ts` (the signer
    is AuthProof-backed, no private value reaches crypto-core, one builder in the app).
  - **Step 4:** `npm run evidence:create-presentation` (4 cases: 2 accepted by the backend and Meeco, nested skipped with a note, unknown claim refused) and `npm run evidence:benchmark-create` (N = 200: min 0.14, median 0.26, p95 1.01, max 3.21 ms on the PC).
  - **Docs:** crypto-core README (API reference), Decision 065 (+ 062, 063 notes), holder-keys.md §11, token-binding.md, mobile-wallet.md §30.2 / §31, presentation-verification.md §8, verification-test-matrix.md §9, comparison notes §2.29, CLAUDE.md,
    `docs/dev-log/evidence/s3-create-presentation-guide.md`.
- **Next:** screenshots of `s3-create-presentation-guide.md` (one share on a phone); **Sinhala review** of `onboarding.privacyDetails.loggingTitle` and `onboarding.privacyDetails.logging`; review the wording of "The wallet sends nothing to UniVault when you share"
  next to the new logging section (the verification service does record the check).
- **Blockers:** None.
- **Evidence:** `docs/dev-log/evidence/s3-create-presentation-guide.md` (9 screenshots, not taken yet).

### Sun 6 Dec (verifyPresentation in crypto-core: the cryptographic check of a presentation, Decision 066)

- **Done:**
  - **Step 0 (audit):** the backend engine split into A, pure cryptographic and structural checks (limits per presentation, parse, alg / `crit`, key type, issuer signature, `typ`, disclosures, `vct`, times, every KB-JWT check), and B, the platform (the `vp_token` envelope, issuer
    trust through the `issuers` view, keys by `kid`, key windows and compromise, the stored nonce hash, status and its freshness, policy, the 5 s time limit, `computeOutcome()`, storage). Unknown issuer / key, compromise and window: B decides, A enforces.
  - **Step 1:** crypto-core `verifyPresentation({ presentation, resolveIssuerKey, expectedNonce, expectedAudience, now?, options? })` (`src/common/presentation-verifier.ts`; `/node` the same with OpenSSL RS256): `issuer_signature`, `credential_integrity`, `holder_binding`
    with the backend's sub-checks, codes, order and fail-closed rules; a bad presentation is a result, only a caller's mistake throws `PresentationError`; `disclosedClaims`, `vct`, `statusReference` only when signature AND integrity passed; no logging, no Node API.
    The resolver answers `UNKNOWN_ISSUER`, `null` or `{ publicJwk, alg?, validFrom?, validUntil?, revoked? }`.
  - **Step 2:** the backend's `verifyPresentationWithin()` is now `verifyPresentationForSession()` (all callers, tests, scripts and living docs renamed): its three cryptographic checks are ONE call of crypto-core's per presentation, with a resolver over the database;
    status, policy, the time limit, the outcome and storage stay. **Behaviour unchanged:** the 10 verification suites (422 tests) pass with only the rename; `evidence:attacks` gives the same table before and after.
  - **Step 3 (tests):** crypto-core `presentation-verifier.test.ts` (96: every A-check and code, resolver answers, caller mistakes, universal = Node; a round-trip property, 200 runs; a tamper fuzz, 1000 mutants of 15 kinds, every one invalid; seed 20261206, `FC_SEED`
    overrides); backend `presentation-layering.test.ts` (5: the engine calls crypto-core once per presentation with the session's values, the resolver is the platform's trust, a crypto failure surfaces unchanged, a throw fails closed); Meeco interop section E
    (18: three Meeco-issued forms verified by crypto-core, 14 samples compared). **One disagreement, reported, not bent:** a KB-JWT 10 minutes old is `key_binding_stale` for UniVault (300 s) and accepted by Meeco (its default window ±600 s); at 11 minutes both refuse.
  - **Step 4:** `npm run evidence:verify-presentation` (6 cases: valid, changed disclosure, foreign issuer key, stolen credential, replayed nonce, other audience; every case as expected; claim values never printed).
  - **Docs:** Decision 066, crypto-core README (verifyPresentation API reference), presentation-verification.md (§0 Layer column, §0.1 two layers with a diagram), verification-test-matrix.md (§4, §10), comparison notes, CLAUDE.md,
    `docs/dev-log/evidence/s3-verify-presentation-guide.md`.
- **Next:** screenshots of `s3-verify-presentation-guide.md`; a mutation run (Stryker) of `presentation-verifier.ts` outside the repository's scripts; the wallet could check a presentation of its own before sending it (it can: the function runs on the phone).
- **Blockers:** None.
- **Evidence:** `docs/dev-log/evidence/s3-verify-presentation-guide.md` (9 screenshots, not taken yet).

### Mon 7 Dec (security test suite: presentation replay and tampering protection)

- **Done:**
  - **Step 0 (audit):** for each of the 19 Jira scenarios, the tests that already covered it and what was missing (security-test-plan.md §3). Most attacks were tested somewhere
    (negative matrix, crypto-core verifier, limits, results, events, lifecycle), but without one name, layer by layer, with the stored result AND the event; nothing tested a KB-JWT
    without `aud` or with `aud: ""`, a disclosure removed from a signed presentation, or HS256 on the crypto-core layer.
  - **Step 1–2 (three layers, test names start with the scenario id):** L1 `crypto-core/test/security-presentation.test.ts` (16 scenarios, 18 tests: `verifyPresentation()` alone),
    L2 `backend/test/security-presentation-engine.test.ts` (19 scenarios, 20 tests: `verifyPresentationForSession()` with in-memory lookups; SEC-REPLAY-01 / 04 and SEC-EXP-04 through the
    session lifecycle on a database), L3 `backend/test/security-presentation-http.test.ts` (19 scenarios, 19 tests: the real response endpoint, real issuance, the world's wallet side,
    the injected clock). The attacks are ONE file, `crypto-core/test/security-mutations.ts` (pure text work, node:crypto only), re-exported for the backend by
    `test/security-scenarios.ts` with the verdict helpers (HTTP body, session state, stored result, no disclosure row, the event). `verification-world.ts` now exposes the holder key
    (for forged KB-JWTs only; no behaviour change). No production code changed.
  - **Step 3:** root `npm run test:security` (`scripts/security-tests.mjs`: the three files only, verbose + JUnit XML in `test-results/security/`, git-ignored) and
    `npm run test:security-report` (`scripts/evidence/s3-security-report.mjs`: THE scenario catalogue; writes `docs/testing/security-test-report.md` with date +05:30, commit, Node,
    OS, scenario → layers → expected → actual → tests → duration, totals; HTML in the ignored folder; a planned layer without a test is MISSING). CI: there was none; added
    `.github/workflows/security-tests.yml` (push and pull request, Node LTS: crypto-core and backend lint, typecheck, `test:security`, the report, JUnit + HTML as an artifact; no
    secrets).
  - **Findings (plan §8):** every scenario behaved as specified on every layer; no defect. `aud` missing (`invalid_key_binding`) and `aud` empty (`wrong_audience`) give different codes;
    an event keeps each reason code once (SEC-EXP-03 over HTTP fails integrity AND status with `credential_expired`); replay of a completed session is stopped by the lifecycle, not by
    cryptography (hence no L1 test for REPLAY-01 / 04, EXP-04).
  - **Docs:** `docs/testing/security-test-plan.md` (new), `security-test-report.md` (generated), verification-test-matrix.md §1 and §11, token-binding.md §8 (links), README (CI badge,
    commands), CLAUDE.md, `docs/dev-log/evidence/s3-security-tests-guide.md`.
- **Next:** the first CI run on GitHub (the workflow has not run yet: the lock files were made on Windows, see Windows notes); screenshots of `s3-security-tests-guide.md`; regenerate
  the report after the commit (it names the commit it ran on).
- **Blockers:** None.
- **Evidence:** `docs/dev-log/evidence/s3-security-tests-guide.md` (8 screenshots, not taken yet); `docs/testing/security-test-report.md`.

### Mon 7 Dec (end-to-end Employment credential verification testing)

- **Done:**
  - **Step 0:** `employment-verification` has v1 only, `full_name`, `employee_id`, `designation` all required (no optional claim, no v2: templates.md §2.2.1), so **E2E-EMP-02 is not applicable**.
    Issuer Serendib Trading, verifier Lanka Talent Bridge (verified, Employment only). **No seed organisation is unverified:** E2E-EMP-07 makes UniVault Demo Bank unverified for the case with
    `org:unverify` / `org:verify` (Lanka Talent Bridge is never renamed or unverified). Existing e2e coverage: `verify.spec.ts` (age template, request fetched, new QR, cancel, decline) and
    `history.spec.ts` (seeded results without claims); nothing took a real presentation through the portal to its result page with claims.
  - **Plan and cases** `docs/testing/e2e/employment-e2e-test-plan.md`: scope, environment placeholders, synthetic holder `STC-00049`, preconditions, entry / exit criteria, roles, the nine
    activities (A1–A9: the Jira text is not in the repository, so they are the nine stages of the flow) and E2E-EMP-01…07 with steps, expected results and evidence names; "only approved attributes"
    at four points (consent, History, result table, result API).
  - **Automated companion** `verifier-portal/e2e/employment-verification.spec.ts` (E2E-EMP-01, -03, -06): the QR code read from the screen; a programmatic wallet
    (`scripts/evidence/verifier-wallet.mjs`, with `wallet-client.mjs` for the credential) checks the signed request object as the wallet does and answers with ONE `createPresentation()` or declines;
    the live screen, the result page (five passed, exactly three rows) and the result API (`disclosedClaims` = the three). Requests live **30 s in the verifier portal's e2e run only**
    (`E2E_VERIFICATION_SESSION_TTL_SECONDS`, passed through by `portal-core/e2e/start-backend.mjs`; the issuer portal's run keeps 300 s).
  - **Session evidence helper** `npm run evidence:session-summary -- <reference>` (`scripts/evidence/s3-session-summary.mjs`, backend tsx): one session as Markdown (times +05:30, outcome, five
    checks with codes, status evidence, claim NAMES from the template and the result-view audit, event timings and types, the organisation's chain check); read-only, refuses while the backend
    answers (PGlite single-process); never values, tokens, nonces or keys (checked on an accepted and a declined session).
  - **Report template** `docs/testing/e2e/employment-e2e-test-report.md` (automated results filled in); tester guide `docs/dev-log/evidence/s3-e2e-employment-guide.md` (21 screenshot names);
    verification-test-matrix.md §12, CLAUDE.md, README.
  - `verifier-portal/e2e/history.spec.ts`: the accepted-result test opened the newest accepted session, which after the new spec is a fresh one with its claims still kept; it now opens the
    oldest accepted row on the page (a seeded one). Found by the first full e2e run (16 / 17), fixed, then 17 / 17.
  - No backend, wallet or portal source code changed.
- **Next:** run the manual cases on the phone and fill the report; take the screenshots.
- **Blockers:** None.
- **Evidence:** `docs/dev-log/evidence/s3-e2e-employment-guide.md` (screenshots not taken yet); `docs/testing/e2e/employment-e2e-test-report.md`.

### Tue 8 Dec (end-to-end KYC and age verification testing)

- **Done:**
  - **Step 0:** all 16 KYC subject claims are selectively disclosable; `age_over_18` is derived by the server from `date_of_birth` (holder save, pending creation and **again at signing**), under 18 → `false`
    with `exp` capped at the 18th birthday (Decision 005). **The issuer portal can issue a minor's credential** (no minimum age; the preview warns). New requests always use the newest template version,
    so **KYC v1 cannot be started any more → E2E-KYC-04 N/A**. Bank A: KYC (v2), Employment, Age; Ceylon Mobile House: Age. No e2e test had taken a KYC credential through a verification.
  - **Plan and cases** `docs/testing/e2e/kyc-age-e2e-test-plan.md` (same structure as the Employment plan): E2E-KYC-01…06, E2E-AGE-01…03; synthetic holders `KYC-REC-0004` (born 1974-12-04) and
    `KYC-REC-0011` (born 2010-08-21, 16 on 8 Dec 2026); the **data minimisation proof** at four points (consent, History, result table, result API) for E2E-KYC-02 and E2E-AGE-01; the known limitation
    "`age_over_18` is fixed at issuance" with UniVault's handling (expiry at the 18th birthday, reissue) and future work (predicate proofs, more thresholds, short-lived age credentials).
  - **Automated companion** `verifier-portal/e2e/kyc-age-verification.spec.ts` (6 tests: KYC-02 with KYC-06, KYC-03, KYC-05, AGE-01, AGE-02, AGE-03 as its server twin `wrong_vct`), reusing the
    Employment spec's programmatic wallet. `scripts/evidence/wallet-client.mjs` now also issues **KYC credentials** (`credentialType`, `seedRecordId`, claim `overrides`; Employment unchanged). Dates of
    birth are **relative to the run day** (30 / 16 years + 100 days; matching NIC numbers), so the tests never age; the minor's `false` and its expiry cap are read from the signed credential.
  - **`evidence:session-summary`:** names a left-out optional claim ("`nationality` not shared (optional)") and a failed value rule ("`age_over_18` must be `true` → `claim_value_not_accepted`"), names and
    codes only. Checked on three sessions (KYC accepted, age accepted, age rejected) of a throwaway backend.
  - **Report** `docs/testing/e2e/kyc-age-e2e-test-report.md` (automated results and the three sample summaries filled in); tester guide `docs/dev-log/evidence/s3-e2e-kyc-age-guide.md` (24 screenshot
    names); verification-test-matrix.md §13; templates.md §6 and comparison-notes.md §2.7 (the limitation; SD-JWT boolean vs ISO mDL `age_over_NN` vs ZKP, the others marked "(verify)"); CLAUDE.md.
  - No backend, wallet or portal source code changed.
- **Next:** run the manual cases on the phone (Employment and KYC / age) and fill both reports; take the screenshots.
- **Blockers:** None.
- **Evidence:** `docs/dev-log/evidence/s3-e2e-kyc-age-guide.md` (screenshots not taken yet); `docs/testing/e2e/kyc-age-e2e-test-report.md`.

### Tue 8 Dec (NFR-07 performance measurement)

- **Done:**
  - **Plan and Decision 067** (`docs/testing/performance/nfr-07-measurement-plan.md`): six phases (P1 request and review drawn, reading, P2 authorisation, P3 build, P4 send, P5 server handling, P6 portal display); the
    target applies to the **system time** P1 + P3 + P4 (median ≤ 3 s, p95 ≤ 5 s); holder-visible and verifier-visible time reported next to it; ≥ 20 phone runs plus 30 automated runs per template.
  - **Backend:** migration 0025 (`verification_events.handling_ms`, `request_object_ms`, schema version 2, in the hash only from v2); `Server-Timing` (durations only) on the request object and the answer, behind
    `VERIFICATION_SERVER_TIMING` (off in production); analytics export columns, `evidence:session-summary` rows.
  - **Wallet:** dev-only performance log (`src/perf/perf-log.ts`, Diagnostics → Performance log: switch, count, latest, export by the share sheet, clear); marks in `pending-request.ts` and the request screen;
    durations, template, outcome only; two AsyncStorage keys wiped by a reset.
  - **Verifier portal:** dev-only P6 display timing (memory, console line, Copy timings).
  - **Scripts:** `npm run perf:e2e` (automated benchmark with a test-issued credential, paced under the rate limits), `npm run perf:report` (median, p95, SD, 95% CI, target verdicts; Markdown report + HTML with
    box plots and histograms), `npm run test:perf`; `perf-results/` git-ignored.
  - Docs: verification-events.md §3.1, database-design.md, mobile-wallet.md §9 and §32, verifier-portal.md §6.3, comparison-notes.md §2.31, CLAUDE.md; tester guide `docs/dev-log/evidence/s3-nfr07-performance-guide.md`.
- **Next:** the ≥ 20 phone runs (10 Employment, 5 KYC v2, 5 age) and portal timings; regenerate the report with them.
- **Blockers:** None.
- **Evidence:** `docs/testing/performance/nfr-07-performance-report.md` (automated runs only so far); screenshots per the guide (not taken yet).

## Backlog

- **Verifier profile:** a logo (embedded or loaded? loading tells the verifier about the holder), a version against lost updates, a warning when leaving unsaved changes.
- **Verifier identity (Decision 039):** pin the platform key in the wallet's build; send the signed metadata with the request (`verifier_info` or `verifier_attestation`), so that the platform does not learn who asks whom.
- **Verification requests (Decision 041):** encrypted answers (`direct_post.jwt`), `request_uri_method=post` with `wallet_nonce`, deleting old sessions, same-device flow.
- **Templates (Decision 040):** custom templates with review, approval per organisation, the wallet's own check of what a request asks for.
- **Verification data key (Decision 050):** rotation (several kids, re-encryption on read), KMS/HSM; a scheduler for the retention purge.
- **Staff administration** for both portals (see the Sprint 2 backlog): roles per portal.
- **Withdrawing the issuing capability** of an organisation whose credentials are in wallets (Decision 037, consequences).
- **Lockout and account existence:** 423 tells that an account exists (Decision 009, as before).

## Testing evidence

| Date  | What                                         | Result                                                                                                                                                                       |
| ----- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8 Dec | Verifier portal e2e (KYC / age E2E)          | 23 passed (2.9 min); `kyc-age-verification.spec.ts` alone 6 passed (1.7 min): KYC-02 19.4 s, -03 6.5 s, -05 6.2 s, AGE-01 6.3 s, -02 6.4 s, -03 6.7 s; lint, typecheck clean |
| 8 Dec | `evidence:session-summary` (KYC / age)       | KYC v2 accepted ("`nationality` not shared (optional)", limit 60 s), age accepted (`age_over_18` only), age rejected (value rule named): no value, token or nonce; chain OK  |
| 7 Dec | Verifier portal e2e (Employment E2E)         | 17 passed (2.0 min): `employment-verification.spec.ts` E2E-EMP-01 7.8 s, -03 6.6 s, -06 33.5 s; lint, typecheck clean                                                        |
| 7 Dec | `evidence:session-summary`                   | Accepted and declined sessions of a throwaway backend: no claim value, token or nonce in the output; refuses while a server answers on the port; chain OK                    |
| 7 Dec | `test:security` + report                     | 19 / 19 scenarios on every planned layer; 57 / 57 tests (L1 18, L2 20, L3 19), 15 s test time, about 40 s per run                                                            |
| 7 Dec | crypto-core `test:coverage` (security suite) | 1030 passed (19 files); 99.55 / 98.41 / 100 / 99.74 (no source changed); two earlier runs had one 5 s timeout each in RSA-heavy older tests                                  |
| 7 Dec | Backend `test:coverage` (security suite)     | 2023 passed (56 files); 95.03 / 92.82 / 96.92 / 95.15 (no source changed); `npm test` 2023 passed                                                                            |
| 6 Dec | crypto-core `test:coverage` (Decision 066)   | 1012 passed (18 files); 99.55 / 98.41 / 100 / 99.74; `presentation-verifier.ts` 98.25 %, node `presentation-verifier.ts` 100 % branches; fuzz 1000 mutants, all invalid      |
| 6 Dec | Backend `test:coverage` (Decision 066)       | 1984 passed (54 files, re-run 7 Dec); 95.03 / 92.82 / 96.92 / 95.15; `presentation-verification.ts` 97.72 % branches; Meeco section E 18 passed, 1 disagreement reported     |
| 6 Dec | Wallet `test:coverage` (Decision 066)        | 2473 passed (57 suites); 99.58 / 97.79 / 99.39 / 99.95; Android export: verifier codes in, no fast-check or Meeco                                                            |
| 6 Dec | `evidence:verify-presentation`, attacks      | 6 cases as expected; `evidence:attacks` table identical before and after the change                                                                                          |
| 6 Dec | crypto-core `test:coverage` (Decision 065)   | 916 passed (17 files); 99.55 / 98.46 / 100 / 99.69; `presentation.ts` 99.11 %, `testing-signer.ts` 100 % branches                                                            |
| 6 Dec | Backend `test:coverage` (Decision 065)       | 1961 passed (53 files); 95.1 / 92.93 / 96.95 / 95.24; property tests 2 × 200 runs (seed 20261206); Meeco interop section D 7 passed                                          |
| 6 Dec | Wallet `test:coverage` (Decision 065)        | 2473 passed (57 suites); 99.58 / 97.79 / 99.39 / 99.95; `share.ts`, `keys.ts` 100 % branches; Android export: no fast-check or Meeco                                         |
| 6 Dec | `evidence:create-presentation`, benchmark    | 4 cases as expected; `createPresentation()` N = 200: min 0.14, median 0.26, p95 1.01, max 3.21 ms                                                                            |
| 3 Dec | Backend `test:coverage` (Decisions 050–053)  | 1597 passed (43 files); 94.7 / 92.27 / 97.27 / 95.03; `npm test` 1597 passed                                                                                                 |
| 3 Dec | Verifier portal (result page)                | 243 passed (10 files); 99.73 / 99.53 / 99.2 / 99.85; 14 end-to-end passed                                                                                                    |
| 3 Dec | Backend `test:coverage` (Decision 049)       | 1517 passed; 94.69 / 92.53 / 97.18 / 94.9; `verifications.routes.ts` 100% branches                                                                                           |
| 3 Dec | Wallet `test:coverage` (Decision 049)        | 2443 passed (55 suites); 99.58 / 97.84 / 99.39 / 99.95; `share.ts` 100%, `pending-request.ts` 97.14%, `record.ts` 99.19%, `request.tsx` 98.31% branches                      |
| 3 Dec | Independent SD-JWT verification              | `@meeco/sd-jwt` 1.3.2 agrees with UniVault on the valid presentation and all 13 forgeries; not in the exported Android bundle                                                |
| 1 Dec | Backend `test:coverage`                      | 1040 passed; 93.83 / 90.68 / 95.87 / 94.1 (thresholds 90 / 86 / 93 / 90)                                                                                                     |
| 1 Dec | portal-core, verifier portal, portal-ui      | 63, 30 plus 5 end-to-end, 102 passed                                                                                                                                         |
| 1 Dec | Issuer portal (part 2)                       | 529 passed (12 moved to portal-core); 19 end-to-end passed                                                                                                                   |
| 1 Dec | Issuer portal (part 1)                       | 541 passed; 19 end-to-end passed                                                                                                                                             |
| 1 Dec | `s2-openid4vci.ps1`                          | All sections as expected; one issuer identifier in offer, metadata, authorization server and jwt-vc-issuer metadata                                                          |

## Sprint review (Sun 6 Dec)

### Demoed

-

### Supervisor feedback

-

### Actions

| Action | Owner | Due / sprint |
| ------ | ----- | ------------ |
|        |       |              |

## Retrospective

### What went well

-

### What did not go well

-

### What to change in Sprint 4

-

## Issues and resolutions

### Issue 1: Backend tests timed out on battery (1 Dec 2026)

- **Problem:** one run of the fast tests had hook timeouts in three files, a test timeout and one unexpected 503 in the key store tests.
- **Cause:** the laptop ran on battery (Sprint 2, Issue 17). Two of the three files were run alone and passed; the key store tests were not investigated then (follow-up below).
- **Resolution:** the whole suite again on mains power: 1040 of 1040. No timeout was changed.
- **Follow-up (1 Dec), the 503: not reproduced.** `key-store.test.ts` five times in a row on mains power: 35 of 35 each time (6 to 8 s). **Probable cause, not proven:** a test effect, not a race at start-up. In that run an
  earlier test of the file had timed out; Vitest does not stop a timed-out test, and this one goes on to rotate the key of `employer-a` in the shared test database. If that happens while the start-up test runs on its copy of
  the key files, the new key is not in the copy: `KEY_NOT_FOUND`, 503, as designed. Reading `getSigningKey()` / `load()` showed no race that would give a wrong 503: the active key is read from the database every time and the
  cache counts only for the same kid. If it appears without a timeout before it, it must be investigated again.

### Issue 2: One issuer portal test timed out once (1 Dec 2026)

- **Problem:** in one of four full runs the first test of `login.test.tsx` exceeded 5 s.
- **Cause:** not proven. It was the last of several suites run back to back and everything in that run was slow (90 s instead of 44 s); on its own the test takes 1.1 s.
- **Resolution:** two more full runs passed (529 of 529, 44 s). No timeout was changed.

### Issue 3: A wallet PIN test timed out while other tools ran (1 Dec 2026)

- **Problem:** in one full wallet run `pin-check.test.tsx` exceeded 30 s (and the test after it failed with it).
- **Cause:** probably load, not proven: type checks and formatters ran at the same time; the file hashes PINs with scrypt and takes 51 s on its own.
- **Resolution:** alone 16 of 16; the whole suite with nothing else running 1963 of 1963. No timeout was changed.

### Issue 4: Every verification request was "not confirmed" on the phone (2 Dec 2026)

- **Problem:** after `keys:init` and a backend restart, scanning a request QR code from the verifier portal showed "We can't confirm who is asking – this organisation's identity could not be confirmed".
- **Cause:** setup, made worse by the code. There was no `wallet/.env`, so `EXPO_PUBLIC_API_BASE_URL` was not set when Metro started (`expo start -c`): the served bundle had only `EXPO_PUBLIC_PROJECT_ROOT`. Without its own platform the wallet refuses every request (`not-configured`), and the request screen showed that
  like a request it could not trust. All checks of the backend's real data passed; with `http://192.168.1.3:4000/api/v1` the same wallet code identified Lanka Talent Bridge; with `localhost` it is `untrusted` (`client_id` and `request_uri` are on the LAN address).
- **Resolution:** `wallet/.env` with `EXPO_PUBLIC_API_BASE_URL=http://192.168.1.3:4000/api/v1` (the backend's `PUBLIC_BASE_URL` + `/api/v1`), then Metro restarted with `-c`. In the code: `not-configured` has its own message and development builds show the failed check under Details.

### Issue 5: Random wallet test timeouts in full coverage runs (2 Dec 2026)

- **Problem:** full runs of `npm run test:coverage` in `wallet/` failed 2–3 tests on the 30 s limit (UI kit, PIN check, Language screen); a different set each run, every one passed alone, on mains power (so not Issue 17's battery throttling).
- **Cause:** the same as Sprint 2 Issue 18 in the backend and the portals: Jest's default worker count is CPU threads − 1 (15 on the development laptop), so 15 React Native test environments with coverage instrumentation ran at once and starved
  each other. A run with `--maxWorkers=2` passed.
- **Resolution:** `maxWorkers: 4` in `wallet/jest.config.js` (the repository's convention: a fixed number in the test configuration, as `backend/vitest.config.ts` and both portals' `vite.config.ts`; a fixed number behaves the same on any machine, a percentage
  would not). No per-test timeout was raised and no test skipped. The backend already has the limit (fast project 4, heavy one file at a time) and its full runs on 2 Dec were clean, so it is unchanged.
- **Evidence:** a clean full `npm run test:coverage` in `wallet/` afterwards (see the entry of the day).

### Issue 6: Crash when credential revoked during consent (3 Dec 2026)

- **Problem:** found on a device. With the consent screen open and a credential chosen, the credential was revoked in the issuer portal. The wallet crashed: `TypeError: Cannot read property 'id' of undefined` at `app/(tabs)/scan/request.tsx:571` (`match.id` in `SharedClaims`), rendered from
  the consent's `SharedClaims` call (lines 497–500). Screenshot: [s3-pres-bug-revoked-during-consent.png](evidence/s3-pres-bug-revoked-during-consent.png).
- **Cause:** the consent's options are live: the status channel stored "revoked", `useVaultMatches()` re-rendered, and the credential left the query's usable options. The consent's `chosen[query.id]` still held its id, so
  `options.find(({ id }) => id === chosen[query.id])!` was `undefined`; the non-null assertion hid that from the type checker. The same assumption was in the initial choice (`usable[query.id]![0]!`), the options (`usable[query.id]!`), the ChoiceList's `selected` and Share's
  `chosen[query.id]!`; `pending-request.ts` had `choice!.optional`. Nothing re-checked a credential's status after the consent was shown.
- **Resolution:**
  - The consent derives the chosen credential from the live options (`matchFor()`): one that left them (revoked, replaced, expired, deleted) is no choice. Its query shows "This credential is no longer valid. Choose another." (en + si, si for review), the remaining
    credentials as a choice with nothing selected, its optional claims count as off, and Share is disabled until another is chosen. No usable credential left for a query: the review's existing no-match state with Decline.
  - Removed during the authorisation: when it comes back, Share uses the choices as they are THEN (and whether the consent is still there); a gone choice ends the proof and builds and sends nothing.
  - `sharePendingRequest()` re-checks every chosen credential's status (`USABLE_STATUSES`, now in `credentials/status.ts`) right before signing; one that is no longer usable returns `{ gone }`: nothing built, signed or sent, no History entry, the request is put back
    (unless a lock or leaving forgot it meanwhile) and the consent shows the notice.
  - All non-null assertions in `request.tsx`, `share.ts` (there were none) and `pending-request.ts` removed; `SharedClaims` is never rendered without a match.
  - An error boundary around the request flow (`ErrorBoundary` gained a `fallback`): "Something went wrong. Nothing was shared." with Scan again, instead of a crash. Sending runs outside it, and a consent that is gone sends nothing.
- **Tests:** `wallet/test/verification-request-ui.test.tsx` ("a credential that becomes invalid while the consent is open"): the regression (chosen credential revoked, others remain), none remain, revoked during the PIN prompt (no network call), revoked just before signing,
  a credential that was not chosen (no change), optional claims off again, Sinhala, the error boundary. `wallet/test/share.test.ts`: the re-check (revoked, superseded, expired, deleted) and a request forgotten meanwhile is not put back.

### Issue 7: No limits or time limit on a wallet's answer (3 Dec 2026)

- **Problem:** found by the response endpoint audit. Below the 256 KB body cap a `vp_token` could hold any number of queries and disclosures (presentations were already limited to 10) and nest JSON without limit, and a slow lookup kept a check (and the session in `response_received`) open without end.
- **Cause:** `verifyPresentation()` checked structure and signatures but had no size limits; `receiveResponse()` awaited it without a time limit.
- **Resolution:** `parseVpToken()` checks length (200 000), queries (5), disclosures (64) and JSON depth (16, one pass that skips strings) before any signature → `malformed_presentation`; `verifyPresentationWithin()` rejects with `internal_error` after
  5 s (fail closed). No new reason code. Decision 053.
- **Tests:** `backend/test/verification-response-limits.test.ts` (each limit at and over its value, a 30 000-deep bracket bomb, a slow issuer lookup).

### Issue 8: A digest twice in `_sd` made the issuer check throw (3 Dec 2026)

- **Problem:** found by the negative matrix. A correctly signed credential whose `_sd` listed one digest twice gave `issuer_signature` = `internal_error` instead of judging the signature. Still rejected (fail closed), but with the wrong reason, and crypto-core's
  `verifySdJwt()` broke its promise never to throw for a bad token.
- **Cause:** `validateDisclosures()` did not refuse a duplicate digest (the backend checked it separately); `verifySdJwt()` then counted the credential valid and handed it to `@sd-jwt/core`'s `getClaims()`, which threw.
- **Resolution:** `validateDisclosures()` refuses it (`DUPLICATE_DIGEST`); `verifySdJwt()` also guards `getClaims()`. The engine now uses `processDisclosures()` (Decision 059). The wallet's `createPresentation()` refuses such a credential too.
- **Tests:** `crypto-core/test/disclosures.test.ts` (both functions), the matrix row "a digest twice in _sd".

### Issue 9: The synthetic verification history broke migration 0023's rule (4 Dec 2026)

- **Problem:** found by the full backend run after migration 0023. Four tests in `verification-history.test.ts` failed: inserting an accepted result violated `verification_results_accepted_status`, so `npm run db:seed` would have failed on a fresh database as well.
- **Cause:** `seed-verification-history.ts` (and the test's own insert helper) wrote accepted results without status evidence; the new CHECK requires an accepted result to carry an active, fresh status.
- **Resolution:** `seededStatus()` in the seed gives each seeded result the evidence the engine would have stored (accepted → active, live, age 0, the template's limit; a status rejection → its status; other rejections → none); the test helper uses it too.
- **Tests:** `verification-history.test.ts` (48 pass), the verifier portal's e2e suite (its backend runs the seed; 14 pass).
