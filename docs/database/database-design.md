# UniVault Database Design (v1)

**Sprint:** 1 · **Database:** PostgreSQL · **Migrations:** `backend/migrations/0001`–`0031` (section 8)
**Requirements supported:** FR-ISS-01, FR-ISS-02, FR-ISS-03, FR-WAL-05, FR-BAK-01, NFR-08

## 1. Technology decision

| Choice                                                                  | Reason                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL**                                                          | Relational data with real relationships (issuer → holder → credential → offer, reissue chains). The database enforces integrity itself through foreign keys, CHECK constraints and unique indexes, not only application code. `jsonb` stores credential claims, which differ between Employment and KYC. |
| **PGlite** (embedded PostgreSQL, WebAssembly) for development and tests | Genuine PostgreSQL 17 with nothing to install and no native binaries. Data is kept in `backend/.data/` (git-ignored); tests use an in-memory database.                                                                                                                                                   |
| **Hosted PostgreSQL** (e.g. Neon, Supabase) for deployment              | Same SQL and queries; only `DATABASE_URL` changes. Production refuses the embedded database.                                                                                                                                                                                                             |
| **Hand-written SQL migrations**                                         | Reviewable DDL that can be quoted in the report. Each file is applied once, in order, inside a transaction. Edited files are detected by checksum.                                                                                                                                                       |
| **Drizzle ORM** for queries                                             | Typed queries and joins in TypeScript. A test checks the Drizzle definitions match the SQL tables column by column.                                                                                                                                                                                      |

## 2. Entity-relationship diagram

