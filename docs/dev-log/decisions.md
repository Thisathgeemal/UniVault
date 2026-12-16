# UniVault design decisions

Numbered record of the significant design decisions in UniVault. Each entry gives the context,
the options considered, the decision, the reason and the consequences, and links to the
requirements, design docs and evidence behind it. Numbers are permanent: a decision is never
renumbered, and a decision that is replaced is marked as superseded rather than deleted.

**Status values:** `Accepted` (agreed and in force). Until 29 Nov 2026 a new decision was `Draft –
review` or `Proposed` first; design decisions are now delegated to the author, so new ones are written as
`Accepted` with the date.

[Back to the dev-log index](README.md)

## Decision index

| #                                                                                                                                                                   | Decision                                                                                                                                                | Date            | Sprint                   | Status                   | Related requirements                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------ | ------------------------ | ------------------------------------------------------------- |
| [001](#decision-001-typescript-for-all-javascript-components)                                                                                                       | TypeScript for all JavaScript components                                                                                                                | Mon 16 Nov 2026 | S1                       | Accepted                 | None (development tooling)                                    |
| [002](#decision-002-root-level-eslint-9-and-prettier-ruff-for-ai-service)                                                                                           | Root-level ESLint 9 and Prettier; Ruff for ai-service                                                                                                   | Mon 16 Nov 2026 | S1                       | Accepted                 | None (development tooling)                                    |
| [003](#decision-003-sd-jwt-vc-flat-claim-layout-instead-of-json-ld)                                                                                                 | SD-JWT VC flat claim layout (W3C VC model); subject claims selectively disclosable                                                                      | Tue 17 Nov 2026 | S1                       | Accepted                 | FR-ISS-01, FR-ISS-02, FR-VER-01, FR-VER-03, FR-BAK-01, NFR-01 |
| [004](#decision-004-data-minimisation-in-credential-schemas)                                                                                                        | Data minimisation in the credential schemas                                                                                                             | Tue 17 Nov 2026 | S1                       | Accepted                 | FR-ISS-01, FR-VER-03, NFR-08                                  |
| [005](#decision-005-derived-age_over_18-claim-and-under-18-handling)                                                                                                | Derived `age_over_18` claim and under-18 handling                                                                                                       | Tue 17 Nov 2026 | S1                       | Accepted                 | FR-ISS-01, FR-ISS-03, FR-VER-03, NFR-08                       |
| [006](#decision-006-sd-jwt-library-selection-sd-jwtcore)                                                                                                            | SD-JWT library: `@sd-jwt/core` pinned to 0.25.0                                                                                                         | Thu 19 Nov 2026 | S1                       | Accepted                 | FR-ISS-02, FR-VER-02, FR-WAL-06, NFR-01                       |
| [007](#decision-007-es256-for-holder-key-binding)                                                                                                                   | ES256 for holder key binding; issuer signatures stay RS256                                                                                              | Thu 19 Nov 2026 | S1                       | Accepted                 | NFR-01, FR-WAL-06, FR-VER-02                                  |
| [008](#decision-008-postgresql-with-embedded-pglite-for-development-and-hand-written-migrations)                                                                    | PostgreSQL, with embedded PGlite for development and hand-written migrations                                                                            | Fri 20 Nov 2026 | S1                       | Accepted                 | FR-ISS-01, FR-ISS-02, FR-ISS-03, FR-WAL-05, FR-BAK-01, NFR-08 |
| [009](#decision-009-issuer-staff-authentication-jwt-database-re-check-and-lockout)                                                                                  | Issuer staff authentication (JWT, database re-check and lockout)                                                                                        | Fri 20 Nov 2026 | S1                       | Accepted                 | FR-ISS-01, NFR-06, NFR-08                                     |
| [010](#decision-010-credential-signing-deferred-to-wallet-redemption-holder-binding)                                                                                | Credential signing deferred to wallet redemption (holder binding)                                                                                       | Fri 20 Nov 2026 | S1                       | Accepted                 | FR-ISS-01, FR-ISS-02, NFR-01, NFR-06, NFR-08                  |
| [011](#decision-011-openid4vci-pre-authorised-code-offer-format)                                                                                                    | OpenID4VCI pre-authorised code offer format                                                                                                             | Fri 20 Nov 2026 | S1                       | Accepted                 | FR-ISS-01, NFR-01, NFR-06, NFR-08                             |
| [012](#decision-012-reissue-supersedes-immediately-status-changes-recorded-as-append-only-events)                                                                   | Reissue supersedes immediately; status changes recorded as append-only events                                                                           | Tue 24 Nov 2026 | S2 (Sprint 1 carry-over) | Accepted                 | FR-ISS-03, FR-BAK-01, NFR-06, NFR-08                          |
| [013](#decision-013-per-credential-status-endpoint-ietf-token-status-list-as-future-work)                                                                           | Per-credential status endpoint; IETF Token Status List as future work                                                                                   | Tue 24 Nov 2026 | S2 (Sprint 1 carry-over) | Accepted                 | FR-VER-02, FR-WAL-05, FR-ISS-03, FR-BAK-01, NFR-06, NFR-08    |
| [014](#decision-014-encrypted-key-file-or-encrypted-env-bundle-decrypted-once-in-a-central-key-store-kmshsm-as-future-work)                                         | Encrypted key file or encrypted env bundle, decrypted once in a central key store; KMS/HSM as future work                                               | Tue 24 Nov 2026 | S2 (Sprint 1 carry-over) | Accepted                 | NFR-01, FR-ISS-02, NFR-08                                     |
| [015](#decision-015-frontend-stack-react--vite--ts-react-router-tanstack-query-tailwind--shadcnui-react-i18next-shared-portal-ui-package)                           | Frontend stack: React + Vite + TS, React Router, TanStack Query, Tailwind + shadcn/ui, react-i18next, shared portal-ui package                          | Tue 24 Nov 2026 | S2 (Sprint 1 carry-over) | Accepted                 | NFR-02, NFR-04, NFR-05, NFR-08, FR-ISS-01                     |
| [016](#decision-016-staff-token-in-memory--sessionstorage-never-localstorage-httponly-cookie-as-future-work)                                                        | Staff token in memory + sessionStorage, never localStorage; httpOnly cookie as future work                                                              | Tue 24 Nov 2026 | S2 (Sprint 1 carry-over) | Accepted                 | NFR-02, NFR-04, NFR-05, NFR-08, FR-ISS-01                     |
| [017](#decision-017-dashboard-demo-data-via-the-real-services-marked-by-an-inactive-staff-account-reset-lifts-the-append-only-guard-in-one-transaction)             | Dashboard demo data via the real services, marked by an inactive staff account; reset lifts the append-only guard in one transaction                    | Wed 25 Nov 2026 | S2                       | Accepted                 | FR-ISS-01, FR-ISS-03, NFR-08                                  |
| [018](#decision-018-one-shared-claims-validation-package-the-portal-precompiles-the-schemas-at-build-time)                                                          | One shared claims-validation package; the portal precompiles the schemas at build time                                                                  | Thu 26 Nov 2026 | S2                       | Accepted                 | FR-ISS-01, NFR-02, NFR-05, NFR-08                             |
| [019](#decision-019-issuance-form-is-read-only-and-previewed-server-side)                                                                                           | Issuance form is read-only and previewed server-side; schema limited by issuer type                                                                     | Thu 26 Nov 2026 | S2 (Sprint 1 carry-over) | Accepted                 | FR-ISS-01, FR-ISS-02, FR-WAL-06                               |
| [020](#decision-020-portrait-embedded-in-the-credential-size-limited-and-selectively-disclosable)                                                                   | Portrait embedded in the credential, size-limited (40 KB) and selectively disclosable                                                                   | Thu 26 Nov 2026 | S2 (Sprint 1 carry-over) | Accepted                 | NFR-03, NFR-06, NFR-08, FR-WAL-06                             |
| [021](#decision-021-pre-authorised-code-kept-only-in-portal-memory-qr-never-re-shown)                                                                               | Pre-authorised code kept only in portal memory; QR never re-shown; tx_code deferred                                                                     | Thu 26 Nov 2026 | S2 (Sprint 1 carry-over) | Accepted                 | FR-ISS-01, NFR-06, NFR-08                                     |
| [022](#decision-022-expo-router--expo-go-for-sprint-2-development-build-when-push-notifications-or-os-level-offer-links-are-needed)                                 | Expo Router + Expo Go for Sprint 2; development build when push notifications or OS-level offer links are needed                                        | Fri 27 Nov 2026 | S2                       | Accepted                 | NFR-05, NFR-06                                                |
| [023](#decision-023-wallet-storage-tiers-secure-store-for-keys-and-credential-secrets-encrypted-vault-for-credentials-asyncstorage-only-for-non-secret-preferences) | Wallet storage tiers: secure store for keys and credential secrets, encrypted vault for credentials, AsyncStorage only for non-secret preferences       | Fri 27 Nov 2026 | S2                       | Accepted                 | FR-WAL-03, NFR-08                                             |
| [024](#decision-024-one-shared-navy-and-azure-palette-for-all-three-apps-portals-distinguished-by-a-role-tag)                                                       | One shared 'Navy and azure' palette for all three apps, portals distinguished by a role tag                                                             | Fri 27 Nov 2026 | S2                       | Accepted                 | NFR-05, NFR-04                                                |
| [025](#decision-025-wallet-pin-6-digits-salted-slow-kdf-verifier-in-the-secure-store-this-device-only-attempt-limits-in-app-lock)                                   | Wallet PIN: 6 digits, salted slow KDF verifier in the secure store (this device only), attempt limits in app lock                                       | Sat 28 Nov 2026 | S2                       | Accepted                 | FR-WAL-07, FR-WAL-03, NFR-08                                  |
| [026](#decision-026-biometric-unlock-via-a-secure-store-secret-released-only-after-os-biometric-authentication-strong-biometrics-only-app-pin-as-the-only-fallback) | Biometric unlock via a secure-store secret released only after OS biometric authentication; strong biometrics only; app PIN as the only fallback        | Sat 28 Nov 2026 | S2                       | Accepted                 | FR-WAL-07, FR-WAL-03, NFR-08                                  |
| [027](#decision-027-holder-keys-es256-software-keys-in-the-secure-store-one-per-credential-plus-an-installation-key-hardware-backed-keys-as-future-work)            | Holder keys: ES256 software keys in the secure store, one per credential plus an installation key; hardware-backed keys as future work                  | Sun 29 Nov 2026 | S2                       | Accepted                 | FR-WAL-03, FR-WAL-06, NFR-01, NFR-08                          |
| [028](#decision-028-credential-vault-aes-256-gcm-files-with-a-secure-store-key-opened-only-while-unlocked)                                                          | Credential vault: AES-256-GCM files with a secure-store key, opened only while unlocked                                                                 | Sun 29 Nov 2026 | S2                       | Accepted                 | FR-WAL-03, NFR-08                                             |
| [029](#decision-029-one-issuer-identifier-per-organisation-with-its-own-openid4vci-endpoints)                                                                       | One issuer identifier per organisation, with its own OpenID4VCI endpoints                                                                               | Sun 29 Nov 2026 | S2                       | Accepted                 | FR-ISS-01, FR-ISS-02, NFR-01, NFR-06, NFR-08                  |
| [030](#decision-030-rs256-on-the-phone-in-pure-javascript-one-shared-verifier)                                                                                      | RS256 on the phone in pure JavaScript; one shared verifier                                                                                              | Sun 29 Nov 2026 | S2                       | Accepted                 | FR-WAL-06, FR-VER-02, NFR-01                                  |
| [031](#decision-031-dpop-bound-access-tokens-and-a-single-holder-key-per-redemption)                                                                                | DPoP-bound access tokens and a single holder key per redemption                                                                                         | Mon 30 Nov 2026 | S2                       | Accepted                 | FR-ISS-02, FR-WAL-03, NFR-01, NFR-06                          |
| [032](#decision-032-signed-at-delivery-with-bounded-re-delivery-to-the-same-key)                                                                                    | Signed-at-delivery with bounded re-delivery to the same key                                                                                             | Mon 30 Nov 2026 | S2                       | Accepted                 | FR-ISS-02, FR-WAL-03, NFR-01, NFR-08                          |
| [033](#decision-033-per-issuer-signed-batch-status-pull-via-post)                                                                                                   | Per-issuer signed batch status pull via POST                                                                                                            | Mon 30 Nov 2026 | S2                       | Accepted                 | FR-BAK-01, FR-WAL-03, NFR-01, NFR-08                          |
| [034](#decision-034-status-notifications-authenticated-websocket-channel-while-the-wallet-is-open--signed-status-pull-expo-push-as-future-work)                     | Status notifications: authenticated WebSocket channel while the wallet is open + signed status pull; Expo Push as future work                           | Mon 30 Nov 2026 | S2                       | Accepted                 | FR-BAK-01, FR-WAL-03, NFR-01, NFR-08                          |
| [035](#decision-035-holder-edits-version-in-the-request-audit-of-field-names-only)                                                                                  | Holder edits: version in the request, audit of field names only                                                                                         | Mon 30 Nov 2026 | S2                       | Accepted                 | FR-ISS-01, FR-ISS-03, NFR-06, NFR-08                          |
| [036](#decision-036-issuers-are-not-told-whether-a-holders-wallet-is-online)                                                                                        | Issuers are not told whether a holder's wallet is online                                                                                                | Tue 1 Dec 2026  | S2                       | Accepted                 | FR-ISS-03, FR-BAK-01, NFR-01, NFR-08                          |
| [037](#decision-037-one-organisations-table-with-capabilities-and-a-role-per-portal)                                                                                | One organisations table with capabilities and a role per portal                                                                                         | Tue 1 Dec 2026  | S3                       | Accepted                 | FR-VER-01, FR-ISS-01, NFR-06, NFR-08                          |
| [038](#decision-038-portal-core-the-shared-foundation-of-the-portals)                                                                                               | portal-core: the shared foundation of the portals                                                                                                       | Tue 1 Dec 2026  | S3                       | Accepted                 | FR-VER-01, NFR-02, NFR-05, NFR-08                             |
| [039](#decision-039-verifier-identity-platform-verified-profiles-verifier-signing-keys-and-signed-request-objects)                                                  | Verifier identity: platform-verified profiles, verifier signing keys and signed request objects                                                         | Tue 1 Dec 2026  | S3                       | Accepted                 | FR-VER-01, NFR-01, NFR-06, NFR-08                             |
| [040](#decision-040-built-in-versioned-verification-templates-that-compile-to-dcql-per-organisation-enablement)                                                     | Built-in, versioned verification templates that compile to DCQL; per-organisation enablement                                                            | Tue 1 Dec 2026  | S3                       | Accepted                 | FR-VER-01, FR-VER-03, NFR-08                                  |
| [041](#decision-041-verification-requests-by-reference-signed-with-a-verifier-attestation)                                                                          | Verification requests by reference, signed, with a verifier attestation                                                                                 | Tue 1 Dec 2026  | S3                       | Accepted; amended by 042 | FR-VER-01, FR-VER-02, NFR-01, NFR-06, NFR-08                  |
| [042](#decision-042-verifier-session-updates-use-short-polling)                                                                                                     | Verifier session updates use short polling; one enforced session lifecycle                                                                              | Wed 2 Dec 2026  | S3                       | Accepted                 | FR-VER-01, FR-VER-02, NFR-01, NFR-06                          |
| [043](#decision-043-disclosed-attributes-are-stored-only-for-accepted-results-for-a-limited-retention-period)                                                       | Disclosed attributes are stored only for accepted results, for a limited retention period                                                               | Wed 2 Dec 2026  | S3                       | Accepted                 | FR-VER-02, FR-VER-03, NFR-01, NFR-08                          |
| [044](#decision-044-over-disclosure-fails-policy)                                                                                                                   | Over-disclosure fails policy                                                                                                                            | Wed 2 Dec 2026  | S3                       | Accepted                 | FR-VER-02, FR-VER-03, NFR-08                                  |
| [045](#decision-045-officers-see-only-their-own-verification-sessions)                                                                                              | Officers see only their own verification sessions                                                                                                       | Wed 2 Dec 2026  | S3                       | Accepted                 | FR-VER-01, NFR-06, NFR-08                                     |
| [046](#decision-046-the-purpose-of-a-request-is-template-defined-and-signed-no-free-text)                                                                           | Purpose is template-defined and signed; no free text                                                                                                    | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-01, NFR-01, NFR-08                                     |
| [047](#decision-047-optional-claims-via-dcql-claim_sets-max-3-default-off-in-wallet)                                                                                | Optional claims via DCQL claim_sets, max 3, default off in wallet                                                                                       | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-01, FR-VER-03, NFR-01, NFR-08                          |
| [048](#decision-048-disclosure-authorisation-is-enforced-per-share-by-the-key-manager)                                                                              | Disclosure authorisation is enforced per share by the key manager                                                                                       | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-WAL-03, FR-WAL-06, FR-WAL-07, NFR-08                       |
| [049](#decision-049-the-holder-is-told-whether-the-verifier-accepted-a-presentation-never-why)                                                                      | The holder is told whether the verifier accepted a presentation, never why                                                                              | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-03, FR-WAL-07, NFR-08                                  |
| [050](#decision-050-disclosed-claims-are-encrypted-at-rest-with-a-data-key-of-the-key-store)                                                                        | Disclosed claims are encrypted at rest with a data key of the key store                                                                                 | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-03, NFR-02, NFR-08                                     |
| [051](#decision-051-the-verification-session-id-is-a-label-not-a-secret)                                                                                            | The verification session id is a label, not a secret                                                                                                    | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-01, NFR-02                                             |
| [052](#decision-052-three-fetches-of-a-request_uri-the-newest-nonce-counts-a-photographed-qr-is-an-accepted-denial-of-service-risk)                                 | Three fetches of a request_uri, the newest nonce counts; a photographed QR is an accepted denial-of-service risk                                        | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-01, NFR-02                                             |
| [053](#decision-053-limits-on-a-wallets-answer-and-a-5-s-time-limit-on-checking-it-both-fail-closed)                                                                | Limits on a wallet's answer and a 5 s time limit on checking it, both fail closed                                                                       | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-02, NFR-02, NFR-05                                     |
| [054](#decision-054-the-retention-purge-also-runs-on-a-schedule)                                                                                                    | The retention purge also runs on a schedule                                                                                                             | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-03, NFR-08                                             |
| [055](#decision-055-the-verification-data-key-is-rotated-offline-in-batches-old-keys-retired-not-deleted)                                                           | The verification data key is rotated offline in batches; old keys retired, not deleted                                                                  | Thu 3 Dec 2026  | S3                       | Accepted                 | NFR-08                                                        |
| [056](#decision-056-issuer-signatures-are-rs256-only-the-algorithm-is-bound-to-the-key-type-haip-es256-is-future-work)                                              | Issuer signatures are RS256 only, the algorithm is bound to the key type; HAIP ES256 is future work                                                     | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-02, NFR-01                                             |
| [057](#decision-057-a-credential-status-must-be-fresh-live-or-at-most-status_max_age_seconds-old)                                                                   | A credential status must be fresh: live, or at most STATUS_MAX_AGE_SECONDS old                                                                          | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-02, FR-REV-03                                          |
| [058](#decision-058-issuer-key-validity-windows-and-compromised-keys)                                                                                               | Issuer key validity windows and compromised keys                                                                                                        | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-02, NFR-01                                             |
| [059](#decision-059-full-rfc-9901-disclosure-processing-in-the-verifier-and-a-16-character-minimum-salt)                                                            | Full RFC 9901 disclosure processing in the verifier and a 16-character minimum salt                                                                     | Thu 3 Dec 2026  | S3                       | Accepted                 | FR-VER-02, NFR-01                                             |
| [060](#decision-060-a-per-template-status-age-limit-stricter-than-the-platform-never-looser)                                                                        | A per-template status age limit, stricter than the platform, never looser                                                                               | Fri 4 Dec 2026  | S3                       | Accepted                 | FR-VER-02, FR-REV-03                                          |
| [061](#decision-061-the-status-evidence-is-stored-with-every-verification-result-no-soft-fail-mode)                                                                 | The status evidence is stored with every verification result; no soft-fail mode                                                                         | Fri 4 Dec 2026  | S3                       | Accepted                 | FR-VER-02, FR-REV-03, NFR-08                                  |
| [062](#decision-062-verification-events-a-minimised-event-model-for-analytics-and-audit)                                                                            | Verification events: a minimised event model for analytics and audit                                                                                    | Fri 4 Dec 2026  | S3                       | Accepted                 | FR-VER-02, NFR-08                                             |
| [063](#decision-063-a-pseudonymous-network-hint-with-a-daily-key-instead-of-ip-addresses)                                                                           | A pseudonymous network hint with a daily key instead of IP addresses                                                                                    | Fri 4 Dec 2026  | S3                       | Accepted                 | NFR-08                                                        |
| [064](#decision-064-verification-events-are-append-only-and-hash-chained-per-organisation)                                                                          | Verification events are append-only and hash-chained per organisation                                                                                   | Fri 4 Dec 2026  | S3                       | Accepted                 | FR-VER-02, NFR-08                                             |
| [065](#decision-065-single-createpresentation-in-crypto-core-holder-key-passed-as-a-signer)                                                                         | Single createPresentation in crypto-core; holder key passed as a signer                                                                                 | Sun 6 Dec 2026  | S3                       | Accepted                 | FR-WAL-06, FR-VER-02, NFR-01, NFR-08                          |
| [066](#decision-066-cryptographic-presentation-verification-lives-in-crypto-core-platform-checks-stay-in-the-backend)                                               | Cryptographic presentation verification lives in crypto-core; platform checks stay in the backend                                                       | Sun 6 Dec 2026  | S3                       | Accepted                 | FR-VER-02, FR-VER-03, NFR-01, NFR-08                          |
| [067](#decision-067-nfr-07-is-measured-per-phase-system-time-separated-from-human-time)                                                                             | NFR-07 is measured per phase; system time separated from human time                                                                                     | Tue 8 Dec 2026  | S4                       | Accepted                 | NFR-07, NFR-01                                                |
| [068](#decision-068-a-stateless-python-anomaly-scorer-the-backend-computes-the-features)                                                                            | A stateless Python anomaly scorer; the backend computes the features                                                                                    | Wed 9 Dec 2026  | S4                       | Accepted                 | FR-VER-04, NFR-01                                             |
| [069](#decision-069-anomaly-scores-are-advisory-and-fail-open-visibly)                                                                                              | Anomaly scores are advisory and fail open visibly                                                                                                       | Wed 9 Dec 2026  | S4                       | Accepted                 | FR-VER-04, NFR-07                                             |
| [070](#decision-070-ai-service-on-localhost-with-a-shared-service-token-codes-counts-and-times-only)                                                                | AI service on localhost with a shared service token; codes, counts and times only                                                                       | Wed 9 Dec 2026  | S4                       | Accepted                 | FR-VER-04, NFR-01 (PDPA)                                      |
| [071](#decision-071-credential-activity-counts-from-a-keyed-daily-hash-purged-after-24-hours)                                                                       | Credential activity counts from a keyed daily hash, purged after 24 hours                                                                               | Wed 9 Dec 2026  | S4                       | Accepted                 | FR-VER-04, NFR-01 (PDPA)                                      |
| [072](#decision-072-an-unrecognised-client-is-defined-by-the-release-list-never-by-device-identity)                                                                 | An unrecognised client is defined by the release list, never by device identity                                                                         | Wed 9 Dec 2026  | S4                       | Accepted                 | FR-VER-04, NFR-01 (PDPA)                                      |
| [073](#decision-073-the-python-pipeline-is-the-single-source-of-synthetic-data)                                                                                     | The Python pipeline is the single source of synthetic data                                                                                              | Wed 9 Dec 2026  | S4                       | Accepted                 | FR-VER-04                                                     |
| [074](#decision-074-episode-based-time-aware-dataset-splits)                                                                                                        | Episode-based, time-aware dataset splits                                                                                                                | Wed 9 Dec 2026  | S4                       | Accepted                 | FR-VER-04                                                     |
| [075](#decision-075-contract-12-the-organisations-distinct-credentials-and-seconds-since-its-last-session)                                                          | Contract 1.2: the organisation's distinct credentials and seconds since its last session                                                                | Sat 12 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [076](#decision-076-feature-set-v1-with-one-shared-transformer-json-params-and-numpy-in-the-service)                                                                | Feature set v1 with one shared transformer, JSON params and numpy in the service                                                                        | Sat 12 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [077](#decision-077-the-anomaly-model-is-trained-on-normal-events-only)                                                                                             | The anomaly model is trained on normal events only (unsupervised Isolation Forest)                                                                      | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [078](#decision-078-the-decision-threshold-is-the-lowest-score-with-fpr-at-most-1--on-validation)                                                                   | The decision threshold is the lowest score with FPR at most 1 % on validation                                                                           | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [079](#decision-079-the-model-is-saved-with-joblib-and-loaded-only-after-sha-256-verification)                                                                      | The model is saved with joblib and loaded only after SHA-256 verification                                                                               | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [080](#decision-080-start-up-a-configured-model-or-no-start-baseline-0-only-without-a-model)                                                                        | Start-up: a configured model or no start; baseline-0 only without a model                                                                               | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [081](#decision-081-a-one-time-test-evaluation-with-fpr-at-the-validation-threshold-as-the-primary-metric-plus-a-stress-set)                                        | One-time test evaluation; FPR at the validation threshold is the primary metric; stress set                                                             | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [082](#decision-082-anomaly-scoring-synchronous-for-final-outcomes-background-for-the-rest-advisory-with-a-circuit-breaker)                                         | Anomaly scoring: synchronous for verified / rejected after the outcome is fixed, background for the rest; advisory; Not Scored reasons; circuit breaker | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [083](#decision-083-a-score-is-an-appended-anomaly_scored-event-schema-version-5-and-a-field-set-of-the-result)                                                     | A score is an appended anomaly_scored event (schema version 5) and fields of the result, never an update                                                | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [084](#decision-084-feature-parity-between-the-backend-and-the-pipeline-is-proven-with-golden-fixtures)                                                             | Feature parity between the backend and the pipeline is proven with golden fixtures                                                                      | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-VER-04                                                     |
| [085](#decision-085-lost-device-recovery-is-issuer-assisted-with-four-eyes-approval)                                                                                | Lost-device recovery is issuer-assisted, with four-eyes approval                                                                                        | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-WAL-04                                                     |
| [086](#decision-086-a-recovered-devices-holder-keys-are-deactivated-and-refused-everywhere)                                                                         | A recovered device's holder keys are deactivated and refused everywhere                                                                                 | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-WAL-04, FR-VER-02                                          |
| [087](#decision-087-the-reason-device_lost-is-told-to-the-key-holder-and-the-issuer-only)                                                                           | The reason `device_lost` is told to the key holder and the issuer only                                                                                  | Sun 13 Dec 2026 | S4                       | Accepted                 | FR-WAL-04, NFR-08                                             |
| [088](#decision-088-an-anomaly-is-an-advisory-amber-activity-check-below-the-outcome-holder-reasons-stay-generic)                                                   | An anomaly is an advisory amber activity check below the outcome; holder reasons stay generic                                                           | Mon 14 Dec 2026 | S5                       | Accepted                 | FR-VER-04, NFR-02, NFR-08                                     |
| [089](#decision-089-flagged-activity-is-an-event-level-review-list-with-fixed-review-decisions-and-categories)                                                      | Flagged activity is an event-level review list with fixed review decisions and categories                                                               | Mon 14 Dec 2026 | S5                       | Accepted                 | FR-VER-04, NFR-02, NFR-08                                     |
| [090](#decision-090-wallet-history-records-names-only-a-verifier-snapshot-and-every-attempt-with-a-holder-chosen-retention)                                         | Wallet history records names only, a verifier snapshot and every attempt, with a holder-chosen retention                                                | Mon 14 Dec 2026 | S5                       | Accepted                 | FR-WAL-03, NFR-08                                             |
| [091](#decision-091-pseudonymous-recovery-requests-deliver-recovery-offers-to-the-new-phone)                                                                        | Pseudonymous recovery requests deliver recovery offers to the new phone                                                                                 | Mon 14 Dec 2026 | S5                       | Accepted                 | FR-WAL-04, NFR-08                                             |
| [092](#decision-092-the-wallets-bilingual-stack-is-i18next-with-a-lint-rule-cldr-sinhala-dates-and-a-reviewer-round-trip)                                           | The wallet's bilingual stack is i18next with a lint rule, CLDR Sinhala dates and a reviewer round trip                                                  | Tue 15 Dec 2026 | S5                       | Accepted                 | NFR-02, NFR-04                                                |
| [093](#decision-093-recovery-revokes-at-approval-supersedes-on-redemption-and-has-no-device-view)                                                                   | Recovery revokes at approval, supersedes on redemption and has no device view; corrections at approval                                                  | Tue 15 Dec 2026 | S5                       | Accepted                 | FR-WAL-04, FR-ISS-03, NFR-08                                  |
| [094](#decision-094-the-portals-share-one-bilingual-stack-in-portal-core-the-staff-profile-keeps-the-language-and-free-text-accepts-sinhala-under-the-name-rule)    | Portals share one bilingual stack in portal-core; the staff profile keeps the language; free text accepts Sinhala under the name rule                   | Wed 16 Dec 2026 | S5                       | Accepted                 | NFR-02, NFR-04, FR-ISS-01                                     |

## Decision 001: TypeScript for all JavaScript components

- **Date:** Mon 16 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- **Requirements:** None directly (development tooling; supports the correctness of the
  security-critical code behind NFR-01).
- **Related:** [development-setup.md](../development-setup.md),
  [`crypto-core/tsconfig.json`](../../crypto-core/tsconfig.json),
  [`backend/tsconfig.json`](../../backend/tsconfig.json)
- **Evidence:** `npm run typecheck` in `backend/` (also type-checks against the built
  `crypto-core`); [s1-dev-config-checks-pass.png](evidence/s1-dev-config-checks-pass.png)

### Context

UniVault has five JavaScript components: `crypto-core/`, `backend/`, `issuer-portal/`,
`verifier-portal/` and `wallet/`. They all exchange the same data structures: SD-JWT
credentials, disclosures, presentation requests and revocation status. A mistake in one of these
structures can break verification, or disclose more personal data than intended, without any
visible error.

### Options considered

1. **Plain JavaScript:** no build step for the backend and faster to start, but data-shape
   errors only appear at runtime, often in another component.
2. **TypeScript:** small setup cost (`tsconfig`, typed dependencies), but the compiler checks
   data structures and function contracts across components.

### Decision

Use TypeScript for every JavaScript component, as ES modules (`"type": "module"`). TypeScript
is pinned to **5.9.3** in `crypto-core` and `backend` with strict settings
(`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`).

### Reason

- Credential, claim and disclosure types can be defined once in `crypto-core/` and reused by the
  backend, both portals and the wallet, so all components agree on the same structures.
- The compiler catches errors such as a missing claim, a wrong field name or a misused key
  object before the code runs. This matters most in the security-critical signing and
  verification code.
- React (Vite), Expo and Node.js all support TypeScript well, so one language covers every
  JavaScript component.
- Types make the code easier to read and explain in the project report and viva.

### Consequences

- Each package needs a `tsconfig.json` and a build or type-check step.
- ESLint uses `typescript-eslint` (see Decision 002). TypeScript must not be upgraded to 7 until
  `typescript-eslint` supports it.
- Untyped third-party libraries may need local type declarations.

## Decision 002: Root-level ESLint 9 and Prettier; Ruff for ai-service

- **Date:** Mon 16 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- **Requirements:** None directly (development tooling).
- **Related:** [development-setup.md](../development-setup.md),
  [`eslint.config.js`](../../eslint.config.js), [`.prettierrc`](../../.prettierrc),
  [`ai-service/pyproject.toml`](../../ai-service/pyproject.toml)
- **Evidence:** [s1-dev-config-checks-pass.png](evidence/s1-dev-config-checks-pass.png)
  (`npm run lint`, `npm run format:check`, `npm run check:secrets` from the repository root)

### Context

The repository has six code components in two languages. Without shared tooling, each app
would get its own lint and format setup, with different rules that drift apart over time.

### Options considered

1. **Separate configs per app:** each app is independent, but rules are duplicated and become
   inconsistent.
2. **One shared config at the repository root:** one set of rules and one set of commands,
   with per-folder overrides where needed.

### Decision

- One root `eslint.config.js` (ESLint 9 flat config with `typescript-eslint`) for all JS/TS
  code: Node.js globals for `backend/`, `crypto-core/` and `scripts/`, browser globals for the
  portals. Wallet (React Native) rules will be added when the app is scaffolded. `ai-service/`
  and the throwaway spike code in `docs/spikes/` are ignored.
- One root Prettier 3 config (`.prettierrc`: single quotes, semicolons, print width 100,
  trailing commas, LF) for formatting, with `eslint-config-prettier` so the two tools do not
  conflict.
- Ruff, configured in `ai-service/pyproject.toml`, for linting (`E`, `F`, `I`, `B` rules) and
  formatting the Python service, which ESLint and Prettier do not cover.
- Shared `.editorconfig` and `.gitattributes` so every editor and OS uses the same indentation
  and LF line endings.

### Reason

- The same rules and commands (`npm run lint`, `npm run format:check`) apply everywhere, and
  can be run from the root before every commit.
- ESLint 9 flat config supports per-folder overrides in one file, so Node, browser and React
  Native code can each get the right globals without separate configs.
- Ruff is a single fast tool that replaces flake8, isort and Black for the Python service.

### Consequences

- Root `devDependencies` hold the shared tooling; each app adds only its own dependencies.
- The wallet's React Native lint rules are still to be added (placeholder comment in
  `eslint.config.js`).
- See [development-setup.md](../development-setup.md) for the commands.

## Decision 003: SD-JWT VC flat claim layout instead of JSON-LD

- **Date:** Tue 17 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- **Requirements:** FR-ISS-01, FR-ISS-02, FR-VER-01, FR-VER-03, FR-BAK-01, NFR-01
- **Related:** [credential-schemas.md](../schemas/credential-schemas.md) (sections 2 and 3),
  [employment-credential.v1.schema.json](../schemas/employment-credential.v1.schema.json),
  [kyc-credential.v1.schema.json](../schemas/kyc-credential.v1.schema.json),
  [credentials-api.md](../api/credentials-api.md) (envelope claims)
- **Evidence:** [`crypto-core/test/sd-jwt-issuer.test.ts`](../../crypto-core/test/sd-jwt-issuer.test.ts),
  [`crypto-core/test/disclosures.test.ts`](../../crypto-core/test/disclosures.test.ts),
  [crypto-core-test-report.md](../testing/crypto-core-test-report.md); SD-JWT spike checks 2–3
  ([spike README](../spikes/sd-jwt/README.md), section 3.1)

### Context

UniVault needs a standard structure for issuing and verifying digital credentials. The system
uses SD-JWT (Selective Disclosure JSON Web Token) so that holders share only the information a
verifier needs, instead of revealing the whole credential.

### Options considered

1. **W3C VC with JSON-LD:** uses linked data and semantic vocabularies to describe credential
   information. It provides a rich data model but adds complexity, particularly around JSON-LD
   contexts and processing, and selective disclosure needs a different signature suite.
2. **SD-JWT VC flat claim layout:** represents credential information as plain JSON claims in
   the SD-JWT VC structure. Each subject claim can be selectively disclosed without JSON-LD
   processing.

### Decision

Use the **SD-JWT VC flat claim layout**, aligned with the W3C Verifiable Credentials data
model, instead of JSON-LD. The JOSE header uses `typ: dc+sd-jwt` and the issuer signs with
RS256 (Decision 007). The W3C model maps onto the flat layout as follows: `iss` is the issuer,
the subject claims are the credential subject, `exp` is the expiry and `status` points to the
status entry.

Claims are split into two groups:

**1. Envelope claims (always visible).** These describe the credential itself, and the verifier
needs them to check it at all:

- `iss` – issuer identifier (URL; used to fetch the issuer's public keys).
- `issuer_name` – issuer display name.
- `vct` – credential type (`urn:univault:vct:EmploymentCredential:1` or
  `urn:univault:vct:KYCCredential:1`).
- `schema_version` – `"1.0"`.
- `jti` – unique credential ID, also the status key.
- `iat`, `exp` – issued at and expiry (NumericDate).
- `cnf` – the holder's wallet public key (`{ "jwk": … }`), always present (Decision 010).
- `status` – `{ "status_uri": "<backend>/api/v1/status/<jti>" }` (FR-BAK-01).
- `kyc_verification_date` – KYC credential only.
- `_sd`, `_sd_alg` – SD-JWT internals (`_sd_alg` = `sha-256`).

`crypto-core` refuses to make any of these, or `nbf` and `sub`, selectively disclosable
(`NON_DISCLOSABLE_CLAIMS`).

**2. Subject claims (selectively disclosable).** Every claim about the holder is a separate
salted disclosure; only its SHA-256 digest is signed. The list for each credential type comes
from the schema's `x-univault.selectivelyDisclosable` block, and `alwaysVisible` is empty for
both types. Examples: Employment – `employee_id`, `full_name`, `designation`, `department`,
`date_of_joining`; KYC – `full_name`, `date_of_birth`, `age_over_18`, `nationality`,
`permanent_address`.

### Reason

- A flat JSON structure is simpler to implement and maintain across Node.js, React and React
  Native.
- SD-JWT supports selective disclosure without revealing the whole credential.
- Separating envelope claims from subject claims makes the credential structure easy to
  understand and to explain to verifiers.
- The same credential structure is shared by the issuer, verifier, backend and wallet.
- Avoiding JSON-LD removes context processing that UniVault does not need.

### Consequences

- Credential schemas follow one flat claim structure, with claim names in `snake_case` and
  dates as `YYYY-MM-DD`.
- `crypto-core` handles SD-JWT creation, disclosure and verification (`createSdJwt`,
  `decodeDisclosures`, `verifySdJwt`).
- All subject claims are individually selectively disclosable; envelope claims are visible in
  every presentation.
- The backend places envelope claims after subject claims when signing, so a subject claim can
  never overwrite an envelope claim.
- The implementation must stay compatible with the SD-JWT VC specification's required claims.

## Decision 004: Data minimisation in credential schemas

- **Date:** Tue 17 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- **Requirements:** FR-ISS-01, FR-VER-03, NFR-08
- **Related:** [credential-schemas.md](../schemas/credential-schemas.md) (sections 4, 5 and 8),
  `x-univault.excludedSourceFields` in
  [employment-credential.v1.schema.json](../schemas/employment-credential.v1.schema.json) and
  [kyc-credential.v1.schema.json](../schemas/kyc-credential.v1.schema.json)
- **Evidence:** schema validation rejects unknown fields (`additionalProperties: false`) –
  [`backend/test/holders.test.ts`](../../backend/test/holders.test.ts),
  [`backend/test/credentials.test.ts`](../../backend/test/credentials.test.ts);
  [s1-holders-validation-error.png](evidence/s1-holders-validation-error.png)

### Context

UniVault is designed to reduce unnecessary disclosure of personal information during identity
verification.

Source documents contain more personal data than a verifier usually needs. The Employment
credential is based on two employer schema letters (Employer A, 7 fields; Employer B, 15
fields). The KYC credential is based on the Financial Institutions (Customer Due Diligence)
Rules, No. 1 of 2016, Schedule item (1)(a1) "Individual Customers". An organisation checking
employment may only need to know the person works there; a service checking age may only need
to know the customer is 18 or older.

Copying every source field into a credential would weaken the privacy benefits of UniVault,
even with selective disclosure, because more data would be held in the wallet and could be
requested.

### Options considered

1. **Include all available source fields:** reproduce everything from the original employment
   or identity documents. More information is available, but privacy risk and unnecessary
   exposure increase.
2. **Include only verification-relevant fields:** select the minimum information needed for the
   intended verification activities, and record why every other source field is left out.

### Decision

Apply the data minimisation principle to the Employment and KYC credential schemas. A source
field becomes a claim only if it has a clear verification purpose; every excluded field and its
reason is recorded in the schema (`x-univault.excludedSourceFields`) and in
`credential-schemas.md`.

**Employment credential – included:** `employee_id`, `full_name`, `designation`, `department`,
`employment_type`, `date_of_joining` (required); `nic_number`, `work_location`, `work_email`,
`work_phone`, `portrait` (optional). The employer is identified by the envelope claims `iss` and
`issuer_name`, not by a subject claim.

**Employment credential – excluded:**

| Source field                      | Reason                                                                |
| --------------------------------- | --------------------------------------------------------------------- |
| Residential Address (B)           | Not needed to prove employment; address belongs in the KYC credential |
| Supervisor Details (B)            | Personal data of a third party                                        |
| Emergency Contact Information (B) | Personal data of a third party                                        |

Employer B's "Employment Status" (current vs. former) is represented by the credential's
revocation status, not by a claim.

**KYC credential – included:** `full_name`, `id_document_type`, `id_document_number`,
`date_of_birth`, `age_over_18` (derived, Decision 005), `nationality`, `permanent_address`,
`mobile_number` (required); `id_document_expiry` (required for passport and driving licence),
`residential_address`, `residence_proof_type`, `email`, `occupation`, `employer_name`,
`public_position`, `portrait` (optional). Scope: resident individual customers only.

**KYC credential – excluded:**

| Schedule item                                             | Reason                                                      |
| --------------------------------------------------------- | ----------------------------------------------------------- |
| Fax number (iv)                                           | Obsolete; no verifier needs it                              |
| Purpose of account (viii)                                 | Describes one bank account, not the person                  |
| Expected turnover (ix), expected mode of transactions (x) | Account-level financial data; sharing it is over-disclosure |
| Satisfactory reference (xi)                               | Bank-internal                                               |
| Customer risk rating (Rule 8)                             | Bank-internal; never shared                                 |
| Gender                                                    | Not required by the Schedule                                |

Excluded fields stay in the employer's HR records or the bank's CDD records.

### Reason

- Reduces the amount of personal information exposed during verification.
- Supports the data minimisation principle of Sri Lanka's Personal Data Protection Act, No. 9 of
  2022 (NFR-08).
- Reduces storage and processing of sensitive personal information by issuers, wallets and
  verifiers.
- Makes selective disclosure more meaningful by limiting what is available to disclose.
- Designs the credentials around real verification needs rather than reproducing paper
  documents.

### Consequences

- Schemas reject any field not listed (`additionalProperties: false`), so excluded fields cannot
  be issued by accident.
- Every included field has a documented purpose and source; every excluded field has a recorded
  reason.
- Selective disclosure applies to all included subject claims (Decision 003).
- Any schema change must be checked against data minimisation and recorded in the schema files.
- Verifier request templates ask only for what each check needs (FR-VER-03); for example the
  age check asks only for `age_over_18`.

## Decision 005: Derived age_over_18 claim and under-18 handling

- **Date:** Tue 17 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- **Requirements:** FR-ISS-01, FR-ISS-03, FR-VER-03, NFR-08
- **Related:** [credential-schemas.md](../schemas/credential-schemas.md) (section 6, rule 2),
  `x-univault.derivedClaims` in [kyc-credential.v1.schema.json](../schemas/kyc-credential.v1.schema.json),
  [credentials-api.md](../api/credentials-api.md)
- **Evidence:** [`backend/test/credentials.test.ts`](../../backend/test/credentials.test.ts)
  ("caps an under-18 credential at the 18th birthday, with age_over_18 false"; "takes the
  earliest of the default, the ID document expiry and the 18th birthday"; derived claim
  disclosed after signing)

### Context

A primary use case of UniVault is proving an age requirement without revealing the full date of
birth. Today people show their National Identity Card, which exposes their date of birth (and,
through the NIC number, gender) even when the verifier only needs to know they are 18 or older.

SD-JWT discloses whole claims: it cannot prove "date of birth is before X" without revealing the
date. The survey found 70.7% of respondents want an age-only check.

### Options considered

1. **Disclose the complete date of birth:** the verifier calculates the age itself. Simple, but
   discloses more than needed.
2. **Use a derived `age_over_18` claim:** the issuer calculates a boolean from the date of birth
   and signs it as a separate, selectively disclosable claim.

### Decision

Use a derived boolean claim `age_over_18` in the KYC credential (required).

1. **Calculation:** the server calculates it from `date_of_birth` using calendar dates (not an
   approximate count of days). It is `true` if the holder has reached their 18th birthday on
   the issuance date, otherwise `false`. A 29 February birthday counts as 1 March in non-leap
   years. The holder and staff cannot set it: any supplied value is replaced.
2. **When it is calculated:** when staff create the pending credential, and again on the
   signing date when the wallet redeems the offer (Decision 010), so the signed value is
   correct on the day the credential is actually issued.
3. **Selective disclosure:** `age_over_18` is selectively disclosable, so the age-check template
   requests it alone, without `date_of_birth`.
4. **Under-18 rule:** if the holder is under 18, `age_over_18` is `false` **and the credential's
   `exp` is capped at the 18th birthday** (midnight UTC). The credential is then replaced with a
   new one carrying `true` by **revoke-then-reissue** (FR-ISS-03); credentials are never edited
   in place.
5. **Verification:** the verifier checks the issuer signature, the disclosure digest, `exp` and
   the status before accepting the claim.

### Reason

- Holders can prove age eligibility without revealing their date of birth.
- Verifiers receive a single boolean that every verification system can evaluate the same way.
- Capping the expiry at the 18th birthday means a `false` value can never stay in circulation
  after it becomes wrong.
- Supports the privacy and data minimisation objectives of UniVault (Decision 004, NFR-08).

### Consequences

- The issuer backend recalculates the claim on every create and sign; `computeExpiry()` takes the
  earliest of the schema default (P2Y for KYC), the ID document expiry and, when
  `age_over_18` is `false`, the 18th birthday.
- The claim states eligibility at issuance time; because of the expiry cap, a valid credential's
  `false` value is always still true.
- At 18 the credential is replaced through `POST /api/v1/credentials/:credentialId/reissue`
  (Decision 012), which recalculates `age_over_18` and the expiry from the holder's current
  record. Reissue is triggered by staff; nothing reissues automatically on the birthday.

## Decision 006: SD-JWT library selection (@sd-jwt/core)

- **Date:** Thu 19 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- **Requirements:** FR-ISS-02, FR-VER-02, FR-WAL-06, NFR-01
- **Related:** [SD-JWT spike README](../spikes/sd-jwt/README.md),
  [crypto-core-test-report.md](../testing/crypto-core-test-report.md)
- **Evidence:** [s1-sdjwt-spike-node-14-of-14.png](evidence/s1-sdjwt-spike-node-14-of-14.png),
  [s1-sdjwt-spike-phone-10-of-10.jpeg](evidence/s1-sdjwt-spike-phone-10-of-10.jpeg),
  [s1-sdjwt-spike-phone-presentation-verified.png](evidence/s1-sdjwt-spike-phone-presentation-verified.png);
  spike scripts `docs/spikes/sd-jwt/spike-node.mjs` and `expo/App.js`; interoperability test in
  [`crypto-core/test/sd-jwt-issuer.test.ts`](../../crypto-core/test/sd-jwt-issuer.test.ts)

### Context

UniVault uses SD-JWT selective disclosure for credential issuance, presentation and
verification. The same SD-JWT logic is needed in two environments:

- The backend (Node.js), which issues credentials and verifies presentations.
- The mobile wallet (React Native / Expo), which stores credentials and builds
  selective-disclosure presentations.

React Native runs on the Hermes JavaScript engine, which does not provide Node.js built-in
modules (such as `crypto` and `Buffer`) or the browser WebCrypto API (`crypto.subtle`). Many
JavaScript cryptography and JWT libraries depend on these and therefore do not work in Expo.

A spike tested whether an existing SD-JWT library could be reused in both environments, or
whether a custom implementation was needed.

### Options considered

1. **@sd-jwt/core (OpenWallet Foundation):** implements SD-JWT issuance, presentation, key
   binding and verification. Cryptographic operations (hashing, salt generation, signing,
   verification) are supplied by the application, so platform-specific crypto can be injected
   for Node.js and Expo.
2. **@sd-jwt/sd-jwt-vc (OpenWallet Foundation):** builds on @sd-jwt/core and adds SD-JWT VC type
   metadata and the IETF Token Status List. It also brings additional dependencies (`cbor-x`,
   `pako`) for status-list features that UniVault does not use.
3. **Custom SD-JWT module:** implement salt generation, disclosure construction, Base64URL
   encoding, SHA-256 digests, the `_sd` array and RS256 signing by hand.

### Decision

Use **@sd-jwt/core**, pinned to exact version **0.25.0**, wrapped by UniVault's `crypto-core`
module, which injects platform-specific cryptographic functions:

| Function            | Backend (Node.js, `crypto-core`)                 | Wallet (Expo, Sprint 2)                |
| ------------------- | ------------------------------------------------ | -------------------------------------- |
| SHA-256 hashing     | `@noble/hashes` (`sha256Hasher`, universal code) | `@noble/hashes` (pure JavaScript)      |
| Random salts        | `node:crypto` `randomBytes` (128-bit salts)      | expo-crypto `getRandomBytes`           |
| Issuer signing      | RS256 via `node:crypto`                          | Not required                           |
| Key-binding signing | Verification only (Sprint 3)                     | ES256 via @noble/curves (Decision 007) |

A custom module will not be developed. It remains a documented fallback.

### Reason

- Node.js: 14/14 spike checks passed, covering issuance, selective presentation, verification,
  replay protection, audience checks, forged disclosures, tampered credentials, stolen
  credentials and missing key binding.
- Real Android phone in Expo Go: 10/10 checks passed, including library loading on Hermes, key
  generation (212 ms), credential decoding (2 ms) and presentation building (9 ms).
- A presentation built on the phone was verified on Node.js, confirming cross-platform
  compatibility.
- The library does not depend on Node.js built-in modules, `Buffer` or WebCrypto.
- The custom implementation was built during the spike and verified with the library, so it is
  feasible, but it would mean re-implementing parsing, presentation, key binding and
  verification edge cases that the library already handles and tests.
- @sd-jwt/sd-jwt-vc also bundles for Android, but adds about 0.4 MB of status-list code that
  UniVault does not need, because UniVault has its own status endpoint (FR-BAK-01).

### Consequences

- `@sd-jwt/core` is an exact-pinned dependency (no `^` range) of `crypto-core`, and of the root
  `devDependencies` for the spike scripts, because the library is pre-1.0 and was recently
  restructured. The backend uses it only through `@univault/crypto-core`; the wallet will add
  the same pinned version in Sprint 2.
- The library does not validate `cnf` (holder key) or `status`. UniVault's verifier must verify
  the key-binding JWT against `cnf.jwk` and check revocation through `status.status_uri`
  (FR-VER-02): `verifySdJwt()` and `verifyKeyBinding()` in crypto-core (30 Nov 2026), called by the verifier in Sprint 3.
- The wallet must polyfill `crypto.getRandomValues` using expo-crypto, because Hermes does not
  provide it.
- The wallet will not verify the issuer's RS256 signature when receiving a credential. This is
  acceptable because credentials come from the issuer over HTTPS and the verifier always checks
  the RS256 signature.
- SD-JWT reveals the number of undisclosed claims (digest count). This known limitation will be
  reported in the evaluation; decoy digests, which the library supports, are a possible
  mitigation.
- Library upgrades must be deliberate and re-tested against the spike scripts and the
  `crypto-core` tests.

## Decision 007: ES256 for holder key binding

- **Date:** Thu 19 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** NFR-01 (refined by this decision), FR-WAL-06, FR-VER-02
- **Related:** [SD-JWT spike README](../spikes/sd-jwt/README.md) (sections 1 and 5, L1–L3),
  [credentials-api.md](../api/credentials-api.md) (`signCredential` holder key rules)
- **Evidence:** spike checks 5, 6, 12 and 13 ([s1-sdjwt-spike-node-14-of-14.png](evidence/s1-sdjwt-spike-node-14-of-14.png)),
  [s1-sdjwt-spike-phone-10-of-10.jpeg](evidence/s1-sdjwt-spike-phone-10-of-10.jpeg),
  [s1-sdjwt-spike-phone-presentation-verified.png](evidence/s1-sdjwt-spike-phone-presentation-verified.png);
  holder key validation in [`backend/test/credentials.test.ts`](../../backend/test/credentials.test.ts),
  [`crypto-core/test/jwk-thumbprint.test.ts`](../../crypto-core/test/jwk-thumbprint.test.ts)

### Context

NFR-01 in the mid-point report states that all credential and disclosure exchanges shall use
RS256 digital signatures.

UniVault uses two different signatures:

1. **Issuer signature:** the issuer (employer or bank) signs each credential. This happens on
   the backend (Node.js).
2. **Holder key-binding signature:** when presenting a credential, the wallet signs a key-binding
   JWT containing the verifier's nonce and audience. This proves the presentation comes from the
   legitimate holder and prevents replay. This happens on the mobile phone.

For key binding, the wallet must generate its own key pair on the device and sign with it during
every presentation.

The SD-JWT spike found the following platform constraints in Expo Go:

- expo-crypto provides SHA digests, random bytes and AES encryption, but no RSA or ECDSA signing.
- Hermes does not provide WebCrypto (`crypto.subtle`).
- Pure-JavaScript RSA-2048 key generation took about 1.2 seconds on a server, and is expected to
  be several times slower on a mobile phone.
- Pure-JavaScript ES256 (P-256) key generation took about 0.6 ms on the server and 212 ms on the
  test phone, including one-time initialisation.

### Options considered

1. **RS256 for holder key binding using pure JavaScript:** complies literally with NFR-01, but
   RSA key generation on the phone is slow and unpredictable, and affects onboarding.
2. **RS256 for holder key binding using a native module (react-native-quick-crypto):** fast
   native RSA, but requires an Expo development build instead of Expo Go, which adds build
   setup and slows down development.
3. **ES256 (ECDSA P-256) for holder key binding using @noble/curves:** fast, pure JavaScript,
   audited, and works in Expo Go. Issuer signatures remain RS256.

### Decision

Use **ES256 (ECDSA with P-256 and SHA-256)** for the holder key-binding JWT, implemented with
@noble/curves.

Issuer credential signatures **remain RS256**, as specified in the mid-point report.

| Signature                   | Algorithm | Where it runs                   |
| --------------------------- | --------- | ------------------------------- |
| Issuer credential signature | RS256     | Backend (Node.js native crypto) |
| Holder key-binding JWT      | ES256     | Mobile wallet (@noble/curves)   |

The verifier accepts only RS256 for issuer signatures and only ES256 for key-binding JWTs.
`crypto-core`'s `verifySdJwt()` already rejects any issuer algorithm other than RS256 (including
`none` and HS256). The ES256-only key-binding check is `verifyKeyBinding()` (30 Nov 2026), used by the verifier in
Sprint 3; the spike configured `@sd-jwt/core` the same way (`allowedIssuerAlgorithms: ['RS256']`,
`allowedKeyBindingAlgorithms: ['ES256']`).

NFR-01 is refined as follows: _issuer-signed credentials shall use RS256; holder key-binding
proofs shall use ES256._

### Reason

- RSA key generation in pure JavaScript is too slow for a good onboarding experience on mobile
  devices, particularly lower-end phones.
- ES256 key generation and signing are fast in pure JavaScript and work in Expo Go without native
  modules.
- ES256 is a widely used JOSE algorithm (RFC 7518) and is commonly used for key binding in SD-JWT
  VC and digital identity wallet implementations.
- Keeping RS256 for issuer signatures preserves the design in the mid-point report for the trust
  relationship between issuers and verifiers.
- Staying with Expo Go keeps the development workflow simple within the five-week development
  window.
- The spike verified the complete flow: RS256 issuance, ES256 key binding on a real phone, and
  successful verification on Node.js.

### Consequences

- The wallet generates a P-256 key pair during onboarding and stores the private key in the
  device's secure store (Sprint 2).
- Issued credentials include the holder's ES256 public key in `cnf.jwk`. The backend's
  `signCredential()` already accepts only an EC P-256 public JWK (no `d`), checks the point is on
  the curve and keeps only `kty`, `crv`, `x` and `y`; it records the key's RFC 7638 thumbprint.
- The verifier must support two algorithms: RS256 for the issuer signature and ES256 for key
  binding.
- The final report must document NFR-01 as refined, with the justification above.
- If the supervisor requires RS256 for key binding, Option 2 (native module with an Expo
  development build) is the fallback, with additional setup effort in Sprint 2.

## Decision 008: PostgreSQL, with embedded PGlite for development and hand-written migrations

- **Date:** Fri 20 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-ISS-01, FR-ISS-02, FR-ISS-03, FR-WAL-05, FR-BAK-01, NFR-08
- **Related:** [database-design.md](../database/database-design.md),
  [`backend/migrations/`](../../backend/migrations/),
  [development-setup.md](../development-setup.md)
- **Evidence:** [`backend/test/db/schema.test.ts`](../../backend/test/db/schema.test.ts)
  (migrations, checksums, Drizzle schema matches the SQL),
  [`backend/test/db/records.test.ts`](../../backend/test/db/records.test.ts) (constraints),
  [`backend/test/db/seed.test.ts`](../../backend/test/db/seed.test.ts),
  [`backend/test/db/seed-disk.test.ts`](../../backend/test/db/seed-disk.test.ts) (on-disk
  database; split out of `seed.test.ts` on 24 Nov 2026),
  [`backend/test/config.test.ts`](../../backend/test/config.test.ts) (production requires
  `postgres://`); [s1-database-tests-96-pass.png](evidence/s1-database-tests-96-pass.png),
  [s1-database-inspect-tables.png](evidence/s1-database-inspect-tables.png),
  [s1-database-health-up.png](evidence/s1-database-health-up.png)

### Context

The backend stores issuers, signing-key metadata, staff, holder records, credential records and
offers. These records have real relationships (issuer → holder → credential → offer, and reissue
chains between credentials), and several integrity rules matter for security: one active
signing key per issuer, a credential that is not pending must record the key it was signed with,
and pre-authorised codes are stored only as hashes.

The developer works on Windows, on a five-week schedule, and wanted no database server to
install or run during development and tests. Claims differ between the Employment and KYC
credentials, so part of the data is document-shaped.

### Options considered

1. **PostgreSQL server for all environments:** the real database everywhere, but it must be
   installed and running for every development session and test run.
2. **SQLite for development, PostgreSQL in production:** easy locally, but a different SQL
   dialect, so constraints and queries could behave differently in production.
3. **PostgreSQL, with PGlite (PostgreSQL compiled to WebAssembly) for development and tests:**
   the same database engine everywhere, with nothing to install locally.
4. **A document database (e.g. MongoDB):** flexible claims, but integrity rules would have to
   live in application code.

For schema changes: **drizzle-kit generated migrations** or **hand-written SQL migrations**.

### Decision

Use **PostgreSQL** (option 3):

- **Development:** embedded **PGlite** (`DATABASE_URL=pglite://./.data/univault`, the default).
- **Tests:** in-memory PGlite (`pglite://memory`), a fresh database per test file.
- **Production:** a **hosted PostgreSQL** server (e.g. Neon or Supabase) through the `pg`
  driver; `DATABASE_URL` must be a `postgres://` URL.

Schema changes are **hand-written SQL files** in `backend/migrations/` (`NNNN_description.sql`),
applied in order, each in a transaction, and protected by a checksum recorded in
`schema_migrations`. Current migrations: `0001_initial_schema.sql` (6 tables: `issuers`,
`issuer_keys`, `issuer_staff`, `holders`, `credential_records`, `credential_offers`),
`0002_staff_login_protection.sql`, `0003_holder_audit.sql` and `0004_offer_invalidation.sql`.
Queries use **Drizzle ORM**; `src/db/schema.ts` mirrors the SQL and a test checks the two agree.
**drizzle-kit is not used.**

### Reason

- Integrity rules are enforced by the database itself (foreign keys, CHECK constraints, partial
  unique indexes), not only by application code.
- `jsonb` stores the claims, which differ per credential type, without giving up relational
  integrity.
- PGlite is genuine PostgreSQL (17), so development, tests and production run the same SQL, with
  no native binaries to install on Windows.
- Each test file gets a fresh in-memory database, so tests are isolated and repeatable.
- Hand-written DDL is easy to review and can be quoted in the report; drizzle-kit would add
  extra native binaries.

### Consequences

- Production refuses the embedded database (`DATABASE_URL` must be `postgres://…`).
- Applied migrations must never be edited; every change is a new migration file, and
  `schema.ts` must be updated to match.
- PGlite has a single connection and runs one transaction at a time: code inside a transaction
  must use the transaction handle (`tx`), or it waits on itself (Sprint 1, Issue 5).
- PGlite start-up is slow on Windows, so the test timeouts are generous (Sprint 1, Issue 4).

## Decision 009: Issuer staff authentication (JWT, database re-check and lockout)

- **Date:** Fri 20 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-ISS-01, NFR-06, NFR-08
- **Related:** [issuer-staff-authentication.md](../security/issuer-staff-authentication.md),
  migration `backend/migrations/0002_staff_login_protection.sql`
- **Evidence:** [`backend/test/auth.test.ts`](../../backend/test/auth.test.ts),
  [`backend/test/passwords.test.ts`](../../backend/test/passwords.test.ts), isolation tests in
  each API test file; [s1-auth-tests-140-pass.png](evidence/s1-auth-tests-140-pass.png),
  [s1-auth-login-and-staff-list.png](evidence/s1-auth-login-and-staff-list.png),
  [s1-auth-officer-forbidden.png](evidence/s1-auth-officer-forbidden.png)

### Context

Issuer staff (officers and admins at employers and banks) must log in to the issuer portal
before they can create holder records, issue credentials or manage signing keys. Each staff
member belongs to exactly one issuer, and one issuer must never see or act on another issuer's
data. Verifiers and wallets do not log in as staff.

### Options considered

1. **Server-side sessions with a cookie:** easy to revoke, but needs a session store and CSRF
   protection, and is awkward for a separate portal origin.
2. **Stateless JWT access tokens only:** simple and scalable, but a disabled account or a changed
   role keeps working until the token expires.
3. **Short-lived JWT access tokens, with the staff member reloaded from the database on every
   request:** stateless tokens, but changes to an account take effect immediately.
4. **An external identity provider (OAuth/OIDC):** strong, but too much setup for the prototype.

### Decision

Use option 3:

- Login with email and password returns an **HS256 JWT** (1 hour by default,
  `JWT_EXPIRES_IN_SECONDS`, allowed range 300–86400) with issuer `univault-backend` and audience
  `univault-issuer-portal`. Only HS256 is accepted.
- `requireAuth` verifies the token and **reloads the staff member from the database** on every
  request; role, active status and issuer come from the database, not from the token.
- **Roles:** officers manage holders, issue and reissue credentials and create offers; admins can
  also revoke, manage keys and list staff.
- **Isolation:** the issuer always comes from the login, never from the request body. Another
  issuer's records return `404`; a wrong `:issuerId` in the URL returns `403`
  (`requireOwnIssuer`).
- **Brute-force protection:** an account is locked for 15 minutes after 5 consecutive failed
  logins (`423 ACCOUNT_LOCKED`; `LOGIN_MAX_FAILED_ATTEMPTS`, `LOGIN_LOCKOUT_MINUTES`), and a
  per-IP rate limit allows 20 login attempts per 15 minutes (`429`; `LOGIN_RATE_LIMIT_MAX`,
  `LOGIN_RATE_LIMIT_WINDOW_MINUTES`).
- Passwords are stored as **scrypt** hashes; every failed login returns the same
  `401 INVALID_CREDENTIALS`, and a hash is always checked so response times are similar.

### Reason

- Reloading the staff member on each request removes the main weakness of stateless tokens
  (disabled users and changed roles) at the cost of one indexed query.
- Taking the issuer from the login, and answering `404` for other issuers' records, prevents one
  organisation from discovering or changing another's data.
- Lockout and rate limiting together slow down guessing against one account and across many
  accounts.
- jose and Node's built-in scrypt are well-tested building blocks, so no cryptography is written
  by hand.

### Consequences

- Logout does not invalidate a token on the server; tokens are short-lived and the portal
  discards them. A deny-list or refresh tokens could be added later.
- The rate limiter counts in memory; several backend instances would need a shared store.
- `JWT_SECRET` (at least 32 characters) is required in production; in development a temporary
  secret is generated, so everyone is signed out on restart.
- No multi-factor authentication or password reset in the prototype.

## Decision 010: Credential signing deferred to wallet redemption (holder binding)

- **Date:** Fri 20 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-ISS-01, FR-ISS-02, NFR-01, NFR-06, NFR-08
- **Related:** [credentials-api.md](../api/credentials-api.md) (sections 1, 2 and 4),
  [database-design.md](../database/database-design.md) (`credential_records`)
- **Evidence:** [`backend/test/credentials.test.ts`](../../backend/test/credentials.test.ts)
  (61 tests: pending creation, `signCredential`, single-use signing, holder key validation);
  [s1-credentials-issue-employment.png](evidence/s1-credentials-issue-employment.png),
  [s1-credentials-issue-kyc.png](evidence/s1-credentials-issue-kyc.png),
  [s1-credentials-duplicate-409.png](evidence/s1-credentials-duplicate-409.png),
  [s1-credentials-isolation-404.png](evidence/s1-credentials-isolation-404.png)

### Context

Every UniVault credential carries `cnf.jwk`, the public key of the holder's wallet (Decision
007). The verifier later checks a key-binding JWT signed with the matching private key, which
stops a copied credential from being presented by someone else.

The wallet key is created on the phone and only reaches the issuer when the holder scans the QR
offer and redeems it (Sprint 2). Issuer staff, however, start issuance from the issuer portal
before that moment.

### Options considered

1. **Sign when staff click "issue", without `cnf`:** simple, but the credential is not bound to
   any device and can be replayed by anyone who obtains it.
2. **Sign when staff click "issue", with a placeholder key, and re-sign later:** two signatures
   for one credential, and the first one would be unbound.
3. **Create a pending record when staff issue, and sign at redemption with the wallet's key:** one
   signature, always bound to the real wallet key.

### Decision

Use option 3:

- `POST /api/v1/credentials` creates a **pending** credential record: claims re-validated
  against the schema and snapshotted, `age_over_18` recalculated, expiry fixed (Decision 005),
  and an active issuer key required. Nothing is signed.
- `signCredential(credentialId, holderPublicJwk)` in
  `backend/src/services/credentials.service.ts` signs the SD-JWT with the issuer's **active**
  key when the wallet redeems its offer. It accepts only an EC P-256 **public** JWK, refuses a
  credential that has already expired, recalculates `age_over_18` on the signing date, and
  updates the record `WHERE status = 'pending'`, so a credential is signed at most once.
- The compact SD-JWT is returned to the caller only; it is never stored or logged. The record
  keeps `issuer_kid` and the RFC 7638 `holder_key_thumbprint`.
- A holder can have only one `pending` or `valid` credential of each type
  (`409 ACTIVE_CREDENTIAL_EXISTS`); the holder row is locked (`SELECT … FOR UPDATE`) during that
  check.

### Reason

- A credential is never signed without a holder key, so every credential in circulation is
  device-bound.
- Exactly one signature per credential keeps the audit trail simple: `issued_at`, `issuer_kid`
  and the holder key are recorded together, as the database CHECK constraint requires.
- Signing at redemption also uses the issuer's current key, so key rotation needs no special
  handling for credentials issued but not yet collected.

### Consequences

- The redemption endpoint (`POST /api/v1/issuers/:issuerId/credential` since 29 Nov 2026, Decision 029)
  must call `signCredential` after checking the pre-authorised code; no other code path signs
  credentials.
- A pending credential that is never redeemed blocks a new credential of the same type for that
  holder until it expires, unless an admin revokes it: `POST /credentials/:id/revoke` accepts
  `pending` as well as `valid` credentials (Decision 012).
- A credential revoked or superseded before redemption can never be signed: `signCredential`
  updates only `WHERE status = 'pending'`, and revoke/reissue invalidate the open offers.
- `kyc_verification_date` is taken from the date the pending record was created, not from the
  signing date.
- **Binding is a rule of crypto-core (30 Nov 2026):** `createSdJwt()` makes `cnf` itself from a required `holderJwk` (`null` =
  unbound on purpose; left out, it throws) and refuses a `cnf` among the claims; `verifySdJwt()` requires `cnf` for
  `dc+sd-jwt`, and can compare it with an expected key. `cnf` and the other claims of SD-JWT VC draft 27 section 2.2.2.3 can
  never be disclosable. Earlier only `signCredential()` made sure of this.

## Decision 011: OpenID4VCI pre-authorised code offer format

- **Date:** Fri 20 Nov 2026
- **Sprint:** S1
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-ISS-01, NFR-01, NFR-06, NFR-08
- **Related:** [credential-offers-api.md](../api/credential-offers-api.md), migration
  `backend/migrations/0004_offer_invalidation.sql`;
  [OpenID for Verifiable Credential Issuance 1.0](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0.html)
- **Evidence:** [`backend/test/credential-offers.test.ts`](../../backend/test/credential-offers.test.ts)
  (40 tests); [s1-offers-create-payload.png](evidence/s1-offers-create-payload.png),
  [s1-offers-qr-content-decoded.png](evidence/s1-offers-qr-content-decoded.png),
  [s1-offers-old-invalidated.png](evidence/s1-offers-old-invalidated.png),
  [s1-offers-status-active.png](evidence/s1-offers-status-active.png),
  [s1-offers-isolation-404.png](evidence/s1-offers-isolation-404.png),
  [s1-offers-tests-287-pass.png](evidence/s1-offers-tests-287-pass.png)

### Context

After issuer staff create a pending credential, it has to reach the holder's wallet. The holder
is usually in front of the officer (HR desk or bank counter) and scans a QR code shown in the
issuer portal. The QR content must tell the wallet which issuer and credential type the offer is
for, and carry something the wallet can exchange for the signed credential (Sprint 2), without
the holder having an account at the issuer.

### Options considered

1. **A custom QR format** (e.g. `univault://offer?id=…&secret=…`): simple, but invented for this
   project, with no standard to point to and no interoperability.
2. **OpenID4VCI credential offer, authorisation code flow:** standard, but the wallet would have
   to log in to the issuer, which the holder has no account for.
3. **OpenID4VCI credential offer, pre-authorised code flow:** standard; the issuer has already
   identified the holder in person, so a one-time code in the QR is the authorisation.

### Decision

Use the credential offer of **OpenID for Verifiable Credential Issuance 1.0** (Final
Specification, approved by the OpenID Foundation in September 2025;
<https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0.html>) with the
**pre-authorised code grant**:

```json
{
  "credential_issuer": "<PUBLIC_BASE_URL>/api/v1/issuers/<issuerId>",
  "credential_configuration_ids": ["EmploymentCredential"],
  "grants": {
    "urn:ietf:params:oauth:grant-type:pre-authorized_code": { "pre-authorized_code": "<code>" }
  }
}
```

The QR content is `openid-credential-offer://?credential_offer=` + the URL-encoded JSON (offer
by value). `credential_configuration_ids` holds `EmploymentCredential` or `KYCCredential`.

- The code is 256 random bits (`crypto.randomBytes(32)`, base64url); only its SHA-256 hash is
  stored.
- An offer expires after `CREDENTIAL_OFFER_TTL_SECONDS` (default 600 when decided; 300 since
  26 Nov 2026, see Consequences) and never outlives its credential.
- Only one usable offer per credential: a new offer invalidates the previous usable one
  (`invalidated_at`, migration 0004; the credential row is locked).
- The response carrying the code is sent once, with `Cache-Control: no-store`; the code is never
  logged or returned again. `GET /api/v1/credential-offers/:offerId` returns only the derived
  status (`active`, `redeemed`, `expired`, `invalidated`).

### Reason

- OpenID4VCI 1.0 is a final, published standard for issuing credentials to wallets, and the EU
  Digital Identity Wallet Architecture and Reference Framework (ARF) names OpenID4VCI as its
  issuance protocol. Using it gives recognised field names and a specification to justify the
  design against.
- The pre-authorised code flow matches how UniVault issues: staff have already verified the
  holder, so no holder login at the issuer is needed.
- Offer by value keeps the QR self-contained: the wallet doesn't need an extra request to fetch
  the offer.
- Storing only a hash means a database leak cannot be used to claim credentials, as with
  passwords.

### Consequences

- The token and credential exchange is implemented (29 Nov 2026,
  [openid4vci-api.md](../api/openid4vci-api.md)) at each issuer's own endpoints
  (`/api/v1/issuers/:issuerId/token`, `/nonce`, `/credential`), not at `/credential-offers/…` as
  planned here (Decision 029). `failed_attempts` counts refused requests with a known code; guessing is
  limited by the 256-bit code and the rate limit.
- The OpenID4VCI issuer metadata (`/.well-known/openid-credential-issuer`) is implemented since 29
  Nov 2026 (Decision 029); the optional transaction code (`tx_code`) is not.
- `PUBLIC_BASE_URL` must be reachable by the phone (the laptop's LAN IP during testing), because
  `credential_issuer` is built from it.
- Revoking or reissuing a credential invalidates its open offers in the same transaction
  (Decision 012), so a QR code for a withdrawn credential can no longer be redeemed.
- **Offer lifetime reduced from 10 to 5 minutes (26 Nov 2026):** enough time for the holder to
  scan and accept, and a shorter window for an intercepted QR code to be misused.
  (`CREDENTIAL_OFFER_TTL_SECONDS` default 600 → 300.)

**Follow-up (26 Nov 2026):** a backend test now checks the offer against OpenID4VCI 1.0
(`checkOpenId4VciOffer`); every field name already matched. Production refuses a non-https
`PUBLIC_BASE_URL` (the `credential_issuer`). Offers gained `serverTime`, an
`invalidation_reason` (migration 0008) and a cancel endpoint; `tx_code` stays out and the
portal keeps the code in memory only (Decision 021).

## Decision 012: Reissue supersedes immediately; status changes recorded as append-only events

- **Date:** Tue 24 Nov 2026
- **Sprint:** S2 (Sprint 1 carry-over)
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-ISS-03, FR-BAK-01, NFR-06, NFR-08
- **Related:** [credentials-api.md](../api/credentials-api.md) (sections 2 and 6),
  [credential-offers-api.md](../api/credential-offers-api.md) (section 4),
  [database-design.md](../database/database-design.md) (sections 3, 4 and 8), migrations
  `backend/migrations/0005_revocation_and_status_events.sql` and
  `0006_reason_value_checks.sql`
- **Evidence:** [`backend/test/credential-revocation.test.ts`](../../backend/test/credential-revocation.test.ts)
  (revoke, reissue, events, signing safety, concurrency),
  [`backend/test/db/records.test.ts`](../../backend/test/db/records.test.ts) and
  [`backend/test/db/schema.test.ts`](../../backend/test/db/schema.test.ts) (CHECK, UNIQUE and
  append-only rules; migration backfill); evidence script `scripts/evidence/s1-revocation.ps1`
  (sections 1–7)

### Context

FR-ISS-03 requires that a credential is never edited in place: a change of data, a lost wallet
or a renewal means the old credential is withdrawn and a new one issued. Credentials are signed
only when the wallet redeems an offer (Decision 010), so a replacement starts as `pending` and
becomes `valid` later, possibly never if the holder does not scan the new QR code.

Two questions had to be answered: **when** the old credential stops being valid, and **how** the
issuer can later show who changed a credential's status, when and why (audit, PDPA
accountability), given that the credential row only holds its current state.

### Options considered

**When the old credential is superseded:**

1. **Supersede at reissue:** in one transaction, the old credential becomes `superseded` and the
   pending replacement is created. The holder has no valid credential of that type until they
   redeem the new offer.
2. **Supersede at redemption of the replacement:** the old credential stays `valid` until the
   wallet redeems the new one; only then is it superseded. The holder is never without a
   credential, but two credentials of the same type are briefly "active" together, and the old
   data (e.g. a former designation, or a key on a lost phone) stays presentable until the
   holder acts.

**How status changes are recorded:**

1. **Columns on the credential row only** (`revoked_at`, `superseded_at`, …): shows the last
   change, not the history.
2. **An append-only `credential_status_events` table**, written in the same transaction as
   each change.

### Decision

- **Reissue supersedes immediately** (option 1). `POST /credentials/:id/reissue` locks the old
  credential and the holder, builds the replacement from the holder's current record through
  the issuance code, sets the old credential to `superseded`, inserts the new one as `pending`
  with `replaces_credential_id`, and invalidates the old credential's open offers. Only `valid`
  credentials can be reissued; a pending one is revoked and issued again.
- **Revoke** (`POST /credentials/:id/revoke`, admin only) accepts `pending` and `valid`
  credentials, with a reason from a fixed list and an optional note (required for `other`).
- **Every status change is an event** in `credential_status_events`: creation, signing at
  redemption (no staff member), revocation and supersede (reason, note, staff). The table is
  append-only (a trigger refuses UPDATE and DELETE), its issuer must match the credential's
  (composite foreign key), and `GET /credentials/:id/events` returns it oldest first.
- The credential row keeps its current state for fast reads: `revoked_at`,
  `revoked_by_staff_id`, `revocation_reason`, `superseded_at`, `superseded_by_staff_id`, with
  CHECK constraints tying each group to its status.

### Reason

- Reissue happens because the old credential is wrong or unsafe (changed data, lost or
  compromised wallet). Leaving it valid until the holder redeems the replacement would keep
  wrong data or a stolen key presentable for an unknown time; superseding at once removes that
  window.
- It keeps the rule "at most one pending or valid credential per holder and type" exact, with no
  special case for a credential that is about to be replaced.
- Doing everything in one transaction means there is never a moment with two active credentials,
  or a superseded credential without a replacement.
- An append-only history answers "who withdrew this credential, when and why" for the audit
  trail and the report, without trusting a mutable row; writing it in the same transaction as
  the change means the history can never disagree with the current status.

### Consequences

- Between reissue and redemption the holder has **no valid credential** of that type. Staff
  should create the new offer straight away; the issuer portal should show this.
- Migration 0005 replaced two 0001 rules: a pending credential can now be revoked without having
  been signed, and a superseded credential records `superseded_at` instead of `revoked_at`.
  Existing rows were migrated and a history was backfilled.
- Staff members who appear in the history cannot be deleted (`ON DELETE RESTRICT`); they are
  deactivated instead.
- Notes may contain personal data: they are stored only in the history, returned only to the
  credential's issuer, never logged, and limited to 500 characters.
- The status endpoint (FR-BAK-01, built in Decision 013) reads `revoked` and `superseded` from
  the credential row; wallets and verifiers treat both as "not valid".
- Reason values are limited to the API enums in the database too (migration 0006, CHECK
  constraints added `NOT VALID`, so free-text reasons stored before 0005/0006 are kept). Adding
  a reason means a new migration as well as a code change.
- A holder record that no longer passes its schema is reported the same way by issuance and
  reissue (`422 HOLDER_DATA_INVALID`), because both use one code path.
- **Expired credentials (26 Nov 2026):** revoke and reissue check the **stored** status, and an
  expired credential is stored `valid` (Decision 013). So an expired credential **can be
  renewed by reissue** (the old one is superseded, the replacement is pending with a new expiry
  from today; any reissue reason, usually `validity_extension`). An admin **can also revoke
  it**: that hides nothing and records the issuer's intent, and the public status changes from
  `expired` to `revoked`. This was already the code's behaviour; it is now tested
  (`test/credentials-table.test.ts`) and documented (`docs/api/credentials-api.md` §6.5). The
  portal calls the reissue "Renew" for an expired credential.
- The reissue checks live in one function, `prepareReissue()`, shared by the reissue and its
  no-write preview (`POST /credentials/:id/reissue/preview`), as `prepareIssuance()` is for
  issuance (Decision 019). The one-active-credential check now runs before the supersede and
  leaves out the credential being replaced, so the preview gives the same answer as the reissue.
- **Temporary:** until Sprint 2 builds redemption, a development-only route
  (`POST /api/v1/dev/credentials/:id/simulate-redemption`, `DEV_SIMULATE_REDEMPTION=true`,
  refused in production, one warning logged at start-up when enabled) is the only way to make
  a credential `valid` for manual testing. It is removed in Sprint 2 when wallet redemption
  ships.

## Decision 013: Per-credential status endpoint; IETF Token Status List as future work

- **Date:** Tue 24 Nov 2026
- **Sprint:** S2 (Sprint 1 carry-over)
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-VER-02, FR-WAL-05, FR-ISS-03, FR-BAK-01, NFR-06, NFR-08
- **Related:** [status-api.md](../api/status-api.md),
  [credentials-api.md](../api/credentials-api.md) (sections 2, 4 and 6.4),
  [database-design.md](../database/database-design.md) (section 4), Decision 003 (the
  `status` claim), Decision 006 (status-list code not bundled), Decision 012 (revoke and
  reissue), migration `backend/migrations/0007_dev_simulated_expiry_event.sql`
- **Evidence:** [`backend/test/credential-status.test.ts`](../../backend/test/credential-status.test.ts)
  (status rules, boundary, 404 hiding, headers, CORS, rate limit, logging, `jti`/`exp`),
  [`backend/test/dev-routes.test.ts`](../../backend/test/dev-routes.test.ts) (simulated
  expiry); evidence script `scripts/evidence/s1-status.ps1` (sections 1–7)

### Context

A verifier that checks an SD-JWT's signature and `exp` still can't tell whether the issuer
has since revoked or replaced it (Decision 012). FR-BAK-01 needs an online way to ask "is
this credential still good?". Every credential already carries `jti` (the credential ID,
always visible) and `status.status_uri` (Decision 003). What was left open was how
verifiers get the status, and what that costs in privacy.

The IETF OAuth working group's **Token Status List (TSL)**
(draft-ietf-oauth-status-list) is the emerging standard for this. When checked on 24 Nov
2026, the datatracker listed draft -21 (21 June 2026) as "Proposed Standard" with IESG
state "RFC Ed Queue" and RFC Editor status "In Progress (Second Edit)". It has been
approved for publication but has no RFC number yet.

### Options considered

1. **Per-credential lookup** (`GET /status/:credentialId`): the verifier asks about one
   credential and gets `valid`, `revoked`, `superseded` or `expired`. Simple to build and
   test, and the answer is always current. But the issuer sees every lookup (which
   credential, when, and from which network address), so it can observe where a holder
   uses the credential. And `jti` is the same value at every verifier, so verifiers who
   collude can link presentations.
2. **IETF Token Status List:** the issuer publishes a signed, compressed bit array (a
   status list token); each credential carries `status.status_list.{idx, uri}`. A verifier
   downloads the whole list (which can be cached) and reads one entry. The issuer can't
   tell which credential was checked (herd privacy, better for large lists), and there is
   no per-credential identifier to leak. The costs: a signed list per issuer, index
   allocation, list signing and refresh, cache-lifetime trade-offs, a different `status`
   claim shape, and client code in the wallet and verifier (the status-list code that
   Decision 006 left out). The specification was not yet published as an RFC.
3. **No online status:** rely on short credential lifetimes and `exp` only. No lookups to
   leak, but revocation (FR-ISS-03) would have no effect until expiry, which is a year or
   more. This fails FR-BAK-01.

### Decision

- **Option 1 for the prototype:** a public, unauthenticated
  `GET /api/v1/status/:credentialId` that returns exactly
  `{ credentialId, status, expiresAt, checkedAt }`.
- **One status rule:** `effectiveStatus(record, now)` in `credential-status.ts`, with
  precedence revoked > superseded > expired > valid. Expired is inclusive (`now >=
expires_at`) and computed, never stored. The issuer portal's `effectiveStatus` field
  uses the same function. The clock is injected.
- **Minimise what the endpoint reveals:**
  - only signed credentials (`issued_at` set) have a public status: unknown IDs and
    credentials that were never signed (pending, or revoked while pending) get the same
    `404 CREDENTIAL_STATUS_NOT_FOUND`;
  - no reasons, replacements, holder or staff data;
  - `Cache-Control: no-store`;
  - a per-IP rate limit (`STATUS_RATE_LIMIT_MAX` / `_WINDOW_MINUTES`);
  - CORS open to any origin for this `GET` route only, without credentials.
- **Minimise what the issuer keeps:** lookups are logged at debug level only (credential ID
  and result, never the IP) and never stored in the database. Every log line of this route
  shows the route template `/api/v1/status/:credentialId` instead of the URL.
- **Token and status always agree:** `jti` is the credential ID (non-disclosable), and
  `expires_at` is stored in whole seconds so that `exp` equals it exactly.
- **Token Status List is recorded as future work.**

### Reason

- The project scope is a single-issuer-per-organisation prototype with a handful of
  credentials. Herd privacy, TSL's main benefit, needs large lists to mean anything.
- Option 1 reuses the existing table and the Decision 012 columns: no new signing
  artefact, no index allocation, no list refresh job. It can be tested end to end
  within the sprint.
- Revocation takes effect at once (no list cache lifetime), which is easy to demonstrate
  for FR-ISS-03 and FR-BAK-01.
- TSL was approved but not yet an RFC, and `@sd-jwt/core` (Decision 006) doesn't bundle
  status-list support. Adding it now would mean new library code in the wallet and the
  verifier.
- The privacy cost is known, written down and reduced (minimal answer, no stored lookups,
  debug-only logs, rate limit) rather than ignored.

### Consequences

- **Privacy trade-off:**
  - the issuer _could_ observe when and from where a credential is checked;
  - `jti` is a correlatable identifier across verifiers.
    These are accepted for the prototype, and the dissertation should discuss them (NFR-08).
- The `status` claim uses UniVault's own `status_uri` shape, not TSL's
  `status_list.{idx, uri}`. Moving to TSL later means a new claim shape for newly issued
  credentials. Old credentials can keep the per-credential endpoint until they expire.
- A credential revoked while pending is hidden (404) like any never-signed credential: no
  verifier can hold it. The issuer API still shows `revoked` for it (`effectiveStatus()` is
  unchanged).
- **FR-BAK-01 push-pull:** this endpoint is the **pull** half of FR-BAK-01's dual push-pull
  synchronisation. Verifiers and wallets ask when they need to, and `checkedAt` is the
  staleness timestamp: how old the answer is. The **push** half (notifying wallets of
  status changes) is planned for a later sprint.
- Verifiers must treat `revoked`, `superseded` and `expired` as "not valid", and an
  unreachable endpoint as "status unknown" (verifier policy, Sprint 3).
- The rate limiter counts in memory. Several backend instances would need a shared store.
- **Temporary:** `POST /api/v1/dev/credentials/:id/simulate-expiry` (same
  `DEV_SIMULATE_REDEMPTION` guards) exists only to demonstrate `expired`. It needs a
  `valid → valid` event with reason `dev_simulated_expiry`, which migration 0007 allows.
  The route is removed in Sprint 2 with simulate-redemption; the migration stays.

## Decision 014: Encrypted key file or encrypted env bundle, decrypted once in a central key store; KMS/HSM as future work

- **Date:** Tue 24 Nov 2026
- **Sprint:** S2 (Sprint 1 carry-over)
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** NFR-01, FR-ISS-02, NFR-08
- **Related:** [issuer-key-management.md](../security/issuer-key-management.md),
  [issuer-keys-api.md](../api/issuer-keys-api.md), Decision 006 (library), Decision 010 (signing
  at redemption), `backend/src/keys/key-store.ts`, `backend/src/keys/startup-check.ts`,
  `scripts/check-secrets.js`
- **Evidence:** [`backend/test/key-store.test.ts`](../../backend/test/key-store.test.ts)
  (sources, every error code, 503 mapping, decrypt-once, rotation, degraded and strict
  start-up, public-only JWKS, leak scan, single owner),
  [`backend/test/key-startup.test.ts`](../../backend/test/key-startup.test.ts) (real
  processes: strict exits, degraded start, env mode, production configuration, keys:bundle),
  [`backend/test/check-secrets.test.ts`](../../backend/test/check-secrets.test.ts); evidence
  script `scripts/evidence/s1-keys.ps1` (sections 1–8)

### Context

Issuer private keys sign every credential (NFR-01, FR-ISS-02). Until now they were encrypted
PEM files in `ISSUER_KEYS_DIR`, and `signCredential()` read and decrypted the file on every
signing. The final demo runs on a cloud host with an **ephemeral filesystem**: files written at
runtime vanish on restart, and the repository must never contain keys. There was also no check
that a loaded key really belonged to its published `kid`. A key problem showed as 500 or 503
depending on where it happened.

### Options considered

1. **Plain PEM in an environment variable:** simplest on any host. But the raw key sits in the
   host dashboard, in shell history and in any environment dump, and one leak is a full
   compromise. Rejected.
2. **Encrypted key file only:** what existed. Safe at rest, but it doesn't work on an
   ephemeral filesystem without a persistent volume, which the demo host does not offer.
3. **Encrypted key file or encrypted env bundle, through one key store:** files locally, and a
   base64 bundle of the _encrypted_ keys as a host secret in the cloud. The passphrase is a
   separate secret. Both modes share one loader, one set of checks and one cache.
4. **Cloud KMS** (AWS KMS, Google Cloud KMS, Azure Key Vault): the key never leaves the
   service, which signs on request. Best practice, but it needs a cloud account and billing,
   per-signature network calls, and a signer interface `@sd-jwt/core` would have to support.
   Too much for the sprint.
5. **HSM:** the strongest protection (a tamper-resistant device), but hardware or a costly
   cloud HSM. Out of scope for a student prototype.

### Decision

- **Option 3.** `ISSUER_KEY_SOURCE=file` (default) reads encrypted PKCS#8 files.
  `ISSUER_KEY_SOURCE=env` reads `ISSUER_KEYS_BUNDLE` (base64 JSON
  `[{ issuerId, kid, encryptedPrivateKeyPem }]`, zod-validated), written by
  `npm run keys:bundle`. In both modes:
  - unencrypted keys are refused;
  - the passphrase comes from `ISSUER_KEY_PASSPHRASE`.
- **One owner:** `src/keys/key-store.ts` is the only code that reads key files, the bundle or
  the passphrase. Signing, generation and rotation, the start-up check, `/health` and the CLI go
  through it. A test enforces this.
- **Decrypt once:** each key is decrypted once, checked (RFC 7638 thumbprint = stored kid;
  derived public key = stored JWK) and kept as a `KeyObject` in a private map. Rotation clears
  and reloads the entry.
- **Errors:** `KeyStoreError` carries only a code, the issuer id and the kid:
  `KEY_NOT_FOUND`, `KEY_DECRYPT_FAILED`, `KEY_UNENCRYPTED`, `KEY_KID_MISMATCH`,
  `KEY_PUBLIC_MISMATCH`, `KEY_SOURCE_INVALID`. The API answers `503 ISSUER_KEY_UNAVAILABLE`
  with a generic message, and the code is logged.
- **Start-up check:** run before listening. **Strict** (exit 1) always in production, or with
  `ISSUER_KEYS_STRICT_STARTUP=true`. Otherwise it warns and starts degraded: only the affected
  issuer's signing fails, and `/health` reports `degraded` (503).
- **Production configuration:**
  - the passphrase has at least 20 characters and isn't the development value from
    `.env.example`;
  - env mode requires the bundle;
  - a non-strict key check is refused.
- **Env mode cannot rotate through the API** (`409 KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE`):
  generate locally, bundle, update the secret, redeploy.
- **Leak prevention:**
  - logger redaction of key fields and the configuration object;
  - a public-only JWKS (test against `d`, `p`, `q`, `dp`, `dq`, `qi`);
  - `check:secrets` now scans the index for PEM private keys, base64-encoded PEM and
    `*.bundle.b64`, as well as by file name;
  - `*.bundle.b64` added to `.gitignore`.
- **Cloud KMS or HSM is future work.** The key store is the seam where it would plug in.

### Reason

- The bundle works on a host with an ephemeral filesystem, without a persistent volume, and
  without ever putting a raw key anywhere. A leaked bundle alone is useless without the
  separately stored passphrase.
- A single owner makes the rule "keys never leak" checkable: one module to review, one error
  type, one place to add a KMS later.
- Decrypting once removes per-signature file reads and decryption.
- The start-up check catches a wrong passphrase, a swapped file or a stale bundle at deploy
  time, not at the first signing in front of a user.
- Strict-in-production with degraded-in-development keeps local work possible when one key is
  missing, while a misconfigured deployment can't go live.
- Options 4 and 5 are the right answer for a real issuer (NFR-01), but not within the sprint,
  budget or library constraints. Recording them keeps the trade-off visible for the report.

### Consequences

- **Process memory:** the decrypted key is still in process memory while the server runs.
  An attacker who controls the process can use it. Only a KMS or HSM removes that.
- **Rotating in env mode** is a redeploy, not an API call. The portal must explain the 409.
- **New settings:** `ISSUER_KEY_SOURCE`, `ISSUER_KEYS_BUNDLE`, `ISSUER_KEYS_STRICT_STARTUP`.
  `.env.example` now carries a development-only passphrase value that production refuses.
- **New CLI command:** `npm run keys:bundle` (`--force` to replace). It checks every key before
  bundling and prints ids, kids and the path only.
- **A real `NODE_ENV=production` start-up** needs PostgreSQL, which isn't available on the
  development machine. Tests and the evidence script therefore prove the production key policy
  with `ISSUER_KEYS_STRICT_STARTUP=true` on the embedded database. The configuration-level
  production refusals (passphrase, bundle) run in real production processes, because they fail
  before the database connects.
- **Signing errors:** a signing key problem is now always `503 ISSUER_KEY_UNAVAILABLE`. It was
  previously `500 ISSUER_KEY_UNAVAILABLE` or `503 KEY_PASSPHRASE_NOT_CONFIGURED`.
  `KEY_PASSPHRASE_NOT_CONFIGURED` remains only for key generation.
- **Failed loads are remembered** for `KEY_RETRY_BACKOFF_SECONDS` (default 30): signings in that
  window get the cached error without another decryption, so a broken key can't be used to make
  the server decrypt on every request. A fixed key is picked up after the window, or at once on
  `reload()` / rotation.

## Decision 015: Frontend stack: React + Vite + TS, React Router, TanStack Query, Tailwind + shadcn/ui, react-i18next, shared portal-ui package

- **Date:** Tue 24 Nov 2026
- **Sprint:** S2 (Sprint 1 carry-over)
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** NFR-02, NFR-04, NFR-05, NFR-08, FR-ISS-01
- **Related:** [issuer-portal.md](../frontend/issuer-portal.md),
  [portal-ui/README.md](../../portal-ui/README.md), Decision 001 (TypeScript), Decision 002
  (root ESLint and Prettier), Decision 016 (token storage)
- **Evidence:** `issuer-portal/test/` (Vitest, React Testing Library, MSW), `portal-ui/test/`,
  `issuer-portal/e2e/login.spec.ts` (Playwright); screenshots listed in
  [evidence/s1-portal-login-guide.md](evidence/s1-portal-login-guide.md)

### Context

The issuer portal is the first frontend; the verifier portal follows in Sprint 3. Both are
staff-facing single-page apps that talk to the existing REST API with a bearer token. They
need:

- English and Sinhala (NFR-02);
- usable and accessible screens (NFR-04, NFR-05);
- no leaks of personal data or secrets (NFR-08).

The issuer side must cover sign-in and, later, holders, credentials and offers (FR-ISS-01).
The repository already uses TypeScript (pinned 5.9.3) with ESM, root ESLint and Prettier, and
`file:` packages built with `tsc` (crypto-core). The developer works alone, on Windows, with a
five-week schedule.

### Options considered

1. **Framework:**
   - **React + Vite + TypeScript (SPA):** small, fast dev server, the portals' planned
     stack (README). No server rendering needed: everything is behind a login and served as
     static files.
   - **Next.js:** routing, server rendering and API routes built in. But it needs a Node
     server (or its own hosting model), adds a second backend layer next to Express, and its
     server/client split is more to learn for little gain behind a login.
2. **Component library:**
   - **MUI or Ant Design:** complete component sets, fast to start. But they are large bundles
     with their own styling systems (Emotion or CSS-in-JS, which needs `style-src
'unsafe-inline'` or nonces under a strict CSP), are hard to restyle, and are opinionated
     about Latin typography.
   - **Tailwind CSS + shadcn/ui:** utility CSS compiled to one static stylesheet (CSP-friendly).
     shadcn/ui components are copied into the code base (owned and editable, accessible markup
     patterns), so only the components in use exist. More hand work per component.
3. **Server state:**
   - **Redux (Toolkit):** one global store. Its strengths (complex client state, middleware)
     are not needed: almost all state here is server data plus the session.
   - **TanStack Query:** caching, loading and error states and refetching for server data,
     with a single `clear()` on logout. The session itself is small React context.
4. **Routing:** React Router (data router: per-route error boundaries, nested layouts) or
   TanStack Router (type-safe, newer). React Router is the more widely documented choice for a
   report.
5. **i18n:** react-i18next (mature, interpolation, typed keys, language detection hooks) or
   FormatJS/react-intl (ICU messages, heavier). The strings are simple, so react-i18next.
6. **Shared layout:**
   - copy the layout into each portal;
   - a shared **`portal-ui`** package (app-agnostic: no routes, API calls or text), built with
     `tsc` like crypto-core and linked with `file:../portal-ui`.

### Decision

- **Stack:** React 19 + Vite 8 + TypeScript 5.9.3 (strict, ESM). All pinned exactly.
  - **Routing:** React Router 8 (data router).
  - **Server state:** TanStack Query 5.
  - **Styling:** Tailwind CSS 4 with shadcn/ui-style components (copied by hand, only the ones
    in use).
  - **i18n:** react-i18next with bundled `en`/`si` resources.
  - **Validation:** zod 4, with the backend's rules (e.g. the trimmed email).
- **`@univault/portal-ui`** holds the reusable layout:
  - AppShell, Sidebar with role filtering, Header, PageHeader;
  - EmptyState/ComingSoon, ErrorBoundary/ErrorFallback, FullPageSpinner;
  - the primitives and the design tokens.

  The verifier portal will consume it in Sprint 3.

- **Tests:**
  - Vitest + React Testing Library + MSW for unit and component tests;
  - one Playwright e2e spec (Chromium) against the real backend on a throwaway database, kept
    out of `npm test`.
- **Lint:** the root ESLint config adds react-hooks (with its React Compiler rules), jsx-a11y
  and react-refresh, scoped to the portal packages.

### Reason

- **Static deployment:** a static SPA fits a portal that is used only after login. It can be
  served by any static host with a strict CSP and no extra server.
- **CSP-friendly styling:** Tailwind's static stylesheet works with `style-src 'self'`.
  CSS-in-JS libraries would need `'unsafe-inline'` or nonces.
- **Small bundle:** shadcn/ui keeps it small and the markup accessible, without a heavy library.
- **Session clean-up:** TanStack Query covers what the portal does (load, cache, refetch, show
  errors). Clearing the cache on logout is one call, which matters for NFR-08: no previous
  user's data stays in memory.
- **One layout:** a shared `portal-ui` package keeps the two portals consistent. Being
  text-free and router-agnostic lets each portal keep its own routes and translations.
- **Tooling:** the stack matches the repository's conventions (TypeScript, ESM, root lint, `file:`
  packages).

### Consequences

- **Updating shadcn/ui components** is manual: they are copied, not a dependency.
- **portal-ui must be built** before the portal runs. `pre…` scripts do this, and Tailwind
  scans `portal-ui/src` (`@source`). Vite dedupes React, because portal-ui has its own copy for
  its tests.
- **Bundle size:** the production bundle is about 561 kB minified (about 175 kB gzip), split
  into react, router, vendor and app chunks. zod and React DOM are the largest parts. Code
  splitting per page can come later, if needed.
- **Windows bindings:** Vite 8 and Tailwind 4 bring native bindings (rolldown, lightningcss,
  oxide). Their win32-x64 packages are pinned in `optionalDependencies`, as in the backend.
- **Sinhala wording** is a developer draft and needs native-speaker review before release.

## Decision 016: Staff token in memory + sessionStorage, never localStorage; httpOnly cookie as future work

- **Date:** Tue 24 Nov 2026
- **Sprint:** S2 (Sprint 1 carry-over)
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** NFR-02, NFR-04, NFR-05, NFR-08, FR-ISS-01
- **Related:** [issuer-portal.md](../frontend/issuer-portal.md) (sections 3 and 6), Decision 009
  (staff authentication: short-lived HS256 JWT, database re-check), Decision 015
- **Evidence:** `issuer-portal/test/session.test.tsx` (restore, 401 mid-session, expiry timer,
  logout, the localStorage spy), `issuer-portal/e2e/login.spec.ts` (sessionStorage only in a real
  browser), `issuer-portal/test/csp.test.ts`

### Context

The backend issues a short-lived bearer JWT (`JWT_EXPIRES_IN_SECONDS`, default 1 hour) on
staff login (Decision 009), and every API call re-checks the account in the database. The
portal must keep that token somewhere:

- staff expect a page refresh not to sign them out (NFR-04);
- a stolen token lets an attacker act as that staff member until it expires (NFR-08: issuer
  staff can see personal data).

The main browser threat is **XSS**: a script running in the portal's origin can read anything
JavaScript can read.

### Options considered

1. **localStorage:**
   - **For:** survives refresh and browser restarts, shared by all tabs.
   - **Against:** readable by any script on the origin (XSS exfiltrates it). It persists after
     the tab and the browser are closed, so it is still there on a shared computer, and it
     stays until it expires.
2. **Memory only (React state):**
   - **For:** not in any storage, gone when the tab closes, the smallest XSS window.
   - **Against:** every refresh or new tab signs the user out, which is bad usability for a
     daily work tool. An XSS script can still use the token while the page is open.
3. **Memory + sessionStorage:**
   - **For:** the live token is in memory, with one copy in sessionStorage, which survives a
     refresh. sessionStorage is per tab and is cleared when the tab closes, so nothing
     outlives the session on a shared computer.
   - **Against:** XSS can still read it, like option 1, but only while the tab is open.
4. **httpOnly, Secure, SameSite cookie, plus CSRF protection:**
   - **For:** JavaScript cannot read the token at all, which is the strongest protection
     against token theft by XSS.
   - **Against:** it needs backend changes:
     - a cookie-issuing login;
     - CSRF tokens (or double-submit) for state-changing requests;
     - CORS with credentials;
     - SameSite rules across the portal's and the API's domains (different sites on most free
       hosts make `SameSite=Strict` impossible).

     XSS can still make requests _as_ the user while the page is open; it just can't take the
     token away.

### Decision

- **Option 3:**
  - the token lives in memory in `AuthProvider`, with **one copy in sessionStorage**
    (`univault.issuer-portal.token`);
  - it is **never written to localStorage**;
  - localStorage holds only the language preference.
- **Restore:** on load, a stored token is validated with `GET /auth/me`. The role and
  organisation come from the server.
- **Session end:** any 401 `TOKEN_EXPIRED` / `INVALID_TOKEN` / `UNAUTHENTICATED` ends the
  session:
  - the token, sessionStorage and the TanStack Query cache are cleared;
  - the user goes to `/login` with a safe `returnTo` and a session-expired message.

  The portal also signs out at the JWT's `exp`, which it reads for timing only and never
  trusts.

- **Logout:** calls the backend, then clears memory, sessionStorage and the query cache.
- **Mitigating XSS**, the remaining risk:
  - a strict production **CSP** (`script-src 'self'`, no inline scripts or eval, `connect-src`
    limited to the portal and the API, `object-src 'none'`, `base-uri 'self'`);
  - `frame-ancestors 'none'` sent by the host;
  - React's escaping, and no `dangerouslySetInnerHTML`;
  - no third-party scripts or CDNs;
  - short token lifetime and the backend's re-check of the account on every request.
- **httpOnly cookie with CSRF protection is future work.** It is the target once the portal and
  the API share a site (one domain) in production.

### Reason

- **Usability:** a refresh keeps the session (option 2 fails this).
- **Lifetime:** nothing outlives the tab, unlike localStorage. On a shared office computer,
  closing the tab ends the session.
- **Size of the change:** no backend redesign is needed now. Decision 009's bearer flow is
  unchanged, and option 4's cookie, CSRF and CORS changes are too much for this sprint.
- **The trade-off is explicit:** options 1–3 all expose the token to XSS. Option 3 limits how
  long it is exposed, and the CSP makes XSS much harder to start with. Recording option 4 keeps
  the path to a stronger design visible for the report.

### Consequences

- **Each tab has its own session:** a new tab means signing in again, because sessionStorage is
  per tab. This is accepted (and arguably safer).
- **Rule:** **never use localStorage for the token or any other secret**. A unit test (spy on
  `localStorage.setItem`) and the e2e test check this. The rule is in CLAUDE.md.
- **CSP:** the production build must keep the CSP. Adding an inline script, a CDN script or
  CSS-in-JS would weaken the main XSS defence and needs a new decision.
- **Expiry:** the token can't be revoked before it expires (no server-side session list). This
  is unchanged from Decision 009: the database re-check rejects disabled accounts at once.
- **Moving to option 4 later** needs:
  - backend changes: login sets the cookie, `requireAuth` reads it, CSRF protection, CORS with
    credentials;
  - the API client to send `credentials: 'include'` instead of the Authorization header.

## Decision 017: Dashboard demo data via the real services, marked by an inactive staff account; reset lifts the append-only guard in one transaction

- **Date:** Wed 25 Nov 2026
- **Sprint:** S2
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-ISS-01, FR-ISS-03, NFR-08
- **Related:** [dashboard-api.md](../api/dashboard-api.md) (section 8), Decision 012
  (append-only status events), Decision 013 (computed expiry), Decision 010 (signing at
  redemption)
- **Evidence:** `backend/test/db/seed-demo.test.ts`, `backend/src/db/seed-demo.ts`,
  `issuer-portal/e2e/login.spec.ts` (the e2e backend runs the seeder)

### Context

The issuer dashboard needs data of every status (active, expiring soon, pending with an offer,
revoked after signing, revoked while pending, superseded, expired) for development, the demo
and the screenshots. Until wallet redemption ships (Sprint 2), nothing creates that data except
manual API calls. The seeder (`npm run db:seed:demo`) must:

- produce data exactly like real use (the real signing path, the real reissue, real events);
- be idempotent, and offer `--reset` that removes **only** its own rows, never data a developer
  created by hand;
- leave every other issuer empty.

Two design problems came up:

1. **Telling demo rows apart.** No column marks a credential as demo data, and claims are
   validated against the schemas, so no extra claim can be added.
2. **Removing history rows.** `credential_status_events` is append-only: a trigger
   (migration 0005) rejects every `UPDATE` and `DELETE`. A reset that keeps the history would
   leave orphaned or foreign-key-blocked rows.

### Options considered

**Marker**

1. **A new column or table (`is_demo`):** explicit, but a schema change for development
   tooling, carried into production.
2. **"All credentials of the demo issuer":** simple, but `--reset` would also delete
   credentials a developer created by hand for that issuer.
3. **A dedicated, inactive staff account performs every demo action** (`demo-data@<issuer
domain>`, `is_active = false`, random password never stored in clear): demo credentials are
   exactly those with `created_by_staff_id` = that account (reissue replacements included,
   because the same account reissues them).

**Reset of history rows**

1. **No reset** (only `db:reset`, which deletes the whole development database).
2. **Leave history rows:** impossible, because the foreign key from events to credentials
   blocks deleting the credentials.
3. **Disable the trigger inside the reset transaction**, delete only the demo credentials'
   events, re-enable it before commit.

### Decision

- **Marker: option 3.** The account can never sign in (inactive; requireAuth rejects it even
  with a token) and shows as "Demo data (development)" in the activity list, so demo actions
  are visibly not a real person's.
- **Reset: option 3.** `removeDemoData()` runs one transaction:
  `ALTER TABLE credential_status_events DISABLE TRIGGER credential_status_events_no_change` →
  delete the demo credentials' offers and events → `ENABLE TRIGGER` → delete the demo
  credentials (one statement, so reissue links between them are checked at its end) → delete
  the demo account. PostgreSQL DDL is transactional: on any failure the rollback leaves the
  trigger enabled, and after commit it is enabled again (a test deletes a non-demo event
  afterwards and expects the rejection).
- **Guards:** seeding and reset refuse `NODE_ENV=production` (the CLI checks before opening the
  database, the functions check again).
- **Realistic timeline:** past steps run with an injected clock, as the tests do, so
  "expiring within 30 days" comes from the real default validity (P1Y) rather than from editing
  `expires_at`; expiry uses the existing dev `simulateExpiry()`.

### Reason

- No schema change for development tooling, and nothing hand-made is ever deleted.
- The append-only guarantee stays intact for all real use: the bypass exists only in a
  development-only command, for one transaction, for rows the seeder itself created.
- Data produced through the real services keeps the dashboard numbers honest: the demo shows
  exactly what Sprint 2 redemption will produce.

### Consequences

- **Append-only is a database rule with one documented, development-only exception.** Any
  other code that wants to change history needs a new decision.
- The table owner must run the reset (true for PGlite and a developer's own PostgreSQL).
- The demo account stays in `issuer_staff` while demo data exists; it appears nowhere a staff
  list is shown in Sprint 1 (the staff page is a placeholder). The Sprint 4 staff page should
  hide or label inactive accounts.
- When wallet redemption replaces the dev routes (Sprint 2), the seeder keeps working
  (`signCredential()` is the real path), but its expired credential needs a replacement for
  `simulateExpiry()`: the injected clock (create and sign more than a year in the past) works
  without it.
- **Demo-derived rows (26 Nov 2026):** `--reset` also removes credentials chained to a demo
  credential through `replaces_credential_id`, followed transitively (for example the
  replacement an officer made by reissuing a demo credential while taking screenshots), with
  their offers and events. They exist only because of the demo data. Keeping them would either
  block the reset (foreign key) or, with the link cleared, leave a credential whose history says
  it replaced one that no longer exists. A staff member's action ON a demo credential (a revoke,
  an offer) is part of that credential's history and goes with it. Credentials that do not
  descend from a demo credential are never touched (`test/db/seed-demo.test.ts`). This refines
  "only its own rows" above to "its own rows and what was derived from them".

## Decision 018: One shared claims-validation package; the portal precompiles the schemas at build time

- **Date:** Thu 26 Nov 2026
- **Sprint:** S2
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-ISS-01, NFR-02, NFR-05, NFR-08
- **Related:** [credential-schemas.md](../schemas/credential-schemas.md), Decision 003, Decision
  004, Decision 005 (`age_over_18` is calculated by the server), Decision 015 (frontend stack)
- **Evidence:** `claims-validation/test/claims-validation.test.ts`,
  `issuer-portal/test/holders-validation.test.ts`, `issuer-portal/e2e/holders.spec.ts`

### Context

The holder registration form in the issuer portal has to check the claims before they are
sent, with the same rules as `POST /holders`: required fields, formats (dates, email), lengths,
allowed values, the KYC `allOf` if/then rules (passport or driving licence → expiry date;
residential address → proof of residence) and the P.O. Box rule. The rules live in the JSON
Schemas in `docs/schemas` (single source of truth). Copying them into the UI would let the
browser and the server drift apart.

Two constraints:

1. **The production CSP** (`script-src 'self'`, no `'unsafe-eval'`, `csp.ts`). Ajv's normal
   `compile()` generates code with `new Function`, which the CSP blocks. The e2e test runs on
   the Vite dev server without a CSP, so it would not notice.
2. **The friendly error messages** (`toIssue()` in the backend's `credential-schemas.ts`) were
   backend-only. The browser must show the same problems, and in Sinhala too.

### Options considered

1. **Hand-written form rules (zod) in the portal:** simple, but a second copy of every rule.
2. **Ajv in the browser with `compile()` at runtime:** the same rules, but blocked by the CSP
   (or the CSP weakened with `'unsafe-eval'`).
3. **Import a backend source file into the portal:** couples the portal to backend internals
   (Node APIs in the same file) and still needs a CSP-safe compile.
4. **A small shared package plus build-time compilation:** `@univault/claims-validation` owns
   the Ajv options, the custom keyword, the error mapping (with a stable `code` per issue) and
   the reference rule (`checkExternalRef`). The backend compiles the schema files at start-up
   as before; a Vite plugin in the portal compiles the same files into Ajv **standalone** code
   when the portal is built (or served, or tested).

### Decision

**Option 4.**

- `claims-validation/` (built with `tsc` to `dist/`, like portal-ui): `index.ts` is
  browser-safe (no runtime imports); `node.ts` reads the schema files, creates the shared Ajv
  and generates standalone code; `runtime.ts` re-exports the two helpers the generated code
  needs (ajv-formats' format functions and Ajv's Unicode string length), so the browser runs
  exactly the same format checks as the server.
- `issuer-portal/claims-validators-plugin.ts` provides `virtual:claims-validators`
  (`validators` and the `schemas`). The form layout (`src/holders/form-model.ts`) reads field
  types, options, lengths, required fields and the if/then rules from those schemas; the UI
  config only orders and groups fields and adds input hints.
- The backend's holder `VALIDATION_ERROR` details gain `code` (additive), so the portal maps a
  server error onto the field and translates it.
- **Rule:** never duplicate a schema rule in the UI or the backend. Change the schema file;
  both sides follow.

### Reason

- One set of rules, two consumers, and a test that proves they agree: every record of the
  synthetic seed data plus 28 crafted invalid claims give **identical** issues (path, code,
  message) in the portal validator and the backend validator.
- The CSP stays strict: the production bundle contains no `new Function` or `eval` (checked
  after `vite build`).
- The package is small (about 320 lines with comments) and has its own tests, including one that compares
  the generated standalone code with runtime compilation for the same samples.

### Consequences

- A third built package. `build:deps` of the backend and the portal build it, and so does the
  e2e backend start (`e2e/start-backend.mjs`).
- The portal's form generator understands the `if` keywords the schemas use today
  (`properties` with `const`, and `required`). A test fails if a schema starts using another
  `if` keyword, so the generator is extended deliberately rather than silently wrong.
- Ajv's standalone output still contains one `require()` for a runtime helper; the generator
  swaps it for an import and refuses to emit code that still contains `require()`.
- The Vite dev server needs `optimizeDeps.include` for the package's two CommonJS helpers
  (it is linked through `file:`, so not pre-bundled automatically).

## Decision 019: Issuance form is read-only and previewed server-side

- **Date:** Thu 26 Nov 2026
- **Sprint:** S2 (Sprint 1 carry-over)
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-ISS-01, FR-ISS-02, FR-WAL-06
- **Related:** [credentials-api.md](../api/credentials-api.md) (`POST /credentials/preview`),
  [credential-schemas-api.md](../api/credential-schemas-api.md),
  [issuer-portal.md](../frontend/issuer-portal.md) §10, Decisions 003, 004, 005, 010, 018
- **Evidence:** `backend/test/credential-preview.test.ts`, `issuer-portal/test/issuance.test.tsx`,
  `issuer-portal/e2e/issuance.spec.ts`

(The task asked for this as "Decision 017"; 017 and 018 were already taken, and existing
decisions are never renumbered, so it is 019.)

### Context

Staff issue an Employment or KYC credential from a holder record. Before they confirm, they
must see exactly what the holder's wallet will receive:

- the claims;
- what verifiers always see and what the holder may withhold;
- the expiry, with its caps (ID document, 18th birthday);
- the server-calculated `age_over_18`.

The credential is signed later, at wallet redemption (Decision 010), from the `claims_snapshot`
stored when it is created.

Two questions:

1. **Who decides the claims:** may staff edit claim values in the issuance form, or do the
   claims always come from the holder record?
2. **Who builds the preview:** the portal, from the holder record and the schema, or the
   backend?

### Options considered

**Claims**

1. **Editable in the portal:** quick fixes at issuance. But the credential then differs from
   the issuer's record of the person. Every rule (schema, `age_over_18`, the caps) would run on
   values nobody stored. And a reissue for `details_changed` (built from the current record,
   Decision 012) would undo the edit.
2. **Read-only, from the holder record:** a wrong detail is fixed in the record (one place,
   audited), then issued. The credential always matches the record.

**Preview**

1. **Client-side:** the portal assembles the claims from `GET /holders/:id` and the schema, and
   computes the expiry. It would be a second copy of the issuance rules (caps, whole seconds,
   derived claims, envelope), certain to drift. It could also show something the server then
   refuses (409, 422, key missing).
2. **Server-side, the same code path:** `POST /credentials/preview` runs the function
   `POST /credentials` runs (`prepareIssuance()`), without writing. What is shown is what would
   be created now, and the same errors appear before the confirm step.

### Decision

- **Claims: option 2.** The portal never assembles or edits claims. The issuance request
  carries only `holderId`, `credentialType` and an optional `validUntil` (an earlier end, the
  only choice staff make). "Wrong details? Update the holder record" links to the holder page.
  The edit form is on the backlog.
- **Preview: option 2.** `create()` and `preview()` share `prepareIssuance()`. It runs the
  type check, the locked holder, `prepareClaims()` (schema, `age_over_18`, expiry caps,
  `validUntil`), the one-active-credential check and the active-key check. The preview's
  transaction writes nothing and releases the lock before it returns (follow-up, 26 Nov: the
  preview now takes **no lock** at all, `prepareIssuance(…, { lock: false })`). The envelope claims come
  from the signer's own builder (`envelopeClaims()`), so the preview, `GET /credential-schemas`
  and `signCredential()` share one list.
- **Planned vs final values:** `exp` is final. `iat` is planned (the real `iat` is the signing
  time), and `age_over_18` is recalculated at signing. The response documents both, and the
  portal says "Set when the holder accepts it".
- **Schema choice is limited by the issuer type:** an employer holds employee records and a
  bank holds customer records (`ISSUER_RECORD_TYPES`). Each record type is validated against
  exactly one schema. Issuing the other type would mean issuing claims about a relationship the
  organisation does not have, from a record that was never checked against that schema.
  `GET /credential-schemas` therefore returns one schema. Another type in a request is `400
VALIDATION_ERROR` on `credentialType`: the request is wrong; the role is not, so no 403.

### Reason

- One source of truth for what a credential contains: the holder record plus the backend's
  rules. The preview cannot lie about the result, and a test proves preview = issuance for the
  same input and clock.
- Errors (409 with the existing credential, 422, missing key) appear while previewing, not
  after the confirm step.
- An edit at issuance would bypass the holder record's audit trail and reissue
  (FR-ISS-03 / Decision 012).

### Consequences

- One extra request per preview, repeated when "Valid until" changes (debounced 400 ms). The
  preview reads the holder row without a lock, so it never blocks an issuance; the issuance
  repeats every check under the lock.
- Fixing a detail needs a holder update endpoint and form: backlog item from 26 Nov.
- If a new issuer type could issue several schemas, `GET /credential-schemas` and the schema
  selector already handle a list. Only `ISSUER_RECORD_TYPES` would change.

## Decision 020: Portrait embedded in the credential, size-limited and selectively disclosable

- **Date:** Thu 26 Nov 2026
- **Sprint:** S2 (Sprint 1 carry-over)
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** NFR-03, NFR-06, NFR-08, FR-WAL-06
- **Related:** [credential-schemas.md](../schemas/credential-schemas.md) §4, §5 and §11,
  Decision 003 (SD-JWT VC, every subject claim selectively disclosable), Decision 004 (data
  minimisation), Decision 018 (shared validation)
- **Evidence:** `claims-validation/test/claims-validation.test.ts` ("portrait size"),
  `issuer-portal/test/holders-validation.test.ts` (same message on both sides),
  `backend/test/holders.test.ts` (`POST /holders` rejects a portrait over 40 KB)

### Context

Both credential schemas have an optional `portrait`: Employer B's "Employee Photograph" in the
Employment credential, and the photo of the identification document in the KYC credential
(CDD Schedule (1)(a1)(ii) requires a photo-bearing document). Interviewees said visual
identification is still needed at the point of verification. The field check of 26 Nov
(credential-schemas.md §11) found that no document recorded **why** the portrait is embedded
as a JPEG data URI rather than referenced. The v1 limit (`maxLength` 70 000 characters, about
51 KB of image data) was not explained either, and no friendly message existed for it.

### Options considered

1. **Embedded data URI** (`data:image/jpeg;base64,…`) inside the credential, signed with the
   other claims.
2. **Reference URL + hash:** the credential carries a link to the issuer's copy of the image and
   its SHA-256 digest; the verifier downloads and compares.
3. **No portrait:** verifiers compare the person with a physical ID instead.

### Decision

**Option 1**, with a size limit and selective disclosure:

- **Embedded:** `portrait` stays a JPEG data URI subject claim, signed like every other claim.
- **Size-limited to 40 KB of image data** in both v1 schemas: `maxLength` 54 639 = 23 (the
  data-URI prefix) + 54 616 (base64 of 40 960 bytes). The v1 limit was **tightened in place**,
  not moved to a v2 schema. No existing data has a portrait (seed data, test fixtures and the
  synthetic data generator produce none, and the portal's registration form has no photo
  field yet), so nothing stored breaks. A v2 would only have been needed if stored portraits
  between 40 and 51 KB could exist.
- **One message:** an oversized portrait is `{ path: "portrait", code: "photoTooLarge", message:
"Photo must be under 40 KB – use a smaller image" }` from `@univault/claims-validation`. The
  kilobytes are computed from the schema's `maxLength`, so the limit is stated once.
  `POST /holders` returns it; the portal shows the same words (en) or their translation (si).
- **Selectively disclosable:** `portrait` is in `x-univault.selectivelyDisclosable` of both
  schemas (checked by a test), so a verifier sees it only when the holder chooses to show it.

### Reason

- **Offline verification (NFR-03):** a verifier can check the portrait with the rest of the
  credential without reaching the issuer. Option 2 needs the issuer's server online at
  verification time.
- **No issuer call-home or tracking (NFR-06):** with option 2, every verification would fetch
  the image from the issuer, telling the issuer when and where the holder used the credential.
  An embedded portrait reveals nothing to anyone but the verifier the holder chose.
- **Consistency with ISO/IEC 18013-5 (mobile driving licence):** the mDL carries the portrait
  as an issuer-signed data element inside the credential (image bytes, not a link), released
  to a verifier only when requested and agreed.
- **Integrity for free:** an embedded portrait is covered by the issuer's signature through its
  disclosure digest; option 2 needs a separate hash check and a second failure mode (link
  gone, image changed).
- Option 3 drops a need the interviews confirmed.

### Consequences

- **Larger credential:** up to about 73 KB more per credential: the disclosure is the
  base64url encoding of a JSON array holding the 54 639-character data URI (×4/3). It is held in
  the wallet and sent in each presentation that includes the portrait. 40 KB is enough for a
  passport-style JPEG photo at a moderate quality.
- **Sensitive personal data (PDPA, NFR-08):** a facial image is biometric-type personal data.
  It is minimised by selective disclosure (shown only when the holder chooses), by being
  optional, and by the size limit. It is never logged; like all claims it lives in the holder
  record and the credential snapshot, never in logs.
- **Portal:** the registration form still has no photo upload (backlog). When it is added, the
  limit and the message already exist in the shared validation.
- **Changing the limit later** is a schema change: `maxLength` in both files. The message
  follows automatically.

## Decision 021: Pre-authorised code kept only in portal memory; QR never re-shown

- **Date:** Thu 26 Nov 2026
- **Sprint:** S2 (Sprint 1 carry-over)
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-ISS-01, NFR-06, NFR-08
- **Related:** Decision 011 (OpenID4VCI pre-authorised offer), Decision 016 (staff token never
  in localStorage), [credential-offers-api.md](../api/credential-offers-api.md),
  [issuer-portal.md](../frontend/issuer-portal.md) §11, migration
  `backend/migrations/0008_offer_invalidation_reason.sql`
- **Evidence:** `issuer-portal/test/offer.test.tsx` (code absent from the URL, both storages,
  the query caches and the console; reload message; developer panel absent in production),
  `issuer-portal/scripts/check-production-bundle.mjs` (run by `npm run build`: panel not in the production bundle),
  `issuer-portal/e2e/offer.spec.ts`, `backend/test/credential-offers.test.ts`;
  [s1-offer-qr-guide.md](evidence/s1-offer-qr-guide.md)

### Context

The QR code on the offer screen is `openid-credential-offer://?credential_offer=…` with the
one-time **pre-authorised code** inside (Decision 011). Whoever has the code (a photo of the
screen, a copy in browser storage, a log line) can redeem the credential into their own wallet
until the offer expires (5 minutes by default; 10 until 26 Nov 2026). The backend already stores only the code's
hash and returns the code once, in the create response. The portal now had to decide what
happens to that response: where it is kept, and what the screen does after a reload, the back
button or a second tab, when staff expect to see the QR again.

### Options considered

1. **Re-fetchable code, stored encrypted on the server:** keep the code encrypted (not just
   hashed) so `GET` can return it again and the screen can re-show the same QR after a reload.
2. **Memory only, never re-shown:** the code lives in the offer screen's component state only.
   It is never written to the URL, `sessionStorage` / `localStorage`, the TanStack Query caches
   or the console. Opened without it while the offer is still active, the screen says so and
   offers a new QR code.

And, independently, for the offer itself:

- **With a transaction code (`tx_code`):** OpenID4VCI's optional PIN, sent to the holder out of
  band (SMS or e-mail) and typed into the wallet, so the QR alone is not enough.
- **Without `tx_code`:** the QR alone is enough.

### Decision

**Option 2, without `tx_code` for now.**

- `createOffer()` (`issuer-portal/src/api/offers.ts`) is called directly, **not through
  TanStack Query**, so no query or mutation cache ever holds the code. The result is kept in
  `CredentialOfferPage`'s state; leaving the page drops it.
- The page is `/credentials/:credentialId/offer`: no offer id or code in the URL.
- The polled status (`GET /credential-offers/:offerId`) and the cancel response carry no code;
  their queries use `gcTime: 0` and are removed when the page unmounts.
- **Never re-shown:** `GET /credentials/:id` returns `activeOffer` (id and expiry only). Opened
  without the code in memory while an offer is active, the screen shows "For security, this QR
  code can't be shown again. Generate a new one to continue." It never asks for the code.
  Generating a new one invalidates the old offer (`invalidation_reason = 'replaced'`).
- **Developer panel:** the decoded `credential_offer` (code included), for wallet development
  in Sprint 2, exists in **non-production builds only**: `import.meta.env.PROD` is tested inline
  at the render site, so the production build drops the panel's code (a build test checks the
  bundle).
- **`tx_code` deferred:** UniVault has no out-of-band channel to the holder yet (no SMS or
  e-mail sending). The offer payload therefore has no `tx_code`; a backend test checks it is
  absent.

### Reason

- **Nothing to steal at rest (NFR-06, NFR-08):** with option 2 the code exists in exactly two
  places, the create response in flight and the screen's memory, both short-lived. Option 1
  would add a reversible copy on the server and a key to protect, and turn every `GET` into a
  way to obtain a redeemable code, undoing the "hash only, shown once" rule of Decision 011.
- **Browser storage is readable by any script on the origin** and survives the tab;
  Decision 016 already keeps the staff token out of `localStorage` for that reason. The code is
  a bearer secret of the same kind.
- **Re-showing is not needed:** generating a new QR takes one click and invalidates the old
  one, so a lost screen costs the holder seconds, not a trip back to the counter.
- **`tx_code`** adds real protection against a photographed QR, but only with a channel the
  holder controls; showing the PIN on the same screen as the QR would add nothing. The holder
  is normally in front of the officer, and the offer expires in minutes.

### Consequences

- A reload, the back button or a second tab always means a new QR code (the old one stops
  working). Staff are told why on screen.
- `GET /credentials/:id` gained `activeOffer`; `GET /credential-offers/:offerId` gained
  `invalidationReason` and `serverTime` (the countdown runs on the server's clock), and
  `POST /credential-offers/:offerId/cancel` was added (migration 0008 records the reason).
- **Backlog:** `tx_code` (transaction PIN) once an SMS or e-mail channel exists
  (`docs/dev-log/sprint-1.md`).
- A screenshot of the QR is still a working code until it expires or is replaced: staff
  should not share the screen. The short TTL and "Cancel offer" limit the window.
- **Offer lifetime reduced from 10 to 5 minutes (26 Nov 2026):** enough time for the holder to
  scan and accept, and a shorter window for an intercepted QR code to be misused.
  (`CREDENTIAL_OFFER_TTL_SECONDS` default 600 → 300.)

## Decision 022: Expo Router + Expo Go for Sprint 2; development build when push notifications or OS-level offer links are needed

- **Date:** Fri 27 Nov 2026
- **Sprint:** S2
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** NFR-05, NFR-06
- **Related:** Decision 001 (TypeScript), Decision 006 (`@sd-jwt/core`), Decision 007 (ES256
  holder keys), Decision 015 (portal stack and shared portal-ui),
  [mobile-wallet.md](../frontend/mobile-wallet.md), [wallet/README.md](../../wallet/README.md),
  [SD-JWT spike](../spikes/sd-jwt/README.md) §3.2 and §5
- **Evidence:** `wallet/` (`npm run doctor`: 20/20 checks; `npm run test:coverage`: 68 tests);
  Metro bundle of `index.ts` for Android without errors (1,545 modules);
  [s2-wallet-init-guide.md](evidence/s2-wallet-init-guide.md)

### Context

Sprint 2 builds the holder's wallet. It must run on a real phone during development and in the
supervisor demos, reuse the shared TypeScript crypto code (`@univault/crypto-core`, pure JS on
Hermes per the SD-JWT spike), and be cheap to iterate on for a solo developer on Windows (no
Mac). Later features need native capabilities that differ in how they can be run: camera QR
scanning and secure storage (available in Expo Go), push notifications for revocation and
OS-level handling of `openid-credential-offer://` links (not available in Expo Go).

### Options considered

1. **Bare React Native** (React Native CLI, own `android/` and `ios/` projects): full native
   control from day one, but every change to native dependencies needs Android Studio / Xcode
   builds; no iOS builds at all on Windows; more setup to maintain.
2. **Expo Go only:** scan a QR code and run, with fast refresh; no native build tools. But some
   features can never work in Expo Go: push notifications (removed from Expo Go on Android),
   the app's own URL schemes and intent filters (Expo Go owns the links), Face ID on iOS, own
   icon and name.
3. **EAS development build from the start:** a custom dev client with any native module; needs
   an Expo account, a cloud or local build per native change, and installing the build on each
   test phone; slower first days.
4. **Expo Go now, development build when needed (chosen):** Expo Router and only Expo
   Go-compatible modules in Sprint 2; switch to an EAS development build when a feature needs
   one. Expo's Continuous Native Generation (`npx expo prebuild`) means the switch adds a build
   step, not a rewrite.

### Decision

**Option 4.** The wallet is an Expo **SDK 58** app with **Expo Router** (file-based routes:
a root Stack, JavaScript bottom tabs) that runs in **Expo Go** for Sprint 2. An EAS
**development build** is introduced when the first of these is needed: **push notifications**
(revocation alerts) or **OS-level offer links** (opening the wallet from an
`openid-credential-offer://` link or the `univault://` scheme), and in any case for the Android
release build in Sprint 5. Until then, only modules that work in Expo Go are added.

Identifiers are fixed now so the later builds keep them: `lk.univault.wallet` (Android package
and iOS bundle id), scheme `univault`.

### Reason

- **Iteration speed and demos (NFR-05):** Expo Go loads the project from a QR code over Wi-Fi or
  a tunnel, with fast refresh; nothing to install per change. This already worked for the SD-JWT
  spike on a real phone (Sprint 1, Issue 1).
- **Everything Sprint 2 needs runs in Expo Go:** SD-JWT decoding and presentation (pure JS,
  proven on Hermes), random bytes and digests (`expo-crypto`), camera QR scanning, secure
  storage. The spike's limitation L1 (no native RSA/ECDSA in Expo Go) is covered by Decision
  007 (ES256 via `@noble/curves`).
- **Security (NFR-06):** the same audited, shared crypto code runs in the wallet as on the
  backend (`@univault/crypto-core`, universal entry only; Metro refuses the Node entry), and no
  secret goes into the app (`EXPO_PUBLIC_*` is public by design; the app config has no secrets).
- **Expo Router** gives file-based navigation and deep-link URLs for free, which the offer
  links will use once a development build exists.
- **No lock-in:** prebuild generates the native projects from `app.config.ts`, so moving to a
  development build (or even to bare React Native) keeps the code.

### Consequences

- **TypeScript 6.0.3 in `wallet/` only.** Expo's version registry, `npx expo install --check`
  and expo-doctor all check against `typescript ~6.0.3` for SDK 58, and Expo Go runs only the
  current SDK, so staying on an older SDK for TypeScript 5.9 is not an option. All other
  packages stay on 5.9.3 (upgrading them to 6 is a separate decision); never TypeScript 7
  (typescript-eslint does not support it). Root lint already uses TypeScript 6.0.3 with
  typescript-eslint 8.73.0 (supports < 6.1.0) and no type-aware rules, so 5.9.3 and 6.0.3
  packages lint cleanly together. CLAUDE.md records the rule.
- **Expo Go owns the SDK version:** when Expo releases SDK 59, the store's Expo Go stops opening
  this project until it is upgraded (`npx expo install expo@latest --fix` + tests). Planned
  around sprint boundaries, never mid-demo.
- **Design tokens shared without a package dependency:** the wallet imports
  `@univault/portal-ui/tokens`, mapped to the source file `portal-ui/src/tokens.ts` by Metro,
  TypeScript and Jest (no portal-ui build needed), because a `file:` link to portal-ui exposed its development React copy to expo-doctor's
  duplicate check. `portal-ui/src/tokens.ts` is the single source; `theme.css` is generated.
- **Not available until the development build:** push notifications, OS-level offer links,
  Face ID on iOS, the UniVault icon and name on the home screen (Expo Go shows its own). The
  redemption flow in Sprint 2 therefore starts from the in-app Scan tab.
- **The backend must be reachable from the phone:** LAN IP or tunnel in
  `EXPO_PUBLIC_API_BASE_URL`, Windows Firewall rules for 4000 and 8081; the backend already
  listens on all interfaces. Once offers are redeemed from the phone, `PUBLIC_BASE_URL` must use
  the same address.
- **Typed, stable route names without Expo Router's typed routes** (added 27 Nov 2026, app
  shell; accepted in review): `experiments.typedRoutes` stays off, because its types are
  generated into the git-ignored `.expo/types` by `expo start`, so a fresh clone (CI,
  `npm run typecheck`) would check against different types than a developer machine. Instead
  every path comes from ONE route table, `wallet/src/navigation/routes.ts` (`ROUTES`,
  `ROUTE_FILES`), and `wallet/test/routes.test.tsx` fails if it and the files in `app/` differ
  in either direction, and renders every route. Screens never write a path string.
- **Backlog:** EAS account and development build (`expo-dev-client`) when the first trigger
  feature is scheduled. (The persisted language choice was done on 27 Nov 2026 under Decision
  023.)

## Decision 023: Wallet storage tiers: secure store for keys and credential secrets, encrypted vault for credentials, AsyncStorage only for non-secret preferences

- **Date:** Fri 27 Nov 2026
- **Sprint:** S2
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-WAL-03, NFR-08
- **Related:** Decision 007 (ES256 holder keys), Decision 016 (portal staff token never in
  localStorage), Decision 020 (portrait inside the credential), Decision 022 (Expo Go modules
  only in Sprint 2), [mobile-wallet.md](../frontend/mobile-wallet.md) §9
- **Evidence:** `wallet/src/lib/preferences.ts` (`PREFERENCE_KEYS`),
  `wallet/test/preferences.test.tsx` (only listed keys are ever written; language applied before
  the first frame), `wallet/src/onboarding/gate.ts` and `wallet/test/onboarding.test.tsx` (28 Nov:
  the gate, the privacy acknowledgement)

### Context

The wallet keeps three kinds of data on the phone, with very different sensitivity: the
holder's **private key** (ES256, binds every credential to this phone; whoever has it can
present the holder's credentials), the **credentials** themselves (signed SD-JWTs with all
disclosures: names, NIC numbers, dates of birth, a portrait of up to 40 KB), and **UI
preferences** (today only the language). The app shell (27 Nov 2026) needed somewhere to save
the language before the vault exists, and it was important to fix where each kind of data goes
before the first secret is written, so nothing sensitive lands in the convenient store by habit.
Sri Lanka's PDPA (NFR-08) applies to the personal data in the credentials.

### Options considered

1. **Everything in AsyncStorage:** simplest, but AsyncStorage is unencrypted. It is readable from
   device backups and on rooted or jailbroken phones, so keys and personal data would be exposed.
2. **Everything in the secure store** (`expo-secure-store`: iOS Keychain, Android Keystore):
   strong protection, but meant for small secrets, with no listing or querying. Expo's
   SecureStore documentation has warned that values larger than about 2048 bytes may fail on
   some platforms; credentials are far larger than that (an embedded portrait alone can be up to
   40 KB – Decision 020), so they go in the encrypted vault and only the vault key lives in the
   secure store. Source: Expo SecureStore documentation,
   <https://docs.expo.dev/versions/latest/sdk/securestore/>.
3. **An encrypted database with a native cipher** (for example SQLCipher): good for many records,
   but it needs a native module, so it cannot run in Expo Go (Decision 022) in Sprint 2.
4. **Three tiers by sensitivity (chosen).**

### Decision

**Option 4.** Each kind of data has exactly one place:

| Tier                                   | Holds                                                                                                                                            | Never holds                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| **Secure store** (`expo-secure-store`) | The holder's private key(s) and the vault's data-encryption key: small secrets, protected by the OS keystore                                     | Anything large or listable                                          |
| **Encrypted vault**                    | Credentials (SD-JWTs and their disclosures) and on-device history, encrypted with the data key from the secure store; designed in the vault task | Unencrypted credential data                                         |
| **AsyncStorage**                       | Non-secret UI preferences only, every key listed in `PREFERENCE_KEYS` (today `univault.language`)                                                | Keys, credentials, SD-JWTs, claims, tokens, PINs, anything personal |

### Reason

- **Least exposure (NFR-08):** the most sensitive item (the private key) gets the strongest
  protection the phone offers; personal data is never stored in clear; the one unencrypted
  store holds nothing that identifies the holder.
- **Fits the platform limits:** small secrets in the keystore, large records encrypted under a
  key kept in it: the usual "envelope" pattern, and it works in Expo Go.
- **Holder control (FR-WAL-03):** credentials stay on the phone, under the holder's lock (the
  Security screen will add the wallet lock and biometric unlock).
- **Same rule as the portals:** Decision 016 keeps secrets out of localStorage; the wallet keeps
  them out of AsyncStorage.

### Consequences

- `wallet/src/lib/preferences.ts` is the only code that writes AsyncStorage; a new preference
  must be added to `PREFERENCE_KEYS` and must not be secret or personal. A test fails if any
  other key is written. CLAUDE.md records the rule.
- The holder-key task uses `expo-secure-store` (Expo Go compatible), and the vault task
  designs the encryption (cipher, key generation and rotation, where the encrypted records
  live) and records it, extending this decision.
- Losing or resetting the phone loses the key and so the credentials (they are bound to it):
  re-issuance by the issuer is the recovery path. Backup and restore is future work.
- The saved language is applied before the first frame (the root layout waits for
  `restoreLanguage()` under the splash screen); a failing read falls back to the phone's
  language.
- **Added 28 Nov 2026 (onboarding and Appearance):** `PREFERENCE_KEYS` gains
  `univault.appearance` (`system` | `light` | `dark`), `univault.onboardingCompleted`,
  `univault.privacyAcknowledgedAt` and the placeholder `univault.securitySetupCompleted`. All are
  non-secret UI state: they choose the first screen and the theme, and protect nothing. They are
  restored with the language before the first frame (`restoreAppState()`).
- **Privacy acknowledgement:** "I understand" on the onboarding Privacy screen is stored as
  `univault.privacyAcknowledgedAt` = `{ "at": ISO 8601 instant, "version": "privacy-v1" }`,
  written together with `onboardingCompleted` (one `multiSet`). It records which privacy text the
  holder saw and when; it is not personal data (no name, no device id) and never leaves the phone.
  Onboarding counts as complete only for the CURRENT text version (`PRIVACY_POLICY_VERSION`):
  changing the privacy text means bumping the version, and every holder sees onboarding again.
- **28 Nov, later the same day (Decision 025):** the placeholder `univault.securitySetupCompleted`
  is gone; `isSecuritySetupComplete()` checks for a PIN verifier in the secure store, and the
  dev-only Continue button was removed. `PREFERENCE_KEYS` now has four keys.
- **No skipping security setup:** the wallet's tabs open only when onboarding is complete AND
  `isSecuritySetupComplete()` is true (`wallet/src/onboarding/gate.ts`, applied by every layout,
  so deep links and typed URLs are redirected too). Until the PIN task,
  `isSecuritySetupComplete()` reads the `securitySetupCompleted` preference, which only a
  development-build placeholder button sets (stripped from release bundles, so a release build
  cannot reach the tabs yet). The PIN task replaces the function's body with a check against the
  secure store and removes that preference: whether a wallet is protected must never depend on an
  unencrypted flag.

## Decision 024: One shared 'Navy and azure' palette for all three apps, portals distinguished by a role tag

- **Date:** Fri 27 Nov 2026
- **Sprint:** S2
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** NFR-05, NFR-04
- **Related:** Decision 015 (shared portal-ui package), Decision 022 (wallet tokens from
  portal-ui), Decision 023 (wallet storage), [design-system.md](../design/design-system.md),
  [issuer-portal.md](../frontend/issuer-portal.md), [mobile-wallet.md](../frontend/mobile-wallet.md)
- **Evidence:** `portal-ui/src/tokens.ts` (single source), `portal-ui/test/tokens.test.ts`
  (theme.css matches the tokens; no hex colour outside tokens.ts), `wallet/test/contrast.test.ts`
  (WCAG AA in both themes), `issuer-portal/test/design-system.test.tsx` and
  `wallet/test/design-system.test.tsx` (status mapping, role tag, one primary per screen)

### Context

UniVault has three apps used by three different groups: the issuer portal (employer or bank
staff), the verifier portal (organisations checking credentials, Sprint 3) and the holder
wallet (citizens). Until 27 Nov 2026 the portals and wallet used a deep-teal palette with
generic success / warning / danger tones. The final design system (`docs/design/design-system.md`)
needed one decision first: whether the apps share one look or each gets its own colour.

### Options considered

1. **One palette for all three apps, portals told apart by a role tag (chosen).** Navy frame,
   neutral ground, one azure action per screen; the two portals differ only by a pill in the top
   bar ("Issuer portal" with a certificate icon, "Verifier portal" with a shield-check icon).
2. **A colour per app** (for example a green issuer portal and an orange verifier portal on the
   same layout): each portal recognisable at a glance, but the brand colours would compete with
   the status colours, and people would have to learn several schemes.

### Decision

**Option 1.** All three apps use the "Navy and azure" palette from `portal-ui/src/tokens.ts`
(light for the portals; light and dark, following the phone, for the wallet), the same token
names, type scale (Noto Sans and Noto Sans Sinhala), spacing and radii. The portals share
portal-ui's `AppShell`; the role tag (label and icon) is an AppShell prop, so the verifier
portal passes "Verifier portal" + shield-check and inherits everything else.

### Reason

From design-system.md, "Why one palette, with role tags":

1. **Consistency (NFR-05).** People learn one set of colours and patterns. A user who meets the
   verifier portal after the wallet knows where to look.
2. **No colour clashes.** Giving the issuer a green or the verifier an orange would collide with
   the status colours: a green portal would make every page look "valid". Status colours keep one
   meaning each (valid, expired, revoked, pending).
3. **The portals rarely meet.** An issuer staff member and a verifier staff member each work in
   one portal. The tag, the icon and the page title make it clear which one is open; colour is
   not needed for that.

Accessibility (NFR-04) is easier to guarantee with one palette: one list of colour pairs is
checked for WCAG AA in both themes, instead of one list per app.

### Consequences

- **Single source:** every colour, font, size, spacing and radius value lives in
  `portal-ui/src/tokens.ts`; `theme.css` is generated from it (CSS variables named like the design
  system, `var(--brand)`, and Tailwind utilities with the same names); the wallet imports the same
  module. A test fails on any hex colour outside tokens.ts and theme.css. The design source files
  (`docs/design/source/`) were deleted once their values were in tokens.ts.
- **Contrast fixes:** three light-theme pairings of the first palette were below AA; fixed with
  two usage tokens (`focus-ring-on-brand`, `accent-text-on-soft`) and a darker `text-subtle`
  (design-system.md, Accessibility, with before and after ratios). In dark, `text-subtle` on
  `brand-soft` is 4.04:1, so the wallet uses `text-muted` on brand-soft panels.
- **Status mapping:** every status maps to one of the four status sets with its own icon and word;
  "Valid" (වලංගුයි) replaces "Active" in the portal and the wallet; superseded / replaced and the
  wallet's "Checking…" use the pending colours, the wallet's "Not checked yet" the expired colours.
- **One primary action per screen** (azure); tested where possible. The issuer portal's empty
  states repeated the header's primary link and were demoted to secondary.
- **Portal CSS changes with the tokens**: the old "issuer portal CSS byte-identical" check is
  replaced by the test that `theme.css` equals what `tokens.ts` generates.
- **Fonts self-hosted** in the portals (Noto Sans, Noto Sans Sinhala, JetBrains Mono through
  @fontsource; the CSP forbids CDNs); the wallet bundles only the five weights it uses.

## Decision 025: Wallet PIN: 6 digits, salted slow KDF verifier in the secure store (this device only), attempt limits in app lock

- **Date:** Sat 28 Nov 2026
- **Sprint:** S2
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-WAL-07, FR-WAL-03, NFR-08
- **Related:** Decision 007 (ES256 holder keys), Decision 022 (Expo Go modules only),
  Decision 023 (storage tiers), [wallet-pin.md](../security/wallet-pin.md),
  [mobile-wallet.md](../frontend/mobile-wallet.md) §15
- **Evidence:** `wallet/src/security/pin.ts`, `pin-rules.ts`, `wallet/test/pin.test.ts`,
  `pin-rules.test.ts`, `pin-flow.test.tsx` (verifier format, secure-store options, constant-time
  compare, no PIN in logs, routes, storage or errors); Diagnostics → PIN hashing time (on-device
  timing, to be recorded)

### Context

The wallet needs a PIN before the holder can use it (end of onboarding) to open the app and to
approve every share; biometrics come later and need a fallback. The PIN must be checkable on the
phone without the server and without storing it. Sprint 2 runs in Expo Go (Decision 022), so only
pure-JavaScript KDFs and Expo modules are available: no native Argon2 or PBKDF2. A 6-digit PIN
has 1,000,000 values, so no KDF can make an extracted verifier strong by itself.

### Options considered

1. **Plain hash (SHA-256 of the PIN, maybe salted) in the secure store:** instant to check, but
   one GPU computes all 1,000,000 hashes in well under a second if the record is ever extracted.
2. **Slow KDF verifier in AsyncStorage:** slows offline guessing, but AsyncStorage is unencrypted
   and in device backups (Decision 023 forbids secrets there): the verifier would leave the phone.
3. **Salted slow KDF verifier in the secure store, this device only (chosen),** plus attempt
   limits in the app.
4. **PIN-derived vault key** (the KDF output encrypts the credentials, nothing to compare): no
   verifier to steal, but the PIN then IS the encryption strength of the vault (1,000,000 guesses
   against a backup of the encrypted data), and changing the PIN means re-encrypting everything.
   Better to wrap the vault key with a key kept in the secure store (the vault task).

### Decision

**Option 3.**

- **6 digits**, with weak PINs refused (all the same, consecutive incl. wrapping, repeated
  blocks, counting pairs, mirrored halves, a short list of common keypad and number patterns:
  2,053 PINs, 0.21 %).
- **Verifier** `{ v: 1, alg: "scrypt", params: { N: 4096, r: 8, p: 1, dkLen: 32 }, salt, hash }`
  (16-byte random salt from `expo-crypto`, `@noble/hashes` scrypt), in `expo-secure-store` under
  `univault.pinVerifier` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY` and `requireAuthentication: false`;
  excluded from Android auto-backup. Never in AsyncStorage.
- **Verification** re-derives with the stored salt and parameters and compares in constant time;
  `true` / `false`, never an exception carrying the PIN.
- **Attempt limits** belong to the app-lock task: a separate secure-store record
  `{ failedAttempts, lockedUntil }` exists now with read / write helpers; the policy is set there.
- **The gate:** `isSecuritySetupComplete()` = a well-formed verifier exists (replaces the
  placeholder preference of 28 Nov).
- **Screen capture** blocked on the PIN screens in release builds.

### Reason

- **Layers, because a 6-digit space is small:** the secure store keeps the verifier on this
  phone, unreadable while it is locked and out of backups (the main protection); attempt limits
  stop guessing through the app; the salt prevents precomputed tables; scrypt makes each offline
  guess cost 4 MiB and real time if the record is extracted anyway.
- **scrypt over PBKDF2:** memory-hard, so GPUs gain less; at the same phone time PBKDF2 would
  get only about 12,000 iterations. Argon2id is a candidate once measured on Hermes (the `alg`
  field allows the switch).
- **N = 2^12:** 15 ms on the developer's PC (V8); Hermes without a JIT on a mid-range Android is
  estimated 10–40 times slower, so about 150–600 ms, around the 250–500 ms target. The parameters
  travel with each verifier, so tuning after an on-device measurement breaks nothing.
- **Holder control and privacy (FR-WAL-03, NFR-08):** everything stays on the phone; nothing about
  the PIN reaches the backend.

### Consequences

- The real hashing time must be measured on a mid-range Android phone (Diagnostics → PIN hashing
  time) and N raised to 2^13 if it is under 250 ms (wallet-pin.md §5).
- Losing the phone or reinstalling loses the PIN with the wallet (by design: this device only);
  there is no PIN recovery, only setting up again (and reissued credentials).
- The app-lock task adds the attempt policy and may re-hash verifiers with a newer default after a
  successful unlock. "Change PIN" (Settings → Security, needs the current PIN) is backlog.
- The PIN string must never be logged, put in route params, errors or storage; tests enforce it.
- The weak-PIN list was compiled from the patterns in published PIN studies, not copied from a
  table: check it against them before release.
- **Unreadable verifier (added 29 Nov; wallet-authentication.md §10):** none, valid, damaged and
  unavailable are told apart (one retry, then a probe of the store). Damaged, or missing while keys
  exist, opens Recovery (Reset wallet only); a new PIN is never offered while wallet data exists. An
  unavailable store deletes nothing. `createFirstPin()` writes only on a fresh wallet. This replaces
  "a malformed record counts as no PIN".
- **Fresh-install detection (added 29 Nov):** a random `installationId` in AsyncStorage; missing at
  start-up → every UniVault secure-store item is deleted (the iOS Keychain survives uninstalling).

## Decision 026: Biometric unlock via a secure-store secret released only after OS biometric authentication; strong biometrics only; app PIN as the only fallback

- **Date:** Sat 28 Nov 2026
- **Sprint:** S2
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-WAL-07, FR-WAL-03, NFR-08
- **Related:** Decision 022 (Expo Go in Sprint 2), Decision 023 (storage tiers), Decision 025
  (PIN verifier and attempt record), [wallet-authentication.md](../security/wallet-authentication.md)
- **Evidence:** `wallet/src/security/biometrics.ts`, `authenticate.tsx`, `pin-attempts.ts`,
  `wallet/test/biometrics.test.tsx` (enable stores the secret with `requireAuthentication` and this
  device only; unlock only when the secret is released; a boolean success is never accepted;
  invalidation; lockout schedule and restart persistence; nothing secret in logs, results or
  storage); expo-secure-store 58.0.3 native source (Android BiometricPrompt BIOMETRIC_STRONG with
  a CryptoObject, iOS `.biometryCurrentSet`)

### Context

The PIN (Decision 025) is the base factor, but typing it before every share is slow; holders
expect fingerprint or face unlock. A biometric check must not become a weaker door than the PIN:
JavaScript cannot verify a fingerprint, it can only trust what the OS reports, and the phone's
passcode is often known to family members. Sprint 2 runs in Expo Go (Decision 022).

### Options considered

1. **Boolean check:** `LocalAuthentication.authenticateAsync()` returns `success: true`, the app
   lets the holder in. Simple and works in Expo Go everywhere, but nothing is bound to the result:
   any code in the app can produce `true`, so it is no proof.
2. **OS-enforced secret (chosen):** a random secret in expo-secure-store with
   `requireAuthentication: true`; the OS releases it only after its own biometric check (Android
   Keystore key bound to BiometricPrompt with BIOMETRIC_STRONG; iOS Keychain `.biometryCurrentSet`).
   Unlock = the read succeeds.
3. **Device passcode fallback:** let the OS prompt fall back to the phone's passcode. Convenient,
   but the passcode then opens the wallet, bypassing the wallet PIN and its attempt limits.

### Decision

**Option 2**, with the app PIN as the only fallback:

- Only `available-strong` capability may be enabled; weak biometrics, iOS Expo Go
  (`unsupported-in-expo-go`: no `NSFaceIDUsageDescription` there) and no enrolment use the PIN.
- `authenticate({ reason })` is the one entry point: one OS prompt, then the PIN prompt (one
  "Use fingerprint" retry, no automatic repeats); the device passcode is never accepted.
- Biometrics changed (the item invalidated, or no strong biometric enrolled any more): delete the
  secret, turn biometric unlock off, require the PIN and say why.
- PIN attempt limits: 4 free, then 30 s, 1 min, 5 min, 15 min and 1 h for every further wrong PIN;
  stored in the secure store (survives restarts); a correct PIN resets; no wipe yet.

### Reason

- **Proof, not a flag:** the OS releasing a key-protected value cannot be faked by app code; a
  boolean can.
- **Strong only:** weak (2D) face unlock can be fooled by a photo; Android cannot bind keys to it
  anyway.
- **One fallback the holder controls:** the wallet PIN with its own limits, not the phone's
  passcode.
- **Privacy (NFR-08):** biometric data never leaves the phone's secure hardware; UniVault never
  sees it, only "released / not released".

### Consequences

- iOS Expo Go: PIN only; Face ID / Touch ID unlock needs a development build (Decision 022's
  switch criterion now includes this for iOS testing).
- The OS prompt's cancel button keeps its system label ("Cancel"), not "Use PIN": expo-secure-store
  does not expose it; the PIN prompt follows a cancel.
- Every sensitive action must use `authenticate()`; CLAUDE.md records the rule.
- A wipe after N failed PINs and "Change PIN" are backlog.
- **App lock (added 28 Nov; wallet-authentication.md §9):** the locked state is in memory only,
  never persisted; the app starts locked once setup is complete; only `AppState` 'background'
  arms the lock (never 'inactive'); "Lock after leaving the app" Immediately (default) / 30 s /
  1 min / 5 min as a non-secret preference; a clock that went backwards or an unknown time
  locks; the wallet's own authentication flows never arm it; a privacy cover hides the
  recent-apps snapshot in every build; one automatic prompt per lock, no loops; `onLock`
  listeners for the vault.
- **App lock follow-up (28 Nov; wallet-authentication.md §9):** the exemption for our own
  prompts is limited to min(lock delay, 30 s) from the moment the app went to the background
  (30 s for Immediately, so the biometric sheet itself never locks); after a longer absence the
  app locks and the open prompt is dismissed as cancelled (no failed PIN attempt; no late
  biometric success), and every prompt that resolves re-checks the lock, so a cancel never
  reveals the wallet. The lock screen's own prompt is not dismissed. Release builds block screen
  capture for the whole wallet (Android `FLAG_SECURE`: blank recents card even when the snapshot
  is taken before `'background'` reaches JavaScript); development builds allow it unless the
  dev-only Diagnostics switch "Block screenshots and recents preview" is on; iOS keeps the navy
  cover, drawn on `'inactive'` when iOS takes its snapshot. Consequence: no screenshots of the
  wallet in release builds (support and evidence screenshots come from development builds).
- **Known limitation (added 28 Nov):** the OS reports only that SOME enrolled biometric matched,
  never whose. Anyone whose fingerprint or face was already enrolled on the phone when biometric
  unlock was turned on can unlock the wallet. Mitigated: later enrolments invalidate the key, the
  phone passcode is never accepted, and adding a biometric needs the phone's passcode. Not
  mitigated: biometrics of other people enrolled before; the setup step and Settings → Security
  therefore tell the holder to turn it on only if every enrolled fingerprint / face is theirs
  (wallet-authentication.md §8).

## Decision 027: Holder keys: ES256 software keys in the secure store, one per credential plus an installation key; hardware-backed keys as future work

- **Date:** Sun 29 Nov 2026
- **Sprint:** S2
- **Status:** Accepted
- Accepted 29 Nov 2026 – design decisions delegated to the author by the supervisor at the Sprint 1 review (29 Nov 2026).
- **Requirements:** FR-WAL-03, FR-WAL-06, NFR-01, NFR-08
- **Related:** Decision 007 (ES256), Decision 010 (signing at redemption, `cnf`), Decision 022 (Expo
  Go in Sprint 2), Decision 023 (storage tiers), Decisions 025 and 026 (PIN, `authenticate()`),
  [holder-keys.md](../security/holder-keys.md)
- **Evidence:** `wallet/src/security/keys.ts`, `wallet/test/keys.test.ts` (signatures checked with
  Node's own crypto; private material in no export, return value, log, error, index or AsyncStorage;
  randomness check; item sizes), `wallet/test/keys-flow.test.tsx` (setup, gate, reset, Diagnostics)

### Context

Every credential is bound to a wallet key (`cnf`), and the wallet must sign an OpenID4VCI proof when
receiving and a key-binding JWT when presenting (Decision 007: ES256). The next task (receiving a
credential) needs those keys. `cnf.jwk` is always visible to verifiers, so the choice of keys is also
a privacy choice. Sprint 2 runs in Expo Go, which has no native signing API.

### Options considered

1. **One key for all credentials:** the simplest, one item to protect. But the same public key is in
   every credential, so verifiers can link a holder's credentials without any disclosed claim.
2. **One key per credential plus an installation key, software keys in the secure store (chosen).**
   No common value between two credentials; runs in Expo Go. More items, and the private scalar is
   in JavaScript memory while it signs.
3. **Hardware-backed keys now** (Secure Enclave / StrongBox) through a development build: the private
   key can never be read, not even by the app. Needs a native module and a build per platform, which
   gives up Expo Go (Decision 022) in the middle of the sprint.

### Decision

**Option 2.**

- `src/security/keys.ts` is the only module that touches private keys; nothing returns or exports
  one. ES256 / P-256 with `@noble/curves` 2.4.0; kid = RFC 7638 thumbprint (crypto-core).
- Randomness only from the `crypto.getRandomValues` set up at app start, asserted before every
  generation; failure is an error, never a fallback.
- One secure-store item per private key and a paged public index, all this-device-only, no OS prompt
  (`authenticate()` gates sensitive actions).
- One installation key, created in setup right after the PIN; the gate needs both. Each received
  credential gets its own key.
- No export or backup. Hardware-backed keys are future work, with the development build.

### Reason

- **Unlinkability (NFR-08):** per-credential keys remove the one value that would join two
  credentials.
- **Holder control (FR-WAL-03):** keys are made and kept on the phone and cannot be copied.
- **Standards (NFR-01, FR-WAL-06):** ES256, JWK thumbprints and compact JWS are what OpenID4VCI and
  SD-JWT expect, and the code was proven on a phone by the spike.
- **Delivery:** the same API (by kid) can later be backed by hardware keys without changing callers.

### Consequences

- **Key loss on a new or reset phone is by design;** recovery is reissue (FR-WAL-04, Decision 012); since 13 Dec 2026 an issuer-assisted recovery case (Decision 085).
- **The index is paged** (3 entries per item, at most about 1.1 KB; 48 keys): a single index item
  would pass the 2 KB guidance at about six keys.
- **A PIN without an installation key** (interrupted setup) opens "Finish setting up", which asks for
  the PIN before it creates the key.
- **Write order with a pending state (29 Nov):** entry pending → names → private key → active; delete
  in the same spirit. The start-up check removes pending entries with their private keys, so a kill
  between any two writes leaves no orphan. A names item per page lets a wipe find the keys of a lost
  page.
- **A damaged index** (unparseable, wrong count, missing page, duplicate) is never overwritten: it opens
  the Recovery screen, whose only action deletes everything; recovery is reissue.
- **One prefix and one registry** for secure-store names (`src/security/secure-items.ts`), so that a
  wipe finds every item; a fresh install wipes left-overs.
- **Wallets from before the installationId are wiped once** at their first start with it (development
  installs only; nothing is released).
- Overwriting private bytes is best effort in JavaScript; software keys can be read by code running
  inside the app on a rooted phone (holder-keys.md §8).
- Two showings of the SAME credential remain linkable (same `cnf.jwk`, `jti` and issuer signature);
  batch issuance is future work.
- crypto-core gained `bytesToBase64Url` / `base64UrlToBytes`, so the wallet needs no encoding of its
  own and no direct dependency on `@sd-jwt/core`.
- **One holder-key check and the key-binding JWT in crypto-core (30 Nov 2026):** `validateHolderPublicJwk()` replaced the checks
  in the backend (signing, key proof, DPoP, status subscription) and the wallet (received `cnf`); `verifyEs256()` replaced the
  wallet's own. It is slightly stricter: non-canonical Base64URL coordinates and `key_ops` other than `["verify"]` are refused.
  `createPresentation()`, `createKeyBindingJwt()` (the signer is a callback, so no private key leaves `keys.ts`) and
  `verifyKeyBinding()` follow RFC 9901. `verifyKeyBinding()` checks the KB-JWT only: a verifier must call `verifySdJwt()` on the
  same text too. `@noble/curves` 2.4.0 (already in the wallet) is a crypto-core dependency now.

## Decision 028: Credential vault: AES-256-GCM files with a secure-store key, opened only while unlocked

- **Date:** Sun 29 Nov 2026
- **Sprint:** S2
- **Status:** Accepted (29 Nov 2026)
- **Requirements:** FR-WAL-03, NFR-08
- **Related:** Decision 020 (portrait of up to 40 KB in a credential), Decision 022 (Expo Go), Decision
  023 (storage tiers), Decisions 025 and 026 (PIN, app lock), Decision 027 (holder keys),
  [credential-vault.md](../security/credential-vault.md)
- **Evidence:** `wallet/src/vault/`, `wallet/test/vault.test.ts` (published GCM vectors, tampering,
  swapping, nonces, locking, no plaintext in files, names, logs or errors), `wallet/test/vault-ui.test.tsx`
  (list, detail, error card, lock, Recovery, backup plugin); expo-crypto 58.0.9 and expo-file-system
  58.0.15 native source

### Context

The wallet is about to receive credentials: signed SD-JWTs with every disclosure (names, NIC numbers,
dates of birth, a portrait). They are personal data (PDPA), too large for the secure store, and must be
readable only by the holder on this phone.

### Options considered

1. **AsyncStorage, plaintext:** the simplest; readable from backups and on rooted phones. Forbidden by
   Decision 023.
2. **Secure store, one item per credential:** strong protection, but made for small values (about 2 KB)
   and it cannot list its items.
3. **Encrypted files with a key in the secure store (chosen).**
4. **As 3, with the key wrapped by a PIN-derived key:** decryption would need the PIN itself, not only
   the app's lock. But 1,000,000 PINs do not protect an extracted wrapped key, biometric unlock would
   need a second wrapping, and a PIN change would put the only key at risk.

### Decision

**Option 3.** One AES-256-GCM file per credential and one encrypted index; `expo-crypto`'s native
implementation; a fresh random 12-byte nonce for every encryption; the file's id as associated data; a
random 32-byte key in the secure store (this device only); every operation refused while the wallet is
locked, and everything decrypted dropped on every lock. Nothing in Android backups (config plugin).

### Reason

- **Envelope pattern:** small secret in the keystore, large data encrypted under it; works in Expo Go.
- **Native cipher:** the operating system's own code, no new dependency, and published test vectors
  prove it on the phone (self-test).
- **Authenticated encryption with the id:** a damaged or swapped file can never show wrong content.
- **One file per credential:** one damaged file costs one credential, not the wallet.
- **Tied to the app lock:** one lock for the holder; a programming mistake gets `VaultLockedError`, not
  data.

### Consequences

- **The privacy text was corrected** to what is true (issuers keep their own records; phone backups may
  hold unreadable files): `privacy-v2`, so every holder sees onboarding once more.
- **iOS backups** may contain the ciphertext: excluding files needs a native module (future work, with
  the development build). Expo Go on Android is not covered by the backup rules.
- **Vault data counts as wallet data** in the security status: without its key, a PIN or holder keys the
  wallet opens Recovery.
- **A credential file is never replaced** (a move over an existing file is not atomic on iOS). Status
  values therefore live in the index summary, which can be replaced (clarified 29 Nov).
- **Holder keys are deleted only for a removed credential (29 Nov follow-up):** a file that is missing is
  shown as "This credential is missing from this phone"; only Remove deletes its entry and key. The index
  marks a removal as `deleting` first, so an interrupted one is finished automatically.
- **Rollback protection of the index (29 Nov follow-up):** a version inside the encrypted index and a
  counter in the secure store; an older index opens Recovery. Because the version is encrypted, it is
  checked after the unlock. A missing or damaged index is still rebuilt, with every status back to "not
  checked".
- **The index summary also holds `issuerId` and `receivedAt` (30 Nov):** the list groups and sorts without
  decrypting a credential. An older index is completed once by `list()` rather than refused.
- **Not covered:** an old credential file put back together with a deleted index (its holder key is
  gone, so it cannot be presented), and one step of rollback while the counter is not yet repaired.
- A hardware-bound vault key and PIN wrapping remain future options.

## Decision 029: One issuer identifier per organisation, with its own OpenID4VCI endpoints

- **Date:** Sun 29 Nov 2026
- **Sprint:** S2
- **Status:** Accepted (29 Nov 2026)
- **Requirements:** FR-ISS-01, FR-ISS-02, NFR-01, NFR-06, NFR-08
- **Related:** Decisions 010 (signing at redemption), 011 (offer format), 014 (issuer keys), 021 (offer code),
  [openid4vci-api.md](../api/openid4vci-api.md), migration `0009_openid4vci_tokens.sql`;
  [OpenID4VCI 1.0](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0.html)
- **Evidence:** `backend/test/openid4vci.test.ts` (102 tests), `scripts/evidence/s2-openid4vci.ps1`

### Context

The wallet-facing endpoints need a Credential Issuer Identifier per organisation (OpenID4VCI 1.0 §12.2.1), and the
verifier needs `jwt-vc-issuer` metadata for the same value in `iss`. Offers and SD-JWTs already contained
`<PUBLIC_BASE_URL>/api/v1/issuers/<id>`. The planned redemption routes were shared by all issuers
(`/credential-offers/token` and `/credential`).

### Options considered

1. **A shorter identifier, `<PUBLIC_BASE_URL>/issuers/<id>`:** no API version inside a long-lived name; but `iss`,
   the offers, the JWKS location, their tests and documents would all change.
2. **Keep `<PUBLIC_BASE_URL>/api/v1/issuers/<id>` (chosen).**
3. **One identifier for the whole backend:** then one organisation could not be told from another by `aud` or
   `iss`.

Endpoints: **shared** (as planned) or **below each identifier** (chosen).

### Decision

Keep the identifier of option 2, built in one function, for offers, issuer metadata, authorization server, proof
`aud`, `jwt-vc-issuer` and `iss`. Each organisation is its own authorization server, with `token`, `nonce` and
`credential` below its identifier. The code is exchanged for an opaque 300-second access token (hash stored), the
proof needs a single-use nonce, and token, offer and credential change in one transaction. Names of claims for
wallets live in the schema files (`x-univault.display`).

### Reason

- **No change of `iss`:** the same string in offer and credential, already documented, and the JWKS is below it.
- **Isolation by address:** a code, token or nonce of one organisation is refused at another's endpoint; moving
  one issuer to its own host later changes nothing in the protocol.
- **`signCredential()` with a hook in its transaction** keeps one signing path and still makes "signed", "token used"
  and "offer redeemed" one step.
- **Standard fields only,** checked against the 1.0 Final text.

### Consequences

- **`/api/v1` is part of every issuer's name:** these paths must stay when an `/api/v2` comes. Changing
  `PUBLIC_BASE_URL` renames every issuer, so it must be final before real credentials are issued.
- The 501 placeholders under `/credential-offers` are gone (404).
- `scope` was added to the configuration and the token response, because §12.2.4 otherwise allows only
  `authorization_details`; the text does not cover the pre-authorised flow fully (openid4vci-api.md section 8).
- **A lost response loses the credential** (nothing is stored): staff reissue. _(Since Decision 032 only after the token expires.)_ Deferred issuance or a re-download
  would need stored credentials, which privacy rules out.
- Bearer token without DPoP, no `tx_code`, no batch issuance, no attestation: future work.
- The development-only simulated redemption stays until the wallet flow is verified on a phone.

## Decision 030: RS256 on the phone in pure JavaScript; one shared verifier

- **Date:** Sun 29 Nov 2026
- **Sprint:** S2
- **Status:** Accepted (29 Nov 2026)
- **Requirements:** FR-WAL-06, FR-VER-02, NFR-01
- **Related:** Decisions 006 (SD-JWT library), 007 (ES256 for holders, RS256 for issuers), 022 (Expo Go), 028 (vault),
  029 (issuer identifier); [credential-vault.md](../security/credential-vault.md) section 11
- **Evidence:** `crypto-core/test/rs256.test.ts` (259 Wycheproof vectors, OpenSSL cross-check),
  `sd-jwt-verifier-universal.test.ts` (the same result as the Node.js verifier), `wallet/test/receive-flow.test.ts`,
  `backend/test/wallet-receive.test.ts`

### Context

The wallet must verify a credential before it stores it. Issuers sign with RS256, and crypto-core's verifier used
`node:crypto`. Hermes has no WebCrypto.

### Options considered

1. **A native capability in Expo Go:** `expo-crypto` 58 has digests, random bytes and AES, no RSA. None found.
2. **`react-native-quick-crypto`:** OpenSSL, but native code that needs a development build (its README: prebuild). Not
   in Expo Go (Decision 022).
3. **`micro-rsa-dsa-dh` 0.4.0** (chosen): by the author of `@noble/hashes` and `@noble/curves`, released 29 Aug 2026, MIT,
   685 lines for RSA, depends on `@noble/hashes` (already used) and `@noble/ciphers`. Its source was read: `verify` is
   the encode-and-compare method of RFC 8017 §8.2.2. **No audit is stated.**
4. **`node-forge` 1.4.4:** widely used and maintained, much larger, with a long list of security advisories (the latest
   on 23 Nov 2026).
5. **`jsrsasign`:** support ended on 14 Aug 2026.
6. **Our own RSA verification** (about 20 lines): possible, but the project does not write its own primitives.
7. **Changing issuers to ES256:** would remove the problem; contradicts Decision 007 and the MPR.

### Decision

**Option 3**, wrapped in `verifyRs256()` in crypto-core's universal entry, with limits of our own: modulus 2048 to 4096
bits, exponent 65537, strict Base64URL. **One SD-JWT verifier** (`src/common/sd-jwt-verifier.ts`) does every check for
the backend, the portals and the wallet; only the RSA arithmetic is exchanged: OpenSSL on Node.js, `verifyRs256()`
elsewhere.

### Reason

- **Verification only:** every input is public, so the timing of JavaScript big integers reveals nothing; the library's
  own warnings concern private keys. Signing stays on the server with OpenSSL.
- **Strict method:** no ASN.1 is parsed, which is where past PKCS#1 v1.5 verification bugs were.
- **Checked independently:** all 259 Wycheproof vectors for 2048-bit RSA/SHA-256 (only the one "acceptable" encoding is
  refused as well), OpenSSL on 2048, 3072 and 4096 bits with flipped bits, and the two verifiers against each other.
- **The server keeps the audited implementation,** and nothing changes for it.

### Consequences

- **RS256 has no native phone support, unlike ES256** (for which the platforms have key stores and verification): the
  phone pays with JavaScript. Measured in Node.js on the development PC: 0.13 ms per 2048-bit verification (OpenSSL
  0.03 ms). On Hermes, which has no JIT, it is slower; not measured on a phone yet (verify: Diagnostics →
  Signature check (RS256), development builds).
- A second RSA implementation to keep up to date, without an audit.
- `@noble/ciphers` is installed but not bundled (`rsa.js` does not import it).
- With a development build, option 2 can replace the arithmetic behind `verifyRs256()` without changing a check.

## Decision 031: DPoP-bound access tokens and a single holder key per redemption

- **Date:** Mon 30 Nov 2026
- **Sprint:** S2
- **Status:** Accepted (30 Nov 2026)
- **Requirements:** FR-ISS-02, FR-WAL-03, NFR-01, NFR-06
- **Related:** Decisions 007 (ES256), 010 (signing at redemption), 021 (`tx_code` deferred), 027 (one key per credential),
  029 (issuer identifier); [token-binding.md](../security/token-binding.md), [openid4vci-api.md](../api/openid4vci-api.md)
- **Evidence:** `backend/test/openid4vci.test.ts`, `wallet/test/receive-flow.test.ts`, `backend/test/wallet-receive.test.ts`,
  `scripts/evidence/s2-openid4vci.ps1`

### Context

The access token was a bearer token: whoever had it could collect the credential bound to a key of their own. OpenID4VCI 1.0
recommends sender-constrained tokens (section 13, DPoP for native apps); HAIP 1.0 Final section 4 requires support for DPoP.

### Options considered

1. **Bearer tokens, short-lived and single use** (until now): simple; a leaked token is usable.
2. **Mutual TLS:** OpenID4VCI itself says it may not be practical for native wallets.
3. **DPoP with a key of its own:** the standard reading; a second key to create, store and delete, and a token thief is
   stopped, but the credential could still be bound to a third key.
4. **DPoP with the credential's key, and the same key required in the key proof** (chosen).

For the nonce: none; stateless (a signed timestamp); **stored as a hash** (chosen).

### Decision

- **Option 4.** `/token` requires a DPoP proof; the token is bound to its key (`jkt`), `token_type` is `DPoP`; the credential
  endpoint accepts only `Authorization: DPoP` with a proof of that key (`ath`), **and the key proof must be of that key**.
  The wallet uses the key it made for the credential, and refuses issuers without DPoP ES256.
- **Server-provided DPoP nonces are required on every proof** (RFC 9449 sections 8 and 9): 256 random bits per issuer, stored
  as a hash, 300 seconds, reusable until then; every `jti` is tracked.
- **The nonce endpoint needs no DPoP** (OpenID4VCI 7.1: not a protected resource) and supplies a DPoP nonce (7.2).

### Reason

- **One key from the code to `cnf`:** whoever redeems the code determines the only key the credential can be bound to.
- **No new identifier:** the key is per credential already (Decision 027).
- **Nonces:** without them proofs can be made in advance and exported (RFC 9449 section 11.2); with them the server also limits a
  proof's life without trusting the client's clock. Required always, so there is no downgrade (11.3).
- **Stored, not stateless:** the same pattern as codes, tokens and `c_nonce`; no new server secret to manage or rotate; correct with
  several server processes. Two small writes per accepted request.

### Consequences

- **Stricter than both specifications:** a standard wallet that uses two keys is refused by UniVault (`invalid_proof`), and an issuer
  without DPoP is refused by the UniVault wallet. Documented; interoperability tests may make it configurable.
- One extra round trip per redemption (`use_dpop_nonce`).
- Migration 0010: `issuance_access_tokens.dpop_jkt`, `issuance_dpop_nonces`, `issuance_dpop_proofs`. Tokens from before it (300 s) are refused.
- A stolen **code** is still redeemable by a thief who is first (Decision 021).
- One key signs three kinds of JWT, kept apart by `typ`.

## Decision 032: Signed-at-delivery with bounded re-delivery to the same key

- **Date:** Mon 30 Nov 2026
- **Sprint:** S2
- **Status:** Accepted (30 Nov 2026)
- **Requirements:** FR-ISS-02, FR-WAL-03, NFR-01, NFR-08
- **Related:** Decisions 010 (signing at redemption), 012 (status events), 027 (one key per credential), 029, 031;
  [openid4vci-api.md](../api/openid4vci-api.md) §7, [token-binding.md](../security/token-binding.md)
- **Evidence:** `backend/test/openid4vci.test.ts`, `backend/test/wallet-receive.test.ts`, `wallet/test/receive-flow.test.ts`,
  `scripts/evidence/s2-openid4vci.ps1`

### Context

The credential is signed when the wallet asks for it, bound to the wallet's key, and never stored (NFR-08). So an answer lost
on the way (a phone changing networks) left a `valid` credential that nobody had; staff had to reissue it (Decision 029).

### Options considered

1. **Reissue only** (until now): safe; a lost packet costs the holder another visit.
2. **Store the signed credential until it is collected:** exactly the same bytes again, but signed personal data at rest.
3. **Deferred issuance (OpenID4VCI 1.0 section 9):** made for credentials that take time; more endpoints, and the same question of what is stored.
4. **Leave the credential pending until the wallet confirms (section 11, notification):** optional for wallets; a wallet that does not
   confirm would hold a credential that the issuer calls pending.
5. **Sign again for the same token and the same key, a few times** (chosen).

### Decision

- **Option 5:** at most **3 deliveries per access token**, the first included, within its 300 seconds. Each needs the DPoP proof and
  the key proof of the same key with fresh nonces; the key must also be the record's. Same `jti`, `iat`, `exp`, claims (snapshot) and
  `cnf`; new salts. Only while the credential is `valid` and unexpired, checked under a row lock.
- First delivery and re-delivery use one signing function. A re-delivery is an append-only event `valid → valid` with reason
  `redelivered`, without a staff member; the credential record does not change.
- **The wallet repeats a lost credential request once,** after a second, with fresh nonces and proofs and the same key.

### Reason

- **Nothing new at rest:** the snapshot of claims is stored anyway; no SD-JWT.
- **No new authority:** the only party that can ask again is the one that could ask the first time (token and key), for the same credential.
- **Bounded:** three covers the wallet's own repetition and one concurrent request, and limits copies and signing work.
- **Visible:** staff see in the timeline that it was collected again.

### Consequences

- The access token is no longer single use; **signing for the first time** is. Concurrent requests may get up to three copies.
- Copies differ in salts and signature (and `kid`, if the issuer's key was rotated in between): one credential with one status.
- A lost response loses the credential only after the token expires or its deliveries are used, and, for the UniVault wallet, when its
  one repetition fails too or the app is locked or closed: it keeps the token and key in memory for one attempt only.
- Migration 0011: `issuance_access_tokens.deliveries`; tokens used before it count as used up.
- Response encryption and the notification endpoint remain future work.

## Decision 033: Per-issuer signed batch status pull via POST

- **Date:** Mon 30 Nov 2026
- **Sprint:** S2
- **Status:** Accepted (30 Nov 2026)
- **Requirements:** FR-BAK-01, FR-WAL-03, NFR-01, NFR-08
- **Related:** Decisions 013 (status endpoint), 014 (key store), 029 (issuer identifier), 030 (RS256 on the phone);
  [status-api.md](../api/status-api.md) §11
- **Evidence:** `backend/test/issuer-status.test.ts`, `wallet/test/status-client.test.ts`, `backend/test/wallet-receive.test.ts`,
  `crypto-core/test/jwt.test.ts`, `scripts/evidence/s2-status-batch.ps1`

### Context

The wallet must show whether its credentials are still good. The public endpoint of Decision 013 answers one id per request, in the
URL, as unsigned JSON: with several credentials that is several requests, ids in URLs, and an answer that anyone who serves it can change.

### Options considered

1. **The single GET endpoint, once per credential:** nothing new; many requests, ids in URLs, unsigned.
2. **One batch request over all issuers** to the backend: one request; tells one server everything the wallet holds, and cannot work with
   issuers on different servers.
3. **Token Status List** (draft-ietf-oauth-status-list): signed and with herd privacy; a list service, indices in every credential and a
   change of the credential format. Stays future work (Decision 013).
4. **Push messages:** need a third party (Expo, Google, Apple) and a development build; cannot be the only way.
5. **A batch per issuer, by POST, as a signed answer** (chosen).

For the `typ`: a registered one (none fits: `statuslist+jwt`, `token-introspection+jwt` and `trust-mark-status-response+jwt` mean other
things); **`univault-status+jwt`, served as `application/jwt`** (chosen).

### Decision

- **`POST <issuer identifier>/status`** with 1 to 50 different ids; public, rate limited per request, `no-store`, any origin. Any
  invalid id refuses the whole request.
- The answer is a **JWS by the issuer's active key** with `iss`, `iat`, `exp` (300 s) and one `{ credentialId, status }` per id. `unknown` for what
  does not exist, is another issuer's or was never signed, by one code path.
- Both public endpoints take the status from one function; the GET endpoint does not change and stays the verifiers'.
- Advertised in the issuer metadata as `univault_status_endpoint`.
- **The wallet believes nothing it did not check:** signature with the issuer's published keys, `typ`, `iss`, its own nonce, times, and exactly the ids
  asked for.
- **A nonce of the wallet in every request** (16 random bytes, required, returned in the signed payload; added the same day). It proves freshness, so the
  clocks may differ by 10 minutes.
- Signing and verifying are in crypto-core (`createJwt()`, `verifyJwt()`), which require an explicit `typ`.

### Reason

- **POST:** no ids in URLs and logs.
- **Per issuer:** every issuer learns only about its own credentials.
- **Signed:** the status comes from the party that decides it, whatever the connection; the wallet already has the verifier and finds the keys
  the way it does for credentials.
- **All or nothing:** a partial answer could hide a revocation.

### Consequences

- One issuer key signs credentials and statuses: **every verifier must require the `typ`** (the verifier portal in Sprint 3 too).
- No herd privacy: the issuer sees when a wallet asks.
- **Replay is stopped by the nonce,** not by the clock: a recorded answer is refused even within its 300 s. An answer can only be delayed or withheld.
- **A phone clock up to 10 minutes wrong works** (before the nonce: 60 s slow or 300 s fast). Receiving a credential still needs a clock right to 60 s.
- Because of the nonce every answer is signed for one request: it cannot be cached or stapled by others (a Token Status List can).
- The typ rule is tested both ways in the wallet: a status answer is refused as a credential, a credential as a status answer.
- An RSA signature per request, bounded by the rate limit. An issuer without a usable key cannot answer (503); the wallet keeps its last status.
- UniVault-specific: other vendors' wallets will not find the endpoint.

## Decision 034: Status notifications: authenticated WebSocket channel while the wallet is open + signed status pull; Expo Push as future work

- **Date:** Mon 30 Nov 2026
- **Sprint:** S2
- **Status:** Accepted (30 Nov 2026)
- **Requirements:** FR-BAK-01, FR-WAL-03, NFR-01, NFR-08
- **Related:** Decisions 012 (status events), 013, 022 (Expo Go for Sprint 2), 027 (one key per credential), 029 (issuer identifier), 033 (signed
  pull); [status-events-api.md](../api/status-events-api.md)
- **Evidence:** `backend/test/status-events.test.ts`, `scripts/evidence/s2-status-events.ps1`

### Context

A wallet that is open should learn about a revocation or a reissue when it happens, not at the next manual check (FR-BAK-01 asks for push and
pull). The signed pull exists (Decision 033). What is missing is something that tells the wallet **when** to pull.

### Options considered

1. **Pull only,** on opening and by a gesture, or by polling: nothing new; late, or many requests for nothing.
2. **Expo Push Notifications.**
3. **A WebSocket to the issuer** while the wallet is open (chosen).

| Point              | Expo Push Notifications                                                                                                                                                                                                                                                                                                                                                                                                         | WebSocket to the issuer                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Expo Go**        | **No.** "Push notifications (remote notifications) functionality provided by expo-notifications is unavailable in Expo Go on Android from SDK 53. A development build is required to use push notifications." ([notifications](https://docs.expo.dev/versions/latest/sdk/notifications/); the [FAQ](https://docs.expo.dev/push-notifications/faq/) says it for Expo Go in SDK 53 and later generally; both read on 30 Nov 2026) | Yes: React Native has WebSocket                                                                                        |
| **Background**     | Yes: shown while the app is closed. "Best effort"; a receipt does not prove that the device received it ([sending notifications](https://docs.expo.dev/push-notifications/sending-notifications/))                                                                                                                                                                                                                              | No: only while the app is open. A closed wallet learns it at its next pull                                             |
| **Setup**          | Development build, Expo project, FCM credentials (Android) and APNs credentials (iOS, paid account) (verify the details when it is built); a push token per phone stored by every issuer                                                                                                                                                                                                                                        | One endpoint on the existing server; no account, no token                                                              |
| **Privacy**        | Every message goes through Expo and Google or Apple, who see that this phone gets messages from this app, and when; a lock screen can show "credential revoked" to others. The push token links all credentials of a phone at all issuers                                                                                                                                                                                       | Issuer and wallet only. The issuer sees when the wallet is open and its address, and which of its credentials it holds |
| **Who may listen** | Whoever registered a token                                                                                                                                                                                                                                                                                                                                                                                                      | Only who proves the key of the credential                                                                              |
| **Hosting**        | Outgoing HTTPS only                                                                                                                                                                                                                                                                                                                                                                                                             | The host must allow WebSockets; one server process, or a broker                                                        |
| **Sprint fit**     | A development build is planned later (Decision 022)                                                                                                                                                                                                                                                                                                                                                                             | Fits Sprint 2; testable without a phone                                                                                |

Not considered further: server-sent events (React Native has no built-in client; the subscription would need its own request), and polling.

### Decision

- **Option 3:** a WebSocket at `<issuer identifier>/events`, used only while the wallet is open and unlocked, **plus** the signed pull. **Expo Push is future
  work** for the closed wallet, under the same rule as here.
- **Push triggers pull.** A message says only `status-changed` and the credential's id: no status, reason, replacement or personal data. It is a hint and is not
  signed. The wallet changes nothing because of it; it asks for the **signed** status (Decision 033) and believes only that. So a forged, lost or repeated
  message can at worst cause or miss one request.
- **The holder-key subscription rule.** For each credential the wallet signs a proof with **that credential's holder key** (ES256, `univault-subscribe+jwt`, bound to
  the issuer, the credential and the server's nonce). The server compares the key's thumbprint with the one recorded at signing (`holder_key_thumbprint`, the
  thumbprint of `cnf`). Anything else is "rejected", identically, so nobody learns whether a credential exists.
- **After the commit, never before;** no queue and no history: who is not connected relies on the pull. A wallet pulls once after it has subscribed.
- **In-process publisher behind an interface** (`StatusEvents`), so that a broker (Redis, PostgreSQL `LISTEN/NOTIFY`) can replace it when there are several servers.
- **Library:** `ws` 8.23.1 (the maintained WebSocket server for Node.js, MIT, no dependencies), attached to the HTTP server next to Express; `express-ws` is a wrapper
  that patches Express and is not needed.

### Reason

- The notification must work in Expo Go, in this sprint, and must not tell a third party that somebody's credential was revoked.
- A hint without content needs no signature, no encryption beyond TLS, and leaks nothing if it reaches the wrong place.
- The holder key is the one thing that the holder of a credential has and nobody else: no account, no device token, no new secret. Per credential, so nothing links them
  beyond the connection.

### Consequences

- **No notification while the wallet is closed or locked.** The next pull shows the change.
- The issuer sees that a wallet is open, its IP address, and which of its credentials are in it, as with the pull (no herd privacy).
- A subscription proves the **key**, not the status: holders of revoked or replaced credentials may still subscribe, and get nothing.
- Connections are state in one process: limits per address and in total, heartbeat, and a close on shutdown. With several processes an event reaches only the
  connections of the process that made the change, until a broker is added.
- Behind a proxy every connection seems to come from one address (no `trust proxy` yet): the limit per address must be raised there.
- One more kind of JWT signed by a holder key, kept apart by its `typ`.

### Wallet part (same day)

- One channel per issuer while the wallet is unlocked, in the foreground and online; a pull on every (re)connect. Toast for what comes live, a banner for what a pull found.
- **The history of status changes is in the encrypted vault index,** written in the same save as the status (Decisions 023 and 028): neither exists without the other, and "told once" survives a restart.
  Price: it is lost with a damaged index, and bounded (200).
- **Final states are the wallet's own rule too:** an issuer (or whoever has its key) cannot make a revoked credential look valid again.
- **The privacy text says that issuers are asked and what they see** (`privacy-v3`).
- **A subscription proof may be dated 10 minutes off** (60 s at first): the nonce of the connection proves freshness, as for status answers.
- **A heartbeat of the application** (`ping` / `pong`, 30 s / 10 s) besides the server's WebSocket pings: an app cannot see those, so only this lets the wallet notice a connection that died
  without a word.

## Decision 035: Holder edits: version in the request, audit of field names only

- **Date:** Mon 30 Nov 2026
- **Sprint:** S2
- **Status:** Accepted (30 Nov 2026)
- **Requirements:** FR-ISS-01, FR-ISS-03, NFR-06, NFR-08
- **Related:** Decision 005 (derived age), 012 (reissue), 018 (shared validation), 020 (portrait); [holders-api.md](../api/holders-api.md),
  [issuer-portal.md](../frontend/issuer-portal.md) §9.7 and §9.8
- **Evidence:** `backend/test/holder-edit.test.ts`, `issuer-portal/test/holders-edit.test.tsx`, `portrait.test.tsx`, `issuer-portal/e2e/holder-edit.spec.ts`

### Context

Reissue with reason `details_changed` builds the replacement from the holder's current record (Decision 012), but a record could not be changed. Two staff members
may edit one record at the same time, and a change of personal data must be accountable without becoming a second copy of that data.

### Options considered

1. **Detecting a change in between:** last write wins; a lock while somebody edits; `If-Match` with an ETag; **a version in the request body (chosen)**; `updated_at` as the version.
2. **The audit trail:** old and new values; hashes of them; **field names only (chosen)**; nothing.
3. **After an edit:** reissue by itself; **ask the staff member (chosen)**.
4. **The photograph:** upload and resize on the server; **resize in the browser (chosen)**.

### Decision

- `holders.version` (integer) goes up with every change. `PATCH /holders/:id` must name the version it was made from; another one is `409 HOLDER_CHANGED`. The row is
  locked while it is compared.
- `holder_change_events`: holder, issuer, staff member, time, changed claim names. Append-only; a CHECK accepts names only.
- The reference (employee ID, customer number) never changes.
- The portal asks to reissue when the holder has an active credential; nothing is reissued by itself.
- Photos are reduced in the browser to the schema's limit, encoded again, and every metadata segment is removed. The server checks the result like any claim.

### Reason

- **The body, not `If-Match`:** the version is validated with the rest of the request (zod), needs no extra CORS header, is in the object the form already has, and cannot
  be dropped by a proxy. `updated_at` can be equal for two changes and is a time shown to people. A lock would outlive a closed browser.
- **Names only (PDPA, data minimisation):** who changed what kind of detail, and when, is enough to ask the right person. Old values would keep data that was corrected because
  it was wrong, or that the person no longer wants kept, in a table that cannot be deleted from. A hash of a short value (a NIC number) can be guessed.
- **Ask:** a reissue replaces the credential in the wallet at once (Decision 012); a spelling correction or several edits in a row should not do that each time.
- **In the browser:** the original photo with its position and time never leaves the staff member's computer, and the server needs no image library.

### Consequences

- The old value of a changed field cannot be shown or restored.
- A client that forgets the version gets 400, never a silent overwrite.
- An edit that only repeats the current values writes nothing.
- A pending credential keeps the old details and cannot be reissued: the portal says that an admin must revoke it.
- The browser must be able to decode and encode images; what it cannot read is refused.
- The database command `db:holder:set` (development) raises the version too and writes no event; the portal is the way for evidence now.
- Photos for customers (KYC) use the same code when they are offered.

## Decision 036: Issuers are not told whether a holder's wallet is online

- **Date:** Tue 1 Dec 2026
- **Sprint:** S2 (follow-up)
- **Status:** Accepted (1 Dec 2026)
- **Requirements:** FR-ISS-03, FR-BAK-01, NFR-01, NFR-08
- **Related:** Decision 012 (revoke, reissue), 033 (signed pull), 034 (live channel); [status-events-api.md](../api/status-events-api.md) §7 and §11,
  [issuer-portal.md](../frontend/issuer-portal.md) §12.3.1
- **Evidence:** `backend/test/status-notifications.test.ts`, `status-events.test.ts`, `issuer-portal/test/credential-actions.test.tsx`, `e2e/status-delivery.spec.ts`,
  `scripts/evidence/s2-portal-notifications.ps1`

### Context

Revoking or reissuing in the portal tells the holder's wallet at once when it is open (Decision 034). The server knows at that moment whether a connection was subscribed to the
credential. The portal could show that to the staff member who acted.

### Options considered

1. **Show the delivery of each action** ("1 wallet notified").
2. **Show nothing** about the wallet.
3. **Show a neutral message** that is the same whether a wallet is open or not (chosen).

### Decision

- **Option 3.** "The holder's wallet will show this immediately if it's open, or the next time it's opened." The answer to a staff action, the status history and the portal carry no delivery
  count, connection or time of contact.
- The message does tell whether the credential was **ever** collected ("It was never added to a wallet"): the issuer knows that from the issuance it signed (`issuedAt`); it is not presence.
- **Publishing cannot affect the action:** after the commit, never waited for, a failure logged (warn: route template and error class) and counted.
- **The rule for totals:** Delivery and connection counts are not shown to issuer staff: at low traffic, comparing totals before and after a single action would reveal whether a particular holder's wallet was online. Staff see only counts independent of wallet presence (events published, publish failures). Administrators of the own issuer, in memory, without ids.
- Delivery and connection totals exist only as debug lines of the server log, server-wide and without ids. They are kept inside the channel, where no route can reach them.

### Reason

- **Presence tracking:** "notified" after a revocation means "this person has the wallet open now". An employer or a bank could learn when somebody uses the wallet, and revoke-and-reissue would be a way to
  ask. The channel exists for the holder, not to watch them.
- **PDPA / NFR-08, data minimisation:** the staff member needs to know that the revocation counts (it does, from the commit, for every verifier), not when the holder sees it.
- **It would also mislead:** a message written to a connection is no proof that anybody read it, and "0 wallets notified" looks like a failure when the next pull brings the status.
- **Totals can be subtracted:** exact totals are not anonymous when little happens. Whoever reads them, acts once and reads them again has the result for that one holder: `deliveriesAttempted` + 1
  means "online". An open-connection count can be watched in the same way. Rounding or delaying only makes it take longer; a number that does not depend on the wallet reveals nothing at any traffic.
- **Not nothing:** staff ask "does the holder know?". The neutral sentence answers what is true in every case.

### Consequences

- Delivery is verified by tests (backend, e2e from the click to the signed pull, evidence script) , not per action and not by staff; the operator of the server has debug-level totals.
- A staff member cannot confirm to a holder on the phone that their wallet was told; the holder can look.
- A failed notification is invisible to the staff member who acted; it shows in `publishFailures` and the log, and the wallet's next pull brings the status.
- **What is left:** who runs the server can always observe connections (debug log, network), as Decision 034 says. This decision is about staff, through the API and the portal.
- A staff member cannot see that delivery is broken for wallets (only that publishing is); that is the operator's to watch.
- Never add a number that depends on a wallet to the staff endpoint (a test requires exactly the two members and the same change with and without a connected wallet).
- The counters start at zero with the server and are per process; with several processes a broker or a metrics service would sum them.
- No acknowledgement is added to the channel: it would be a read receipt.

## Decision 037: One organisations table with capabilities and a role per portal

- **Date:** Tue 1 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (1 Dec 2026)
- **Requirements:** FR-VER-01, FR-ISS-01, NFR-06, NFR-08
- **Related:** Decision 008 (migrations), 009 (staff authentication), 029 (issuer identifier); [verifier-api.md](../api/verifier-api.md),
  [issuer-staff-authentication.md](../security/issuer-staff-authentication.md), [database-design.md](../database/database-design.md)
- **Evidence:** `backend/test/verifier-portal.test.ts`, `backend/test/db/schema.test.ts` (migration 0013), `scripts/evidence/s2-openid4vci.ps1`

### Context

Sprint 3 adds the verifier portal. Until now every organisation was an issuer (`issuers`, type employer or bank) and every staff member belonged to one. A recruitment
agency or a phone shop only verifies; a bank issues KYC credentials **and** verifies employment. Credentials already in wallets carry the issuer identifier
`<PUBLIC_BASE_URL>/api/v1/issuers/<id>` (Decision 029), so no issuer id may change.

### Options considered

1. **(a) `verifiers` and `verifier_staff` tables** beside the issuer ones. Nothing existing changes, but a bank is two organisations, a person with both jobs has two accounts with two
   passwords and two lockouts, and login, lockout and isolation exist twice.
2. **(b) One organisations table with capabilities, and a role per portal (chosen).**
3. **(c) A `kind` column on `issuers`** (issuer, verifier, both). Cheap, but a verifier is then a row in `issuers`: every query that looks up an issuer must remember to exclude it.

How to get there, for (b):

1. New tables and copied rows: ids and every foreign key must be rewired.
2. Keep the name `issuers` and add columns: no rename, but each of the lookups behind the public wallet endpoints needs a filter that a new one can forget.
3. **Rename the table, and make `issuers` a view of the organisations that issue (chosen).**

### Decision

- **`organisations`** (was `issuers`): `can_issue` and `can_verify`, at least one. `issuer_type` is set exactly when `can_issue` (CHECK).
- **`issuers` is a view:** `WHERE can_issue`, with check option. Issuer lookups (metadata, key sets, nonce, token, status, events, `keys:init`) read it, so an organisation that only verifies is
  answered like one that does not exist. In code it is a read-only Drizzle view; writes go to `organisations`.
- **`organisation_staff`** (was `issuer_staff`): `issuer_role` (`issuer_admin`, `issuer_officer`) and `verifier_role` (`verifier_admin`, `verifier_officer`), each a type of its own, at least one set.
  One account, one password, one lockout; one organisation.
- **`verifier_profiles`**: display name, website (https), description.
- **Login names the portal** (`portal` is required; nothing is assumed). The token's audience is `univault-issuer-portal` or `univault-verifier-portal`. Each route group accepts its own audience only;
  `/auth/me` and `/auth/logout` accept either.
- **Who may use a portal** is one rule (`sessionFor()`), checked at login and with every request: active, a role for it, and the organisation's capability. Refused at login = the same
  `401 INVALID_CREDENTIALS` as a wrong password, **and it counts as one**.
- **Isolation:** the organisation comes from the session. Verifier paths contain no organisation id at all. Issuer handlers get `req.auth`, verifier handlers `req.verifier`: different types, and a
  verifier session has no `issuer`, so no issuer service accepts it.
- **Triggers** refuse a key, holder or credential of an organisation that may not issue, a profile of one that may not verify, and a role without the capability.

### Reason

- **One organisation is one row** and one person one account: a bank's staff member who leaves is disabled once, and password guesses in both portals add up.
- **Renaming is the safest migration:** in PostgreSQL it changes the catalogue only. Rows, ids, foreign keys, indexes, triggers and append-only tables are not touched, in one transaction. Copying would
  have to touch all of them.
- **The view makes forgetting harmless:** a lookup in `issuers` cannot find a verifier. With a filter (or option c) each new lookup is a chance to publish issuer metadata for a phone shop.
- **Two role columns instead of a role table:** at most one role per portal is a property of the columns, and the enum types make "a verifier role in the issuer column" impossible.
- **Counting a refused portal as a failure:** if only wrong passwords counted, five tries of one password at the wrong portal would tell whether it is right (no lockout = right). The same held for disabled
  accounts before; they count now too.
- **Audiences on top of roles:** a token stolen from one portal is useless in the other, also for a person with both roles.

### Consequences

- **Migration 0013** runs at the next start. Staff are signed out once: tokens name `organisation_id` instead of `issuer_id`. An issuer portal built before it cannot sign in (400: no portal): deploy both together.
  The old server does not run on the new schema.
- **Naming:** `issuer_id` columns of keys, holders, credentials and events keep their name (the organisation in its role as issuer). Constraint and index names of earlier migrations keep theirs
  (`issuer_staff_email_unique`). API roles are `issuer_admin` … ; the issuer portal maps them to `admin` / `officer` where it reads them, and its screens did not change.
- **The view lists its columns:** a new column of `organisations` that issuer code needs must be added to the view in the same migration.
- **`can_issue` defaults to true** (so that inserts through the view work); an organisation that only verifies must say so, and the `issuer_type` CHECK refuses it otherwise.
- **Withdrawing a capability:** sessions end with the next request. Withdrawing `issues` also takes the key set, metadata and batch status of that organisation offline, so its credentials could not be
  verified any more. No API does it; ending an issuer properly needs a design of its own.
- **Separation of duties** inside an organisation is its own choice (a bank's `issuer_officer` cannot verify, `admin@bank-a.example` can do both).
- **Account existence** can still be learned from a lockout (423 after five tries; an unknown email never locks), as before (Decision 009).
- The profile texts are claims of the verifier about itself; how a wallet shows and trusts them is decided with the presentation flow. No logo yet.

## Decision 038: portal-core, the shared foundation of the portals

- **Date:** Tue 1 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (1 Dec 2026)
- **Requirements:** FR-VER-01, NFR-02, NFR-05, NFR-08
- **Related:** Decision 015 (stack, portal-ui), 016 (token storage), 024 (one palette), 037 (portals); [portal-core README](../../portal-core/README.md),
  [verifier-portal.md](../frontend/verifier-portal.md)
- **Evidence:** `portal-core/test/`, `issuer-portal/test/`, `verifier-portal/test/` and both e2e suites

### Context

The verifier portal needs the issuer portal's sign-in, session, guards, API client, texts and build settings. These are security code (token storage, returnTo, the end of a session): two copies would
drift apart.

### Options considered

1. **Copy** them into the verifier portal.
2. **Into portal-ui.** It would need a router, TanStack Query, i18next, zod and an icon library, and contain texts and API calls; its rule (Decision 015) is none of these.
3. **One app for both portals**, chosen by role: one origin and one storage for both tokens.
4. **A package of its own, portal-core, on top of portal-ui (chosen).**

### Decision

- `@univault/portal-core`: everything the portals share besides their looks. portal-ui stays as it is.
- **One `PortalConfig` per portal** (portal, API base URL, storage key, session schema, organisation name). `usePortalAuth<Staff>()` gives a portal its own session type.
- **Texts:** the shared ones in portal-core, a portal's own in the portal, merged section by section.
- **A session of the other portal ends at once:** `/auth/me` answers for either audience (Decision 037), so the client compares `portal`.
- The issuer portal uses it; its pages, addresses, storage key and texts did not change.

### Reason

- The session code exists once and is tested for both portals; a fix reaches both.
- portal-ui can still be used without a backend, and by its own tests.
- Two apps on two origins: neither can read the other's sessionStorage.

### Consequences

- Libraries with a context (React, router, query client, i18next) must exist once in an app: exact peer versions and `PORTAL_DEDUPE` in each `vite.config.ts`. An upgrade is made in three packages together.
- `npm install` in portal-core too (a fourth front-end package); the portals build it first.
- `usePortalAuth<S>()` is a cast: the type is right because the portal renders the provider with its own config. Each portal does it in one place.
- Text keys in portal-core are not checked by TypeScript (the portals' are); a test compares every key used with the texts.
- The issuer portal's test count went down by the 12 tests that moved.

## Decision 039: Verifier identity: platform-verified profiles, verifier signing keys and signed request objects

- **Date:** Tue 1 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (1 Dec 2026)
- **Requirements:** FR-VER-01, NFR-01, NFR-06, NFR-08
- **Related:** Decision 007 (ES256), 014 (key store), 029 (identifiers), 033 (`typ` of issuer statements), 037 (organisations); [verifier-identity.md](../security/verifier-identity.md),
  [verifier-api.md](../api/verifier-api.md)
- **Evidence:** `backend/test/verifier-identity.test.ts`, `wallet-verifier.test.ts`, `wallet/test/verifier-identity.test.tsx`, `verifier-portal/test/profile.test.tsx`

### Context

A holder scans a QR code and is asked to share data. Nothing in a QR code says who made it: a poster with a bank's name can ask for anything (phishing). The wallet must show who asks, and only what somebody
other than the asker vouches for. Sri Lanka has no national register of verifiers (and no wallet trust framework) that could be asked.

OpenID4VP 1.0 (Final, 9 July 2025): request objects are signed with `typ` `oauth-authz-req+jwt` (§5), `aud` is `https://self-issued.me/v2` without discovery (§5.8), the client identifier prefix decides how
the key is found (§5.9.1, §5.9.3), an identifier without a known prefix is a **pre-registered client** (§5.9.2), and keys in `client_metadata` must not verify the request (§5.1). §15.3 wants the purpose shown before
the request is answered, and §14.8 the full client identifier used always.

### Options considered

1. **Unsigned display names in requests** (`redirect_uri` prefix: such requests cannot be signed, §5.9.3). Simple, and the attacker chooses the name.
2. **Signed requests with keys and profiles published by the UniVault platform (chosen).**
3. **X.509** (`x509_san_dns`, `x509_hash`), **trust lists or OpenID Federation** (`openid_federation`). The right answer where a state or sector runs the trust anchors. Here nobody does: we would invent a CA with one
   customer, and the phone would need X.509 path validation or trust chains.

For the metadata: signed by the verifier's key (it can sign any name: worthless), or **by a platform key (chosen)**, with the verifier's own keys inside the signed statement.

### Decision

- **Profiles** with a `verification_status`. Only an operator verifies (`npm run org:verify`), recorded with name and time. There is no API for it.
- **Re-verification rule:** a change of display name (en, si), legal name or website sets `unverified` in the same transaction. The audit has field names, staff and time, never values.
- **Keys:** ES256 per verifier and one for the platform, in the key store (owners `verifier:<id>`, `platform:univault`), start-up checks and bundle as for issuers. Only the **active** key is published.
- **Identifier:** `<PUBLIC_BASE_URL>/api/v1/verifiers/<id>` = `verifier_id` = later `client_id` (pre-registered client, §5.9.2; replaced by Decision 041: with the prefix `verifier_attestation:`).
- **Metadata:** `/.well-known/univault-verifier/api/v1/verifiers/<id>`, the well-known part between host and path as for issuers. JSON, or with `Accept: application/jwt` signed by the **platform** key (`typ`
  `univault-verifier+jwt`, `iss`, `sub`, 15 minutes), the content negotiation that OpenID4VCI 1.0 §12.2 uses for signed issuer metadata. Platform keys: `/.well-known/univault-platform`.
- **Request objects:** `signRequestObject()` sets `client_id`, `aud`, `iat`, `exp` itself.
- **Wallet:** the platform is the one of its own configuration. A name is shown only from a verified statement; a request counts only if a key of that statement signed it. Anything else is an error without a name.
- **Colours:** the badge is the accent (it is no credential status); the warning of an unverified organisation uses the expired colours.

### Reason

- **Somebody other than the asker must vouch.** With no register to ask, the operator that lets organisations in is the one that has seen their documents. "Unverified" is said openly rather than refused, so that small organisations can take part.
- **What was vouched for must be what is shown:** without the re-verification rule a verified shop could call itself a bank a minute later.
- **ES256:** the wallet verifies it already (holder binding), small keys and signatures; nothing here is a credential, so Decision 007's RS256 for issuers is untouched.
- **Active key only:** a request lives minutes. A published old key would only help whoever stole it.
- **`typ` on everything:** one key must not be able to sign something that passes as something else.
- **Pre-registered client:** it describes exactly what happens (the platform registered them) and needs no X.509 on the phone.

### Consequences

- Migration 0014: `description` becomes `purpose`; every existing profile is `unverified` (the seed verifies its own).
- `npm run keys:init` after deploying, and **`npm run keys:bundle` again** in env mode: start-up checks these keys too, and is strict in production.
- **UniVault becomes the trust anchor**, with no legal basis, criteria or appeal. EU trust lists put this in the hands of states: the limitation to name in the thesis.
- The platform key comes over TLS from the address in the wallet's build: the signature does not protect against a compromised platform. Pinning is future work.
- The platform learns which verifier a wallet deals with. Sending the statement with the request (`verifier_info` §5.11, or the `verifier_attestation` prefix, §12) is future work, and would also be the standard form.
- The wallet's configured address and the backend's `PUBLIC_BASE_URL` must be the same (also on the LAN), or no identity is valid.
- A rotation ends open requests: they are made again.

## Decision 040: Built-in, versioned verification templates that compile to DCQL; per-organisation enablement

- **Date:** Tue 1 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (1 Dec 2026)
- **Requirements:** FR-VER-01, FR-VER-03, NFR-08
- **Related:** Decision 004 (data minimisation; the employer is the issuer), 005 (`age_over_18`), 018 (claims-validation), 037 (organisations), 039 (who asks); [templates.md](../verification/templates.md)
- **Evidence:** `claims-validation/test/templates.test.ts`, `backend/test/verifier-templates.test.ts`, `verifier-portal/test/templates.test.tsx`, `verifier-portal/e2e/templates.spec.ts`

### Context

A verifier has to say which claims it wants. Decision 039 tells the holder who asks, not whether the question is reasonable: a shop that checks an age could ask for the ID number and the address, and many holders would agree. The Personal Data
Protection Act (No. 9 of 2022) asks for purpose limitation and data minimisation (NFR-08). OpenID4VP 1.0 (Final, 9 July 2025) asks with DCQL (section 6), says that a verifier should request only the minimal set of claims (§15.4.2) for a purpose that
is specific and communicated (§15.3), and HAIP 1.0 (Final, 24 December 2025) §5 requires DCQL.

### Options considered

1. **Free-form queries of the verifier.** Most flexible; nothing limits what is asked for, and no reason has to exist.
2. **Built-in templates (chosen).** Few purposes; each claim has a reason that was written down and reviewed as code.
3. **Custom templates with a review by UniVault.** The right answer for many sectors; needs reviewers, criteria, an approval process and a history, and somebody who decides. Future work: the table and the versions allow it.

Where: in the database (editable rows, no tests), in the backend only, **in `claims-validation` (chosen: `@univault/claims-validation/templates`)** or in a package of its own. claims-validation knows the schema files and types, is browser-safe and is linked already.

### Decision

- **Templates are code:** id, version, name, purpose, `vct` values, claims with required / optional and a reason (en, si), accepted issuers. Labels come from the schema files. v1: `employment-verification` (`full_name`, `employee_id`, `designation`; the
  employer is shown as the issuer), `kyc-verification` (`full_name`, `id_document_type`, `id_document_number`, `date_of_birth`, `nationality`, `permanent_address`), `age-verification` (`age_over_18`; KYC credential only, the Employment credential does not have it).
- **Nothing is optional in v1** (decided with the developer). This replaces the optional claims of the draft of 17 Nov in credential-schemas.md §7 (`department`, `portrait`, `mobile_number`, `occupation`: in no template). `nationality` was added to KYC v1 the same day, before it was used: customer due diligence requires it.
- **`toDcqlQuery()`** is the only way from a template to a query. Optional claims would become `claim_sets`, the fullest first (§6.4.1).
- **Versions:** a released version is not edited; a new one asks for the same or less. More = a new id, because organisations enabled the old one for what it asked.
- **Enablement:** `organisation_templates` (no row = not enabled), changed by a verifier_admin; `assertTemplateEnabled()` before every request. Every change is an entry of the append-only `organisation_template_events`, in the same transaction.

### Reason

- **Over-collection is prevented where it is cheapest:** what cannot be asked for cannot be shared by mistake.
- **Purpose limitation:** purpose and reason are part of the template, shown to the staff now and usable on the consent screen.
- **Interoperability:** DCQL is the query language of OpenID4VP 1.0; a wallet needs to know nothing about templates.
- **Off by default:** an organisation uses what it decided to use.
- **Nothing optional:** a wallet should return the first set that it can satisfy, so an optional claim is usually collected whenever it exists.

### Consequences

- Migrations 0015 and 0016 (the history; it starts with the last change of every existing row). A verifier that needs something else cannot get it until a template is written and released.
- `acceptedIssuers` is not in the query (the `trusted_authorities` types, §6.1.1, need X.509, trusted lists or federation): it must be enforced when a presentation is checked.
- The verification request (next task) calls `assertTemplateEnabled()` and stores id and version.
- The wallet must check for itself what a request asks for: templates bind only verifiers that use UniVault's backend.
- A KYC verifier does not get a current address that differs from the permanent one.

## Decision 041: Verification requests by reference, signed, with a verifier attestation

- **Date:** Tue 1 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (1 Dec 2026). Amended by [Decision 042](#decision-042-verifier-session-updates-use-short-polling) (expired is now stored)
- **Requirements:** FR-VER-01, FR-VER-02, NFR-01, NFR-06, NFR-08
- **Related:** Decision 039 (verifier identity; its `client_id` is replaced here), 040 (templates), 013 (computed expiry), 021 (QR screen), 032 (bounded repetition); [verification-sessions-api.md](../api/verification-sessions-api.md)
- **Evidence:** `backend/test/verification-sessions.test.ts`, `verifier-portal/test/verify.test.tsx`, `verifier-portal/e2e/verify.spec.ts`, `scripts/evidence/s3-verification-request.ps1`

### Context

The verifier's screen and the holder's phone are two devices. OpenID4VP 1.0 (Final, 9 July 2025) recommends `direct_post` with `request_uri` there (§5.7). A request can be signed (RFC 9101, §5), and the client identifier prefix says how the wallet finds the key (§5.9).

### Options considered

**Request:** by value in the QR code (too large, unsigned or a huge code), or **by reference with a signed request object (chosen)**.

**Client identifier:**

1. `redirect_uri:` cannot be signed (§5.9.3). `decentralized_identifier:`, `openid_federation:`: UniVault has neither DIDs nor a federation.
2. **Pre-registered** (Decision 039): an identifier without a known prefix. It starts with `https:`, so a wallet may also refuse it (§5.9.2), and the wallet has to ask the platform about the verifier each time.
3. **`verifier_attestation:` (chosen).** A JWT by a party that the wallet trusts, bound to the verifier's key (§12). It is what Decision 039 does with its own types, in the standard form.
4. `x509_hash:` is what HAIP 1.0 §5 requires. It needs certificates and a CA: UniVault has none (Decision 039).

**Answer:** `direct_post` **(now)**, `direct_post.jwt` (encrypted; HAIP 1.0 §5.1 requires it; future work).

**Nonce:** stored in clear or inside a stored request; derived from a server secret; **made at the fetch and stored as a hash (chosen)**.

### Decision

- **Request object** by `GET request_uri`, `typ` `oauth-authz-req+jwt`, ES256 with the verifier's active key, `aud` `https://self-issued.me/v2` (§5.8), `response_mode` `direct_post`, a `response_uri` per session, `dcql_query` of the template. `request_uri_method` is left out (GET).
- **`client_id` = `verifier_attestation:` + the verifier identifier.** §5.9.3: the part after the prefix equals the attestation's `sub`. (§12 says that `sub` is the client_id; the special rule of §5.9.3 is followed.) The attestation is in the `jwt` header, `typ`
  `verifier-attestation+jwt`, made by the platform for every request: `cnf` with the signing key, `exp` of the request, `redirect_uris` with this `response_uri` only, and the verified profile.
- **Sessions:** 5 minutes (`VERIFICATION_SESSION_TTL_SECONDS`), no holder data, `expired` computed (amended by Decision 042: stored lazily, so that the version changes with it). The addresses have a 256-bit handle of their own, stored as a hash.
- **Fetching:** at most three times, each time with a new nonce; only the newest counts.
- **Template at the fetch:** enabled then, in the version of the session.

### Reason

- **By reference:** a small QR code (about 230 characters) and a signature that covers everything.
- **Attestation:** the wallet can check who asks without asking the platform about the verifier (a limitation of Decision 039; here the platform hosts the requests, so it learns of a fetch all the same). `redirect_uris` binds the address of the answer: a request of the verifier cannot send the data elsewhere.
- **A short attestation per request:** a stolen verifier key is worth nothing without one, and old ones end within minutes.
- **The nonce only in the request:** somebody who reads the database cannot make an answer fit.
- **Three fetches:** RFC 9101 prefers one-time use; a lost answer must not end a verification, and older nonces are worthless.

### Consequences

- Migration 0017. `signRequestObject()` needs the platform key as well; `keys:init` makes it.
- **The wallet (part 2, 1 Dec):** checks the attestation and asks for no metadata. It contacts its own platform only (`request_uri` and `response_uri`), refuses requests by value and other prefixes, refuses a query that it does not support as a whole, and counts the time left from the fetch, so that its clock does not matter ([mobile-wallet.md](../frontend/mobile-wallet.md) section 30).
- A rotation of the verifier key: what is fetched afterwards is signed with the new key.
- The wallet's `aud` of the key-binding JWT is the whole `client_id` with its prefix (§5.9.1, §14.1.2).
- **HAIP gaps:** `x509_hash`, `x5c`, encrypted answers, RS256 issuers.
- Relay of a QR code (§14.2) is not detected: no cross-device flow with `direct_post` can.
- The 501 routes under `/api/v1/verifications` (create, result) are gone: staff use `/api/v1/verifier/sessions`.

## Decision 042: Verifier session updates use short polling

- **Date:** Wed 2 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (2 Dec 2026). Its dev-only simulate-outcome route was removed with [Decision 043](#decision-043-disclosed-attributes-are-stored-only-for-accepted-results-for-a-limited-retention-period) (`verifyPresentation()`)
- **Requirements:** FR-VER-01, FR-VER-02, NFR-01, NFR-06
- **Related:** Decision 041 (sessions; its computed `expired` is amended here), 034 (the wallets' WebSocket channel), 013 (computed expiry of credentials, unchanged); [verification-sessions-api.md](../api/verification-sessions-api.md) §2–§4
- **Evidence:** `backend/test/verification-session-lifecycle.test.ts`, `dev-verification-routes.test.ts`, `wallet-verifier.test.ts` (decline end to end), `wallet/test/verification-request-ui.test.tsx`

### Context

The verifier portal's waiting screen must show, within seconds, that the holder opened the request, answered, declined, or that the session expired or was cancelled. Until now a session's status was polled every 3 s from `GET /verifier/sessions/:id`, the
answer endpoint was a 501, `expired` was computed on every read, and several states (declined) did not exist. Two things had to be chosen: how the portal learns of a change, and how a change is made safely when a wallet's answer, a cancellation and the
expiry can arrive at the same moment.

### Options considered

- **Short polling** of a small status endpoint, with `?sinceVersion=N` answered by `204 No Content` while nothing changed.
- **Server-Sent Events:** one long-lived HTTP response per open waiting screen, the backend pushes each change.
- **WebSocket:** as the wallets' status channel (Decision 034), a second channel for staff.
- For changes: updates spread over the services, or **one lifecycle module** with a table of allowed transitions and conditional updates.

### Decision

- The portal **polls** `GET /verifier/sessions/:id/status?sinceVersion=N` every 2–3 s; `204` while the version is N. `version` goes up by one with every change of state. Rate limited per staff member (`VERIFIER_STATUS_RATE_LIMIT_MAX`, 120 a minute).
- **Eight states** (`pending`, `request_retrieved`, `response_received`, `verified`, `rejected`, `declined`, `expired`, `cancelled`; the last five final), changed only by `verification-session-lifecycle.ts`: one table, a conditional `UPDATE … WHERE status IN (allowed from)` under
  a row lock, a typed refusal, a history row per change (`verification_session_events`, ids, states, a fixed code only), and a trigger that refuses any update of a final session (migration 0018).
- **`expired` is stored**, lazily, by the first read or write after `expires_at` (there is no scheduler in the backend, so no sweep). This amends Decision 041.
- The wallet's error answer (`error=access_denied`, …) makes a session `declined` with a whitelisted OpenID4VP error code; anything else is `wallet_error`. A presentation makes it `response_received`; **verified / rejected wait for `verifyPresentation()`** (next
  task). Until then a dev-only route (`DEV_SIMULATE_VERIFICATION`) simulates the outcome; it is refused in production.

### Reason

- **Simple:** a GET with the portal's existing API client, TanStack Query and error handling; nothing new to authenticate, reconnect or test.
- **Works through proxies:** plain short requests pass every proxy, load balancer and firewall; SSE and WebSockets are buffered or cut by some, and need timeouts tuned.
- **One PGlite process and a stateless backend:** a push needs to know which process holds the screen's connection and a broker between processes (Decision 034 is in-process only); a poll reads the row wherever it lands. A change made by a wallet's request is
  seen by the next poll without any notification path.
- **Cheap:** a session lives 5 minutes; at a 2–3 s interval that is at most about 150 small reads, most of them `204` with no body.
- **Stored expiry** makes the version honest: a poll with `sinceVersion` notices an expiry without a computed state that changes while the row does not.
- **One module** makes "exactly one of two concurrent answers wins" and "final states never change" provable in one place, and is checked by the database as well.

### Consequences

- Up to one poll interval (2–3 s) between a change and the screen; acceptable for a person standing at a counter.
- Every read of a session may write (lazy expiry); reads of an organisation's list expire its overdue sessions in one statement.
- An answer that came in time but is not checked before `expires_at` expires with the session; `verifyPresentation()` will check at once.
- The portal (part 2) moves from `GET /verifier/sessions/:id` to the status endpoint and shows `declined` and the outcome; until then a decline shows as "received".
- `request_fetched` is renamed `request_retrieved` (migration 0018 maps old rows); the session view's `fetchedAt` is `requestRetrievedAt`.
- **Future work:** Server-Sent Events for the waiting screen (with a broker once there is more than one backend process); a scheduled sweep if sessions must be closed without anybody reading them; deleting old sessions and their history.

## Decision 043: Disclosed attributes are stored only for accepted results, for a limited retention period

- **Date:** Wed 2 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (2 Dec 2026); amended by [Decision 049](#decision-049-the-holder-is-told-whether-the-verifier-accepted-a-presentation-never-why) (3 Dec 2026: the wallet is told accepted or rejected)
- **Requirements:** FR-VER-02, FR-VER-03, NFR-01, NFR-08
- **Related:** Decisions 042 (lifecycle; its dev-only route is removed here), 040 (templates), 044 (over-disclosure), 013 and 033 (credential status), 036 (issuers learn nothing of wallets); [presentation-verification.md](../verification/presentation-verification.md),
  [verification-sessions-api.md](../api/verification-sessions-api.md) §3.1
- **Evidence:** `backend/test/presentation-verification.test.ts`, `backend/test/verification-results.test.ts`

### Context

`verifyPresentation()` now checks a wallet's presentation in the request that brings it (five checks: issuer signature, credential integrity, holder binding, revocation status, policy; accepted only if all five pass). The verifier's staff need to see the
outcome and, for an accepted presentation, the attributes the holder shared. Something has to be kept for that, and every kept attribute is personal data of a holder in a verifier's database (PDPA).

### Options considered

- **Keep nothing:** show the attributes once, in the answer to the request that brought them. The staff member is at the portal, not at the wallet's request: the portal would have to receive them by a push, and a reload would lose them.
- **Keep everything** the presentation held, for good, as an audit trail: the most useful for disputes, the worst for data minimisation, and it would keep attributes of rejected and over-disclosing presentations that were never trusted or never asked for.
- **Keep the result (codes only) for good, and the attributes of an ACCEPTED result for a limited time.**

### Decision

- **`verification_results`** (migration 0019): outcome, the five checks with statuses and reason codes ONLY, credential type, issuer, time. A database CHECK refuses an accepted result unless all five passed, and anything but ids, statuses and fixed codes in the
  checks; append-only.
- **`verification_disclosures`**: the TEMPLATE'S claims of an ACCEPTED result only (a composite foreign key with the result's fixed outcome makes disclosures of a rejected result impossible), until `VERIFICATION_RESULT_RETENTION_HOURS` (default 24, 1–720)
  after the check. Deleted lazily: by every read of a result and when the backend starts (there is no scheduler). The result stays without them (`disclosuresExpired`).
- **Rejected results keep no attribute**, not even the ones that were valid.
- **Every view of a result is recorded** with the staff member and the NAMES of the claims shown (`verification_result_views`), never a value. Nothing of a claim, token, nonce or KB-JWT is ever logged.
- **The status lookup is internal** (the status service's `lookupMany()`, one issuer): no request, no record, no log line; the issuer learns nothing of who verified whom, when (as Decision 036 for wallets).
- **Fail closed:** an exception inside a check fails that check (`internal_error`); a failed status lookup is `status_unavailable`, never a pass.
- The wallet gets `200 {}` for an accepted and a rejected presentation alike. **Amended by Decision 049:** it now gets `{ "univault_outcome": "accepted" | "rejected" }`, still without any reason.
- The dev-only simulate-outcome route of Decision 042 (`DEV_SIMULATE_VERIFICATION`) is removed.

### Reason

- **Data minimisation and storage limitation (PDPA):** what is kept is what the verifier asked for (the template), what was proven (accepted), for as long as the staff member plausibly needs it to act (a day by default).
- **Rules in the database, not only in code:** "accepted only if all five passed" and "no attributes for a rejection" hold even for a future code path that forgets them.
- **The audit trail stays:** outcome and reason codes are kept, and who looked at which attributes, without the attributes.
- **No issuer-visible tracking:** a status check that issuers can observe would let an issuer learn where and when its credentials are used.

### Consequences

- After the retention period the portal can show only that a presentation was accepted and why, not what it said; a verifier that must keep evidence longer has to record it in its own system (outside UniVault).
- Attributes are stored as plain JSONB: **encryption at rest is future work** (the backend has no at-rest encryption helper; the key store holds signing keys only).
- Results and sessions are not deleted (backlog); retention applies to the attributes.
- `response_received` lasts only while one request is being checked; the portal's "Checking response…" panel is seen only for a moment.
- **Future work:** encryption of `verification_disclosures` with a key from the key store; a scheduled purge; a retention per organisation; the wallet's sharing screen (it cannot send a presentation yet).

## Decision 044: Over-disclosure fails policy

- **Date:** Wed 2 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (2 Dec 2026)
- **Requirements:** FR-VER-02, FR-VER-03, NFR-08
- **Related:** Decisions 040 (templates are what may be asked for), 043 (what is kept), 004 (data minimisation); [presentation-verification.md](../verification/presentation-verification.md) §3.5
- **Evidence:** `backend/test/presentation-verification.test.ts` ("a claim beyond the template"), `backend/test/verification-results.test.ts` ("over-disclosure")

### Context

A presentation may disclose more claims than the template asked for: a faulty or malicious wallet, or a holder who shared everything. The verifier could ignore the extra claims and accept the rest, or refuse the presentation.

### Options considered

- **Accept, and drop the extra claims** before storing anything.
- **Reject** the presentation (policy check failed, `extra_claim`) and keep nothing of it.

### Decision

- A disclosure of any claim that the session's template does not name **fails the policy check** (`extra_claim`); the presentation is rejected. The extra values (and, as for every rejection, all values) are discarded: never stored, returned or logged.
- The policy check also requires the template's credential type (`wrong_vct`), an accepted issuer (`issuer_not_accepted`), exactly one presentation for the one query (`too_many_presentations`), every required claim (`missing_claim`) and expected values
  (`claim_value_not_accepted`; age verification accepts only `age_over_18 = true`, stated in the template as `expected`).

### Reason

- **Data minimisation is the point of selective disclosure:** a verifier that quietly accepts more teaches wallets that over-sharing is harmless, and its staff would have seen (and the backend received) data it had no purpose for.
- **A wallet that over-discloses is broken or not acting for the holder:** UniVault's wallet discloses exactly the DCQL query's claims; anything else is better refused than trusted.
- **Clear for the holder and the verifier:** the outcome says why (`extra_claim`); dropping silently would hide a defect.

### Consequences

- A wallet that adds a claim (for example the whole credential) fails every verification until it is fixed; the reason is visible to the verifier's staff.
- Optional template attributes (none today) may be disclosed; only claims outside the template fail.

## Decision 045: Officers see only their own verification sessions

- **Date:** Wed 2 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (2 Dec 2026)
- **Requirements:** FR-VER-01, NFR-06, NFR-08
- **Related:** Decisions 037 (roles per portal), 042 (lifecycle, lists), 043 (results); [verification-sessions-api.md](../api/verification-sessions-api.md) §3, §3.2–§3.3
- **Evidence:** `backend/test/verification-history.test.ts` ("the scope rule"), `backend/test/verification-session-lifecycle.test.ts` (lists)

### Context

The verifier portal gets a history of finished verifications (`GET /verifier/sessions/history`, with each session's events). Until now every member of a verifier organisation saw every session of it: the active and recent lists, a session's status,
result and cancel. A history makes that visible far longer and in bulk: who was verified, when, by which colleague, with which outcome. The result of a session holds the holder's claims for 24 hours (Decision 043).

### Options considered

- **Organisation-wide for everyone** (as before): simple; every officer sees every colleague's verifications and their results.
- **Officers see their own, administrators the organisation:** the person who ran a verification can follow it up; somebody responsible for the organisation can oversee and audit it.
- **A third role** (an auditor) or per-team visibility: more than a prototype with two roles needs.

### Decision

- `verifier_admin`: every session of the organisation. `verifier_officer`: only the sessions they started (`verification_sessions.staff_id`).
- ONE condition (`visibleTo()` in `verification-sessions.service.ts`) on EVERY staff read and write of a session: the history and the events (new), the active and recent lists, a session, its status, its result and cancel. A session outside it, a colleague's or
  another organisation's, is the same `404 VERIFICATION_SESSION_NOT_FOUND`, never 403 (which would confirm that it exists).
- The history's `createdBy` filter is for administrators; an officer's is ignored. Items carry `createdBy { id, displayName }` (the one staff id in a staff answer, for that filter).
- The history and the events never hold a claim, disclosure, nonce, state or request object.

### Reason

- **Least privilege:** an officer at a counter needs the verifications they run, nothing more. Seeing a colleague's would add nothing to that work and expose holders who never dealt with them.
- **PDPA (purpose limitation, access to personal data):** a verification's result (claims for 24 hours) and its history (who was verified, when, the outcome) are personal data of the holder; access should be limited to those who need it.
- **Oversight stays possible:** administrators see everything of the organisation, including who started each session.
- **One rule in one place:** the same condition everywhere, so no endpoint can be more generous than another; a uniform 404 leaks nothing.

### Consequences

- An officer's lists and history show their own sessions only; a colleague cannot pick up (or cancel) another's running verification. Administrators can.
- Existing tests that read sessions as an officer across colleagues were changed to read as an administrator, with the officer's own view added.
- Staff are not deleted, so a session always has its creator; moving a session to another officer is not possible (backlog if needed).
- **Future work:** an auditor role, teams or branches, a reassignment of open sessions.

## Decision 046: The purpose of a request is template-defined and signed; no free text

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** FR-VER-01, NFR-01, NFR-08
- **Related:** Decisions 039 (verifier identity), 040 (templates), 041 (signed requests); [templates.md](../verification/templates.md) §4.2, [verification-sessions-api.md](../api/verification-sessions-api.md) §3, [mobile-wallet.md](../frontend/mobile-wallet.md) §30.1,
  [verifier-identity.md](../security/verifier-identity.md) §1.1–§1.2
- **Evidence:** `claims-validation/test/templates.test.ts` ("the purpose shown to holders"), `backend/test/verification-sessions.test.ts` (the claim, signed), `wallet/test/purpose.test.ts`, `wallet/test/verification-request-ui.test.tsx` ("the review screen")

### Context

The holder must know why data is asked for before deciding (OpenID4VP 1.0 §15.3; PDPA purpose limitation). Until now the wallet showed the `purpose` of the verifier's PROFILE: a free text of up to 200 characters that the verifier writes, carried in the platform's
attestation. The platform signs it but checks nothing in it: "Share your NIC to win a prize" would have been shown as the purpose. The templates (Decision 040) already have a purpose for staff, but the request did not say which applied.

### Options considered

- **Keep the profile's free text:** flexible; any wording, unchecked, in front of every holder.
- **A free-text purpose per request:** the same problem, per request.
- **The template's purpose, by reference:** the signed request names `{ template_id, version }` (snake_case, like the other claims of a request object); the wallet shows words it ships itself.
- **The template's purpose text inside the request:** fixed today, but the wallet would show whatever text a request carries.

### Decision

- Every template version has a `holderPurpose` in English and Sinhala, in the holder's words ("Confirm your employment details", "Confirm your identity", "Confirm you are 18 or older"). `checkTemplate()` requires it.
- The backend puts `univault_purpose: { template_id, version }` (the session's stored template and version) in the **verifier-signed** request object: a documented UniVault extension claim, ignored by other wallets.
- The wallet maps the pair to its own words (`src/verifier/purpose.ts`, `purposes.*`); a test fails when they differ from the templates'. An unknown pair or a malformed claim: "Purpose not provided", and the holder can still decline or continue. **No free text is ever shown.**
- The profile's own `purpose` stays in the profile, the metadata and the attestation (for the portal and other readers) but the wallet no longer shows it.
- **Templates: no new version.** The purpose is display only: not in the DCQL query, not read by `verifyPresentation()`; a version records what is asked for (templates.md §4.2, changelog 3 Dec).

### Reason

- **Nothing the verifier writes reaches the holder as an explanation:** the same principle as names (Decision 039: only what the platform vouches for) applied to the purpose.
- **Reviewed wording in both languages**, written once for every holder, instead of each verifier's wording in one language.
- **Signed:** changing the claim breaks the verifier's signature; the purpose cannot be swapped on the way.
- **Standards:** an extension parameter is allowed (unknown parameters are ignored, OpenID4VP 1.0 §5); the DCQL query stays standard and unchanged.

### Consequences

- A new template version needs its words in the wallet too (and wallets released before it show "Purpose not provided" for it).
- A verifier cannot explain a special case in its own words; that is what its privacy policy (linked from the identity card) is for.
- A verifier with its own software could pair one template's purpose with other claims; the holder still sees every claim asked for, and the platform's own requests always match. A wallet-side check that the claims fit the named template is future work.
- **Also decided with it (look-alike names, verifier-identity.md §1.1):** display and legal names that mix alphabets (Latin with Cyrillic or Greek …; Latin, Sinhala and Tamil together are allowed) are refused when a profile is saved; the wallet adds a caution line to any such name it is shown.

## Decision 047: Optional claims via DCQL claim_sets, max 3, default off in wallet

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** FR-VER-01, FR-VER-03, NFR-01, NFR-08
- **Related:** Decisions 004 (data minimisation), 040 (templates), 044 (over-disclosure fails policy), 046 (purpose); [templates.md](../verification/templates.md) §2.2, §3.2, §4.1, [presentation-verification.md](../verification/presentation-verification.md) §3.5
- **Evidence:** `claims-validation/test/templates.test.ts` (claim sets per combination, v1 queries byte for byte, at most 3), `backend/test/presentation-verification.test.ts` ("optional claims"), `backend/test/verification-results.test.ts` (KYC v2 with and without the nationality),
  `verifier-portal/test/templates.test.tsx` (Required / Optional with an icon)

### Context

Every template asked for every claim as required. Selective disclosure then means only "the template's claims and no more" (Decision 044); the holder cannot leave out a claim the verifier could do without. KYC is the case in point: the nationality is part of customer due
diligence for some banks and not for others. OpenID4VP 1.0 has `claim_sets` (§6.4.1) for this: the verifier lists the acceptable combinations, in its order of preference. The claims are already disclosed one by one (every top-level claim of both schemas is its own
disclosure), so nothing changes in issuance.

### Options considered

- **Keep everything required:** simplest; no choice for the holder, and a template can only ask for what every verifier using it needs.
- **`claim_sets`, one per combination of optional claims:** standard DCQL; the number of sets doubles with every optional claim.
- **A second template per variant** ("KYC with nationality", "KYC without"): no DCQL change, but the verifier, not the holder, decides, and templates multiply.
- **Free choice in the wallet without claim_sets:** the query would ask for every claim; a wallet that leaves one out answers a different question than asked.

### Decision

- A template attribute is `required: true | false`; optional ones become `claim_sets` (`toDcqlQuery()`): **one set per combination of optional claims, each with all required claims, the largest first** (the verifier's preference); every claim has an `id` only then.
  A template without optional claims has no ids and no `claim_sets`: its query is byte for byte what it was (tested for every v1).
- **At most 3 optional claims per template** (`MAX_OPTIONAL_ATTRIBUTES`, at most 8 sets): `checkTemplate()` reports more, so the backend does not start, and `toDcqlQuery()` refuses it.
- **Policy:** the presented claims must include every required claim (`missing_claim`), contain no claim beyond the template (`extra_claim`) and so match exactly one listed set. Because every combination is listed, the first two imply the third: **no new reason code**
  (`claim_set_not_matched` was not added; presentation-verification.md §3.5, and a test that goes through every combination).
- **Default off in the wallet:** an optional claim is shared only when the holder turns it on, on the consent screen (a switch, off again whenever another credential is chosen; [mobile-wallet.md](../frontend/mobile-wallet.md) §31.1, 3 Dec 2026). The wallet supports only
  claim sets that list every combination (others are refused as a whole), so every choice is a listed set; it checks that before signing.
- **Released:** `kyc-verification` v2 = v1's claims with `nationality` optional (the same claims, none more, so the same id). **No `employment-verification` v2:** the Employment credential's other claims are banned from templates (`department`, `portrait`), not needed to
  confirm an employment (`nic_number`, `work_email`, `work_phone`, `work_location`, `employment_type`, `date_of_joining`), and an optional claim that v1 did not ask for is still asking for more, which needs a new id (templates.md §4).
- Enabling stays per id: organisations that enabled `kyc-verification` (Bank A) get v2 for new requests; sessions made with v1 keep v1 (stored version). Nothing to re-issue.

### Reason

- **Data minimisation where it can be had:** the holder can leave out what the verifier marked as not needed, and the verifier still gets a definite answer.
- **Standard:** DCQL `claim_sets` as specified; a wallet that knows nothing of UniVault still gets a valid query, and the order says what the verifier prefers.
- **Bounded:** 3 optional claims are 8 sets, small enough to list in full; more would make the query and the consent screen hard to read.
- **Default off** follows the data minimisation of Decision 004: sharing more must be the holder's act, not the default.

### Consequences

- A verifier using KYC v2 may get no nationality and must cope (ask another way); the result says which claims were optional.
- Whether "the wallet returns a set later than the first because the holder turned an optional claim off" is how §6.4.1 means "SHOULD return the first option it can satisfy" is our reading (verify); it is the holder's consent that decides.
- Every further optional claim in a released template needs a new version (if the claim was asked for before) or a new id.
- The portal shows Required / Optional with an icon and the word for every claim.

## Decision 048: Disclosure authorisation is enforced per share by the key manager

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** FR-WAL-03, FR-WAL-06, FR-WAL-07, NFR-08
- **Related:** Decisions 025 (PIN), 026 (authenticate(), biometric secret), 027 (holder keys), 034 (live status channel), 047; [wallet-authentication.md](../security/wallet-authentication.md) §12, [holder-keys.md](../security/holder-keys.md) §11–§12,
  [mobile-wallet.md](../frontend/mobile-wallet.md) §31.2
- **Evidence:** `wallet/test/share-auth.test.tsx`, `wallet/test/keys.test.ts` (key-binding JWT only with an AuthProof), `wallet/test/verification-request-ui.test.tsx` ("authorisation of every share"), `backend/test/wallet-verifier.test.ts`

### Context

Sharing was authorised by a **boolean gate in the UI**: the consent screen called `authenticate()`, then `keys.sign()`. The holder keys need no check to be read (the secure store releases them whenever the phone is unlocked, Decision 027), so every path that
reached `sign()` could make a presentation: a bug, another screen, a changed UI. There was no "recently authenticated" window, but nothing tied a signature to a check either. The task asked for a cryptographic gate (Level 2): holder keys encrypted under a random
presentation key (PK) wrapped by a PIN-derived key and by a biometric secure-store item, readable only inside one share.

### Options considered

- **Keep the UI gate:** no work; any code path can sign.
- **Level 1, a per-share proof required by the key manager:** `authenticateForShare()` turns a fresh biometric or PIN check into a single-use AuthProof for the request's nonce; `keys.ts` signs a key-binding JWT only with it and refuses kb+jwt everywhere else.
  Protects against everything inside the genuine app; not against code running in the app's process.
- **Level 2, holder keys encrypted under PK:** also protects against reading the key store without the PIN or the biometric. **Blocked:** the same holder key signs the live status channel's subscription proofs unattended at every (re)connection (Decision 034, the
  backend requires a proof by the `cnf` key). Under PK the channel would prompt at every reconnect, or need a plain copy of the key.
- **Hardware keys with per-use authentication** (Keystore / Secure Enclave): the OS refuses to sign without a check; needs a development build and a native module (not Expo Go), and the same subscription-key split.

### Decision

- **Level 1 now.** `authenticateForShare(request, { details })` (`src/security/share-auth.ts`): `authenticate()` with "Share N details with <verifier>" for every share (biometric first, PIN otherwise or after Cancel; wrong PINs in the same attempt record as the unlock);
  no proof when the request ended meanwhile (5 s margin).
- **AuthProof** (`src/security/auth-proof.ts`): `{ requestNonce, expiresAt = now + 30 s, used }`, one signature per credential query; a class with a private constructor and a private member (not constructible or fakeable at type level) and a registry of minted
  proofs (run time). `mintAuthProof()` only in `share-auth.ts` (a test reads every source file). Ended in `finally` of `sharePendingRequest()`; checked there before anything is read.
- **The key manager enforces it:** `signKeyBinding(kid, data, proof)` checks the kb+jwt header, the payload's nonce = the proof's, expiry and the signatures left, BEFORE reading the private key, and zeroes the key bytes afterwards; `sign()` and `signJwt()` refuse
  kb+jwt in any letter case (`HolderKeyError` `AUTH_REQUIRED`). Receiving, DPoP, the live channel and the self-test sign as before.
- **Level 2 deferred** with the blocker and the ways forward in holder-keys.md §12 (a separate subscription key per credential, then PK; or hardware keys). Nothing migrates: the storage of keys is unchanged.

### Reason

- The rule "only the holder's check right now opens a disclosure" lives where the key is used, so it holds for every caller, not only for one screen.
- It does not break a decided feature (Decision 034) or need a backend change in the middle of the sprint; Level 2 needs a decision on the subscription key first.
- Single use, nonce binding and 30 s keep a proof from being reused for another request or later.

### Consequences

- Every share asks (two in a row → two prompts); the app unlock never counts. The wording "cryptographically enforced" is not claimed: the enforcement is by the key manager's code, and a rooted phone or a repackaged app can still read the keys (residual risk,
  wallet-authentication.md §12.1).
- New reason codes on the consent: cancelled, locked-out, expired, no-pin; after a share with changed biometrics, an offer to turn biometric unlock on again.
- Level 2 remains open work for Sprint 4 / 5 (decision on the subscription key, migration with crash-safe wrapping, PIN change re-wrap, reset).
- Comparable designs require user authentication per presentation as well (EUDI wallet ARF, OpenID4VC HAIP: verify); UniVault's gate is per presentation, not per session.

## Decision 049: The holder is told whether the verifier accepted a presentation, never why

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026). Amends [Decision 043](#decision-043-disclosed-attributes-are-stored-only-for-accepted-results-for-a-limited-retention-period) ("the wallet gets `200 {}` either way")
- **Requirements:** FR-VER-03, FR-WAL-07, NFR-08
- **Related:** Decisions 043 (results, reason codes for staff only), 046 (`univault_purpose`, the other UniVault extension), 047 and 048 (what is shared, and its authorisation); [verification-sessions-api.md](../api/verification-sessions-api.md) §4.3,
  [presentation-verification.md](../verification/presentation-verification.md), [mobile-wallet.md](../frontend/mobile-wallet.md) §31
- **Evidence:** `backend/test/verification-results.test.ts`, `backend/test/verification-session-lifecycle.test.ts` ("what the holder is told"), `backend/test/wallet-verifier.test.ts` (accepted; rejected for a revoked credential), `wallet/test/share.test.ts`,
  `wallet/test/verification-request-ui.test.tsx` ("the verifier's outcome"), `wallet/test/presentation-conformance.test.ts`, `wallet/test/presentation-interop.test.ts`

### Context

Decision 043 answered every presentation with `200 {}`. The wallet then said "Shared with <verifier>", which the holder reads as "it worked", even when the verifier rejected the presentation (a revoked credential, a check that failed). The holder only learnt it
from the verifier's staff, if at all. The holder is the data subject: their data was sent and judged. Telling them which check failed, though, would hand anybody who sends presentations a way to test forgeries one check at a time.

### Options considered

- **Keep `200 {}`:** nothing to build or to leak; the holder is misled when the verifier rejects.
- **The outcome only, as a UniVault extension parameter** of the 200 body (OpenID4VP 1.0 §8.2 defines a JSON object answer with only `redirect_uri`): `accepted` or `rejected`.
- **The outcome with the reason code** (as the staff see it): most helpful to the holder and to support, and a forgery oracle: "issuer signature ok, holder binding failed" tells an attacker exactly what to work on next.
- **A redirect** (`redirect_uri`) to a verifier page that shows the outcome: designed for same-device flows; UniVault's are cross-device, and a page per verifier is more to build and to keep from leaking.

### Decision

- **`univault_outcome`** in the 200 answer to a `vp_token`: `"accepted"` when the session became `verified`, `"rejected"` when it became `rejected` (including a malformed answer); nothing (`{}`) when the session ended otherwise meanwhile. A decline (`error=…`)
  stays `200 {}`. `responseBody()` in `verifications.routes.ts` builds it from the session state alone, so a reason code cannot reach it; a test searches the body for every reason code and check name.
- **The wallet parses it strictly** (`holderOutcomeOf()` in `share.ts`): only those two exact strings count; anything else (no body, not JSON, another value, another type) is "outcome unknown" and shows the earlier "Shared with <verifier>".
- **Texts:** accepted, "Accepted by <verifier>"; rejected, "Not accepted by <verifier>. Contact the verifier if you think this is wrong."; unknown, "Shared with <verifier>". English and Sinhala (Sinhala to be reviewed).
- **History** stores `accepted`, `rejected` or `shared` (delivered, outcome unknown; the name older entries already have, so nothing migrates).

### Reason

- **Transparency to the data subject (PDPA):** the holder knows whether the disclosure they authorised achieved anything, and can contact the verifier if not.
- **No oracle:** one bit per presentation, the same bit the verifier's own decision makes visible anyway (the holder would learn it at the counter); which of the five checks failed stays with the verifier's staff.
- **Interoperable:** an extra member of a JSON object answer; a wallet that does not know it has no reason to read it, and the UniVault wallet still works with a verifier that sends `{}`.

### Consequences

- A rejected holder knows that, not why, and is pointed to the verifier. Support needs the verifier's staff (they see the reason code, Decision 043).
- The extension is UniVault's own: no other wallet shows it (verify how others behave, comparison-notes.md §2.24), and a non-UniVault verifier leaves the UniVault wallet at "Shared with …".
- Someone holding a valid presentation learns whether it is still accepted (e.g. revoked or not). They can learn the same from the issuer's public status list; nothing new.
- The answer is sent after the checks, so it is not a progress report: a wallet that gets no answer (network) still shows "Sharing status unknown" (unchanged).

## Decision 050: Disclosed claims are encrypted at rest with a data key of the key store

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026). Completes [Decision 043](#decision-043-disclosed-attributes-are-stored-only-for-accepted-results-for-a-limited-retention-period) ("encryption at rest: future work")
- **Requirements:** FR-VER-03, NFR-02, NFR-08
- **Related:** Decisions 014 (the key store), 043 (retention), 045 (who may see a result); [verification-data-encryption.md](../security/verification-data-encryption.md), migration 0021
- **Evidence:** `backend/test/verification-data-encryption.test.ts`, `backend/test/verification-results.test.ts`, `scripts/evidence/s3-db-encrypted.mjs`

### Context

Accepted verifications keep the template's claims (names, ID numbers, dates of birth) for 24 hours so that staff can look at them. Migration 0019 stored them as plain JSONB: a copy of the database file, a backup or a careless query showed them.

### Options considered

- **Database encryption only** (disk or `pgcrypto`): protects a stolen disk, not a dump, a backup or a query; PGlite has no `pgcrypto`.
- **AES-256-GCM in the application, the key in an environment variable** (`VERIFICATION_DATA_KEY`): simple, but a raw key in `.env` is easy to commit, print or paste.
- **AES-256-GCM in the application, the key in the existing key store** (the folder or bundle that already holds the signing keys, encrypted with `ISSUER_KEY_PASSPHRASE`).
- **Keep plaintext, shorten the retention:** less exposure, still plaintext.

### Decision

- **AES-256-GCM** (`node:crypto`; the backend had no AES helper, the wallet's `cipher.ts` uses `expo-crypto`) per stored value, a **random 96-bit IV** each time, the **session id as associated data** (a value copied into another session's row does not decrypt).
  Stored as **`v1.<kid>.<iv>.<ciphertext+tag>`** (base64url); a CHECK of migration 0021 refuses anything else, so plaintext cannot be stored again.
- **The data key** (256 bits, random) is a **data key of the key store** (`getDataKey('verification')`): file mode `keys/data-verification.key.json` = the key encrypted with AES-256-GCM under a scrypt key of the passphrase (N 2^15), mode 0600, git-ignored with the
  folder; env mode an entry of `ISSUER_KEYS_BUNDLE` (`keys:bundle` adds it, still encrypted). Outside production a missing key is made on first use; `keys:init` makes it; **in production a missing or undecryptable key stops the server at start-up**. Never in `.env`, never logged:
  the fallback to an environment variable was not needed.
- **Decrypted only in `GET /verifier/sessions/:id/result`**, never in a list, the history or a status. A value that does not decrypt (another kid, tampering, a moved row, no key) shows as **unavailable**: no crash, a warning with ids only, and the view audit records
  `disclosures = 'unavailable'` (migration 0021 adds the column: `shown`, `none`, `expired`, `unavailable`).
- **Plaintext rows of before are deleted** by migration 0021, not encrypted: they live 24 hours at most, and encrypting them would need the data key inside a migration (migrations are SQL and run before the key store exists). Their results stay and show the claims
  as unavailable.
- **No key, no claims:** if the data key cannot be read when a result is recorded, the result is recorded without its claims (a warning), rather than failing the holder's valid presentation.

### Reason

- A dump, a backup or the PGlite folder alone shows no claim: it needs the key file (or bundle) AND the passphrase.
- One place for key material (Decision 014): the same protection, rotation story and production checklist as the signing keys; nothing new for the operator except "run keys:init".
- GCM authenticates: a changed byte, IV or tag, or a value moved between sessions, is detected, never shown as another person's data.

### Consequences

- A backend that holds the key and the passphrase can decrypt: this protects data at rest, not against a compromised running server (as for the signing keys).
- One active data key; no rotation command yet (a new key makes stored values unavailable until their 24 hours are over, which is acceptable). Rotation with several kids is future work (verification-data-encryption.md §5).
- The retention purge is unchanged (on every result read and at start-up; there is no scheduler to add it to).

## Decision 051: The verification session id is a label, not a secret

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026). Records the design of [Decision 041](#decision-041-verification-requests-by-reference-signed-with-a-verifier-attestation) and [Decision 045](#decision-045-officers-see-only-their-own-verification-sessions)
- **Requirements:** FR-VER-01, NFR-02
- **Related:** [verification-sessions-api.md](../api/verification-sessions-api.md) §0.1, [verification-data-encryption.md](../security/verification-data-encryption.md) §6
- **Evidence:** `backend/test/verification-session-conformance.test.ts`

### Context

The session id (a UUID v4) appears in the portal's address bar, in staff API paths and in logs. The audit asked whether it must be unguessable.

### Decision

- **The session id is a label (122 random bits, UUID v4), not a secret.** Knowing it gives nothing: every staff endpoint needs a staff token of the portal AND the session in the staff member's scope (`visibleTo()`: own organisation; an officer's own sessions); anything else is the same 404.
- **The secrets are separate and 256-bit:** the request handle in the `request_uri` / `response_uri` (stored hashed), the nonce (only in the signed request, stored hashed) and the OpenID4VP `state`. None of them is derived from the session id, and the wallet endpoints never accept the session id.

### Reason

Ids that are logged, shown and bookmarked cannot stay secret; authorisation and scope protect the data, and the values a wallet uses carry the secrecy.

### Consequences

- A session id may be logged and shown (it is, as `sessionId`); a handle, nonce or state never.
- A leaked id is harmless without a token of the same organisation (and, for an officer, of the person who started it).

## Decision 052: Three fetches of a request_uri, the newest nonce counts; a photographed QR is an accepted denial-of-service risk

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026). Records a consequence of [Decision 041](#decision-041-verification-requests-by-reference-signed-with-a-verifier-attestation)
- **Requirements:** FR-VER-01, NFR-02
- **Related:** [verification-sessions-api.md](../api/verification-sessions-api.md) §4.2, [verification-data-encryption.md](../security/verification-data-encryption.md) §6
- **Evidence:** `backend/test/verification-session-conformance.test.ts`, `backend/test/verification-response-limits.test.ts` ("only the newest nonce counts")

### Context

RFC 9101 prefers a request_uri used once. UniVault allows 3 fetches so that a wallet whose first fetch lost its answer (network) can try again. Every fetch makes a new nonce and only the newest counts.

### Decision

- **Keep 3 fetches with a new nonce each; only the newest nonce is accepted** in the answer.
- **Accepted low risk:** someone who photographs the QR code can fetch the request first or in between. The holder's later answer then carries an older nonce and is rejected (`wrong_nonce`), or the address is used up. That is a **denial of service only**: the request object holds
  no personal data (template, verifier identity, nonce, state), and the photographer cannot answer with the holder's credential (holder binding). The verifier starts a new verification.

### Reason

Lost answers on mobile networks are more likely than an attacker photographing a QR code at a counter; the damage of the latter is a retry, never a disclosure.

### Consequences

- The portal shows "Opened" for any fetch, also the photographer's. Staff who see "Opened" without a holder's phone can cancel and start again.
- If this becomes a real problem, the fix is a single fetch (RFC 9101's preference) or binding the fetch to the wallet (OpenID4VP `wallet_nonce` with POST `request_uri_method`), both future work.

## Decision 053: Limits on a wallet's answer and a 5 s time limit on checking it, both fail closed

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** FR-VER-02, NFR-02, NFR-05
- **Related:** Decisions 043, 044; [presentation-verification.md](../verification/presentation-verification.md) §2.1–§2.2, [verification-sessions-api.md](../api/verification-sessions-api.md) §4.3
- **Evidence:** `backend/test/verification-response-limits.test.ts`

### Context

The response_uri is public. The audit found no cap on the number of query ids, disclosures or JSON nesting, and no time limit on a check (a slow database lookup kept the request open).

### Decision

- **Limits** (`presentation-verification.ts`): body 256 KB (unchanged, the route; a 40 KB photo is ~54 KB of base64, so 64 KB would refuse valid KYC answers), `vp_token` at most 200 000 characters, at most 5 query ids, 10 presentations per query, 64 disclosures per credential,
  nesting depth 16 in the `vp_token` and in every decoded JWT part and disclosure (checked by one pass over the text before `JSON.parse`). Beyond any of them: **`malformed_presentation`**, before any signature is checked. No new reason code.
- **Time limit:** `verifyPresentationWithin()` gives a check **5 s**; after that the answer is **rejected with `internal_error`** (fail closed) and the late result is dropped (JavaScript cannot stop it half-way; its lookups finish and change nothing).
- A failed status lookup stays `status_unavailable` (fail closed), as before.

### Reason

A public endpoint must cost a bounded amount of memory and CPU per request and answer in bounded time; refusing beats accepting by accident.

### Consequences

- A genuine answer over a limit is rejected (none of UniVault's credentials come close: a real Employment answer is ~3 KB).
- A database slower than 5 s rejects valid answers; the holder can share again in a new verification.

## Decision 054: The retention purge also runs on a schedule

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** FR-VER-03, NFR-08
- **Related:** Decisions 043, 050; [presentation-verification.md](../verification/presentation-verification.md) §7
- **Evidence:** `backend/test/disclosure-purge.test.ts`

### Context

The disclosed claims of an accepted result were deleted lazily: on every result read and at start-up. A backend that runs for days without anyone opening a result kept expired (encrypted) claims longer than the 24 h promised.

### Decision

`startDisclosurePurge()` (`backend/src/services/disclosure-purge.ts`, started in `server.ts` after the key check) runs `purgeExpiredDisclosures()` every `VERIFICATION_PURGE_INTERVAL_MINUTES` (default 60, 1–1440). The timer is `unref`'d, runs never overlap (a run in progress is
reused), a failure is logged as a warning with the error class only and the next run tries again; shutdown stops it and waits for a running purge before the database closes. The lazy purges stay.

### Reason

The retention promise should not depend on traffic. One timer in the process is enough for one backend; no job queue.

### Consequences

- Expired claims live at most retention + one interval (25 h by default).
- Several backend processes would each run it (harmless: the DELETE is idempotent).

## Decision 055: The verification data key is rotated offline in batches; old keys retired, not deleted

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** NFR-08
- **Related:** Decision 050; [verification-data-encryption.md](../security/verification-data-encryption.md) §5
- **Evidence:** `backend/test/data-key-rotation.test.ts`

### Context

Decision 050 encrypts disclosed claims with one data key and listed rotation as future work.

### Decision

`npm run keys:rotate-data-key` (file mode only; `409 KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE` otherwise), with the backend STOPPED (the CLI probes `/api/v1/health` on `PORT` and refuses if it answers):

1. the key store writes a new key (new kid) as `data-verification.next.key.json` (or reuses the one of a run that stopped half-way);
2. expired values are purged, then every value not under the new kid is re-encrypted in batches of 100, each batch in one transaction, each row updated only if it is still what was read;
3. the old key is kept as `data-verification.<kid>.retired.key.json` and the new one replaces the active file.

A value under the active, the next or a retired key is readable at every moment (`findDataKey(name, kid)`); a crash at any point is resumed by running the command again. Values that decrypt under no key are left and counted. The command prints counts and kid prefixes only.
A retired key file can be deleted by hand once no backup that needs it is kept.

### Reason

Offline rotation keeps the running backend simple (one active key, no dual-write); batches and conditional updates make it crash-safe; keeping the old key keeps older database backups readable.

### Consequences

- A short downtime per rotation; the data are small (claims of the last 24 h).
- Env (bundle) mode cannot rotate: make a new bundle after rotating in file mode.

## Decision 056: Issuer signatures are RS256 only, the algorithm is bound to the key type; HAIP ES256 is future work

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** FR-VER-02, NFR-01
- **Related:** Decisions 006, 007, 030; [presentation-verification.md](../verification/presentation-verification.md) §3.1
- **Evidence:** `backend/test/presentation-negative-matrix.test.ts`

### Context

The verification-engine task text said issuer signatures "must be ES256 (HAIP)" and RS256 refused. UniVault's issuers sign with RS256 (Decision 007), the wallet checks RS256 (Decision 030) and the Jira story wording says RS256. Changing the issuer algorithm now would invalidate every
issued credential and the wallet's verifier in the last week of the MVP sprint.

### Decision

- The issuer allow-list stays **`RS256` only** (`ISSUER_ALG_ALLOW_LIST`, `CLIENT_METADATA.sd-jwt_alg_values`); the Jira wording is correct for UniVault. `none`, `HS*`, `ES*`, `PS*` and anything else fail `issuer_signature/algorithm` with `unsupported_algorithm`.
- A `crit` header in the issuer JWT is refused (RFC 7515 §4.1.11: UniVault implements no extension).
- **The algorithm is bound to the key:** the key found by `kid` must be `kty: RSA`, and a key that names an `alg` must name RS256; otherwise `issuer_signature/issuer_key` fails with `unsupported_algorithm` (alg confusion: an RS256 header with an EC or oct key, or HMAC with the public key).
- A missing or empty `kid` is `unknown_issuer_key`.
- The KB-JWT stays ES256 only (Decision 007).
- **Future work:** ES256 issuer keys for HAIP (OpenID4VC High Assurance Interoperability Profile) conformance, with both algorithms on the allow-list during a migration.

### Reason

Keeping the working, tested algorithm is the safe choice in the MVP sprint; the allow-list and the key-type binding close the classic JOSE attacks whatever the algorithm.

### Consequences

- UniVault does not meet HAIP's ES256 requirement (documented as a limitation).

## Decision 057: A credential status must be fresh: live, or at most STATUS_MAX_AGE_SECONDS old

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** FR-VER-02, FR-REV-03
- **Related:** Decisions 013, 033; [presentation-verification.md](../verification/presentation-verification.md) §3.4
- **Evidence:** `backend/test/presentation-negative-matrix.test.ts`

### Context

The status lookup answered a status only. A verifier that used a cached answer or a signed status list could accept a credential revoked since; the engine could not tell.

### Decision

- `lookupStatus()` returns `{ status, source: "live" | "cached" | "signed_list", checkedAt }`. UniVault's own lookup reads the issuer's records at the moment of the check: `live`.
- `revocation_status` has a second sub-check, **`status_fresh`**: `live` passes; otherwise `now − checkedAt ≤ STATUS_MAX_AGE_SECONDS` (default 300, 1–86400) and `checkedAt` not more than 60 s in the future, else **`status_stale`** (new reason code).
- Only a `valid` status needs freshness: revoked and superseded are final, so a stale "revoked" still fails `status` with `credential_revoked`.

### Reason

A status is a fact at a time; accepting it needs an upper bound on its age. 300 s matches the lifetime of the signed batch status (Decision 033) and of a KB-JWT.

### Consequences

- Today the sub-check always passes in production (the lookup is live); it is the rule a cache or a Token Status List (future work) must meet.
- Portal words for `status_stale` and `status_fresh` (en, si; si to be reviewed).

## Decision 058: Issuer key validity windows and compromised keys

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** FR-VER-02, NFR-01
- **Related:** Decision 014; migration `0022_issuer_key_compromise.sql`; [issuer-key-management.md](../security/issuer-key-management.md); [presentation-verification.md](../verification/presentation-verification.md) §3.1
- **Evidence:** `backend/test/issuer-key-compromise.test.ts`, `backend/test/verification-issuer-keys.test.ts`, `backend/test/presentation-negative-matrix.test.ts`

### Context

A retired issuer key stayed trusted for any credential, and there was no way to say a key was stolen.

### Decision

- **Window:** a retired key signed only until `retired_at`: a credential whose `iat` is later (60 s skew) fails `issuer_signature/issuer_key` with **`issuer_key_not_active`**. Credentials it signed while active keep verifying.
- No lower bound (`iat ≥ created_at`): whoever holds a key chooses `iat`, so it would add no protection, and key rows are dated by the real clock while tests inject theirs.
- **Compromise:** `npm run keys:compromise -- <issuerId> <kid>` sets `issuer_keys.compromised_at` (migration 0022: only on a retired key, at or after `created_at`; a trigger makes the mark final). A compromised key fails every credential, whatever its `iat`, with **`issuer_key_revoked`**, and is
  left out of the published JWKS (wallets stop trusting it too). The active key must be rotated first.

### Reason

A thief sets `iat` inside the active window, so only an explicit compromise mark protects after a theft; the window catches misuse after a planned rotation.

### Consequences

- Marking a key compromised rejects every credential it signed, legitimate ones too: the issuer must reissue them.
- The key list (`GET /issuers/:id/signing-keys`) gains `compromisedAt`.

## Decision 059: Full RFC 9901 disclosure processing in the verifier and a 16-character minimum salt

- **Date:** Thu 3 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (3 Dec 2026)
- **Requirements:** FR-VER-02, NFR-01
- **Related:** Decisions 003, 044; [presentation-verification.md](../verification/presentation-verification.md) §3.2
- **Evidence:** `crypto-core/test/sd-jwt-claims.test.ts`, `backend/test/presentation-negative-matrix.test.ts`, `backend/test/presentation-interop.test.ts`

### Context

The verifier used `validateDisclosures()`, made for UniVault's own flat credentials: top-level object-property disclosures only. Nested and array-element disclosures (allowed by RFC 9901) failed closed, `_sd_alg` absent was refused when there were disclosures, any `_sd_alg` passed
when there were none, a one-character salt passed, and a selectively disclosed `vct` or `cnf` was not refused.

### Decision

- crypto-core **`processDisclosures()`** (`sd-jwt-claims.ts`) does RFC 9901 §7.1 for a verifier: object-property disclosures from `_sd` at any level (recursive), array-element disclosures from `{"...": digest}`, decoys allowed; every disclosure referenced exactly once, no
  digest twice anywhere, no reserved name (`_sd`, `...`, `_sd_alg`), no disclosed name that is a plain claim of the same object, `_sd_alg` absent or `sha-256` (top level only), strict UTF-8; prototype-safe.
- **Minimum salt length `MIN_SALT_LENGTH` = 16 characters** (UniVault makes 22: 16 random bytes; RFC 9901 §9.3 asks for 128 bits).
- SD-JWT VC: `iss`, `nbf`, `exp`, `cnf`, `vct`, `vct#integrity`, `status` must not be disclosed selectively (`NEVER_DISCLOSED_CLAIMS`): `invalid_disclosure`.
- Duplicates (disclosure, digest, name, plain + disclosed) are `duplicate_disclosure`, everything else `invalid_disclosure`. The policy reads the processed claims: a disclosure counts for its top-level claim (a nested one inside a claim not asked for is `extra_claim`).
- `validateDisclosures()` now also refuses a digest twice in `_sd` (`DUPLICATE_DIGEST`): before, `verifySdJwt()` passed such a credential to `@sd-jwt/core`, which threw.

### Reason

A verifier must accept what the standard allows and refuse what it forbids; failing closed on valid nested credentials of other issuers would block interoperability, accepting malformed ones would weaken integrity.

### Consequences

- UniVault's own credentials are unchanged (flat). Credentials of other SD-JWT implementations verify (checked with `@meeco/sd-jwt`).
- A salt of 16 characters from a weak generator still passes (length is no entropy measure); Meeco's default salts are exactly 16 characters from `Math.random()`.

## Decision 060: A per-template status age limit, stricter than the platform, never looser

- **Date:** Fri 4 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (4 Dec 2026)
- **Requirements:** FR-VER-02, FR-REV-03
- **Related:** Decisions 040, 057; [templates.md](../verification/templates.md) §4.1, §4.3; [presentation-verification.md](../verification/presentation-verification.md) §3.4
- **Evidence:** `claims-validation/test/templates.test.ts` (`maxStatusAgeSeconds`), `backend/test/presentation-verification.test.ts` (status rules and evidence), `scripts/evidence/s3-status-demo.mjs`

### Context

Decision 057 set one platform-wide limit on how old a credential status may be (`STATUS_MAX_AGE_SECONDS`, 300 s). Uses differ: a bank opening an account (KYC) relies on the answer more than a shop checking an age, and may want a fresher status.

### Options

1. One platform limit only (as before).
2. A per-organisation setting in the database.
3. **A per-template limit in code**, only stricter than the platform.

### Decision

- Option 3. A template may have `maxStatusAgeSeconds` (claims-validation `templates.ts`): a whole number from 1 to `PLATFORM_STATUS_MAX_AGE_SECONDS` (300, the default of `STATUS_MAX_AGE_SECONDS`). `checkTemplate()` refuses anything else, so the backend does not start with such a template.
- The limit applied = `effectiveStatusMaxAge()` = the smaller of the platform's `STATUS_MAX_AGE_SECONDS` and the template's own. A template can never loosen the platform limit (also tested with a template that says 3600 s); a deployment that sets `STATUS_MAX_AGE_SECONDS` lower gets the lower limit.
- **Synthetic example:** `kyc-verification` v1 and v2 = 60 s. **No new version** (templates.md §4.1): a version records what is ASKED for, and the DCQL query is unchanged (a test compares it). The precedent is `age-verification`'s `expected: true` (2 Dec 2026). Both KYC versions get it because sessions keep their stored version.

### Reason

Templates are code and versioned (Decision 040), so a stricter rule is reviewed like any other change, and a verifier cannot weaken it by configuration. The only direction allowed is stricter, so the platform's guarantee holds for every template.

### Consequences

- The verifier portal shows a template's own limit on its card ("Must be no older than 60 seconds"); the limit applied is stored with each result (Decision 061).
- With UniVault's live lookup (seconds old at most) a 60 s limit always passes today. It matters when a status comes from a cache or a signed list.

## Decision 061: The status evidence is stored with every verification result; no soft-fail mode

- **Date:** Fri 4 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (4 Dec 2026)
- **Requirements:** FR-VER-02, FR-REV-03, NFR-08
- **Related:** Decisions 043, 057, 060; migration `0023_verification_status_evidence.sql`; [presentation-verification.md](../verification/presentation-verification.md) §3.4, §6; [verification-status.md](../security/verification-status.md)
- **Evidence:** `backend/test/verification-results.test.ts` (status evidence, migration 0023), `backend/test/presentation-verification.test.ts`, `verifier-portal/test/result.test.tsx`, `scripts/evidence/s3-status-demo.mjs`

### Context

The status freshness of Decision 057 was computed and thrown away: a stored result said `revocation_status: passed` but not when the status was checked, from where, how old it was or which limit was applied. A verifier asked later ("was this credential valid when you accepted it?") could not show it. Two rules were also loose: a `live` status passed whatever its `checkedAt`, and a status dated in the future was reported as `status_stale`.

### Decision

- `lookupStatus()` returns `{ status, source, checkedAt, statusUpdatedAt? }`; UniVault's live lookup sets `checkedAt` to the moment the read happened (`credentialStatus.lookupForVerification()`: one SELECT, nothing written, logged or published).
- **Rules (all fail closed; no setting softens them):** lookup error, timeout (`STATUS_LOOKUP_TIMEOUT_MS` 2 s) or no known status / source / time → `status_unavailable`; `checkedAt` more than 60 s ahead → `status_unavailable` (a clock problem, checked first); revoked / superseded / expired → their codes; no record → `credential_status_unknown`; valid but older than the limit → `status_stale`; **every source** is held to the age (a live status is seconds old). No new reason code.
- **Stored with every result** (migration 0023, written only by `recordResult()`): `status_result` (active | revoked | superseded | expired | unknown | unavailable | stale), `status_source`, `status_checked_at`, `status_age_seconds` (rounded up), `status_max_age_seconds` (the limit applied). CHECKs: complete or absent, stale ⇒ age > limit, active ⇒ age ≤ limit, and an accepted result needs `active` (`NOT VALID`: older results have no evidence). Returned ONLY by `GET /verifier/sessions/:id/result` (`status`), never by a list, the history, the events or a status.
- **Not stored:** the credential id (`jti`) and `statusUpdatedAt` (when the issuer last changed the status). Both are near-unique per credential and would let a verifier link two sessions of the same holder. `status_checked_at` is the verifier's own clock (seconds from `verified_at`), so it adds nothing a verifier did not already have.
- **No soft-fail mode:** `unknown` and `unavailable` are never treated as valid, and there is no setting that would.

### Reason

- **Accountability:** under the PDPA (Sri Lanka, No. 9 of 2022) and as a matter of verifier liability, a verifier that relies on a credential should be able to show what it relied on. "Status checked at 10:00:02 (live), limit 60 s" is that record. Results are append-only, so a later revocation never changes what was seen.
- **No soft-fail:** a soft-fail mode (accept when the status cannot be checked) turns every outage, timeout or blocked lookup into an acceptance of possibly revoked credentials, and an attacker who can delay the lookup chooses that outcome. Revocation that can be skipped is no revocation. Browsers' soft-fail OCSP is the standard example of why. The cost is availability: when the status source is down, verifications fail ("Try again later") instead of passing.

### Consequences

- The portal's result page shows "Status at the time of verification", "Status checked at <local time> (+05:30) (live)", the limit and, for a stale status, the age; the history's outcome step shows the status where its own data tell it (verified = active; a status failure = that status), without a new field in the history.
- A lookup error that used to leave the check `not_checked` (an answer that is no status) is now a failed check with `status_unavailable`: still rejected, now with a reason.
- Results recorded before migration 0023 show "No status details were recorded".

## Decision 062: Verification events: a minimised event model for analytics and audit

- **Date:** Fri 4 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (4 Dec 2026)
- **Requirements:** FR-VER-02, NFR-08; the Sprint 4 anomaly service (Isolation Forest)
- **Related:** Decisions 042, 043, 049, 051, 052, 061, 063, 064; migration `0024_verification_events.sql`; [docs/analytics/verification-events.md](../analytics/verification-events.md); [docs/security/verification-events.md](../security/verification-events.md)
- **Evidence:** `backend/test/verification-events.test.ts`, `backend/test/verification-events-unit.test.ts`, `wallet/test/wallet-header.test.ts`, [s3-verification-events-guide.md](evidence/s3-verification-events-guide.md)

### Context

Sprint 4 adds an anomaly detection service, which needs a dataset. What existed was built for the product, not for
analytics: session status history with one reason code per change, results with the first failure only, and nothing
at all for refused submissions (malformed, oversized, wrong media type, unknown or closed session, rate-limited) or
fetches beyond the limit of three. Those were log lines, and log lines are neither a stable schema nor reviewed for
personal data. There were no timings and no device or network signal.

### Decision

- **One append-only table, `verification_events`,** with 11 event types: `session_created`, `request_retrieved`,
  `request_fetch_limit_exceeded`, `response_received`, `verified`, `rejected`, `declined`, `expired`, `cancelled`,
  `submission_refused` (exactly one of `unknown_state`, `malformed`, `oversized`, `unsupported_content_type`,
  `rate_limited`, `session_closed`) and `result_viewed`.
- **An allow-list, not a deny-list:** the row holds only fixed codes, numbers (timings, fetch count, status age), ids
  of organisations, sessions and templates, the credential type (`urn:…`, only after the issuer signature was checked),
  the wallet's own platform and version header, and a network hint (Decision 063). `recordEvent()` is the one insert
  and builds the row field by field; every column has a CHECK. **Never:** claims, disclosures, `vp_token`, KB-JWT,
  nonce, `state`, handle, credential id, holder key or thumbprint, IP address, User-Agent, staff ids or free text. A
  deny-list test searches every stored row and a full export for known secret values and compares the columns with
  the allow-list.
- **Same transaction as the change:** an event of a state change is written in the transaction that makes the change
  (in the lifecycle module, the one place for transitions), so there is never a change without its event. Events with
  no change (refusals, over-limit fetches) are written in their own transaction after the answer is decided; a failure
  is a warning and never changes the answer. A rate-limited client causes one event per window, not one per request.
- **The wallet identifies itself minimally:** `UniVault-Wallet: <android|ios>/<x.y.z>` on the request_uri fetch and
  the response POST only. The backend never reads the User-Agent.
- **Retrieval:** `GET /verifier/events` (administrators, own organisation, no hints or hashes), `npm run
analytics:export` (CSV or JSON Lines, per-export pseudonyms unless `--keep-org-ids`, data dictionary sidecar),
  `npm run analytics:generate-synthetic` (labelled, deterministic, never in the table).

### Reason

- **Fit for the model:** refusals, bursts, timings and per-network counts are what distinguishes abuse from normal
  traffic; the first failure alone hides patterns such as "signature fine, status stale" across many sessions.
- **Minimisation (PDPA):** an allow-list fails safe. A new field needs a migration, a CHECK, the allow-list and a
  test change, so personal data cannot arrive by accident (as a log line or a JSON blob could).
- **Same transaction:** analytics and audit that can miss events are worse than none for an auditor; writing in the
  lifecycle module means no route can change a status without its event.
- **Synthetic data:** there is no real traffic before the demo; a labelled, deterministic generator lets Sprint 4 train
  and evaluate the model reproducibly, and is kept out of the table so it can never mix with real data.

### Consequences

- Every status change costs one more insert and a row lock on the organisation's chain head (Decision 064).
- An event's failure to write fails the state change it belongs to (a database problem would fail it anyway).
- A schema change of the event (a new field) is a new migration and `schema_version` 2.
- The wallet sends one extra header; the privacy text should mention the logging at its next version change.
- **The holder is told (6 Dec 2026):** the wallet's privacy details say what the verification service records about a
  check (times, outcome codes, platform and app version, a pseudonymous network hint that changes daily; never the
  holder's details) and for how long (180 days): `privacy-v4`, so every holder sees the privacy step once more.

## Decision 063: A pseudonymous network hint with a daily key instead of IP addresses

- **Date:** Fri 4 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (4 Dec 2026)
- **Requirements:** NFR-08
- **Related:** Decisions 050, 055, 062; [docs/security/verification-events.md](../security/verification-events.md) §2
- **Evidence:** `backend/test/verification-events-unit.test.ts` (prefixes, day keys, IPv4-mapped addresses, no key), `backend/test/verification-events.test.ts` (no address stored)

### Context

"Many sessions or refusals from one network" is a useful anomaly signal, but storing IP addresses of holders is
personal data with little benefit for the product, and an unkeyed hash of an IPv4 address (or /24) is reversed by
brute force in seconds.

### Decision

- `hint = HMAC-SHA256(dayKey, prefix)` truncated to 32 hex characters, where `prefix` is the IPv4 /24 or IPv6 /48 of the
  TCP peer (IPv4-mapped IPv6 counts as IPv4) and `dayKey = HMAC-SHA256(masterKey, "univault-network-hint|v1|<UTC date>")`.
- The master key is a key store data key (`network-hint`, Decision 050's mechanism), made by `keys:init`; never in
  `.env`, logs, answers, exports or git. No key → no hint; recording continues.
- The hint is in the table and in exports, never in `GET /verifier/events`.

### Reason

- **Prefix:** groups subscribers of a provider (carrier-grade NAT is common on Sri Lankan mobile networks), so a hint
  stands for a network, not a person, while still showing "one network drives many sessions".
- **Keyed:** cannot be recomputed from a guess without the key.
- **Daily key:** hints of different days are unrelated, so no long-term profile of a network (or a holder on it) can be
  built from the dataset; the anomaly service compares within a day, which is the time scale of the attacks it looks for.

### Consequences

- Cross-day features per network are impossible by design.
- Within a day, someone holding the master key can test whether a hint belongs to a suspected prefix (accepted; the
  key stays in the key store).
- Behind a reverse proxy, the proxy's address would be hashed until `trust proxy` is configured for it.
- Rotation of the master key is not built (old hints are not re-derivable anyway); it can reuse the data key rotation
  of Decision 055 if needed.
- **Reviewed 6 Dec 2026 (no change needed):** the day key is derived from the master key and the UTC date on every
  change of day (`createNetworkHinter()`, an HMAC-SHA256 derivation in the role of HKDF-Expand with the date as `info`);
  no daily key is stored. `verification-events-unit.test.ts` ("the same /24 on the same day: the same hint; another
  day or another network: another") and `verification-events.test.ts` ("the same network: the same hint within a day,
  another the next day") prove it.

## Decision 064: Verification events are append-only and hash-chained per organisation

- **Date:** Fri 4 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (4 Dec 2026)
- **Requirements:** FR-VER-02, NFR-08
- **Related:** Decisions 012, 054, 062; migration `0024_verification_events.sql`; [database-design.md](../database/database-design.md) §3.2
- **Evidence:** `backend/test/verification-events-unit.test.ts` (trigger, concurrent inserts, tampering, purge and checkpoint), `npm run analytics:verify-chain`

### Context

The events are an audit trail as well as a dataset. Other append-only tables (Decision 012) refuse UPDATE and DELETE
by trigger, but a trigger can be lifted, and the events also need deleting after a retention period.

### Decision

- **Append-only trigger** (UPDATE, DELETE, TRUNCATE refused), except DELETE inside `purge_verification_events(cutoff)`,
  which sets a transaction-local flag.
- **Hash chain per organisation** (`org:<id>`; `platform` for refusals that name no session): `event_hash = SHA-256(
canonical JSON ‖ prev_hash)`, `chain_seq` without gaps, `UNIQUE (chain_key, chain_seq)`. The chain head
  (`verification_event_chains`) is locked `FOR UPDATE` by every insert, so concurrent events are serialised per
  organisation (different organisations do not wait for each other).
- **Retention:** `VERIFICATION_EVENT_RETENTION_DAYS` (default 180), run by the existing purge scheduler (Decision 054).
  The purge deletes only a prefix of each chain and stores the last deleted hash as the chain's checkpoint, so what
  remains still verifies.
- **Verification:** `npm run analytics:verify-chain` recomputes every chain from its checkpoint and names the first
  broken event (sequence, `prev_hash`, `event_hash` or head).

### Reason

- **Per organisation, not global:** a global chain would serialise every verification on the platform on one row lock;
  per organisation keeps the lock local and matches who audits whom.
- **Checkpoint purge:** retention (PDPA) and verifiability are both needed; deleting a prefix and anchoring the rest at
  a checkpoint gives both without re-hashing.

### Consequences

- Partial edits, deletions and insertions are detected. A database superuser who rewrites a whole chain consistently is
  not detected: there is no external anchor yet (future work: publish chain heads daily outside the database, signed).
- Events cannot be corrected; a wrong event stays, and a correction would be a new event type.
- One row lock per organisation per event: fine for the expected traffic; a busy verifier would see contention first.

## Decision 065: Single createPresentation in crypto-core; holder key passed as a signer

- **Date:** Sun 6 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (6 Dec 2026)
- **Requirements:** FR-WAL-06, FR-VER-02, NFR-01, NFR-08
- **Related:** Decisions 006, 007, 027, 043, 044, 047, 048, 049, 059; [crypto-core README](../../crypto-core/README.md) "createPresentation(input)"; [token-binding.md](../security/token-binding.md) §7; [holder-keys.md](../security/holder-keys.md) §12
- **Evidence:** `crypto-core/test/presentation.test.ts` (rules, every error code, KB-JWT exactly, property tests), `backend/test/create-presentation-property.test.ts` (random credentials and subsets against `verifyPresentation()`), `backend/test/presentation-interop.test.ts` section D (`@meeco/sd-jwt` both ways), `wallet/test/share-signer.test.ts`, `npm run evidence:create-presentation`, `npm run evidence:benchmark-create`

### Context

A presentation was assembled in two steps (`createPresentation(sdJwt, names)` for the disclosures, then
`createKeyBindingJwt()` for the KB-JWT) by four callers: the wallet's `share.ts`, the backend's test helpers (three of
them), and the evidence scripts (`s3-present`, `s3-decode-presentation`, `s3-engine-fixtures`). Each glued the two
steps together itself, so each could get `sd_hash`, `aud`, `iat` or the disclosure order subtly wrong in its own way,
and nothing checked that the KB-JWT's key was the credential's. The selection knew top-level claim names only. Jira
asks for one function `createPresentation(sdJwt, selectedDisclosures, holderKey, nonce, audience)`.

### Decision

- **One function** in crypto-core's universal entry, `createPresentation({ sdJwt, select, signer, nonce, audience,
issuedAt? })` (`src/common/presentation.ts`), returns the whole SD-JWT+KB. `createKeyBindingJwt()` and the old
  two-argument `createPresentation()` are removed: nothing else in the code base builds a presentation or a KB-JWT.
  `createPresentationWithDetails()` also returns the disclosures and the parents added.
- **`holderKey` is a signer** `{ alg: 'ES256', publicJwk, sign(data) }`, never a private key. The wallet passes
  `keys.ts` `keyBindingSigner(kid, proof)`, whose `sign` is `signKeyBinding()` (Decision 048: the AuthProof of this
  share is checked for every signature). Tests and scripts use `signerFromPrivateJwkForTesting()` from the Node.js entry,
  which the wallet cannot bundle.
- **Rules:** disclosures checked with `processDisclosures()` (each referenced by exactly one digest, SHA-256 only);
  selection by claim paths (`a.b`, `a[1]`) or exact disclosures; unknown → error, duplicates removed, parents of nested
  and array claims added and reported, nothing else; original encoding and order kept; `cnf.jwk` = the signer's key by
  RFC 7638 thumbprint; ES256 only; nonce and audience 1–512 characters; KB-JWT header and payload exactly as RFC 9901
  §4.3 (`{ typ, alg }`, `{ iat, aud, nonce, sd_hash }`). Typed errors (`CreatePresentationError`, 13 fixed codes, fixed
  messages). Every check runs before the signer is called.
- **Attacks stay hand-made:** negative tests that need what a wallet would never send (another key than `cnf`, `sd_hash`
  over other text, a foreign or doubled disclosure) forge it explicitly (`forgeKeyBindingJwt()` in
  `backend/test/presentations.ts` and `s3-engine-fixtures.mjs`, the negative matrix's own builder).

### Reason

- **One implementation, one set of tests:** the wallet, the backend's tests and the evidence produce byte-identical
  formats, and a property test over random credentials and subsets shows the builder and the verifier agree.
- **Signer, not key:** a raw key parameter would force the wallet to read its private key out of the secure store
  for each share, defeating Decision 027 (keys never leave `keys.ts`) and Decision 048 (no KB-JWT without a fresh
  authorisation). A callback costs nothing and keeps hardware-backed keys possible later.
- **Input object instead of five positions:** `nonce` and `audience` are both strings; named members cannot be
  swapped by mistake. Claim paths are what the consent screen knows; exact disclosures are the Jira form.
- **Check before signing:** a refused share never spends the holder's AuthProof, and a mismatch is found before the
  verifier would reject it.

### Consequences

- The wallet's share flow is unchanged in behaviour (consent, claim sets, AuthProof, outcomes, history); it now reads
  the credential key's public JWK from the key index before signing (`getPublicJwk()`).
- `createPresentation()` is async (the signer may be). Callers that needed only the disclosures cut the KB-JWT off.
- Nested and array claim paths are supported although today's schemas are flat (future schemas can use them at once).
- The phone benchmark's `kb-jwt-create` now times `createPresentation()` end to end; `presentation` times it with a
  signer that does no ECDSA (the selection alone).

## Decision 066: Cryptographic presentation verification lives in crypto-core; platform checks stay in the backend

- **Date:** Sun 6 Dec 2026
- **Sprint:** S3
- **Status:** Accepted (6 Dec 2026)
- **Requirements:** FR-VER-02, FR-VER-03, NFR-01, NFR-08
- **Related:** Decisions 030, 043, 044, 053, 056, 057, 058, 059, 061, 065; [presentation-verification.md](../verification/presentation-verification.md) §0.1; [crypto-core README](../../crypto-core/README.md) "Verifying presentations"
- **Evidence:** `crypto-core/test/presentation-verifier.test.ts` (every check, the resolver, options, round-trip property 200 runs, tamper fuzz 1 000 mutants, seed 20261206), `backend/test/presentation-layering.test.ts`, `backend/test/presentation-interop.test.ts` section E, every existing backend verification suite unedited, `npm run evidence:attacks` (same table before and after), `npm run evidence:verify-presentation`

### Context

The backend's `verifyPresentation()` (`presentation-verification.ts`) did everything: the vp_token, the issuer's signature,
the disclosures, the key-binding JWT, the issuer and key lookups, the status, the template's policy and the time limit. Its
cryptographic part could not be used without the backend's database types: not by the wallet (which may want to check a
presentation it is about to send, or a verifier app later), not by scripts, not by a second verifier. The checks themselves
already lived in crypto-core (`verifySdJwt`, `processDisclosures`, `verifyKeyBinding`); their assembly, sub-checks and
reason codes did not.

### Decision

- **crypto-core `verifyPresentation({ presentation, resolveIssuerKey, expectedNonce, expectedAudience, now?, options? })`**
  (`src/common/presentation-verifier.ts`, universal; `/node` the same with OpenSSL, as `verifySdJwt()`): the checks that need
  no platform (A): per-presentation limits and parsing, `issuer_signature` (alg allow-list, `crit`, the key the caller's
  resolver gives, unknown issuer / key, revoked, alg and key type, validity window, the signature), `credential_integrity`
  (typ, RFC 9901 disclosure processing, envelope claims, `vct`, `iat` / `nbf` / `exp`) and `holder_binding` (the KB-JWT,
  `cnf.jwk`, `sd_hash`, `aud`, `nonce`, freshness). The same sub-checks and reason codes as before, the same sequence and
  fail-closed rules; `valid` only when all three passed; `disclosedClaims`, `vct`, `issuer`, `statusReference` only for a
  trusted credential (signature AND integrity). It never throws for a presentation; a caller's mistake throws
  `PresentationError`.
- **The resolver is the caller's trust:** `(iss, kid, alg) →` the key with optional `validFrom`, `validUntil`, `revoked`;
  `UNKNOWN_ISSUER` (unknown_issuer) or null (unknown_issuer_key). crypto-core enforces windows and revocation when given.
- **The backend's function is renamed `verifyPresentationForSession(vpToken, context, deps, timeoutMs?)`** (B): the vp_token
  envelope and its limits, the 5 s time limit (the former `verifyPresentationWithin()` is folded into it), the issuer named
  by `iss` (`issuers` view) and the resolver (`findIssuerKey`, `retired_at` → `validUntil`, `compromised_at` → `revoked`), the
  expected nonce from the stored hash, the status and its freshness, the policy on crypto-core's `vct` and `disclosedClaims`,
  `computeOutcome()`; storage is unchanged. No two functions share the name `verifyPresentation`. Earlier entries of this
  log and of sprint-3.md that say `verifyPresentation()` for the backend mean today's `verifyPresentationForSession()`.

### Reason

- **One checker of presentations**, as one builder (Decision 065) and one SD-JWT verifier (Decision 030): the wallet bundles
  the same code the backend runs, and a test of the cryptography needs no database.
- **The trust stays with the platform:** which organisations issue, which keys are active, retired or compromised is data
  only the backend has; a resolver keeps crypto-core free of it while the rule (window + skew, revoked first) is in one place.
- **No behaviour change was allowed:** every expectation of the backend's suites (negative matrix, limits, status, interop,
  wallet-verifier integration, conformance) stayed as it was, and the attack demo printed the same table.

### Consequences

- The backend reads `iss` and `jti` from the UNVERIFIED payload itself (crypto-core's `readUnverifiedPresentation()`), as
  before: the status is asked for even when the signature fails. crypto-core's `statusReference` is the `status` claim, for
  other callers.
- A failure of the backend's issuer lookup still fails `issuer_signature` with `internal_error` (the backend sets it; crypto-core
  is not told).
- The universal verifier is now in the wallet's bundle (it is code the wallet already had, assembled); the dev-only libraries
  are not.
- `@meeco/sd-jwt` disagrees with crypto-core on one sample of section E: a KB-JWT 10 minutes old is accepted by Meeco, whose default
  KB-JWT `iat` window is ±600 s (`DEFAULT_KB_IAT_SKEW_SECONDS`, configurable), against UniVault's 300 s; at 11 minutes both refuse.
  A difference of policy, not of cryptography. Recorded as is (verification-test-matrix.md §4).

## Decision 067: NFR-07 is measured per phase; system time separated from human time

- **Date:** Tue 8 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (8 Dec 2026)
- **Requirements:** NFR-07, NFR-01
- **Related:** Decisions 023, 042, 048, 049, 062–064; [nfr-07-measurement-plan.md](../testing/performance/nfr-07-measurement-plan.md); [verification-events.md](../analytics/verification-events.md); [mobile-crypto-performance.md](../testing/mobile-crypto-performance.md)
- **Evidence:** `backend/test/verification-events.test.ts` (Server-Timing, the two timings per event), `backend/test/verification-events-unit.test.ts` (schema version 2, the hash of version 1 rows unchanged, CHECKs), `wallet/test/perf-log.test.tsx`, `verifier-portal/test/perf-log.test.ts`, `verifier-portal/test/verify.test.tsx` (display timing), `scripts/perf/nfr07.test.mjs`, `npm run perf:e2e`, `npm run perf:report`, [nfr-07-performance-report.md](../testing/performance/nfr-07-performance-report.md)

### Context

NFR-07 asks for a verification that completes "in a few seconds" (wording in the mid-point report (verify)). Until now only parts
were timed: the crypto operations (phone benchmark), the engine alone (`evidence:benchmark`, no database, no HTTP) and three
server timings in the verification events (fetch after create, response after fetch, verification duration). Nothing measured the
wallet's own steps, the endpoints' whole work or how long the verifier waits for the result, and a single "end to end" figure
would mix in how long the holder reads and confirms, which UniVault does not control.

### Options considered

1. **One stopwatch, scan to result** (by hand or video): simple, but mixes human time with system time and cannot say where time goes.
2. **Per-phase instrumentation, system time judged, human time reported** (chosen).
3. **Full tracing (OpenTelemetry) across wallet, backend and portal:** precise linking of the phases per session, but a new
   dependency, a collector and identifiers that travel between parties, against the minimisation of Decision 062.

### Decision

- **Six phases:** P1 scan → review ready, P2 authorisation (human), P3 createPresentation, P4 POST → `univault_outcome` (all on the
  phone's clock), P5 the response endpoint's work (server), P6 server `completed_at` → result drawn in the portal (server clock via
  the measured offset; contains up to one 2 s poll). **System time = P1 + P3 + P4** per run; holder-visible time (with reading and P2)
  is reported only; **verifier-visible = P5 + P6**.
- **Operational target** on LAN Wi-Fi with the Expo Go development build and the backend on the development PC: system time
  **median ≤ 3 s and p95 ≤ 5 s**; verifier-visible **median ≤ 3 s**. "A few seconds" read as 3–5 s, between the usual ~1 s and ~10 s
  usability limits (verify the source).
- **Wallet:** a dev-only performance log (Diagnostics; off by default; inline `__DEV__` gates; memory while measuring). An entry has
  ONLY a random run id, the time, template id and version, credential type, outcome, P1–P4 and the reading time, cold / warm (the
  first verification since JavaScript started), app version and platform; never claims, claim names, verifier names or addresses,
  tokens, nonce, state or ids. At most 200 entries in AsyncStorage (`univault.perfLogEnabled`, `univault.perfLog`): a **documented
  exception of the storage rule (Decision 023)**, acceptable because they are non-secret figures, dev builds only, validated on read
  (`parsePerfLog()`) and removed by a wallet reset. Export = the share sheet; Clear deletes.
- **Backend:** `handling_ms` and `request_object_ms` in `verification_events` (migration 0025, nullable, ≥ 0, only in rows of
  **event schema version 2**). The hash covers them only from version 2 on, so chains written before the migration still verify
  without rewriting a row. A `Server-Timing` header (`request;dur=` / `handling;dur=`, durations only, successful answers only) on
  the two wallet endpoints, behind `VERIFICATION_SERVER_TIMING`: on by default outside production, **off in production** unless set.
- **Portal:** a dev-only display log (memory, console, a quiet "Copy timings" button): reference, final state, completed_at,
  displayed_at, P6 and the offset; never claims or reasons. Recorded only when the live screen saw the change to a final state.
- **Automated:** `npm run perf:e2e` (the programmatic wallet over real HTTP against a running backend; synthetic credentials; warm-up
  excluded; rate limits respected by pacing outside the measured spans) and `npm run perf:report` (statistics, PASS / FAIL,
  committed Markdown report, git-ignored HTML charts). Raw results only in `perf-results/` (git-ignored).

### Reason

- Separating system time from human time makes the requirement testable and fair: the target judges what UniVault controls.
- Phases show where time goes (e.g. polling dominates the verifier's wait), which a single figure hides.
- Durations without identifiers keep the measurement inside the minimisation rules of Decisions 062 and 023: nothing in a timing
  links a holder, a credential or a session to anything new.
- **Server-Timing off in production:** the answer to a wallet must not tell how far a presentation got (Decision 049: outcome only,
  never why); a failed check returns earlier, so the duration would be a side channel for whoever answers.

### Consequences

- Event schema version 2: the analytics export gains the two columns (`handling_ms`, `request_object_ms`; null in version 1 rows and
  in synthetic data). A further field again needs a migration, the allow-list and a schema version.
- P5 and P6 are not linked per session in the report (the median P5 is added to each P6); P5 is small against P6.
- The phone figures are pessimistic (development bundle, Expo Go) and LAN-only; a release build against the cloud host is Sprint 4/5
  work. The automated benchmark measures the server and the protocol, not a phone.
- AsyncStorage now holds two dev-only keys besides preferences; `test/preferences.test.tsx` lists them with their allowed values.

## Decision 068: A stateless Python anomaly scorer; the backend computes the features

- **Date:** Wed 9 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (9 Dec 2026)
- **Requirements:** FR-VER-04, NFR-01
- **Related:** Decisions 002, 062–064, 069, 070; [ai-service-design.md](../ai/ai-service-design.md); [AI service contract](../api/ai-service/README.md); [verification-events.md](../analytics/verification-events.md)
- **Evidence:** `ai-service/tests/` (pytest, coverage ≥ 90 %), `ai-service/tests/test_contract_parity.py`, `backend/test/ai-service-contract.test.ts`, [s4-ai-service-guide.md](evidence/s4-ai-service-guide.md)

### Context

FR-VER-04 asks for every verification event to be analysed for anomalous behaviour. The events dataset (Decision 062) and its
synthetic generator exist; an Isolation Forest is planned in Python (scikit-learn). Something has to turn an event into a feature
vector, and something has to score it. The events table lives in the backend's database, under the backend's privacy rules
(allow-list, hash chain, pseudonymised exports).

### Options considered

1. **The Python service reads the database** and builds its own features: one less hop, but a second owner of the events table, a
   database credential and driver in Python, and the minimisation rules enforced twice.
2. **Score inside Node** (e.g. a JavaScript Isolation Forest or an exported model): one process, but the training stack (scikit-learn)
   and the serving code would differ, and the FYP plan names a Python service.
3. **A stateless Python scorer; the backend computes the features and sends them** (chosen).

### Decision

- The AI service is **stateless**: no database, no files, no cache, no outbound calls. It validates a feature vector and returns
  `{ score, is_anomaly, threshold, model_version, reasons, request_id, contract_version }`.
- **The backend computes every feature**: the event's own fields and windowed counts over `verification_events` (SQL, index
  `(org_id, occurred_at)`), in the integration task. Training computes the same windows over exports or the synthetic CSV.
- **One contract, JSON Schema 2020-12 as the source of truth** (`docs/api/ai-service/*.schema.json`, `contract_version` "1.0" in
  every request and response; additive = minor, breaking = major). The service's pydantic models (strict, `extra="forbid"`) mirror
  it; both sides test the same example files.
- Feature names and ranges follow the dataset columns. Left out of 1.0: identifiers and the network hint (Decision 070),
  `wallet_version` (version drift is not an anomaly), the NFR-07 timings (null in the training data) and `org_age_days` /
  `org_verified` (computable live but absent from the training data: training / serving skew).
- **`baseline-0`**: transparent weighted rules on the same features, deterministic, documented as a placeholder; the trained model
  replaces it behind the same contract with its own `model_version`.
- Stack: Python ≥ 3.12 (3.13 on the development PC), Flask 3.1, pydantic 2, waitress, pinned exactly; ruff, mypy (strict), pytest.

### Reason

- One owner of the data: the backend already enforces what may be in an event; the service never sees more than the contract.
- A stateless service is easy to test (pure function of the request), restart and replace; the model swap changes no interface.
- The same feature definitions serve training and production, so the model is evaluated on what it will see.
- A versioned, schema-first contract lets the two languages evolve separately and fail tests when they drift.

### Consequences

- The backend carries the feature SQL and its cost (a few indexed counts per verification) in the integration task.
- A feature the model needs must be added to the contract (minor version) and computed by the backend first.
- The context features need history: a new organisation looks normal until it has traffic.

## Decision 069: Anomaly scores are advisory and fail open visibly

- **Date:** Wed 9 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (9 Dec 2026)
- **Requirements:** FR-VER-04, NFR-07
- **Related:** Decisions 043, 049, 053, 061, 066, 068; [ai-service-design.md §6](../ai/ai-service-design.md); [presentation-verification.md](../verification/presentation-verification.md)
- **Evidence:** contract README §3.2; the integration task's tests (later)

### Context

A verification's outcome comes from cryptographic and policy checks (`verifyPresentationForSession()`, Decisions 043, 066) and must
not depend on a statistical model with false positives. The AI service is a separate process that can be down, slow or wrong.

### Options considered

1. **Block or reject on an anomaly:** an attacker cannot pass with an anomalous pattern, but a false positive rejects a legitimate
   holder with a valid credential, and a model would become part of the trust decision.
2. **Fail closed when the service is unavailable:** strongest monitoring, but the AI service becomes a single point of failure for
   every verification (and a denial-of-service target).
3. **Advisory, fail open, recorded** (chosen).

### Decision

- **An anomaly never overrides a cryptographic outcome and never auto-rejects a valid presentation.** `is_anomaly` flags the result
  for the verifier's review (wired in the integration task). A rejected presentation stays rejected whatever the score.
- **Fail open, visibly:** if the service is down, refuses, errors or answers after the backend's timeout (about **300 ms**, integration
  task), the verification completes on the cryptographic result and records `anomaly_check = unavailable`, so "not checked" is never
  shown as "checked and normal".
- The holder is never told about a score (Decision 049: outcome only).

### Reason

- Cryptography decides validity; the model adds a human-reviewed signal. False positives cost a review, not a refused holder.
- Verification availability does not depend on the AI service; the 300 ms budget keeps NFR-07's system time within target.
- Recording `unavailable` keeps the monitoring honest and auditable.

### Consequences

- An attacker who can take the AI service down avoids flags (not verification): `unavailable` rates must be visible to operators.
- The verifier portal needs a review flag and wording (integration task).

## Decision 070: AI service on localhost with a shared service token; codes, counts and times only

- **Date:** Wed 9 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (9 Dec 2026)
- **Requirements:** FR-VER-04, NFR-01 (PDPA)
- **Related:** Decisions 014, 062, 063, 068; [docs/security/ai-service.md](../security/ai-service.md); [AI service contract](../api/ai-service/README.md)
- **Evidence:** `ai-service/tests/test_score_api.py` (401, constant-time compare, 413, 415, 404, 405, no CORS), `ai-service/tests/test_config.py` (token required, loopback only), `ai-service/tests/test_logging.py` (no payload values), `backend/test/check-secrets.test.ts` (`ai-service/.env`)

### Context

The service is called only by the backend on the same host. It must not be reachable from the network or from a browser, must not
become a place where personal data appears, and must not leak through its logs or errors.

### Options considered

1. **No authentication, loopback only:** simple, but any local process (or a misconfigured `0.0.0.0` bind) can call it.
2. **Mutual TLS or signed JWTs:** strong, but PKI or key management for a loopback hop.
3. **Loopback bind + shared token + strict input** (chosen).

### Decision

- **Bind 127.0.0.1 only:** the config refuses any non-loopback `AI_SERVICE_HOST`; the documented `waitress-serve` command always
  passes `--host 127.0.0.1` (its default is 0.0.0.0).
- **Shared token** in `X-UniVault-Service-Token`, from `AI_SERVICE_TOKEN` (32–256 printable characters; the same value in
  `ai-service/.env` and `backend/.env`, both git-ignored; `check:secrets` refuses them), compared with `hmac.compare_digest`, checked
  before anything else; missing or wrong → 401. The service **refuses to start without a valid token** (tests excepted). `GET /health`
  needs none (versions only).
- **Input limits:** 16 KB body (413), `application/json` only (415), strict validation with unknown fields refused (400); **no CORS**
  (`OPTIONS` is 405).
- **Privacy:** features are codes, counts and times only: never claims, claim names, names, ids, nonces, state, handles, network
  hints, IP addresses, User-Agents, tokens or free text. **Request payloads are never logged**; log lines hold the request id, method,
  route template, status and duration; errors hold field paths and fixed messages; unexpected errors log their class name only.

### Reason

- Defence in depth: the bind stops the network, the token stops other local processes and browsers, the limits stop resource abuse.
- A shared token is adequate on one host and needs no PKI; mTLS is the documented upgrade when the service moves to another host.
- Minimisation across the boundary keeps the service out of PDPA scope for personal data and makes its logs safe to share.

### Consequences

- The token must be provisioned and rotated in two `.env` files together.
- A split deployment needs TLS, a per-environment token and a new decision on mTLS.
- A future feature must pass the same "codes, counts and times" test; `backend/test/ai-service-contract.test.ts` fails on fields named
  like identifiers.

## Decision 071: Credential activity counts from a keyed daily hash, purged after 24 hours

- **Date:** Wed 9 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (9 Dec 2026)
- **Requirements:** FR-VER-04, NFR-01 (PDPA)
- **Related:** Decisions 062–064, 068, 070; [credential-activity.md](../security/credential-activity.md); [dataset-v1.md](../ai/dataset-v1.md); migration 0026
- **Evidence:** `backend/test/credential-activity.test.ts`; `backend/test/ai-service-contract.test.ts`; contract 1.1 examples

### Context

A stolen or shared credential shows up as the same credential presented at several verifiers within a short time. Detecting that needs
a per-credential count, but verification events must never hold a credential id (Decision 062): a stable id in an analytics table would
let anyone with the table link one holder's verifications across organisations, which is exactly the tracking SD-JWT selective
disclosure tries to prevent.

### Options considered

1. **Store the credential id (or a plain hash) in `verification_events`:** simple counts, but a permanent linking key in an append-only,
   exported table.
2. **No credential feature:** no linking at all, but the `credential_multi_verifier` pattern (Jira) is invisible to the model.
3. **A separate, short-lived table of keyed hashes; only the counts are kept** (chosen).

### Decision

- New table `credential_activity (activity_hash, org_id, occurred_at)`, written only by `createCredentialActivity().record()` in the
  transaction that ends a verification, and only for an **identified** presentation (issuer signature and credential integrity passed:
  the `jti` is then the issuer's own).
- `activity_hash` = HMAC-SHA-256 over `<issuerId>|<jti>` with a **daily key**: HKDF-SHA-256 of the key store data key
  `credential-activity` (made by `keys:init`), info `univault-credential-activity|v1|<UTC date>`. A hash cannot be recomputed without the
  key store and two days' hashes of one credential differ. The lookup uses today's and yesterday's key so a window crossing 00:00 UTC
  stays continuous.
- **Purge after 24 h:** lazily before every insert, at start-up and with the existing purge scheduler (Decision 054).
- At the verification the backend computes `credential_verifications_1h` (presentations of that credential in `(t − 1 h, t]`,
  **this one included**, any verifier) and `credential_distinct_verifiers_1h` (distinct organisations among them, this one included) and
  stores **only the two numbers** in the event (schema version 3). Not identified, or any error → both null (fail open, savepoint).
- Rows of `credential_activity` are never exported, never returned by an API and never copied into an event. The counts are left out of
  `GET /verifier/events`: the distinct-verifier count tells a verifier that the holder was seen elsewhere.

### Reason

- The model gets the signal it needs while the database never holds a linking key for longer than a day, and never in a table that is
  exported or chained.
- Keyed, per-day hashes limit what a database dump reveals: links within one day, only with the key store.

### Consequences

- One more data key to back up and rotate; losing it only resets the counts.
- Counts are approximate across key changes (a rotated key restarts the window).
- A DPIA note (credential-activity.md) records the residual risk: an insider with database and key store access can link one credential's
  verifications of the last 24 hours.

## Decision 072: An unrecognised client is defined by the release list, never by device identity

- **Date:** Wed 9 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (9 Dec 2026)
- **Requirements:** FR-VER-04, NFR-01 (PDPA)
- **Related:** Decisions 062, 063, 070, 071; `backend/config/wallet-releases.json`; [verification-events.md](../analytics/verification-events.md)
- **Evidence:** `backend/test/credential-activity.test.ts` (device recognition cases), `ai-service/tests/test_baseline.py`

### Context

Scripted or modified clients (no wallet header, a made-up platform, a version that was never released) are a useful anomaly signal
(`unrecognised_device`, Jira). The obvious alternative, a device fingerprint or installation id, would identify the holder's phone
across verifiers.

### Decision

- `device_unrecognised` = the wallet header is missing **or** its platform is unknown **or** its version is not in
  `backend/config/wallet-releases.json` (released versions per platform; `current` must be one of them). Computed by `recordEvent()`
  from the parsed header, stored in the event (schema version 3); null for events without a wallet contact. A CHECK keeps it consistent
  with `device_platform`.
- The context feature `org_unrecognised_device_1h` (events with `device_unrecognised` at the organisation in the last hour, this one
  included) is part of contract 1.1.
- **No device-level identity** (fingerprint, installation id, key thumbprint, User-Agent) is used or stored: it would be tracking.

### Reason

- A release list answers "is this a wallet we shipped?" without telling anyone which phone it is.

### Consequences

- Every wallet release must be added to the list before it reaches holders, or its users look unrecognised (advisory only, Decision 069).
- A modified client that copies a released header is not detected by this feature (other features still apply).

## Decision 073: The Python pipeline is the single source of synthetic data

- **Date:** Wed 9 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (9 Dec 2026)
- **Requirements:** FR-VER-04
- **Related:** Decisions 062, 068, 071, 072, 074; [dataset-v1.md](../ai/dataset-v1.md)
- **Evidence:** `ai-service/tests/test_pipeline_*.py`; `ai-service/data/dataset-v1/manifest.json`

### Context

`backend/src/analytics/synthetic.ts` (Sprint 3) generates labelled synthetic events in the export's columns. The model is trained in
Python, needs contract 1.1 context features computed point in time, new scenarios (`credential_multi_verifier`, `repeated_failures`,
`unrecognised_device`) and reproducible, validated dataset versions.

### Options considered

1. **Extend the Node generator** and compute features in Python: two codebases describe one dataset.
2. **Generate in Python, keep Node for nothing** (chosen); the Node generator stays working but is marked superseded.

### Decision

- `ai-service/pipeline/` (`python -m pipeline.run`) is THE source of synthetic events and of the dataset: real export → point-in-time
  context features → synthetic traffic and anomaly episodes → combine (privacy) → validate → split → save, every parameter in
  `pipeline/config/dataset-v1.yaml`, deterministic (numpy PCG64 with the config's seed), recorded in a manifest (seed, config SHA-256,
  source commit, SHA-256 of every file).
- The pipeline reads only the export file, never the database. `analytics:generate-synthetic` keeps working for old scripts; its file
  header says it is superseded.

### Reason

- One generator, in the language of the model; the dataset can be rebuilt byte for byte and checked by its hashes.

### Consequences

- Python dependencies for the pipeline (pandas, numpy, pyyaml; `requirements-pipeline.txt`), never imported by the service.
- The Node generator will be removed once nothing uses it.

## Decision 074: Episode-based, time-aware dataset splits

- **Date:** Wed 9 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (9 Dec 2026)
- **Requirements:** FR-VER-04
- **Related:** Decision 073; [dataset-v1.md §7](../ai/dataset-v1.md)
- **Evidence:** `ai-service/tests/test_pipeline_split.py`, `ai-service/tests/test_pipeline_validate.py`

### Context

Rows of one anomaly episode (or one session) are strongly correlated, and context features read the past. A random row split leaks:
the model sees half an episode in training and is "tested" on its other half, and features of test rows are computed from training rows
of the same minutes.

### Decision

- The unit of assignment is a whole **episode** (anomalies) or a whole **session** (normal traffic); a unit goes to the split whose time
  segment holds its first row. Segments are in time order: train, then validation, then test (synthetic: by the period's days; real: by
  the export's own span; shares 0.6 / 0.2 / 0.2).
- **Train holds normal rows only** by default (Isolation Forest is fitted on normal behaviour); `train_contamination` places that share of
  each scenario's episodes in the train period instead. Validation and test each contain every required scenario (validation fails the
  run otherwise).

### Reason

- Evaluation measures detection of unseen incidents in a later period, the situation the model will meet.

### Consequences

- Splits are not exactly 60 / 20 / 20 by rows; the manifest reports the counts.
- Weekday mix differs between periods (a test period can be mostly a weekend); acceptable for v1, noted in the datasheet.

## Decision 075: Contract 1.2: the organisation's distinct credentials and seconds since its last session

- **Date:** Sat 12 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (12 Dec 2026)
- **Requirements:** FR-VER-04
- **Related:** Decisions 062, 068, 071; [features-v1.md](../ai/features-v1.md), [credential-activity.md §2.1](../security/credential-activity.md),
  [contract README §6](../api/ai-service/README.md)
- **Evidence:** `backend/test/org-context-counts.test.ts`, `backend/test/ai-service-contract.test.ts`, `ai-service/tests/test_score_api.py`,
  `ai-service/tests/test_pipeline_features_v2.py`

### Context

Two of the seven planned anomaly features could not be computed from contract 1.1: "distinct holders" and "time since the last
session". Neither can be derived from the other fields. The backend holds no holder identity at verification time, and the events must
never hold one (Decision 062).

### Options

1. Holder identity (a holder key thumbprint or an id number) in the event. Rejected: a permanent linking key across verifiers, which is
   tracking.
2. Distinct `network_hint` values as a proxy for holders. Rejected: that counts networks, and the count is already a feature.
3. **The count of distinct `credential_activity` hashes of the organisation in the last hour, plus the seconds since its previous
   session.**

### Decision

- **Contract 1.2** adds `context.org_distinct_credentials_1h` (integer 0–1 000 000, never null) and
  `context.org_seconds_since_last_session` (integer 0–315 360 000; null for the organisation's first session ever).
- The fields are required in 1.2 and refused in 1.0 and 1.1. The service accepts all three versions.
- **Migration 0027** stores both in `verification_events` (event schema version 4) with CHECK `verification_events_org_context`, and
  adds the index `credential_activity_org_time`.
- `orgContextOf()` computes both in `recordEvent()`'s transaction, after the chain head is locked (so one organisation's events are
  counted in their order of writing). No caller passes them in.
- Only the COUNT leaves `credential_activity`; the hashes never do.
- **Pipeline:** dataset v2 (`dataset-v2.yaml`, the same seed) recomputes the seconds for every row. For synthetic rows it computes the
  distinct count from the hidden credential id; real rows keep the stored count. Real rows from before schema 4 are validated as 1.1.

### Reason

- A burst of sessions shows in both: seconds apart, many credentials. The other scenarios that present many credentials raise the
  count.
- The count describes the verifier, not a holder. The keyed day hash and the 24 h purge (Decision 071) keep the linkage within one
  day.

### Consequences

- The count is an **approximation of distinct holders**: it counts credentials, and day keys split a credential at 00:00 UTC.
  Documented in [features-v1.md §6](../ai/features-v1.md).
- The backend integration must send 1.2 requests once it calls the service. Older requests keep working: their missing fields are
  "missing" in the features.
- Dataset v1 is unchanged; dataset v2 is new.

## Decision 076: Feature set v1 with one shared transformer, JSON params and numpy in the service

- **Date:** Sat 12 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (12 Dec 2026)
- **Requirements:** FR-VER-04
- **Related:** Decisions 068, 073, 074, 075; [features-v1.md](../ai/features-v1.md)
- **Evidence:** `ai-service/tests/test_features_transformer.py`, `test_features_serving.py`, `test_features_build.py`,
  `ai-service/data/features-v1/`

### Context

The Isolation Forest needs numeric, bounded, comparable features, and training and serving must compute them identically. Until now
`/score` read raw request fields only (`baseline-0`), and `numpy` was allowed in `pipeline/` only.

### Options

1. Transform in the pipeline (pandas) and again in the service (hand-written). Rejected: two implementations drift.
2. A scikit-learn `Pipeline` saved with pickle or joblib. Rejected: unpickling runs code, and the file cannot be reviewed.
3. **One `FeatureTransformer` in `ai-service/features/`, used by `features.build` AND by `/score`, with params saved as versioned
   JSON.**

### Decision

- **Feature set v1:** 24 float64 features in a fixed order (`features/registry.py`). Each entry has its name, description, sources,
  formula, dtype, missing policy, transform and scenarios.
- **The transforms:**
  - log1p with caps learned on train (99.5th percentile, an observed value, at least 1);
  - a fixed 86 400 s cap for the seconds, with `is_first_session` for a null;
  - a sin / cos hour and `is_working_hours` (08–18);
  - the Laplace failure ratio (f + 1) / (s + 2);
  - a one-hot credential family, with categories learned on train (unseen → `cred_other`);
  - median imputation with `_missing` flags only where a value can be missing.
- **Fit on train only.** Validation and test use the same params.
- **Params:** JSON with a kind, the feature set and contract versions, what they were fitted on, the names, the settings, the medians,
  the caps and the categories. `from_json()` validates everything. Never pickle.
- **Serving:** `serving.raw_row()` maps a request of any supported version to the dataset's columns. A field the version lacks is
  `ABSENT`, which counts as missing (never as a real null). The service loads the params from `AI_SERVICE_FEATURE_PARAMS` (default
  `data/features-v1/transformer-params.json` if present) and passes the vector to `Scorer.score(request, features)`.
- **numpy becomes a runtime dependency of the service** (`requirements.txt`). pandas, pyyaml and matplotlib stay offline
  (`requirements-pipeline.txt`).
- **Output:** `python -m features.build --dataset data/dataset-v2 --out data/features-v1`. It writes the matrices, labels, names,
  params, a manifest with SHA-256s, and a report with charts. It is deterministic, and the CSVs are committed while ≤ 20 MB.

### Reason

- One code path and one params file make training / serving skew impossible by construction. A test compares every validation row with
  its request, byte for byte.
- JSON params are reviewable, diffable, hashable and cannot execute code.
- numpy is what the trained model needs at serving time anyway; pandas is not needed to transform one request.

### Consequences

- A change of features, order or meaning is a new feature set version (and new params).
- Train is normal-only, so a learned cap can erase a rare signal. `credential_distinct_verifiers_1h` has cap 1, which hides
  `credential_multi_verifier`; this is a TODO for feature set v2 (a fixed cap).
- The 24 h failure ratio is clipped, not smoothed (the contract has no 24 h counts; TODO for contract 1.3).

## Decision 077: The anomaly model is trained on normal events only

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-VER-04
- **Related:** Decisions 069, 073, 074, 076; [model-iforest-v1.md](../ai/model-iforest-v1.md)
- **Evidence:** `ai-service/model/data.py`, `ai-service/tests/test_model_train.py`, `ai-service/models/iforest-v1/`

### Context

The dataset has labelled synthetic anomalies, but real abuse will not look like the generator's seven patterns, and real labels will
not exist for a long time. X_train of feature set v1 is already normal-only (Decision 074's default).

### Options

1. A supervised classifier on the labelled synthetic anomalies. Rejected: it would learn the generator, not abuse, and would be blind to
   anything new.
2. **An unsupervised Isolation Forest fitted on normal events only; labels used only on validation, to choose hyperparameters and the
   threshold.**
3. One-Class SVM, LOF or an autoencoder (comparison-notes.md §2.35). Not chosen: slower, harder to tune, or with more to justify and
   serve, for no evidence of better results on 24 tabular features.

### Decision

- `IsolationForest` (scikit-learn 1.10.0) with `bootstrap=False`, `n_jobs=1` and a fixed `random_state`, fitted on X_train. Training
  refuses a features manifest whose train split holds any anomaly type.
- Grid of 54 points (n_estimators, max_samples, max_features, contamination), selected by PR-AUC on validation; ties within 0.001 go to
  the smaller model.
- The score is the paper's s(x) = `-score_samples`, clipped to [0, 1] and rounded to 4 decimals (`model/core.py`).
- The test split is never read: `model/data.py` refuses files named like `X_test*`, `y_test*` and `test.csv`, and a test records every
  file a training run opens.

### Reason

- Anomaly detection must not depend on having seen the attack. Normal traffic is plentiful; labelled abuse is not.
- An Isolation Forest is fast to train and score (p95 about 12 ms per request) and needs no scaling.

### Consequences

- Validation labels still shape the model (selection and threshold), so validation results are optimistic; the test split is kept for
  one final evaluation.
- Feature set v1's caps are learned on normal-only train, which hides volume anomalies (burst recall 0). A fixed-cap feature set v2 is
  the TODO ([model-iforest-v1.md §8](../ai/model-iforest-v1.md)).

## Decision 078: The decision threshold is the lowest score with FPR at most 1 % on validation

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-VER-04
- **Related:** Decisions 069, 077; MPR §3.7.5; [model-iforest-v1.md §2.5–2.7](../ai/model-iforest-v1.md)
- **Evidence:** `ai-service/model/metrics.py`, `ai-service/tests/test_model_metrics.py`, `ai-service/models/iforest-v1/training-report.md`

### Context

`is_anomaly` needs a threshold. scikit-learn's `contamination` produces one internally (`offset_`, used by `predict()`), but it is a
guess at the share of anomalies in training data that, here, contains none. `AI_SERVICE_ANOMALY_THRESHOLD` (0.7) was set for
baseline-0's rules.

### Options

1. `contamination` + `predict()`. Rejected: it hides the operating point, and it does not change the scores at all.
2. Maximise F1 on validation. Rejected: it depends on the anomaly share of validation (about 30 %, far above production) and accepts
   whatever false-positive rate that gives.
3. **A false-positive budget: the lowest threshold whose FPR on normal validation events is at most `fpr_target` (0.01).**

### Decision

- The rule above, on the rounded contract scores of the selected model; if no score qualifies, the threshold sits above every score.
- The threshold is written to `model-manifest.json` and returned by `/score`; `AI_SERVICE_ANOMALY_THRESHOLD` applies to baseline-0 only.
- The training report shows the whole sweep and the same rule at FPR 0.001 to 0.1.

### Reason

- FPR is measured on normal events only, so it carries over to production; precision does not.
- Every flag costs verifier attention, and frequent wrong flags get ignored (MPR §3.7.5). The budget makes that cost explicit.

### Consequences

- iforest-v1: threshold 0.6421, FPR 0.0098, recall 0.198 on validation. Recall is low at this budget; the sweep shows recall 0.52 at FPR 0.05
  if the verifiers accept more reviews.
- `contamination` stays in the grid only to show that it does not matter.

## Decision 079: The model is saved with joblib and loaded only after SHA-256 verification

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-VER-04, NFR-01
- **Related:** Decisions 070, 076; [docs/security/ai-service.md §7](../security/ai-service.md)
- **Evidence:** `ai-service/model/loader.py`, `ai-service/tests/test_model_loader.py`, `ai-service/tests/test_model_serving.py`

### Context

A fitted forest must be saved and loaded by the service. joblib (pickle) files execute code when loaded. Decision 076 kept the feature
params as JSON for that reason, but a forest of 100 trees cannot reasonably be written as reviewable JSON.

### Options

1. ONNX (skl2onnx + onnxruntime) or skops. Rejected for now: two more dependencies and a converter for one model; worth revisiting for
   a deployment beyond one host.
2. Re-implement the trees as JSON arrays. Rejected: own scoring code would have to match sklearn's exactly.
3. **joblib, with a manifest holding the SHA-256, verified before `joblib.load`, plus version and feature checks.**

### Decision

- `model.joblib` = `joblib.dump` of the fitted estimator only (zlib level 3; deterministic).
- `load_model()`: the folder inside `ai-service/models/`; the manifest complete; **SHA-256 = manifest**; sklearn major equal (minor:
  warning); feature names and transformer params hash equal; then `joblib.load` of the verified bytes from memory; an
  `IsolationForest` with 24 inputs. Any failure stops the start.
- `model.joblib` is committed while at most 20 MB (it is 0.59 MB); above that `model.train` writes a `.gitignore` and the model is
  regenerated with the documented command. The root and `ai-service/.gitignore` re-include `ai-service/models/*/model.joblib`.

### Reason

- The hash makes any change to the file visible and refused. Reading the bytes once removes the time-of-check / time-of-use gap.
- Version and feature checks catch the silent failures: a different sklearn's trees, or a model scoring the wrong columns.

### Consequences

- The hash does not authenticate the manifest's author: the model folder must be writable only by the operator, and models come only
  from this repository's training command. A signed manifest is a TODO.
- A scikit-learn major upgrade means retraining.

## Decision 080: Start-up: a configured model or no start; baseline-0 only without a model

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-VER-04
- **Related:** Decisions 069, 070, 079
- **Evidence:** `ai-service/app/__init__.py` (`load_scorer`), `ai-service/app/config.py` (`AI_MODEL_DIR`), `ai-service/tests/test_model_serving.py`

### Context

The service must never answer with a model that failed verification, and it should not quietly fall back to placeholder rules.

### Options

1. Fall back to baseline-0 when the model fails to load. Rejected: a tampered or broken model would go unnoticed behind plausible
   scores.
2. **Load at start-up; a configured model that fails any check stops the start; no configured model = baseline-0 with a warning.**

### Decision

- `AI_MODEL_DIR`: unset = `models/iforest-v1` if it holds a manifest (the committed model), else no model; `none` = no model; a path
  (relative to `ai-service/`) must hold `model-manifest.json` or the config is invalid.
- A model needs the feature params (`AI_SERVICE_FEATURE_PARAMS`). Any `load_model()` failure → `ConfigError` naming `AI_MODEL_DIR`
  and the check, and the service does not start.
- No model → `baseline-0` and a WARNING log line ("development only"). `/health` always reports the `model_version` in use.

### Reason

- Fail closed at start-up, where an operator sees it. Verification still works without the service (Decision 069: `anomaly_check =
unavailable`).
- A visible `model_version` in `/health` and in every response makes the active scorer unambiguous.

### Consequences

- Production deployments must ship the model folder with the service. The checklist in docs/security/ai-service.md §6 checks
  `/health` for `iforest-v1`.

## Decision 081: A one-time test evaluation with FPR at the validation threshold as the primary metric, plus a stress set

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-VER-04, NFR (MPR §3.7.5, Table 3.5: false positives as low as practically achievable)
- **Related:** Decisions 074, 077, 078, 079
- **Evidence:** `ai-service/evaluation/`, `ai-service/pipeline/stress.py`, `ai-service/pipeline/config/stress-v1.yaml`, `ai-service/data/stress-v1/`,
  `docs/thesis/ai-evaluation/`, `ai-service/notebooks/ai-evaluation.ipynb`, `docs/ai/evaluation.md`

### Context

iforest-v1 was trained and tuned on train and validation only (Decisions 077, 078). The thesis needs an unbiased estimate of how it
behaves, and a view of how it behaves when traffic differs from training. A test split can be spent only once: any change made after
looking at it turns it into a second validation set.

### Options

1. Report validation metrics only. Rejected: the threshold and the hyperparameters were chosen on them, so they are optimistic.
2. Evaluate on test, then adjust the threshold or the features. Rejected: the result would no longer be a test result.
3. **Evaluate the frozen model once on test, with rules enforced in code; add a separate, never-trained-on stress set with shifted
   parameters; FPR at the validation-tuned threshold is the primary metric.**

### Decision

- **Primary metric:** FPR at the manifest threshold (0.6421) with a Wilson 95 % interval. Detection rate, precision, F1, PR-AUC and
  ROC-AUC are secondary, with Wilson or episode-aware bootstrap intervals (2 000 resamples, seed 20261213).
- **One run, frozen model:** inputs verified against the features manifest (mismatch = stop), the model loaded only through
  `load_model()`, a `FrozenModel` wrapper with no fit and no threshold setter, a fingerprint check before and after, validation scores
  equal to the manifest hash; tests enforce no refit, no threshold or hyperparameter change. The threshold sensitivity table uses
  thresholds chosen on validation and is descriptive only.
- **Comparison:** baseline-0 at its own validation-tuned threshold, McNemar's exact test and a paired bootstrap of ΔPR-AUC.
- **Stress set stress-v1:** a different seed, period, organisation mix (a profile not in training), working hours with a rush,
  month-end peaks and four anomaly intensities, generated by the same pipeline and transformed with the saved params. It is never used
  for training or tuning (`model/data.py` refuses it like the test split).
- Every run writes `run-metadata.json` (time +05:30, git commit, hashes, package versions); outputs go to `docs/thesis/ai-evaluation/`
  and a generated section of the model card.

### Reason

- An operator's cost is dominated by false flags (every flag means a staff review), so the requirement and the tuning rule are stated
  as an FPR budget; the evaluation checks that budget first.
- Episodes produce correlated events, so episode-aware intervals avoid overstating precision.
- A stress set shows whether the budget holds under plausible drift without touching the test split again.

### Consequences

- Result (13 Dec): test FPR 0.0098 [0.0075, 0.0128], within budget; detection 0.138, 20 / 31 episodes; baseline-0 has fewer errors
  (McNemar p = 0.0048). Stress FPR 0.0051. The real-data FPR is not estimable (no real rows in test).
- The test split of dataset v2 / feature set v1 is spent. iforest-v2 (feature set v2) needs a new dataset version with its own test
  split for an unbiased estimate; this evaluation stays the record for iforest-v1.
- The model card now differs from the hash of the training-time card in `model-manifest.json` (the card is documentation; the
  manifest was not changed so the loader's hashes stay those of training).

## Decision 082: Anomaly scoring: synchronous for final outcomes, background for the rest, advisory with a circuit breaker

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-VER-04, NFR-07 (verification time), NFR (availability: the AI is never on the critical path of a decision)
- **Related:** Decisions 049, 062–064, 068–070, 075, 083, 084
- **Evidence:** `backend/src/services/ai-client.ts`, `anomaly-scoring.ts`, `ai-features.ts`, `backend/test/ai-client.test.ts`,
  `backend/test/anomaly-scoring.test.ts`, `scripts/evidence/s4-ai-integration-demo.mjs`, `docs/ai/integration.md`,
  `docs/dev-log/evidence/s4-ai-integration-guide.md`

### Context

The Flask service (Decisions 068–070) scores one event at a time and stores nothing. The backend has to decide when to ask, what to do
with the answer, and what happens when the service is slow, down, or refuses us. A verification's outcome is decided by cryptography
(Decisions 043, 066); the wallet's answer is `univault_outcome` only (Decision 049).

### Options

1. Score every event in the background only. Rejected: a verifier reading a result would see no score for the decision they care about.
2. Score before the outcome and let it influence the outcome. Rejected: a statistical model with a 1 % false positive budget must never
   reject a valid presentation (Decision 069).
3. **Score verified / rejected synchronously inside the final transaction AFTER the outcome is fixed and its event written; score
   session_created and submission_refused in a bounded background queue; advisory only; a fixed list of Not Scored reasons; a circuit
   breaker.**

### Decision

- **Synchronous (verified, rejected):** `receiveResponse()` checks the presentation as before, then in the final transaction writes the
  transition (and its event), builds the request from that transaction (`buildScoreRequest(tx, event)`: the event counts itself, as in
  the pipeline), calls the client and stores the anomaly fields with `recordResult()`, plus an `anomaly_scored` event in a savepoint
  (Decision 083). The outcome, the reason code, the checks, the disclosures and `univault_outcome` are computed BEFORE and never read
  the score.
- **Background (session_created, submission_refused):** `enqueue(eventId)` after the event's transaction committed; in-process queue,
  4 at a time, at most 1000 waiting; when full the OLDEST waiting event is dropped and recorded as Not Scored `queue_full`. Failures are
  logged by class name and never reach a request.
- **Not Scored reasons (fixed, CHECK in migration 0028):** `timeout`, `unavailable` (connection refused / reset, redirect), `unauthorized`
  (401 / 403: token mismatch), `invalid_request` (400 / 413 / 415 / 422: the service refused OUR request = a parity bug), `invalid_response`
  (not JSON, schema violation, `is_anomaly` ≠ `score >= threshold`, another contract version, > 64 KB, or a value the database CHECK
  would refuse), `server_error` (5xx), `circuit_open`, `disabled`, `queue_full`, `error` (anything else).
- **Client:** Node fetch (keep-alive), `AbortSignal.timeout(AI_SERVICE_TIMEOUT_MS)` (default 300 ms), `redirect: 'error'`,
  `X-UniVault-Service-Token`, the answer validated with THE contract's JSON Schema (Ajv 2020 strict). Never logs the token, the request
  or the answer; logs status, reason, latency, model version and circuit changes.
- **Circuit breaker:** closed → open after `AI_CIRCUIT_FAILURE_THRESHOLD` (5) consecutive failures (timeout, unavailable, unauthorized,
  server_error, invalid_response; not invalid_request); open → `circuit_open` at once (latency 0) for `AI_CIRCUIT_OPEN_MS` (30 s); then
  half-open: ONE probe call, the others stay `circuit_open`; its success closes, its failure re-opens for a whole period.
- **Config:** `AI_SCORING_ENABLED` (unset = on in development when `AI_SERVICE_URL` and `AI_SERVICE_TOKEN` are set, otherwise off;
  never on by itself in production); production refuses plain http to a non-loopback host. Disabled = results say Not Scored `disabled`,
  no event, nothing queued.
- **Health:** `/health` gains `ai: { status: ok | degraded | disabled, modelVersion, circuit }`, from a probe of the service's `/health`
  at start-up (never awaited) and every `AI_HEALTH_PROBE_INTERVAL_MS` (60 s). It never changes the HTTP status.

### Reason

- The result endpoint is where a verifier looks; the score of THAT decision must be there, so it is computed with it. Computing it
  after the outcome keeps the advisory rule structural: there is no code path from the score to the outcome.
- Session creations and refusals have no reader waiting; scoring them in the background keeps their latency unchanged, and the bounded
  queue keeps a flood (the very thing a burst detector should see) from exhausting memory.
- A breaker turns a dead service into an immediate answer: without it every verification would wait the full timeout.

### Consequences

- The final transaction holds the organisation's chain lock (and, on PGlite, the single connection) for up to the timeout (300 ms) while
  the AI answers. Accepted for a single-node deployment; on PostgreSQL other organisations are unaffected.
- The wallet waits at most `AI_SERVICE_TIMEOUT_MS` longer for its 200 (measured: `perf:e2e`, NFR-07 report §4.4).
- A lost background score is visible (`queue_full`), never silent; background scores are not exposed by any API (only the export).
- The breaker's state is per process; several backend instances each learn on their own.

## Decision 083: A score is an appended anomaly_scored event (schema version 5) and a field set of the result

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-VER-04, NFR (auditability: the hash chain, Decisions 062–064)
- **Related:** Decisions 043, 062–064, 082
- **Evidence:** `backend/migrations/0028_anomaly_results.sql`, `backend/src/db/schema.ts`, `backend/src/services/verification-events.ts`,
  `backend/test/anomaly-migration.test.ts`, `backend/test/anomaly-scoring.test.ts`, `docs/analytics/verification-events.md`

### Context

`verification_events` is append-only and hash-chained; `verification_results` is append-only through a trigger. A score arrives after
the scored event was written (and, in the background, long after its transaction committed).

### Options

1. UPDATE the scored event row with its score. Rejected: breaks append-only and the hash chain (the row's hash would change).
2. A separate, unchained `anomaly_scores` table. Rejected: a second audit trail with its own retention and export.
3. **An `anomaly_scored` event appended to the same chain, pointing at the scored event (`scored_event_id`), plus the anomaly fields on
   `verification_results`, written once with the result (synchronous scores only).**

### Decision

- Migration 0028: ten `anomaly_*` columns on both tables (status, label, score, threshold, model version, contract version, reasons,
  Not Scored reason, latency, scored-at) with one SQL function `anomaly_fields_valid()` behind both CHECKs (label = score ≥ threshold,
  threshold in (0, 1), patterns, ≤ 5 reasons as field names, the reason list); `verification_events.scored_event_id` (no foreign key:
  the purge deletes the oldest rows first); the type CHECK admits `anomaly_scored`; such a row has no template, credential, outcome,
  reason codes, device or network fields and schema_version ≥ 5; every other type has no anomaly fields.
- `EVENT_SCHEMA_VERSION` 5: the hash covers `scoredEventId` and the anomaly fields from version 5 on; version 1–4 rows hash as before.
- `anomaly_scored` is a STORED event type (`STORED_EVENT_TYPES`), not a verification event type: it is never sent to the AI service,
  never counted in a context feature, dropped by the pipeline's `load_real()`, and left out of `GET /verifier/events`.
- The result endpoint returns `anomaly` (null for results before 0028); lists, history, status and events never carry a score.
- The export carries `event` (pseudonymised `evt-…`), `scored_event` and the anomaly columns; the data dictionary describes them.

### Reason

- Append-only keeps `analytics:verify-chain` meaningful: a score can be added, never altered, and its position in the chain records when
  it was known.

### Consequences

- An organisation's chain grows by one row per scored event (about ×1.5–2 events). Retention and the purge treat them like any event.
- A score of a purged event may outlive it for a moment (no FK); the export still links them by pseudonym within one export.

## Decision 084: Feature parity between the backend and the pipeline is proven with golden fixtures

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-VER-04
- **Related:** Decisions 073, 074, 075, 076, 082
- **Evidence:** `ai-service/pipeline/golden.py`, `docs/api/ai-service/golden/*.json`, `ai-service/tests/test_pipeline_golden.py`,
  `backend/src/services/ai-features.ts`, `backend/test/ai-features-parity.test.ts`, `backend/test/ai-features.test.ts`

### Context

iforest-v1 was trained on context features computed by the Python pipeline (`features_context.py`). At run time the backend computes
them in TypeScript and SQL. Any difference (a window edge, a tie order, a rounding rule, a time zone) silently shifts the inputs away
from what the model learned.

### Options

1. Re-implement and review by eye. Rejected: the differences that matter are edge cases nobody reads.
2. Call Python from the backend. Rejected: a second runtime on the request path.
3. **Golden fixtures generated by the pipeline's OWN code from small, adversarial event sequences, loaded into a real database by a Node
   test that requires deep equality of every request.**

### Decision

- `python -m pipeline.golden` (`npm run ai:golden`) writes five sequences (windows, ties, clock, rounding, inert) to
  `docs/api/ai-service/golden/`, each event in export format with the request `export_real.load_real → features_context →
contract_parts` builds for it (validated with `app.schemas.ScoreRequest`).
- `backend/test/ai-features-parity.test.ts` inserts each sequence as stored events and requires `buildScoreRequest()` to equal every
  request exactly; `ai-service/tests/test_pipeline_golden.py` requires the committed files to equal what the pipeline builds today.
- The definitions pinned: order `(occurred_at, chain_key, chain_seq)`; windows (t − 1 h, t] and (t − 24 h, t], the event included;
  Python's `round(x, 4)` (half to even on the exact binary value: `pyRound()`); hour and weekday on Colombo time (0 = Sunday);
  `network_hint_sessions_1h` within the event's UTC day; seconds since the last session strictly before, floored and capped;
  `anomaly_scored` rows inert.
- Regenerating the goldens is deliberate: only after a definition was changed on purpose, with both tests run and the diff reviewed.

### Reason

- One set of inputs, two implementations, exact equality: a drift fails a test on either side.

### Consequences

- A feature change needs the pipeline, the backend and the goldens in the same change (and, for the model, a new feature set version).

## Decision 085: Lost-device recovery is issuer-assisted, with four-eyes approval

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-WAL-04
- **Related:** Decisions 010, 012, 086, 087
- **Evidence:** `backend/migrations/0029_device_recovery.sql`, `backend/src/services/recovery-cases.service.ts`,
  `backend/src/routes/recovery-cases.routes.ts`, `backend/test/recovery-cases.test.ts`, `npm run evidence:device-recovery`,
  [device-recovery.md](../security/device-recovery.md), [recovery-cases-api.md](../api/recovery-cases-api.md)

### Context

UniVault has no holder accounts: each credential is bound to its own holder key (`cnf.jwk`), generated in the phone's secure
hardware and never exported (Decision 007, [holder-keys.md](../security/holder-keys.md)). A lost or broken phone therefore takes
every credential with it, and the holder cannot prove anything to anyone. The existing reissue (Decision 012) needs a staff member to
pick each credential and has no identity check, no approval and no record of why. A recovery must not become the easiest way to steal
an identity: a thief with the phone, a malicious staff member and a social engineer on the phone to the HR desk are all in scope.

### Options

1. **Holder self-service with a recovery code / backup key** (the wallet derives per-issuer keys from a secret the holder wrote down,
   challenge-response with each issuer). Rejected for now: a new secret for the holder to keep, a key-derivation design that must
   not let issuers link a holder, and a self-service path a thief with the code could also use. Designed as future work
   ([device-recovery.md](../security/device-recovery.md) §8).
2. Encrypted cloud backup of the wallet. Rejected: the holder keys are non-exportable by design; a backup would be a copy of the
   identity outside the phone.
3. **Issuer-assisted recovery: the issuer that issued the credential checks the holder by its own process, opens a recovery case,
   a SECOND staff member (an administrator) approves it, and the approval revokes the old credentials, deactivates their keys and
   offers replacements with the same claims to the new phone.**

### Decision

- A **recovery case** (`recovery_cases`, migration 0029) of ONE organisation lists 1–20 of its credentials that are `valid` and were
  delivered to a wallet (they have a holder key thumbprint). States: `opened` → `approved` → `completed`; `opened` → `cancelled` |
  `expired` (unapproved after `RECOVERY_CASE_TTL_HOURS`, default 168 h; lazily, no scheduler). A database trigger allows only these
  transitions; final states never change.
- **Identity check, recorded without personal data:** `identity_check_method` from a fixed list (`in_person_id_document`,
  `existing_hr_record`, `bank_kyc_callback`, `other`) and `identity_check_reference`, the issuer's own short reference (3–48 characters:
  letters, digits, space, `. _ / # -`; no `@`, no NIC, no run of 9+ digits: refused by the API AND the database CHECK).
- **Open:** an officer or an administrator. **Approve:** an administrator who did NOT open it (the API refuses with 403
  `SELF_APPROVAL_FORBIDDEN` and records `approval_refused`; the database CHECK `approved_by <> opened_by` holds it too). **Cancel:** the
  opener or an administrator, while opened. A credential can be in one open or approved case at a time (partial unique index).
- **Approval, ONE transaction:** per credential: revoke it with reason `device_lost` (offers invalidated `credential_revoked`, a status
  event), deactivate its holder key (Decision 086), create a pending replacement with the SAME claims snapshot, type and expiry and
  `replaces_credential_id` = the old one, and an offer for it. The offers (QR content with the one-time code) are returned ONCE and
  never again. Any failure rolls everything back.
- The old credential stays **revoked** (not superseded): its key is not trusted any more, and a verifier must see a definite "no".
- **Refresh:** an administrator, only after a replacement's offer expired unredeemed; the old offer is invalidated (`replaced`).
- **Redemption:** the wallet endpoint records it in the signing transaction; the last replacement completes the case.
- **Audit:** `recovery_case_events` (append-only): `case_opened`, `case_approved`, `keys_deactivated` (count only),
  `credentials_revoked` (ids), `offers_created` (replacement ids), `offer_refreshed`, `replacement_redeemed`, `case_completed`,
  `case_cancelled`, `case_expired`, `approval_refused`. Types, staff ids, credential ids and counts only: never the reference.
- API: `/api/v1/recovery-cases` (issuer portal; officer/admin), rate-limited per staff member (`RECOVERY_RATE_LIMIT_MAX` per
  `RECOVERY_RATE_LIMIT_WINDOW_MINUTES`).

### Reason

- The issuer already knows the holder (HR record, KYC) and is the only party that can re-sign the claims: recovery stays inside the
  trust relationship that created the credential, with no new secret for the holder.
- Four eyes turns "one staff member can move anyone's identity to any phone" into a collusion of two, each recorded.
- Revoke-then-reissue reuses Decision 012's machinery (status events, offers, `replaces_credential_id`) and the wallet's normal
  receive flow: no special wallet path.

### Consequences

- Per-issuer: a holder with credentials from three issuers goes through three recoveries (device-recovery.md §6).
- The case API is ready; the issuer-portal screens are TODO (the API and the evidence script drive it now).
- Self-service recovery is future work with its own privacy analysis (device-recovery.md §8).

## Decision 086: A recovered device's holder keys are deactivated and refused everywhere

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-WAL-04, FR-VER-02
- **Related:** Decisions 034, 066, 085, 087
- **Evidence:** `holder_key_deactivations` (migration 0029), `backend/src/services/presentation-verification.ts` (`keyActive()`),
  `backend/src/services/openid4vci.service.ts`, `backend/src/events/events-server.ts`, `backend/test/recovery-cases.test.ts`,
  SEC-RECOVERY-01 ([security-test-plan.md](../testing/security-test-plan.md))

### Context

Revoking the old credential stops a verifier that checks the status. But the thief holds the old phone: its holder keys still sign,
and a status can be stale or cached. The old key must also never receive a NEW credential (a thief scanning the replacement's QR
code, or a later offer) or keep listening on the live channel.

### Options

1. Revocation only. Rejected: one stale status and the lost phone is accepted again.
2. A deactivation flag on the credential. Rejected: the key, not the credential, is what the thief holds.
3. **A deactivation list of holder keys (RFC 7638 thumbprints) per issuer organisation, checked at every place a key is used.**

### Decision

- `holder_key_deactivations` (`key_thumbprint` primary key, `org_id`, `case_id`, `deactivated_at`, reason `device_lost`;
  append-only) is written by the approval (Decision 085).
- **Issuance:** the token endpoint refuses a DPoP key that is deactivated (`invalid_dpop_proof`, "This key was deactivated: the wallet
  must use a new key") before the code is used, the credential endpoint refuses such a proof key (`invalid_proof`), and
  `signCredential()` checks again inside its transaction (409 `HOLDER_KEY_DEACTIVATED`).
- **Verification:** `holder_binding` gains the platform sub-check `holder_key_active` (after crypto-core's nine; crypto-core stays
  pure, like issuer-key trust): `cnf.jwk`'s thumbprint deactivated by the issuer `iss` names → `holder_key_deactivated` (reason code 39).
  Asked only when crypto-core's binding passed and the status is not `credential_revoked` / `credential_superseded` (Decision 087);
  a lookup that throws → `internal_error` (fail closed).
- **Live channel:** a subscription proven by a deactivated key is refused (not subscribed) and its credential id listed in
  `deactivated` (Decision 087). The public `GET /status` and the signed batch `POST <issuer>/status` are unsigned requests (Decision
  033): there is no key to refuse, and their answers stay unchanged (`revoked`).
- Deactivation is **per organisation**: another issuer's credentials of the same phone are not affected (each has its own key anyway).

### Reason

- Every layer that trusts a holder key now asks the same list: revocation and deactivation are two independent locks.
- The thumbprint is what every layer already computes (DPoP `jkt`, `holder_key_thumbprint`, `cnf.jwk`); nothing new is stored about
  the holder.

### Consequences

- 39 reason codes; the AI contract's enum, the verifier portal's words (EN + SI) and the negative matrix know the new one.
- A verifier result of a revoked credential now shows holder_binding "not checked" (its last sub-check was not asked).

## Decision 087: The reason `device_lost` is told to the key holder and the issuer only

- **Date:** Sun 13 Dec 2026
- **Sprint:** S4
- **Status:** Accepted (13 Dec 2026)
- **Requirements:** FR-WAL-04, NFR-08
- **Related:** Decisions 033, 034, 049, 085, 086
- **Evidence:** `backend/src/events/events-server.ts`, `wallet/src/status/live-channel.ts`, `wallet/src/status/sync.ts`,
  `wallet/src/credentials/status.ts`, `wallet/test/status-sync.test.ts`, `wallet/test/status-sync-ui.test.tsx`

### Context

"This device was reported lost" helps the holder who finds the old phone again (or wonders why it stopped working). Told to a
verifier, it says something about the holder that the verifier has no need to know, and it would make the public status richer than
"valid / revoked / …" (Decision 033: never add a member to public status answers).

### Options

1. A reason in the public status. Rejected: anyone with a credential id learns it.
2. Nothing to anyone. Rejected: the old phone would show an unexplained "Revoked".
3. **The reason only where the asker proves it holds the key: the live channel's answer to a subscription.**

### Decision

- The issuer sees the reason in its portal and API (`revocationReason: device_lost`, the case and its audit).
- The live channel's `subscribed` message gains `deactivated: [credentialId, …]` (absent when empty) for subscriptions whose proof
  was signed by a deactivated key: only the key's holder can produce that proof.
- The wallet stores it in the status cache (`reason: 'device_lost'`), shows the wallet-only state **Deactivated** ("Deactivated —
  this device was reported lost", EN + SI), never offers the credential for sharing, and no longer subscribes it. A revoked
  credential is subscribed once more to ask (`keyChecked`).
- Verifiers: `credential_revoked`, and `holder_key_active` is not asked for a revoked or replaced credential, so no result shows
  `holder_key_deactivated` for it. Only a credential whose status still looks valid fails with `holder_key_deactivated`.

### Reason

- The proof of key possession is the one thing a thief and the holder share, and both already know the phone is gone.

### Consequences

- An old phone learns the reason on its next sync while online; offline it shows "Revoked" after its next status pull.

## Decision 088: An anomaly is an advisory amber activity check below the outcome; holder reasons stay generic

- **Date:** Mon 14 Dec 2026
- **Sprint:** S5
- **Status:** Accepted (14 Dec 2026)
- **Requirements:** FR-VER-04, NFR-02 (Sinhala), NFR-08 (privacy)
- **Related:** Decisions 024, 039, 049, 063, 069, 071, 082, 083
- **Evidence:** `verifier-portal/src/anomaly/` (`ActivityCheck.tsx`, `activity-check.ts`, `anomaly-reason-texts.ts`),
  `verifier-portal/test/activity-check.test.tsx`, `verifier-portal/test/anomaly-reason-texts.test.ts`, `verifier-portal/e2e/activity-check.spec.ts`,
  `backend/src/services/verification-history.ts`, `backend/test/verification-history.test.ts`, docs/ai/integration.md §10,
  `docs/dev-log/evidence/s4-risk-badges-guide.md`

### Context

The backend stores an advisory anomaly result with every checked presentation (Decisions 082, 083), returned only by the result
endpoint. Verifier staff need to see it to act on it, but three things can go wrong in the presentation: (1) a red "anomaly" next to
an accepted result reads as a rejection, and staff may refuse a valid holder because of a statistical guess (Decision 069 says the
score never decides); (2) a score shown as "81 %" reads as a probability of fraud, which it is not; (3) the reasons name request
fields, and some of them are about the HOLDER, not the verifier: how often the same credential was shown in the last hour, to how many
verifier organisations (Decision 071), from which network (Decision 063). Said in words ("shown to 3 other verifiers in the last
hour"), they would tell one verifier what the holder did elsewhere. The design system so far said "anomalies use the revoked colours".

### Options

1. A badge in the result banner, revoked colours, the score as a percentage, every reason with its field. Rejected: (1)–(3).
2. No anomaly in the verifier portal (export only). Rejected: the point of scoring verifications synchronously is that a person sees a
   flagged one while it matters.
3. **An "Activity check" card below the outcome and the checks; amber for unusual; the score with its threshold, two decimals;
   verifier-side reasons in specific words, holder-side reasons as one generic sentence; the history with the label only.**

### Decision

- **Place:** a separate card after the banner and the checks, before the shared details; never in or above the banner. The banner's
  heading keeps the focus. The outcome, the checks and the details are computed without reading the anomaly (a property test renders
  them byte-identical for every payload shape).
- **Colours:** Normal neutral; **Unusual = amber**, the expired colours, as the other advisory warning (an unverified verifier,
  Decision 039); Not scored and Not checked grey. **Red (revoked) is reserved for a rejected verification**, errors and destructive
  actions. This replaces the design system's "anomalies use the revoked colours".
- **Words:** "Normal activity"; "Unusual activity — review recommended"; "Activity check unavailable" + the reason in words + "The
  verification result above is unaffected."; "Not checked — activity checks were not enabled at the time." for older results.
- **Score:** "Score 0.81 · flagged above 0.64": two decimals and the threshold, never a percentage; the model in small text; "What is
  this?" says it is a statistical signal that can be wrong, does not affect validity, higher = more unusual, not a probability.
- **Reasons, privacy rule:** fields of the verification and of the verifier's own organisation get specific sentences without a
  number. Holder-related fields (`credential_verifications_1h`, `credential_distinct_verifiers_1h`, any other `credential_*` count,
  `network_hint_sessions_1h`, `device_unrecognised`, `device_platform`) get ONE generic sentence, "Unusual usage pattern for this
  credential", never a count or a value; unknown names a generic sentence. One shared module chooses the words; a test fails when a
  feature of feature set v1 or a request field has none.
- **History:** `GET /verifier/sessions/history` items carry `anomalyLabel` (`normal` | `suspicious` | `not_scored` | `null`) and the list
  takes `?anomaly=`; the label only (no score, threshold, model or reasons); scope unchanged. The portal shows an Activity badge column
  and an Activity filter (All / Suspicious / Normal / Not checked) in the URL; the history detail shows the card compactly (label only,
  looked up through the history list, so no claim is loaded there).

### Reason

- Amber says "look again", red says "failed": using red for an advisory signal would turn a statistical guess into a de facto
  rejection, which Decision 069 forbids.
- Two decimals and a threshold show a score on a scale without inviting a probability reading; a percentage would.
- The generic holder sentence still tells staff to look carefully, without turning the platform's cross-verifier counts (kept only as
  keyed day hashes, Decision 071) into information one verifier can read about a person.

### Consequences

- Verifier staff see every checked verification's activity check; the history can be filtered to the suspicious ones.
- Staff cannot tell from the portal WHY a holder-related reason fired; a platform investigation (the export) can.
- A new request field or feature needs words in both languages (test), and a holder-side one must be added to the holder list.
- The seed history carries five synthetic activity checks (every state) for the demo and the e2e test.
- Sinhala texts of the card need native-speaker review (verifier-portal.md §7).

## Decision 089: Flagged activity is an event-level review list with fixed review decisions and categories

- **Date:** Mon 14 Dec 2026
- **Sprint:** S5
- **Status:** Accepted (14 Dec 2026)
- **Requirements:** FR-VER-04, NFR-02 (Sinhala), NFR-08 (privacy)
- **Related:** Decisions 045, 062, 063, 069, 071, 082, 083, 088
- **Evidence:** `backend/migrations/0030_flagged_event_reviews.sql`, `backend/src/services/flagged-events.ts`,
  `backend/src/services/verification-history.ts`, `backend/test/flagged-events.test.ts`, `backend/test/verification-history.test.ts`,
  `verifier-portal/src/pages/FlaggedPage.tsx`, `verifier-portal/src/api/flagged.ts`, `verifier-portal/test/flagged.test.tsx`,
  `verifier-portal/e2e/flagged-activity.spec.ts`, docs/ai/integration.md §11, `docs/dev-log/evidence/s4-flagged-guide.md`

### Context

Decision 088 shows a verification's activity check on its result page and the LABEL in the history. Two gaps remained. (1) Most of
what the model scores in the background is not a finished verification: a burst of new sessions (`session_created`) or a refused
answer (`submission_refused`) has no result page, so a flag on it was visible nowhere. (2) Nobody could say what a flag turned out to
be. Without that, the model's real-world false positive rate is unknown: the FPR of Decision 081 was measured on synthetic data only,
and a retrained model (iforest-v2) has no real labels to learn from. Staff also asked to sort the history by how unusual a verification
was, which needs the score in the list.

### Options

1. Session-level only (flag a session when any of its events is suspicious). Rejected: a refused answer may have no session, and the
   reviewer would not know which step was unusual.
2. A review with free text. Rejected: free text invites personal data (names, NIC numbers) into a table that is exported for training,
   and it cannot be counted.
3. **An event-level list of the events whose LATEST anomaly result is suspicious, an append-only review per event with a decision and a
   category from fixed lists, and the score (numbers only) in the history.**

### Decision

- **What is flagged:** a verification event whose latest `anomaly_scored` event (highest `chain_seq` for its `scored_event_id`, same
  chain) has `anomaly_label = suspicious`. A later normal score clears the flag; a later suspicious one replaces the score shown. Any
  scored type is listed (today `session_created`, `verified`, `rejected`, `submission_refused`).
- **API:** `GET /verifier/flagged-events?from&to&type&review&limit&cursor` (newest first by `occurred_at`, then id; keyset cursor
  `{v,o,i}`, canonical only), `GET /verifier/flagged-events/summary` → `{ newCount }`, `POST /verifier/flagged-events/:eventId/review`
  `{ decision, category }`. An item: event id, time, type, session id and 8-character reference (or null), template name / version,
  credential type, score, threshold, model version, reason FIELD names, scored time, and the review (`state` new | reviewed_legitimate |
  reviewed_concern, category, reviewer's display name, time, number of reviews). **Never** the network hint, the credential activity
  counts, hashes, chain positions, staff ids or free text.
- **Scope:** an administrator sees and reviews the organisation's flags (its own chain only, never the platform chain); an officer only
  the flags of events of sessions they started (the session scope of Decision 045). An event without a session is the administrators'.
  Anything else is the same 404 `FLAGGED_EVENT_NOT_FOUND` as an unknown id.
- **Reviews (migration 0030, `flagged_event_reviews`):** append-only (trigger); the latest row per event is shown, earlier ones are kept
  as its history. Decisions `legitimate` | `concern`; categories `known_busy_period`, `staff_testing`, `system_issue`, `other`
  (legitimate) and `suspected_misuse`, `system_issue`, `other` (concern): the API refuses a category that does not go with the decision
  (400) and a CHECK repeats it. The reviewer is a staff member of the event's organisation (composite foreign key). No free text, no
  note. `event_id` has no foreign key, so the event purge (Decision 064) is never blocked; a review of a purged event is a label without
  its event. Each review is also logged (ids, decision, category).
- **Export:** `npm run analytics:export` gains `review_decision` and `review_category` (the latest review of the event; labels only,
  never the reviewer), for real-world FPR estimation and a future training set (docs/ai/integration.md §11).
- **History:** items carry `anomalyScore` and `anomalyThreshold` (numbers of a scored result, else null); `sort=completed_at` (default) |
  `anomaly_score` (highest first, unscored last, ties by id; its own cursor `{v,k:"s",s,i}`, a cursor of the other order is a 400). The
  model and the reasons stay on the result page. This relaxes Decision 088's "label only" for the score and threshold.
- **Portal:** a Score column ("0.81", tooltip "Flagged above 0.64", a dash without a score) and Sort (Newest first / Highest score
  first, `?sort=score`); a **Flagged activity** page (`/flagged`, both roles) with filters in the URL, a table / cards, the reasons
  through the shared reason texts (holder reasons generic), review states in NEUTRAL styles (amber only for the "Unusual" badge of the
  detail panel), a detail panel with the Review form and a link to the verification; the menu item shows the number of new flags.

### Reason

- The event is the unit the model scores; listing events is the only way to show background flags and to attach a label to exactly
  what was scored.
- Fixed categories are countable (FPR by category, "staff testing" as a known false positive) and cannot carry personal data.
- Append-only reviews keep disagreement visible (an officer's "legitimate" later overruled by an administrator's "concern").
- An officer reviews their own verifications only, the same rule as everything else of a session (Decision 045).

### Consequences

- Real-world review labels accumulate from now on: the share of `legitimate` among reviewed flags is an estimate of the real-world false
  positive rate at the threshold (biased towards what staff chose to review; the dataset and model docs must say so).
- A new decision or category needs a migration (CHECK) and words in both languages.
- The seed history adds a late-evening burst of new sessions, a refused late submission and four reviews so the page is demonstrable
  without the AI service.
- Sinhala texts of the page need native-speaker review (verifier-portal.md §7).

## Decision 090: Wallet history records names only, a verifier snapshot and every attempt, with a holder-chosen retention

- **Date:** Mon 14 Dec 2026
- **Sprint:** S5
- **Status:** Accepted (14 Dec 2026)
- **Requirements:** FR-WAL-03 (holder control), NFR-02 (Sinhala), NFR-08 (privacy)
- **Related:** Decisions 028, 041, 046, 047, 048, 049
- **Evidence:** `wallet/src/history/entry.ts`, `wallet/src/vault/vault.ts`, `wallet/src/verifier/pending-request.ts`,
  `wallet/app/(tabs)/history/`, `wallet/app/(tabs)/settings/history.tsx`, `wallet/test/history-record.test.ts`,
  `wallet/test/history-vault.test.ts`, `wallet/test/history-ui.test.tsx`, docs/frontend/mobile-wallet.md §31.4,
  docs/security/wallet-history.md, `docs/dev-log/evidence/s4-wallet-history-guide.md`

### Context

Until now the wallet's History kept a v1 `ShareRecord` (verifier name, time, credential types, claim names, a result) in the encrypted
vault index, written only when a share was attempted. A Decline, a cancelled or failed confirmation, an expired request or leaving the
screen left no trace, so the holder could not see that an organisation had asked at all. The entry did not say which optional details
were left out, who the verifier was beyond a name (verified or not, legal name, website), or why the request was made. A lock during
sending lost the entry. There was no way to delete an entry or to limit how long History is kept.

Options considered:

1. Keep v1 and add a few fields.
2. **A versioned entry (v2) for every attempt, with a verifier snapshot, the template id / version as the purpose, the names of shared
   AND withheld optional claims, an allow-list and deny-list enforced by the vault, holder controls and a retention setting.**
3. Store the request object or the presentation so the holder can see exactly what was sent.

### Decision

Option 2.

- **Entry v2** (`wallet/src/history/entry.ts`): `id`, `createdAt`, `kind` (`shared` | `declined` | `not_sent`), `outcome` (`accepted` |
  `not_accepted` | `delivered_unknown` | null), `notSentReason` (`auth_cancelled` | `auth_failed` | `network` | `request_expired` |
  `credential_invalid` | `app_locked` | `other` | null), `verifier` {displayName, displayNameSi, legalName, domain, verifiedStatus
  `verified` | `unverified` | `unknown`} as shown at the time (a snapshot, never refreshed), `template` {id, version} (the purpose is
  shown in the wallet's own words, Decision 046), `credentials` [{type, issuerName, vaultId}], `sharedClaimNames`,
  `withheldOptionalClaimNames`, `sessionReference` (8 lowercase hex or null), `migratedFrom` (1 | null).
- **Names only, enforced by the vault.** `vault.recordActivity()` refuses (TypeError, nothing written) any entry with a member outside
  the allow-list or a value that fails its rule (claim names snake case ≤ 64, texts ≤ 200, hosts, hex ids) or matches the deny-list
  (JWT / dotted tokens, PEM or JWK key material, e-mail addresses, NIC numbers, nine or more digits, long mixed letter-and-digit tokens).
  The index parser reads the same rules, so a tampered index cannot inject anything else.
- **Every attempt is recorded where it ends** (`pending-request.ts`): Decline (`declined`), cancelled or failed confirmation, expired
  request, a credential that is no longer usable, no connection, a lock during the request (`app_locked`) and leaving the request
  screen after a failed try (`not_sent` with the reason); a share with its verifier outcome. Leaving without ever pressing Share or
  Decline is not an attempt and is not recorded.
- **Lock mid-attempt:** an entry that cannot be written because the vault is locked is kept in memory (`deferred`, names only) and
  written at the next unlock (`onUnlocked()`, before the purge). Lost only if the app process ends before an unlock.
- **v1 entries migrate** when the index is read: accepted → shared / accepted, rejected → shared / not_accepted, shared → shared /
  delivered_unknown, unknown → shared / null, failed → not_sent / reason null; verified status `unknown`, the rest null; shown as
  "Not recorded". The index is written back as v2 only (`activity`), never `shares` again.
- **Holder controls:** delete one entry (confirm dialog), Clear all (confirm dialog; also the credential status changes), retention 3 /
  6 / 12 months or keep forever, **12 months by default**, purged at every unlock and when the setting changes. View credential opens
  the credential's CURRENT contents, only while it is still in the vault.
- **Device-only:** History is in the encrypted vault index (vault key in the secure store, Decision 028), never sent anywhere, never
  in a backup (Android backup off).

### Reason

- Transparency for every attempt, not only successful ones, is what a holder needs to notice an unexpected request.
- A snapshot is what the holder saw and agreed to; re-reading the verifier's metadata later could change the past.
- Withheld optional names make selective disclosure visible after the fact (Decision 047).
- Names only (option 3 rejected): the request and presentation hold nonces, the holder's binding and the values themselves; keeping them
  would turn History into a copy of the credential and a linkable record.
- A default retention keeps the record useful without growing forever (PDPA storage limitation); 12 months covers a typical
  employment or KYC cycle.

### Consequences

- `vault.recordShare()` and `ShareRecord` are gone; `vault.recordActivity()` is the only writer, `vault.activity()` the reader.
- The 8-character session reference is not known to the wallet (it has only the request handle): `sessionReference` stays null until
  the backend gives the wallet a reference in the request object. The detail page shows it when present.
- The deny-list is a safety net, not a proof: a pure-letter token without digits is not caught (docs/security/wallet-history.md §4).
- Sinhala texts of `history.*` and `historySettings.*` need native-speaker review.

## Decision 091: Pseudonymous recovery requests deliver recovery offers to the new phone

- **Date:** Mon 14 Dec 2026
- **Sprint:** S5
- **Status:** Accepted (14 Dec 2026)
- **Requirements:** FR-WAL-04 (lost-device recovery), NFR-02 (Sinhala), NFR-08 (privacy)
- **Related:** Decisions 021, 027, 028, 031, 050, 085, 086, 087, 090
- **Evidence:** `backend/migrations/0031_recovery_requests.sql`, `backend/src/services/recovery-requests.service.ts`,
  `backend/src/routes/wallet-recovery.routes.ts`, `backend/test/recovery-requests.test.ts`, `claims-validation/src/recovery-code.ts`,
  `wallet/src/recovery/`, `wallet/app/(tabs)/settings/recovery.tsx`, `wallet/test/lost-phone-recovery*.test.ts*`,
  `issuer-portal/src/pages/recovery/`, `issuer-portal/test/recovery-cases.test.tsx`, docs/security/device-recovery.md §10,
  docs/api/recovery-requests-api.md, `docs/dev-log/evidence/s4-wallet-recovery-guide.md`

### Context

Decisions 085–087 built issuer-assisted recovery: staff open a case, another administrator approves, the old keys are switched off and
the approval returns one offer per credential ONCE, for staff to show as a QR code. The holder must be in front of staff with the new
phone at that moment, and repeat this at every issuer. There was no holder-side flow in the wallet and no recovery screen in the portal.

### Options

1. **QR in person only** (status quo): simple, nothing stored; every issuer must meet the holder at approval time.
2. **Holder account / e-mail delivery:** offers e-mailed or held for a login. Needs identity data and an account UniVault does not have
   (no holder accounts, by design).
3. **Pseudonymous recovery request** (chosen): the new phone makes an ES256 request key and registers only its PUBLIC part; the
   platform answers an id and a short public code (`RQ-XXXX-XXXX`, Crockford base32 + Luhn mod 32 check character). Staff link a case
   to the code; approval also seals the offers into the request; the phone collects them with a DPoP-style proof of the request key.

### Decision

Option 3, with these rules:

- **No identity data:** a request is an id, a code, a public key (+ thumbprint), times and status; links to cases; sealed offers; an
  audit of ids and counts. The code is a label, not a secret: nothing is released without a proof by the request key.
- **Proof of possession:** `DPoP` header (`typ` dpop+jwt, ES256, the registered `jwk`, `htm`, exact `htu`, `iat` ± 60 s, a new `jti`),
  checked by the issuance `verifyDpopProof()` (now for GET too), replays refused through `issuance_dpop_proofs`. No proof → 401;
  unknown, expired or another key → the same 404.
- **Linking:** `recoveryRequestCode` on `POST /recovery-cases` (format and check character: 400; not open: 404, no case). A case links
  at most one request; a request may link cases at several issuers.
- **Offers:** approval and refresh attach the offer, sealed with the key store data key `recovery-mailbox` (AES-256-GCM, AAD =
  request + credential), in the same transaction; staff still get it once. A poll returns the attached offer while usable, otherwise
  mints a new one for the approving administrator (the old one invalidated `replaced`), so only one code is ever usable.
- **Lifetime:** 7 days (`RECOVERY_REQUEST_TTL_HOURS`), closed by the holder (`fulfilled` / `cancelled`) or by the purge scheduler
  (`expired`); closing deletes the sealed offers. Per-IP rate limits on the wallet endpoints.
- **Wallet:** a holder key of purpose `recovery` (deleted when the request ends); the owner's PIN / biometric before creating a request
  and ONCE before restoring the batch; each credential through the NORMAL receive path with its own new key; offers in memory only,
  dropped on lock; no background polling (on open, pull to refresh, app active; backoff after failures); History `kind: recovery`
  (names only).
- **Portal:** Recovery cases page (list, open with the code checked in the form by the shared `readRecoveryCode()`, case page with
  four-eyes explained, offers once with the note that the request receives them too).
- **Shared rules:** the code and the identity check reference rule (`recoveryReferenceProblem()`) live in `@univault/claims-validation`,
  used by the backend and the portal.

### Reason

- The holder can recover at several issuers without being present at each approval, with no account and no identity data.
- A stolen code alone is useless (the key never leaves the new phone); a shoulder-surfed code still needs staff, an identity check
  and four eyes to be linked to anything.
- Reusing the DPoP verifier and the replay table keeps one proof format and one replay rule in the backend.

### Consequences

- The platform sees which organisations link cases to one request (a pseudonymous link for at most 7 days): accepted and documented
  (device-recovery.md §10.4). Staff can still give QR codes in person for holders who prefer it.
- `EXPO_PUBLIC_API_BASE_URL` must equal `PUBLIC_BASE_URL` + `/api/v1` (the proof's `htu`); a proxy that rewrites the host breaks the
  poll with 401.
- `createOfferWithin()` takes an `OfferCreator { id, issuer: { id } }` (a staff profile fits) so the mailbox can mint for the approver.
- New key store data key `recovery-mailbox` (made on first use outside production; `keys:init` in production).
- The wallet gets `qrcode` 1.5.4 (the portals' version, pure JS) for the code's QR; Sinhala texts of `recovery.*` (wallet and portal)
  need native-speaker review.

## Decision 092: The wallet's bilingual stack is i18next with a lint rule, CLDR Sinhala dates and a reviewer round trip

- **Date:** Tue 15 Dec 2026
- **Sprint:** S5
- **Status:** Accepted (15 Dec 2026)
- **Requirements:** NFR-02 (English and Sinhala), NFR-04 (plain language, accessibility)
- **Related:** Decisions 022, 023, 026
- **Evidence:** `wallet/src/i18n/` (index.ts, plural-rules.ts, pseudo.ts, locales/), `wallet/lint/no-literal-ui-string.cjs`,
  `eslint.config.js`, `wallet/src/lib/format.ts`, `wallet/app.config.ts` (`locales`), `wallet/test/i18n-rules.test.tsx`,
  `scripts/i18n/` (export-review.mjs, import-review.mjs, review-lib.mjs, review.test.mjs), docs/i18n/,
  [mobile-wallet.md](../frontend/mobile-wallet.md) §34, `docs/dev-log/evidence/s4-i18n-guide.md`

### Context

The wallet has been bilingual since Sprint 2 (i18next 27.2.7, react-i18next 18.0.3, expo-localization, 944 keys in `en.ts` / `si.ts`
today, key parity tested). An audit on 15 Dec found the setup sound but its rules unenforced: nothing stopped a literal string in a
screen (eight benchmark report labels were found), dates in Sinhala used ICU's `si-LK` data (traditional month abbreviations such as
"ඉල්" that most readers do not use) and English `en-LK` is month-first, plurals relied on `Intl.PluralRules` being present in Hermes,
the iOS permission texts were English only, and the Sinhala text (marked "needs native-speaker review") had no way to reach a
reviewer and come back safely.

### Options

1. **Keep i18next, add enforcement and tooling** (chosen).
2. **Switch to another library** (react-intl / FormatJS, Lingui, expo-localization + i18n-js).
3. **Lint with `eslint-plugin-i18next`** instead of a rule of our own.

### Decision

- **Library: i18next + react-i18next + expo-localization stay.** Reasons: React Native support without native code (Expo Go), plurals
  from CLDR categories (`_one` / `_other`), `{{interpolation}}` with escaping off for React, the device language from
  expo-localization, and it is testable in Jest without mocks (a real instance, `changeLanguage()`); the portals use the same versions,
  so one set of rules. Switching (option 2) would rewrite 944 keys for no gain; FormatJS's ICU messages would need `Intl` polyfills on
  Hermes as well.
- **Lint: `univault/no-literal-ui-string`** (`wallet/lint/no-literal-ui-string.cjs`, error, on `wallet/app/**` and `wallet/src/**`):
  JSX text with letters, string or template literals in text props (`title`, `label`, `message`, `placeholder`, `accessibilityLabel`,
  `accessibilityHint`, … and names ending in Label / Title / Message / Hint / Text …) and in such object properties, literal branches of
  `?:` / `&&` / `||` there, and literal arguments of `Alert.alert` / `Alert.prompt`. Allow-list (documented in the rule and
  mobile-wallet.md §34.2): the locale files, the benchmark's own texts (`src/benchmark/texts.ts`) and the dev-only fixtures. A rule of
  our own (option 3 refused): the plugin flags every string literal (route names, keys, test ids) and needs a long ignore list, which
  hides real misses; ours knows the wallet's props and is tested with valid / invalid cases.
- **Dates: one helper** (`src/lib/format.ts`): English `en-GB` ("30 Nov 2026", 24-hour; not `en-LK`, which ICU formats month-first),
  Sinhala built from the CLDR Sinhala month names (ජනවාරි … දෙසැම්බර්) and Intl's numeric parts in Asia/Colombo: "2026 නොවැම්බර් 30",
  "12.00"; any `Intl` failure falls back to an ISO UTC string. Counts are interpolated as Western digits (what Sri Lankan Sinhala
  text uses); no separate number helper.
- **Plurals:** i18next's `_one` / `_other` keys, with a minimal `Intl.PluralRules` stand-in (`src/i18n/plural-rules.ts`: English one =
  1, Sinhala one = 0 and 1, per CLDR) installed ONLY when the engine has none.
- **Native texts:** the iOS camera and Face ID permission texts come from `en.nativePrompts` / `si.nativePrompts` through Expo's
  `locales` (the phone's language). Biometric prompt titles come from `t()`; Android's BiometricPrompt Cancel button is the system's own
  text in the phone's language (not settable through expo-secure-store).
- **Accessibility language:** `AppText` sets `accessibilityLanguage` (`si-LK` while Sinhala is shown, `en-LK` otherwise) so screen
  readers choose the right voice.
- **Pseudo-locale `en-XA`** (dev builds only, Settings → Language, never saved): accented and 40 % longer text with brackets, to find
  clipping and untranslated text; `registerPseudoLocale()` throws in a release build.
- **Native review round trip:** `npm run i18n:export-review` writes `docs/i18n/review/wallet-strings.csv` and `.xlsx` (key, English,
  Sinhala, screen, length hint, status, comment); `npm run i18n:import-review` applies `changed` rows only when every placeholder is
  kept, clears review markers for `approved` rows, refuses the rest by line, and imports the result again before writing.

### Reason

- A rule in CI turns "never write literal UI text" from a convention into a failing build; parity, placeholder and plural tests keep
  the two files in step.
- Readers of Sinhala expect the modern month names; building them from CLDR data makes the result the same on every engine (Hermes,
  Node, JSC), which the tests can pin.
- The reviewer works in a spreadsheet, not TypeScript, and cannot break a placeholder or a key by accident.

### Consequences

- A new UI string needs a key in `en.ts` AND `si.ts` (with a review marker), or lint fails.
- Dates in Sinhala no longer follow ICU's data; a change of format is a change of `format.ts` and its tests.
- The Android biometric Cancel text follows the phone's language, not the wallet's (documented limitation).
- The pseudo-locale and Hermes' Intl data have not been checked on a real phone yet (evidence guide).
- The Sinhala text still needs native-speaker review; the package is ready for it.

## Decision 093: Recovery revokes at approval, supersedes on redemption and has no device view

- **Date:** Tue 15 Dec 2026
- **Sprint:** S5
- **Status:** Accepted (15 Dec 2026)
- **Requirements:** FR-WAL-04 (lost-device recovery), FR-ISS-03 (revoke and reissue, as Decision 012), NFR-08 (privacy)
- **Related:** Decisions 012, 018, 021, 027, 035, 085, 086, 087, 091
- **Evidence:** `backend/migrations/0032_recovery_detail_corrections.sql`, `backend/src/services/recovery-cases.service.ts`,
  `backend/src/services/credentials.service.ts` (`recoverWithin()` corrections), `backend/src/routes/recovery-cases.routes.ts`,
  `backend/test/recovery-workflow.test.ts`, `issuer-portal/src/pages/recovery/`, `issuer-portal/src/recovery/`,
  `issuer-portal/test/recovery-cases.test.tsx`, `issuer-portal/e2e/recovery.spec.ts`, docs/security/device-recovery.md §11,
  docs/api/recovery-cases-api.md, [issuer-portal.md](../frontend/issuer-portal.md) §15, `docs/dev-log/evidence/s4-reissue-guide.md`

### Context

The recovery case (Decisions 085–087) worked end to end but staff could not follow it: no queues, no holder, no per-credential view of
the replacement (offer state, issue time, the new key), no timeline in the portal, no way to correct a holder's details that were wrong
on the lost credential, and no report. Three questions needed an answer: when the old credential stops being valid and how the
replacement is linked to it; whether staff should see "the lost device"; and how details are corrected without a second, unaudited path.

### Options

1. **Revoke at redemption** (old valid until the new phone collects): no gap for the holder, but a thief keeps a working credential
   for as long as the holder takes.
2. **Revoke at approval, mark the old credential `superseded` on redemption:** shows "replaced", but hides `device_lost`, needs a
   status change of a final state, and changes nothing for verifiers (revoked ranks above superseded).
3. **Revoke at approval, keep it revoked, link the replacement** (chosen): the replacement's `replaces_credential_id` (stored at
   approval) is the supersession link; the case API reports it (`replacedBy`) once the replacement is collected.

For the device: (a) a device view (group credentials by phone), which needs a device identifier in every credential or wallet request;
(b) **no device view** (chosen): staff choose credentials, all pre-selected.

For corrections: (i) edit the holder first, then open the case (two steps, the replacement still uses the old snapshot); (ii) **corrections
in the approval** (chosen), validated by the schema, applied to the replacement and the holder record in the approval transaction.

### Decision

- **Timing:** approval revokes (`device_lost`) and deactivates the old key at once; the replacement is `pending` with
  `replaces_credential_id`; redemption signs it to the NEW key; the old credential stays `revoked`. Per credential the case shows
  `oldStatus`, `revokedAt`, `offerState` (pending | redeemed | expired), the replacement's `issuedAt` and `keyFingerprint` (first 8
  characters of the RFC 7638 thumbprint) and `replacedBy` once collected.
- **No device view:** a case is a set of credentials. The portal lists the holder's recoverable credentials of this issuer, all
  pre-selected, with the note that UniVault cannot show which phone held a credential.
- **Corrections:** optional `corrections` on approve, per credential: schema fields only, never derived claims or the reference; the
  merged claims and the holder record are validated by the same schema code as issuance; refused → 422 `CORRECTION_INVALID` and the
  approval rolls back. Applied to the replacement and the holder record (version + 1). Audited as `details_corrected` with field NAMES
  only (migration 0032 CHECK) and in `holder_change_events`.
- **Queues, holder summary, export:** queues are status views with counts; holder name / reference search; the holder summary carries
  the ID number's last four characters only (cut in SQL); an admin CSV export of ids, times, statuses, counts, method and staff ids,
  never claims, references or holder data.

### Reason

- A lost phone may be stolen: the earliest safe moment to stop the old credential is the approval of a checked identity, not the
  holder's next step.
- One stored link avoids a second status rule and keeps `device_lost` visible to staff; verifiers already get `credential_revoked`.
- A device identifier would undo per-credential keys (Decision 027) and let credentials be linked to one person; the holder knows what
  was on the phone.
- Corrections in the approval keep four eyes on them and produce a correct replacement in one step, with one audit.

### Consequences

- The holder has no valid credential between approval and collection (minutes in person; up to the offer's life + a refresh
  otherwise).
- A credential the holder forgets stays valid on the lost phone until a later case or a revoke: the portal pre-selects every one to
  make that unlikely.
- `RecoveredCredential` carries `correctedFields`; new endpoints: holder candidates, a credential's claims (admin, case open), export.
- portal-core's `ApiClient` gained `responseType: 'text'` (the CSV).
- Sinhala texts of the new `recovery.*` keys need native-speaker review.

## Decision 094: The portals share one bilingual stack in portal-core, the staff profile keeps the language, and free text accepts Sinhala under the name rule

- **Date:** Wed 16 Dec 2026
- **Sprint:** S5
- **Status:** Accepted (16 Dec 2026)
- **Requirements:** NFR-02 (English and Sinhala), NFR-04 (plain language, accessibility), FR-ISS-01 (holder records)
- **Related:** Decisions 015, 018, 038, 039, 092
- **Evidence:** `portal-core/src/i18n/index.ts`, `portal-core/src/components/LanguageSwitcher.tsx`, `portal-ui/src/LanguageSelect.tsx`,
  `portal-core/src/auth/PortalProvider.tsx`, `portal-core/src/lib/format.ts`, `backend/migrations/0033_staff_preferred_language.sql`,
  `backend/src/routes/auth.routes.ts` (`PATCH /auth/me`), `claims-validation/src/index.ts` (`scriptIssues()`), `docs/schemas/*.schema.json`
  (`x-univault.scriptCheckedFields`), `eslint.config.js`, `scripts/i18n/`, `portal-core/test/language.test.tsx`,
  `issuer-portal/test/i18n.test.tsx`, `issuer-portal/e2e/sinhala.spec.ts`, `backend/test/sinhala-round-trip.test.ts`,
  [portal-i18n.md](../i18n/portal-i18n.md), `docs/dev-log/evidence/s4-issuer-i18n-guide.md`

### Context

The issuer portal has been bilingual since Sprint 1 (i18next, react-i18next, a shared portal-core part merged with each portal's own
texts, parity tests). An audit on 16 Dec found the pieces there but four gaps: (1) nothing stopped a literal string in a portal (the
wallet's rule, Decision 092, covered the wallet only; a scan found no real violation, 24 false positives); (2) the language lived in one
browser only (localStorage), so a staff member's choice did not follow them, and the login page ignored the browser's language;
(3) Sinhala could be typed into names and other free text, but so could a name mixing Latin with Cyrillic look-alikes: the name rule
of verifier names (`mixesScripts()`, Decision 039) was not applied to holder claims; (4) only the wallet's texts could reach the Sinhala
reviewer.

### Options

1. **One i18next namespace per portal with the shared texts merged in (kept)** vs. separate i18next namespaces (`common`, `issuer`)
   loaded side by side.
2. **Preference in localStorage only** vs. **also in the staff profile** (a column and `PATCH /auth/me`).
3. **Holder free text:** a Sinhala-only pattern per field in the schemas; no rule at all; or **the existing name rule over a list of
   free-text fields in each schema** (chosen).

### Decision

- **Shared stack:** portal-core keeps `setupPortalI18n(messages, language, options)` with ONE `translation` namespace built by
  `mergeMessages(shared, own)`; the "common" namespace of the task is portal-core's `sharedEn` / `sharedSi`, the app namespace the
  portal's own files. Separate i18next namespaces were refused: every `t()` would need a namespace prefix or `useTranslation(ns)`, and
  the typed keys and parity tests already give what namespaces would (one test per file pair). `portalI18nOptions()` adds, in
  development only (an inline `import.meta.env.DEV` in `main.tsx`): the pseudo-locale `en-XA` (accented, ~30 % longer, in brackets,
  never saved) and a console warning for a missing key, which is shown in English.
- **Switcher:** portal-ui `LanguageSelect` (app-agnostic, a native `<select>` with a hidden label, each option in its own `lang`),
  used by portal-core's `LanguageSwitcher` (login page) and the Settings radios; `<html lang>` follows every change.
- **Starting language:** a saved choice (`univault.language`), else the browser's `si*` → Sinhala, else English.
- **Staff profile preference:** `organisation_staff.preferred_language` (`en` | `si` | null, migration 0033, CHECK); `GET /auth/me`
  and the login answer carry `preferredLanguage`; `PATCH /auth/me { preferredLanguage }` (strict body, any portal's token) saves it.
  A portal opts in with `PortalConfig.languagePreference` (the issuer portal: yes; the verifier portal: not yet, its staff schema drops
  the field). At sign-in the profile's value is applied once per session; a change made while signed in is saved (Settings says
  "Saved to your profile" or that it failed; the language changes on this browser either way). Signing in never writes the profile by
  itself: a null preference keeps the browser's choice.
- **Formatting:** dates stay portal-core's own Colombo helpers (`formatColomboDateTime(…, { offset: true })` adds "(UTC+05:30)");
  numbers through `Intl` with `si-LK` / `en-LK` when the runtime has them, else `en-GB` (`intlLocale()`).
- **Font:** Noto Sans Sinhala (self-hosted, @fontsource, woff2, `font-display: swap`, SIL OFL 1.1) first under `html:lang(si)`;
  headings get line-height 1.45 for vowel signs.
- **Lint:** `univault/no-literal-ui-string` (the wallet's rule, now also knowing `alt` and `aria-*` text attributes) on every `.tsx` of
  the four portal packages and the portals' own `.ts`; locales excluded; two reviewed inline exceptions (a cva variant named `text`,
  an anomaly label code).
- **Sinhala data entry:** each credential schema lists its free-text claims in `x-univault.scriptCheckedFields` (names, designation,
  department, work location, occupation, employer, public position, address lines and city). `scriptIssues(schema, claims)`
  (`@univault/claims-validation`) applies `mixesScripts()` to them: Sinhala, Tamil and Latin alone or together pass, any other mix is
  `mixedScripts`. The backend (`credential-schemas.ts`) and the issuer portal (`holders/validation.ts`) both append it to the Ajv issues,
  so they still agree (the agreement test has mixed-script cases). IDs, codes and e-mails keep their ASCII patterns and formats.
- **Labels:** claim labels from the portal's locale files; a field without one falls back to the schema's `x-univault.display` name in
  the language (else English), with a development warning.
- **Review package:** `npm run i18n:export-review` writes one sheet per app (`wallet-strings`, `portal-core-strings`,
  `issuer-portal-strings`); `i18n:import-review -- --app <name>` imports into that app's `si.ts`.

### Reason

- A preference that follows the person matters for shared office computers and for staff who use two machines; it is not personal
  data beyond a language code.
- Re-using the name rule gives one definition of "safe text" for verifier names and holder claims, checked in the same place on both
  sides, without blocking any real Sri Lankan name (Sinhala, Tamil, English and their mixes).
- One namespace keeps every existing key and test unchanged; the verifier portal gets the same helpers with no change of behaviour.

### Consequences

- A new free-text claim must be added to `scriptCheckedFields`; a new staff profile field goes through `PATCH /auth/me`'s strict body.
- The verifier portal still keeps the language per browser (TODO: opt in once its staff schema reads the field).
- The pseudo-locale exists in development builds only; the production bundle has no `en-XA` resources.
- The new Sinhala texts (mixed-script message, profile hints, pseudo label) need native-speaker review.
