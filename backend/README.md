# UniVault backend

Node.js + Express 5 REST API (TypeScript), serving the issuer portal, verifier
portal and mobile wallet.

## Run it

```
cd backend
npm install
copy .env.example .env      # Windows (macOS/Linux: cp .env.example .env)
npm run dev                 # http://localhost:4000/api/v1/health
```

| Script                                                                                                                       | Purpose                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                                                                                                | Start with auto-restart on file changes (tsx)                                                                                                                                                                                                                                               |
| `npm run build`                                                                                                              | Compile TypeScript to `dist/`                                                                                                                                                                                                                                                               |
| `npm start`                                                                                                                  | Run the compiled server (`dist/server.js`)                                                                                                                                                                                                                                                  |
| `npm test`                                                                                                                   | Unit, HTTP, database and server-process tests (Vitest; 934 tests, 30 files). Two projects: `fast` (parallel), then `heavy` (one file at a time)                                                                                                                                             |
| `npm run test:fast`                                                                                                          | Only the fast, in-process tests (parallel)                                                                                                                                                                                                                                                  |
| `npm run test:heavy`                                                                                                         | Only the heavy tests: real processes and on-disk PGlite (one file at a time)                                                                                                                                                                                                                |
| `npm run test:coverage`                                                                                                      | Tests with a coverage report; fails below 90 / 86 / 93 / 90 % (stmts / branches / funcs / lines)                                                                                                                                                                                            |
| `npm run typecheck`                                                                                                          | Type-check without emitting files                                                                                                                                                                                                                                                           |
| `npm run build:deps`                                                                                                         | Build `@univault/crypto-core` (`../crypto-core`)                                                                                                                                                                                                                                            |
| `npm run db:migrate`                                                                                                         | Apply new SQL migrations                                                                                                                                                                                                                                                                    |
| `npm run db:seed`                                                                                                            | Migrate, then load the synthetic organisations, staff and holders                                                                                                                                                                                                                           |
| `npm run db:inspect`                                                                                                         | Show tables, row counts and sample rows                                                                                                                                                                                                                                                     |
| `npm run db:reset`                                                                                                           | Delete the embedded development database, then migrate and seed again                                                                                                                                                                                                                       |
| `npm run db:seed:demo`                                                                                                       | **Development only.** Dashboard demo credentials of every status for Serendib Trading (needs `db:seed`, `keys:init`); skips if present, `-- --reset` removes only the demo rows and replacements made from them (also after staff reissued or revoked demo credentials); prints counts only |
| `npm run db:holder:set`                                                                                                      | **Development only.** `-- <ref> <claim> <value>`: change one existing text claim of a holder (not `employee_id` / `age_over_18`), re-validated against its schema; prints the claim name only. Run with the server stopped                                                                  |
| `npm run keys:init`                                                                                                          | Generate a signing key for every issuer and verifier, and the platform, without an active one; and the data keys `verification` (Decision 050) and `network-hint` (Decision 063) if missing                                                                                                 |
| `npm run keys:bundle`                                                                                                        | Write the active encrypted keys to `keys/issuer-keys.bundle.b64` for `ISSUER_KEYS_BUNDLE` (`--force` to replace; prints ids and kids only)                                                                                                                                                  |
| `npm run keys:rotate-platform`                                                                                               | A new platform key (signs the metadata of verifiers); the old one is retired                                                                                                                                                                                                                |
| `npm run keys:rotate-data-key`                                                                                               | A new verification data key (Decision 055): re-encrypts the stored claims in batches, keeps the old key as a retired file. **Backend stopped** (checked); file mode only; crash-safe, run again to resume; prints counts and kid prefixes only                                              |
| `npm run keys:compromise -- <issuerId> <kid>`                                                                                | Marks a RETIRED issuer key compromised (Decision 058): its credentials are refused (`issuer_key_revoked`), it leaves the JWKS; final. Rotate an active key first                                                                                                                            |
| `npm run org:verify`                                                                                                         | `-- <organisationId> [--by <name>]`: UniVault vouches for a verifier's identity; prints what was verified, recorded (docs/security/verifier-identity.md)                                                                                                                                    |
| `npm run org:unverify`                                                                                                       | The same, taking it back                                                                                                                                                                                                                                                                    |
| `npm run analytics:export -- --from <date> --to <date> --out analytics-out/events.csv`                                       | Verification events of the period (UTC days, `to` inclusive) as CSV or JSON Lines (`--format jsonl`), pseudonymised per export unless `--keep-org-ids`, plus `<out>.dictionary.json`. **Backend stopped** with PGlite (checked). Decision 062                                               |
| `npm run analytics:verify-chain`                                                                                             | Recomputes every verification-event hash chain from its checkpoint; prints OK per chain or the first broken event; exit code 1 if broken. **Backend stopped** with PGlite (checked). Decision 064                                                                                           |
| `npm run analytics:generate-synthetic -- --days 30 --orgs 5 --anomaly-rate 0.03 --seed 42 --out analytics-out/synthetic.csv` | A labelled, deterministic SYNTHETIC dataset (never written to the database), plus its dictionary; prints a summary. **Superseded** by the Python dataset pipeline (`npm run ai:dataset`, Decision 073, docs/ai/dataset-v1.md); kept working                                                 |