```mermaid
erDiagram
    ORGANISATIONS ||--o{ ISSUER_KEYS : "signs with"
    ORGANISATIONS ||--o{ RECOVERY_CASES : "recovers lost devices in"
    RECOVERY_CASES ||--|{ RECOVERY_CASE_CREDENTIALS : lists
    CREDENTIAL_RECORDS ||--o{ RECOVERY_CASE_CREDENTIALS : "recovered in"
    RECOVERY_CASES ||--o{ HOLDER_KEY_DEACTIVATIONS : deactivates
    RECOVERY_CASES ||--o{ RECOVERY_CASE_EVENTS : "audited by"
    ORGANISATIONS ||--o{ ORGANISATION_STAFF : employs
    ORGANISATIONS ||--o| VERIFIER_PROFILES : "presents itself with"
    ORGANISATIONS ||--o{ VERIFIER_KEYS : "signs requests with"
    ORGANISATIONS ||--o{ ORGANISATION_TEMPLATES : "may ask with"
    ORGANISATION_STAFF |o--o{ ORGANISATION_TEMPLATES : "changed last"
    ORGANISATIONS ||--o{ VERIFICATION_SESSIONS : "asks"
    ORGANISATION_STAFF ||--o{ VERIFICATION_SESSIONS : "started"
    VERIFICATION_SESSIONS ||--|{ VERIFICATION_SESSION_EVENTS : "status history (0018)"
    VERIFICATION_SESSIONS ||--o| VERIFICATION_RESULTS : "ends with (0019)"
    VERIFICATION_RESULTS ||--o| VERIFICATION_DISCLOSURES : "accepted only, encrypted (0019, 0021)"
    VERIFICATION_RESULTS ||--o{ VERIFICATION_RESULT_VIEWS : "viewed by staff (0019)"
    ORGANISATION_STAFF ||--o{ VERIFICATION_RESULT_VIEWS : "viewed"
    ORGANISATIONS |o--o{ VERIFICATION_RESULTS : "issued the credential"
    VERIFICATION_EVENT_CHAINS ||--o{ VERIFICATION_EVENTS : "hash chain (0024)"
    ORGANISATIONS |o--o{ VERIFICATION_EVENTS : "analytics / audit"
    VERIFICATION_SESSIONS |o--o{ VERIFICATION_EVENTS : "of the session"
    ORGANISATIONS ||--o{ ORGANISATION_TEMPLATE_EVENTS : "template history"
    ORGANISATION_STAFF |o--o{ ORGANISATION_TEMPLATE_EVENTS : "enabled / disabled"
    ORGANISATIONS ||--o{ VERIFIER_PROFILE_CHANGE_EVENTS : "profile changes (names only)"
    ORGANISATIONS ||--o{ VERIFIER_VERIFICATION_EVENTS : "verified / unverified"
    ORGANISATION_STAFF ||--o{ VERIFIER_PROFILE_CHANGE_EVENTS : "changed"
    ORGANISATIONS ||--o{ HOLDERS : "keeps records of"
    ORGANISATIONS ||--o{ CREDENTIAL_RECORDS : issues
    HOLDERS ||--o{ CREDENTIAL_RECORDS : "receives"
    HOLDERS ||--o{ HOLDER_CHANGE_EVENTS : "changes (names only)"
    ORGANISATION_STAFF ||--o{ HOLDER_CHANGE_EVENTS : "changed"
    ISSUER_KEYS |o--o{ CREDENTIAL_RECORDS : "signed"
    CREDENTIAL_RECORDS |o--o| CREDENTIAL_RECORDS : "replaces (reissue)"
    CREDENTIAL_RECORDS ||--o{ CREDENTIAL_OFFERS : "offered via"
    CREDENTIAL_OFFERS ||--o| ISSUANCE_ACCESS_TOKENS : "code buys"
    ORGANISATIONS ||--o{ ISSUANCE_NONCES : "hands out"
    ORGANISATIONS ||--o{ ISSUANCE_DPOP_NONCES : "hands out"
    CREDENTIAL_RECORDS ||--|{ CREDENTIAL_STATUS_EVENTS : "history"
    ORGANISATIONS ||--o{ CREDENTIAL_STATUS_EVENTS : "scopes"
    ORGANISATION_STAFF |o--o{ HOLDERS : "created"
    ORGANISATION_STAFF |o--o{ CREDENTIAL_RECORDS : "created / revoked / superseded"
    ORGANISATION_STAFF |o--o{ CREDENTIAL_OFFERS : "created"
    ORGANISATION_STAFF |o--o{ CREDENTIAL_STATUS_EVENTS : "changed status"

    ORGANISATIONS {
        text id PK "e.g. employer-a"
        text name
        issuer_type issuer_type "employer | bank; set exactly when can_issue (0013)"
        text email_domain
        boolean can_issue "0013, default true"
        boolean can_verify "0013, default false"
    }
    VERIFIER_PROFILES {
        text organisation_id PK "0013, FK"
        text display_name
        text website "https, optional"
        text display_name_si "0014"
        text legal_name "0014"
        text business_registration_no "0014, not published"
        text privacy_policy_url "0014, https"
        text purpose "was description"
        text contact_email "0014, not published"
        verification_status verification_status "0014: unverified | verified"
        timestamptz verified_at "set exactly when verified"
    }
    VERIFIER_KEYS {
        text kid PK "0014, RFC 7638 thumbprint"
        text organisation_id FK
        text alg "ES256"
        jsonb public_jwk "public key only"
        issuer_key_status status "active | retired"
    }
    PLATFORM_KEYS {
        text kid PK "0014"
        jsonb public_jwk "public key only"
        issuer_key_status status "active | retired"
    }
    VERIFIER_PROFILE_CHANGE_EVENTS {
        uuid id PK "0014, append-only"
        text organisation_id FK
        uuid staff_id FK
        text_array changed_fields "names only"
        timestamptz created_at
    }
    VERIFIER_VERIFICATION_EVENTS {
        uuid id PK "0014, append-only"
        text organisation_id FK
        verification_status to_status
        text cause "cli | profile_changed | seed"
        text operator "set exactly for cli"
        timestamptz created_at
    }
    ORGANISATION_TEMPLATES {
        text organisation_id PK,FK "0015"
        text template_id PK "of a template in code"
        boolean enabled "no row = not enabled"
        uuid updated_by FK "NULL: the seed"
        timestamptz updated_at
    }
    ORGANISATION_TEMPLATE_EVENTS {
        uuid id PK "0016, append-only"
        text organisation_id FK
        text template_id
        boolean enabled
        uuid staff_id FK "NULL: the seed"
        timestamptz created_at
    }
    VERIFICATION_SESSIONS {
        uuid id PK "0017; no holder data"
        text organisation_id FK
        uuid staff_id FK
        text template_id
        integer template_version
        text request_handle_hash UK "SHA-256"
        text nonce_hash UK "SHA-256, of the newest request"
        text state UK
        text status "0018: eight states, expired stored lazily"
        integer version "0018, +1 per change"
        smallint fetches "0 to 3"
        timestamptz expires_at
        timestamptz request_retrieved_at "0018, was fetched_at"
        timestamptz response_received_at "0018"
        text outcome_reason_code "0018"
        timestamptz completed_at "final states"
    }
    VERIFICATION_SESSION_EVENTS {
        uuid id PK "0018, append-only"
        uuid session_id FK
        text organisation_id FK
        text from_status "NULL only for creation"
        text to_status
        text reason_code "fixed codes"
        timestamptz created_at
    }
    VERIFICATION_RESULTS {
        uuid session_id PK,FK "0019, append-only"
        text organisation_id FK
        text outcome "accepted | rejected"
        jsonb checks "five checks: ids, statuses, codes only"
        text first_failure_code
        text credential_type
        text issuer_org_id FK
        timestamptz verified_at
        timestamptz retention_expires_at "accepted only"
        text status_result "0023"
        text status_source "0023: live | cached | signed_list"
        timestamptz status_checked_at "0023"
        integer status_age_seconds "0023"
        integer status_max_age_seconds "0023"
    }
    VERIFICATION_DISCLOSURES {
        uuid session_id PK,FK "0019, accepted results only"
        text organisation_id FK
        text ciphertext "0021: v1.kid.iv.ct (AES-256-GCM)"
        timestamptz created_at
        timestamptz expires_at "purged after 24 h"
    }
    VERIFICATION_RESULT_VIEWS {
        uuid id PK "0019, append-only"
        uuid session_id FK
        text organisation_id FK
        uuid staff_id FK
        text_array claim_names "names only"
        text disclosures "0021: shown | none | expired | unavailable"
        timestamptz viewed_at
    }
    VERIFICATION_EVENT_CHAINS {
        text chain_key PK "0024: platform | org:<id>"
        bigint last_seq "head of the chain"
        text last_hash "SHA-256 hex"
        bigint checkpoint_seq "after a purge"
        text checkpoint_hash
    }
    VERIFICATION_EVENTS {
        uuid id PK "0024, append-only, hash-chained"
        text chain_key FK
        bigint chain_seq "1, 2, 3 ... per chain"
        timestamptz occurred_at
        text event_type "11 types"
        text org_id FK "NULL: platform chain"
        uuid session_id FK
        text template_id
        integer template_version
        text credential_type "urn:..."
        text issuer_org_id FK
        text outcome
        text_array reason_codes "fixed codes, max 10"
        text status_result
        integer status_age_seconds
        integer fetch_after_create_ms
        integer response_after_fetch_ms
        integer verification_duration_ms
        integer handling_ms "0025, schema v2"
        integer request_object_ms "0025, schema v2"
        smallint request_fetch_count
        text device_platform "android | ios | unknown"
        text wallet_version "x.y.z"
        text network_hint "HMAC, daily key, 32 hex"
        integer credential_verifications_1h "0026, schema v3"
        integer credential_distinct_verifiers_1h "0026, schema v3"
        boolean device_unrecognised "0026, schema v3"
        integer org_distinct_credentials_1h "0027, schema v4"
        integer org_seconds_since_last_session "0027, schema v4"
        uuid scored_event_id "0028, anomaly_scored only (no FK)"
        text anomaly_status "0028: scored | not_scored (anomaly_scored only)"
        double anomaly_score "0028, + label, threshold, model, contract, reasons, reason, latency, scored_at"
        smallint schema_version "1 to 5"
        text prev_hash
        text event_hash "SHA-256 of canonical JSON + prev_hash"
    }
    ISSUER_KEYS {
        text kid PK "RFC 7638 thumbprint"
        text issuer_id FK
        text alg "RS256"
        jsonb public_jwk "public key only"
        issuer_key_status status "active | retired"
        timestamptz retired_at
        timestamptz compromised_at "0022, retired keys only, final"
    }
    ORGANISATION_STAFF {
        uuid id PK
        text organisation_id FK "0013, was issuer_id"
        text email UK "case-insensitive"
        text password_hash "scrypt"
        issuer_portal_role issuer_role "0013: issuer_admin | issuer_officer | NULL"
        verifier_portal_role verifier_role "0013: verifier_admin | verifier_officer | NULL"
        boolean is_active
        timestamptz last_login_at
        integer failed_login_attempts "0002, >= 0"
        timestamptz locked_until "0002, lockout"
    }
    HOLDERS {
        uuid id PK
        text issuer_id FK
        holder_record_type record_type "employee | customer"
        text external_ref "unique per issuer"
        text full_name
        jsonb claims "subject claims"
        text subject_ref "test data only"
        uuid created_by_staff_id FK "0003, audit"
    }
    CREDENTIAL_RECORDS {
        uuid id PK "= credential jti"
        text issuer_id FK
        uuid holder_id FK
        credential_type credential_type
        credential_status status "pending | valid | revoked | superseded"
        jsonb claims_snapshot
        text issuer_kid FK
        text holder_key_thumbprint "wallet key (cnf); status subscriptions"
        timestamptz issued_at
        timestamptz expires_at
        timestamptz revoked_at "set iff revoked"
        text revocation_reason "set iff revoked"
        uuid revoked_by_staff_id FK "0005"
        timestamptz superseded_at "0005, set iff superseded"
        uuid superseded_by_staff_id FK "0005"
        uuid replaces_credential_id FK "unique, not itself"
        uuid created_by_staff_id FK
    }
    CREDENTIAL_OFFERS {
        uuid id PK
        uuid credential_id FK
        text pre_authorized_code_hash UK "SHA-256, never the code"
        timestamptz expires_at
        timestamptz redeemed_at
        text redeemed_wallet_thumbprint
        integer failed_attempts "refused requests with this code"
        timestamptz code_redeemed_at "0009, code exchanged for a token"
        timestamptz invalidated_at "0004 newer offer; revoke or reissue"
        text invalidation_reason "0008 replaced | cancelled | credential_revoked | credential_superseded"
        uuid created_by_staff_id FK
    }
    ISSUANCE_ACCESS_TOKENS {
        uuid id PK "0009"
        uuid offer_id FK "unique: one token per offer"
        text token_hash UK "SHA-256, never the token"
        timestamptz expires_at "300 s"
        timestamptz used_at "credential issued"
        text dpop_jkt "0010, key thumbprint"
        smallint deliveries "0011, 0 to 3"
    }
    ISSUANCE_DPOP_NONCES {
        text nonce_hash PK "0010, SHA-256"
        text issuer_id FK
        timestamptz expires_at "300 s"
    }
    ISSUANCE_DPOP_PROOFS {
        text proof_hash PK "0010, SHA-256 of thumbprint and jti"
        timestamptz expires_at "at most 2 minutes"
    }
    ISSUANCE_NONCES {
        text nonce_hash PK "0009, SHA-256"
        text issuer_id FK
        timestamptz expires_at "300 s"
    }
    CREDENTIAL_ACTIVITY {
        bigint id PK "0026, identity"
        text activity_hash "HMAC, daily key, 64 hex"
        text org_id FK
        timestamptz occurred_at "purged after 24 h"
    }
    RECOVERY_CASES {
        uuid id PK
        text org_id FK
        text status "opened | approved | completed | cancelled | expired"
        text identity_check_method "fixed list"
        text identity_check_reference "3-48, no e-mail, NIC or phone"
        uuid opened_by FK
        uuid approved_by FK "<> opened_by"
        timestamptz expires_at
    }
    RECOVERY_CASE_CREDENTIALS {
        uuid case_id PK
        uuid credential_id PK
        text old_holder_key_thumbprint "RFC 7638"
        uuid replacement_credential_id UK
        uuid replacement_offer_id FK
        timestamptz redeemed_at
    }
    HOLDER_KEY_DEACTIVATIONS {
        text key_thumbprint PK "RFC 7638"
        text org_id FK
        uuid case_id FK
        text reason "device_lost"
    }
    RECOVERY_CASE_EVENTS {
        bigint id PK "written order"
        uuid case_id FK
        text event_type "11 types"
        uuid staff_id FK "NULL: wallet or clock"
        uuid_array credential_ids "at most 50"
        int item_count
    }
    CREDENTIAL_STATUS_EVENTS {
        uuid id PK "0005, append-only"
        uuid credential_id FK "with issuer_id"
        text issuer_id FK
        credential_status from_status "NULL only for creation"
        credential_status to_status
        text reason
        text note "max 500, never logged"
        uuid staff_id FK "NULL = wallet-driven"
        timestamptz created_at
    }
```

