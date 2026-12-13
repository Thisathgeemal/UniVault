# Anomaly dataset v1

The labelled dataset for training and evaluating the AI service's Isolation Forest (FR-VER-04): real verification events from the
backend's export plus synthetic traffic with injected anomaly episodes, in the columns of AI contract 1.1. Decisions 071–074.

- Code: `ai-service/pipeline/` (one command, `python -m pipeline.run`). Config: `ai-service/pipeline/config/dataset-v1.yaml` (every
  parameter). Tests: `ai-service/tests/test_pipeline_*.py`.
- Output: `ai-service/data/dataset-v1/` (dataset.csv, train / validation / test.csv, manifest.json, datasheet.md,
  validation-report.md).
- The Node generator (`npm run analytics:generate-synthetic`, `backend/src/analytics/synthetic.ts`) is **superseded** (Decision 073):
  it still works, nothing new uses it.

## 1. Flow

```mermaid
flowchart LR
  A["npm run analytics:export<br/>(backend STOPPED, PGlite)"] -->|CSV / JSONL file only| B[export_real.py<br/>parse, labels of attack windows]
  S[synthesize.py<br/>normal traffic + anomaly episodes] --> C
  B --> C[features_context.py<br/>point-in-time context features]
  C --> D[combine.py<br/>contract 1.1 columns, pseudonyms,<br/>drop ids, hints, hashes]
  D --> E[validate.py<br/>contract, ranges, labels, minimums,<br/>point-in-time recheck, KS report]
  E --> F[split.py<br/>episode / session units, time order]
  F --> G[run.py<br/>PII scan, write files + manifest]
```

The pipeline never opens the backend's database: its only real input is the export file. Any validation error or PII hit stops the
run before anything is written (exit 1).

## 2. Commands (PowerShell)

```powershell
# once: the ai-service venv with the pipeline packages (ai-service/README.md)
cd ai-service; .\.venv\Scripts\Activate.ps1; python -m pip install -r requirements-dev.txt

# 1. real events (backend STOPPED: PGlite is single-process); the output folder is git-ignored
cd backend; npm run analytics:export -- --from 2026-11-01 --to 2026-12-31 --out analytics-out/dataset-input/events.csv

# 2. the dataset (from ai-service/)
cd ..\ai-service
python -m pipeline.run --config pipeline/config/dataset-v1.yaml --real ..\backend\analytics-out\dataset-input\events.csv

# or from the repository root (paths relative to ai-service/)
npm run ai:dataset -- --real ../backend/analytics-out/dataset-input/events.csv
```

Without `--real` the dataset is synthetic only (`real_input_sha256: null` in the manifest). `--out <folder>` writes elsewhere.

**Reproducibility:** the same config and the same export give byte-identical files; `manifest.json` lists the SHA-256 of each file,
the seed, the config's SHA-256, the export's SHA-256 and the source commit (`-dirty` with uncommitted changes). Only `manifest.json`
itself changes between runs (`generated_at`).

## 3. Context features: the point-in-time rule

An event's context features come from **its own past only**. Within one source, events are ordered by `(occurred_at, seq)` (`seq` =
the order of writing; the export's order inside a millisecond). The features of event _i_ read the events _j_ with
`(occurred_at_j, seq_j) ≤ (occurred_at_i, seq_i)` inside the window: every earlier event **plus the event itself**, never a later one,
not even one written later in the same millisecond.

"Plus the event itself" is the contract's rule (windows end at `occurred_at`, inclusive): the backend computes features after
recording the event, in the same transaction, so a `session_created` counts itself in `org_sessions_1h`. "Strictly before" in the task
text is read as "nothing after the event"; including the event is what the backend can compute and what the service will receive.

| Feature                                                                                | Window                     | Counted                                                                                                                                                |
| -------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `org_sessions_1h`, `org_failures_1h`, `org_refusals_1h`, `org_fetch_limit_exceeded_1h` | (t − 1 h, t]               | the organisation's `session_created`, `rejected`, `submission_refused`, `request_fetch_limit_exceeded`                                                 |
| `org_wrong_nonce_1h`, `org_status_stale_1h`                                            | (t − 1 h, t]               | the organisation's rejections with that code                                                                                                           |
| `org_failure_rate_24h`                                                                 | (t − 24 h, t]              | rejected / (rejected + verified), 0 without either, 4 decimals                                                                                         |
| `org_distinct_network_hints_1h`                                                        | (t − 1 h, t]               | distinct non-null hints at the organisation                                                                                                            |
| `network_hint_sessions_1h`                                                             | (t − 1 h, t], same UTC day | distinct sessions with this event's hint, any organisation; null without a hint (a hint's key changes at 00:00 UTC, Decision 063)                      |
| `org_unrecognised_device_1h` (1.1)                                                     | (t − 1 h, t]               | the organisation's events with `device_unrecognised = true`                                                                                            |
| `credential_verifications_1h`, `credential_distinct_verifiers_1h` (1.1)                | (t − 1 h, t]               | **from the backend** (Decision 071): presentations of this credential, this one included / distinct organisations among them; null when not identified |