`dev`, `build`, `typecheck`, `test`, `test:coverage`, `keys:init` and `db:seed:demo` run
`build:deps` first (npm `pre` scripts), so crypto-core is always up to date.

**Run the tests from PowerShell** (or cmd), not Git Bash: under Git Bash,
Vitest fails in every test file because of how the drive path is reported.

## Structure

```
src/
  server.ts              entry point: loads .env, validates config, starts, shuts down
  app.ts                 Express app factory (middleware order below)
  config/env.ts          environment variables → validated, typed config (zod)
  lib/logger.ts          pino logger with secret redaction
  lib/errors.ts          AppError + helpers (badRequest, notFound, notImplemented)
  lib/passwords.ts       scrypt password hashing
  middleware/validate.ts request validation (body / query / params) with zod
  middleware/error-handler.ts  404 handler + central error handler
  auth/tokens.ts         JWT access tokens (issue / verify), one audience per portal
  auth/auth-service.ts   staff login to a portal, sessionFor() (who may use it), account lockout
  auth/middleware.ts     guards per portal: issuer (req.auth), verifier (req.verifier), any (req.session)
  routes/index.ts        mounts every router under /api/v1
  routes/schemas.ts      shared zod schemas for route parameters
  routes/health.routes.ts             GET /health
  routes/auth.routes.ts               login, me, logout (login rate limit)
  routes/staff.routes.ts              issuer portal staff list (admin)
  routes/verifier.routes.ts           verifier portal: profile, keys, templates, sessions, results and staff (Decisions 037, 039–043)
  routes/issuers.routes.ts            issuers, JWKS, key generation
  routes/holders.routes.ts            holder records
  routes/credentials.routes.ts        credential issuance (pending), preview, list (q, sort, counts), get, revoke, reissue, reissue preview, events
  routes/credential-schemas.routes.ts the schemas this issuer may issue (GET /credential-schemas)
  routes/dev.routes.ts                DEV ONLY (temporary): simulated redemption and expiry
  routes/credential-offers.routes.ts  QR offers, status, cancel
  routes/recovery-cases.routes.ts     lost-device recovery cases: open, list, read, audit, approve (four eyes), refresh, cancel
  routes/openid4vci.routes.ts         PUBLIC wallet issuance: .well-known metadata, token, nonce, credential (OAuth errors)
  routes/dashboard.routes.ts          issuer dashboard summary (officer/admin, own issuer, no-store)
  routes/status.routes.ts             PUBLIC credential status (open CORS, rate limit, no-store)
  routes/issuer-status.routes.ts      PUBLIC signed batch status for wallets (POST <issuer>/status)
  routes/verifications.routes.ts      PUBLIC side of verification sessions: request_uri, response_uri (Decisions 041, 042)
  services/issuer-keys.service.ts  key generation, rotation, JWKS publication
  services/holders.service.ts      holder records (schema-validated, issuer-scoped)
  services/credentials.service.ts  pending credentials, expiry rules, signCredential (SD-JWT),
                                   revoke, reissue (supersede) + reissue preview (prepareReissue), status history
  services/credential-offers.service.ts  pre-authorised offers (hash only), status + reason, cancel, findOfferByCode
  services/recovery-cases.service.ts  recovery cases (Decisions 085-087): one-transaction approval, lazy expiry, audit
  services/openid4vci.service.ts   code -> DPoP-bound access token, nonces, key proof -> signed credential (hashes only)
  services/openid4vci-metadata.service.ts  issuer, authorization server and jwt-vc-issuer metadata
  services/credential-proof.ts     the OpenID4VCI key proof (jwt, ES256)
  services/dpop-proof.ts           the DPoP proof (RFC 9449, ES256; Decision 031)
  services/credential-schemas.ts   loads docs/schemas and validates claims (rules and messages
                                   from @univault/claims-validation, shared with the portal)
  services/credential-status.ts    effectiveStatus() + its SQL twin effectiveStatusCondition(), public lookups
  services/status-response.ts      the signed batch answer (JWS by the issuer's active key; Decision 033)
  services/organisation-staff.service.ts  the staff of one organisation in one portal
  routes/verifier-metadata.routes.ts  PUBLIC identity of verifiers, platform keys (Decision 039)
  services/verifier-profile.service.ts    how a verifier presents itself; the re-verification rule; setVerification()
  services/templates.service.ts           which verification templates an organisation uses; assertTemplateEnabled() (Decision 040)
  services/verifier-keys.service.ts       ES256 keys of verifiers and the platform
  services/verifier-metadata.service.ts   what the platform says about a verifier, plain and signed
  services/request-object.ts              signRequestObject() with the platform's attestation
  services/verification-sessions.service.ts  verification sessions and their request objects (Decision 041)
  services/verification-session-lifecycle.ts THE status transitions of sessions: table, conditional updates, lazy expiry (Decision 042)
  services/presentation-verification.ts      THE check of a presentation: five checks, 39 reason codes, computeOutcome(), limits and the 5 s time limit, RS256 + key windows, status freshness (Decisions 043, 044, 053, 056–059)
  services/disclosure-purge.ts               the scheduled retention purge (VERIFICATION_PURGE_INTERVAL_MINUTES, Decision 054), also of verification events
  services/verification-events.ts            THE insert of verification events (allow-list, hash chain), network hints, chain check, purge (Decisions 062–064)
  services/verification-events-api.ts        GET /verifier/events: the organisation's events, cursor (Decision 062); never the credential counts
  services/flagged-events.ts                 GET /verifier/flagged-events (+ summary) and reviews (Decision 089): latest score suspicious, scope, append-only reviews
  services/credential-activity.ts            keyed daily credential hashes → the two credential counts of an event, 24 h purge (Decision 071)
  services/ai-features.ts                    THE AI score request of a stored event (contract 1.2), = the dataset pipeline's definitions (Decision 084)
  services/ai-client.ts                      THE client of the AI service: timeout, token header, JSON Schema check, circuit breaker (Decision 082)
  services/anomaly-scoring.ts                synchronous scoring of verified / rejected, background queue for the rest, /health view (Decisions 082, 083)
  services/wallet-releases.ts                the released wallet versions (config/wallet-releases.json) → device_unrecognised (Decision 072)
  analytics/                                 analytics:* commands (cli.ts), dataset columns and dictionary (dataset.ts), synthetic generator (synthetic.ts)
  services/data-key-rotation.ts              keys:rotate-data-key: re-encryption in batches under a new data key (Decision 055)
  services/disclosure-cipher.ts              AES-256-GCM sealing of disclosed claims, AAD = session id (Decision 050)
  services/verification-results.service.ts   results, disclosures (accepted only, retention, encrypted), the result view and its audit (Decisions 043, 050)
  services/verification-history.ts           the history of final sessions (filters, keyset cursor) and a session's events (Decision 045)
  services/dashboard.service.ts    dashboard counts (one aggregate query) and recent activity
  db/schema.ts           Drizzle table definitions and relations
  db/client.ts           database connection (embedded PGlite or PostgreSQL server)
  db/migrate.ts          SQL migration runner
  db/seed.ts             loads seed-data/ (issuers, verifiers, staff, holders)
  db/seed-demo.ts        DEV ONLY: dashboard demo credentials (db:seed:demo), --reset
  db/dev-holder-update.ts  DEV ONLY: change one holder claim (db:holder:set)
  db/cli.ts              db:*, db:seed:demo, db:holder:set, keys:init, keys:bundle, keys:rotate-data-key and keys:compromise commands
  events/                live status channel for wallets (WebSocket): status-events (publisher), subscription-proof,
                         events-server (Decision 034)
  keys/key-store.ts      the ONLY owner of private keys and data keys (file or env bundle, decrypt once)
  keys/startup-check.ts  start-up key check (strict in production)
config/                  wallet-releases.json: released wallet versions per platform (add a release before it reaches holders)
migrations/              versioned SQL migrations (source of truth for the schema)
seed-data/               synthetic test data (scripts/generate-synthetic-data.mjs)
test/                    config, HTTP (supertest), database and server-process tests; wallet-receive.test.ts and
                         wallet-sync.test.ts run the wallet's own code against the real backend: skipped with a message when wallet/
                         dependencies are not installed (npm install in wallet/)
```