`issuers` is a **view** of the organisations with `can_issue` (migration 0013, section 3.1). The `issuer_id` columns
reference `organisations (id)`: the organisation in its role as issuer.

## 3. Tables

| Table                            | Purpose                                                                                                     | Key rules enforced by the database                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organisations`                  | Every organisation (table `issuers` until migration 0013)                                                   | ID format `^[a-z0-9-]{3,40}$`; `can_issue` and/or `can_verify`; `issuer_type` (enum) set exactly when `can_issue`                                                                                                                                                                                                                                                                                                                                             |
| `issuers` (view)                 | The organisations that may issue; read by every issuer lookup                                               | `WHERE can_issue` with check option                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `verifier_profiles`              | How a verifier presents itself to holders, and whether UniVault has verified it (migrations 0013, 0014)     | One per organisation, only of one with `can_verify` (trigger); no `<` or `>` in texts; https addresses without user name, query or fragment; `verified_at` exactly when `verified`                                                                                                                                                                                                                                                                            |
| `verifier_profile_change_events` | Who changed which fields of a profile                                                                       | Only the known field names (CHECK), so no value can be stored; append-only (trigger)                                                                                                                                                                                                                                                                                                                                                                          |
| `verifier_verification_events`   | Every change of the verification status                                                                     | `operator` exactly for `cli`; an edit can only take it away; append-only                                                                                                                                                                                                                                                                                                                                                                                      |
| `verifier_keys`, `platform_keys` | PUBLIC ES256 keys of verifiers and of the platform                                                          | P-256 JWK with the row's kid and no `d`; one active per verifier / at all (partial unique index); `retired_at` exactly when retired                                                                                                                                                                                                                                                                                                                           |
| `organisation_templates`         | Which verification templates an organisation uses (migration 0015, Decision 040)                            | One row per organisation and template; only an organisation with `can_verify` (trigger); an id only (CHECK), never what is asked for                                                                                                                                                                                                                                                                                                                          |
| `organisation_template_events`   | Every time a template was enabled or disabled (migration 0016)                                              | Append-only (trigger); only an organisation with `can_verify` (trigger); an id only (CHECK)                                                                                                                                                                                                                                                                                                                                                                   |
| `verification_sessions`          | Presentation requests of verifiers (migration 0017, Decision 041). **No holder data**                       | Hashes of handle and nonce; `nonce_hash`, `fetched_at` and `fetches > 0` together; `completed_at` exactly for verified, rejected, cancelled; at most 3 fetches; only an organisation with `can_verify` (trigger)                                                                                                                                                                                                                                              |
| `verification_session_events`    | Append-only status history of every verification session (migration 0018, Decision 042)                     | `from_status` NULL exactly for creation (`→ pending`); the eight states only; a fixed reason code pattern; append-only (trigger); index `(session_id, created_at)`                                                                                                                                                                                                                                                                                            |
| `verification_results`           | The result of every checked presentation (migration 0019, Decision 043; status evidence 0023, Decision 061) | Checks as ids, statuses and codes only (`verification_checks_valid()`: exactly the five checks, no other keys); accepted ⇔ all five passed ⇔ no first failure ⇔ a retention time; status evidence complete or absent, stale ⇒ age > limit, active ⇒ age ≤ limit, accepted ⇒ active (`NOT VALID`); append-only; the advisory anomaly result (0028, Decision 083): all ten `anomaly_*` fields null (older results) or a valid set, written once with the result |
| `verification_disclosures`       | The disclosed claims of an ACCEPTED result, for 24 hours (migrations 0019, 0021, Decision 050)              | Composite FK `(session_id, outcome)` with `outcome = 'accepted'`, so a rejected result can have none; `ciphertext` must look like `v1.<kid>.<iv>.<ct>` (AES-256-GCM, no plaintext column); `expires_at > created_at`, purged by the application (index on `expires_at`)                                                                                                                                                                                       |
| `verification_result_views`      | Every time a staff member opened a result (migration 0019)                                                  | Claim NAMES only (≤ 20, name pattern); `disclosures` = shown \| none \| expired \| unavailable (0021); append-only                                                                                                                                                                                                                                                                                                                                            |
| `verification_event_chains`      | The head of each verification-event hash chain (migration 0024, Decision 064)                               | One row per chain: `platform` or `org:<id>`; `last_seq` / `last_hash` together; `checkpoint_seq ≤ last_seq`, `checkpoint_hash` set exactly when `checkpoint_seq > 0`; locked (`FOR UPDATE`) by every insert of an event                                                                                                                                                                                                                                       |
| `verification_events`            | Analytics and audit events of verifications, no personal data (migration 0024, Decisions 062–064)           | See section 3.2: an allow-list of columns, each limited by a CHECK; append-only except the purge function; `UNIQUE (chain_key, chain_seq)`; indexes `(org_id, occurred_at)` and `(event_type, occurred_at)`                                                                                                                                                                                                                                                   |
| `issuer_keys`                    | RS256 **public** keys (private keys stay encrypted on disk)                                                 | `kid` is a 43-character thumbprint and must equal the JWK's `kid`; **only one active key per issuer** (partial unique index); a retired key must record `retired_at`; `compromised_at` only on a retired key, at or after `created_at`, and final (trigger, migration 0022)                                                                                                                                                                                   |
| `organisation_staff`             | Portal users (table `issuer_staff` until migration 0013)                                                    | Email unique regardless of case; only scrypt hashes accepted (no plain-text passwords); `failed_login_attempts` counts consecutive failures (never negative) and `locked_until` holds a temporary lockout (migration 0002); `issuer_role` and `verifier_role`, at least one set, only where the organisation has the capability (trigger); `preferred_language` `en`                                                                                          | `si` | null (migration 0033, CHECK; Decision 094) |
| `holders`                        | An issuer's employee or customer record                                                                     | `external_ref` unique per issuer; the same person at two issuers is two rows; `claims` must be a JSON object; `created_by_staff_id` records which staff member created the record (migration 0003, set to NULL if that staff member is deleted); `version` (integer, from 1, up by one with every change: optimistic concurrency, migration 0012)                                                                                                             |
| `holder_change_events`           | Who changed which fields of a holder record (migration 0012, Decision 035)                                  | `changed_fields` text[]: 1 to 50 claim **names** (a CHECK refuses anything that is not a name); staff member and time; belongs to the holder's own issuer (composite foreign key); append-only (trigger)                                                                                                                                                                                                                                                      |
| `credential_records`             | One row per credential (`id` = `jti`)                                                                       | See section 4                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `credential_offers`              | Pre-authorised offers behind the QR code                                                                    | Only a SHA-256 hash of the code is stored, unique; it cannot be created already expired; redemption time and wallet key are recorded together; `invalidated_at` is set when a newer offer replaces it or the credential is revoked or reissued, and an offer can never be both redeemed and invalidated (migration 0004); `invalidation_reason` says why, set exactly when `invalidated_at` is (migration 0008)                                               |
| `credential_status_events`       | Append-only status history of every credential (migration 0005, Decision 012)                               | A trigger refuses UPDATE and DELETE; composite FK `(credential_id, issuer_id)` → `credential_records (id, issuer_id)`, so an event's issuer is always its credential's issuer; `from_status` is NULL exactly for creation (`→ pending`) and differs from `to_status`; `note` ≤ 500 characters; `staff_id` is `ON DELETE RESTRICT` (a staff member with history cannot be deleted); index on `(credential_id, created_at)`                                     |
| `issuance_access_tokens`         | OpenID4VCI access tokens (migration 0009)                                                                   | SHA-256 hash only, unique; `offer_id` UNIQUE (one token per offer), `ON DELETE CASCADE`; cannot be created already expired; `used_at` set at the first delivery, `deliveries` counts them (0–3, migration 0011)                                                                                                                                                                                                                                               |
| `issuance_nonces`                | Unused `c_nonce` values (migration 0009)                                                                    | SHA-256 hash only (primary key); belongs to one issuer; deleted when used, expired ones deleted by the next nonce request; index on `expires_at`                                                                                                                                                                                                                                                                                                              |
| `issuance_dpop_nonces`           | Server-provided DPoP nonces (migration 0010, Decision 031)                                                  | SHA-256 hash only; belongs to one issuer; usable until it expires, then deleted by the next one                                                                                                                                                                                                                                                                                                                                                               |
| `issuance_dpop_proofs`           | DPoP proofs already used (migration 0010)                                                                   | SHA-256 of key thumbprint and `jti` (primary key: one atomic INSERT detects a replay); deleted when the proof would be too old                                                                                                                                                                                                                                                                                                                                |
| `recovery_cases`                 | Lost-device recovery cases of an issuer (migration 0029, Decision 085). **No personal data**                | Status `opened`/`approved`/`completed`/`cancelled`/`expired` with the fields of each set exactly (CHECKs); method from a fixed list; reference 3–48 characters, no `@`, no 9+ digits, no old NIC; `approved_by <> opened_by` (four eyes); staff of the same organisation (composite FKs); trigger: only the allowed transitions, final states and opening fields never change; no DELETE                                                                      |
| `recovery_case_credentials`      | The credentials of a case (migration 0029)                                                                  | PK `(case_id, credential_id)`; credential of the case's organisation (composite FK); the OLD key thumbprint (43 base64url); replacement and its offer; `case_active` kept by a trigger, partial UNIQUE index: one open or approved case per credential; replacement UNIQUE                                                                                                                                                                                    |
| `holder_key_deactivations`       | Holder keys deactivated by a recovery case (migration 0029, Decision 086)                                   | RFC 7638 thumbprint (PK), organisation, case, time, reason `device_lost`; append-only (trigger); read by issuance, verification and the live channel                                                                                                                                                                                                                                                                                                          |
| `recovery_case_events`           | The recovery audit (migration 0029)                                                                         | Eleven event types (CHECK); staff id NULL exactly for the wallet / clock events; credential ids ≤ 50; `keys_deactivated` has a count and no ids; identity id (written order); append-only (trigger). Never the reference                                                                                                                                                                                                                                      |
| `recovery_requests`              | A new phone's recovery request mailbox (migration 0031, Decision 091). **No identity data**                 | Random id; `public_code` UNIQUE (CHECK `RQ-XXXX-XXXX`, Crockford base32); the request's PUBLIC JWK (CHECK: EC P-256, no `d`) and its thumbprint (UNIQUE); status `open`/`fulfilled`/`cancelled`/`expired`; created / expires (CHECK after) / last polled / closed (set exactly when not open, CHECK); partial index of open requests by expiry                                                                                                                |
| `recovery_case_requests`         | Case → request links (migration 0031)                                                                       | PK `case_id` (a case links at most one request); `request_id`; `linked_at`. A request may link cases of several issuers                                                                                                                                                                                                                                                                                                                                       |
| `recovery_request_offers`        | The current offer of each case credential for the request (migration 0031)                                  | PK `(case_id, credential_id)` → `recovery_case_credentials`; request (ON DELETE CASCADE); offer (→ `credential_offers`); `sealed_offer` (CHECK `v1.<kid>.<iv>.<ct>`: AES-256-GCM with the data key `recovery-mailbox`, AAD = request + credential); attached / collected times. Deleted when the request closes                                                                                                                                               |
| `recovery_request_events`        | The request audit (migration 0031)                                                                          | Seven event types (CHECK); case and organisation exactly for link / attach / collect; staff exactly for `request_linked`; item count; append-only (trigger). Never the code, key or an offer                                                                                                                                                                                                                                                                  |
| `flagged_event_reviews`          | Staff reviews of flagged verification events (migration 0030, Decision 089). **No free text**               | `event_id` (a verification event; NO foreign key: the event purge must not be blocked), organisation, staff of the same organisation (composite FK), `decision` `legitimate`/`concern`, `category` from a fixed list that must match the decision (CHECK), `reviewed_at`; identity id = written order (the latest review counts); append-only (trigger refuses UPDATE / DELETE / TRUNCATE)                                                                    |
| `schema_migrations`              | Applied migrations and checksums                                                                            | Created by the migration runner                                                                                                                                                                                                                                                                                                                                                                                                                               |

### 3.1 Organisations, capabilities and staff (migration 0013, Decision 037)

- **Renamed, not copied:** `ALTER TABLE … RENAME` changes the catalogue only. Ids, rows, foreign keys, indexes and triggers stay; constraint and index
  names of earlier migrations keep their names (`issuers_pkey`, `issuer_staff_email_unique`). A test compares every table before and after.
- **`issuer_role`** is the old `role` with its type changed (`admin` → `issuer_admin`, `officer` → `issuer_officer`); not an UPDATE, so `updated_at` is kept.
- **View `issuers`:** exactly the columns of the old table. Anything that looks an issuer up reads it, so an organisation that only verifies does not exist there. A new
  column that issuer code needs must be added to the view in the same migration.
- **Triggers:** `issuer_keys`, `holders` and `credential_records` refuse an organisation that may not issue; `verifier_profiles` one that may not verify;
  `organisation_staff` a role without the capability.

### 3.2 Verification events (migration 0024, Decisions 062–064)

`verification_events` is the dataset of the Sprint 4 anomaly service and an audit trail of verifications. It is
described field by field in [docs/analytics/verification-events.md](../analytics/verification-events.md) and its
privacy rules in [docs/security/verification-events.md](../security/verification-events.md).

- **Written only by `recordEvent()`** (`backend/src/services/verification-events.ts`), which builds the row from an
  explicit list of columns. A state change of a session writes its event in the SAME transaction
  (`verification-session-lifecycle.ts`); a refused submission without a session (or before the session is known)
  is written in a transaction of its own and can never change the answer.
- **Never stored:** claim names or values, disclosures, `vp_token`, KB-JWT, nonce, OpenID4VP `state`, request handle,
  credential id, holder key or `cnf` thumbprint, the raw IP address, the raw User-Agent, staff free text. Every
  column is a fixed code, a number, an id of an organisation, session or template, or a keyed hash.
- **CHECKs** (all named `verification_events_*`): `event_type` one of 11; `outcome` fixed per type
  (`IS NOT DISTINCT FROM`, so a NULL cannot slip through); `submission_refused` has exactly one of the six refusal
  codes; at most 10 reason codes of the code pattern, no NULL element; `credential_type` `^urn:[A-Za-z0-9:._-]{1,190}$`;
  `device_platform` android \| ios \| unknown, and `wallet_version` (x.y.z) only with android or ios
  (`COALESCE(..., false)`: a CHECK that is NULL passes); `network_hint` 32 hex characters; timings ≥ 0; fetch count
  0–10; `schema_version` 1–4 (0025, 0026, 0027); `handling_ms` / `request_object_ms` ≥ 0 and only in version 2 rows (0025); the credential counts both or neither, 1–1 000 000,
  distinct ≤ total, only on `verified` / `rejected`, and `device_unrecognised` known exactly when `device_platform` is, true for `unknown`, all three only in version 3 rows
  (0026); `verification_events_org_context` (0027): in version 4 rows `org_distinct_credentials_1h` is 0–1 000 000 and never null,
  `org_seconds_since_last_session` null or 0–315 360 000, and an event without an organisation has 0 and null; older rows hold neither;
  a session event always has an organisation; the chain key is the organisation's. Migration 0028 (Decision 083): `event_type` also
  `anomaly_scored`, which may have no session; `verification_events_anomaly`: an `anomaly_scored` row needs schema version ≥ 5, a
  `scored_event_id`, no reason codes, template, credential type, issuer, status, device, network hint or fetch count, and a valid anomaly
  field set (`anomaly_fields_valid()`: scored = label is `score >= threshold`, score 0–1, threshold in (0, 1), model and reason name
  patterns, ≤ 5 reasons, contract 1.0–1.2, latency ≥ 0; not_scored = one of ten reasons and no score fields); every other type has
  none of them; `schema_version` 1–5.
- **Hash chain:** `event_hash` = SHA-256 of the canonical JSON of the row (fixed field order) and `prev_hash` (the version 2 fields `handling_ms` and `request_object_ms` only for rows of version 2 or later, so rows written before 0025 verify unchanged; likewise the version 3, 4 and 5 fields, the last being `scored_event_id` and the anomaly fields); one
  chain per organisation, `platform` for events without one. `chain_seq` and `prev_hash` come from
  `verification_event_chains`, read with `SELECT … FOR UPDATE`, so concurrent inserts are serialised per chain.
- **Append-only:** trigger `verification_events_append_only()` refuses UPDATE, DELETE and TRUNCATE. The ONE exception is
  `purge_verification_events(cutoff)`, which sets the transaction-local flag `univault.verification_event_purge`,
  deletes each chain's events older than the cutoff (a prefix of the chain only) and moves the chain's checkpoint to
  the last deleted event's hash, so the remaining chain still verifies. Retention:
  `VERIFICATION_EVENT_RETENTION_DAYS` (default 180), run by the existing purge scheduler.

### 3.3 Credential activity (migration 0026, Decision 071)

`credential_activity (id, activity_hash, org_id, occurred_at)`: one row per presentation whose credential passed the issuer signature
and integrity checks. `activity_hash` = HMAC-SHA-256 of `<issuerId>|<jti>` with a daily key (HKDF of the key store data key
`credential-activity` with the UTC date); CHECK 64 hex. Indexes `(activity_hash, occurred_at)` (the counts) and `(occurred_at)` (the
purge). Written and read only by `credential-activity.ts`; rows older than 24 h are purged lazily, at start-up and by the scheduler.
**Never exported, never returned by an API, never copied into an event**: the event gets the two counts only
([docs/security/credential-activity.md](../security/credential-activity.md)). Not part of the hash chain (it is not an audit record).
Index `credential_activity_org_time (org_id, occurred_at)` (migration 0027) serves `org_distinct_credentials_1h`: the event stores
only the COUNT of an organisation's distinct hashes in the last hour (Decision 075), never a hash.

### 3.4 Lost-device recovery (migration 0029, Decisions 085–087)

A case belongs to one organisation and lists 1–20 of its credentials. Approval (one transaction) revokes each credential with reason
`device_lost` (a value only the recovery service writes; not in the API's revoke reasons), writes its old key thumbprint to
`holder_key_deactivations`, creates a pending replacement (`replaces_credential_id` = the old credential, same claims snapshot, type and
expiry) and an offer, and records both in `recovery_case_credentials`. The wallet's first delivery of a replacement sets `redeemed_at`;
the last one completes the case. `recovery_case_events` is the audit (types, staff ids, credential ids, counts); the identity-check
reference lives in `recovery_cases` only ([device-recovery.md](../security/device-recovery.md)).

### 3.6 Recovery requests (migration 0031, Decision 091)

A NEW phone's request is a pseudonymous mailbox: its id, public code and PUBLIC key, nothing about the holder. Staff link a case to
it by the code (`recovery_case_requests`); approval and refresh write the replacement's offer, SEALED, into `recovery_request_offers`
in the approval's transaction; a poll proven by the request key opens it (or mints a new offer when it expired). Closing the request
(holder cancel, fulfilment, expiry by the purge scheduler) deletes its sealed offers; the request row and its audit stay. Replays of
the poll proof are refused through `issuance_dpop_proofs` (the same table as issuance DPoP proofs). See
[device-recovery.md §10](../security/device-recovery.md#10-the-holders-side-the-recovery-request-decision-091).

### 3.5 Reviews of flagged activity (migration 0030, Decision 089)

The activity check flags an event by an `anomaly_scored` row (label `suspicious`) in the organisation's chain. Staff review the EVENT,
not the score: `flagged_event_reviews.event_id` = the scored event (`session_created`, `verified`, `rejected`, `submission_refused`).
The verification events are hash-chained and append-only, so a review cannot be a column there; it is a row of its own table, never
in the hash chain. Several reviews of one event are kept; the one with the highest id is shown and exported. Categories per decision:
`legitimate` → `known_busy_period`, `staff_testing`, `system_issue`, `other`; `concern` → `suspected_misuse`, `system_issue`, `other`.
Indexes `(event_id, id DESC)` (latest review) and `(org_id, reviewed_at)`. A review whose event was purged (180 days) stays as a label
without its event.

## 4. Credential lifecycle and status

```mermaid
stateDiagram-v2
    [*] --> pending: issue (POST /credentials) or reissue (new replacement)
    pending --> valid: signCredential() at wallet redemption
    pending --> revoked: revoke (admin)
    valid --> revoked: revoke (admin)
    valid --> superseded: reissue (officer/admin)
    revoked --> [*]
    superseded --> [*]