An event without an organisation has 0 for every `org_*` feature. `hour_of_day` / `day_of_week` are on the Colombo clock (UTC+05:30,
0 = Sunday).

Implementation: sliding windows (`cumsum` + `searchsorted`, two-pointer distinct counts) per organisation / hint. **Proof:**
`validate.point_in_time_check()` recomputes a random sample (400 rows in v1) by brute force (a plain filter of the whole frame to the
event's past) and fails the run on any difference; `tests/test_pipeline_features.py` checks a hand-made sequence, value by value,
including two events in the same millisecond and an event exactly one hour earlier (excluded: the window start is exclusive), and that
appending later events changes no earlier row.

For **synthetic** events the credential counts are computed the backend's way from the generator's hidden credential id, which is
dropped before anything is written. For **real** events they come from the export (schema version 3); older exports have none (null,
"unknown"), and their `device_unrecognised` is derived from `device_platform` / `wallet_version` with the backend's release list.

## 4. Synthetic traffic and the scenario signatures

### 4.1 Normal traffic

Ten organisations `syn-<profile>-NN` (4 recruiters: Employment; 3 banks: KYC 80 %, Employment 20 %; 3 retailers: age 90 %, KYC 10 %).
Per organisation and day a Poisson number of sessions (mean 16 / 34 / 24 × 0.75–1.25 per organisation) × the day factor: weekday 1.0,
**Saturday 0.45, Sunday 0.08, Poya day 0.30** (`poya_days`; 24 Nov 2026 Il Poya inside the period, marked "(verify)": not checked
against the Government gazette). Times: 08:30–17:30 Colombo, half of the lunch hour kept, 3 % in the shoulders (07:00–08:30,
17:30–20:00). Each session follows the backend's lifecycle: created → (2 % cancelled, 5 % never fetched → expired) → retrieved (3 %
twice) → (5 % declined, 3 % expired) → response → verified / rejected (10 / 12 / 8 % rejected; codes weighted, crypto failures rare) →
70 % result viewed; 25 % of failed holders retry (same credential: credential counts of 2 with one verifier). Timings lognormal
(fetch median 25 s, response 40 s, verification 6 ms). Devices: 82 % Android, versions 0.2.0 (70 %) / 0.1.0 of the synthetic release
list, 0.3 % unknown platform, 0.4 % an unreleased version. Network hints from daily pools (70 per organisation, 120 shared carriers).
Period: 35 days from Mon 2 Nov 2026.

### 4.2 Anomaly episodes

Every row of an episode has `is_anomaly = true`, `anomaly_type` and `episode_id` (`ep-<type>-NNN`). Ranges are drawn per episode
(integers inclusive) and scaled by `anomalies.intensity` (1.0). Episodes are placed on validation and test days (alternately), plus
`train_contamination` × episodes in train (0 in v1).