**Middleware order:** request ID + logging → security headers (helmet) → CORS →
OpenID4VCI (own body parsers, OAuth errors) → JSON body (size-limited) → `/api/v1` routes → 404 → error handler.

## API routes (`/api/v1`)

| Method | Path                                                                                                                           | Access                | Status                                                                                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`                                                                                                                      | Public                | ✅ Implemented                                                                                                                                                                      |
| POST   | `/auth/login`                                                                                                                  | Public                | ✅ Implemented (rate-limited)                                                                                                                                                       |
| GET    | `/auth/me`                                                                                                                     | Login                 | ✅ Implemented                                                                                                                                                                      |
| POST   | `/auth/logout`                                                                                                                 | Login                 | ✅ Implemented                                                                                                                                                                      |
| GET    | `/staff`                                                                                                                       | Admin                 | ✅ Implemented                                                                                                                                                                      |
| GET    | `/verifier/profile`                                                                                                            | Verifier login        | ✅ Implemented                                                                                                                                                                      |
| PATCH  | `/verifier/profile`                                                                                                            | Verifier admin        | ✅ Implemented                                                                                                                                                                      |
| GET    | `/verifier/staff`                                                                                                              | Verifier admin        | ✅ Implemented                                                                                                                                                                      |
| GET    | `/verifier/profile/history`                                                                                                    | Verifier login        | ✅ Implemented                                                                                                                                                                      |
| GET    | `/verifier/keys`                                                                                                               | Verifier login        | ✅ Implemented                                                                                                                                                                      |
| POST   | `/verifier/keys`                                                                                                               | Verifier admin        | ✅ Implemented                                                                                                                                                                      |
| GET    | `/verifier/templates`                                                                                                          | Verifier login        | ✅ Implemented                                                                                                                                                                      |
| PATCH  | `/verifier/templates/:templateId`                                                                                              | Verifier admin        | ✅ Implemented                                                                                                                                                                      |
| POST   | `/verifier/sessions`                                                                                                           | Verifier login        | ✅ Implemented                                                                                                                                                                      |
| GET    | `/verifier/sessions?status=active\|recent`                                                                                     | Verifier login        | ✅ Implemented (Decision 042)                                                                                                                                                       |
| GET    | `/verifier/sessions/:sessionId`                                                                                                | Verifier login        | ✅ Implemented                                                                                                                                                                      |
| GET    | `/verifier/sessions/:sessionId/status`                                                                                         | Verifier login        | ✅ Implemented (`?sinceVersion` → 204; rate-limited per staff member)                                                                                                               |
| GET    | `/verifier/sessions/history`                                                                                                   | Verifier login        | ✅ Implemented (Decision 045: filters, cursor; admin = organisation, officer = own; Decision 088: `anomalyLabel`, `?anomaly=`; Decision 089: `anomalyScore`, `?sort=anomaly_score`) |
| GET    | `/verifier/sessions/:sessionId/events`                                                                                         | Verifier login        | ✅ Implemented (status changes, reason codes only)                                                                                                                                  |
| GET    | `/verifier/sessions/:sessionId/result`                                                                                         | Verifier login        | ✅ Implemented (Decisions 043, 050, 082: checks, claims of an accepted result until the retention ends, encrypted at rest; the advisory `anomaly`; views audited)                   |
| POST   | `/verifier/sessions/:sessionId/cancel`                                                                                         | Verifier login        | ✅ Implemented                                                                                                                                                                      |
| GET    | `/verifier/events`                                                                                                             | Verifier admin        | ✅ Implemented (Decision 062: own organisation's verification events, filters, cursor, max 100; no network hint or hashes)                                                          |
| GET    | `/verifier/flagged-events`, `/verifier/flagged-events/summary`                                                                 | Verifier login        | ✅ Implemented (Decision 089: suspicious events with reviews; admin = organisation, officer = own sessions' events; `newCount`)                                                     |
| POST   | `/verifier/flagged-events/:eventId/review`                                                                                     | Verifier login        | ✅ Implemented (Decision 089: decision + category from fixed lists, append-only; officer only for own sessions' events)                                                             |
| GET    | `/verifications/:handle/request`                                                                                               | Public                | ✅ Implemented (rate-limited)                                                                                                                                                       |
| POST   | `/verifications/:handle/response`                                                                                              | Public                | ✅ Implemented: presentation checked at once → `verified` / `rejected`, error → `declined`                                                                                          |
| GET    | `/.well-known/univault-verifier/api/v1/verifiers/:id` (no prefix)                                                              | Public                | ✅ Implemented (JSON, or signed)                                                                                                                                                    |
| GET    | `/.well-known/univault-platform` (no prefix)                                                                                   | Public                | ✅ Implemented                                                                                                                                                                      |
| GET    | `/issuers`                                                                                                                     | Public                | ✅ Implemented                                                                                                                                                                      |
| GET    | `/issuers/:issuerId/keys`                                                                                                      | Public                | ✅ Implemented                                                                                                                                                                      |
| GET    | `/issuers/:issuerId/signing-keys`                                                                                              | Admin (own)           | ✅ Implemented                                                                                                                                                                      |
| POST   | `/issuers/:issuerId/keys`                                                                                                      | Admin (own)           | ✅ Implemented                                                                                                                                                                      |
| GET    | `/holders`, `/holders/:holderId`                                                                                               | Login                 | ✅ Implemented                                                                                                                                                                      |
| POST   | `/holders`                                                                                                                     | Login                 | ✅ Implemented                                                                                                                                                                      |
| PATCH  | `/holders/:holderId`                                                                                                           | Login                 | ✅ Implemented                                                                                                                                                                      |
| POST   | `/credentials`                                                                                                                 | Officer or admin      | ✅ Implemented (creates **pending**; optional `validUntil`)                                                                                                                         |
| POST   | `/credentials/preview`                                                                                                         | Officer or admin      | ✅ Implemented (same path as issuance, writes nothing)                                                                                                                              |
| GET    | `/credential-schemas`                                                                                                          | Officer or admin      | ✅ Implemented (the issuer type's schema, from the files)                                                                                                                           |
| GET    | `/credentials`, `/credentials/:credentialId`                                                                                   | Login                 | ✅ Implemented (list: `q`, `sort`, `hasActiveOffer`, tab `counts`; detail adds `activeOffer`: id + expiry only)                                                                     |
| POST   | `/credentials/:credentialId/revoke`                                                                                            | Admin                 | ✅ Implemented (pending or valid, incl. expired)                                                                                                                                    |
| POST   | `/credentials/:credentialId/reissue`                                                                                           | Officer or admin      | ✅ Implemented (supersedes, new pending; expired = renewal)                                                                                                                         |
| POST   | `/credentials/:credentialId/reissue/preview`                                                                                   | Officer or admin      | ✅ Implemented (same checks as reissue, writes nothing)                                                                                                                             |
| GET    | `/credentials/:credentialId/events`                                                                                            | Officer or admin      | ✅ Implemented (status history)                                                                                                                                                     |
| POST   | `/credential-offers`                                                                                                           | Officer or admin      | ✅ Implemented (one-time QR offer)                                                                                                                                                  |
| GET    | `/credential-offers/:offerId`                                                                                                  | Login                 | ✅ Implemented (status, reason, `serverTime`)                                                                                                                                       |
| POST   | `/credential-offers/:offerId/cancel`                                                                                           | Officer or admin      | ✅ Implemented (active only, else 409 `OFFER_NOT_ACTIVE`)                                                                                                                           |
| POST   | `/recovery-cases`                                                                                                              | Officer or admin      | ✅ Implemented (lost device: credentials, identity-check method, short reference; Decision 085)                                                                                     |
| GET    | `/recovery-cases`, `/recovery-cases/:caseId`, `/recovery-cases/:caseId/events`                                                 | Officer or admin      | ✅ Implemented (list `status`, `cursor`; no personal data; the audit)                                                                                                               |
| POST   | `/recovery-cases/:caseId/approve`                                                                                              | Admin, not the opener | ✅ Implemented (one transaction: revoke `device_lost`, keys deactivated, replacements + offers returned once)                                                                       |
| POST   | `/recovery-cases/:caseId/offers/:credentialId/refresh`                                                                         | Admin                 | ✅ Implemented (after the offer expired unredeemed)                                                                                                                                 |
| POST   | `/recovery-cases/:caseId/cancel`                                                                                               | Opener or admin       | ✅ Implemented (while opened)                                                                                                                                                       |
| GET    | `/dashboard/summary`                                                                                                           | Officer or admin      | ✅ Implemented (own issuer from the token, `no-store`)                                                                                                                              |
| GET    | `/.well-known/{openid-credential-issuer,oauth-authorization-server,jwt-vc-issuer}/api/v1/issuers/:issuerId` (at the host root) | Public                | ✅ Implemented (cacheable 5 min)                                                                                                                                                    |
| POST   | `/issuers/:issuerId/token`                                                                                                     | Public (code)         | ✅ Implemented (OAuth errors, rate limited, `no-store`)                                                                                                                             |
| POST   | `/issuers/:issuerId/nonce`                                                                                                     | Public                | ✅ Implemented (single use, 5 min)                                                                                                                                                  |
| POST   | `/issuers/:issuerId/credential`                                                                                                | Access token          | ✅ Implemented (key proof, signs; at most 3 deliveries to the same key, Decision 032)                                                                                               |
| GET    | `/status/:credentialId`                                                                                                        | Public                | ✅ Implemented (any origin, rate limited, `no-store`)                                                                                                                               |
| POST   | `/issuers/:issuerId/status`                                                                                                    | Public                | ✅ Implemented (nonce, 1–50 ids, signed `application/jwt`, rate limited, `no-store`)                                                                                                |
| WS     | `/issuers/:issuerId/events`                                                                                                    | Holder key            | ✅ Implemented (subscribe with a proof per credential; `status-changed` + id only)                                                                                                  |
| POST   | `/dev/credentials/:credentialId/simulate-redemption`                                                                           | Admin (own)           | **Dev only**, mounted only if `DEV_SIMULATE_REDEMPTION=true`                                                                                                                        |
| POST   | `/dev/credentials/:credentialId/simulate-expiry`                                                                               | Admin (own)           | **Dev only**, same flag (temporary, removed once the wallet flow is verified on a phone)                                                                                            |

Credentials are **signed when the wallet redeems its offer** (`docs/api/openid4vci-api.md`), by
`signCredential()` in `services/credentials.service.ts`; `POST /credentials`
only creates the pending record. `POST /credential-offers` turns it into a one-time
QR offer. Revoke and reissue invalidate a credential's open offers, and every status
change is recorded in `credential_status_events` (Decision 012). Verifiers check a
credential with the public `GET /status/:credentialId` (Decision 013), wallets theirs with the signed
`POST /issuers/:issuerId/status` (Decision 033); an open wallet is told when to ask by the WebSocket
`/issuers/:issuerId/events` (Decision 034, `docs/api/status-events-api.md`). See
`docs/api/credentials-api.md`, `docs/api/credential-offers-api.md` and
`docs/api/status-api.md`.

**Dashboard** (`GET /dashboard/summary`, `docs/api/dashboard-api.md`): counts for the token's
issuer from one aggregate query, with the same expiry rule as `effectiveStatus()`:

| Count                  | Definition                                                  |
| ---------------------- | ----------------------------------------------------------- |
| `issued`               | signed (`issued_at IS NOT NULL`)                            |
| `active`               | issued and effective status `valid` (`now < expires_at`)    |
| `revoked`              | issued and status `revoked`                                 |
| `superseded`           | issued and status `superseded`                              |
| `expired`              | issued and effective status `expired` (`expires_at <= now`) |
| `awaitingWallet`       | status `pending`                                            |
| `expiringSoon`         | active and `expires_at < now + 30 days`                     |
| `holders`              | holder records of the issuer                                |
| `holder_change_events` | who changed which fields of a holder record (names only)    |

A credential revoked while pending is in none of the issued counts. Invariant:
`issued = active + revoked + superseded + expired`. Plus the last 10 status events (reason
codes and staff names only, never notes or claims).

**Demo data:** `npm run db:seed:demo` (development only) fills Serendib Trading with 8 active
(3 expiring within 30 days), 3 pending with open offers, 1 revoked after signing, 1 revoked
while pending, 1 superseded and 1 expired credential, through the real services. It is
idempotent; `-- --reset` removes only those rows, plus any credential chained to them through
`replaces_credential_id` (a staff member's reissue of a demo credential) with its offers and
events; nothing else (Decision 017).

Planned routes already validate their input. Each returns `501 NOT_IMPLEMENTED`
with the sprint it is planned for, until its handler is written.

## Error format

Every error, from validation to unknown routes to crashes, has the same shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [
      { "path": "credentialType", "message": "Invalid option…", "code": "invalid_value" }
    ],
    "requestId": "39759dee-ef4e-4d46-b208-cf678bcdfcfd"
  }
}
```