```

**`expired` is computed, not stored.** The diagram shows the stored statuses only (the
`credential_status` enum). A `valid` credential whose `expires_at` has passed
(`now >= expires_at`) is reported as `expired` by `effectiveStatus()` in
`backend/src/services/credential-status.ts`, which the public status endpoint and the
portal's `effectiveStatus` field both use (precedence revoked > superseded > expired >
valid). Nothing ever writes `expired` to the database, so no job is needed to keep it
up to date. `expires_at` is stored in whole seconds, so it equals the SD-JWT `exp`.

| Status       | Meaning                                        | Required fields (CHECK constraints, migration 0005)                                                                                                            |
| ------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pending`    | Created by staff, offered, not yet in a wallet | No signing data, no revocation or supersede data                                                                                                               |
| `valid`      | Signed and delivered to the wallet             | `issued_at`, `issuer_kid`, `holder_key_thumbprint` (all three); `expires_at > issued_at`                                                                       |
| `revoked`    | Withdrawn by the issuer                        | `revoked_at` and `revocation_reason`; `revoked_by_staff_id` (NULL only if that staff member was deleted). Signing data only if it was revoked after redemption |
| `superseded` | Replaced by a reissued credential              | Signing data, `superseded_at` and `superseded_by_staff_id`; exactly one newer record points to it                                                              |

