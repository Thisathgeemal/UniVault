# Verification events: the analytics dataset

**Sprint:** 3 (4 Dec 2026) · **Migration:** `0024_verification_events.sql` · **Decisions:** 062 (event model and minimisation),
063 (pseudonymous network hint), 064 (hash-chained append-only events) · **Consumer:** the Sprint 4 anomaly service (Isolation Forest)

This page describes the dataset: what each event is, where every field comes from, what is never in it, and which
features the anomaly service can build from it. Privacy and tamper evidence are covered in
[docs/security/verification-events.md](../security/verification-events.md). The table itself is described in
[database-design.md §3.2](../database/database-design.md).

## 1. Why a separate events table

Before this table, a verification left the session row, its status history (`verification_session_events`, one reason
code per change), the result (`verification_results`) and the result views. Anything that was **refused** never
reached the database: malformed or oversized answers, answers for an unknown or closed session, the wrong media type,
rate-limited answers, and fetches beyond the limit of three. Those were log lines only. There were also no timings,
no device or network hints, and only the **first** failed check of a rejected presentation.

An anomaly detector needs exactly those signals: bursts, refusals, odd hours, repeated failures from one network. It
also needs them as a stable, documented, privacy-reviewed dataset rather than as log lines. `verification_events`
is that dataset. It is append-only and hash-chained, so it also serves as an audit trail.

## 2. Event types

Every event has `occurred_at`, `event_type`, `schema_version` and (except some refusals) `org` and `session`.
Session events also carry the template and the session's fetch count and timings at that moment.

| `event_type`                   | When                                                                               | Written                              | Extra fields filled                                                                                                    |
| ------------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `session_created`              | Staff create a session (`POST /verifier/sessions`)                                 | Same transaction as the session      | `request_fetch_count` = 0                                                                                              |
| `request_retrieved`            | A wallet fetches the request object (first fetch, and every allowed re-fetch, ≤ 3) | Same transaction as the fetch        | `fetch_after_create_ms`, `request_fetch_count`, `device_platform`, `wallet_version`, `network_hint`                    |
| `request_fetch_limit_exceeded` | A fourth (or later) fetch of a retrieved request; the answer stays the same 404    | Own transaction, failure swallowed   | `request_fetch_count` (3), device, network hint                                                                        |
| `response_received`            | A `vp_token` arrives for a retrieved session                                       | Same transaction as the state change | `response_after_fetch_ms`, device, network hint                                                                        |
| `verified`                     | The presentation passed all five checks                                            | Same transaction as the result       | `outcome` accepted, `credential_type`, `issuer_org`, `status_result`, `status_age_seconds`, `verification_duration_ms` |
| `rejected`                     | The presentation failed at least one check                                         | Same transaction as the result       | As `verified`, with `outcome` rejected and **every** failed check's reason code in `reason_codes`                      |
| `declined`                     | The wallet answered with an error (`access_denied`, …)                             | Same transaction as the state change | `outcome` declined, `reason_codes` = [the wallet error code, whitelisted], device, network hint                        |
| `expired`                      | The first read or write after `expires_at` stores `expired` (lazy expiry)          | Same transaction as the expiry       | `outcome` expired                                                                                                      |
| `cancelled`                    | Staff cancel a session                                                             | Same transaction as the state change | `outcome` cancelled                                                                                                    |
| `submission_refused`           | An answer to `response_uri` was refused (table below)                              | Own transaction, failure swallowed   | `outcome` refused, `reason_codes` = [exactly one refusal code]; session fields when the session is known               |
| `result_viewed`                | A staff member opens a result (`GET /verifier/sessions/:id/result`)                | Same transaction as the view audit   | `outcome` of the result (accepted / rejected)                                                                          |

**Refusal codes** (`submission_refused`, one per event):

| Code                       | Cause                                                                                                                         | Session known?            |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `unknown_state`            | No session with that handle, a malformed handle in the address, or a `state` that is not the session's                        | Only if the handle exists |
| `session_closed`           | The session exists but the transition was refused (it became final meanwhile)                                                 | Yes                       |
| `malformed`                | The body could not be parsed, or the form is not a valid answer (neither or both of `vp_token` / `error`, missing `state`, …) | If the handle exists      |
| `oversized`                | Body over 256 KB (`413`)                                                                                                      | If the handle exists      |
| `unsupported_content_type` | Not `application/x-www-form-urlencoded`                                                                                       | If the handle exists      |
| `rate_limited`             | The response rate limit was hit: recorded **once per window** (at the first refused request), not per request                 | If the handle exists      |