**Codes:**

| Code                      | Status |
| ------------------------- | ------ |
| `VALIDATION_ERROR`        | 400    |
| `INVALID_JSON`            | 400    |
| `CORS_ORIGIN_NOT_ALLOWED` | 403    |
| `NOT_FOUND`               | 404    |
| `RATE_LIMITED`            | 429    |
| `PAYLOAD_TOO_LARGE`       | 413    |
| `NOT_IMPLEMENTED`         | 501    |
| `INTERNAL_ERROR`          | 500    |

Feature-specific codes (for example `HOLDER_NOT_FOUND`, `ACTIVE_CREDENTIAL_EXISTS`,
`ISSUER_KEY_MISSING`, `ACCOUNT_LOCKED`) are listed in each API document in `docs/api/`
and `docs/security/`.

In production, internal error messages and stack traces are never returned.
They are only logged.

## Configuration

**Where settings come from:** all settings are read from environment variables
(`backend/.env` locally) and validated at start-up by `src/config/env.ts`.

**Invalid values:** the server refuses to start and lists the problem variable
names, never their values.

**Production:** `JWT_SECRET`, `ISSUER_KEY_PASSPHRASE` (at least 20 characters, not
the development value from `.env.example`) and `DATABASE_URL` are required;
`ISSUER_KEY_SOURCE=env` also needs `ISSUER_KEYS_BUNDLE`.