Revocation columns are NULL for every other status, and `superseded_at` /
`superseded_by_staff_id` are NULL unless `superseded`
(`credential_records_revocation_fields`, `credential_records_supersede_fields`,
`credential_records_signing_fields`). Migration 0005 replaced two 0001 rules:
"anything past pending was signed" (a pending credential can now be revoked
unsigned) and "revoked or superseded ⇒ `revoked_at`".

**Reason values (migration 0006).** `credential_records.revocation_reason` must be
one of the API's revocation reasons (`details_changed`, `employment_ended`,
`relationship_ended`, `wallet_lost_or_compromised`, `issued_in_error`, `other`),
and `credential_status_events.reason` one of the revocation or reissue reasons
(adds `validity_extension`), or NULL (`credential_records_revocation_reason_value`,
`credential_status_events_reason_value`). Both CHECKs were added `NOT VALID`:
rows stored earlier with free-text reasons are not checked and survive, while
every new row is. PostgreSQL would also check an UPDATE of an old row, but
revoked and superseded rows are final and events are append-only, so old rows
are never updated. A new reason needs a new migration (drop and re-add the
CHECK, again `NOT VALID`).

**Reissue (FR-ISS-03, Decision 012).** In one transaction:

1. The old record becomes `superseded` immediately.
2. A new `pending` record is created from the holder's current record, with
   `replaces_credential_id` = the old ID.