| Scenario (episodes)              | What is injected                                                                                                                                                                                                                            | Feature signature (tested in `test_pipeline_synthesize.py`)                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `burst_sessions` (10)            | 30–60 sessions at one organisation within 10 minutes of working time; 80 % never fetched (expired), the rest verified                                                                                                                       | `org_sessions_1h` ≥ 30 in the episode; expired ≥ half of the created; one organisation                             |
| `odd_hour_activity` (10)         | 8–15 normal sessions at one organisation started between 01:00 and 04:00 Colombo                                                                                                                                                            | `hour_of_day` of the created sessions in 1–3; one organisation                                                     |
| `credential_multi_verifier` (10) | 1–2 credentials, each verified at 4–7 different organisations (that accept its template) within 20–50 minutes                                                                                                                               | `credential_distinct_verifiers_1h` ≥ 3 on verified rows (≥ 4 with enough accepting organisations)                  |
| `repeated_failures` (10)         | 12–25 presentations at one organisation within 60 minutes, each rejected with one of `wrong_nonce`, `invalid_signature`, `invalid_key_binding_signature`, `invalid_key_binding`, `sd_hash_mismatch`; 70 % of episodes from one network hint | every final event rejected with one listed code; `org_failures_1h` ≥ 10 (with `wrong_nonce`: `org_wrong_nonce_1h`) |
| `unrecognised_device` (10)       | 10–20 sessions at one organisation within 60 minutes from clients that are not a released wallet: no header 35 %, unknown platform 25 %, unreleased version 40 % (`3–9.x.0`); 60 % verified, the rest `invalid_key_binding_signature`       | `device_unrecognised = true` on every row with a device; `org_unrecognised_device_1h` ≥ 5                          |
| `fetch_limit_abuse` (6, extra)   | one session fetched 3 times, then 10–20 `request_fetch_limit_exceeded` events 2–15 s apart from one hint, platform unknown                                                                                                                  | `org_fetch_limit_exceeded_1h` ≥ 10                                                                                 |
| `stale_status_spike` (6, extra)  | 10–20 sessions within an hour rejected `status_stale` (status age 400–900 s)                                                                                                                                                                | `org_status_stale_1h` ≥ 10; `status_result = stale`                                                                |

Normal traffic is checked too: > 90 % of sessions start in working hours, > 70 % Android, < 2 % unrecognised devices, > 99 % of
credential counts have one verifier, 3–25 % of answers rejected, Saturday < 0.7 × / Sunday < 0.2 × / Poya < 0.5 × a weekday.

## 5. Combine and privacy

The dataset columns (in this order): `occurred_at`, `org_pseudonym`, the 16 event fields of contract 1.1 (incl. `hour_of_day`,
`day_of_week`, `device_unrecognised`), the 12 context fields of 1.1, `source` (`real` | `synthetic`), `is_anomaly`, `anomaly_type`,
`episode_id`.