**Issuer key settings:**

| Variable                     | Default                                | Meaning                                                                     |
| ---------------------------- | -------------------------------------- | --------------------------------------------------------------------------- |
| `ISSUER_KEYS_DIR`            | `./keys`                               | Encrypted key files (file mode), git-ignored                                |
| `ISSUER_KEY_PASSPHRASE`      | development value                      | Decrypts the keys (both modes)                                              |
| `ISSUER_KEY_SOURCE`          | `file`                                 | `file` or `env`                                                             |
| `ISSUER_KEYS_BUNDLE`         | –                                      | env mode: base64 bundle from `npm run keys:bundle` (host secret)            |
| `ISSUER_KEYS_STRICT_STARTUP` | `false` (`true` in production, forced) | Exit at start-up if any active key fails its check                          |
| `KEY_RETRY_BACKOFF_SECONDS`  | `30`                                   | Seconds a failed key load is remembered before signing retries (0 = always) |

**Live status channel** (`docs/api/status-events-api.md`; **hosting needs WebSocket support**, and a proxy must keep idle connections for more than 30 s):

| Variable                        | Default | Meaning                                                                                       |
| ------------------------------- | ------- | --------------------------------------------------------------------------------------------- |
| `EVENTS_MAX_CONNECTIONS_PER_IP` | `20`    | Open connections per client IP. Behind a proxy every wallet has the proxy's address: raise it |
| `EVENTS_MAX_CONNECTIONS`        | `1000`  | Open connections in total                                                                     |