3. The old record's open offers are invalidated, and both changes are written to
   `credential_status_events`.

`replaces_credential_id` is **unique**, so a credential can be replaced only
once, and it can never point to itself. The full history can be followed in both
directions (API: `replacesCredentialId` / `replacedByCredentialId`).

**One active credential per holder and type.** A holder can have at most one
`pending` or `valid` credential of each type. This is enforced by the API, not by
a database constraint: issuance and reissue lock the holder row
(`SELECT … FOR UPDATE`) while they check, so two simultaneous requests can't both
succeed. Reissue supersedes the old record before the check, so a partial unique
index on `(holder_id, credential_type)` for pending and valid rows would also
work and could be added later as a backstop.

**Status history.** Every change is an event row: creation (`NULL → pending`,
staff), signing (`pending → valid`, no staff: wallet-driven), revocation and
supersede (with reason, optional note and staff). Migration 0005 backfilled
creation, signing and the last change for credentials that already existed.

**Status checks (FR-BAK-01, Decision 013).** `GET /api/v1/status/:credentialId` reads only
`status` and `expires_at` (one primary-key lookup) and returns the computed status, the
expiry and the check time ([status-api.md](../api/status-api.md)). Lookups are not stored
in the database. Credentials that were never signed (`issued_at IS NULL`: pending, or
revoked while pending) get the same 404 as unknown IDs.

**Live status channel (Decision 034): no migration.** A wallet's subscription is checked against `holder_key_thumbprint` (0001: the RFC 7638 thumbprint of the key in `cnf`, set when the
credential is signed). Connections, subscriptions, nonces and proofs are in memory only; `credential_status_events` stays the history, and is not read for notifications.

**Re-delivery (migration 0011, Decision 032).** When a wallet collects its credential again (the first answer was lost), a
`valid → valid` event with reason `redelivered` and no staff member is recorded; the credential record does not change.

**Development-only simulated expiry (migration 0007, temporary).** The dev route
`simulate-expiry` moves a valid credential's `expires_at` into the past and records a
`valid → valid` event with reason `dev_simulated_expiry`.
`credential_status_events_changes_status` now allows a same-status event for that reason
only, and the reason CHECK lists it (still `NOT VALID`).

## 5. Privacy and security decisions (PDPA, NFR-08)

- **No signed credentials are stored.** The issuer keeps only what it needs for
  status, revocation, reissue and audit.
- **No private keys in the database.** Only public JWKs.
- **No pre-authorised codes in the database.** Only their SHA-256 hash, so a
  database leak cannot be used to claim credentials.
- **No access tokens, nonces, proofs or signed credentials in the database:** hashes of tokens, nonces and
  used DPoP proofs, nothing of the others (migrations 0009 and 0010, Decisions 029 and 031).
