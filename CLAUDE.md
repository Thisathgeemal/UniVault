# CLAUDE.md – UniVault

Context for Claude Code. Read this before changing anything in this repository.

## Project

**What it is:** UniVault, a privacy-preserving self-sovereign identity (SSI)
system for Sri Lanka. It's a final year project (BSc Computer Science)
by a solo developer.

**The trust triangle:**

| Role     | Component                                                        |
| -------- | ---------------------------------------------------------------- |
| Issuer   | Employer or bank, using the **issuer portal**                    |
| Holder   | Citizen, using the **mobile wallet**                             |
| Verifier | Organisation checking credentials, using the **verifier portal** |

**Credentials:** SD-JWT Verifiable Credentials. The issuer signs with
**RS256**. Selective disclosure uses SHA-256 digests. The holder's key-binding
proof uses **ES256**. There's no blockchain.

**Use cases:** employee identity verification (Employment credential) and KYC
(KYC credential).

**AI:** an Isolation Forest anomaly detection service checks verification
events (Sprint 4).

**Schedule (agile):** 5 sprints, 16 Nov – 19 Dec 2026, Monday–Saturday, with a
supervisor review every Sunday.

| Sprint | Dates          | Focus                                 |
| ------ | -------------- | ------------------------------------- |
| S1     | 16–21 Nov      | Issuer side                           |
| S2     | 23–28 Nov      | Wallet                                |
| S3     | 30 Nov – 5 Dec | Verifier + selective disclosure (MVP) |
| S4     | 7–12 Dec       | AI + Should-haves                     |
| S5     | 14–19 Dec      | Testing and release                   |

## Repository layout

```
crypto-core/      shared crypto library (TypeScript) – @univault/crypto-core
  src/common/       universal (Node + React Native): decodeDisclosures, validateDisclosures, processDisclosures (RFC 9901 §7.1 for a verifier: nested, array elements; MIN_SALT_LENGTH 16), decodeSdJwt, verifySdJwt, verifyRs256, verifyJwt, sha256Hasher, computeEcJwkThumbprint,
                    bytesToBase64Url, base64UrlToBytes; holder binding: validateHolderPublicJwk, verifyEs256, verifyKeyBinding, sdHash;
                    presentation.ts = createPresentation() / createPresentationWithDetails(): THE builder of presentations AND key-binding JWTs (Decision 065);
                    presentation-verifier.ts = verifyPresentation(): THE cryptographic check of a presentation (3 checks, resolver, never throws for a bad one; Decision 066)
  src/node/         Node only: generateIssuerKeys, save/loadIssuer*, toJwks, computeRsaJwkThumbprint, createSdJwt, createJwt, verifySdJwt, verifyPresentation (presentation-verifier.ts: the same, OpenSSL RS256),
                    signerFromPrivateJwkForTesting (testing-signer.ts: tests and scripts only; Metro refuses ./node)
  src/bench/        `@univault/crypto-core/bench`: the crypto benchmark (operations, vectors, runner, targets); bench/ = its Node.js runner (npm run bench) and fixture generator
  examples/         demo scripts (npm run demo:issue | demo:verify | demo:disclosures | demo:binding)
claims-validation/ @univault/claims-validation (Decision 018): the ONE Ajv configuration, error
                  mapping (path + code + message) and reference rule for holder claims; index.ts is
                  browser-safe, node.ts reads docs/schemas and generates standalone validator code,
                  runtime.ts = the helpers that code needs. Used by the backend and the issuer portal.
                  templates.ts (`/templates`, browser-safe) = the verification templates and toDcqlQuery() (Decision 040); an attribute's `expected` = the only value accepted;
                  `holderPurpose` + purposeClaim() (Decision 046). names.ts = THE name rule (mixesScripts(): no mixed alphabets; wallet copy src/lib/scripts.ts); scriptIssues() (index.ts) applies it to a schema's x-univault.scriptCheckedFields (Decision 094)
backend/          Node.js + Express 5 API (TypeScript)
  src/config/env.ts         all settings from env vars, validated with zod
  src/app.ts, server.ts     app factory / entry point
  src/auth/                 JWT tokens (audience per portal), staff login, guards per portal (auth.issuer / verifier / any)
  src/services/             issuer-keys, holders, credentials (pending, signCredential, revoke,
                            reissue, events), credential-offers (QR offers + findOfferByCode),
                            openid4vci (token, nonce, credential), openid4vci-metadata, credential-proof, dpop-proof,
                            credential-status (effectiveStatus + SQL twin + public lookups), status-response (signed batch),
                            dashboard (summary counts + recent activity), credential-schemas,
                            verifier-profile (re-verification rule, setVerification), verifier-keys, verifier-metadata (signed by the platform),
                            request-object (signRequestObject with the platform's attestation), verification-sessions (request_uri, nonce, answer, status views), verification-session-lifecycle (THE status transitions: table, conditional updates, lazy expiry, history),
                            presentation-verification (THE check of a presentation: verifyPresentationForSession(), five checks, REASON_CODES, computeOutcome()), verification-results (recordResult(), retention purge, the result view + audit),
                            verification-events (THE insert of verification events: allow-list, hash chain, network hints, verifyEventChains, purge; Decisions 062–064), verification-events-api (GET /verifier/events),
                            credential-activity (keyed daily hashes → credential_verifications_1h / credential_distinct_verifiers_1h, 24 h purge; Decision 071), wallet-releases (THE released wallet versions → device_unrecognised; Decision 072),
                            templates (assertTemplateEnabled, describe), organisation-staff (staff list of one portal),
                            ai-features (THE score request of a stored event, contract 1.2, = the pipeline's definitions; pyRound), ai-client (THE client of the AI service: timeout, token header,
                            JSON Schema check, circuit breaker, Not Scored reasons), anomaly-scoring (synchronous in the final transaction, background queue, /health view; Decisions 082-084),
                            flagged-events (THE flagged activity list, summary and append-only reviews; Decision 089),
                            recovery-cases (THE lost-device recovery case: open, four-eyes approve in ONE transaction (deactivate keys, revoke device_lost, reissue offers), refresh, cancel, lazy expiry, events; Decisions 085–087; a case may name a wallet's recovery request code: offers sealed into it at approval / refresh, Decision 091; queues + counts, holder search, holder summary (ID last 4 cut in SQL), per-credential tracking (offerState, replacement issuedAt + keyFingerprint, replacedBy), candidates, claims for corrections, CSV export, corrections at approval: Decision 093),
                            recovery-requests (THE recovery request mailbox of a new phone: create (public key) / poll + cancel with a DPoP-style proof of the request key, RQ- code (public, Luhn mod 32 check character, never logged), sealed offers (data key `recovery-mailbox`), expiry + purge; Decision 091;
                            routes wallet-recovery.routes.ts, docs/api/recovery-requests-api.md)
  src/events/               the wallets' live status channel (WebSocket, Decision 034): status-events (publisher
                            interface, in-process), status-announcer (THE caller of publish: never fails the
                            action), notification-stats (the two staff totals, Decision 036), subscription-proof,
                            events-server (attached in server.ts)
  src/keys/                 key-store.ts = the ONLY owner of issuer private keys (file or env
                            bundle, decrypt once, KeyStoreError); startup-check.ts
  src/lib/, src/middleware/ logger, AppError, scrypt passwords; validate(), error handler
  src/routes/               one router per resource under /api/v1; status.routes.ts and
                            issuer-status.routes.ts = PUBLIC status; dev.routes.ts = TEMPORARY dev-only simulated redemption
                            and expiry (mounted only if DEV_SIMULATE_REDEMPTION=true; remove
                            in Sprint 2)
  src/db/                   Drizzle schema, PGlite/pg client, migration runner, seed, CLI,
                            seed-demo.ts (DEV ONLY dashboard demo data, db:seed:demo), seed-verification-history.ts (synthetic final sessions from
                            seed-data/verification-history.json, Decision 045)
  src/analytics/            analytics:* commands (cli.ts: export, verify-chain, generate-synthetic), dataset.ts (THE columns + data dictionary, pseudonyms, CSV / JSONL),
                            synthetic.ts (labelled deterministic synthetic events; never written to the database; SUPERSEDED by ai-service/pipeline, Decision 073)
  config/                   wallet-releases.json (released wallet versions per platform; add every release BEFORE it reaches holders, Decision 072)
  migrations/               versioned SQL migrations (source of truth for the schema): 0001–0033
  keys/                     issuer private keys (encrypted PEM) and issuer-keys.bundle.b64 – git-ignored
  seed-data/                synthetic test data (generated by scripts/generate-synthetic-data.mjs)
  test/                     Vitest tests
issuer-portal/    React 19 + Vite 8 + TS: staff sign-in, session, role-based layout, dashboard,
                  holders (list, register, edit, detail), issuance, wallet offer QR screen,
                  issuer keys and staff for admins (Decisions 015, 016, 018, 019, 021; docs/frontend/issuer-portal.md)
  claims-validators-plugin.ts  Vite plugin: virtual:claims-validators = docs/schemas compiled at
                             build time (standalone Ajv code: no eval, the CSP holds)
  src/routes/app-routes.tsx  protected pages + roles: ONE list for router guards AND sidebar
  src/portal.ts              THIS portal: PortalConfig (issuer), session schema, useAuth (the rest: portal-core)
  src/api/                   dashboard, holders, credentials, offers (createOffer is NOT cached)
  src/lib/                   activity (dashboard wording)
  src/holders/               form-model (form from the schema + FORM_UI), validation (portal
                             validator, server issues, messages), display, list-params
  src/pages/holders/         HoldersListPage, HolderRegisterPage, HolderEditPage, HolderDetailPage (form: src/holders/HolderForm; photo: portrait.ts)
  src/pages/recovery/        RecoveryCasesPage (queues with counts + ?queue / ?q, admin CSV export), OpenRecoveryCasePage (holder first: active credentials pre-selected, the no-device note, identity check, reference, the wallet's RQ- code), RecoveryCasePage (holder summary masked, per-credential tracking, Update details, four-eyes approve, offers ONCE in state, refresh, cancel, timeline); src/recovery/ (CorrectionsEditor, RecoveryTimeline, ExportDialog, corrections.ts, export.ts); src/api/recovery-cases.ts (Decisions 091, 093)
  src/pages/credentials/     CredentialsPage (the credentials table: tabs, search, sort, paging
                             in the URL), IssueCredentialPage (4 steps; holder picker),
                             CredentialPage (summary, timeline, actions; success page with
                             ?issued=1), ReissueCredentialPage (/credentials/:id/reissue: reissue /
                             renew with the server preview), CredentialOfferPage (wallet offer QR)
  src/credentials/           actions.ts = credentialActions(): THE action rule (status x role) for
                             table, page and tests; action-items, RevokeDialog, status badge,
                             conflicts (409 messages), invalidate, list-params
  src/offers/                offer-config (poll interval, last minute); clock helpers (timed, useNow): portal-core
  src/issuance/              claim-display (groups/formats PREVIEW values only), problems,
                             IssuanceProblemAlert, HolderPicker
  src/i18n/locales/          en.ts, si.ts (Sinhala: needs native-speaker review)
  test/                      Vitest + React Testing Library + MSW (mock-backend.ts)
  e2e/                       Playwright specs (throwaway backend: portal-core/e2e)
  scripts/                   check-production-bundle.mjs (run by npm run build)
portal-ui/        @univault/portal-ui: shared, app-agnostic layout (AppShell, Sidebar, Header,
                  PageHeader, ComingSoon, ErrorBoundary, FullPageSpinner, StatCard,
                  StackedBar, Skeleton, DataTable, Pagination, SearchInput, FormField,
                  ErrorSummary, StatusBadge, Toast, ConfirmDialog, Tooltip, Select, Stepper,
                  CredentialCardPreview, QrCode (qrcode 1.5.4 matrix → SVG), Countdown,
                  FullscreenOverlay, Dialog, ActionMenu, FilterTabs, CopyButton,
                  shadcn-style primitives). Built with tsc to dist; used by both
                  portals
  src/tokens.ts     THE design tokens, "Navy and azure" (plain data, no imports): light + dark
                    colours with the design-system names, usage tokens, status sets, component
                    token sets, type scale, fonts, spacing, radius. theme.css is GENERATED from it
                    by `npm run build` (src/theme-css.ts: `:root` vars like --brand + Tailwind
                    utilities like bg-brand; a test checks they match); exported as
                    @univault/portal-ui/tokens for the wallet. The ONLY file with hex colours
portal-core/      @univault/portal-core (Decision 038): what both portals share besides their looks: PortalProvider (session), API client, RequireAuth /
                  RequireRole, PortalLayout, LoginPage, StaffPage, status pages, i18n + shared texts, format, query client. One PortalConfig per portal.
                  src/vite/ = CSP, PORTAL_BUILD, PORTAL_DEDUPE; e2e/start-backend.mjs = the throwaway backend of both e2e suites
                  (CREDENTIAL_OFFER_TTL_SECONDS=15; VERIFICATION_SESSION_TTL_SECONDS only from E2E_VERIFICATION_SESSION_TTL_SECONDS: the verifier portal's config sets 30 s)
verifier-portal/  React 19 + Vite 8 + TS, :5174 (docs/frontend/verifier-portal.md): sign-in, frame, "Coming soon" dashboard, Verification history (/history, /history/:id), Flagged activity (/flagged, Decision 089),
                  new verification (/verify: the live screen with the QR code, src/verify/), Active verifications (/sessions) and a session's live screen (/sessions/:id, not
                  in the menu), request templates, organisation profile, staff (admins). src/portal.ts = its PortalConfig; src/routes/app-routes.tsx = THE list
  src/verify/       LiveSession (THE live screen, both routes), use-session-status (THE status polling), use-active-sessions (the lists), session-states (THE state → set, icon,
                    step), reason-texts.ts (THE reason words: every code, en + si, used by 3 screens), result-checks.ts (orderedChecks, isAccepted), StateBadge, ViewResultButton (link to the result page with where it came from)
  src/history/      ResultBadge (Accepted … Cancelled with the state's colours and icon); src/api/history.ts (filters ↔ URL, day bounds with the offset, fetchHistory, fetchSessionEvents)
wallet/           React Native, Expo SDK 58 + Expo Router (Decision 022; docs/frontend/mobile-wallet.md)
  index.ts          entry: src/lib/crypto-setup FIRST (Hermes polyfills), then expo-router/entry
  app.config.ts     name, version, scheme univault, lk.univault.wallet, permission texts, splash; extra.build = the
                    git commit (build-info.ts, runs on the PC; shown in About by src/config/build-info.ts)
  metro.config.js   crypto-core symlink (watchFolders, nodeModulesPaths), tokens → portal-ui/src/tokens.ts, guards
  jest.config.js    jest-expo + .mjs transform + tokens mapping + thresholds
  app/              routes: _layout (providers; saved language, appearance and setup state restored
                    under the splash), index (→ where the gate says), +not-found, onboarding/ (gate;
                    language, welcome, how-it-works, selective-disclosure, security, privacy,
                    privacy-details), setup/ (gate; security = the PIN flow: create, confirm, "PIN set"),
                    (tabs)/ (gate) with a Stack per tab: credentials/ (index, [id]), scan/, history/
                    (index, [id]), settings/ (index, language, appearance, security, history, about,
                    diagnostics and ui-kit: dev only)
  src/components/   Header, Button, Card, CredentialCard, StatusBadge, Badge, ListItem, SectionHeader,
                    LoadingState, EmptyState, ErrorState, OfflineNotice, Toast, ConfirmDialog, Icon,
                    Screen, AppText, ErrorBoundary, ChoiceList (radio group), Checkbox, PinPad,
                    BottomActions (onboarding/setup footer), Section (heading + content)
  src/onboarding/   steps.ts (order), gate.ts (THE gate rule, PRIVACY_POLICY_VERSION), SetupProvider
                    (setup state + actions), security-setup.ts (readSecurityStatus: fresh … damaged, unavailable; createFirstPin),
                    StartupProblem (Recovery / unavailable screen, replaces the app),
                    OnboardingStep (frame: Skip, Back/Next, swipe, Android back, progress),
                    illustrations (react-native-svg, tokens only)
  src/security/     pin.ts (scrypt verifier in the secure store, verifyPin, attempt record),
                    pin-rules.ts, constant-time.ts, screen-capture.ts, setup-flow.ts (biometric step),
                    biometrics.ts (capability, OS-released unlock secret), pin-attempts.ts (limits),
                    authenticate.tsx (authenticate(), AuthenticationProvider, PinPrompt), PinCheck,
                    keys.ts (THE holder key manager, only owner of private keys), auth-proof.ts + share-auth.ts (Decision 048), key-self-test.ts,
                    secure-items.ts (names, damaged vs unavailable), wallet-reset.ts (wipe, installationId)
  src/vault/        THE credential vault: vault.ts (put/get/list/delete/wipe), cipher.ts (AES-256-GCM),
                    files.ts, record.ts, VaultLockBridge, use-vault.ts, dev-tools.ts (dev only)
  src/scan/         classify.ts (THE classifier of scanned / pasted text: offer, verification request or a fixed reason; no network)
  src/offers/       parse-offer.ts (offers: by value from the classifier, by reference fetched), pending-offer.ts (memory only),
                    use-offer-reader, Viewfinder, camera-permission, safe-fetch.ts (THE fetch), issuer-metadata,
                    receive-flow.ts (OpenID4VCI), verify-credential.ts (before every save)
  src/benchmark/    crypto benchmark screen (only with EXPO_PUBLIC_CRYPTO_BENCHMARK=true): platform, compatibility, environment, its own texts
  src/history/      entry.ts (THE history entry v2: allow-list, deny-list, v1 migration, retention; Decision 090), presentation.ts (badges, days, filters),
                    HistoryRow, FilterChips (kind `recovery`: "Restored", Decision 091)
  src/recovery/     lost-phone recovery of the NEW phone (Decision 091, mobile-wallet.md §33): record.ts (vault index `recovery`), mailbox.ts (THE client: DPoP-style proof by the request key, safeFetch), recovery.ts (start, check with backoff 30 s → 15 min, restore through redeemOffer(), cancel, key deleted when the request ends),
                    use-recovery, RecoveryCheck (on unlock / foreground, in the tabs layout), RecoveryQr; screens app/(tabs)/settings/recovery.tsx and app/onboarding/recovery.tsx
  src/verifier/     purpose.ts (`univault_purpose` → the wallet's own words, Decision 046), parse-request.ts (THE reader of openid4vp links), verification-request.ts (THE fetch and check of a request), verifier-identity.ts (attestation,
                    signature, platform metadata), dcql.ts (query, matching), pending-request.ts (memory only; sharePendingRequest()), share.ts (THE presentation:
                    claimsToShare, buildPresentation, vpTokenOf, sendPresentation)
  src/status/       status-client.ts (THE signed batch status request), live-channel.ts (THE WebSocket), sync.ts + StatusSync (while
                    unlocked, foreground, online), use-announce (toast), ChangesBanner, announcing
  plugins/          with-no-android-backup.js (Expo config plugin: nothing in Android backups)
  lint/             no-literal-ui-string.cjs: the ESLint rule univault/no-literal-ui-string (Decision 092; wired in the root eslint.config.js)
  src/credentials/  status.ts: walletStatusFromBackend() = THE backend → wallet status mapping, displayStatus() = THE
                    state shown; sections.ts (the list), claim-view.ts (the detail), stale.ts,
                    claim-labels.ts, last-checked.ts, refresh-statuses.ts (THE status refresh)
  src/navigation/   routes.ts = THE route table (ROUTES, ROUTE_FILES), tabs.ts, TabStack, stack-options,
                    status-bar.tsx (the ONE computed StatusBar), navigation-theme.ts
  src/theme/        theme = the tokens (light/dark, design names), useTheme(), appearance.tsx (Appearance
                    setting, effective scheme), reduce-motion.ts, contrast.ts (DESIGN_PAIRS)
  src/i18n/         i18next + expo-localization; locales/en.ts, si.ts (needs native-speaker review); plural-rules.ts (Intl.PluralRules stand-in), pseudo.ts (en-XA, dev only); mobile-wallet.md §34
  src/lib/          crypto-setup.ts, crypto-check.ts (Diagnostics), preferences.ts (AsyncStorage),
                    app-state.ts (restoreAppState: everything the first frame needs), format.ts
  src/fixtures/     sample-data.ts: synthetic credentials/history, dev builds only
  src/services/     api-client.ts (EXPO_PUBLIC_API_BASE_URL, GET /health)
  src/config/       env.ts (API URL rules), app-info.ts (versions, __DEV__ gate)
  src/fixtures/     also the synthetic SD-JWT for Diagnostics (npm run fixture:diagnostics; no keys)
  assets/           placeholder icon/splash (npm run art:placeholder), fonts/NotoSansSinhala-OFL.txt
  test/             Jest + React Native Testing Library
ai-service/       Python 3.12+ Flask anomaly scorer (Decisions 068-081; ai-service/README.md, docs/ai/ai-service-design.md): stateless, 127.0.0.1:5001,
                  shared token; create_app(config, scorer) (app/__init__.py), config.py (env only, refuses to start without AI_SERVICE_TOKEN unless testing),
                  schemas.py (pydantic mirror of the contract), errors.py (the backend's error shape), logging.py (JSON lines, never payloads),
                  api/ (health, score, auth), scoring/iforest.py (iforest-v1: THE scorer when AI_MODEL_DIR holds a model), scoring/baseline.py (baseline-0: placeholder rules, only without a model);
                  tests/ (pytest, coverage >= 90 % of app, pipeline, features, model AND evaluation)
  model/            the Isolation Forest iforest-v1 (Decisions 077-080; docs/ai/model-iforest-v1.md): python -m model.train --config model/config/iforest-v1.yaml; core.py (THE score = round(clip(-score_samples, 0, 1), 4),
                    approximate reasons), metrics.py (PR-AUC, ROC-AUC, sweep, THE threshold rule), data.py (hash-checked inputs; REFUSES the test split), train.py, report.py, loader.py (load_model: SHA-256 BEFORE joblib.load), latency.py
  models/iforest-v1/ model.joblib (committed while <= 20 MB) + model-manifest.json (sha256, threshold, metrics, versions) + training-report.md, model-card.md (its evaluation section is GENERATED by evaluation.run), latency.md, charts
  evaluation/       THE one-time test evaluation of iforest-v1 (Decision 081; docs/ai/evaluation.md): python -m evaluation.run; data.py (verify_features: hashes = manifest or stop; FrozenModel: no fit, no threshold change; fingerprint before / after),
                    metrics.py (confusion, rates, PR/ROC-AUC, Wilson CI, episode-aware bootstrap seed 20261213, McNemar exact), breakdowns.py (scenario / source / intensity, episode-level detection, time to detection, sensitivity from VALIDATION),
                    errors.py (top FP / FN, approximate reasons, patterns incl. org_in_episode), report.py (figures fig-ai-01…10, tables tab-ai-01…08, evaluation-report.md, model card section), run.py (CLI, run-metadata.json)
  notebooks/        ai-evaluation.ipynb: the narrative over evaluation/* (no calculation of its own); executed headless, HTML export in docs/thesis/ai-evaluation/
  pipeline/         THE dataset (Decisions 073, 074; docs/ai/dataset-v1.md): python -m pipeline.run; config/dataset-v1.yaml (every parameter), export_real (the export file, never the DB),
                    synthesize (normal traffic + anomaly episodes, PCG64), features_context (point in time), combine (privacy, PII scan, CSV), validate, split, report, run (CLI, manifest);
                    golden.py = the feature parity goldens (npm run ai:golden → docs/api/ai-service/golden/, Decision 084);
                    stress.py + config/stress-v1.yaml = the out-of-distribution STRESS set (python -m pipeline.stress → data/stress-v1/; saved transformer params, no refit; evaluation only, model/data.py refuses it)
  features/         feature set v1 (Decision 076; docs/ai/features-v1.md): python -m features.build; registry.py (THE 24 features, fixed order), transformer.py (FeatureTransformer: fit on train only, transform,
                    JSON params, never pickle), serving.py (a request of any contract version → the same raw columns → the vector /score passes to the scorer), data.py, build.py, report.py (matplotlib, offline)
  data/dataset-v1/  the generated dataset (CSVs committed while ≤ 20 MB, else run.py writes a .gitignore); data/input/ = git-ignored raw input
  data/dataset-v2/  dataset v2 (contract 1.2 columns, config/dataset-v2.yaml); data/features-v1/ = X_*, y_*, feature_names.json, transformer-params.json, manifest.json, feature-report.md + charts
docs/
  design/           design-system.md: THE design rules ("Navy and azure"; values in portal-ui/src/tokens.ts)
  schemas/          credential JSON Schemas (single source of truth) + credential-schemas.md
  api/, security/, database/, testing/   design docs per feature; testing/ = manual results too:
                    e2e-issuance-test-cases.md (portal → backend → wallet, with checklist and
                    jira-bug-template.md), device-test-report.md (tests on REAL PHONES, end of Sprint 4)
  dev-log/          sprint logs, decisions.md, evidence/ screenshots
  testing/          also security-test-plan.md (SEC-… scenarios, threats, layers) and security-test-report.md (GENERATED: never edit by hand);
                    e2e/ = employment-e2e-test-plan.md (E2E-EMP-01…07 on a real phone + the automated companion) and employment-e2e-test-report.md (filled by the tester);
                    kyc-age-e2e-test-plan.md (E2E-KYC-01…06, E2E-AGE-01…03, four-point data minimisation proof, the age_over_18 limitation) and kyc-age-e2e-test-report.md
.github/workflows/ security-tests.yml (CI: crypto-core + backend lint, typecheck, test:security on push / PR; Node LTS; no secrets)
  spikes/sd-jwt/    SD-JWT library compatibility spike
scripts/          i18n/ = the Sinhala review package of the wallet, portal-core and the issuer portal (export-review.mjs, import-review.mjs, review-lib.mjs (APPS), review.test.mjs; Decisions 092, 094, docs/i18n/);
                  check-secrets.js, generate-synthetic-data.mjs, security-tests.mjs (npm run test:security: the 3 security suites, JUnit → test-results/security/)
  evidence/         wallet-client.mjs = the test wallet (also the delivery e2e spec's; Employment by default, KYC with credentialType / seedRecordId / overrides); verifier-wallet.mjs = the PROGRAMMATIC WALLET for verification requests (checks the signed
                    request object as the wallet does, answers with createPresentation() or declines; verifier-portal/e2e/employment-verification.spec.ts, kyc-age-verification.spec.ts);
                    s4-ai-integration-demo.mjs (npm run evidence:ai-integration: the AI scoring against a running backend, Decision 082);
                    s4-device-recovery-demo.mjs (npm run evidence:device-recovery: lost-device recovery end to end against a running backend, Decisions 085–087);
                    s3-session-summary.mjs (npm run evidence:session-summary: one session as a Markdown block for a test report, names and codes only, read-only; optional claims not shared and failed value rules by name); s3-engine-fixtures.mjs (present() = createPresentation(),
                    forgeKeyBindingJwt() = attacks only); s3-create-presentation-demo.mjs, s3-create-presentation-benchmark.mjs; s3-verify-presentation-demo.mjs;
                    s3-security-report.mjs (npm run test:security-report → docs/testing/security-test-report.md; THE scenario catalogue);
                    s1-revocation.ps1, s1-status.ps1 (against npm run dev), s1-keys.ps1
                    (self-contained: own throwaway database, keys and passphrase)
```

## Tech stack and versions

**Language:** TypeScript (Decision 001), ESM (`"type": "module"`).