It works within one server process: several need a broker behind the `StatusEvents` interface.

**Verification events** (Decisions 062–064, `docs/analytics/verification-events.md`):

| Variable                            | Default | Meaning                                                                                                                 |
| ----------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| `VERIFICATION_EVENT_RETENTION_DAYS` | `180`   | Days events are kept (1–3650); purged at start-up and every `VERIFICATION_PURGE_INTERVAL_MINUTES`, checkpoint per chain |

`credential_activity` rows (Decision 071) are kept 24 hours (fixed), purged at start-up, by the same scheduler and before every insert;
their key is the key store data key `credential-activity` (`npm run keys:init`).

**AI anomaly scoring** (Decisions 082–084, `docs/ai/integration.md`; advisory only: a score never changes an outcome):

| Variable                       | Default                                     | Meaning                                                                                     |
| ------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `AI_SERVICE_URL`               | – (`.env.example`: `http://127.0.0.1:5001`) | The AI service; loopback in development; production refuses plain `http://` to another host |
| `AI_SERVICE_TOKEN`             | –                                           | SECRET, the same as in `ai-service/.env` (32–256 printable characters); `.env` only         |
| `AI_SCORING_ENABLED`           | on in development when URL and token set    | `false` = every result Not Scored (`disabled`); `true` requires URL and token               |
| `AI_SERVICE_TIMEOUT_MS`        | `300`                                       | One `/score` call; later = Not Scored (`timeout`)                                           |
| `AI_CIRCUIT_FAILURE_THRESHOLD` | `5`                                         | Consecutive failures that open the circuit breaker                                          |
| `AI_CIRCUIT_OPEN_MS`           | `30000`                                     | How long it stays open before one probe call                                                |
| `AI_HEALTH_PROBE_INTERVAL_MS`  | `60000`                                     | How often `/health`'s `ai` block asks the service's `/health`                               |