The answer to the wallet is the same as before in every case (`400 invalid_request` with a fixed text, `429`, or
the same 404 for a fetch). Recording happens after the answer is decided and can never change it (§5).

## 3. Fields

The column names below are the export's (`npm run analytics:export`). The table columns are the same in snake case,
except `org` = `org_id`, `session` = `session_id` and `issuer_org` = `issuer_org_id`. The chain columns
(`chain_key`, `chain_seq`, `prev_hash`, `event_hash`) and the row `id` are in the table but not in the export.

| Column                             | Type                                                 | Source (backend)                                                                                                                                                                                                                                                                                                    | Privacy notes                                                                                                                                                                            |
| ---------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `occurred_at`                      | ISO 8601 UTC                                         | The injected clock (`now()`), the same instant as the state change                                                                                                                                                                                                                                                  | —                                                                                                                                                                                        |
| `event_type`                       | code (11 values)                                     | The lifecycle (`apply()`, `expireOverdue()`, `recordCreated()`), the routes (refusals), the result service                                                                                                                                                                                                          | —                                                                                                                                                                                        |
| `org`                              | text or null                                         | `verification_sessions.organisation_id`                                                                                                                                                                                                                                                                             | An organisation, not a person. Pseudonymised per export by default                                                                                                                       |
| `session`                          | uuid or null                                         | `verification_sessions.id`                                                                                                                                                                                                                                                                                          | A label, not a secret (Decision 051). Pseudonymised per export by default                                                                                                                |
| `template_id`                      | code or null                                         | The session's template                                                                                                                                                                                                                                                                                              | —                                                                                                                                                                                        |
| `template_version`                 | integer or null                                      | The session's template version                                                                                                                                                                                                                                                                                      | —                                                                                                                                                                                        |
| `credential_type`                  | `urn:…` or null                                      | The `vct` of the presented credential, only after its issuer signature was checked; anything else → null                                                                                                                                                                                                            | Not personal; a value that does not match `^urn:[A-Za-z0-9:._-]{1,190}$` is dropped (never stored)                                                                                       |
| `issuer_org`                       | text or null                                         | The issuer the presentation was checked against                                                                                                                                                                                                                                                                     | An organisation. Pseudonymised per export by default                                                                                                                                     |
| `outcome`                          | code or null                                         | Fixed per event type (`OUTCOME_OF`)                                                                                                                                                                                                                                                                                 | —                                                                                                                                                                                        |
| `reason_codes`                     | code[] (≤ 10; CSV: joined by `                       | `)                                                                                                                                                                                                                                                                                                                  | `failedReasonCodes(checks)` (every failed check, in check order), `walletErrorCode()`, or the refusal                                                                                    | Fixed codes only (CHECK on the pattern); never a message or `error_description` |
| `status_result`                    | code or null                                         | `verifyPresentationForSession()` status evidence (Decision 061)                                                                                                                                                                                                                                                     | Never the credential id or the issuer's `statusUpdatedAt`                                                                                                                                |
| `status_age_seconds`               | integer or null                                      | The same evidence                                                                                                                                                                                                                                                                                                   | —                                                                                                                                                                                        |
| `fetch_after_create_ms`            | integer or null                                      | `request_retrieved_at − created_at`                                                                                                                                                                                                                                                                                 | —                                                                                                                                                                                        |
| `response_after_fetch_ms`          | integer or null                                      | `response_received_at − request_retrieved_at`                                                                                                                                                                                                                                                                       | —                                                                                                                                                                                        |
| `verification_duration_ms`         | integer or null                                      | `performance.now()` around `verifyPresentationForSession()`                                                                                                                                                                                                                                                         | —                                                                                                                                                                                        |
| `handling_ms`                      | integer or null                                      | `performance.now()` from reading a wallet's answer to its final state (verified / rejected / declined); schema version 2, migration 0025 (Decision 067, NFR-07 P5)                                                                                                                                                  | A duration only; null in version 1 rows and in synthetic data                                                                                                                            |
| `request_object_ms`                | integer or null                                      | `performance.now()` over the request_uri's own work up to its event (lookup, nonce, signature); `request_retrieved` only; schema version 2                                                                                                                                                                          | A duration only; null in version 1 rows and in synthetic data                                                                                                                            |
| `request_fetch_count`              | 0–10 or null                                         | `verification_sessions.fetches`                                                                                                                                                                                                                                                                                     | —                                                                                                                                                                                        |
| `device_platform`                  | android / ios / unknown or null                      | The wallet's `UniVault-Wallet` header (`parseDeviceHint()`); anything that does not parse → unknown                                                                                                                                                                                                                 | **Never** the User-Agent. The header has the platform and app version only                                                                                                               |
| `wallet_version`                   | `x.y.z` or null                                      | The same header                                                                                                                                                                                                                                                                                                     | Only with android / ios (CHECK)                                                                                                                                                          |
| `network_hint`                     | 32 hex or null                                       | `HMAC(dayKey, prefix)` of the socket address's /24 (IPv4) or /48 (IPv6) (Decision 063)                                                                                                                                                                                                                              | **Never** an address; equal within one UTC day for one network, unrelated across days                                                                                                    |
| `credential_verifications_1h`      | integer ≥ 1 or null                                  | `verified` / `rejected` with an identified credential (issuer signature and integrity passed): presentations of the same credential in `(t − 1 h, t]`, this one included, any verifier; schema version 3, migration 0026 (Decision 071)                                                                             | Counts only. Computed from `credential_activity` (keyed daily hash, purged after 24 h), which is never exported or returned. Not in `GET /verifier/events`                               |
| `credential_distinct_verifiers_1h` | 1 … `credential_verifications_1h`, or null           | The same window: distinct organisations among those presentations, this one included; set together with the count (CHECK)                                                                                                                                                                                           | As above                                                                                                                                                                                 |
| `device_unrecognised`              | boolean or null                                      | `recordEvent()`: the wallet header missing, its platform `unknown` or its version not in `backend/config/wallet-releases.json` (Decision 072); null = no wallet contact (`device_platform` null)                                                                                                                    | A release-list check, never a device identity (a fingerprint would be tracking)                                                                                                          |
| `org_distinct_credentials_1h`      | integer 0–1 000 000 (version 4) or null (older rows) | `orgContextOf()` in `recordEvent()`, after the chain head is locked: DISTINCT `credential_activity` hashes of the organisation in `(t − 1 h, t]` (a verified or rejected presentation counts itself: its activity row is written first); 0 without an organisation; schema version 4, migration 0027 (Decision 075) | A count only; the hashes never leave `credential_activity`. An approximation of distinct holders (one holder with two credentials counts twice; day keys). Not in `GET /verifier/events` |
| `org_seconds_since_last_session`   | integer 0–315 360 000 or null                        | The same call: whole seconds since the organisation's latest `session_created` event recorded before this one (never itself), capped at 10 years; null for the organisation's first session ever and without an organisation; schema version 4                                                                      | A duration only. Not in `GET /verifier/events`                                                                                                                                           |
| `schema_version`                   | 1 to 4                                               | `EVENT_SCHEMA_VERSION` (2 since migration 0025, 8 Dec 2026; 3 since migration 0026, 9 Dec 2026; 4 since migration 0027, 12 Dec 2026)                                                                                                                                                                                | A new field = a new migration and the next version. The hash covers the version 2 / 3 fields only in rows of that version or later, so older rows verify unchanged                       |