**TypeScript:** 5.9.3 in all packages except `wallet/`, which uses the TypeScript version
Expo SDK 58 requires (6.0.3). Never TypeScript 7 (typescript-eslint does not support it).
Upgrading the other packages to 6 is a separate decision. (Decision 022: Expo's version
registry, `expo install --check` and expo-doctor check against `~6.0.3`, and Expo Go runs only
the current SDK. The root `package.json`, which holds the lint tooling, has `typescript` 6.0.3
with typescript-eslint 8.73.0 (supports < 6.1.0) and no type-aware rules, so both versions lint
cleanly.)

**Exact pinned versions (`--save-exact`):**

- `@sd-jwt/core` 0.25.0 (pre-1.0, pinned on purpose; Decision 006)
- `micro-rsa-dsa-dh` 0.4.0 (crypto-core: RS256 VERIFICATION only, Decision 030); `@noble/hashes` 2.4.0 (crypto-core); `@noble/curves` 2.4.0 (root dev dependency,
  used by the SD-JWT spike; wallet and crypto-core dependency for ES256, Decisions 007 and 027)
- `ws` 8.23.1 (backend: the WebSocket channel; `@types/ws` 8.18.2)
- ai-service (Python, `requirements*.txt`): flask 3.1.3, pydantic 2.14.4, waitress 3.0.2, numpy 2.5.5, **scikit-learn 1.10.0, joblib 1.6.0** (Decision 079: a sklearn major upgrade = retrain), pandas 3.1.2 / matplotlib 3.11.2 / pyyaml 6.0.4 offline only
- `fast-check` 4.11.0 (crypto-core AND backend **devDependency only**, Decision 065: the property tests of `createPresentation()` and `verifyPresentation()` (round trip, tamper fuzz); fixed seed 20261206, `FC_SEED` overrides)
- `@meeco/sd-jwt` 1.3.2 (wallet AND backend **devDependency only**, Decision 049: the independent implementation of `wallet/test/presentation-interop.test.ts`, `backend/test/presentation-interop.test.ts` and `scripts/evidence/s3-decode-presentation.mjs`; never import it from `src/` or `app/`. Not `@sd-jwt/core` for this: crypto-core ships it)
- Express 5.3, zod 4, pino 10, Drizzle ORM 0.45, PGlite 0.5, jose 6, ajv 8.20,
  Vitest 5.1.1 (backend: express 5.3.0, zod 4.6.7, pino 10.4.0, drizzle-orm 0.45.4,
  @electric-sql/pglite 0.5.17, jose 6.2.18)
- Frontend (Decision 015): react / react-dom 19.3.1, vite 8.3.8,
  @vitejs/plugin-react 6.3.0, react-router 8.5.2, @tanstack/react-query 5.108.4,
  tailwindcss / @tailwindcss/vite 4.3.5, i18next 27.2.7, react-i18next 18.0.3,
  zod 4.6.7, lucide-react 1.79.0, msw 3.0.7, @playwright/test 1.65.1, jsdom 31.0.1,
  @testing-library/react 16.3.3, qrcode 1.5.4 (portal-ui; @types/qrcode 1.5.6), jsqr 1.4.0,
  @fontsource/noto-sans 5.3.0, @fontsource/noto-sans-sinhala 5.3.0, @fontsource/jetbrains-mono 5.3.0
  and pngjs 7.0.0 (test decoding only). Root lint: eslint-plugin-react-hooks 7.1.1,
  eslint-plugin-jsx-a11y 6.10.2, eslint-plugin-react-refresh 0.5.8, eslint-plugin-react 7.37.5,
  eslint-plugin-react-native 5.0.0, eslint-plugin-expo 1.2.1 (wallet).
- Wallet (Decision 022): expo 58.1.0, react-native 0.88.1, react / react-dom 19.3.0, expo-router
  58.0.33 and the other Expo packages at the versions `npx expo install` chose for SDK 58
  (exact), typescript 6.0.3, i18next 27.2.7, react-i18next 18.0.3,
  @expo-google-fonts/noto-sans 0.4.2 and noto-sans-sinhala 0.4.2 (imported per weight: 5 font files),
  @expo/vector-icons 15.1.1,
  @react-native-async-storage/async-storage 2.2.0, @react-native-community/netinfo 12.0.1, react-native-svg 15.16.0, expo-secure-store
  58.0.3, expo-camera 58.0.14, expo-haptics 58.0.8, expo-clipboard 58.0.4, zod 4.6.7, expo-file-system 58.0.15, expo-screen-capture 58.0.6, expo-local-authentication 58.0.3, react-native-gesture-handler
  3.3.0, react-native-reanimated 4.7.1, react-native-worklets 0.13.0, @noble/hashes 2.4.0 (as
  crypto-core), @noble/curves 2.4.0, jest 30.5.2, jest-expo
  58.0.16, @testing-library/react-native 14.1.0, test-renderer 1.3.1, @expo/ngrok 4.1.3. Add
  Expo-managed packages ONLY with `npx expo install <pkg>`, then pin the installed version
  exactly; `npm run doctor` must stay 20/20.

**Database:** PostgreSQL (Decision 008).

- **Development and tests:** PGlite (embedded PostgreSQL in WebAssembly).
  `DATABASE_URL=pglite://./.data/univault` for development, `pglite://memory`
  for tests.
- **Production:** `postgres://…` is required.
- **Migrations:** `0001_initial_schema.sql` (6 tables), `0002_staff_login_protection.sql`
  (`issuer_staff.failed_login_attempts`, `locked_until`), `0003_holder_audit.sql`
  (`holders.created_by_staff_id`), `0004_offer_invalidation.sql`
  (`credential_offers.invalidated_at`), `0005_revocation_and_status_events.sql`
  (`credential_records.revoked_by_staff_id`, `superseded_at`,
  `superseded_by_staff_id`; new signing / revocation / supersede CHECKs replacing
  0001's `check1` and `check3`; append-only `credential_status_events` table with
  backfill), `0006_reason_value_checks.sql` (CHECKs limiting `revocation_reason`
  and `credential_status_events.reason` to the API enums, added `NOT VALID` so
  older free-text rows survive; a new reason needs a new migration),
  `0007_dev_simulated_expiry_event.sql` (reason CHECK re-added with
  `dev_simulated_expiry`; `credential_status_events_changes_status` allows a
  `valid → valid` event only with that reason; kept when the dev routes go),
  `0008_offer_invalidation_reason.sql` (`credential_offers.invalidation_reason`: `replaced` |
  `cancelled` | `credential_revoked` | `credential_superseded`, set exactly when
  `invalidated_at` is; backfilled; Decision 021), `0009_openid4vci_tokens.sql`
  (`credential_offers.code_redeemed_at`, tables `issuance_access_tokens` and `issuance_nonces`,
  hashes only; Decision 029), `0010_dpop.sql` (`issuance_access_tokens.dpop_jkt`, tables `issuance_dpop_nonces` and
  `issuance_dpop_proofs`, hashes only; Decision 031), `0012_holder_edit.sql` (`holders.version`, append-only
  `holder_change_events` with field names only; Decision 035), `0011_credential_redelivery.sql`
  (`issuance_access_tokens.deliveries` 0–3; event reason `redelivered`, only `valid → valid` without staff; Decision 032),
  `0013_verifier_organisations.sql` (`issuers` renamed to `organisations` with `can_issue` / `can_verify`, `issuers` is now a view, `issuer_staff` renamed to
  `organisation_staff` with `issuer_role` / `verifier_role`, `verifier_profiles`, capability triggers; Decision 037), `0014_verifier_identity.sql` (profile fields, `verification_status`, name-only audit, `verifier_keys`, `platform_keys`; Decision 039), `0015_organisation_templates.sql` (`organisation_templates`), `0016_organisation_template_events.sql` (append-only `organisation_template_events`; Decision 040), `0017_verification_sessions.sql` (`verification_sessions`; Decision 041), `0018_verification_session_lifecycle.sql` (status as text with eight states, `version`, `response_received_at`,
  `outcome_reason_code`, `request_fetched` → `request_retrieved`, `fetched_at` → `request_retrieved_at`, stored `expired`, trigger: final sessions never change, append-only `verification_session_events`; Decision 042),
  `0019_verification_results.sql` (`verification_results`: checks as codes only, CHECK accepted ⇔ all five passed, append-only; `verification_disclosures`: accepted results only via a composite key, `expires_at`; append-only
  `verification_result_views` with claim names; Decision 043), `0020_verification_history_indexes.sql` (history indexes on `(organisation_id[, staff_id], completed_at DESC, id DESC)` for final sessions, replacing 0018's; Decision 045), `0021_verification_disclosures_encrypted.sql` (deletes every plaintext disclosure row, `claims` → `ciphertext` with a CHECK on `v1.<kid>.<iv>.<ct>`;
  `verification_result_views.disclosures` shown | none | expired | unavailable; Decision 050), `0022_issuer_key_compromise.sql` (`issuer_keys.compromised_at`: only on a retired key, at or after `created_at`; a trigger makes it final; Decision 058), `0023_verification_status_evidence.sql` (`verification_results.status_result`, `status_source`,
  `status_checked_at`, `status_age_seconds`, `status_max_age_seconds`: complete or absent, stale ⇒ age > limit, active ⇒ age ≤ limit; accepted ⇒ active (`NOT VALID`); Decision 061),
  `0024_verification_events.sql` (`verification_event_chains` (chain heads, checkpoints) and append-only, hash-chained `verification_events` (allow-listed columns, CHECK on each; trigger refuses UPDATE / DELETE /
  TRUNCATE except inside `purge_verification_events(cutoff)`; indexes `(org_id, occurred_at)`, `(event_type, occurred_at)`); Decisions 062–064),
  `0025_verification_event_timings.sql` (`verification_events.handling_ms`, `request_object_ms`: nullable, ≥ 0, only with `schema_version` 2; schema_version 1 or 2; Decision 067),
  `0026_credential_activity_and_device_recognition.sql` (`credential_activity` (keyed daily hashes, purged after 24 h, never exported); `verification_events.credential_verifications_1h`, `credential_distinct_verifiers_1h`, `device_unrecognised` with CHECKs; schema_version 1–3; Decisions 071, 072),
  `0027_org_context_counts.sql` (`verification_events.org_distinct_credentials_1h` (a count of distinct `credential_activity` hashes, never a hash) and `org_seconds_since_last_session`, CHECK `verification_events_org_context`, index `credential_activity_org_time`; schema_version 1–4; Decision 075),
  `0028_anomaly_results.sql` (`anomaly_fields_valid()`; ten `anomaly_*` columns on `verification_results` and `verification_events` (+ `scored_event_id`, no FK), event type `anomaly_scored` (may have no session), CHECKs
  `verification_results_anomaly` / `verification_events_anomaly`; schema_version 1–5; indexes `verification_events_hint_time`, `verification_events_scored_event`; Decisions 082-084),
  `0029_device_recovery.sql` (`recovery_cases` (opened / approved / completed / cancelled / expired, fixed identity_check_method list, short reference, opener ≠ approver), `recovery_case_credentials` (old → new links), `holder_key_deactivations` (org + thumbprint), append-only `recovery_case_events` (identity id = written order); revocation reason `device_lost`; Decisions 085–087),
  `0030_flagged_event_reviews.sql` (append-only `flagged_event_reviews`: event id WITHOUT a foreign key (the event purge), staff of the organisation (composite FK), decision `legitimate` | `concern`, category from a fixed list matching the decision (CHECK), no free text; Decision 089),
  `0031_recovery_requests.sql` (`recovery_requests` (public RQ- code, public JWK only + thumbprint, open / fulfilled / cancelled / expired), `recovery_case_requests` (a case links at most one request, a request cases of several issuers), `recovery_request_offers` (sealed with the data key `recovery-mailbox`, AAD = request + credential id; deleted when the request closes), append-only `recovery_request_events` (never a code, key or offer); Decision 091),
  `0032_recovery_detail_corrections.sql` (`recovery_case_events` type `details_corrected` and `changed_fields text[]`: claim NAMES only, ≤ 50, name pattern, non-empty exactly for `details_corrected`, which has one credential id; Decision 093),
  `0033_staff_preferred_language.sql` (`organisation_staff.preferred_language` `en` | `si` | null, CHECK; read by `GET /auth/me`, set by `PATCH /auth/me`; Decision 094).

**Not used:** `drizzle-kit`, because it brings extra native binaries. Write
migrations by hand.

## Commands

```
cd crypto-core && npm test                  # crypto-core tests (1030) + coverage: npm run test:coverage
cd claims-validation && npm test | test:coverage | build | typecheck   # shared claim validation, templates and the name rule (150 tests)
cd portal-ui && npm run build | typecheck | test | test:coverage   # shared layout (116 tests); build regenerates theme.css
cd wallet && npm start                      # Metro :8081 (LAN), scan with Expo Go; start:tunnel = ngrok
cd wallet && npm run typecheck | lint | test | test:coverage | doctor   # 2752 tests (mains power: battery throttling causes timeouts, Issue 17); doctor = expo-doctor (20/20)
cd wallet && npm run android | ios | fixture:diagnostics | art:placeholder
cd wallet && npm run check:benchmark-bundle   # two real exports: nothing of the benchmark in a normal bundle (PowerShell)
cd crypto-core && npm run bench | bench:interpreter [-- --runs 100]   # PC baseline of the crypto benchmark
cd issuer-portal && npm run dev             # http://localhost:5173 (backend: npm run dev in backend/)
cd issuer-portal && npm test | test:coverage | typecheck | build | preview   # 615 tests; build also checks the bundle
cd issuer-portal && npm run test:e2e        # Playwright (21 tests: e2e/sinhala.spec.ts = the Sinhala smoke), Chromium; own backend on :4100 + portal on :5180
                                            # (first time: npx playwright install chromium)
cd portal-core && npm run build | typecheck | test | test:coverage   # shared portal foundation (89 tests; thresholds 98 / 94 / 98 / 99)
cd verifier-portal && npm run dev           # http://localhost:5174
cd verifier-portal && npm test | test:coverage | typecheck | lint | build | preview | test:e2e   # 423 tests (99 / 99 / 99 / 99); 29 e2e on :4101 and :5181
cd verifier-portal && npm run test:e2e -- e2e/employment-verification.spec.ts   # only E2E-EMP-01 / 03 / 06: portal + programmatic wallet, no phone (about 1.5 min; requests live 30 s there)
cd verifier-portal && npm run test:e2e -- e2e/kyc-age-verification.spec.ts   # only E2E-KYC-02 (+06) / 03 / 05, E2E-AGE-01 / 02 / 03: KYC credentials of Bank A, dates of birth relative to today (about 1.7 min)
cd issuer-portal && npm run test:e2e:delivery   # only: portal click → test wallet told and pulls (Decision 036)
cd backend && npm test                      # backend tests (2380 + 3 skipped; rebuilds crypto-core and claims-validation first)
cd backend && npm run test:fast             # only the fast (parallel) project; test:heavy = only the heavy one
cd backend && npm run test:coverage         # fails below thresholds: 90 / 86 / 93 / 90 (stmts/branches/funcs/lines)
cd backend && npm run typecheck             # tsc --noEmit (also rebuilds crypto-core first)
cd backend && npm run lint                  # the root ESLint config on backend/ (no warnings allowed)
cd backend && npm run dev                   # http://localhost:4000/api/v1/health
cd backend && npm run db:migrate | db:seed | db:inspect | db:reset | keys:init
cd backend && npm run db:seed:demo [-- --reset]   # DEV ONLY: dashboard demo data for Serendib Trading
cd backend && npm run db:holder:set -- <ref> <claim> <value>   # DEV ONLY: change one text claim of a
                                            # holder (re-validated; prints the claim name only; backend
                                            # stopped, PGlite is single-process); for a reissue diff
cd backend && npm run org:verify | org:unverify -- <organisationId> [--by <name>]   # UniVault vouches for a verifier (also production)
cd backend && npm run keys:rotate-platform  # new platform key
cd backend && npm run keys:rotate-data-key  # new verification data key, re-encrypts stored claims (backend STOPPED; file mode; resumable; Decision 055)
cd backend && npm run keys:compromise -- <issuerId> <kid>   # a RETIRED issuer key never trusted again, left out of the JWKS (Decision 058)
npm run evidence:benchmark [-- --n 200]     # from repo root: verifyPresentationForSession() timings (self-contained, no .env)
npm run evidence:attacks                    # from repo root: one valid presentation + 8 attacks, as a table (test keys only)
npm run evidence:status-demo                # from repo root: one presentation vs every status kind (Decisions 060, 061)
npm run evidence:decode-presentation        # from repo root: a synthetic presentation decoded, UniVault + @meeco/sd-jwt
npm run evidence:create-presentation        # from repo root: createPresentation() on a synthetic KYC credential: 4 cases, backend + Meeco verdicts (Decision 065)
npm run evidence:benchmark-create [-- --n 200]   # from repo root: createPresentation() timings (self-contained)
npm run perf:e2e -- --runs 30 --base-url http://localhost:4000 --template employment|kyc-v2|age   # from repo root: NFR-07 automated benchmark against a RUNNING backend (test-issued credential, paced under the rate limits) → perf-results/auto/*.csv (git-ignored)
npm run perf:report -- --auto <csv> [--phone <json>…] [--portal <json>…]   # from repo root: NFR-07 statistics → docs/testing/performance/nfr-07-performance-report.md + perf-results/nfr-07-report.html (Decision 067)
npm run test:perf                           # from repo root: tests of the NFR-07 statistics and report (node --test)
npm run i18n:export-review [-- --app wallet|portal-core|issuer-portal]   # from repo root: texts → docs/i18n/review/<app>-strings.csv + .xlsx for the Sinhala reviewer (default: all three sheets)
npm run i18n:import-review -- [--app <name>] --csv <file> [--target <si.ts>] [--dry-run]   # from repo root: a reviewed CSV → that app's si.ts (default wallet; placeholders kept, markers cleared; refused rows listed, exit 1)
npm run test:i18n                           # from repo root: tests of the review export / import, all three sheets (15; node --test, temp copies only)
npm run evidence:verify-presentation        # from repo root: crypto-core verifyPresentation() structured results, 6 cases (Decision 066; self-contained)
npm run test:security                       # from repo root (PowerShell): ONLY the presentation security suites (19 SEC-… scenarios, 3 layers, 57 tests), verbose + JUnit XML in test-results/security/ (git-ignored)
npm run test:security-report               # from repo root: runs test:security, writes docs/testing/security-test-report.md (commit it) + test-results/security/report.html; -- --no-run = re-read the last JUnit files
npm run evidence:decode-request -- <file>   # from repo root: a request object checked as a wallet does (needs a backend)
npm run evidence:db-encrypted [-- <url>]    # from repo root: stored disclosures are ciphertext (read-only; stop npm run dev)
npm run evidence:session-summary -- <reference> [--db pglite://<folder> | postgres://…] [--port 4000]   # from repo root: one verification session (8-char reference) as Markdown for
                                            # docs/testing/e2e/employment-e2e-test-report.md: times +05:30, five checks, status evidence, claim NAMES, event timings and types, the org's chain
                                            # check; never values, tokens, nonces or keys; read-only, refuses while the backend answers on --port (PGlite single-process: STOP the backend)
cd backend && npm run analytics:export -- --from <date> --to <date> --out analytics-out/events.csv [--format jsonl] [--keep-org-ids]   # pseudonymised events + .dictionary.json (backend STOPPED with PGlite)
cd backend && npm run analytics:verify-chain   # recompute every verification-event hash chain; exit 1 if broken (backend STOPPED with PGlite)
cd backend && npm run analytics:generate-synthetic -- --days 30 --orgs 5 --anomaly-rate 0.03 --seed 42 --out analytics-out/synthetic.csv   # labelled, deterministic, never in the DB
                                            # evidence:* run the backend's tsx (they import TypeScript; plain node fails)
cd backend && npm run keys:bundle [-- --force]   # encrypted active keys -> keys/issuer-keys.bundle.b64
npm run seed:generate                       # from repo root: regenerate backend/seed-data
npm run ai:test | ai:lint | ai:typecheck    # from repo root: ai-service pytest (+ coverage >= 90 %) | ruff check + format --check | mypy strict, with ai-service/.venv (create it first)
npm run ai:dataset -- --real ../backend/analytics-out/dataset-input/events.csv   # from repo root: dataset v1 → ai-service/data/dataset-v1/ (paths relative to ai-service/; = cd ai-service; python -m pipeline.run --config pipeline/config/dataset-v1.yaml --real …)
cd ai-service; .\.venv\Scripts\python.exe -m pipeline.run --config pipeline/config/dataset-v2.yaml --real ../backend/analytics-out/dataset-input/events.csv   # dataset v2 (contract 1.2) → data/dataset-v2/
cd ai-service; .\.venv\Scripts\python.exe -m features.build --dataset data/dataset-v2 --out data/features-v1   # feature set v1: matrices, transformer-params.json, feature-report.md (deterministic)
cd ai-service; python -m venv .venv; .\.venv\Scripts\Activate.ps1; python -m pip install -r requirements-dev.txt   # once, PowerShell (py -3.13 -m venv also works)
cd ai-service; .\.venv\Scripts\python.exe -m model.train --config model/config/iforest-v1.yaml   # iforest-v1: 54-point grid, threshold (FPR <= 1 % on validation), models/iforest-v1/ (~45 s, deterministic)
cd ai-service; .\.venv\Scripts\python.exe -m model.latency --calls 1000 --out models/iforest-v1/latency.md   # /score p50 / p95 with the model (in-process)
cd ai-service; .\.venv\Scripts\python.exe -m pipeline.stress --config pipeline/config/stress-v1.yaml   # stress set → data/stress-v1/ (deterministic; evaluation only)
cd ai-service; .\.venv\Scripts\python.exe -m evaluation.run [--no-card] [--out <dir>] [--resamples N]   # ONE-TIME test evaluation of iforest-v1 → docs/thesis/ai-evaluation/ + model card section (Decision 081; identical numbers on every run)
cd ai-service; .\.venv\Scripts\python.exe -m nbconvert --to notebook --execute --inplace --ExecutePreprocessor.kernel_name=python3 --ExecutePreprocessor.timeout=1200 notebooks/ai-evaluation.ipynb   # then --to html --output-dir ../docs/thesis/ai-evaluation --output ai-evaluation
npm run ai:golden                           # from repo root: regenerate the feature parity goldens docs/api/ai-service/golden/ (Decision 084: ONLY after a deliberate definition change; review the diff, run both parity tests)
npm run evidence:ai-integration [-- --burst 40 --wave 10 --down-runs 8]   # from repo root, against a RUNNING backend (+ the AI service): a normal verification scored, a burst, then (AI stopped) Not Scored; a table, no secrets
npm run evidence:device-recovery            # from repo root, against a RUNNING backend: case opened, self-approval refused, approved, old device rejected (credential_revoked), new device accepted, old wallet told deactivated, audit table; codes masked
cd backend && npx vitest run test/ai-features-parity.test.ts test/ai-client.test.ts test/anomaly-scoring.test.ts   # the AI integration's own tests; test/ai-integration.test.ts runs only with the real service + AI_SERVICE_TOKEN set
# backend + AI together (docs/ai/integration.md §8): the SAME AI_SERVICE_TOKEN in ai-service/.env and backend/.env, AI_SERVICE_URL=http://127.0.0.1:5001 in backend/.env;
#   terminal 1: cd ai-service; .\.venv\Scripts\waitress-serve.exe --host 127.0.0.1 --port 5001 wsgi:app   terminal 2: cd backend; npm run dev   → /api/v1/health has ai.status ok
cd ai-service && waitress-serve --host 127.0.0.1 --port 5001 wsgi:app   # serves iforest-v1 (AI_MODEL_DIR, default models/iforest-v1; verified at start-up or no start); ALWAYS --host (its default is 0.0.0.0); or python serve.py; dev: flask --app wsgi run --port 5001
cd backend && npx vitest run test/ai-service-contract.test.ts   # the AI contract's JSON Schemas + shared examples + backend codes (no HTTP)
npm run lint && npm run format:check && npm run check:secrets   # from repo root, before every commit
powershell -ExecutionPolicy Bypass -File scripts/evidence/s1-revocation.ps1   # revoke/reissue evidence
powershell -ExecutionPolicy Bypass -File scripts/evidence/s1-status.ps1       # public status evidence
powershell -ExecutionPolicy Bypass -File scripts/evidence/s1-keys.ps1         # key store evidence (self-contained)
powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-openid4vci.ps1   # wallet issuance evidence (self-contained, port 4210)
powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-status-batch.ps1 # signed batch status evidence (self-contained, port 4211)
powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-status-events.ps1 # live status channel evidence (self-contained, port 4212)
powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-portal-notifications.ps1 # portal click → wallet evidence (self-contained, ports 4213 and 5190, Chromium)
powershell -ExecutionPolicy Bypass -File scripts/evidence/s3-verification-request.ps1 # verification request evidence (self-contained, port 4214)
```

`s1-keys.ps1` needs no running backend: it creates its own throwaway folder,
database, keys, passphrase and staff password (never printed), never reads
`backend/.env`, and starts the real server itself for its eight sections.

The evidence scripts need `npm run dev` running with `DEV_SIMULATE_REDEMPTION=true`,
`ISSUER_KEY_PASSPHRASE` set, `keys:init` and `db:seed` done. Parameters:
`-BaseUrl` (default `http://localhost:<PORT>/api/v1`) and `-SeedPassword`
(default: the dev seed password). They print IDs, statuses, reasons, error
codes and (s1-status) the public status JSON and response headers only, never
tokens or passwords, and work in Windows PowerShell 5.1 and PowerShell 7.
`s1-status.ps1` calls the status endpoint without a token and makes about 10
status calls (keep `STATUS_RATE_LIMIT_MAX` at 15 or more).

**Run tests from PowerShell (or cmd), not Git Bash.** Under Git Bash, Vitest
fails in every test file (`Cannot read properties of undefined (reading
'config')`), probably because the drive path is reported as `/d/...` instead
of `D:/...`. See Sprint 1, Issue 6.

## Coding conventions

- **Strict TypeScript** with `exactOptionalPropertyTypes` and
  `noUncheckedIndexedAccess`. Relative imports end in `.js`.
- **Validation:** validate all input with zod through
  `validate({ body, query, params })`, then read it with `getValidated(res)`.
- **Errors:** throw `AppError(status, CODE, message, details?)`. The central
  handler returns `{ "error": { code, message, details?, requestId } }`. Never
  return stack traces or internal messages in production.
- **Organisations and portals (Decision 037, `docs/security/issuer-staff-authentication.md`, `docs/api/verifier-api.md`):** one `organisations` table; `can_issue` and / or
  `can_verify`; staff have `issuer_role` (`issuer_admin` | `issuer_officer`) and / or `verifier_role` (`verifier_admin` | `verifier_officer`) in their own organisation.
  - **Look an issuer up in `issuers` (a read-only view of the organisations that issue), never in `organisations`:** a verifier must not exist for wallets and issuer routes. A new column
    for issuer code goes into the view in the same migration.
  - Login requires `portal`; tokens have the audience `univault-issuer-portal` / `univault-verifier-portal`. Issuer routers get `auth.issuer` (`req.auth`), `/api/v1/verifier` gets `auth.verifier`
    (`req.verifier`), only `/auth/me` and `/auth/logout` get `auth.any` (`req.session`). Never accept the other portal's token.
  - `sessionFor()` (`auth-service.ts`) is the ONE rule of who may use a portal (active, role, capability), at login and with every request. Every refused login is the same
    `INVALID_CREDENTIALS` and counts towards the shared lockout, whatever its cause.
  - Verifier routes never take an organisation id. The profile's texts are the verifier's own claims, checked by nobody.
