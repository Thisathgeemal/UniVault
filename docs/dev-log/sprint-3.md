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

## Backlog

- **Verifier profile:** a logo (embedded or loaded? loading tells the verifier about the holder), a version against lost updates, a warning when leaving unsaved changes.
- **Verifier identity (Decision 039):** pin the platform key in the wallet's build; send the signed metadata with the request (`verifier_info` or `verifier_attestation`), so that the platform does not learn who asks whom.
- **Verification requests (Decision 041):** encrypted answers (`direct_post.jwt`), `request_uri_method=post` with `wallet_nonce`, deleting old sessions, same-device flow.
- **Templates (Decision 040):** custom templates with review, approval per organisation, the wallet's own check of what a request asks for.
- **Staff administration** for both portals (see the Sprint 2 backlog): roles per portal.
- **Withdrawing the issuing capability** of an organisation whose credentials are in wallets (Decision 037, consequences).
- **Lockout and account existence:** 423 tells that an account exists (Decision 009, as before).

## Testing evidence

| Date  | What                                    | Result                                                                                                              |
| ----- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 1 Dec | Backend `test:coverage`                 | 1040 passed; 93.83 / 90.68 / 95.87 / 94.1 (thresholds 90 / 86 / 93 / 90)                                            |
| 1 Dec | portal-core, verifier portal, portal-ui | 63, 30 plus 5 end-to-end, 102 passed                                                                                |
| 1 Dec | Issuer portal (part 2)                  | 529 passed (12 moved to portal-core); 19 end-to-end passed                                                          |
| 1 Dec | Issuer portal (part 1)                  | 541 passed; 19 end-to-end passed                                                                                    |
| 1 Dec | `s2-openid4vci.ps1`                     | All sections as expected; one issuer identifier in offer, metadata, authorization server and jwt-vc-issuer metadata |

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