The synthetic dataset (§7) adds `is_anomaly` (boolean), `anomaly_type` (code or null) and `is_synthetic` (always true).

**Example row** (a rejected presentation of schema version 2, from the synthetic generator: made-up ids, CSV header and one line; a
version 3 export has the three columns above before `schema_version`, a version 4 export also the two of 0027):

```csv
occurred_at,event_type,org,session,template_id,template_version,credential_type,issuer_org,outcome,reason_codes,status_result,status_age_seconds,fetch_after_create_ms,response_after_fetch_ms,verification_duration_ms,handling_ms,request_object_ms,request_fetch_count,device_platform,wallet_version,network_hint,schema_version
2026-12-03T08:36:09.990Z,rejected,syn-org-01,8bfe66a8-b1f7-4494-bcbd-6356661802cb,employment-verification,1,urn:univault:vct:EmploymentCredential:1,syn-issuer-02,rejected,credential_superseded,superseded,0,27653,40864,7,,,1,android,1.0.0,db9c8c999acbedaa24f3e0b8d425ba51,2
```

A real export looks the same except that `org` is `org-` + 10 hex and `session` is `ses-` + 12 hex (per-export
pseudonyms), unless `--keep-org-ids` was given.

### 3.1 Server timings for NFR-07 (schema version 2)