- **Verifier identity (Decision 039, `docs/security/verifier-identity.md`):** a holder is shown a verifier's name ONLY from metadata signed by the PLATFORM key.
  - `IDENTITY_FIELDS` (`verifier-profile.service.ts`): a change of `displayName`, `displayNameSi`, `legalName` or `website` sets `unverified` in the same transaction; only `setVerification()` (CLI) sets `verified`: never add an API for it.
    The audit has field names only (a CHECK lists them: a new field needs a migration).
  - Keys: ES256 through the key store (`verifierKeyOwner(id)`, `PLATFORM_KEY_OWNER`); only the ACTIVE key is published. A verifier's identifier comes from `verifierIdentifier()` alone; the `client_id` of requests is `verifier_attestation:` + it (`verifierClientId()`, OpenID4VP 1.0 §5.9.3).
  - Sign requests only with `signRequestObject()` (it sets client_id, aud, iat, exp and the `jwt` header = the platform's attestation). `typ`: `univault-verifier+jwt` and `verifier-attestation+jwt` (platform), `oauth-authz-req+jwt` (verifier), each required by every check.
  - Nothing of staff, contact email or registration number in public metadata.
  - **Name rule (verifier-identity.md §1.1):** `displayName`, `displayNameSi`, `legalName` must not mix alphabets (`mixesScripts()` of `@univault/claims-validation`: one script, or only Latin / Sinhala / Tamil together). The API refuses (`MIXED_SCRIPTS_MESSAGE`, the portal
    recognises it by its first words); the wallet's copy (`src/lib/scripts.ts`, a test compares) only adds a caution line. Change the rule in BOTH and in the doc.
  - Wallet: `verifyAttestedRequest()` (requests), `fetchVerifierIdentity()` (metadata) and `verifyRequestObject()` (`src/verifier/verifier-identity.ts`) are the ONLY ways; the platform is the wallet's own configuration, never the request's. `VerifierIdentityCard` takes their result; an invalid one
    shows an error, never a name. Badge = accent, unverified = expired colours. `Linking.openURL` only there (https, confirmed). It never shows the profile's free-text `purpose` (Decision 046).
- **Verification templates (Decision 040, `docs/verification/templates.md`):** what a verifier may ask for is code (`claims-validation/src/templates.ts`), never a row or a request's own list of claims.
  - Never edit a released version: append a new one (same or fewer claims; more = a new id) and a line in `RELEASED` (`templates.test.ts`). Every claim needs a reason in both languages; labels come from the schema files.
  - Queries only from `toDcqlQuery()`. Before every verification request: `assertTemplateEnabled(organisationId, templateId)`; store id and version. No row in `organisation_templates` = not enabled. Change it only through `setEnabled()` (state and history entry in one transaction).
  - Never `department`, `portrait`, `mobile_number` or `occupation` in a template (data minimisation; a test).
  - **Optional claims (Decision 047, templates.md §3.2):** `required: false`; at most 3 per template (`MAX_OPTIONAL_ATTRIBUTES`; `checkTemplate()` refuses more). `toDcqlQuery()` makes one `claim_sets` entry per combination (largest first, ids on every claim) and nothing new
    for a template without optional claims (the v1 queries are pinned byte for byte). Making a required claim optional = a new version; adding an optional claim the version before did not ask for = asking for more (a new id). The policy needs no claim-set code
    (every combination is listed: `missing_claim` / `extra_claim` cover it); hand-written claim sets would need one. Today only `kyc-verification` v2 (`nationality`); a session keeps its stored version.
  - **Purpose (Decision 046, templates.md §4.2):** every version has `holderPurpose` (en, si); requests carry ONLY `univault_purpose: { template_id, version }` (`purposeClaim()`), never a text. The wallet shows its own words (`src/verifier/purpose.ts` + `purposes.*`;
    `wallet/test/purpose.test.ts` compares them with templates.ts): a new template version needs its words in the wallet. Never a free-text purpose in a request. Display only: no new version for a wording change (changelog line).
  - `acceptedIssuers` is not in the DCQL: whoever checks a presentation enforces it. `age_over_18` may be `false`: read the value.
- **Verification sessions (Decisions 041 and 042, `docs/api/verification-sessions-api.md`):** no holder data in `verification_sessions`.
  - **Lifecycle:** `pending` → `request_retrieved` → `response_received` → `verified` | `rejected`; `request_retrieved` → `declined`; any non-final → `expired` | `cancelled`. Change a status ONLY through `verification-session-lifecycle.ts` (`TRANSITIONS`; `withSession()` /
    `transition()`: row lock, conditional UPDATE on the allowed states, `version` + 1, one `verification_session_events` row): never an UPDATE of `status` anywhere else. A refused transition is a typed result, never an exception; final states are also refused by a
    trigger. `expired` is STORED lazily by the first read or write after `expires_at` (`expireOverdue()`; no scheduler, no sweep). Reason codes: fixed (`REASON_CODE`); a wallet's error only through `walletErrorCode()` (OpenID4VP §8.5 whitelist, else `wallet_error`).
  - The addresses hold a 256-bit handle (hash stored), never the session id. The nonce is made at the fetch, only in the signed request, hash stored; at most 3 fetches, the newest nonce counts. Never log, store or show handle, nonce, state or request object; public paths are logged as
    `verificationRouteTemplate()`, and the router has its own 404 (the general one quotes the path).
  - `verifications.routes.ts` is mounted BEFORE the JSON parser. Only `POST response_uri` reads a body (form-encoded, 256 KB); never store or log the `vp_token`, disclosures, KB-JWT, claim values or `error_description`. Every refusal of a request_uri is the same 404;
    every refusal of an answer is `400 invalid_request` in OAuth format with one of two fixed texts, and changes nothing (except lazy expiry). An answer with `vp_token` → `response_received`, checked at once by `verifyPresentationForSession()` OUTSIDE the
    transaction, then `verified` / `rejected` (`reasonCode` = first failure) with its result in a second transaction; the wallet gets `200 {}` either way.
  - **Scope (Decision 045):** `verifier_admin` = every session of the organisation, `verifier_officer` = the sessions they started; EVERY staff query of a session goes through `visibleTo()` (`verification-sessions.service.ts`): lists, history, a session, status,
    result, events, cancel. Outside it = the same 404. A new staff endpoint of sessions must use it.
  - **History (`verification-history.ts`):** `GET /verifier/sessions/history` (final sessions, `completed_at DESC, id DESC`, filters, cursor = base64url `{v,c,i}` read strictly and canonically, `400 INVALID_CURSOR`) and `/:id/events`; never a claim, disclosure, nonce,
    state or request object; `createdBy.id` is the one staff id in a staff answer. Indexes: migration 0020.
  - Staff endpoints (`/verifier/sessions`, `?status=active|recent`, `/:id/status?sinceVersion` → 204, cancel): in scope, otherwise the same 404, never 403; `no-store`; never a nonce, OpenID4VP `state`, handle, address, request object, token, claim or staff id
    (tests check a deny-list of keys). The status endpoint is rate limited per staff member (`VERIFIER_STATUS_RATE_LIMIT_MAX`). Updates reach the portal by short polling (Decision 042), not push.
  - **Checking presentations (Decisions 043, 044, 056–059, `docs/verification/presentation-verification.md`, test matrix `docs/verification/verification-test-matrix.md`):** ONLY `verifyPresentationForSession()` (`presentation-verification.ts`): five checks in fixed order (`issuer_signature`, `credential_integrity`,
    `holder_binding`, `revocation_status`, `policy`) with fixed sub-checks and reason codes from `REASON_CODES` only (a new one: add it there, to the doc's table and, if the portal should word it, to the portal); accepted ONLY through `computeOutcome()` (all five
    `passed`). **Checks 1–3 ONLY through crypto-core `verifyPresentation()` (Decision 066)**, one call per presentation: never check a signature, disclosure or KB-JWT in the backend; a new cryptographic rule goes into crypto-core (same codes, `PRESENTATION_REASON_CODES` ⊂ `REASON_CODES`), the backend keeps trust (the resolver), the nonce hash, status, policy, the time limit, outcome and storage (`presentation-layering.test.ts`); issuers only through the `issuers` view, keys by `kid` (active or retired).
    **Issuer `alg` RS256 only** (Decision 056: no `crit`; the key must be `kty` RSA, and RS256 if it names an alg; HAIP ES256 = future work); **key windows** (Decision 058: a retired key only for `iat` ≤ `retired_at` + 60 s → else `issuer_key_not_active`;
    a compromised key → `issuer_key_revoked`, whatever the `iat`; no lower bound on purpose); **disclosures** only through crypto-core `processDisclosures()` (Decision 059: nested and array elements, each referenced once, salt ≥ `MIN_SALT_LENGTH` 16, `_sd_alg` absent or sha-256,
    `NEVER_DISCLOSED_CLAIMS` iss / nbf / exp / cnf / vct / vct#integrity / status); the policy reads the processed claims (a disclosure counts for its top-level claim). **Status freshness and evidence** (Decisions 057, 060, 061, presentation-verification.md §3.4, `docs/security/verification-status.md`): `lookupStatus()` returns `{ status, source, checkedAt, statusUpdatedAt? }`, raced against `STATUS_LOOKUP_TIMEOUT_MS` (2 s); only `valid` AND at most the limit old passes, from EVERY source (`live` too): limit = `effectiveStatusMaxAge(STATUS_MAX_AGE_SECONDS 300, template)` (a template's `maxStatusAgeSeconds` may only be lower; `checkTemplate()` refuses more; KYC 60 s); older → `status_stale` (sub-check `status_fresh`); `checkedAt` > 60 s in the future, an error, a timeout or an answer with no known status / source / time → `status_unavailable`; no record → `credential_status_unknown`. **No soft-fail mode** (never add a flag or fallback). `verifyPresentationForSession()` returns `status` (StatusEvidence: result, source, checkedAt, ageSeconds, maxAgeSeconds), stored by `recordResult()` (migration 0023) and returned ONLY by the result endpoint; never store the credential id or `statusUpdatedAt` (linking values). `CLOCK_SKEW_SECONDS` 60 everywhere. **39 reason codes** (`holder_key_deactivated`, Decision 086: the backend appends sub-check `holder_key_active` to holder_binding, asked only when the status is not revoked / superseded, so a verifier of a revoked credential sees `credential_revoked`, never "device lost"); every attack or edge case belongs in `presentation-negative-matrix.test.ts`; a NAMED threat scenario (`SEC-…`, security-test-plan.md) gets a test on each layer it names, whose name STARTS with the id (L1 `crypto-core/test/security-presentation.test.ts`, L2 `backend/test/security-presentation-engine.test.ts`, L3 `…-http.test.ts`; attacks only from `crypto-core/test/security-mutations.ts`), a row in `SCENARIOS` of `s3-security-report.mjs` and in verification-test-matrix.md §11, then a regenerated report (check, sub-check, reason AND
    the other four statuses), cross-checks with `@meeco/sd-jwt` in `presentation-interop.test.ts` (report a disagreement, never bend the test). 1 or 2 failed → `policy` not_checked; any exception fails its check (`internal_error`, never its
    message); a failed status lookup is `status_unavailable`. The nonce is a hash: pass the KB-JWT's own nonce as expected only when its hash matches. The status lookup is internal (`credentialStatus.lookupForVerification()`): never a request, record or log an issuer
    could see. Over-disclosure fails (`extra_claim`). Lookups are injected (`PresentationDeps`; tests may pass `presentationDeps`).
  - **Results (migration 0019):** write ONLY through `recordResult()` (in the transaction that ends the session); checks stored as ids, statuses and codes (`storedChecks()`; a CHECK refuses more); claims ONLY for an accepted result, only the template's, until
    `VERIFICATION_RESULT_RETENTION_HOURS` (24); purge with `purgeExpiredDisclosures()` on every result read, at start-up in `server.ts` and every `VERIFICATION_PURGE_INTERVAL_MINUTES` (60) by `startDisclosurePurge()` (Decision 054; stopped before the database closes). `GET /verifier/sessions/:id/result`: own organisation (404), `409 VERIFICATION_RESULT_NOT_AVAILABLE` without a result,
    every view audited with claim NAMES only. Never log a claim, token, KB-JWT or nonce (tests capture the logs).
  - **Disclosures encrypted at rest (Decision 050, `docs/security/verification-data-encryption.md`):** `verification_disclosures.ciphertext` only through `disclosure-cipher.ts` (`sealClaims()` / `openClaims()`: AES-256-GCM, random 96-bit IV, AAD = session id, `v1.kid.iv.ct`).
    Seal BEFORE the transaction (`sealDisclosures()`, never throws: no key → result without claims + warning). Decrypt ONLY in `verification-results.service.ts` `get()` for the result endpoint, never in lists, history, status or events. A failure → `disclosedClaims: null`,
    `disclosuresUnavailable: true`, view audit `disclosures = 'unavailable'`, a warning with ids. The key: key store data key `verification` (`getDataKey()`; file `data-verification.key.json` under the passphrase, or the bundle); made by `keys:init` or on first use outside
    production; production refuses to start without it. Never in `.env`, a log, an answer or git (`check:secrets` refuses `data-*.key.json`, also `.next` / `.<kid>.retired` files). **Rotation (Decision 055):** `npm run keys:rotate-data-key` only (`data-key-rotation.ts`:
    key store `beginDataKeyRotation()` / `finishDataKeyRotation()`, batches with conditional updates, retired key file kept); a stored value is opened with the key of ITS kid (`findDataKey(name, kid)`, the result service's `dataKeyByKid`).
  - **Answer limits (Decision 053, presentation-verification.md §2.1–§2.2):** `vp_token` 200 000 characters, 5 queries, 10 presentations, 64 disclosures, JSON depth 16 → `malformed_presentation` before any signature; `verifyPresentationForSession()` 5 s → `internal_error`
    (fail closed). No new reason code. The session id is a label, not a secret (Decision 051); 3 fetches with the newest nonce = accepted denial of service (Decision 052).
  - Portal: `qrContent` only in the page's state (`createSession()` is not cached), so only `/verify` shows the QR code; `/sessions/:id` says it can't be shown again. Clock helpers only from portal-core (`timed()`, `useNow()`); countdowns on the
    server's clock (`serverTime` of the status and the list).
  - **Portal live screen (Decision 042, verifier-portal.md §6):** the state ONLY from the status and list endpoints (`state`, `version`), never `GET /verifier/sessions/:id`. Poll ONLY through `useVerificationSessionStatus()` (2 s with `sinceVersion`, stop when final,
    pause when hidden, no overlap, abort on unmount, backoff 2 → 4 → 8 → 15 s, 401 = the client's sign-out, 404 / 400 = not found); lists through `useActiveVerificationSessions()` (5 s while visible). A state's colours, icon, step and words only from
    `session-states.ts` / `StateBadge` (status colours for badges and final panels only, via `STATUS_SET_CLASSES`). One polite live region for state changes; focus to the result heading on a final state; the countdown speaks only at one minute and at the end.
    Confirmations in `ConfirmDialog`, never `window.confirm`. Reason words ONLY from `reasonText()` (`src/verify/reason-texts.ts`; unknown codes: generic): a new backend code fails `test/reason-texts.test.ts` until it has en + si words.
  - **Portal result page (verifier-portal.md §6.6):** `/sessions/:id/result` from View result (verified / rejected); Back = `state.from`; What failed first, five checks with sub-checks, shared details with "Not shared (optional)"; Accepted only via `isAccepted()`
    (outcome AND five passed checks); claims only in its query (`gcTime: 0`), never in storage, URL or console.
  - **Activity check (Decision 088, verifier-portal.md §6.6.1):** the anomaly is read ONLY by `src/anomaly/activity-check.ts` (`activityCheckOf()`, any shape; malformed = unavailable) and shown ONLY by `src/anomaly/ActivityCheck.tsx`, after the checks, never in or above the
    banner; never read by the outcome, checks or details (property test). Unusual = amber (expired colours), never red; score `formatScore()` (two decimals + threshold, never "%"). Reason words ONLY through `anomaly-reason-texts.ts`: holder-related fields
    (`credential_*` counts, `network_hint_sessions_1h`, `device_*`) = ONE generic sentence, never a number; a new request field or feature needs words in both languages (test). The history API carries the label, score and threshold (`anomalyLabel`, `anomalyScore`, `anomalyThreshold`, `?anomaly=`, `?sort=anomaly_score`; Decision 089), never the model, reasons or Not Scored reason.
  - **Flagged activity (Decision 089, verifier-portal.md §6.7, verifier-api.md §6b, integration.md §11):** ONLY `flagged-events.ts`: an event is flagged when its LATEST `anomaly_scored` row (highest `chain_seq` per `scored_event_id`, same org chain) is suspicious; background
    scores included. Scope: admin = the organisation (also events without a session), officer = events of sessions THEY started; outside = the same 404 (`FLAGGED_EVENT_NOT_FOUND`). Never a network hint, credential activity count, staff id, hash or chain position in an answer (tested).
    Reviews: `POST /verifier/flagged-events/:eventId/review` `{ decision, category }` (strict; `REVIEW_CATEGORIES` per decision, the same pairs as the CHECK of migration 0030), append-only, the latest (highest id) counts, earlier ones kept; an info log line with ids and codes. No free text, never. The export
    has `review_decision` / `review_category` (labels only). Portal: `src/pages/FlaggedPage.tsx` + `src/api/flagged.ts` (filters in the URL); review states in NEUTRAL styles (amber only for Suspicious); the menu count through `useFlaggedBadge()` → portal-core `useSidebarBadges` → portal-ui `SidebarItem.badge`.
  - **Portal history (verifier-portal.md §6.5):** filters ONLY in the URL query (`filtersFrom()` / `filtersToParams()`; day bounds sent with the offset by `dayBound()`); pages by Load more (`useInfiniteQuery`, `nextCursor`); the scope is the backend's (never filter by role in
    the portal; only hide the Started by column and filter for officers). No claim in history; its data never in localStorage / sessionStorage. Result words and colours only through `ResultBadge` (`STATE_PRESENTATION`); the Activity column and filter (`activity` in the URL) through `ActivityBadge`.
  - **Wallet (mobile-wallet.md §30):** links only through `parseRequestLink()`, requests only through `loadVerificationRequest()`; it contacts its own platform only; a query it does not support is refused as a whole (never shown in part). The request (nonce, state, addresses) lives ONLY in
    `pending-request.ts`: never in route params, storage, the vault, logs or on screen; cleared on lock, on leaving, by Decline. Decline = `declineRequest()`: forget at once, then `sendDecline()` (`error=access_denied` + `state`, form-encoded, to the attested response_uri) in the background; never blocks leaving. Matching = `useVaultMatches()`
    (names of claims only). Time left from the fetch, never from the phone's clock; expired `REQUEST_EXPIRY_MARGIN_MS` (5 s) early, and then NOTHING is sent (Decline only forgets). Back / another tab / lock without a choice send nothing.
    Review screen order (mobile-wallet.md §30.1): identity card → purpose → type and claim names → credentials → Continue / Decline. Before consent only two GETs (request_uri, platform keys), one once the keys are cached: `verification-request-ui.test.tsx` asserts it.
    Platform keys: in-memory cache in `verifier-identity.ts` (`PLATFORM_KEYS_TTL_MS` 1 h, one refresh on an unknown kid, failures not cached); `test/setup.ts` clears it before each test (`clearPlatformKeysCache()`).
  - **Sharing (mobile-wallet.md §31):** consent on the request's own route (a route change forgets the request), values only through `useVaultRecord()`; Share ONLY after `authenticateForShare()` (§31.2); then ONLY `sharePendingRequest(proof, …)` (takes the request out of memory at
    once) → `claimsToShare()` (every required claim + ONLY the optional ones the holder turned on, checked with `isClaimSet()` before signing, else `mismatch` and nothing sent; disclosures only, never one more) → `buildPresentation()` (ONE call of crypto-core `createPresentation()`, Decision 065: `aud` = whole `client_id`, the request's nonce, signer = `keys.keyBindingSigner(kid, proof)` = the credential's own key's
    public JWK + `signKeyBinding()` with the AuthProof) → `sendPresentation()` (form-encoded `vp_token` = `{ <query id>: [presentation] }` and `state`; one more try ONLY when no answer came, never after an answer). Outcomes `accepted` | `rejected` | `shared` | `refused` | `not-sent` | `unknown`: say "nothing was
    shared" only when it certainly was not sent. **The verifier's outcome (Decision 049):** the backend's 200 answer to a `vp_token` is built ONLY by `responseBody()` (`verifications.routes.ts`) from the session state: `{ univault_outcome: 'accepted' | 'rejected' }`, `{}` for a decline; NEVER add a reason code, check name or detail to it (forgery oracle; a test greps the body for every code). The wallet reads it ONLY through `holderOutcomeOf()` (exact strings, else `shared` = delivered, outcome unknown). History: ONLY `vault.recordActivity()` (Decision 090, mobile-wallet.md §31.4, docs/security/wallet-history.md); never log or store the presentation, KB-JWT, nonce or values.
  - **Verification history (Decision 090):** an entry v2 (`src/history/entry.ts`) holds kind, outcome, not-sent reason, a verifier SNAPSHOT, template id / version, credential type and issuer, shared and withheld optional claim NAMES; never a value,
    token, nonce, key, request or presentation. `vault.recordActivity()` is THE writer: it refuses (TypeError) any member outside the allow-list or a value matching the deny-list (`deniedPattern()`), and `parseIndex()` applies the same rule. A new member = the
    validator, `entryOf`, the tests and the doc. Attempts are recorded ONLY in `pending-request.ts` (`noteShareStarted` / `noteShareStopped` / `declineRequest` / `clearPendingRequest(cause)` / `sharePendingRequest`): leaving without Share or Decline records nothing.
    Locked vault → the entry is deferred in memory and written by `vault.onUnlocked()` (VaultLockBridge). v1 `shares` migrate on read and are never written again. Retention (`3m` | `6m` | `12m` default | `forever`) in the index; purge on unlock, on add and on change.
    Delete and Clear all only through in-app `ConfirmDialog`s (Settings → History, `ROUTES.historySettings`).
  - **Live data on open screens (sprint-3.md Issue 6):** NEVER use a non-null assertion (`!`) or `find(...)!` on data that can change while a screen is open (vault matches and statuses from the live channel, expiry, deletions). Derive the selection from the current data (consent: `matchFor()`, `null` = choose again with "no longer valid") and render a dependent component only with a value. `sharePendingRequest()` re-checks the chosen credentials' status (`USABLE_STATUSES`) right before signing and returns `{ gone }` (nothing sent, request put back); the request flow has its own `ErrorBoundary` fallback ("nothing was shared").
  - **Optional claims in the wallet (Decision 047, mobile-wallet.md §31.1):** `readDcql()` accepts only claim sets that are every combination of the optional claims (else `dcql-claim-sets-unsupported`); matching = every REQUIRED claim. On the consent optional claims are
    OFF by default (`Toggle`, value shown only when on; "Not in your credential" disabled) and reset when another credential is chosen; required ones show a lock. Never pre-select an optional claim; toggling sends nothing.
  - **Authorising every share (Decision 048, wallet-authentication.md §12, holder-keys.md §12):** EVERY Share calls `authenticateForShare(request, { details })` (`src/security/share-auth.ts`: `authenticate()` with "Share N details with <verifier>", biometric first, PIN
    otherwise; no cache, the app unlock never counts; no proof once the request ended). It mints an `AuthProof` (`src/security/auth-proof.ts`: request nonce, 30 s, one signature per query; private constructor + registry of minted proofs); ONLY `share-auth.ts`
    imports `mintAuthProof` (a test reads every file). `sharePendingRequest()` checks it before anything and ends it in `finally`. `keys.signKeyBinding(kid, data, proof)` is THE signer of key-binding JWTs (proof checked before the key is read), reached by crypto-core only through `keys.keyBindingSigner(kid, proof)`; `sign()` / `signJwt()`
    refuse `typ` kb+jwt (`AUTH_REQUIRED`): never sign a KB-JWT another way. Failures stay on the consent with a reason (cancelled, locked-out, expired, no-pin), nothing built or sent. Holder keys are NOT encrypted per share (Level 2 blocked: the live channel signs
    with them unattended, Decision 034); never call it "cryptographically enforced".
  - **Verification events (Decisions 062–064, `docs/analytics/verification-events.md`, `docs/security/verification-events.md`):** write ONLY through `recordEvent()` (`verification-events.ts`), which builds the row from the `EventInput` allow-list field by
    field (never spread an object into it). Session events come from the lifecycle module in the SAME transaction as the change (`recordSessionEvent()`; `expireOverdue(tx, …)`, `apply()`, `recordCreated()`); refusals (`submission_refused`, six codes) and over-limit fetches in their
    own transaction AFTER the answer is decided, through the service's `recordRefusal()` / `onEventFailure` (never throws, never changes the answer); `rate_limited` once per window (`req.rateLimit.used === limit + 1`). **Never** in an event: claims or claim names, disclosures,
    `vp_token`, KB-JWT, nonce, `state`, handle, credential id, holder key / thumbprint, IP address, User-Agent, staff ids or free text; `credential_type` only after the issuer signature passed and only if it matches the `urn:` pattern. Timings (`handling_ms`, `request_object_ms`, migration 0025) are durations only and in the hash from schema version 2. A new field = a new migration (CHECK),
    the allow-list, a new `EVENT_SCHEMA_VERSION` (now 5), and `COLUMNS` in `verification-events.test.ts` (the deny-list scan of every row and of a full export). Device ONLY from the wallet's `UniVault-Wallet: <android|ios>/<x.y.z>` (`parseDeviceHint()`; else `unknown`); network ONLY as
    `createNetworkHinter()` (HMAC of the /24 or /48 with a daily key from the key store data key `network-hint`). Chains: `org:<id>` or `platform`, head row locked `FOR UPDATE`; `npm run analytics:verify-chain`. Retention `VERIFICATION_EVENT_RETENTION_DAYS` (180) through
    the existing purge scheduler (checkpoint per chain). `GET /verifier/events`: `verifier_admin` only, own organisation, no network hint, hashes or chain position. Exports pseudonymised per export unless `--keep-org-ids`; output only under `backend/analytics-out/`
    (git-ignored). Synthetic data (`generateSynthetic()`) never goes into the table. Wallet: `walletHeader()` (`src/config/app-info.ts`) ONLY on the request_uri fetch, the decline and the presentation POST (`test/wallet-header.test.ts`); backend tests that mock
    `app-info` must provide `walletHeader`.
  - **Schema version 3 (migration 0026, Decisions 071, 072, `docs/security/credential-activity.md`):** `credential_verifications_1h` / `credential_distinct_verifiers_1h` come ONLY from `createCredentialActivity().record()` (in a savepoint of the final transaction; any failure → null, never
    fails the verification) for an IDENTIFIED presentation (`PresentationVerification.credentialRef` = `<issuerId>|<jti>`, a NON-ENUMERABLE in-memory property: never copy, spread, store or log it). `credential_activity` rows (HMAC with the HKDF day key of the data key
    `credential-activity`) are NEVER exported, returned by an API or copied into an event; purged after 24 h (lazily, start-up, scheduler). The counts are NOT in `GET /verifier/events`. `device_unrecognised` = header missing, platform unknown or
    version not in `backend/config/wallet-releases.json` (`isDeviceUnrecognised()`); never a device identity (fingerprint, installation id: tracking).
  - **Schema version 4 (migration 0027, Decision 075):** `org_distinct_credentials_1h` (COUNT DISTINCT of the organisation's `credential_activity` hashes in the last hour; only the count leaves the table; an approximation of distinct holders, never holder identity)
    and `org_seconds_since_last_session` (null for the organisation's first session) come ONLY from `orgContextOf()` inside `recordEvent()`, after the chain head lock; never passed in. Not in `GET /verifier/events`.
  - **Schema version 5 (migration 0028, Decisions 082-084, `docs/ai/integration.md`):** anomaly scoring. ADVISORY ONLY: the outcome, reason, checks, claims and `univault_outcome` are computed BEFORE the score; never read a score in that code.
    `verified` / `rejected` are scored SYNCHRONOUSLY in the final transaction after the transition (`anomalyScoring.scoreInTransaction(tx, result.event)` → `recordResult(..., anomaly)`); `session_created` / `submission_refused` in the BACKGROUND
    (`enqueue(event.id)` AFTER the commit; 4 at a time, 1000 waiting, oldest dropped as `queue_full`). A score is a NEW `anomaly_scored` event (`scored_event_id`, same chain), never an update. Requests ONLY from `buildScoreRequest()` (`ai-features.ts`);
    the AI only through `createAiClient()` (`ai-client.ts`: never logs the token, request or answer). Not Scored reasons are fixed (`ANOMALY_NOT_SCORED_REASONS`, CHECK in 0028): a new one = a migration. `anomaly_scored` is a STORED type (`STORED_EVENT_TYPES`),
    never a contract `event_type`, never counted in a feature, not in `GET /verifier/events`. The full anomaly (model, reasons) only in `GET /verifier/sessions/:id/result` (`anomaly`), the flagged-events API and the export; history has label, score and threshold only (Decision 089); never in status or `GET /verifier/events` (tested).
    **Feature parity (Decision 084):** a change of a context feature definition changes `ai-service/pipeline/features_context.py` AND `ai-features.ts` together, then `npm run ai:golden` (deliberate; review the diff) and both parity tests
    (`backend/test/ai-features-parity.test.ts`, `ai-service/tests/test_pipeline_golden.py`).
  - **NFR-07 timing (Decision 067, `docs/testing/performance/nfr-07-measurement-plan.md`):** durations only, never claims, nonces, `state`, addresses, tokens or ids. Backend: `requestObjectMs` / `handlingMs` (`performance.now()`) go into the event of the transition; `Server-Timing: request|handling;dur=X.X` on the two wallet answers
    only when `VERIFICATION_SERVER_TIMING` (default on outside production, off in production: a timing could hint at a failed check, Decision 049). Wallet: ONLY `src/perf/perf-log.ts` (inline `!__DEV__` gate in every function; marks in `pending-request.ts` and the request screen; Diagnostics → Performance log, export by the share sheet).
    Portal: `src/verify/perf-log.ts` behind `import.meta.env.DEV` (memory only, Copy timings button). Benchmark output only under `perf-results/` (git-ignored); never disable a rate limit for it (`perf:e2e` paces itself).
  - Next task: see sprint-3.md (Sprint 3 remaining work). The wallet shares (§31); `scripts/evidence/s3-present.mjs` acts as a wallet for evidence without a phone.
- **AI service (Decisions 068-081, `docs/ai/ai-service-design.md`, `docs/security/ai-service.md`, dataset `docs/ai/dataset-v1.md`, features `docs/ai/features-v1.md`, model `docs/ai/model-iforest-v1.md`):** contract **1.2** (the service accepts `"1.0"`, `"1.1"` and `"1.2"`; a field of a minor version is required in that version and later and refused in older ones:
  `VERSION_FIELDS` in `app/schemas.py`, `allOf`/`if` in the schema; the response echoes the request's version). A STATELESS Python scorer; the BACKEND computes every feature (it never reads the database), the
  service validates and scores. **The JSON Schemas in `docs/api/ai-service/` are THE contract** (`contract_version` in every request and response; additive = minor, breaking = major; never rename `score` / `is_anomaly`):
  change a schema first, then `docs/api/ai-service/examples/` (`<schema>.<valid|invalid>.<case>.json`, one defect per invalid file; a new invalid request example needs its path in `INVALID_PATHS`, `tests/test_score_api.py`), then `app/schemas.py`
  (strict, `extra="forbid"`), then the contract README; `tests/test_contract_parity.py` and `backend/test/ai-service-contract.test.ts` fail until they agree, and the backend test fails when `REASON_CODES`, `SUBMISSION_REFUSALS`,
  `WALLET_ERROR_CODES`, the event types or outcomes change without the schema. **Advisory only:** a score never overrides a cryptographic outcome and never rejects a valid presentation (it flags for review); service down / slow
  (~300 ms) → the verification completes on the cryptographic result, Not Scored with its reason (Decision 082). **Security:** 127.0.0.1 only (config refuses another host), `X-UniVault-Service-Token` = `AI_SERVICE_TOKEN`
  (same value in `ai-service/.env` and `backend/.env`, 32-256 chars, `hmac.compare_digest`, checked first), 16 KB, JSON only, no CORS. **Privacy:** features are codes, counts and times only (never claims, names, ids, nonces,
  network hints, IPs, tokens); NEVER log a request body, header, token or query (request id, method, route template, status, duration only; unexpected errors by class name). Python: pinned requirements, ruff, mypy strict, LF.
  **Dataset pipeline (Decisions 073, 074):** THE only source of synthetic data (the Node generator is superseded, keep it working); reads the export FILE only, never the database; deterministic (same config + export = same bytes, `manifest.json` SHA-256s);
  context features point in time (the event and its past, never a later event; `validate.point_in_time_check()` recomputes a sample); the dataset drops session ids, hints, hashes and ids (orgs `org_NNN`), a PII deny-list scan of every CSV and any validation
  error fail the run before anything is written; splits by whole episode / session in time order, train normal-only unless `train_contamination`. A new parameter goes into `pipeline/config/dataset-v1.yaml` (a changed dataset = a new version).
  pandas / pyyaml / matplotlib only offline (`pipeline/`, `features/build.py`, `features/report.py`; `requirements-pipeline.txt`), never in `app/`; numpy is a runtime dependency (Decision 076).
  **Feature set v1 (Decision 076, `docs/ai/features-v1.md`):** ONE `FeatureTransformer` (`features/transformer.py`) builds the training matrices AND the `/score` vector (`serving.request_features()`), from ONE JSON params file
  (`AI_SERVICE_FEATURE_PARAMS`, default `data/features-v1/transformer-params.json`; never pickle). Fit on TRAIN only (medians, caps p99.5 ≥ 1, categories); a field an older request lacks is `ABSENT` (missing: median + flag), never a null.
  A feature change (list, order, meaning) = a new feature set version; `test_features_serving.py` proves a dataset row and its request give identical vectors. A new contract field the model needs goes into dataset vN + the registry together.
  **Model iforest-v1 (Decisions 077-080, `docs/ai/model-iforest-v1.md`):** trained on NORMAL rows only; training and tuning NEVER read the test split (`model/data.py` guard + a test that records every opened file); score = the paper's s(x)
  = `-score_samples` in [0, 1], 4 decimals, ONE function (`model/core.py`) for training and /score; threshold = the lowest score with FPR <= 0.01 on validation (manifest; `AI_SERVICE_ANOMALY_THRESHOLD` = baseline-0 only); contamination
  only moves sklearn's offset_ (never call predict()). joblib = pickle = code: load ONLY via `model.loader.load_model()` (inside `ai-service/models/`, SHA-256 = manifest BEFORE joblib.load, sklearn major, feature names, transformer params hash);
  a configured model that fails = no start; no model = baseline-0 + WARNING. A retrained model = a new `model_version` + its folder; reasons are approximate (robust z, request field names). scikit-learn and joblib are runtime dependencies.
  **Evaluation (Decision 081, `docs/ai/evaluation.md`):** the test split of dataset v2 / feature set v1 is SPENT (evaluated once, 13 Dec): never tune, refit or change a threshold because of it; iforest-v2 needs a new dataset version with its own test split.
  Primary metric = FPR at the manifest threshold (Wilson CI). `evaluation/` never fits (a test patches `IsolationForest.fit`; a static scan); the stress set (`data/stress-v1/`) is never used for training or tuning. The notebook only calls `evaluation/*`.
- **Organisation isolation (critical):** the organisation comes from `req.auth` / `req.verifier`
  (`requireAuth`), **never from the request body**.
  - Another issuer's record must look like `404`, not `403`.
  - Routes with `:issuerId` use `requireOwnIssuer`.
- **Roles:**
  - **Officer (`issuer_officer`):** holders, issue, reissue, offers.
  - **Admin (`issuer_admin`):** everything officers can do, plus revoke, key management and
    the staff list. The issuer portal maps the two to `officer` / `admin` (`issuerRoleSchema`).
  - **Verifier portal:** `verifier_officer` reads the profile; `verifier_admin` also changes it, enables templates and lists staff.
- **Private keys (Decision 014): only `src/keys/key-store.ts` touches private
  keys.** It alone reads key files, `ISSUER_KEYS_BUNDLE` and
  `ISSUER_KEY_PASSPHRASE`; everything else calls `getSigningKey(issuerId)`,
  `createKeyPair()`, `reload()`, `status()`, `writeBundle()`, `getDataKey(name)`, `ensureDataKey(name)`, `findDataKey(name, kid)`, `beginDataKeyRotation(name)` or `finishDataKeyRotation(name)` (data keys, Decisions 050 and 055). Never load,
  decrypt, log, serialise or return a private key anywhere else; routes never
  touch keys (a test in `key-store.test.ts` enforces this). Throw/let through
  `KeyStoreError` (code + issuer id + kid only); the error handler answers
  `503 ISSUER_KEY_UNAVAILABLE`.
- **Frontend (portals, Decisions 015, 016 and 038):**
  - **Sign-in, session, guards, API client, layout, status pages and dates come from portal-core**, for both portals: never copy or re-write them in a portal. A portal's own values are in its
    `src/portal.ts` (`PORTAL`, `useAuth`). Libraries with a context are peer dependencies at exactly the portals' versions, deduped by `PORTAL_DEDUPE`: upgrade them in portal-core and both portals together.
    A session of the other portal (`portal` of `/auth/me`) ends like an expired one.
  - **Texts:** shared ones in `portal-core/src/i18n/locales`, a portal's own in its `src/i18n/locales` (import-free: the wallet's tests and the review scripts read them); use the merged `en` / `si` of `src/i18n/index.ts` (ONE namespace, Decision 094, docs/i18n/portal-i18n.md).
  - **No literal UI text in the portals (Decision 094):** `univault/no-literal-ui-string` (the wallet's rule) runs on every `.tsx` of the four portal packages and the portals' own `.ts`; an exception only with an inline
    `eslint-disable-next-line univault/no-literal-ui-string -- <why>` (two today). Starting language: saved choice → browser `si*` → English; a portal with `PortalConfig.languagePreference` (issuer: on, verifier: off) applies the staff
    profile's `preferredLanguage` once per session at sign-in and saves a change (`PATCH /auth/me`); sign-in never writes it by itself. Pseudo-locale `en-XA` and missing-key warnings only through an INLINE `import.meta.env.DEV` in `main.tsx`.
    Claim labels: `holders.fields.*`, else the schema's `x-univault.display` (dev warning). Free-text claims: the name rule over the schema's `x-univault.scriptCheckedFields` (`scriptIssues()`, portal AND backend); IDs, codes, e-mails stay ASCII.
  - **Staff token: memory + sessionStorage only, NEVER localStorage** (nor any
    other secret). localStorage holds only the language preference
    (`univault.language`). A test spies on `localStorage.setItem`.
  - **Offer codes (Decision 021): the create-offer response (QR text with the one-time
    pre-authorised code) lives ONLY in the offer page's React state.** Never in the URL,
    sessionStorage, localStorage, a TanStack Query/mutation cache (`createOffer()` is called
    directly, not via useQuery/useMutation) or the console. Never fetch or re-show it: opened
    without it while an offer is active, show "can't be shown again" + Generate. Offer status
    queries use `gcTime: 0` and are removed on unmount. The developer panel (decoded
    `credential_offer`) is gated by an INLINE `!import.meta.env.PROD` so the build drops it
    (`scripts/check-production-bundle.mjs`). `issuer-portal/test/offer.test.tsx` spies on
    storage and console.
  - **All UI strings go through `t()`** (react-i18next), including ARIA labels.
    Add every key to BOTH `src/i18n/locales/en.ts` and `si.ts` (typed; a test
    checks key parity, Sinhala script and placeholders). New Sinhala text needs
    native-speaker review.
  - **portal-ui stays app-agnostic:** no routes, API calls or text strings;
    labels and icons are passed in.
  - **Roles:** add a protected page to `src/routes/app-routes.tsx` only; the
    router guard (`RequireRole`) and the sidebar both read it. UI guards are
    convenience: the backend enforces roles.
  - **API calls** go through the `ApiClient` from `useAuth().api` (Bearer
    token, `ApiError`, session-ending 401s → sign-out with returnTo). Server
    data uses TanStack Query; the cache is cleared on sign-out.
  - **returnTo:** only via `safeReturnTo()` (internal paths only).
  - **Times** are shown in Asia/Colombo (portal-core `lib/format.ts`).
  - **Pages use portal-core's `PageHeader`** (portal-ui's, plus the browser tab title); other pages call `usePageTitle()`. No sprint wording, and no placeholder pages in the issuer portal (tests); the verifier portal's say "Coming soon".
    Dates, relative times and lists only through portal-core's `lib/format.ts`: Chromium has no Sinhala data, so Sinhala has its own words there. A key's or an account's state is not a credential status: no
    status colours. Never ask the API for key material (`GET /issuers/:id/signing-keys` has none).
  - **Waits in portal tests:** no own timeouts for findBy; `asyncUtilTimeout` is set once in `test/setup.ts`.
  - **No inline scripts or styles, no CDN, no CSS-in-JS:** the production CSP
    is `script-src 'self'; style-src 'self'` (portal-core `src/vite/csp.ts`). `VITE_*` variables are
    public: never put a secret in one.
  - **Lint:** react-hooks 7 (React Compiler rules: no refs read during render),
    jsx-a11y and react-refresh (portal apps only) are on for the portal packages.
- **Lost-phone recovery request (Decision 091, `docs/security/device-recovery.md` §10, `docs/api/recovery-requests-api.md`):** no holder accounts; the request is a public key, a code and times.
  - Backend: requests only through `recovery-requests.service.ts`; create takes only the request's PUBLIC key (one key, one request); poll and cancel carry a DPoP-style proof by that REQUEST key (`typ` dpop+jwt, ES256, `htm`, `htu` = `PUBLIC_BASE_URL` + the path, `iat`, `jti` single use in `issuance_dpop_proofs`), checked before any write; another key = the same 404. The code is public but never logged (ids only; staff see its last four characters);
    offers only sealed (data key `recovery-mailbox`) and opened ONLY for the poll of their request; deleted when the request closes. A case links a code at open; offers are attached in the approval / refresh transaction. Audit = `recovery_request_events` (types, ids, counts).
  - Wallet: holder key purpose `recovery` (the request key; deleted when the request ends: restored, cancelled, expired); the record in the vault index `recovery`; offers ONLY in memory (dropped on lock, `dropRecoveryOffers()` in `PendingOfferLock`); no background loop (checks on open, unlock, pull-to-refresh; backoff 30 s doubling to 15 min); restore ONLY through `redeemOffer()` (the normal issuance path, verification before saving) after ONE `authenticate()`; history kind `recovery`. Never log or show the request key, a proof or an offer.
  - Portal: the code is checked with `readRecoveryCode()`, the reference with `recoveryReferenceProblem()` (both `@univault/claims-validation`, shared with the backend); offers of an approval live only in the case page's state (as offer codes, Decision 021).
- **Recovery reissuance workflow (Decision 093, `docs/security/device-recovery.md` §11, `docs/api/recovery-cases-api.md`, issuer-portal.md §15):**
  - Approval REVOKES the old credential (`device_lost`) at once; it stays `revoked`, never `superseded`. The supersession link is the replacement's `replaces_credential_id` (stored at approval), reported as `replacedBy` only once the replacement is collected. `keyFingerprint` = first 8 characters of the NEW key's RFC 7638 thumbprint; never return the full thumbprint.
  - No device view, ever: a case is a set of credentials; the portal pre-selects the holder's recoverable credentials and shows the verbatim note that UniVault cannot show which phone held a credential. Never add a device identifier.
  - Holder data in case answers: name, reference, record type and the ID number's LAST FOUR characters, cut in SQL (`right(…, 4)`); never the full number.
  - Corrections only through `approve(…, { corrections })` → `recoverWithin(tx, …, corrections)` (schema fields only; never derived claims or the reference; merged claims validated for the credential AND the holder record; refusal = 422 `CORRECTION_INVALID`, the whole approval rolls back); applied to the replacement and the holder record; audited with NAMES only (`details_corrected.changed_fields`, `holder_change_events`). The claims endpoint is admin-only, case opened, `no-store`; the portal keeps the claims in page state (never a query cache).
  - The export (admin) never has a claim, name, reference, ID number, identity check reference, code or offer; a new column must keep that (the test searches the file).
- **Wallet (Expo, Decision 022; docs/frontend/mobile-wallet.md):**
  - **Expo Go compatible modules only** until the development build (push notifications or
    OS-level offer links). Add Expo packages with `npx expo install`, pin exactly, keep
    `npm run doctor` at 20/20. Never commit `android/` or `ios/` (generated by prebuild).
  - **crypto-core: universal entry only** (`@univault/crypto-core`); Metro refuses `/node`.
    `index.ts` imports `src/lib/crypto-setup` before anything else (getRandomValues polyfill,
    TextEncoder/TextDecoder/BigInt checks). No `crypto.subtle`, no `Buffer` in app code.
  - **Design tokens:** only from `@univault/portal-ui/tokens`, mapped to the SOURCE file
    `portal-ui/src/tokens.ts` by Metro, tsconfig `paths` and Jest (`app.config.ts` imports it as
    `../portal-ui/src/tokens.ts`), so portal-ui never needs building first; portal-ui is NOT an npm
    dependency of the wallet: a `file:` link fails expo-doctor's duplicate React check). No hex
    colours or copied sizes in `src/` / `app/` (a test and `react-native/no-color-literals`
    enforce it). Change a value in `portal-ui/src/tokens.ts`: the wallet follows at once; rebuild
    portal-ui to regenerate `theme.css` for the portals. Keep tokens.ts import-free and plain
    (Expo's config loader and Node type stripping load it directly). A portal's Tailwind `@source` of portal-ui/src must
    exclude `tokens.ts` and `theme-css.ts` (`@source not`), or words in them become utilities.
    The wallet uses the token sets directly (`theme.colors.brand`, `theme.colors.textMuted`; dark
    values for the same names); theme.css emits the light set only (portals are light-only). The
    portal CSS changes whenever a token does: `portal-ui/test/tokens.test.ts` checks theme.css
    equals what tokens.ts generates (this replaced the old "byte-identical CSS" check).
  - **Routes:** every path comes from `src/navigation/routes.ts` (`ROUTES.*`); never write a path
    string in a screen. A new route file goes into `ROUTE_FILES` (`test/routes.test.tsx` compares
    it with `app/`). Expo Router typed routes stay off (generated into git-ignored `.expo/types`).
    Each tab folder has a Stack (`TabStack`, `unstable_settings.anchor = 'index'`; not
    `initialRouteName`, deprecated); all stacks draw the shared `Header` via
    `useStackScreenOptions()`. Tabs use `backBehavior: 'firstRoute'` (Android back: stack → first
    tab → leave app only from the Credentials root).
  - **Components:** build screens from `src/components` (catalogue in mobile-wallet.md §5); icons
    only through `Icon` (decorative unless `label`); a credential's status only through
    `StatusBadge` + `walletStatusFromBackend()` (`src/credentials/status.ts`, the ONE mapping, each
    state → one of the four status sets with its own icon). Fonts: `AppText` variants are the
    design type scale (display … caption, mono = system monospace, Diagnostics only).
    The shared status words and credential type names are COPIED from the issuer portal's
    `credentials.statuses` / `credentialTypes` (en and si); `test/status.test.tsx` fails if they
    differ. Never colour-only meaning: icon + text for every state. A stored credential's state comes only from
    `displayStatus(summary, now)` (cached revoked / superseded, then the local date, then the cached value), with
    `now` from `useNow()`; the list is built only from `vault.list()` summaries by `buildCredentialSections()`
    (mobile-wallet.md §25). Dim with tokens, never opacity.
  - **Offline (mobile-wallet.md §27):** unlock, list, detail and everything drawn there make NO network request: the files
    in `test/no-network.ts` run with every request failing and recorded (add new ones for such screens). Connectivity
    only through `useConnectivity()` (`src/lib/connectivity.ts`, the only user of NetInfo; its own requests stay off;
    `unknown` = online); it is for words only. Receiving is blocked by `useNoNetwork()` alone (no connection at all). Stale = `isStale()` only (24 h, never for final states);
    it adds `StaleMarker`, never changes a badge.
  - **Status sync (mobile-wallet.md §28):** statuses change only through `refreshStatuses()` → `vault.applyStatuses()` (one save per issuer, `checkedAt` = the
    issuer's signed time, `nextStatus()` keeps revoked / replaced final, history entry in the same save). Read targets with `vault.statusTargets()` (index only).
    Only `StatusSync` (in the tabs layout) starts it; `live-channel.ts` is the only WebSocket; a message only triggers a pull. Toast = live or asked for, banner = found
    while away, each change told once (`seen`, `announcing`). A toast that names a credential is `sensitive: true` (dropped on lock). Screens follow
    `onVaultChange('statuses')` through the vault hooks. Tests run with it off (`statusSyncEnabled` in test/setup.ts); turn it on with `installWorld()` (test/status-helpers.ts).
  - **Decrypted claims on screen (mobile-wallet.md §26):** through `useVaultRecord()` only (dropped on lock and on
    leaving); revealed values are state of the row; never in a Modal, route param, log or selectable text; only
    `data:image/jpeg|png` is ever given to `Image`; ID numbers masked (`ID_NUMBERS` in `claim-view.ts`: add new ones
    there); the only copyable value is the credential ID (`copyText()`). Labels: `claimLabel()`.
  - **Contrast:** every pairing the design system uses is in `DESIGN_PAIRS` and every component
    pair in `colorPairs()` (`src/theme/contrast.ts`); both must pass WCAG AA (4.5:1 text, 3:1
    borders, focus ring, icons, large text) in light AND dark (`test/contrast.test.ts`). Use
    `toneColors()` / `buttonColors()`, not ad-hoc pairs. In the wallet, text on `brand-soft` is
    `text-muted` (dark `text-subtle` on brand-soft is 4.04:1).
  - **Storage rule (Decision 023):** AsyncStorage = non-secret preferences ONLY, every key in
    `PREFERENCE_KEYS` (`src/lib/preferences.ts`; test-enforced: only these keys, each only with its
    allowed values): `univault.language` (`en`|`si`), `univault.appearance`
    (`system`|`light`|`dark`), `univault.onboardingCompleted` (`true`),
    `univault.privacyAcknowledgedAt` (JSON `{ at: ISO instant, version: "privacy-v4" }`; v4 = what the verification service records about a check, 6 Dec 2026),
    `univault.lockDelay` (`immediately`|`30s`|`1m`|`5m`), `univault.installationId` (random hex), `univault.recoveryIntent` (`true`: "Restoring after losing a phone?" in onboarding, taken once by RecoveryCheck; Decision 091), DEV ONLY `univault.perfLogEnabled` (`true`) and `univault.perfLog` (≤ 200 NFR-07 timing entries: durations, template, outcome; Decision 067). Keys,
    credentials, SD-JWTs, claims, tokens, PIN material and anything personal go in secure storage
    (`expo-secure-store`), never AsyncStorage: today `univault.pinVerifier` and
    `univault.pinAttempts` (Decision 025), the biometric items (Decision 026) and
    `univault.holderKey.<kid>` / `univault.holderKeyIndex.<n>` / `univault.holderKeyNames.<n>` (Decision 027), `univault.vaultKey` and
    `univault.vaultIndexVersion` (Decision 028). Keep every item well
    below 2 KB. **Secure-store prefix rule:** every secure-store key starts with `univault.` and is
    in `SECURE_ITEMS` (`src/security/secure-items.ts`) or built in `keys.ts`; the store cannot list
    its items, so any other name could never be wiped (`test/recovery.test.tsx` checks the files). All of it is
    restored before the first frame (root layout waits for `restoreAppState()` under the splash
    screen: no flash of the wrong language, theme or screen).
  - **Gate rule (`src/onboarding/gate.ts`, `requiredArea()`): the tabs are reachable only when
    onboarding is complete AND the security status is `complete`.** Not onboarded →
    `/onboarding/language`; onboarded without security → `/setup/security`. "Onboarding complete"
    = `onboardingCompleted` + an acknowledgement of the CURRENT `PRIVACY_POLICY_VERSION` (bump it
    when the privacy text changes). Every layout that can be opened (`app/index.tsx`, `(tabs)`,
    `onboarding`, `setup`) redirects with `useGateRedirect(area)`, so deep links and typed URLs
    are handled like the app start. NO route may let a holder skip security setup: Skip stops at
    Privacy, `/setup/security` has no way into the tabs except completing setup.
    `readSecurityStatus()` (`src/onboarding/security-setup.ts`) is the ONE security check (async,
    awaited under the splash: no tab flash): `complete` = a valid PIN verifier AND the installation
    key; `key-missing` → setup starts at "Finish setting up" and asks for the PIN.
  - **Never offer a new PIN while wallet data exists (docs/security/wallet-authentication.md §10).**
    `damaged` (verifier malformed, unreadable, or missing while keys exist; damaged index) → Recovery,
    whose only action is Reset wallet; `unavailable` (the store as a whole does not work: one retry,
    then a probe) → "Unlock your phone and try again", nothing deleted. Both replace the whole app
    (`StartupProblem` in the root layout). Setup saves a PIN only through `createFirstPin()`; "no
    item" never means "fresh" by itself (Android answers null for undecryptable items). Only a
    confirmed reset (`resetWallet()`) or a missing `installationId` (new installation) deletes, never a
    failed read. The vault counts in `readSecurityStatus()` (`inspectVault()`) and is wiped; new wallet data must too.
    After `useSetup().reload()` the app is mounted anew and starts locked.
    Change setup state only through `SetupProvider` (`acknowledgePrivacy`, `completeSecuritySetup`,
    `resetOnboarding` = `resetWallet()`).
  - **PIN (Decision 025, `docs/security/wallet-pin.md`):** 6 digits, weak ones refused
    (`src/security/pin-rules.ts`). Store ONLY a verifier `{ v: 1, alg: "scrypt", params, salt,
hash }` (scrypt N 2^12 r 8 p 1, 16-byte `expo-crypto` salt) via `savePin()` in
    `src/security/pin.ts`, with `SECURE_STORE_OPTIONS` (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`,
    `requireAuthentication: false`). Check with `verifyPin()` (stored params, constant-time,
    never throws). The PIN string: clear it from state as soon as it is hashed or verified; NEVER
    log it, put it in route params, an error message or any storage (`PinStoreError` has fixed
    messages; `test/pin-flow.test.tsx` searches logs, routes, storage and errors). Failed attempts:
    `readPinAttempts` / `writePinAttempts` (for app lock). PIN screens call `useBlockScreenCapture()`
    (blocks capture in release builds only). Biometrics plug in at `stepAfterPinCreated()`
    (`src/security/setup-flow.ts`). Tune the KDF only after Diagnostics → PIN hashing time on a
    real phone; old verifiers keep their stored parameters.
  - **Authentication (Decision 026, `docs/security/wallet-authentication.md`): every sensitive
    action uses `authenticate({ reason })` (`useAuthenticate()`); never a bare biometric boolean**
    (`LocalAuthentication.authenticateAsync` is not proof and is not used). **Sensitive actions are:
    sharing a credential (through `authenticateForShare()`, Decision 048), removing a credential (only through `useRemoveCredential()`, also for a damaged or
    missing one) and changing security settings (biometric unlock on or off: `pinOnly`; the lock delay; the
    PIN); all go through `authenticate()`, and a cancelled or failed one changes nothing.** Accepting a
    credential and unlocking use it too. Not sensitive: Show for a masked ID number, Lock now. Exempt: the first
    setup (the PIN has just been set) and Recovery's reset (there is nothing to check against). Close a dialog
    (Modal) before calling it: iOS shows no second Modal. Biometric unlock =
    the OS releasing the `univault.biometricUnlockSecret` item (`requireAuthentication: true`,
    this device only); only `available-strong` may be enabled; no device-passcode fallback, the
    app PIN is the only fallback; changed biometrics (null read, or no strong biometric any more)
    → delete the secret, `biometricEnabled` false, PIN + message. **Every PIN verification uses
    the shared `PinCheck` flow** (`src/security/PinCheck.tsx`: full-screen "Checking your PIN…"
    ≥ 400 ms, no Cancel / Back while checking, correct → straight on, wrong → message + attempts
    left, the limit → countdown; `test/pin-check.test.tsx` fails on any other `verifyPin()` /
    `checkPinWithLimits()` caller or keypad); PIN attempts go through
    `checkPinWithLimits()` (4 free, then 30 s / 1 min / 5 min / 15 min / 1 h, stored in the secure
    store). iOS Expo Go: PIN only. Wherever
    biometric unlock can be turned on, show `SharedBiometricNotice` (the OS cannot tell whose
    enrolled biometric matched).
  - **Holder keys (Decision 027, `docs/security/holder-keys.md`): private keys never leave
    `src/security/keys.ts`.** Everything else uses `createKey`, `getPublicJwk`, `sign`, `signJwt`
    by kid (`signKeyBinding` with an AuthProof for key-binding JWTs, Decision 048; `keyBindingSigner(kid, proof)` = the `HolderSigner` crypto-core's `createPresentation()` gets, Decision 065); never add a function that returns or exports a private key, never log keys, signatures
    or the index, and throw only `HolderKeyError` (fixed messages, no cause). ES256 via
    `@noble/curves`, kid via crypto-core's `computeEcJwkThumbprint`, randomness only through
    `secureRandomBytes()` (`src/lib/crypto-setup.ts`; no fallback). Each received credential gets its
    own `createKey('credential')` (unlinkability); the installation key (created in setup, once)
    identifies the wallet installation only and never goes into a credential. Write order: entry
    pending → names → private key → active (delete likewise); `inspectKeys()` cleans pending entries at
    start-up. A damaged index is
    an error (Recovery), never "no keys", never overwritten. `test/keys.test.ts` checks the module's side of these rules.
  - **Credential vault (Decision 028, `docs/security/credential-vault.md`): credential data only through
    `src/vault`; never write credential plaintext anywhere** (files, names, AsyncStorage, secure store,
    logs, errors, route params). Only `src/vault/files.ts` uses expo-file-system and only `cipher.ts`
    the AES functions; `seal()` draws a fresh 12-byte nonce for every encryption and binds the file's id
    as associated data. Only `VaultLockBridge` calls `openVault()`; locked → `VaultLockedError`. Screens
    read through `useVaultList()` / `useVaultRecord()` (they drop decrypted data on every lock). A
    credential file is written once and never replaced (a move over a file is not atomic on iOS); the
    index is rebuildable and the ONLY place for status values (`summary.status`). A new summary member must keep older
    indexes readable (`isComplete()`: `list()` completes them once), never damaged: a rebuild loses statuses. Never delete a holder
    key because a file is missing: list it as missing; only `delete(id)` (Remove, confirmed) deletes the
    entry and the key, marked `deleting` first. Save the index only with `saveIndex()` (version + 1, then
    the counter `univault.vaultIndexVersion`); an older index is `VaultRolledBack` → Recovery. Developer tools
    (`dev-tools.ts`) start with an inline `if (!__DEV__) throw`. A change of the privacy text bumps
    `PRIVACY_POLICY_VERSION`.
  - **Scanned content is untrusted (`docs/security/offer-scanning.md`): every scanned or pasted string goes through THE classifier, `classifyScannedCode()` (`src/scan/classify.ts`,
    pure, no network, fixed reasons `SCAN_INVALID_REASONS`), and only its result routes; never open scanned URLs**, never show or log the scanned text. Offers are then read by `parseOffer()` (the by-reference fetch),
    requests by the request screen; a new code clears the other pending flow. An http `request_uri` only to the origin of `EXPO_PUBLIC_API_BASE_URL`; `request_uri_method` absent or `get`; a parameter twice is refused. Limits: 4 KB
    input; `credential_offer_uri` 10 s, 16 KB, JSON, no redirects, https (http only to private addresses when
    `privateHttpOffersAllowed()` = `__DEV__`). The parsed offer (with the pre-authorised code) lives ONLY in
    `src/offers/pending-offer.ts` (memory): never in route params, AsyncStorage, the vault, logs, errors;
    cleared on every lock, on leaving the summary and by `takePendingOffer()`. The clipboard is read only by a tap
    on Paste (`src/offers/clipboard.ts`), never automatically. The receive flow starts at
    `startReceiving()` (`receive-flow.ts`); offers and issuers are fetched only with `safeFetch()` (`safe-fetch.ts`). The camera is mounted only while the Scan tab is focused, the
    app active and the wallet unlocked. System permission prompts run in `withAuthActivity()` (Android puts the
    app in the background meanwhile). Text inputs that may hold a secret are screens, not Modals (a Modal is
    above the lock screen).
  - **Never store an unverified credential (Decision 030, credential-vault.md §11).** Only
    `verifyReceivedCredential()` (`src/offers/verify-credential.ts`) leads to `vault.put()`. Receive flow
    (mobile-wallet.md §24): code, access token, nonce and proof in one session in memory, dropped at its end and on
    every lock; `authenticate()` before `acceptOffer()`; the new key is deleted on every failure; endpoints on the
    issuer's own origin only; once the code was used, no retry except one repetition of a lost credential request (Decision 032). Never sign or decrypt with `micro-rsa-dsa-dh`.
  - **App lock (`src/security/app-lock.tsx`): every protected screen sits behind the
    LockProvider; never persist the unlocked state.** It starts locked once setup is complete,
    locks only on AppState 'background' (never 'inactive') after the "Lock after leaving the app"
    delay (clock backwards / unknown time → lock), ignores our own auth flows
    (`withAuthActivity`) ONLY for absences ≤ min(delay, 30 s) (`authExemptionMs`; longer → lock +
    `dismissPrompts()`, resolved as cancelled, never a failed attempt; every prompt end
    re-checks via `onAuthActivityEnd`), blocks screen capture for the whole wallet in release
    builds (`useAppScreenCaptureBlock()`; dev: Diagnostics switch, memory only), shows the
    privacy cover whenever the app is not active, and calls
    `onLock` listeners on every lock (the vault closes and clears decrypted data there). Unlock only via
    `unlock()` (= authenticate()). Tests of other features start unlocked (`lockOnAppStart`
    mocked in test/setup.ts).
  - **Theme:** `useTheme()` uses the EFFECTIVE scheme (`src/theme/appearance.tsx`): Settings →
    Appearance ("Automatic" default, stored as `system`; Light; Dark), or the phone's scheme (live)
    for Automatic. Never call `useColorScheme()` in a component. The status bar is ONE
    computed `<StatusBar>` (`src/navigation/status-bar.tsx`): the brand stack header calls
    `useBrandStatusBarWhileFocused()` (every screen in a tab), the lock screen and privacy cover
    `useBrandStatusBarWhile()`; never `setStatusBarStyle()`. Stacks use `useStackScreenOptions()`
    (reduce motion → `animation: 'none'`).
  - **Dev-only screens and data:** Diagnostics (`diagnosticsEnabled()`), UI kit (`uiKitEnabled()`)
    and the synthetic sample credentials/history (`sampleDataEnabled()`) are `__DEV__` only. Gate a
    dev-only screen with an INLINE `!__DEV__ || !gate()` so Metro drops its code from release
    bundles (a function call alone is not folded); the sample-data module is still bundled (never
    shown) until the vault replaces it.
  - **Crypto benchmark (docs/testing/mobile-crypto-performance.md):** only with `EXPO_PUBLIC_CRYPTO_BENCHMARK=true` (shell, with `--clear`, never `.env`, never a
    release); `metro.config.js` blocks its route, `src/benchmark` and `@univault/crypto-core/bench` otherwise. Import them from nothing but the route file. Its texts are a
    namespace of their own (`src/benchmark/texts.ts`, en and si). New operation: `crypto-core/src/bench/operations.ts`, with a check against known values, and a text in both
    languages. The report holds figures only. `verify-credential.ts` must stay loadable by Node (`npm run bench`): only crypto-core, `lib/display-text` and type imports.
  - **Imports are extensionless** in the wallet (Metro/bundler resolution), unlike the NodeNext
    packages' `.js` rule.
  - **All UI strings and accessibility labels through `t()`**; keys in both `en.ts` and `si.ts`
    (a test checks parity, Sinhala script, placeholders). **Never write literal UI text; add every key to en AND si** (the new
    Sinhala with `// needs native-speaker review`): the lint rule `univault/no-literal-ui-string` (`wallet/lint/`) fails JSX text,
    text props, accessibility labels and `Alert` arguments that are literals; its allow-list (locales, `src/benchmark/texts.ts`,
    `src/fixtures/`) stays minimal. Plurals as `_one` / `_other` with `{ count }`; dates and times ONLY through `src/lib/format.ts`
    (en-GB, Sinhala CLDR month names; mobile-wallet.md §34.3); backend error text is never shown (fixed reasons → keys); native
    prompt texts from i18n (`nativePrompts.*` → `app.config.ts` `locales`). The pseudo-locale `en-XA` is dev only and never saved.
    Sinhala review: `npm run i18n:export-review` / `i18n:import-review` (docs/i18n/review-guide.md, Decision 092). Touch targets ≥ 44 pt
    (`MIN_TOUCH_TARGET`), roles and labels on interactive elements, `minHeight` not `height`
    (dynamic type).
  - **`EXPO_PUBLIC_*` is public** (compiled into the app). Read it as
    `process.env.EXPO_PUBLIC_NAME` in full (eslint-plugin-expo). `EXPO_PUBLIC_API_BASE_URL`
    includes `/api/v1` and must be the PC's LAN IP or a tunnel, never localhost. No secrets in `app.config.ts`; `extra`
    holds only `build` (commit and date; public).
  - **Diagnostics is dev-only** (`diagnosticsEnabled()` = `__DEV__`); its RS256 check
    (`src/lib/rs256-check.ts`, published vectors) and fixture: the fixture is synthetic
    and keyless (regenerate with `npm run fixture:diagnostics`). Never show or log claim values,
    request/response bodies or error messages (ErrorBoundary reports error names only).
  - **Jest:** `render()` from RNTL 14 is async (`await renderWithProviders(...)`); Expo Router
    tests use `renderRouter` from `expo-router/testing-library`. See Testing → Wallet tests.
- **Privacy (PDPA):** never log claims, names, NIC numbers, passwords, tokens,
  private keys, pre-authorised codes or revocation/reissue notes. Log IDs,
  `action` and `reason` only (`note` paths are in `REDACT_PATHS`).
  - Don't store signed SD-JWTs on the server.
  - Store only hashes of pre-authorised codes, access tokens and nonces; never key proofs. Offer cancellations log ids only.
- **Credential claims:**
  - Validate against `docs/schemas/*.schema.json` through
    `services/credential-schemas.ts`.
  - **Never duplicate schema rules in the UI (or the backend)** (Decision 018). The backend and
    the issuer portal validate with the same schema files through `@univault/claims-validation`
    (one Ajv configuration, one error mapping with a stable `code`). The portal's forms read
    field types, options, lengths, required fields and the `allOf` if/then rules from the
    schemas (`virtual:claims-validators`); a UI config only orders and groups fields. Change
    the schema file and both sides follow; `issuer-portal/test/holders-validation.test.ts`
    proves they agree.
  - The selectively disclosable fields, `vct`, `schemaVersion` and
    `defaultValidity` come from each schema's `x-univault` block.
  - `age_over_18` is always calculated by the server (Decision 005).
  - `portrait` (both schemas) is an embedded JPEG data URI of at most 40 KB of image data
    (`maxLength` 54639), selectively disclosable; an oversized one is `photoTooLarge` "Photo
    must be under 40 KB – use a smaller image", the KB derived from `maxLength` (Decision 020).
- **Environment variables:** an empty value means not set. Use `||`, not `??`,
  when reading `process.env` directly. `loadConfig()` already handles this.
- **Database changes:** add a new file `migrations/NNNN_description.sql`.
  **Never edit an applied migration** (it's checksum-protected). Update
  `src/db/schema.ts` to match; `test/db/schema.test.ts` checks the two agree.
- **crypto-core optimisations change nothing but the time:** `test/optimisations.test.ts` compares results and errors with the old code; a new one needs the same proof
  and before / after figures in mobile-crypto-performance.md §6. Decode Base64URL with `base64UrlToBytes()` (not the library's).
- **Reuse `@univault/crypto-core`** for all crypto. Don't re-implement signing,
  hashing or disclosures in the backend.
- **Holder keys and key binding (Decisions 010, 027; `docs/security/token-binding.md` §7):** a holder's public key from outside goes
  only through `validateHolderPublicJwk()`. `createSdJwt(claims, disclosable, key, { holderJwk })` makes `cnf` (never pass
  `cnf` as a claim; `null` = unbound on purpose, tests only). Present ONLY with crypto-core
  `createPresentation({ sdJwt, select, signer, nonce, audience, issuedAt? })` (Decision 065; README "createPresentation(input)"): THE builder of presentations and KB-JWTs; the holder key is a SIGNER
  `{ alg, publicJwk, sign }`, never a private key (wallet: `keyBindingSigner()`; tests/scripts: `signerFromPrivateJwkForTesting()` of `/node`). Never build a KB-JWT another way; negative tests that need
  what it refuses (another key, `sd_hash` over other text, a foreign or doubled disclosure) FORGE it with a function named `forge…` (backend `test/presentations.ts`, `s3-engine-fixtures.mjs`). **A verifier checks a presentation with `verifyPresentation({ presentation, resolveIssuerKey, expectedNonce, expectedAudience, now?, options? })`** (Decision 066; README "Verifying presentations"): it never throws for a bad presentation, `valid` only when all three checks
  passed, claims only when signature AND integrity passed; trust enters ONLY through the resolver (`UNKNOWN_ISSUER` | `null` | `{ publicJwk, alg?, validFrom?, validUntil?, revoked? }`). Using `verifySdJwt()` and `verifyKeyBinding()` alone needs both on the same text and `typ` `dc+sd-jwt` (`verifyKeyBinding()` does not check the issuer's signature). Nonces are single use: the caller's duty.
- **Transactions (PGlite):** inside `db.transaction(async (tx) => …)`, every
  query must use `tx`, never `db`. PGlite has one connection, so a `db` query
  inside a transaction waits forever (Sprint 1, Issue 5).

## Design system

All UI follows docs/design/design-system.md. Colours, fonts, spacing and radius come only from
portal-ui/src/tokens.ts (CSS variables in the portals, the theme object in the wallet). Never write
a hex value in a component. **Status colours mean ONLY a credential's or a verification's status**
(valid, expired, revoked, pending); a confirmation that something worked ("PIN set", "Saved") uses
accent / brand-soft / text-muted; errors and destructive actions use the revoked colours; the
allow-lists in `wallet/test/status-colours.test.ts` and `portal-ui/test/tokens.test.ts` enforce it. One
primary (azure) action per screen. The verifier portal uses the same AppShell with the 'Verifier
portal' role tag. **Wallet typography and layout** (design-system.md section of that name, tested
on every route by `wallet/test/design-system.test.tsx`): body 16/26; secondary text 14 in
text-muted (`<AppText tone="muted">` is 14 by default); captions 12 for metadata only; headings
only h2 20 (tab-root header titles, screen titles, onboarding/setup heroes incl. "PIN set") and h3
16 (detail-screen header titles, sections, cards, states, dialogs) at 600, no h1 / display; left-
align text, lists and forms (centre only onboarding/setup hero headings, the short onboarding
lead text ≤ 320 pt, illustrations and the PIN pad); onboarding steps follow the "Onboarding
visual pattern" (brand-soft illustration, centred h2 + lead, numbered or icon rows); slow PIN work
uses the "Processing state" pattern (`ProcessingState`, `withMinimumDuration`, `yieldToUi`); `Screen` gives space-4 sides,
space-6 between sections and a 560 pt max width; group a heading with its content in `Section`;
list rows ≥ 56 pt; buttons 16 / 600; onboarding/setup buttons full width in `BottomActions`.

Details (Decision 024):

- **Names:** the design-system token names everywhere: CSS `var(--surface-sunken)`, Tailwind
  `bg-surface-sunken` / `text-text-muted` / `ring-focus-ring`, wallet `colors.surfaceSunken`. Usage
  tokens instead of ad-hoc picks: `focus-ring-on-brand` (focus inside navy areas) and
  `accent-text-on-soft` (links on brand-soft). `portal-ui/test/tokens.test.ts` fails on a hex
  colour in any app's source outside tokens.ts (and theme.css is generated).
- **Status:** map every status to a status set (valid, expired, revoked, pending) with its own
  icon and word: issuer portal `src/credentials/status.ts` (`STATUS_PRESENTATION`), wallet
  `src/credentials/status.ts`. Valid → valid / circle-check; expired → expired / clock; revoked →
  revoked / ban; pending (Awaiting wallet) → pending / hourglass; superseded (Replaced) → pending /
  swap; wallet "Not checked yet" → expired / offline; "Checking…" → pending / refresh. Errors,
  failed verifications and destructive actions use the revoked colours (red = rejected, never advice);
  an advisory warning uses the expired colours (amber): an unverified verifier (Decision 039) and an
  unusual activity check (Decision 088). "Valid" (වලංගුයි), never "Active".
  A status icon never sits directly on navy: always in its `status-*-bg` badge (radius-sm).
- **Portals:** light only; portal-ui `AppShell` = navy top bar (UniVault + role tag:
  `header.roleTag = { label, icon }`) and navy 240 px sidebar (active item: brand-hover fill,
  on-brand label, 3 px on-brand left bar); pages on `bg`, cards and tables on `surface`, table
  header rows `brand` with `on-brand` labels; `Button` kinds `primary` | `secondary` | `text` | `destructive` |
  `onBrand` (min 40 px, radius-md; Revoke = destructive + confirmation); badges radius-sm, tags
  radius-pill; type steps `text-display` … `text-caption` (forms 16 px, dense tables
  `text-body-sm`); fonts self-hosted via @fontsource. `issuer-portal/test/design-system.test.tsx`
  checks at most one primary per page.
- **Wallet:** light + dark from the same names (Settings → Appearance, default the phone); bg
  screens, surface tab bar (border top, active tab accent), **the navy (`brand`) header on every
  tab screen and every screen inside a tab** (tall on tab roots, compact with an on-brand back
  arrow inside a tab; ONE `Header` via `useStackScreenOptions('brand')` in `TabStack`, never per
  screen; light status-bar icons; onboarding, setup and the lock screen keep their full-screen
  layouts), CredentialCard brand + radius-lg; onboarding illustrations original SVG on a brand panel in
  on-brand / on-brand-muted / brand-hover / role-tag-bg only;
  `Button` kinds as above plus `inverse` (on-brand fill, brand label: primary on navy, ONLY on
  full-navy screens such as the lock screen) and `textOnBrand` (min 44 pt; focus ring
  `focus-ring-on-brand` on the navy kinds); the lock screen is one `brand` surface like the privacy
  cover; toasts swipe to dismiss (gesture-handler + reanimated, a "dismiss" accessibility action,
  reduce motion: no slide); `ProcessingState fullScreen` + `SuccessState` after setup steps;
  `OfflineNotice` (expired colours); the disclosure panel
  token set (`componentTokens.disclosurePanel`, brand-soft) is shown in the UI kit for later.

## Credential lifecycle (important)

| Status       | Meaning                                                                      | Reached by                                           |
| ------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------- |
| `pending`    | Created by staff from a holder record (or a reissue replacement). Not signed | `POST /credentials`, `POST /credentials/:id/reissue` |
| `valid`      | Signed and delivered to the wallet                                           | `signCredential()` at redemption                     |
| `revoked`    | Withdrawn by an admin (final). From `pending` or `valid` (incl. expired)     | `POST /credentials/:id/revoke`                       |
| `superseded` | Replaced by a reissued credential (final). Only from `valid` (incl. expired) | `POST /credentials/:id/reissue`                      |

**`expired` is computed, never stored (Decision 013).** `effectiveStatus(record,
now)` in `services/credential-status.ts` is the ONE status rule: revoked >
superseded > expired > valid; expired when `now >= expires_at` (inclusive);
pending stays pending. The public status endpoint and the portal's
`effectiveStatus` field (next to the stored `status` in credential metadata;
`GET /credentials?effectiveStatus=expired`) both use it; in SQL, use its twin
`effectiveStatusCondition(status, now)` (same file; the list filter and the dashboard do). Never write `expired`
to the database. The clock is injected (`createApp(config, logger, { now })`,
`authedTestApp(overrides, logger, { now })`); don't call `Date.now()` in status
logic. Expiry instants are whole seconds, so the SD-JWT `exp` equals
`expires_at`; `jti` = credential id (non-disclosable).

**Public status endpoint:** `GET /api/v1/status/:credentialId`, no login
(`docs/api/status-api.md`). Returns exactly `{ credentialId, status, expiresAt,
checkedAt }`. **Only signed credentials (`issued_at` set) have a public
status:** unknown ids and never-signed credentials (pending, or revoked while
pending) give the same `404 CREDENTIAL_STATUS_NOT_FOUND`. This rule lives in
the status service; `effectiveStatus()` is unchanged, so the issuer API still
shows `revoked` for them. `Cache-Control: no-store`; CORS `*` for GET on
this route only (everything else keeps the `CORS_ORIGINS` allow-list); per-IP
rate limit `STATUS_RATE_LIMIT_MAX` (60) per `STATUS_RATE_LIMIT_WINDOW_MINUTES`
(1) → `429 RATE_LIMITED`. Logs show the route template
`/api/v1/status/:credentialId`, never the URL, on every level (429 warning
included). Lookups are logged at **debug** only (credential id +
result, never an IP) and never stored.

**Batch status for wallets (Decision 033, `docs/api/status-api.md` §11):** public `POST /api/v1/issuers/:issuerId/status`
`{ nonce, credentialIds }` (16–64 bytes Base64URL; 1–50 different UUIDs; else 400 for the whole request) → `application/jwt`: a JWS by the issuer's active key, `typ`
`univault-status+jwt`, `{ iss, iat, exp: iat + 300, nonce, statuses: [{ credentialId, status }] }`; `unknown` for not existing, another issuer's
and never signed (one code path). Both public endpoints use `publicStatus()`; never add a second rule or another member. Rate limited like
GET /status (own counter, one per request), CORS `*` POST only, `no-store`; logged at debug with the route template and the NUMBER of ids.
Mounted before the API's JSON parser. Advertised as `univault_status_endpoint` in the issuer metadata. Issuer statements that are not
credentials are signed with crypto-core `createJwt()` and checked with `verifyJwt()`, both with a required `typ`; a verifier of credentials
must require `dc+sd-jwt` (one key signs both). Wallet: only `fetchStatuses()` (`wallet/src/status/status-client.ts`), which checks
everything (its own nonce = freshness; clocks ± 10 min) and throws `StatusError` (all or nothing); only `refreshStatuses()` calls it.

**Live status channel (Decision 034, `docs/api/status-events-api.md`):** WebSocket `<issuer identifier>/events` (`univault_events_endpoint`, wss in
production): challenge → ONE subscribe message within 10 s (≤ 50 `{ credentialId, proof }`) → `{ accepted, rejected }` → `{ type: "status-changed",
credentialId }`. **Push triggers pull:** never put a status, reason, replacement or any data in a message; the wallet believes only the signed pull
(Decision 033). Proof: ES256, `univault-subscribe+jwt`, by the credential's holder key = `holder_key_thumbprint`; every other case is "rejected",
identically (keep it so); `iat` ± 10 min (the nonce proves freshness). Once subscribed the wallet sends `ping` every 30 s, the server answers `pong` (10 s, else
the wallet reconnects and pulls); a ping earlier, or more than one in 5 s, closes. `credentials.revoke()` (only of a signed credential: the status under the lock) / `reissue()` call
`events.announce({ issuerId, credentialId, route })` AFTER their transaction, never inside; a new status change must do the same. Pending, expiry, signing and offers publish nothing.
Only `status-announcer.ts` calls `publish()`: it never throws, waits or returns anything (warn with route template + error class, never an id; `publishFailures`).
**Issuers are not told whether a wallet is online (Decision 036):** no delivery or connection information in any answer, history entry, portal text or info/warn log of an action; a revoke
message follows `issuedAt` of the answer. Staff totals (admin only, `GET /issuers/:id/notifications/stats`): EXACTLY `eventsPublished` and `publishFailures`, independent of wallet presence; **never delivery or connection counts** (totals
before and after one action would reveal a wallet): those are server-wide debug log lines of the channel ("Status channel totals", no ids), unreachable for routes. `StatusEvents` is in-process: a broker implements the interface. No queue. Ids at debug only; never nonces, proofs, addresses.
Limits: `EVENTS_MAX_CONNECTIONS_PER_IP` (20; raise behind a proxy), `EVENTS_MAX_CONNECTIONS` (1000), new connections = `STATUS_RATE_LIMIT_*`.

**Issuer dashboard:** `GET /api/v1/dashboard/summary` (officer/admin; issuer ONLY from
the token; `Cache-Control: no-store`; `docs/api/dashboard-api.md`). One aggregate query
(`COUNT(*) FILTER`) with the injected clock: `issued` = signed (`issued_at IS NOT NULL`);
`active` = issued + effective `valid`; `revoked` / `superseded` = issued + that status;
`expired` = issued + effective `expired`; `awaitingWallet` = `pending`; `expiringSoon` =
active + `expires_at < now + 30 days`; `holders` = the issuer's holders. Revoked-while-pending
is in no issued count. Invariant: `issued = active + revoked + superseded + expired`. Plus the
last 10 status events (reason codes and staff names only; never notes or claims). The list's
`effectiveStatus=revoked` total also includes revoked-while-pending (dashboard does not).

**Dashboard demo data (DEV ONLY, Decision 017):** `npm run db:seed:demo` (needs `db:seed`,
`keys:init`; refuses production) creates, for Serendib Trading (`employer-a`) only, credentials
of every status through the real services (sign, reissue, revoke, `simulateExpiry`, offers;
past steps with an injected clock). Every action is done by an inactive account
`demo-data@serendib-trading.example`, which marks the demo rows: re-running skips, `--reset`
removes only them plus credentials chained to them via `replaces_credential_id` (staff
reissues of demo credentials, transitively) with their offers and events (it lifts the append-only trigger on `credential_status_events` inside its
one transaction). Prints counts per status only. The e2e backend runs it too.

**Revoke and reissue (Decision 012).** Revoke is admin-only; reissue is
officer or admin. Both run in one transaction: revoke sets `revoked_at`,
`revoked_by_staff_id`, `revocation_reason`; reissue locks the old credential and
the holder, builds the replacement from the holder's **current** record through
the same code as issuance (`prepareClaims` / `insertPending`: schema validation,
`age_over_18`, expiry caps, optional earlier `validUntil`), supersedes the old one
**immediately**, and inserts the new one as `pending` with
`replaces_credential_id`. Both invalidate the credential's open offers. Reissue
does not create an offer. Every status change (create, sign, revoke, supersede)
is written to the append-only `credential_status_events` table in the same
transaction; `GET /credentials/:id/events` returns it oldest first. Reasons are
fixed enums (also enforced by CHECKs from migration 0006); a `note` (trimmed,
≤ 500) is required for `other` and never logged. `validUntil` (reissue,
optional) means 00:00 UTC on that date.

**Reissue preview and expired credentials (Decision 012 consequences).** `reissue()` and `POST
/credentials/:id/reissue/preview` share `prepareReissue()` (like `prepareIssuance()`; the preview
passes `{ lock: false }`, writes nothing, `no-store`, returns `current` / `replacement` claims and
expiry, `cappedBy`, `changedFields` via `changedClaimNames()`). Its one-active-credential check
runs BEFORE the supersede and excludes the credential being replaced. Checks use the STORED
status, so an **expired** credential (stored `valid`) **can be renewed by reissue** (any reason,
usually `validity_extension`; the portal calls it "Renew") and **revoked** by an admin. In the
portal, `credentialActions()` (`issuer-portal/src/credentials/actions.ts`) is the one action rule:
valid → Revoke (admin; officer sees it disabled "Only administrators can revoke credentials"),
Reissue; pending → Revoke (admin), Create / Show wallet offer; expired → Renew, Revoke (admin);
revoked / superseded → view only. After any action `invalidateAfterCredentialChange()` refreshes
`['credentials']`, `['dashboard','summary']` and `['holders']`.

**Error codes:** `CREDENTIAL_NOT_FOUND` (404, also other issuers),
`ACTIVE_CREDENTIAL_EXISTS`, `ISSUER_KEY_MISSING`, `CREDENTIAL_NOT_PENDING`,
`CREDENTIAL_EXPIRED`, `CREDENTIAL_ALREADY_REVOKED`, `CREDENTIAL_SUPERSEDED`
(`details.replacedBy`), `CREDENTIAL_NOT_REISSUABLE`, `OFFER_NOT_ACTIVE` (cancel of a
non-active offer, `details.status`) (all 409);
`VALIDATION_ERROR` (400, invalid request body/path/query only);
`HOLDER_DATA_INVALID` (422, issue **and** reissue: the stored holder record no
longer passes its schema or its ID document expired; `details[]` =
`{ path: "claims.<field>", message }`); `INVALID_HOLDER_KEY` (400); `FORBIDDEN`
(403, e.g. officer revoking); `CREDENTIAL_STATUS_NOT_FOUND` (404, public status:
unknown or never signed); `RATE_LIMITED` (429, login and status);
`ISSUER_KEY_UNAVAILABLE` (503, any `KeyStoreError`: generic message, detail
code logged with issuer id + kid); `KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE` (409,
key rotation when `ISSUER_KEY_SOURCE=env`); `KEY_PASSPHRASE_NOT_CONFIGURED`
(503, key generation without a passphrase); dev only:
`CREDENTIAL_NOT_VALID` (409, simulate-expiry of a credential that is not valid).

**Pending means not signed** because the credential must be bound to the
holder's wallet key (`cnf`), which is only known when the wallet redeems the QR
offer. Signing therefore happens at redemption. Never sign without
a holder key (Decision 010).

**Holder edits (Decision 035, `docs/api/holders-api.md`):** `PATCH /holders/:id` `{ version, claims }` (null removes a claim; the reference never changes; the whole record is checked).
Another version → 409 `HOLDER_CHANGED`. Every change of a holder record raises `holders.version` and writes `holder_change_events` in the same transaction: claim NAMES only, never
values (a CHECK enforces it). Issued credentials keep their snapshot; the portal asks to reissue (`?reason=details_changed`), nothing is reissued by itself. Portal: one `HolderForm`
for registration and edit; photos only through `src/holders/portrait.ts` (schema limit, no metadata).

**Issuance preview (Decision 019): claims are never assembled or edited in the portal;
preview and issuance share one backend path.** `POST /credentials/preview` and `POST
/credentials` both run `prepareIssuance()` (type for the issuer type → holder, locked for
issuance, `{ lock: false }` for the preview →
`prepareClaims()` → one active credential → active key); the preview writes nothing
(`no-store`, ids-only debug log) and returns `alwaysVisible` (from `envelopeClaims()`, the
signer's builder; `iat` planned, `jti`/`cnf`/`status` null), `disclosable`, `derived`, `expiry
{ expiresAt, defaultExpiresAt, cappedBy, validUntilRange }`. `POST /credentials` accepts
`validUntil`. `GET /credential-schemas` returns the ONE schema of the issuer type, its fields
flagged from the schema file (`required`, `selectivelyDisclosable`, `derived`) and the
always-visible claim names; never keep a field list in code. Another type → 400.

**Wallet issuance (OpenID4VCI 1.0, Decision 029, `docs/api/openid4vci-api.md`):** the issuer identifier
`<PUBLIC_BASE_URL>/api/v1/issuers/<id>` (only `issuerIdentifier()` in `src/lib/issuer-identifier.ts` builds it) is the
offer's `credential_issuer`, the metadata's and authorization server's issuer, the proof's `aud` and the SD-JWT's
`iss`. `openid4vci.routes.ts` is mounted at the root BEFORE the JSON parser (own parsers; errors in OAuth format via
`OAuthError`, never the API format): `GET /.well-known/{openid-credential-issuer,oauth-authorization-server,
jwt-vc-issuer}/api/v1/issuers/:id` and `POST /api/v1/issuers/:id/{token,nonce,credential}`. Code, access token (300
s) and nonce (300 s) are 256-bit, stored as hashes, each used up by ONE atomic statement (code, nonce: single use; token: 3 deliveries);
`code_redeemed_at` = code exchanged, `redeemed_at` = credential collected. Proofs: `verifyJwtProof()` only
(`credential-proof.ts`). **DPoP (RFC 9449, Decision 031, `docs/security/token-binding.md`): the token is bound to the wallet's key
(`dpop_jkt`); proofs only through `verifyDpopProof()` (`dpop-proof.ts`) and `acceptDpop()` (nonce required always, `jti` hashes, one
atomic INSERT); only the `DPoP` scheme; the key proof must be of the DPoP key (UniVault rule, stricter than the specs). Checks that
an anonymous caller can fail come before any write; a refused proof never uses up the code, the `c_nonce` or the token. The wallet
signs them with the credential's own key (`wallet/src/offers/dpop.ts`) and refuses a token that is not `DPoP`.** Never log or store codes, tokens, nonces, proofs or the SD-JWT. Field names follow the 1.0
Final text: check it before changing one. Claim names for wallets: `x-univault.display` in the schema files (en, si;
a portal test keeps them equal to the portal's labels). Rate limit: `ISSUANCE_RATE_LIMIT_MAX` (30) per
`ISSUANCE_RATE_LIMIT_WINDOW_MINUTES` (1).

**Delivery and re-delivery (Decision 032):** the response is `{ credentials: [{ credential }] }` only (no deferred issuance). A token
delivers at most `MAX_DELIVERIES` (3) times until it expires: the first through `signCredential()`, the others through
`credentials.redeliver()` (same `jti`, dates, claims snapshot and `cnf`, new salts; same key only; only `valid` and unexpired, row
locked; event `valid → valid`, reason `redelivered`; nothing else changes). The wallet repeats a lost credential request ONCE.

**The one signing path:** `signCredential(credentialId, holderPublicJwk, { inTransaction })` in
`backend/src/services/credentials.service.ts`, called by the credential endpoint (`inTransaction` marks the token
used and the offer redeemed in the same transaction); it and `redeliver()` share the private `sign()`: don't write another path. It only
accepts an EC P-256 public JWK (no `d`), signs with the issuer's **active** key,
updates `WHERE status = 'pending'` (first signed at most once; a revoked or
superseded credential can never be signed), writes the `pending → valid` event
(no staff member) and returns the SD-JWT without storing or logging it.
`findOfferByCode` also returns `credentialStatus` and reports an offer whose
credential is no longer `pending` as `invalidated`.

**Dev-only simulated redemption and expiry (TEMPORARY):** until the wallet flow is verified on a phone, `POST
/api/v1/dev/credentials/:id/simulate-redemption` (admin, own issuer) calls
`signCredential()` with a throwaway key and returns metadata only, and `POST
/api/v1/dev/credentials/:id/simulate-expiry` moves a valid credential's
`expires_at` one minute into the past (and `issued_at` too if needed for the
`expires_at > issued_at` CHECK), recording a `valid → valid` event with reason
`dev_simulated_expiry` (`credentials.simulateExpiry()`). Both are mounted
only when `DEV_SIMULATE_REDEMPTION=true` (default false), `createApp()` logs one
warning at start-up when it is, and `loadConfig()` refuses it in production.
**Removal note:** wallet redemption exists in the backend (29 Nov); once the wallet flow is
verified on a phone, delete `src/routes/dev.routes.ts`, its mount in
`routes/index.ts`, the start-up warning in `app.ts`, `simulateExpiry()` and
`DEV_EVENT_REASONS` in `credentials.service.ts`, `DEV_SIMULATE_REDEMPTION`
(`env.ts`, `.env.example`), `test/dev-routes.test.ts`, and switch both evidence
scripts to the real redemption flow (expiry: injected clock or a short-lived
credential). Keep migration 0007.

**One active credential per holder and type:** `POST /credentials` rejects a
second `pending` or `valid` credential of the same type (`409
ACTIVE_CREDENTIAL_EXISTS`). The check runs in a transaction that locks the
holder row (`SELECT … FOR UPDATE`), so simultaneous requests can't both pass;
there is no database constraint for it. Reissue's check leaves out the credential
being replaced, so its replacement passes.

**Unredeemed pending credentials** block a new one for that holder until they
expire, unless an admin revokes them (revoke accepts `pending`).

**Signing keys (`docs/security/issuer-key-management.md`, Decision 014):**

- **Private keys:** encrypted PKCS#8 only (unencrypted keys are refused), from
  `ISSUER_KEY_SOURCE=file` (`<kid>.private.pem` in `ISSUER_KEYS_DIR`,
  git-ignored) or `env` (`ISSUER_KEYS_BUNDLE` = base64 JSON `[{ issuerId, kid,
encryptedPrivateKeyPem }]` from `npm run keys:bundle`), always decrypted with
  `ISSUER_KEY_PASSPHRASE`. Decrypted once and cached as a `KeyObject`;
  rotation clears and reloads. Env mode cannot rotate through the API (409).
- **Retry backoff:** a failed load (any `KeyStoreError`) is remembered for
  `KEY_RETRY_BACKOFF_SECONDS` (default 30, 0 = off); within it `getSigningKey`
  rethrows the cached error without decrypting, after it the next call retries.
  `reload()` / rotation clears it at once. Tests inject the clock
  (`createKeyStore({ …, now, retryBackoffSeconds })`).
- **KeyStoreError codes:** `KEY_NOT_FOUND`, `KEY_DECRYPT_FAILED`,
  `KEY_UNENCRYPTED`, `KEY_KID_MISMATCH`, `KEY_PUBLIC_MISMATCH`,
  `KEY_SOURCE_INVALID`.
- **Start-up check** (`server.ts`, after migrations, before listening): every
  active key is decrypted, its RFC 7638 thumbprint must equal the stored kid
  and its public key the stored JWK. Strict (exit 1) always in production or
  with `ISSUER_KEYS_STRICT_STARTUP=true`; otherwise it warns and starts
  degraded (only that issuer's signing → 503). Log line `issuer keys loaded:
n/n`. `/health` has `keys: { status, activeKeys, loaded }` (counts only) and is
  503 `degraded` when a key failed; with the database down or not configured
  it is `keys: { status: "unknown" }` (no counts).
- **Production checklist:** `docs/security/issuer-key-management.md` §8 (new
  keys and passphrase, bundle, host secrets, delete the local bundle, health,
  JWKS kid; plus what to verify at deployment).
- **Production config:** passphrase at least 20 characters and not the
  development value in `.env.example` (`DEV_EXAMPLE_KEY_PASSPHRASE`); env mode
  requires `ISSUER_KEYS_BUNDLE`; `ISSUER_KEYS_STRICT_STARTUP=false` refused;
  `PUBLIC_BASE_URL` must be `https://` (it is the OpenID4VCI `credential_issuer`).
- **Tests:** generate keys at runtime (no key fixtures in the repo). Inject a
  key store with `createApp(config, logger, { database, keyStore })` or
  `createKeyStore({ db, source, keysDir, passphrase, bundle?, decrypt? })`.
- **Public keys:** `issuer_keys` table, published as a JWKS at
  `GET /api/v1/issuers/:issuerId/keys`.

## Testing

**Wallet tests (Jest, not Vitest):** `wallet/test/setup.ts` **fails a test on any unexpected
`console.error` or `console.warn`** (listed after the test; `CONSOLE_ALLOW_LIST` is for
documented, unavoidable third-party noise only and is empty). Fix the cause, never silence it:

- **`renderRouter` route maps must match `app/`.** A partial map under a layout that declares
  screens gives expo-router "Too many screens defined" / "No route named …". To test the root
  layout, render the REAL tree: `renderRouter(join(__dirname, '..', 'app'), { initialUrl })`.
- **One render per test,** and await every update (`await user.press(...)`, `findBy*`,
  `waitFor`); two renders or un-awaited updates in one test give React's "overlapping act()
  calls".
- A test that expects an error (ErrorBoundary) mocks `console.error` itself. `clearMocks` is on
  (fresh call counts per test).
- `test/setup.ts` runs expo-crypto's AES on its WebCrypto backend, empties the in-memory vault files
  (jest-expo's expo-file-system mock; `test/vault-helpers.ts`), installs the official AsyncStorage mock and an in-memory `expo-secure-store`
  mock (`mockStore`; `expo-crypto` random bytes from Node's CSPRNG), both cleared before each
  test and then seeded with a holder who finished onboarding and has a PIN verifier for
  `TEST_PIN` and an installation key (`test/setup-state.ts`,
  so the gate opens the tabs; gate / onboarding tests start with `freshInstall()`,
  `seedOnboardedWithoutSecurity()` or `seedPinWithoutKey()`) and mocks the Sinhala font and splash screen for the root
  layout. The mock's `setItem` goes through `multiSet` (a write shows in both call lists). **Never `jest.spyOn` + restore the
  AsyncStorage mock's functions:** they are `jest.fn`s and restoring removes their in-memory
  store (later tests then pass against a dead store). Use `(AsyncStorage.getItem as
jest.Mock).mockRejectedValueOnce(…)` / `mockImplementationOnce`.
- RNTL leaves elements hidden from screen readers out of queries: a decorative element is found
  only with `{ includeHiddenElements: true }` (that absence is itself the accessibility check).
- With several tab stacks mounted, query the stack header's back button by `stack-header-back`.
- With parallel workers and piped output Jest hides per-file console output, so the guard (not
  the log) is what keeps the suite silent; `npx jest --runInBand` shows the messages.
- Run Jest **and Metro / `expo export`** from PowerShell or cmd: under Git Bash, Metro cannot
  resolve the linked `@univault/crypto-core` (the same drive-path issue as Vitest).

**Framework (all other packages):** Vitest. HTTP tests use supertest. Database tests use
`freshDatabase()`, an in-memory PGlite (`test/db/helpers.ts`).

**Authenticated tests:** `authedTestApp(overrides?, logger?)` in
`test/auth-helpers.ts` gives a seeded database with 3 issuers and 6 issuer staff, 2 organisations that only verify
and 5 verifier staff, plus `login(email, password, portal)` and `tokenFor(email, portal)` (default portal: issuer).

- **Staff:** `STAFF.employerAdmin`, `employerOfficer`, `bankAdmin`,
  `bankOfficer`; `agencyAdmin`, `agencyOfficer`, `shopAdmin`, `shopOfficer`,
  `bankVerifierOfficer` (verifier only); `bankAdmin` has a role in both portals.
- **Password:** `PASSWORD`.

**Fixtures:** `test/fixtures/seed-data/` (3 employees, 2 customers). Their
claims pass the schemas.

**Two Vitest projects (`vitest.config.ts`, Sprint 1 Issue 15):** `npm test` and
`npm run test:coverage` run both and report one combined result and one
coverage report.

- **fast:** everything in process (supertest, in-memory PGlite). Files run in
  parallel. `npm run test:fast` runs only this project (about a minute less
  waiting while iterating).
- **heavy:** files listed in `HEAVY_TESTS`: `server.test.ts`, `key-startup.test.ts`, `check-secrets.test.ts`, `org-verify-cli.test.ts` and `db/seed-disk.test.ts`.
  They spawn real processes (server, CLI, git) or open PGlite **on disk**.
  They run **after** the fast project (`sequence.groupOrder`) with file
  parallelism off. `npm run test:heavy` runs only them.
- **Why:** in parallel with the other files, these tests took 3–10× longer on
  Windows (on-disk PGlite 2.8 s alone → 17 s; a server start 4 s → 35 s) and
  timed out on a slower machine.
- **Rules for a new test** that spawns a process or uses `pglite://<folder>`:
  - add the file to `HEAVY_TESTS`;
  - track every child and kill it in `afterEach` (wait for its exit, capped at
    10 s);
  - give `spawnSync` / `execFileSync` a `timeout`;
  - close on-disk databases in `afterEach`;
  - give each test an explicit, named timeout.
    Don't raise the global `testTimeout` (30 s) or `hookTimeout` (60 s).

**Worker limit (Sprint 2 Issue 18; Sprint 3 Issue 5):** `maxWorkers: 4` is set in `backend/vitest.config.ts` (fast project; heavy stays
at one file at a time), `issuer-portal/vite.config.ts`, `verifier-portal/vite.config.ts` and `wallet/jest.config.js` (Jest's default is the
same CPU threads − 1), so plain `npm test` and `npm run test:coverage` need no flags. Vitest's default (CPU threads − 1 = 15 on the development laptop) starts 15 PGlite or jsdom environments at once:
they starve each other, and hooks (60 s) or tests (5 s) time out in different files each time. Fewer workers are
also faster. Never answer such a timeout with a longer timeout. Still run the backend, wallet and portal suites
**one after another**: the limit is per run, and two runs at once can time out again.

**Time in tests (Sprint 1 Issue 20):** never mix an injected clock with real time in one
test; never compare fixed dates to the real clock. Data created at a fixed `NOW` must be
checked at that clock (or a fixed offset from it). Pass the same `now` to every call, or
freeze time with `vi.useFakeTimers({ toFake: ['Date'] })` / `vi.setSystemTime()` and
restore it afterwards. Tests that use real time stay relative to it (`Date.now() ± n`). No
test may depend on today's date.

**Timeouts:** each test file starts PGlite, which is slow on Windows. Keep the
generous timeouts in `vitest.config.ts`.

**Coverage thresholds (backend):** `vitest.config.ts` fails `npm run
test:coverage` below statements 90%, branches 86%, functions 93%, lines 90%
(set 25 Nov 2026, just below the measured figures). Raise them when coverage
improves; never lower them to make a change pass.

**Coverage of each feature:** test the positive path, the invalid input,
authentication (401), roles (403) and isolation (404 for other issuers). No
secrets or personal data may appear in responses or logs.

## Windows notes (the developer uses Windows + PowerShell)

- **npm optional-dependency bug** (npm/cli#4828): if "Cannot find native
  binding" appears, delete `node_modules` and `package-lock.json` in that
  package, then reinstall. The Windows bindings are pinned in
  `optionalDependencies`: rolldown and esbuild (backend); rolldown, lightningcss
  and the Tailwind oxide engine (issuer-portal, verifier-portal); rolldown and lightningcss (portal-core); rolldown and lightningcss
  (portal-ui); lightningcss, @parcel/watcher, @unrs/resolver-binding,
  @expo/modules-macros, @noxcturnal/noxcturnal (Expo's transform runtime) and
  @expo/ngrok-bin (wallet).
- **Wallet on a phone:** phone and PC on the same Wi-Fi (network profile Private), Windows
  Firewall inbound TCP 4000 (backend) and 8081 (Metro); otherwise `npm run start:tunnel`
  (ngrok, no Expo login). The backend already listens on all interfaces.
- **Lock files:** never commit a lock file generated on another operating
  system.
- **Line endings: every text file uses LF** (`.gitattributes`: `* text=auto eol=lf`; only `*.ps1`, `*.bat`, `*.cmd` are CRLF; Prettier `endOfLine: lf`).
  Editing files with a script on Windows: write with `newline=''` (Python) or the file gets CRLF and Prettier / exact-line tests fail (3 Dec 2026). Never run
  `git add --renormalize .` with other changes in the tree: it stages every tracked file.
- **Tests:** run Vitest from PowerShell or cmd, not Git Bash (see Commands).

## Repository hygiene

- **Ignore rules for secret folders stay narrow.** `**/keys/` (real keys: `backend/keys/`) also matched the key store's SOURCE folder, so `backend/src/keys/` was never committed until 3 Dec 2026; it is now an exception (`!backend/src/keys/`).
  Never name a source folder `keys`, `secrets`, `private-keys`, `build`, `out`, `env`, `logs`, `tmp` or `temp` (all ignored); if one must, add a narrow `!` exception and check it with `git check-ignore -v <file>` (no output = tracked).
  Real secrets stay ignored: `.env*` (except `*.example`), `*.pem`, `*.key`, `backend/keys/` (incl. `data-verification.key.json`), `*.bundle.b64`, `.data/`.
- **Before every release (and after changing `.gitignore`):** `git ls-files --others --ignored --exclude-standard`, and look at everything that is not dependencies, build or coverage output, `.data/`, `backend/keys/`, `.env`, or the documented generated folders
  (`scripts/evidence/out/`, `backend/analytics-out/` (exports and synthetic data, `**/analytics-out/`), `docs/dev-log/evidence/test-qr/`, `docs/spikes/sd-jwt/fixture.json` and `presentation.txt`). Then `npm run check:secrets`.
- **Migration checksums are over the raw bytes** (`migrate.ts`): a migration applied from a CRLF working copy has a different checksum from the LF file in git. Keep migrations LF before they are first applied; never re-save an applied one.

## Documentation and evidence

- **Docs per feature:** each feature gets a design or API doc in `docs/`. Update
  `backend/README.md` (routes table, structure) when routes change.
- **Dev log:** `docs/dev-log/sprint-N.md`, with daily Done / Next / Blockers /
  Evidence entries, an "Issues and resolutions" section, a sprint review and a
  retrospective.
- **Decisions:** `docs/dev-log/decisions.md` (with a decision index at the
  top). Add a new numbered decision for any significant design choice; never
  renumber existing ones. Design decisions are delegated to the author (29 Nov 2026): write new ones
  as "Accepted" with the date.
- **Thesis notes:** When a task makes a design decision, finds a limitation or fixes a notable defect,
  add or update an entry in docs/thesis/comparison-notes.md (UniVault side only: what we do, why,
  strengths and limitations, decision reference). Never add claims about other systems unless I provide
  a source; mark anything unconfirmed as (verify).

  | #   | Decision                                                                                          | Status   |
  | --- | ------------------------------------------------------------------------------------------------- | -------- |
  | 001 | TypeScript for all JavaScript components                                                          | Accepted |
  | 002 | Root-level ESLint 9 and Prettier; Ruff for ai-service                                             | Accepted |
  | 003 | SD-JWT VC flat claim layout instead of JSON-LD                                                    | Accepted |
  | 004 | Data minimisation in credential schemas                                                           | Accepted |
  | 005 | Derived age_over_18 claim and under-18 handling                                                   | Accepted |
  | 006 | SD-JWT library selection (@sd-jwt/core 0.25.0)                                                    | Accepted |
  | 007 | ES256 for holder key binding (issuer stays RS256)                                                 | Accepted |
  | 008 | PostgreSQL, with embedded PGlite and hand-written migrations                                      | Accepted |
  | 009 | Issuer staff authentication (JWT, database re-check and lockout)                                  | Accepted |
  | 010 | Credential signing deferred to wallet redemption                                                  | Accepted |
  | 011 | OpenID4VCI pre-authorised code offer format                                                       | Accepted |
  | 012 | Reissue supersedes immediately; status changes as append-only events                              | Accepted |
  | 013 | Per-credential status endpoint; IETF Token Status List as future work                             | Accepted |
  | 014 | Encrypted key file or env bundle, one key store; KMS/HSM future work                              | Accepted |
  | 015 | Frontend stack: React + Vite + TS, TanStack Query, shared portal-ui                               | Accepted |
  | 016 | Staff token in memory + sessionStorage, never localStorage                                        | Accepted |
  | 017 | Dashboard demo data via real services; dev-only append-only reset                                 | Accepted |
  | 018 | Shared claims-validation package; portal precompiles the schemas                                  | Accepted |
  | 019 | Issuance form read-only, previewed server-side; schema by issuer type                             | Accepted |
  | 020 | Portrait embedded, size-limited (40 KB), selectively disclosable                                  | Accepted |
  | 021 | Offer code only in portal memory; QR never re-shown; tx_code deferred                             | Accepted |
  | 022 | Expo Router + Expo Go for S2; development build for push / OS offer links                         | Accepted |
  | 023 | Wallet storage tiers: secure store, encrypted vault, AsyncStorage prefs                           | Accepted |
  | 024 | One shared "Navy and azure" palette, portals told apart by a role tag                             | Accepted |
  | 025 | Wallet PIN: salted scrypt verifier in the secure store, attempt limits                            | Accepted |
  | 026 | Biometric unlock = OS-released secure-store secret; strong only; PIN fallback                     | Accepted |
  | 027 | Holder keys: ES256 in the secure store, one per credential + installation key                     | Accepted |
  | 028 | Credential vault: AES-256-GCM files, secure-store key, only while unlocked                        | Accepted |
  | 029 | One issuer identifier per organisation, with its own OpenID4VCI endpoints                         | Accepted |
  | 030 | RS256 on the phone in pure JavaScript; one shared verifier                                        | Accepted |
  | 031 | DPoP-bound access tokens and a single holder key per redemption                                   | Accepted |
  | 032 | Signed-at-delivery with bounded re-delivery to the same key                                       | Accepted |
  | 033 | Per-issuer signed batch status pull via POST                                                      | Accepted |
  | 034 | Live WebSocket status channel (holder-key subscription) + signed pull                             | Accepted |
  | 035 | Holder edits: version in the request, audit of field names only                                   | Accepted |
  | 036 | Issuers are not told whether a holder's wallet is online                                          | Accepted |
  | 037 | One organisations table with capabilities and a role per portal                                   | Accepted |
  | 038 | portal-core: the shared foundation of the portals                                                 | Accepted |
  | 039 | Verifier identity: platform-verified profiles, signed metadata and requests                       | Accepted |
  | 040 | Built-in verification templates compiled to DCQL, enabled per organisation                        | Accepted |
  | 041 | Verification requests by reference, signed, with a verifier attestation                           | Accepted |
  | 042 | Verifier session updates use short polling; one enforced session lifecycle                        | Accepted |
  | 043 | Disclosed attributes stored only for accepted results, for a limited time                         | Accepted |
  | 044 | Over-disclosure fails policy                                                                      | Accepted |
  | 045 | Officers see only their own verification sessions                                                 | Accepted |
  | 046 | Purpose is template-defined and signed; no free text                                              | Accepted |
  | 047 | Optional claims via DCQL claim_sets, max 3, default off in wallet                                 | Accepted |
  | 048 | Disclosure authorisation is enforced per share by the key manager                                 | Accepted |
  | 049 | The holder is told whether the verifier accepted a presentation, never why                        | Accepted |
  | 050 | Disclosed claims are encrypted at rest with a data key of the key store                           | Accepted |
  | 051 | The verification session id is a label, not a secret                                              | Accepted |
  | 052 | Three request fetches, newest nonce counts; QR photo DoS accepted                                 | Accepted |
  | 053 | Limits on presentations and a 5 s verification time limit                                         | Accepted |
  | 054 | The retention purge also runs on a schedule                                                       | Accepted |
  | 055 | Verification data key rotated offline in batches; old keys retired                                | Accepted |
  | 056 | Issuer signatures RS256 only, alg bound to key type; HAIP ES256 future work                       | Accepted |
  | 057 | A credential status must be fresh (live, or ≤ STATUS_MAX_AGE_SECONDS)                             | Accepted |
  | 058 | Issuer key validity windows and compromised keys                                                  | Accepted |
  | 059 | Full RFC 9901 disclosure processing in the verifier; 16-character salts                           | Accepted |
  | 060 | A per-template status age limit, stricter than the platform, never looser                         | Accepted |
  | 061 | Status evidence stored with every verification result; no soft-fail mode                          | Accepted |
  | 062 | Verification events: a minimised event model for analytics and audit                              | Accepted |
  | 063 | Pseudonymous network hint (HMAC of the prefix, daily key) instead of IPs                          | Accepted |
  | 064 | Verification events append-only and hash-chained per organisation                                 | Accepted |
  | 065 | Single createPresentation in crypto-core; holder key passed as a signer                           | Accepted |
  | 066 | Cryptographic presentation verification lives in crypto-core; platform checks stay in the backend | Accepted |
  | 067 | NFR-07 is measured per phase; system time separated from human time                               | Accepted |
  | 068 | A stateless Python anomaly scorer; the backend computes the features                              | Accepted |
  | 069 | Anomaly scores are advisory and fail open visibly                                                 | Accepted |
  | 070 | AI service on localhost with a shared service token; codes, counts and times only                 | Accepted |
  | 071 | Credential activity counts from a keyed daily hash, purged after 24 hours                         | Accepted |
  | 072 | An unrecognised client is defined by the release list, never by device identity                   | Accepted |
  | 073 | The Python pipeline is the single source of synthetic data                                        | Accepted |
  | 074 | Episode-based, time-aware dataset splits                                                          | Accepted |
  | 075 | Contract 1.2: the organisation's distinct credentials and seconds since its last session          | Accepted |
  | 076 | Feature set v1 with one shared transformer, JSON params and numpy in the service                  | Accepted |
  | 077 | The anomaly model is trained on normal events only                                                | Accepted |
  | 078 | The decision threshold is the lowest score with FPR at most 1 % on validation                     | Accepted |
  | 079 | The model is saved with joblib and loaded only after SHA-256 verification                         | Accepted |
  | 080 | Start-up: a configured model or no start; baseline-0 only without a model                         | Accepted |
  | 081 | One-time test evaluation; FPR at the validation threshold is the primary metric; stress set       | Accepted |
  | 082 | Anomaly scoring: sync for verified / rejected, background for the rest; advisory; circuit breaker | Accepted |
  | 083 | A score is an appended anomaly_scored event (schema v5) and fields of the result                  | Accepted |
  | 084 | Feature parity backend ↔ pipeline proven with golden fixtures                                     | Accepted |
  | 085 | Lost-device recovery is issuer-assisted, with four-eyes approval                                  | Accepted |
  | 086 | A recovered device's holder keys are deactivated and refused everywhere                           | Accepted |
  | 087 | The reason `device_lost` is told to the key holder and the issuer only                            | Accepted |
  | 088 | An anomaly is an advisory amber activity check below the outcome; holder reasons stay generic     | Accepted |

- **Evidence screenshots:** `docs/dev-log/evidence/s<sprint>-<YYYY-MM-DD>-<feature>-<what>.png`.
- **Commits:** include the Jira key, e.g. `SCRUM-XX: <summary>`.

## Done so far (Sprint 1, Sprint 2 from 27 Nov, Sprint 3 from 1 Dec)

Test totals (backend, issuer-portal, wallet and crypto-core 1 Dec 2026, claims-validation 1 Dec; the portals and their packages 1 Dec): **crypto-core 1030 tests** (19 files, 7 Dec; 99.55% statements, 98.41% branches, 100% functions, 99.74% lines), **backend
2023 tests** (56 files in two Vitest projects, 7 Dec; 95.03% statements, 92.82% branches, 96.92% functions, 95.15% lines; thresholds 90 / 86 / 93 / 90), **issuer-portal 529 tests** (19
files; 98.2% statements, 92.86% branches, 98.46% functions, 98.82% lines;
thresholds 96 / 91 / 97 / 98) plus **19 Playwright e2e tests**, **portal-core 66 tests** (6 files; 98.64% statements,
94.71% branches, 98.31% functions, 99.46% lines; thresholds 98 / 94 / 98 / 99), **verifier-portal 268 tests** (10 files, 4 Dec; 99.73% statements,
99.7% branches, 99.2% functions, 99.85% lines; thresholds 99 / 99 / 99 / 99) plus **23 Playwright e2e tests**, **portal-ui 102
tests** (8 files; 100% statements, 98.73% branches, 100% functions, 100% lines;
thresholds 99 / 94 / 99 / 99), **wallet 2473 tests** (57 files, Jest + RNTL, 6 Dec; 99.58% statements, 97.79% branches, 99.39% functions, 99.95% lines; thresholds 99 / 96 / 99 / 99) and
**claims-validation 115 tests** (3 files, 4 Dec; 99.41%
statements, 94.91% branches, 100% functions, 99.31% lines; thresholds 98 / 89 / 100 / 98),
all passing.

- **crypto-core:** keys, `createSdJwt`, `verifySdJwt`, `decodeDisclosures`,
  `computeEcJwkThumbprint` (RFC 7638 thumbprint of the wallet's EC key, universal).
- **Backend foundation:** config, logging, error handling, CORS, helmet,
  request IDs.
- **Database:** 27 tables, one view (`issuers`) and 26 migrations, plus the seed (with a synthetic verification history and its verification events).
- **Staff authentication:** JWT, roles, organisation isolation, lockout and
  rate limiting.
- **Issuer key API:** JWKS, generation, rotation (`keys:init`).
- **Issuer key store** (24 Nov, `docs/security/issuer-key-management.md`,
  Decision 014): single owner of private keys, file or env-bundle source,
  decrypt once, start-up check (strict in production), health keys block,
  `keys:bundle`, content-scanning `check:secrets`, `scripts/evidence/s1-keys.ps1`.
  Follow-up: failure retry backoff (`KEY_RETRY_BACKOFF_SECONDS`), health keys
  `unknown` without a database, bundle-deletion reminder, production checklist.
- **Holder records API:** schema-validated.
- **Credential issuance API** (`docs/api/credentials-api.md`, 61 tests):
  - `POST /credentials` creates a **pending** record: claims re-validated,
    `age_over_18` recalculated, expiry P1Y / P2Y capped at the ID document
    expiry and the 18th birthday, one active credential per holder and type,
    active issuer key required.
  - `GET /credentials` (filter by status and holder, paging) and
    `GET /credentials/:credentialId`, issuer-scoped.
  - `signCredential()` signs at redemption (Sprint 2 calls it) and records
    `issuer_kid` and `holder_key_thumbprint`.
- **Credential offer API** (`docs/api/credential-offers-api.md`, 40 tests):
  - `POST /credential-offers` creates a one-time OpenID4VCI pre-authorised code
    offer for a pending credential: 256-bit code returned once (with
    `qrContent`), only its SHA-256 hash stored, `Cache-Control: no-store`,
    expiry `CREDENTIAL_OFFER_TTL_SECONDS` (default 300 s = 5 minutes since 26 Nov; capped at
    the credential expiry),
    earlier usable offer invalidated (credential row locked).
  - `GET /credential-offers/:offerId` returns the derived status (`active`,
    `redeemed`, `expired`, `invalidated`) for the portal to poll; never the code.
  - `findOfferByCode()` is ready for Sprint 2 redemption.
- **Revocation and reissue** (24 Nov, `docs/api/credentials-api.md` §6,
  `test/credential-revocation.test.ts`, Decision 012):
  - `POST /credentials/:id/revoke` (admin): pending or valid → revoked, open
    offers invalidated, event recorded.
  - `POST /credentials/:id/reissue` (officer/admin): valid → superseded plus a new
    pending replacement from the holder's current record; `201 { credential,
replaces }`.
  - `GET /credentials/:id/events`: status history. `GET /credentials/:id` now also
    returns `revocationReason`, `revokedBy`, `supersededAt`, `supersededBy`,
    `replacesCredentialId`, `replacedByCredentialId`.
  - Follow-up: `422 HOLDER_DATA_INVALID` for issue and reissue, reason CHECKs
    (migration 0006), coverage thresholds.
  - Temporary dev-only simulated redemption (remove in Sprint 2) and
    `scripts/evidence/s1-revocation.ps1`.
- **Credential status** (24 Nov, `docs/api/status-api.md`,
  `test/credential-status.test.ts`, Decision 013): public
  `GET /status/:credentialId`, shared `effectiveStatus()`, portal
  `effectiveStatus` field and filter, whole-second expiry, dev-only
  `simulate-expiry` (migration 0007) and `scripts/evidence/s1-status.ps1`.
- **Issuer portal: login and protected layout** (24 Nov,
  `docs/frontend/issuer-portal.md`, Decisions 015 and 016): React + Vite + TS,
  shared `@univault/portal-ui` layout, sign-in with per-code messages
  (lockout time in Asia/Colombo), session in memory + sessionStorage restored via
  `/auth/me`, sign-out on any session-ending 401 or at token expiry (safe
  returnTo), role-filtered sidebar and guards from one route config, placeholder
  pages, English/Sinhala, production CSP, SPA fallback (`public/_redirects`),
  Playwright e2e on a throwaway backend.
- **Issuer dashboard** (25 Nov, `docs/api/dashboard-api.md`, `docs/frontend/issuer-portal.md`
  §8, Decision 017): `GET /dashboard/summary` (one aggregate query, shared expiry rule, last 10
  events), `npm run db:seed:demo`, the portal dashboard (StatCards, accessible SVG stacked bar,
  activity wording, loading / error / empty states, 30 s staleTime, en + si), `StatCard`,
  `StackedBar`, `Skeleton` in portal-ui, e2e numbers checked against the backend.
- **Holder management in the issuer portal** (26 Nov, `docs/frontend/issuer-portal.md` §9,
  Decision 018): `/holders` (backend search, paging and sorting with the state in the URL,
  ID number masked to the last 4 characters, empty / loading / error states), `/holders/new`
  (employee or customer form generated from the credential schema of the issuer's type,
  validated on blur and submit with the backend's own rules, error summary with focus, KYC
  if/then rules live, server errors mapped onto fields, 409 link to the existing holder, no
  double submit, unsaved-changes prompt, success toast), `/holders/:holderId` (grouped
  fields, full ID number, server-computed Over 18, credential summary, disabled "Issue
  credential"). Backend: holder `VALIDATION_ERROR` details gain `code`, `409` gains
  `details.holderId`, the list gains `idNumberLast4` and sorts `oldest`, `name_desc`, `ref`,
  `ref_desc`. New package `@univault/claims-validation`; new portal-ui components.
- **Credential issuance in the issuer portal** (26 Nov, `docs/frontend/issuer-portal.md` §10,
  `docs/api/credentials-api.md`, `docs/api/credential-schemas-api.md`, Decision 019):
  `GET /credential-schemas`, `POST /credentials/preview` (same path as issuance, no writes,
  `cappedBy`), `validUntil` on `POST /credentials`; `/credentials/new` (holder and type →
  read-only details from the preview with "Valid until" → wallet-style card with always
  shown / selectively disclosable / calculated by UniVault → confirmation → pending
  credential), `/credentials` holder picker, `/credentials/:id` (success page), holder page
  "Issue credential" enabled. portal-ui `Stepper`, `CredentialCardPreview`.
- **Wallet offer QR screen** (26 Nov, `docs/frontend/issuer-portal.md` §11,
  `docs/api/credential-offers-api.md`, Decision 021): backend `serverTime` on offer
  responses, `invalidationReason` (migration 0008), `POST /credential-offers/:offerId/cancel`,
  `activeOffer` on `GET /credentials/:id`, OpenID4VCI 1.0 structure test (no field fixes
  needed), https `PUBLIC_BASE_URL` in production; portal `/credentials/:id/offer` (local SVG
  QR, countdown on the server clock, 5 s polling with a message per final state, full screen,
  regenerate / cancel with confirmation, reload message, code in memory only, dev-only
  decoded offer); portal-ui `QrCode`, `Countdown`, `FullscreenOverlay`.
- **Credentials table, revoke and reissue in the issuer portal** (26 Nov,
  `docs/frontend/issuer-portal.md` §12, `docs/api/credentials-api.md` §3 and §6.5–6.6, Decision
  012 consequences): backend `GET /credentials` gains `q`, `sort`, `hasActiveOffer` per row and
  tab `counts` (fixed number of queries, no N+1), `POST /credentials/:id/reissue/preview`
  (`prepareReissue()` shared with reissue), expired credentials renewable and revocable (tested,
  documented), dev-only `npm run db:holder:set`; portal `/credentials` table (short id + copy,
  holder link, plain status badges, expiring-soon hint, tabs with counts, debounced search,
  sort, paging, all in the URL; dashboard cards land on the tab), `credentialActions()`, revoke
  dialog, `/credentials/:id/reissue` (Current vs Replacement, changes highlighted, confirmation,
  → the replacement's offer), credential page with status timeline and Replaces / Replaced by,
  409 messages + refresh; portal-ui `Dialog`, `ActionMenu`, `FilterTabs`, `CopyButton`.
- **Mobile wallet initialised** (27 Nov, Sprint 2, `docs/frontend/mobile-wallet.md`, Decision 022):
  Expo SDK 58 + Expo Router (four placeholder tabs, Settings with English / Sinhala and app
  version, dev-only Diagnostics: versions, Hermes, API URL, crypto-core check on a synthetic
  SD-JWT, `GET /health`), TypeScript 6.0.3 (wallet only), crypto-core via `file:` + Metro config,
  Hermes polyfills, themed accessible components, Noto Sans Sinhala (OFL) bundled,
  `lk.univault.wallet`, scheme `univault`, placeholder icon/splash from the tokens, root ESLint
  for the wallet. portal-ui: `src/tokens.ts` single source, `theme.css` generated (issuer portal
  CSS byte-identical). Backend unchanged (already binds all interfaces).
- **Wallet navigation and application shell** (27 Nov, Sprint 2, `docs/frontend/mobile-wallet.md`
  §3, §5–§10): a Stack per tab (credentials list/detail, scan, history list/detail, settings with
  language, security placeholder, about, diagnostics and UI kit), one typed route table checked
  against `app/`, shared Header with back, Android back to the first tab then out, not-found;
  components Header, Button (4 variants, loading/disabled), CredentialCard, StatusBadge,
  Badge, ListItem, SectionHeader, LoadingState, ErrorState, Toast (queue), ConfirmDialog, Icon;
  status mapping valid/revoked/superseded/expired → active/revoked/replaced/expired plus
  notChecked/checking, words copied from the issuer portal with a parity test; light/dark mode
  (`darkSemanticColors` added to portal-ui tokens, not emitted; theme.css and issuer portal CSS
  byte-identical) with a WCAG AA contrast test (28 pairs × 2 modes); language saved in
  AsyncStorage and applied before the first frame; About with the OFL notice; dev-only UI kit
  stripped from release bundles; synthetic sample data in dev builds. (Its teal palette and
  `darkSemanticColors` were replaced the same day by the design system, next item.)
- **Design system "Navy and azure"** (27 Nov, `docs/design/design-system.md`, Decision 024):
  every token in `portal-ui/src/tokens.ts` with the design names (light + dark, usage tokens
  `focus-ring-on-brand` and `accent-text-on-soft`, `text-subtle` #5B6B80: three contrast fixes),
  theme.css as CSS variables + same-name Tailwind utilities, design source files deleted, no hex
  outside tokens.ts (test); four status sets with an icon and word per status ("Valid" replaces
  "Active"; Replaced and Checking pending, Not checked yet expired); portals: navy top bar with
  the role tag prop, navy sidebar with the on-brand active bar, design Button kinds, type scale,
  self-hosted Noto Sans / Noto Sans Sinhala / JetBrains Mono, one primary per page (empty-state
  duplicates demoted); wallet: light/dark from the same names, brand home header, navy credential
  cards, OfflineNotice, disclosure panel tokens in the UI kit, Noto Sans per weight (5 font
  files); contrast test over every design pairing in both themes. Also Decision 023 (storage
  tiers) and the portal's "Replaced" wording everywhere.
- **Wallet onboarding, the security gate and Appearance** (28 Nov, Sprint 2,
  `docs/frontend/mobile-wallet.md` §7, §9, §15, Decision 023 consequences): Settings → Appearance
  (Automatic / Light / Dark, saved, restored before the first frame, live system changes
  only for Automatic, app-wide incl. navigation theme, dialogs and the root view;
  one computed status bar, light on the navy header); onboarding stack (language, welcome, how it
  works, selective disclosure, security, privacy + "I understand" + Privacy details) with Next /
  Back / swipe / Skip-to-Privacy, "Step X of 6" for screen readers, Android back (exit on step 1),
  reduce motion, original SVG illustrations (`react-native-svg`); the gate (onboarding → setup →
  tabs, deep links redirected; privacy acknowledgement with date + `privacy-v1`);
  `/setup/security` placeholder with `isSecuritySetupComplete()` on a placeholder flag (dev-only
  Continue); Diagnostics → Reset onboarding (dev only; Diagnostics now inline-gated, stripped from
  release bundles); `ChoiceList`, `Checkbox`; contrast 83 / 82 pairs.
- **Wallet PIN and typography pass** (28 Nov, Sprint 2, `docs/security/wallet-pin.md`, Decision
  025, `docs/frontend/mobile-wallet.md` §16–17): `/setup/security` is the PIN flow (intro, create
  with weak-PIN rules, confirm with mismatch / 3-strike restart, "PIN set", biometric hook);
  `PinPad` (dots announced as a count, 56 pt keys, shake unless reduce motion); scrypt verifier in
  `expo-secure-store` (this device only), constant-time `verifyPin`, attempt record for app lock;
  the gate checks for the verifier (placeholder preference and dev Continue removed); release-only
  screen-capture blocking; Diagnostics → PIN hashing time, Reset onboarding deletes the PIN. Wallet
  typography and layout rules in the design system, applied to every screen and tested per route.
- **Biometric unlock with PIN fallback** (28 Nov, Sprint 2, `docs/security/wallet-authentication.md`,
  Decision 026, `docs/frontend/mobile-wallet.md` §18): capability detection (strong / weak only /
  not enrolled / no hardware / iOS Expo Go); an OS-released secure-store secret as the only
  biometric proof; `authenticate()` with the PIN prompt (one biometric try, one retry, lockout
  schedule with countdown, restart-proof); setup step "Use fingerprint to unlock?"; Settings →
  Security (switch, status, Test unlock, Change PIN coming soon); `Toggle`; privacy line.
- **App lock** (28 Nov, Sprint 2, `docs/security/wallet-authentication.md` §9,
  `docs/frontend/mobile-wallet.md` §19): in-memory lock state, background-only rule with the
  Immediately / 30 s / 1 min / 5 min delay and the clock rule, privacy cover in every build, lock
  screen above the mounted navigator (one auto prompt, Unlock / Use PIN, lockout countdown,
  Android back leaves, deep links after unlock), `onLock` hook, Settings → Security "Lock after
  leaving the app" + "Lock now", Diagnostics last lock reason. Later: navy header on every tab screen, status colours only for
  status (accent success confirmations, allow-list tests), the shared PinCheck flow (full-screen
  checking); one-navy lock screen with the `inverse` button, PIN and
  fingerprint setup progress and success screens, swipe-to-dismiss toasts. Follow-up: prompt exemption
  limited to min(delay, 30 s) (longer → lock, prompt dismissed as cancelled, re-check on every
  prompt end); whole-wallet screen-capture block in release builds (blank Android recents card),
  dev-only Diagnostics switch.
- **Holder keys** (29 Nov, Sprint 2, `docs/security/holder-keys.md`, Decision 027,
  `docs/frontend/mobile-wallet.md` §20): key manager `src/security/keys.ts` (ES256, one secure-store
  item per private key, paged public index, `signJwt`, no export), `secureRandomBytes()`, installation
  key created in setup and required by the gate, "Finish setting up" for a PIN without a key, Reset
  onboarding deletes keys, Diagnostics "Holder keys" card with a self-test; crypto-core
  `bytesToBase64Url` / `base64UrlToBytes`. Follow-up (29 Nov):
  security states with Recovery / unavailable screens, fresh-install wipe (`installationId`), pending
  write order, secure-store registry. Next: `createKey('credential')` per received credential.
- **Encrypted credential vault** (29 Nov, Sprint 2, `docs/security/credential-vault.md`, Decision 028,
  `docs/frontend/mobile-wallet.md` §22): AES-256-GCM files (`expo-crypto`, GCM spec vectors), encrypted
  index, vault key in the secure store, open only while unlocked, unreadable records isolated with an
  error card, files without a key → Recovery, wiped by reset and fresh install; Credentials tab and detail
  read it; Diagnostics → Vault (dev); Android backup exclusion plugin; privacy text `privacy-v2`. All
  decisions Accepted (29 Nov review).
- **QR scanner for credential offers** (29 Nov, Sprint 2, `docs/security/offer-scanning.md`,
  `docs/frontend/mobile-wallet.md` §23): Scan tab with permission steps, camera, torch, haptics; strict offer
  parser (by value and by reference); offer summary; Paste offer link; in-memory pending offer. Test QR codes (fake): `node scripts/evidence/s2-test-qr-codes.mjs <LAN base URL>`.
- **OpenID4VCI wallet endpoints** (29 Nov, Sprint 2, `docs/api/openid4vci-api.md`, Decision 029,
  `test/openid4vci.test.ts` 175 tests, `scripts/evidence/s2-openid4vci.ps1`): metadata per issuer, token, nonce and
  credential endpoints, migration 0009. DPoP-bound tokens and the same-key rule (30 Nov, Decision 031, migration 0010).
  Safe re-delivery of a lost credential and the wallet's one repetition (30 Nov, Decision 032, migration 0011).
- **Wallet receive flow** (29 Nov, Sprint 2, `docs/frontend/mobile-wallet.md` §24, Decision 030): review with the
  issuer's metadata, Accept + `authenticate()`, key, token, nonce, proof, verification before saving, success screen
  with the values; crypto-core's universal `verifySdJwt` / `verifyRs256`; `backend/test/wallet-receive.test.ts` runs
  the wallet's code against the real backend (optional: skipped with a message when wallet/node_modules is missing, so
  the backend suite never depends on wallet/). Not yet verified on a phone.
- **Credential list** (30 Nov, Sprint 2, `docs/frontend/mobile-wallet.md` §25): the Credentials tab in sections per
  organisation ("Needs attention" first), summary line, last check and offline expiry, dimmed replaced cards, empty
  state → Scan, pull-to-refresh with the empty `refreshStatuses()` hook, Diagnostics → Add mixed samples; index summaries
  gained `issuerId` and `receivedAt`. Not run on a phone yet.
- **Credential detail and claims view** (30 Nov, Sprint 2, `docs/frontend/mobile-wallet.md` §26): always shown / you
  choose / technical details from the decoded SD-JWT, status sentences, masked ID numbers, photo, Remove;
  `claimLabels` (issuer's claim names, en and si) stored by the receive flow. Removing a credential and changing
  security settings authenticate first. Not run on a phone yet.
- **Offline listing and viewing** (30 Nov, Sprint 2, `docs/frontend/mobile-wallet.md` §27): `useConnectivity()`, offline
  banner, "May be out of date" after 24 h, receiving off without any connection, no-network test mode and audit. Not run on a phone yet.
- **Signed batch status** (30 Nov, Sprint 2, `docs/api/status-api.md` §11, Decision 033): `POST <issuer>/status`, crypto-core
  `createJwt()` / `verifyJwt()`, wallet `fetchStatuses()` (no UI), `scripts/evidence/s2-status-batch.ps1`.
- **Live status channel, backend** (30 Nov, Sprint 2, `docs/api/status-events-api.md`, Decision 034): WebSocket `<issuer>/events`, published by revoke and
  reissue, `scripts/evidence/s2-status-events.ps1`.
- **Status sync and live notifications in the wallet** (30 Nov, Sprint 2, `docs/frontend/mobile-wallet.md` §28): pull on start / foreground / reconnect / refresh /
  Check now, one WebSocket per issuer, toast, banner, History, `privacy-v3`; `backend/test/wallet-sync.test.ts` (the real vault and channel against the real backend). Not run on a phone yet.
- **Holder binding and key-binding JWTs in crypto-core** (30 Nov, Sprint 2, `docs/security/token-binding.md` §7): `validateHolderPublicJwk()` everywhere, `cnf` made by
  `createSdJwt()`, `verifySdJwt()` holder checks, presentations and KB-JWTs (RFC 9901), `demo:binding`. The verifier and the presentation screens are Sprint 3.
- **Crypto benchmark** (30 Nov, Sprint 2, `docs/testing/mobile-crypto-performance.md`): `@univault/crypto-core/bench`, `npm run bench`, the wallet's benchmark screen behind a build flag, targets (NFR-07),
  four optimisations (checking a credential with a photo 4× faster on the PC). **The phone columns of the report are empty until the run on a phone.**
- **Holder edit and photographs in the issuer portal** (30 Nov, Sprint 2, Decision 035, `docs/frontend/issuer-portal.md` §9.7–9.8, review record in `docs/reviews/`): `PATCH /holders/:id`, migration 0012,
  edit page with conflict message, reissue notice, change history, employee photo reduced in the browser.
- **Issuer keys page, staff page, defects sweep** (30 Nov, Sprint 2, `docs/frontend/issuer-portal.md` §14): `GET /issuers/:id/signing-keys`, rotation in the portal, `GET /staff` with `lockedUntil`,
  no placeholder pages left, Sinhala dates in Chromium, tab titles.
- **Portal actions and wallet notifications, end to end** (1 Dec, Decision 036, `docs/api/status-events-api.md` §7 and §11, `docs/frontend/issuer-portal.md` §12.3.1): triggers confirmed, failures
  cannot touch the action, neutral result messages (en, si for review), admin-only totals, `e2e/status-delivery.spec.ts`, `scripts/evidence/s2-portal-notifications.ps1`.
- **End-to-end issuance test cases prepared** (1 Dec): `docs/testing/e2e-issuance-test-cases.md` (51: 25 positive, 17 negative, 9 automated with the exact scripts and tests; data reset, traceability), checklist,
  Jira bug template. **Not executed yet.** Manual results and Jira keys go into that document, pictures `s2-e2e-TC-E2E-NN.png`; keep the named script sections and test titles in it up to date when they change.
- **Device test campaign** (draft plan 1 Dec; **moved to the end of Sprint 4**, plan to be finished then): `docs/testing/device-test-report.md` (111 cases, iOS in Expo Go marked per case), one-page checklist, build info with Copy in About. **Not run yet.** Results of
  phones go into that report (issues: its section 6), pictures `s2-device-<android|ios>-<TC id>.png`; never write that something was tested on a phone unless it is there.
- **Verifier organisations, roles and authentication, backend** (1 Dec, Sprint 3, Decision 037, `docs/api/verifier-api.md`): migration 0013, login per portal, `/api/v1/verifier/profile` and
  `/staff`, seed verifiers (`agency-a`, `phone-shop-a`, `bank-a` both), `test/verifier-portal.test.ts`.
- **portal-core and the verifier portal** (1 Dec, Sprint 3, Decision 038, `docs/frontend/verifier-portal.md`): the issuer portal's sign-in, session and frame shared by both portals without a change for its users;
  verifier portal with sign-in, profile, staff and "Coming soon" pages. Screenshots not taken; Sinhala not reviewed. Next: verification requests.
- **Verifier profile and verifiable identity** (1 Dec, Sprint 3, Decision 039, `docs/security/verifier-identity.md`): migration 0014, editable profile with preview and history, verifier and platform keys (ES256), signed metadata,
  `signRequestObject()`, `org:verify`, the wallet's identity check and card (UI kit; no disclosure flow yet), `backend/test/wallet-verifier.test.ts` (wallet code against the real backend). Screenshots not taken; Sinhala not reviewed; not run on a phone.
- **Verification request templates** (1 Dec, Sprint 3, Decision 040, `docs/verification/templates.md`): employment, KYC and age templates with DCQL (`@univault/claims-validation/templates`), migrations 0015 and 0016 (history), `GET` / `PATCH /verifier/templates`,
  `assertTemplateEnabled()`, the portal's Request templates page. Screenshots not taken; Sinhala not reviewed. Next: verification requests.
- **Verification sessions and request QR codes, part 1** (1 Dec, Sprint 3, Decision 041, `docs/api/verification-sessions-api.md`): migration 0017, `/verifier/sessions`, signed request objects with a verifier attestation, portal New verification,
  `scripts/evidence/s3-verification-request.ps1`. Screenshots not taken; Sinhala not reviewed.
- **Wallet: scanning and verifying verification requests, part 2** (1 Dec, Sprint 3, Decision 041, `docs/frontend/mobile-wallet.md` §30): `/scan/request` (who asks, claims, matching credentials, time left; Continue is a placeholder), attestation check, DCQL, `wallet-verifier.test.ts` starts
  real sessions. The wallet cannot answer yet. Not run on a phone; Sinhala not reviewed.
- **Live verification session, part 1: backend and wallet decline** (2 Dec, Sprint 3, Decision 042, `docs/api/verification-sessions-api.md` §2–§4): migration 0018 (eight states, version, history), `verification-session-lifecycle.ts`, `POST response_uri` (presentation →
  `response_received`, error → `declined`), `GET /verifier/sessions?status=` and `/:id/status?sinceVersion`, cancel from any non-final state, dev-only simulate-outcome; the wallet's Decline sends `access_denied`. Presentations are not checked yet (`verifyPresentationForSession()`);
  the portal's waiting screen is part 2. Not run on a phone.
- **Live verification session, part 2: the verifier portal** (2 Dec, Sprint 3, Decision 042, `docs/frontend/verifier-portal.md` §6): the live screen (`LiveSession`: header with a short reference, progress steps, the QR code until an answer,
  "Checking response…", panels for verified / rejected / declined / expired / cancelled, live region, focus), `useVerificationSessionStatus()` (2 s, sinceVersion, hidden tab, backoff, 401 / 404), Active verifications (`/sessions`) and `/sessions/:id`;
  the list endpoint gained `serverTime`; `scripts`: `npm run lint` in verifier-portal. Evidence guide `docs/dev-log/evidence/s3-verification-waiting-guide.md`; screenshots not taken; Sinhala not reviewed.
- **Checking presentations and the result API** (2 Dec, Sprint 3, Decisions 043 and 044, `docs/verification/presentation-verification.md`): `verifyPresentationForSession()` (five checks, 35 reason codes, fail closed, `computeOutcome()`), wired into `receiveResponse()`
  (→ verified / rejected in the same request), migration 0019 (results, disclosures for accepted results only with retention, view audit), `GET /verifier/sessions/:id/result`, `expected: true` for `age_over_18`; the dev-only simulate-outcome route is removed;
  `scripts/evidence/s3-present.mjs` (an evidence wallet). Screenshots not taken.
- **Wallet: sharing a credential** (2 Dec, Sprint 3, `docs/frontend/mobile-wallet.md` §31): consent with exactly the shared claims and values, a choice of credential, Share after `authenticate()`, presentation and KB-JWT from crypto-core, form-encoded answer with
  one retry on no answer only, four outcomes, sharings in History (claim names only); `backend/test/wallet-verifier.test.ts` checks the wallet's presentation with the backend's `verifyPresentationForSession()`. Not run on a phone; Sinhala not reviewed.
- **Verification session history, part 1: backend and seed** (2 Dec, Sprint 3, Decision 045, `docs/api/verification-sessions-api.md` §3.2–§3.3): the scope rule (officers see their own sessions) on every staff endpoint of a session, `GET /verifier/sessions/history`
  (filters, keyset cursor) and `/:id/events`, migration 0020 (indexes), 30 synthetic final sessions for Lanka Talent Bridge in `db:seed`. Next: the portal's History page.
- **Verification session history, part 2: the verifier portal** (2 Dec, Sprint 3, Decision 045, `docs/frontend/verifier-portal.md` §6.5): `/history` (table / cards, filters in the URL, Load more, admin-only Started by) and `/history/:id` (timeline with reasons, View result
  disabled until the result page), "View all history" on Active verifications, `e2e/history.spec.ts` on the seeded history. Evidence guide `docs/dev-log/evidence/s3-verification-history-guide.md`; screenshots not taken; Sinhala not reviewed.
- **Wallet QR scanner: one classifier** (2 Dec, Sprint 3, `docs/frontend/mobile-wallet.md` §23.3, `docs/security/offer-scanning.md`): `classifyScannedCode()` for every scanned or pasted string (no network, 14 fixed reasons), routing through it, the newest code replaces an open flow,
  POST `request_uri_method` and http request_uri other than the own platform refused, "This isn't a UniVault code"; `scripts/evidence/s3-qr-samples.mjs`. Not run on a phone; Sinhala not reviewed.
- **Who asks and why: the review screen** (3 Dec, Sprint 3, Decision 046, `docs/frontend/mobile-wallet.md` §30.1, `docs/security/verifier-identity.md` §1.1–§1.2, `docs/verification/templates.md` §4.2): `holderPurpose` per template and `univault_purpose`
  in the signed request (no new template version); the wallet's own purpose words ("Purpose not provided" otherwise), legal name, large name, accessible badge, mixed-alphabet caution; the profile's free-text purpose no longer shown; expired 5 s early, then nothing sent;
  Back sends nothing; tests for the network before consent (two GETs) and after Decline (one POST); name rule (`mixesScripts()`) refused by `PATCH /verifier/profile`, worded by the verifier portal. Evidence guide
  `docs/dev-log/evidence/s3-verifier-identity-guide.md`; screenshots not taken; Sinhala not reviewed; not run on a phone.
- **Selective disclosure, part 1: optional claims** (3 Dec, Sprint 3, Decision 047, `docs/verification/templates.md` §2.2.1, §3.2, `presentation-verification.md` §3.5): `required: false` with DCQL `claim_sets` (at most 3 optional), `kyc-verification` v2 (nationality optional; no
  employment v2), policy accepts any listed set (no new reason code), portal Required / Optional with an icon, wallet words for KYC v2. Issuance unchanged (every claim already its own disclosure).
- **Selective disclosure, part 2: the wallet** (3 Dec, Sprint 3, Decision 047, `docs/frontend/mobile-wallet.md` §31.1): required / optional from claim sets (unsupported shapes refused), matching on required claims, consent with switches off by default, live summary, presentation checked
  against the claim sets before signing, History with the claims actually shared; KYC v2 answered with and without the nationality against the real backend. Evidence guide `docs/dev-log/evidence/s3-selective-disclosure-guide.md`; screenshots not taken; Sinhala not reviewed; not run on a phone.
- **Authorising every share** (3 Dec, Sprint 3, Decision 048, `docs/security/wallet-authentication.md` §12, `docs/frontend/mobile-wallet.md` §31.2): `authenticateForShare()` for every share (biometric first, PIN with the unlock's attempt limits), a single-use 30 s AuthProof for the
  request's nonce, `keys.signKeyBinding()` requires it and `sign()` / `signJwt()` refuse kb+jwt; threat model; Level 2 (keys encrypted per share) not built, blocked by the live channel's unattended signatures (holder-keys.md §12). Evidence guide
  `docs/dev-log/evidence/s3-share-auth-guide.md`; screenshots not taken; Sinhala not reviewed; not run on a phone.
- **Presentation audit, conformance and the holder's outcome** (3 Dec, Sprint 3, Decision 049 amending 043, `docs/api/verification-sessions-api.md` §4.3, `docs/frontend/mobile-wallet.md` §31.3): `univault_outcome` (accepted / rejected, never a reason; declines `{}`), wallet screens "Accepted by …" / "Not accepted by …" / "Shared with …" and History accepted / rejected / shared; conformance test (node:crypto) and independent verification with `@meeco/sd-jwt` (dev only; agrees with UniVault on the valid presentation and 13 forgeries; it checks no `aud` / `nonce`); `scripts/evidence/s3-decode-presentation.mjs`; integration rejected for a revoked credential. Evidence guide
  `docs/dev-log/evidence/s3-presentation-guide.md`; screenshots not taken; Sinhala not reviewed; not run on a phone.
- **Bug fix: crash when the chosen credential is revoked during consent** (3 Dec, Sprint 3, `docs/dev-log/sprint-3.md` Issue 6, found on a device): live matching instead of `find(...)!`, "This credential is no longer valid. Choose another.", Share off until a new choice, no-match state when none remain, re-check before signing (`{ gone }`), request-flow error boundary; non-null assertions removed from `request.tsx` and `pending-request.ts`.
- **Session API audit** (3 Dec, Sprint 3, `docs/api/verification-sessions-api.md` §0, §3, §4.4): endpoint mapping (Jira `POST /verifications` = `POST /api/v1/verifier/sessions`, `GET /verifications/:id/request` = the `request_uri` with its 256-bit handle, never the session id); no code gaps; conformance test `backend/test/verification-session-conformance.test.ts` (request object vs OpenID4VP 1.0, 1,000 sessions, identical refusals, creation refusals); `scripts/evidence/s3-decode-request.mjs`. Evidence guide `docs/dev-log/evidence/s3-session-api-guide.md`; screenshots not taken.
- **Presentation response and result APIs: audit, encryption, result page** (3 Dec, Sprint 3, Decisions 050–053, `docs/api/verification-sessions-api.md`, `docs/verification/presentation-verification.md` §2.1–§2.2, `docs/security/verification-data-encryption.md`,
  `docs/frontend/verifier-portal.md` §6.6): Jira `POST /verifications/:id/response` = the `response_uri`, `GET /verifications/:id/result` = `GET /verifier/sessions/:id/result` (not renamed); limits and the 5 s time limit (`backend/test/verification-response-limits.test.ts`); disclosed claims
  encrypted with the key store's data key, migration 0021 (`backend/test/verification-data-encryption.test.ts`); the portal's result page and ONE reason-words module for all 35 codes (en, si). Evidence guide `docs/dev-log/evidence/s3-response-result-guide.md`,
  `scripts/evidence/s3-db-encrypted.mjs`; screenshots not taken; Sinhala not reviewed.
- **SD-JWT presentation verification engine: audit and hardening** (3 Dec, Sprint 3, Decisions 054–059, `docs/verification/presentation-verification.md` §0, §3, `docs/verification/verification-test-matrix.md`, `docs/security/verification-data-encryption.md` §5.1): the ten Jira
  steps audited (gaps in issuer key, signature, digests, status freshness and policy fixed); RS256 kept for credentials (HAIP ES256 future work), KB-JWT ES256; scheduled disclosure purge (054), `npm run keys:rotate-data-key` (055), key window and compromised keys
  (056, 058, migration 0022, `npm run keys:compromise`), `status_stale` (057), policy on disclosed roots (059); 38 reason codes; bug fix: a duplicate `_sd` digest crashed `verifySdJwt()` (sprint-3 Issue 8). Negative matrix (88 tests), interop with `@meeco/sd-jwt` 1.3.2 (17, no
  disagreement), Stryker once (80.92 %, not in any script), `scripts/evidence/s3-verify-benchmark.mjs` (median 2.82 ms), `s3-attack-demo.mjs`. Evidence guide `docs/dev-log/evidence/s3-verification-engine-guide.md`; screenshots not taken; Sinhala not reviewed.
- **Credential status at the verifier: evidence and per-template freshness** (4 Dec, Sprint 3, Decisions 060 and 061, `docs/verification/presentation-verification.md` §3.4, `docs/security/verification-status.md`, test matrix §8): migration 0023 (status result, source,
  checked-at, age and limit stored with every result, returned only by the result endpoint), `lookupForVerification()` (no issuer-visible record), 2 s lookup timeout, every source held to the limit, future `checkedAt` → `status_unavailable`, no soft-fail mode; template
  `maxStatusAgeSeconds` (KYC 60 s, never above the platform's 300); result page and history detail show the status at the time of verification (en, si for review); seed fix (sprint-3 Issue 9); evidence npm scripts with tsx for every TypeScript-importing evidence script,
  `npm run evidence:status-demo`. Evidence guide `docs/dev-log/evidence/s3-status-freshness-guide.md`; screenshots not taken; Sinhala not reviewed.
- **Verification events for analytics and audit** (4 Dec, Sprint 3, Decisions 062–064, `docs/analytics/verification-events.md`, `docs/security/verification-events.md`, `docs/database/database-design.md` §3.2): migration 0024 (append-only, hash-chained
  `verification_events` with 11 event types and an allow-list of columns; `verification_event_chains`), events in the same transaction as every session change, refusals (six codes) and over-limit fetches recorded without changing an answer, all failed reason codes,
  timings, the wallet's `UniVault-Wallet` header (wallet sends it on the verification calls only), daily-keyed network hints, `GET /verifier/events` (admins), `npm run analytics:export | verify-chain | generate-synthetic`, retention 180 days with checkpoints;
  carried over: database-design.md documents 0018–0024, `backend/tmp-check.mjs` (scratch) deleted, the decode-request note in the session API guide. Evidence guide `docs/dev-log/evidence/s3-verification-events-guide.md`; screenshots not taken.
- **One presentation builder** (6 Dec, Sprint 3, Decision 065, crypto-core README "createPresentation(input)", `docs/verification/verification-test-matrix.md` §9): crypto-core `createPresentation()` (selection by claim path or disclosure, parents
  added, `cnf` = the signer's key by thumbprint, typed `CreatePresentationError` codes, KB-JWT exactly `{typ,alg}` / `{iat,aud,nonce,sd_hash}`) replaces `createPresentation(names)` + `createKeyBindingJwt()`; wallet `share.ts` → `keys.keyBindingSigner()`
  (AuthProof-backed), backend tests (`test/presentations.ts`) and the evidence scripts use it; fast-check property tests (200 runs, seed 20261206), Meeco interop both ways (no disagreement), `evidence:create-presentation`, `evidence:benchmark-create`.
  Also: Decision 063 reviewed (per-day key already derived), wallet privacy text `privacy-v4` (what a check records; Sinhala needs review). Not run on a phone yet.
- **verifyPresentation in crypto-core** (6 Dec, Sprint 3, Decision 066, crypto-core README "Verifying presentations", presentation-verification.md §0.1, verification-test-matrix.md §10): crypto-core `verifyPresentation()` = the three cryptographic checks
  (`issuer_signature`, `credential_integrity`, `holder_binding`) with the backend's sub-checks and codes, a resolver for issuer keys, never throws for a bad presentation, runs on the phone; the backend's `verifyPresentationWithin()` renamed `verifyPresentationForSession()`
  and composes it (behaviour unchanged: 422 verification tests, `evidence:attacks` identical); round-trip property (200 runs) and tamper fuzz (1000 mutants, 15 kinds; seed 20261206); `presentation-layering.test.ts`; Meeco section E (one disagreement reported: a
  KB-JWT 10 min old, Meeco ±600 s vs UniVault 300 s); `evidence:verify-presentation`. Stryker not run.
- **End-to-end Employment verification testing** (7 Dec, Sprint 3, `docs/testing/e2e/employment-e2e-test-plan.md`): plan and 7 cases E2E-EMP-01…07 for a real phone (02 N/A: no optional claim in
  `employment-verification` v1; 07 uses `org:unverify -- bank-a`, no seed organisation is unverified), "only approved attributes" checked at four points (consent, History, result table, result API);
  report template `employment-e2e-test-report.md`; tester guide `docs/dev-log/evidence/s3-e2e-employment-guide.md`. Automated companion `verifier-portal/e2e/employment-verification.spec.ts` (E2E-EMP-01, -03, -06:
  the QR on screen, `scripts/evidence/verifier-wallet.mjs` checks the signed request object and answers with `createPresentation()`; requests live 30 s via `E2E_VERIFICATION_SESSION_TTL_SECONDS`, verifier e2e only).
  `npm run evidence:session-summary -- <reference>`. No backend or wallet code changed. Manual cases not run yet.
- **End-to-end KYC and age verification testing** (8 Dec, Sprint 3, `docs/testing/e2e/kyc-age-e2e-test-plan.md`): 9 cases E2E-KYC-01…06, E2E-AGE-01…03 (KYC-04 N/A: new requests use KYC v2), synthetic
  adult `KYC-REC-0004` and minor `KYC-REC-0011` (the issuer portal allows a minor: no minimum age), data minimisation at four points for KYC-02 and AGE-01, limitation "age_over_18 fixed at issuance" (expiry
  at the 18th birthday + reissue; future work ZKP / more thresholds). Automated companion `verifier-portal/e2e/kyc-age-verification.spec.ts` (6 tests; AGE-03 as its server twin `wrong_vct`; dates of birth
  relative to the run day: never a fixed date). Report `kyc-age-e2e-test-report.md`, guide `docs/dev-log/evidence/s3-e2e-kyc-age-guide.md`. No backend, wallet or portal code changed. Manual cases not run yet.
- **AI anomaly service skeleton and REST contract** (9 Dec, Sprint 4, Decisions 068–070, `docs/ai/ai-service-design.md`, `docs/api/ai-service/README.md`, `docs/security/ai-service.md`): `ai-service/` (Flask 3.1.3, pydantic 2.14.4,
  waitress 3.0.2; Python 3.13.14 on the PC), `GET /health`, `POST /score` (token, JSON, 16 KB, strict validation), the backend's error shape, JSON logs without payloads, `baseline-0` (placeholder rules: normal 0.018, each synthetic
  anomaly pattern 0.88–0.999); contract 1.0 (four JSON Schemas, 52 shared examples); `backend/test/ai-service-contract.test.ts`; `npm run ai:test | ai:lint | ai:typecheck`; `AI_SERVICE_TOKEN` placeholder in `backend/.env.example`.
  **No backend integration and no model training yet.** Evidence guide `docs/dev-log/evidence/s4-ai-service-guide.md`; screenshots not taken.
- **Dataset v1 and contract 1.1** (9 Dec, Sprint 4, Decisions 071–074, `docs/ai/dataset-v1.md`, `docs/security/credential-activity.md`): migration 0026 (`credential_activity`, event schema version 3: two credential counts and
  `device_unrecognised`), `backend/config/wallet-releases.json`, `keys:init` makes the data key `credential-activity`; contract 1.1 (four fields, 1.0 still accepted, 68 examples, four new baseline rules, service 0.2.0);
  `ai-service/pipeline/` (export → point-in-time features → synthetic traffic and episodes → combine → validate → split → save) and `ai-service/data/dataset-v1/` (31 095 rows, every scenario, CSVs committed).
  `npm run ai:dataset`. Evidence guide `docs/dev-log/evidence/s4-dataset-guide.md`; screenshots not taken.
- **Feature set v1, contract 1.2 and dataset v2** (12 Dec, Sprint 4, Decisions 075, 076, `docs/ai/features-v1.md`): migration 0027 (event schema version 4: `org_distinct_credentials_1h` = a count of distinct
  `credential_activity` hashes, `org_seconds_since_last_session`; `orgContextOf()`), contract 1.2 (two context fields, 83 examples, service 0.3.0), `pipeline/config/dataset-v2.yaml` → `data/dataset-v2/` (31 097 rows),
  `ai-service/features/` (registry of 24 features, `FeatureTransformer` with JSON params fitted on train only, `serving.py`, `python -m features.build` → `data/features-v1/` with report and charts); `/score` passes the
  vector to the scorer. ai-service 491 tests (99.04 %), backend 2142 tests (95.06 / 92.92 / 96.79 / 95.16 %). Evidence guide `docs/dev-log/evidence/s4-features-guide.md`; screenshots not taken.
- **Isolation Forest iforest-v1** (13 Dec, Sprint 4, Decisions 077-080, `docs/ai/model-iforest-v1.md`): `ai-service/model/` (54-point grid on feature set v1, PR-AUC selection, threshold = lowest score with FPR <= 1 % on validation,
  baseline-0 compared on the same rows, test split never read), `models/iforest-v1/` (model.joblib 0.59 MB committed, manifest with SHA-256, training report + charts, model card), `load_model()` (SHA-256 before joblib.load),
  `/score` serves it (`AI_MODEL_DIR`; threshold 0.6421; reasons = robust z as request fields), service 0.4.0, scikit-learn 1.10.0 + joblib 1.6.0 pinned. Validation: PR-AUC 0.768, recall 0.198 at FPR 0.0098 (baseline-0 0.791 / 0.173);
  burst and multi-verifier recall 0 (feature set v1's learned caps: TODO feature set v2). p50 4.5 ms / p95 12 ms. Evidence guide `docs/dev-log/evidence/s4-model-guide.md`; screenshots not taken.
- **Test evaluation of iforest-v1** (13 Dec, Sprint 4, Decision 081, `docs/ai/evaluation.md`): `ai-service/evaluation/` (hash-verified inputs, frozen model, Wilson + episode bootstrap CIs, McNemar, episode-level detection,
  sensitivity from validation, error analysis), stress set `data/stress-v1/` (35 687 rows, 4 intensities, month end, rush, new org profile), notebook + HTML, `docs/thesis/ai-evaluation/` (10 figures, 8 tables, report).
  Test FPR 0.0098 [0.0075, 0.0128], DR 0.138, 20 / 31 episodes; baseline-0 better (McNemar p = 0.0048); stress FPR 0.0051, DR 0.107; real FPR not estimable. Evidence guide `docs/dev-log/evidence/s4-evaluation-guide.md`; screenshots not taken.
- **AI integration in the backend** (13 Dec, Sprint 4, Decisions 082-084, migration 0028, `docs/ai/integration.md`): `ai-client.ts` (300 ms, token header, schema check, breaker 5 / 30 s / one probe), `ai-features.ts` (= the pipeline,
  parity goldens `docs/api/ai-service/golden/`, both parity tests pass), `anomaly-scoring.ts` (verified / rejected synchronous after the outcome, session_created / submission_refused in a background queue 4 / 1000), `anomaly_scored` events
  (schema version 5), result API + export only, `/health` ai block. Demo: AI up 5 / 5 normal; AI down 8 / 8 accepted Not Scored (2 unavailable, 6 circuit_open); chains OK. NFR-07 (30 runs each): added handling p50 19.2 ms, p95 29.3 ms;
  AI call 8.0 / 15.0 ms. Backend 2240 tests, 93.2 % branches. TODO: portal flag, perf:e2e wallet header, screenshots (`docs/dev-log/evidence/s4-ai-integration-guide.md`).
- **Lost-device recovery, FR-WAL-04** (13 Dec, Sprint 4, Decisions 085–087, migration 0029, `docs/security/device-recovery.md`, `docs/api/recovery-cases-api.md`): issuer-assisted recovery cases
  (`/api/v1/recovery-cases`: open, list, get, events, approve by an admin who did not open it — ONE transaction: holder keys deactivated, credentials revoked `device_lost`, replacements + offers returned once —
  refresh, cancel, lazy expiry, completed on redemption). A deactivated key is refused at issuance, on the status channel (`subscribed.deactivated`) and in a presentation (`holder_key_deactivated`, sub-check
  `holder_key_active`, only when the status is not final: verifiers of a revoked credential see `credential_revoked`). Wallet: "Deactivated — this device was reported lost" (EN + SI), never shared. SEC-RECOVERY-01.
  Demo 11 / 11 steps OK. Backend 2273 tests, 93.17 % branches. TODO: issuer-portal recovery screens, self-service (future work), screenshots (`docs/dev-log/evidence/s4-device-recovery-guide.md`), Sinhala review.
- **AI risk badges in the verifier portal** (14 Dec, Sprint 4 carry-over, Decision 088, `docs/frontend/verifier-portal.md` §6.6.1, `docs/ai/integration.md` §10): result page "Activity check" card below the banner and the checks (Normal neutral, Unusual amber,
  Not scored grey with the reason, Not checked for older results; "Score 0.81 · flagged above 0.64", model, "What is this?"), reasons from ONE module `src/anomaly/anomaly-reason-texts.ts` (holder-related fields one generic sentence, no numbers; every feature of
  feature set v1 and every request field has EN + SI words, tested); history `anomalyLabel` + `?anomaly=` (label only, scope unchanged), Activity badge column and filter (`?activity=` in the URL), compact card on the history detail; five synthetic activity checks in the
  seed history; outcome-independence property test; `e2e/activity-check.spec.ts`. Backend 2287 tests (95.11 / 93.2 / 95.84 / 95.31), portal 385 (99.65 / 99.34 / 99.29 / 99.87), 26 e2e. Evidence guide `docs/dev-log/evidence/s4-risk-badges-guide.md`; screenshots not
  taken; Sinhala not reviewed.
- **Flagged activity** (14 Dec, Decision 089, migration 0030, `docs/frontend/verifier-portal.md` §6.7, `docs/api/verifier-api.md` §6b, `docs/ai/integration.md` §11): history `anomalyScore` / `anomalyThreshold` and
  `?sort=anomaly_score` (keyset with id tie-break; portal Score column + Sort, `?sort=score`); `GET /verifier/flagged-events` (+ `/summary`) and `POST /:eventId/review` (fixed decisions and categories, append-only
  `flagged_event_reviews`); portal page `/flagged` with review dialog and the menu count; export `review_decision` / `review_category`; seed burst (…031–…035), refused submission (…036) and reviews. Backend 2317 tests
  (95.19 / 93.22 / 95.93 / 95.41), portal 412 (99.71 / 99.43 / 99.41 / 99.89), 29 e2e. Evidence guide `docs/dev-log/evidence/s4-flagged-guide.md`; screenshots not taken; Sinhala not reviewed.
- **Wallet verification history v2** (14 Dec, Decision 090, `docs/frontend/mobile-wallet.md` §31.4, `docs/security/wallet-history.md`): every attempt (shared / declined / not sent with a reason) with a verifier snapshot, purpose,
  credential and issuer, shared and withheld optional claim names; the vault's allow-list + deny-list; v1 migration ("Not recorded"); lock mid-attempt deferred to the next unlock; list (days, search, chips, badges),
  detail (View credential, Delete entry), Settings → History (retention 12 months default, Clear all). Wallet 2656 tests (61 files; 99.42 / 97.59 / 99.33 / 99.94). Evidence guide `docs/dev-log/evidence/s4-wallet-history-guide.md`; screenshots not taken;
  Sinhala not reviewed; no session reference yet (backend).
