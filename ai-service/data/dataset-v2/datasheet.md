# Datasheet: UniVault verification anomaly dataset v2

Generated with the dataset; the design is in docs/ai/dataset-v1.md, section "Dataset v2" (Decisions 071-075).

## Motivation

- **Purpose:** to train and evaluate the Isolation Forest anomaly scorer of the UniVault AI service
  (contract 1.2): unusual verification activity at a verifier organisation
  or around one credential, flagged for human review, never to reject a presentation (Decision 069).
- **Created by:** the UniVault project (final year project, solo developer), Sprint 4.
- **Funding:** none.

## Composition

- **Instances:** one row per verification event (session created, request retrieved, verified,
  rejected, declined, expired, cancelled, submission refused, fetch limit exceeded, result viewed):
  the contract 1.2 event and context features, the event time, an organisation pseudonym and labels.
- **Count:** 31097 rows: 2 real, 31095 synthetic; train 16697,
  validation 6966, test 7434.
- **Labels:** `is_anomaly`, `anomaly_type` (required scenarios `burst_sessions`, `odd_hour_activity`, `credential_multi_verifier`, `repeated_failures`, `unrecognised_device`; optional extras
  `fetch_limit_abuse`, `stale_status_spike`) and `episode_id` (one injected incident). Normal rows
  have no type and no episode. Real rows are anomalous only inside configured attack / demo windows.
- **Missing values:** empty cell = null, with the contract's meaning (e.g. no credential counts for a
  presentation that failed the issuer signature; no timings for events that have none).
- **Personal data:** none. No claim, claim name, holder, credential id, session id, nonce, token, IP
  address, network hint (raw or hashed) or organisation id: organisations are `org_001`... in sorted
  order, per dataset version. A deny-list scan of every written file must find nothing.
- **Sensitive inference:** credential counts are numbers within one hour, computed by the backend from
  a keyed daily hash that is purged after 24 h (Decision 071); the dataset holds only the numbers.
- **Distinct credentials (contract 1.2):** `org_distinct_credentials_1h` is a count of
  distinct keyed day hashes at one organisation in one hour (Decision 075), an approximation of
  distinct holders; the hashes themselves never leave the backend. Real events recorded
  before event schema version 4 have none (null): they are validated as the contract 1.1
  requests they were, and the feature transformer treats the count as missing.
- **Synthetic part:** a model of Sri Lankan verifier traffic, not observations: organisations of three
  profiles (recruiter, bank, retailer), Poisson daily volumes, Colombo working hours, lighter
  Saturdays, very light Sundays, lighter Poya days (2026-11-24; dates marked "(verify)" in the config),
  lognormal timings, small failure rates, Android-heavy devices.

## Collection process

- **Real events:** the backend's own `verification_events` (append-only, hash-chained), exported with
  `npm run analytics:export` (pseudonymised per export). The pipeline reads only that file, never the
  database. Development traffic only (seeded history, manual and demo runs); no production data.
- **Synthetic events:** `pipeline/synthesize.py`, seed 20261209, period
  2026-11-02 + 35 days; anomaly episodes injected into
  validation and test days.
- **Context features:** recomputed point in time from each event's own past (`features_context.py`).

## Preprocessing

- Dropped: session ids, network hints, wallet versions, issuer ids, chain fields, hashes.
- Derived: `hour_of_day` / `day_of_week` on the Colombo clock (0 = Sunday), the context features.
- Validated: contract 1.2 for every row, ranges, nulls, duplicates, labels, minimum episodes and rows
  per scenario, anomaly share, point-in-time recomputation (validation-report.md).

## Uses

- **Intended:** fitting (train: normal rows only by default) and evaluating (validation, test: every
  scenario) the UniVault anomaly scorer; comparing it with the rule baseline.
- **Not intended:** any decision about a person; estimating real fraud rates (the anomaly share is a
  design parameter); benchmarking systems outside UniVault.
- **Caveat:** synthetic anomalies follow written signatures (docs/ai/dataset-v1.md §4); a model can
  learn the generator's choices. Real-traffic statistics differ (validation-report.md, KS table).

## Distribution

- Inside the UniVault repository (`ai-service/data/dataset-v2/`), with manifest.json (SHA-256 of every
  file, seed, config hash, source commit). CSVs larger than the commit limit are git-ignored and
  regenerated with the same command (byte-identical for the same input).

## Maintenance

- Maintained by the project author. A new version (dataset-v3) for any change of the config, the
  generator or the contract; versions are never edited in place.