- **Dropped:** session ids, network hints (raw and hashed), wallet versions, issuer ids, chain fields, every hash and id.
- **Pseudonyms:** organisations become `org_001`, `org_002`, … in sorted order of (source, id): stable for one input and dataset
  version, meaningless outside it (an export's per-export pseudonyms are replaced too).
- **Format:** hand-written CSV (`reason_codes` joined with `|`, `true` / `false`, empty = null, floats ≤ 4 decimals, LF), so the bytes
  never depend on a pandas default.
- **PII deny-list scan** of every written CSV (`combine.PII_PATTERNS`): e-mail, old and new NIC numbers, JWT-like text, hex strings of
  24+ characters, UUIDs, IPv4 / IPv6, Sri Lankan phone numbers, claim names, secret words (`nonce`, `vp_token`, `Bearer`, …). A hit
  stops the run; hits are reported as file, pattern and line, never the text. `test_pipeline_combine.py` plants one value per pattern.

## 6. Validation (fails the run)

| Check                      | Rule                                                                                                                                                                                                |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract                   | every row is a valid contract 1.1 score request (`app.schemas.ScoreRequest`, held equal to the JSON Schemas by `test_contract_parity.py`), plus credential counts both or neither, distinct ≤ total |
| Types, ranges, nulls       | through the contract models (strict); no null in `occurred_at`, `source`, `is_anomaly`                                                                                                              |
| Duplicates                 | no two identical rows                                                                                                                                                                               |
| Labels                     | `anomaly_type` and `episode_id` exactly on anomalous rows; `source` real or synthetic                                                                                                               |
| Scenario minimums          | each required scenario ≥ 8 episodes and ≥ 100 rows                                                                                                                                                  |
| Anomaly share              | within [0.03, 0.20]                                                                                                                                                                                 |
| Splits                     | no episode in two splits; train without anomalies when contamination is 0; every required scenario ≥ 2 episodes in validation and in test                                                           |
| Point in time              | 400 sampled rows recomputed by brute force equal the pipeline's features                                                                                                                            |
| Real vs synthetic (report) | mean, median, p95 and the two-sample Kolmogorov-Smirnov D (asymptotic p) per key feature, normal rows only; "n/a" below 20 rows per side. Not a gate: real traffic is a handful of development runs |

## 7. Splits (Decision 074)

Unit = a whole episode (anomalies) or a whole session (normal; a row without a session is its own unit). A unit goes to the split whose
time segment holds its **first** row: synthetic by the period's days (21 / 7 / 7), real by the export's own span (60 / 20 / 20 % of the
time). Train is normal-only unless `train_contamination` > 0; an anomaly unit that lands in train otherwise is excluded (counted in the
manifest). Validation and test hold every scenario (episodes alternate between them).

## 8. Output and git

`ai-service/data/dataset-v1/`: the four CSVs, `manifest.json`, `datasheet.md` (Datasheets for Datasets sections, generated),
`validation-report.md` (generated). If the four CSVs together exceed `output.commit_limit_mb` (20 MB), the run writes
`data/dataset-v1/.gitignore` (`*.csv`) and the CSVs stay local (regenerate them; the manifest's hashes prove it); otherwise everything
is committed. v1 is about 10 MB: committed. The raw export stays out of git (`backend/analytics-out/`, `ai-service/data/input/`).

## 9. Limitations

- The synthetic world is a model written by the author; a model trained on it can learn the generator's choices. Real traffic is
  development traffic only (seeded history, manual and demo runs), so the KS table compares against a tiny, unrepresentative sample.
- Poya dates are "(verify)". Context features of real events are computed by the pipeline; the backend's own context computation (the
  integration task) must produce the same values (shared test vector, backlog).
- One time zone (Colombo) and Sri Lankan working patterns only.

## 10. Dataset v2 (contract 1.2)

Dataset v2 is the input of feature set v1 ([features-v1.md](features-v1.md), Decisions 075 and 076). Dataset v1 is **unchanged**: its
config, folder and bytes stay as they are, and rebuilding it with the same export still matches its manifest.

- **Config:** `pipeline/config/dataset-v2.yaml` is a copy of v1 with `version: dataset-v2`, `contract_version: "1.2"`,
  `output.dir: data/dataset-v2` and two more KS features. It keeps the same seed (20261209), period, organisations, scenarios and
  split rule, so the synthetic events are the same as v1's. Only the columns differ.
- **Command:** `python -m pipeline.run --config pipeline/config/dataset-v2.yaml --real ../backend/analytics-out/dataset-input/events.csv`
  (section 2, with that config). Output: `data/dataset-v2/`.
- **Two new columns:**
  - `org_seconds_since_last_session`: whole seconds since the organisation's latest `session_created`, strictly before the event in
    (t, seq) order. It is capped at 315 360 000 (10 years). It is null for an organisation's first session in the stream and for
    events without an organisation. The pipeline recomputes it for every row, real ones included (point in time, like every context
    feature), and `validate.naive_features()` recomputes it by brute force for the point-in-time sample.
  - `org_distinct_credentials_1h`: distinct (credential, UTC day) pairs among the organisation's identified presentations in
    (t − 1 h, t], this event included. For synthetic rows it comes from the generator's hidden credential id, dropped before writing.
    For real rows it is the backend's stored count (migration 0027): distinct `credential_activity` hashes, which never leave the
    backend.
- **Real rows recorded before event schema version 4** have no stored distinct count (null; the hashes cannot be recomputed). The
  contract check validates them as the 1.1 requests they were (fact `real_rows_before_distinct_count`). The feature transformer
  treats the count as missing, exactly as it does for a live 1.1 request.
- **The export of 12 Dec 2026** had 2 real rows, both of schema version 3.

**Numbers (seed 20261209, export of 12 Dec 2026):**

- Rows: 31 097 (real 2, synthetic 31 095).
- Splits: train 16 697, validation 6 966, test 7 434.
- CSVs: 10.6 MB, committed.
- Validation: PASSED.
- Null `org_seconds_since_last_session`: 11 rows (each organisation's first session, and the no-org rows).

**Scenario signatures of the new columns (medians):**

| anomaly_type              | org_distinct_credentials_1h | org_seconds_since_last_session |
| ------------------------- | --------------------------- | ------------------------------ |
| normal                    | 2                           | 83                             |
| burst_sessions            | 6                           | 13                             |
| repeated_failures         | 9                           | 54                             |
| stale_status_spike        | 10                          | 55                             |
| unrecognised_device       | 9                           | 60                             |
| odd_hour_activity         | 2                           | 76                             |
| fetch_limit_abuse         | 1.5                         | 151                            |
| credential_multi_verifier | 2                           | 83                             |

- A burst opens sessions seconds apart.
- The episodes that present many credentials (bursts, failures, stale, devices) raise the distinct count.
- `test_v2_scenario_signatures_still_hold` checks the burst signature and the v1 signatures on a small v2 build.