- **Holder keys are stored as a thumbprint (fingerprint) only.**
- **Staff passwords are hashed with scrypt** (salted, memory-hard).
- **Deletes are restricted.** An issuer with holders, or a holder with
  credentials, cannot be deleted by accident.
- **Notes are personal data.** Revocation and reissue notes live only in
  `credential_status_events.note` (≤ 500 characters), are returned only to the
  credential's own issuer, and are never logged.
- **No old or new values in the audit of holder changes:** `holder_change_events` has field names only, enforced by a CHECK.
- **The audit trail cannot be rewritten.** `credential_status_events` and `holder_change_events` are
  append-only (trigger), and a staff member who appears in it cannot be deleted.
- **No holder data in verification sessions and their history** (migrations 0017, 0018): hashes of handle and nonce,
  fixed codes. Results keep check codes only; disclosed claims only for accepted results, encrypted, for 24 hours
  (0019, 0021). Status evidence keeps the result, source and age, never the credential id (0023).
- **Verification events are pseudonymous analytics** (0024): fixed codes, numbers and ids; the network is a keyed hash
  with a key that changes every day; append-only and hash-chained, deleted after 180 days.

## 6. Sample data

`npm run db:seed` loads the synthetic data from Task 4:

- **3 issuers**, one of them (`bank-a`) also verifies
- **2 organisations that only verify:** `agency-a` (recruitment agency), `phone-shop-a` (mobile phone shop)
- **11 staff logins:** one admin and one officer per organisation, and `verifier-officer@bank-a.example`; `admin@bank-a.example` has a role in both portals
- **Templates:** the phone shop uses the age template, the agency the employment template, the bank all three (Decision 040)
- **100 holders:** 50 employees across the two employers, 50 bank customers

Credential records and offers are not seeded. Credential records are created
by the issuance API (`POST /api/v1/credentials`, as `pending`) and signed with
the issuer's real key when the wallet redeems its offer (Sprint 2). Offers are
created by `POST /api/v1/credential-offers` (only the SHA-256 hash of the
code is stored).

## 7. Commands (from `backend/`)

| Command              | Purpose                                                                     |
| -------------------- | --------------------------------------------------------------------------- |
| `npm run db:migrate` | Apply new migrations                                                        |
| `npm run db:seed`    | Migrate, then load sample organisations, staff and holders                  |
| `npm run db:inspect` | Show tables, row counts and sample rows                                     |
| `npm run db:reset`   | Delete the embedded development database and recreate it (development only) |

## 8. Migrations

Files in `backend/migrations/`, applied in order by `npm run db:migrate` (or at
start-up when `DB_AUTO_MIGRATE=true`). Each one runs once, inside a transaction,
and is recorded with its checksum in `schema_migrations`. An applied file must
never be edited; changes go in a new file.