`handling_ms` and `request_object_ms` (migration 0025, Decision 067) are the backend's part of the NFR-07 measurement
([nfr-07-measurement-plan.md](../testing/performance/nfr-07-measurement-plan.md)). The same durations, rounded to 0.1 ms and measured
around the whole service call, go to the wallet as `Server-Timing: request;dur=…` / `handling;dur=…` on a SUCCESSFUL answer of the
two wallet endpoints, only while `VERIFICATION_SERVER_TIMING` is true (default: on outside production, off in production: a failed
check returns sooner, so the header would tell a holder more than the outcome, Decision 049). No other route sends it, and it holds
nothing but the metric name and the duration. `npm run evidence:session-summary` prints both for a session (`–` for older sessions).

## 4. Never in the dataset

Claim names or values, disclosures, the `vp_token`, the KB-JWT, the nonce, the OpenID4VP `state`, the request handle,
the credential id, the holder key or `cnf` thumbprint, the raw IP address, the raw User-Agent, and any staff free text.
Staff ids are not recorded either (a view's event has the organisation, not the staff member).

This is enforced three ways:

1. **One insert function with an allow-list.** `recordEvent()` takes an `EventInput` with named fields and builds the
   row field by field; there is no spread of a caller's object into the row. No other code inserts into the table.
2. **CHECK constraints** on every column limit it to a code, a number, a pattern or an id (database-design.md §3.2).
3. **A deny-list scan test** (`backend/test/verification-events.test.ts`) runs every flow (accepted, rejected,
   declined, expired, cancelled, every refusal, views) with known claim values, the nonce, state, handle, credential
   id, holder thumbprint, staff ids, the client address and a browser User-Agent, then searches every stored row and
   a full export (CSV and JSON Lines, real ids kept) for each of them. It also compares the table's columns with the allow-list, so a new column fails the test
   until it is reviewed.

## 5. Logging never changes the outcome

- Events of a state change are written **in the same transaction** as the change. If the event cannot be written,
  the transaction rolls back and the request fails like any other database error. No change is ever left without its
  event (tested with a trigger that makes the insert fail).
- Events that have no state change to belong to (refusals, fetches beyond the limit) are written **in their own
  transaction after the answer is decided**. A failure there is caught, logged as a warning
  (`Verification event not recorded`, with the event type and the error class only) and the wallet's answer is the
  same.
- A rate-limited client cannot make the server write one row per request: only the first refused request of a window
  is recorded.

## 6. Commands (from `backend/`)

| Command                                                                                                                      | What it does                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run analytics:export -- --from 2026-12-01 --to 2026-12-05 --out analytics-out/events.csv`                               | Events of the period (UTC days, `to` inclusive; or ISO instants with an offset), oldest first, pseudonymised. `--format jsonl` (or a `.jsonl` file name) for JSON Lines. `--keep-org-ids` keeps the real organisation and session ids. Also writes `<out>.dictionary.json` |
| `npm run analytics:verify-chain`                                                                                             | Recomputes every chain from its checkpoint and prints `OK` per chain or the first broken event and why (`sequence`, `prev_hash`, `event_hash`, `head`); exit code 1 if any chain is broken                                                                                 |
| `npm run analytics:generate-synthetic -- --days 30 --orgs 5 --anomaly-rate 0.03 --seed 42 --out analytics-out/synthetic.csv` | A labelled synthetic dataset (§7), plus its dictionary; prints a summary. `--end <date>` moves the period (default end 2026-12-05)                                                                                                                                         |

- **Backend stopped (PGlite):** `export` and `verify-chain` open the database. The embedded PGlite database is
  single-process, so they refuse to run while something answers on `PORT` ("stop it first"). With `postgres://` they
  run beside the backend.
- **Output:** write under `backend/analytics-out/` (git-ignored by `**/analytics-out/`). The commands print counts,
  chain names, event ids and file paths, never an event's content.
- **The data dictionary** (`<out>.dictionary.json`): the dataset name (`univault-verification-events`, or `…-synthetic`), the schema version, the generation time, whether ids are pseudonymised, the
  number of rows, the period, every column with its type and description (the same text as §3), and for synthetic
  data the summary.

## 7. Synthetic dataset (superseded)

> **Superseded by the Python pipeline (Decision 073, [dataset-v1.md](../ai/dataset-v1.md)):** `ai-service/pipeline/` is the single
> source of synthetic data and of the training dataset from 9 Dec 2026. The Node generator below still works (it writes null for the
> three schema version 3 columns) but nothing new uses it.

`generateSynthetic()` (`backend/src/analytics/synthetic.ts`) produces realistic **normal** traffic and **labelled
anomalies** for training and evaluating the Sprint 4 model before real traffic exists.

- **Deterministic:** a seeded PRNG (mulberry32). The same options (seed, days, orgs, rate and end date) give the same
  file, byte for byte.
- **Never written to the events table.** Every row has `is_synthetic = true`, and all identifiers are made up
  (`syn-org-NN`, `syn-issuer-NN`, random session ids and network hints from the seed).
- **Normal traffic:** for each verifier, sessions in Colombo working hours (fewer on Saturday and Sunday), a template
  mix per verifier, the usual rejection codes at realistic rates, declines, expiries, cancellations, re-fetches and
  result views, each session as its full event sequence with plausible timings.
- **Anomalies** are injected episode by episode until about `--anomaly-rate` of all rows belong to one. On a very
  small dataset one episode (up to 60 rows) can exceed the target; the summary prints the real share.

| `anomaly_type`       | Pattern                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `burst_sessions`     | 30–60 sessions of one verifier within 10 minutes, most never fetched                                                 |
| `high_failure_rate`  | 15–25 sessions within an hour, about 85% rejected                                                                    |
| `odd_hour_activity`  | 8–15 sessions between 01:00 and 04:00 Colombo time                                                                   |
| `replay_attempts`    | 6–12 rejections with `wrong_nonce` from one network hint, then `session_closed` refusals for a used session          |
| `fetch_limit_abuse`  | One session fetched three times, then 10–20 `request_fetch_limit_exceeded` events from one network, `unknown` device |
| `stale_status_spike` | 10–20 rejections with `status_stale` (age 400–900 s) within an hour                                                  |

## 8. Suggested features for the anomaly service (Sprint 4)

Aggregate per organisation and time window (for example 15 minutes and 1 hour), and per network hint within a UTC
day (the hint is not comparable across days by design).

| Feature                                  | From                                                               | Catches                                       |
| ---------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------- |
| Sessions created per window              | count of `session_created`                                         | `burst_sessions`                              |
| Unfetched share                          | sessions without `request_retrieved` / sessions created            | bursts of abandoned QR codes                  |
| Rejection rate                           | `rejected` / (`verified` + `rejected`)                             | `high_failure_rate`                           |
| Reason code shares                       | one-hot of `reason_codes` (e.g. `wrong_nonce`, `status_stale`)     | `replay_attempts`, `stale_status_spike`       |
| Refusals per window, by code             | `submission_refused` × `reason_codes`                              | probing, `replay_attempts`, malformed traffic |
| Fetch-limit events                       | count of `request_fetch_limit_exceeded`                            | `fetch_limit_abuse`                           |
| Hour of day, day of week (Asia/Colombo)  | `occurred_at`                                                      | `odd_hour_activity`                           |
| Timings                                  | median / p95 of `fetch_after_create_ms`, `response_after_fetch_ms` | scripted wallets (too fast, too regular)      |
| Verification duration                    | p95 of `verification_duration_ms`                                  | expensive inputs, overload                    |
| Distinct sessions per network hint (day) | `network_hint`                                                     | one network driving many sessions             |
| Unknown device share                     | `device_platform = unknown`                                        | clients that are not the UniVault wallet      |
| Status age                               | median of `status_age_seconds`, share of `stale` / `unavailable`   | status infrastructure problems                |

Contract 1.1 adds `device_unrecognised`, the two credential counts and `org_unrecognised_device_1h` (Decisions 071, 072; the pipeline's
point-in-time definitions: [dataset-v1.md §3](../ai/dataset-v1.md)).

These features became the AI service's contract 1.0 ([docs/api/ai-service/README.md](../api/ai-service/README.md), Decision 068): the backend
computes them live per event and the service scores them. Train on the synthetic data's normal rows; use the labels (`is_anomaly`, `anomaly_type`) only for evaluation
(precision and recall per type). The model sees pseudonymised exports only.