Run both: [integration.md §8](../docs/ai/integration.md). `/health` then has `ai: { status: "ok", modelVersion: "iforest-v1", circuit: "closed" }`.

**`.env.example`:** see `backend/.env.example` for every variable.

## CORS and logging

- **CORS:** only origins in `CORS_ORIGINS` (the two portals) may call the API
  from a browser. Requests with no `Origin` header (the mobile wallet,
  server-to-server) are allowed.
- **Request IDs:** every request gets an `X-Request-ID` header, which appears in
  the response, the logs and error bodies.
- **Logs:** coloured and readable in development, JSON in production.
- **Redaction:** authorisation headers, cookies, passphrases, private keys (also
  encrypted PEM and the key bundle), `JWT_SECRET`, the configuration object and
  tokens are redacted from logs.

## Database

PostgreSQL. In development and tests it runs **embedded** (PGlite), with
nothing to install:

- **Development:** `DATABASE_URL=pglite://./.data/univault`, kept in
  `backend/.data/`, which is git-ignored.
- **Tests:** an in-memory database.
- **Deployment:** set `DATABASE_URL=postgres://…` (e.g. Neon or Supabase).
  Production refuses the embedded database.

The server applies new migrations at start-up (`DB_AUTO_MIGRATE=true`), then
checks every active issuer key (`issuer keys loaded: n/n`). `/health` reports
`"database": "up"` and `"keys": { "status", "activeKeys", "loaded" }` (counts
only); either problem makes it `503 degraded`. Without a reachable database the
keys can't be counted and the block is `"keys": { "status": "unknown" }`.