| File                                                  | Changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0001_initial_schema.sql`                             | Enum types, the `set_updated_at` trigger function, and the six tables with their keys, CHECK constraints and indexes                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `0002_staff_login_protection.sql`                     | `issuer_staff.failed_login_attempts` (integer, default 0, CHECK `>= 0`) and `issuer_staff.locked_until` (timestamptz) for the login lockout                                                                                                                                                                                                                                                                                                                                                                                                               |
| `0003_holder_audit.sql`                               | `holders.created_by_staff_id` (uuid, references `issuer_staff`, `ON DELETE SET NULL`): which staff member created each holder record (audit)                                                                                                                                                                                                                                                                                                                                                                                                              |
| `0004_offer_invalidation.sql`                         | `credential_offers.invalidated_at` (timestamptz, NULL = not invalidated) and CHECK `invalidated_at IS NULL OR redeemed_at IS NULL`: a new offer invalidates the earlier usable one                                                                                                                                                                                                                                                                                                                                                                        |
| `0005_revocation_and_status_events.sql`               | `credential_records.revoked_by_staff_id`, `superseded_at`, `superseded_by_staff_id` (reusing 0001's `revoked_at`, `revocation_reason`, `replaces_credential_id`); drops 0001's `credential_records_check1` and `_check3` and adds the signing / revocation / supersede CHECKs; UNIQUE `(id, issuer_id)`; table `credential_status_events` with its append-only trigger and index; backfills events for existing credentials and moves the old superseded time from `revoked_at` to `superseded_at`                                                        |
| `0006_reason_value_checks.sql`                        | CHECK `credential_records_revocation_reason_value` and `credential_status_events_reason_value`: reasons limited to the API enum values (or NULL). Added `NOT VALID`, so existing rows (free-text reasons from before 0005) are not checked                                                                                                                                                                                                                                                                                                                |
| `0007_dev_simulated_expiry_event.sql`                 | Re-adds `credential_status_events_reason_value` with `dev_simulated_expiry` (`NOT VALID`); replaces `credential_status_events_changes_status` so a `valid → valid` event is allowed only with that reason (validated). For the temporary dev route `simulate-expiry`; kept when the route is removed                                                                                                                                                                                                                                                      |
| `0008_offer_invalidation_reason.sql`                  | `credential_offers.invalidation_reason` (text): `replaced` (newer offer), `cancelled` (`POST /credential-offers/:id/cancel`), `credential_revoked`, `credential_superseded`; CHECKs: one of these values, and set exactly when `invalidated_at` is. Older invalidated rows backfilled (newer offer created at that instant → `replaced`, else from the credential's status, else `replaced`). Decision 021                                                                                                                                                |
| `0009_openid4vci_tokens.sql`                          | `credential_offers.code_redeemed_at` (timestamptz, NULL = code not used; backfilled from `redeemed_at`); tables `issuance_access_tokens` and `issuance_nonces` (hashes only). Decision 029                                                                                                                                                                                                                                                                                                                                                                |
| `0010_dpop.sql`                                       | `issuance_access_tokens.dpop_jkt` (thumbprint of the DPoP key; NULL = made before, never accepted); tables `issuance_dpop_nonces` and `issuance_dpop_proofs` (hashes only; Decision 031)                                                                                                                                                                                                                                                                                                                                                                  |
| `0011_credential_redelivery.sql`                      | `issuance_access_tokens.deliveries` (smallint 0–3, 0 exactly while `used_at` is NULL; tokens used before: 3); reason `redelivered` added to `credential_status_events_reason_value` (`NOT VALID`) and to the `valid → valid` exception; `credential_status_events_redelivered`: that reason only for `valid → valid` without a staff member. Decision 032                                                                                                                                                                                                 |
| `0012_holder_edit.sql`                                | `holders.version`; `UNIQUE (id, issuer_id)` on `holders`; table `holder_change_events` (names only, append-only; Decision 035)                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `0013_verifier_organisations.sql`                     | Renames `issuers` to `organisations` (`can_issue`, `can_verify`, `issuer_type` nullable) and `issuer_staff` to `organisation_staff` (`organisation_id`, `issuer_role`, `verifier_role`); view `issuers`; enums `issuer_portal_role` and `verifier_portal_role` instead of `staff_role`; table `verifier_profiles`; capability triggers (Decision 037)                                                                                                                                                                                                     |
| `0014_verifier_identity.sql`                          | `verifier_profiles`: `description` renamed to `purpose`, new fields, `verification_status` (`unverified` for every existing profile), legal name backfilled with the organisation's name; `verifier_profile_change_events`, `verifier_verification_events`, `verifier_keys`, `platform_keys` (Decision 039)                                                                                                                                                                                                                                               |
| `0015_organisation_templates.sql`                     | Table `organisation_templates` (Decision 040)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `0016_organisation_template_events.sql`               | Table `organisation_template_events`, filled with the last change of every row of `organisation_templates` (Decision 040)                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `0017_verification_sessions.sql`                      | Enum `verification_session_status`, table `verification_sessions` (Decision 041)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `0018_verification_session_lifecycle.sql`             | `status` becomes text with eight states (`request_fetched` → `request_retrieved`), enum dropped; `fetched_at` → `request_retrieved_at`; new `version` (≥ 1), `response_received_at`, `outcome_reason_code`; overdue sessions stored as `expired`; CHECKs `verification_sessions_status`, `_retrieved`, `_response`, `_completed` (exactly the five final states), `_outcome`; trigger `verification_sessions_final` (a final session never changes); append-only table `verification_session_events` with index `(session_id, created_at)` (Decision 042) |
| `0019_verification_results.sql`                       | Functions `verification_checks_valid()` and `verification_checks_all_passed()`; tables `verification_results` (append-only, `UNIQUE (session_id, outcome)`, index `(organisation_id, verified_at DESC)`), `verification_disclosures` (accepted results only through the composite FK, `expires_at` index) and `verification_result_views` (claim names only, append-only, index `(session_id, viewed_at)`) (Decision 043)                                                                                                                                 |
| `0020_verification_history_indexes.sql`               | Drops 0018's completed index; partial indexes `verification_sessions_history_idx` `(organisation_id, completed_at DESC, id DESC)` and `verification_sessions_history_staff_idx` `(organisation_id, staff_id, completed_at DESC, id DESC)` for final sessions (Decision 045)                                                                                                                                                                                                                                                                               |
| `0021_verification_disclosures_encrypted.sql`         | Deletes every plaintext disclosure row; `claims` → `ciphertext` (text, CHECK `v1.<kid>.<iv>.<ct>`, ≤ 400 000 characters); `verification_result_views.disclosures` (shown \| none \| expired \| unavailable) (Decision 050)                                                                                                                                                                                                                                                                                                                                |
| `0022_issuer_key_compromise.sql`                      | `issuer_keys.compromised_at` with CHECK `issuer_keys_compromised_retired` (only a retired key, at or after `created_at`) and trigger `issuer_keys_compromise_final` (cannot be changed or cleared) (Decision 058)                                                                                                                                                                                                                                                                                                                                         |
| `0023_verification_status_evidence.sql`               | `verification_results.status_result`, `status_source`, `status_checked_at`, `status_age_seconds`, `status_max_age_seconds` (1–86 400); CHECK `verification_results_status_evidence` (complete or absent, stale ⇒ age > limit, active ⇒ age ≤ limit) and `verification_results_accepted_status` (accepted ⇒ active, `NOT VALID` for older rows) (Decision 061)                                                                                                                                                                                             |
| `0024_verification_events.sql`                        | Tables `verification_event_chains` (chain heads and checkpoints) and `verification_events` (allow-listed columns with CHECKs, `UNIQUE (chain_key, chain_seq)`, indexes `verification_events_org_time` `(org_id, occurred_at)` and `verification_events_type_time` `(event_type, occurred_at)`); trigger function `verification_events_append_only()` (UPDATE, DELETE, TRUNCATE refused except DELETE inside the purge); function `purge_verification_events(cutoff)` (Decisions 062–064)                                                                  |
| `0025_verification_event_timings.sql`                 | `verification_events.handling_ms` (the response endpoint's own work) and `request_object_ms` (the request_uri's own work), nullable integers ≥ 0 (CHECK `verification_events_server_timings`), only in rows of schema version 2 (CHECK `verification_events_timings_need_v2`); `verification_events_schema_version` replaced to allow 1 or 2 (NFR-07, Decision 067)                                                                                                                                                                                       |
| `0026_credential_activity_and_device_recognition.sql` | Table `credential_activity` (keyed daily hashes, indexes `credential_activity_hash_time`, `credential_activity_time`); `verification_events.credential_verifications_1h`, `credential_distinct_verifiers_1h`, `device_unrecognised` with CHECKs `verification_events_credential_counts` and `verification_events_device_unrecognised`; `verification_events_schema_version` replaced to allow 1, 2 or 3 (Decisions 071, 072)                                                                                                                              |
| `0027_org_context_counts.sql`                         | `verification_events.org_distinct_credentials_1h` (distinct `credential_activity` hashes of the organisation in the last hour: a count only) and `org_seconds_since_last_session` (seconds since the organisation's previous `session_created`; null for its first), CHECK `verification_events_org_context`; index `credential_activity_org_time`; `verification_events_schema_version` replaced to allow 1–4 (Decision 075)                                                                                                                             |
| `0029_device_recovery.sql`                            | `organisation_staff (id, organisation_id)` UNIQUE (for composite FKs); tables `recovery_cases`, `recovery_case_credentials`, `holder_key_deactivations`, `recovery_case_events` with their CHECKs, triggers (allowed transitions, `case_active`, append-only) and the partial unique index `recovery_case_credentials_one_active`; the reason CHECKs of `credential_records` and `credential_status_events` re-added `NOT VALID` with `device_lost` (Decisions 085–087)                                                                                   |
| `0028_anomaly_results.sql`                            | Function `anomaly_fields_valid()`; ten `anomaly_*` columns on `verification_results` (CHECK `verification_results_anomaly`: all null for older results, else a valid set) and on `verification_events` with `scored_event_id` (CHECK `verification_events_anomaly`); `anomaly_scored` added to the type CHECK, the scope CHECK lets it have no session; `schema_version` 1–5; indexes `verification_events_hint_time` (partial, the hint feature) and `verification_events_scored_event` (Decisions 082–084)                                              |
| `0030_flagged_event_reviews.sql`                      | Append-only table `flagged_event_reviews` (decision and category CHECKs, the category matching the decision, staff of the organisation by composite FK, no FK on `event_id`), its two indexes and the append-only trigger (Decision 089)                                                                                                                                                                                                                                                                                                                  |
| `0031_recovery_requests.sql`                          | Tables `recovery_requests` (code, public JWK and thumbprint, status, times; CHECKs; partial index of open ones), `recovery_case_requests` (one request per case), `recovery_request_offers` (sealed offers, CHECK on the format) and the append-only `recovery_request_events` with its trigger (Decision 091)                                                                                                                                                                                                                                            |
| `0032_recovery_detail_corrections.sql`                | `recovery_case_events` type `details_corrected` and `changed_fields text[]` (claim names only, ≤ 50, non-empty exactly for `details_corrected`) (Decision 093)                                                                                                                                                                                                                                                                                                                                                                                            |
| `0033_staff_preferred_language.sql`                   | `organisation_staff.preferred_language` text, nullable, CHECK `organisation_staff_preferred_language` (`en` or `si`): the staff member's portal language, read by `GET /auth/me`, set by `PATCH /auth/me` (Decision 094)                                                                                                                                                                                                                                                                                                                                  |

`backend/src/db/schema.ts` (Drizzle) must match; `backend/test/db/schema.test.ts`
checks the two agree.