See `docs/database/database-design.md` for the ER diagram and the rules each
table enforces.

## Authentication

Staff log in with `POST /api/v1/auth/login` `{ email, password, portal }`, where `portal` is `issuer` or `verifier`
(Decision 037), and send the returned token as `Authorization: Bearer <token>`. A token works in its own portal only. The
holder, credential, offer, staff and key-management routes require a login to the issuer portal, `/verifier/…` one to the
verifier portal:

- **Officers:** can issue and reissue credentials.
- **Admins:** can also revoke credentials, manage keys and list staff.
- **Verifier officers** read the verifier profile; **verifier admins** also change it and list verifier staff.
- **Isolation:** staff can only act for their own organisation, with a role for the portal and the organisation's capability.

**Security measures:**

- account lockout after repeated failures
- a per-IP rate limit on login attempts
- the same error for every failed login, so accounts can't be discovered
- role and active status re-checked on every request

See `docs/security/issuer-staff-authentication.md`.

**Development logins** (after `npm run db:seed`): `admin@…` / `officer@…` for each
organisation, with password `UniVault-Dev-2026!` (or `SEED_STAFF_PASSWORD`). All of them, with the portals they open:
[seed-data/README.md](seed-data/README.md).

## Issuer signing keys

```
npm run keys:init      # one key per issuer (needs ISSUER_KEY_PASSPHRASE in .env)
npm run keys:bundle    # encrypted active keys -> keys/issuer-keys.bundle.b64 (env mode)
```

- **Key store:** `src/keys/key-store.ts` is the **only** code that touches private
  keys. It decrypts each key once, checks its kid and public key, and caches the
  `KeyObject`. Any key problem gives `503 ISSUER_KEY_UNAVAILABLE`.
- **Private keys:** encrypted, stored in `keys/` (git-ignored) or deployed in
  `ISSUER_KEYS_BUNDLE`. Unencrypted keys are refused.
- **Public keys:** published at `GET /api/v1/issuers/:issuerId/keys` as a JWK Set.
- **Rotation:** admins can rotate a key with `POST /api/v1/issuers/:issuerId/keys`
  (file mode; `409 KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE` in env mode).
- See `docs/security/issuer-key-management.md`.

The backend uses `@univault/crypto-core` (`file:../crypto-core`). `npm run dev`,
`npm test` and `npm run build` rebuild it automatically first.

See `docs/api/issuer-keys-api.md`.
