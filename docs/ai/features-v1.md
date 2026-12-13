# Feature set v1

How the AI service turns one verification event (a contract request, or a row of the dataset) into
the numbers the Isolation Forest reads. Feature set v1 has 24 features in a fixed order. One fitted
`FeatureTransformer` and one JSON params file produce the training matrices and the vector `/score`
computes. Decisions 075 and 076 (FR-VER-04).

- Code: `ai-service/features/`. The modules are `registry.py` (THE feature list), `transformer.py`
  (fit, transform, JSON params), `serving.py` (a request → raw columns), `build.py` (the command),
  `data.py` (the dataset reader) and `report.py` (the feature report).
- Tests: `ai-service/tests/test_features_*.py` and `test_pipeline_features_v2.py`.
- Input: `ai-service/data/dataset-v2/`, which is dataset v1's generator in the columns of contract
  1.2 (section 7).
- Output: `ai-service/data/features-v1/`, holding:
  - `X_train.csv`, `X_validation.csv`, `X_test.csv`;
  - `y_validation.csv`, `y_test.csv`;
  - `feature_names.json` and `transformer-params.json`;
  - `manifest.json`;
  - `feature-report.md` and `charts/*.png`.

## 1. Commands (PowerShell, from `ai-service/`)

```powershell
# 1. real events (backend STOPPED: PGlite is single-process)
cd ..\backend; npm run analytics:export -- --from 2026-11-01 --to 2026-12-31 --out analytics-out/dataset-input/events.csv; cd ..\ai-service
# 2. dataset v2 (contract 1.2 columns; same seed and generator as v1)
.\.venv\Scripts\python.exe -m pipeline.run --config pipeline/config/dataset-v2.yaml --real ../backend/analytics-out/dataset-input/events.csv
# 3. feature set v1: fit on train, transform every split, report
.\.venv\Scripts\python.exe -m features.build --dataset data/dataset-v2 --out data/features-v1
```

Relative paths are resolved from `ai-service/`.

Both commands are deterministic. The same export and config give the same bytes in every file, and
`manifest.json` records the SHA-256 of each one.

- In dataset v2, the only thing that changes between runs is the manifest's own `generated_at`, as
  in v1.
- In features v1, it is `source_commit`.

The transformer records the hash of `train.csv`, never the dataset manifest's hash, because the
manifest holds a time.

## 2. The dictionary

The order is fixed (`FEATURE_NAMES`); a change of order or meaning is a new feature set version.
Every source column is a contract field (event or context).

**Abbreviations used in the table:**

- **cap** = the learned cap (99.5th percentile of train, an observed value, at least 1).
- **median** = the train median of the non-missing values.
- **flag** = the feature's `_missing` column.

**Scenarios** (each row's "Scenarios" cell):

| Scenario column | Anomaly type              |
| --------------- | ------------------------- |
| burst           | burst_sessions            |
| failures        | repeated_failures         |
| stale           | stale_status_spike        |
| odd hour        | odd_hour_activity         |
| device          | unrecognised_device       |
| fetch           | fetch_limit_abuse         |
| multi-verifier  | credential_multi_verifier |

| #   | Feature                                        | Source fields                            | Formula                                                         | Missing                                                             | Scenarios               |
| --- | ---------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------- |
| 1   | `log_org_sessions_1h`                          | `org_sessions_1h`                        | log1p(min(x, cap))                                              | never null                                                          | burst, failures, stale  |
| 2   | `hour_sin`                                     | `hour_of_day`                            | sin(2π h / 24)                                                  | never null                                                          | odd hour                |
| 3   | `hour_cos`                                     | `hour_of_day`                            | cos(2π h / 24)                                                  | never null                                                          | odd hour                |
| 4   | `is_working_hours`                             | `hour_of_day`                            | 1 if 8 ≤ h < 18 (Colombo) else 0                                | never null                                                          | odd hour                |
| 5   | `log_org_distinct_credentials_1h`              | `org_distinct_credentials_1h` (1.2)      | log1p(min(x, cap))                                              | median + flag (1.0 / 1.1 requests, real rows before event schema 4) | burst, failures, device |
| 6   | `failure_ratio_1h`                             | `org_failures_1h`, `org_sessions_1h`     | (f + 1) / (s + 2)                                               | never null                                                          | failures, stale         |
| 7   | `failure_ratio_24h`                            | `org_failure_rate_24h`                   | min(max(r, 0), 1)                                               | never null                                                          | failures, stale         |
| 8   | `log_seconds_since_last`                       | `org_seconds_since_last_session` (1.2)   | log1p(min(x, 86 400)); null (first session) → log1p(86 400)     | absent (1.0 / 1.1) → median + flag                                  | burst                   |
| 9   | `is_first_session`                             | `org_seconds_since_last_session` (1.2)   | 1 if null (the organisation's first session ever) else 0        | absent → 0                                                          | all                     |
| 10  | `device_unrecognised`                          | `device_unrecognised` (1.1)              | 1 / 0                                                           | null or absent → median + flag                                      | device, fetch           |
| 11  | `cred_employment`                              | `credential_type`                        | 1 if the type is a train category of family employment          | null → 0                                                            | all                     |
| 12  | `cred_kyc`                                     | `credential_type`                        | 1 if the type is a train category of family kyc                 | null → 0                                                            | all                     |
| 13  | `cred_other`                                   | `credential_type`                        | 1 for any other non-null type (unseen in train, another family) | null → 0                                                            | all                     |
| 14  | `log_credential_distinct_verifiers_1h`         | `credential_distinct_verifiers_1h` (1.1) | log1p(min(x, cap))                                              | null (unidentified) or absent → median + flag                       | multi-verifier          |
| 15  | `log_org_wrong_nonce_1h`                       | `org_wrong_nonce_1h`                     | log1p(min(x, cap))                                              | never null                                                          | failures (replay)       |
| 16  | `log_org_status_stale_1h`                      | `org_status_stale_1h`                    | log1p(min(x, cap))                                              | never null                                                          | stale                   |
| 17  | `log_org_unrecognised_device_1h`               | `org_unrecognised_device_1h` (1.1)       | log1p(min(x, cap))                                              | absent (1.0) → median + flag                                        | device, fetch           |
| 18  | `log_request_fetch_count`                      | `request_fetch_count`                    | log1p(min(x, cap))                                              | null → median + flag                                                | fetch                   |
| 19  | `log_org_distinct_credentials_1h_missing`      | `org_distinct_credentials_1h`            | 1 if null or absent                                             | flag                                                                | all                     |
| 20  | `log_seconds_since_last_missing`               | `org_seconds_since_last_session`         | 1 if **absent** (an older request), never for null              | flag                                                                | all                     |
| 21  | `device_unrecognised_missing`                  | `device_unrecognised`                    | 1 if null or absent                                             | flag                                                                | all                     |
| 22  | `log_credential_distinct_verifiers_1h_missing` | `credential_distinct_verifiers_1h`       | 1 if null or absent                                             | flag                                                                | all                     |
| 23  | `log_org_unrecognised_device_1h_missing`       | `org_unrecognised_device_1h`             | 1 if null or absent                                             | flag                                                                | all                     |
| 24  | `log_request_fetch_count_missing`              | `request_fetch_count`                    | 1 if null or absent                                             | flag                                                                | all                     |

- All 24 are float64.
- The "Scenarios" column names the anomaly patterns a feature is meant to show; `registry.py` holds
  the same text, plus a description per feature.
- A `_missing` flag exists only where the feature can be missing. Features from never-null fields
  have none (a test checks).
- A null in a never-null field is an error, never imputed.

### 2.1 Why these features (the seven Jira features)

| Jira feature            | Feature set v1                                                  | Input                                                                                            |
| ----------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Verification frequency  | `log_org_sessions_1h`                                           | contract 1.0                                                                                     |
| Time of day             | `hour_sin`, `hour_cos`, `is_working_hours`                      | contract 1.0                                                                                     |
| Distinct holders        | `log_org_distinct_credentials_1h` (an approximation: section 6) | **new in 1.2**                                                                                   |
| Failure ratio           | `failure_ratio_1h` (Laplace), `failure_ratio_24h`               | 1.0. The 24 h value arrives as a rate without its counts, so it cannot be smoothed (section 3.2) |
| Time since last session | `log_seconds_since_last`, `is_first_session`                    | **new in 1.2**                                                                                   |
| Device recognised       | `device_unrecognised`, `log_org_unrecognised_device_1h`         | contract 1.1                                                                                     |
| Credential type         | `cred_employment`, `cred_kyc`, `cred_other`                     | contract 1.0                                                                                     |

The other five counts (`log_credential_distinct_verifiers_1h`, wrong nonce, stale status,
unrecognised devices and fetch count) carry the remaining scenario signatures of dataset v1.

> **Note:** the Jira issue's text is not in the repository; the mapping above follows the sprint
> plan's wording (verify against the Jira issue).

## 3. Concept notes

### 3.1 Cyclical encoding of the hour

Hour 23 and hour 0 are one hour apart, but as plain numbers they are 23 apart. A tree would need two
splits to group "late evening" with "just after midnight".

Mapping the hour onto a circle fixes this: (sin 2πh/24, cos 2πh/24).

- The distance between 23:00 and 00:00 is 2 sin(π/24) ≈ 0.261, the same as between any two
  neighbouring hours.
- Noon is (0, −1), midnight (0, 1).

`is_working_hours` adds the one boundary the business cares about. The window 08:00–18:00 keeps both
partial hours of the dataset's 08:30–17:30 day.

Test: `test_hour_23_and_hour_0_are_neighbours`.

### 3.2 Laplace smoothing of the failure ratio

f / s is undefined for s = 0 and says "100 %" after a single rejection. The ratio adds one failure
and one success (a Beta(1, 1) prior): (f + 1) / (s + 2).

- 0 of 0 gives 1/2 ("no evidence": the middle).
- 1 of 1 gives 2/3, not 1.
- 17 of 20 gives 18/22.

The prior's weight shrinks as evidence grows.

**Limitation (24 h):** contract 1.2 carries only `org_failure_rate_24h`, a rate rounded to four
decimals, not its counts. Laplace smoothing cannot be applied exactly, so `failure_ratio_24h` is the
rate clipped to [0, 1]. This is defined exactly, but it is not smoothed.

**TODO:** the next minor contract (1.3) can add `org_sessions_24h` and `org_failures_24h` to make it
(f₂₄ + 1) / (s₂₄ + 2).

### 3.3 Log transforms and caps (Isolation Forest)

An Isolation Forest isolates a point by choosing a feature at random and then a split value
**uniformly between the feature's minimum and maximum** in the current sample.

- **Raw counts are heavy-tailed.** One organisation with 60 sessions in an hour stretches the range
  so far that almost every uniform split lands in empty space above the normal mass. The normal
  rows are then isolated badly, and the extreme row dominates.
- **log1p compresses the tail.** It keeps the order and 0 → 0, so splits land where the data is.
- **A cap bounds what log1p cannot.** The cap is the train 99.5th percentile, an observed value
  (`method="higher"`), with a floor of 1. Without the floor, a count that is always 0 in train would
  get cap 0 and become constant for ever.

  A capped value at serving time never extrapolates past what training saw: "beyond the cap" is the
  cap, so the split ranges stay those of training.

- **Seconds use a fixed cap of 86 400 s** (one day), not a learned one: "more than a day since the
  last session" is one state.

  The first session ever (null) is put at the cap ("long ago"), and `is_first_session` says so. Null
  here is information, not a missing value, so it gets no `_missing` flag.

Tests: `test_log_transforms_and_learned_caps`, `test_seconds_cap_and_first_session`.

### 3.4 Missing values

A value is missing when:

- its field is **absent**, because the request is an older contract version; or
- it is **null** where null means "unknown".

Null means "unknown" in these cases:

- `device_unrecognised` of an event without a device;
- `credential_distinct_verifiers_1h` of an unidentified presentation;
- `org_distinct_credentials_1h` of a real event recorded before event schema 4.

The transformer puts in the train median and sets the feature's `_missing` flag. The forest can then
split on "missing" itself, which is informative: `device_unrecognised_missing` marks event types that
carry no device.

`serving.py` marks a field the request's version lacks as `ABSENT` (a sentinel, not None). This keeps
a 1.1 request's missing seconds apart from a 1.2 request's null "first session".

### 3.5 Fit on train only

`FeatureTransformer.fit()` sees the train split and nothing else. It learns three things:

- the six medians;
- the seven caps;
- the credential categories per family (`employment`, `kyc`; anything else, and any type unseen in
  train, goes to `cred_other`).

Validation and test are transformed with those params. Learning caps or categories from validation
or test would leak their distribution into the features the model is evaluated on.

`test_changing_validation_data_changes_neither_params_nor_train_rows` changes validation rows and
shows three things:

- the params are byte-identical;
- the train matrix is identical;
- only the changed rows' vectors change.

Train is normal-only (Decision 074), so the caps describe normal traffic. This is intended, and it
has a cost (section 8).

### 3.6 Training / serving consistency

A model is only as good as the agreement between the features it was trained on and the features it
is given live. UniVault keeps them equal by construction:

- **The same columns:** dataset v2's columns ARE contract 1.2's fields, and `serving.raw_row()` maps
  a validated request of any supported version (1.0, 1.1, 1.2) to those columns.
- **The same code and params:** one `FeatureTransformer.transform()` with one
  `transformer-params.json` builds the matrices (`features.build`) and the `/score` vector
  (`app/api/score.py` → `request_features()`).
- **Proven:** `test_every_validation_row_and_its_1_2_request_give_identical_vectors` turns every
  validation row into its contract request (the backend's JSON), parses it with the service's own
  model and compares the vectors byte for byte. `test_score_hands_the_scorer_the_same_vector_as_the_matrix`
  does the same over HTTP.

**Older requests:** a 1.0 or 1.1 request gives the vector of the same row with its newer fields
missing (median + flag). A real row from before event schema 4 equals its 1.1 request except for the
three seconds features, because the pipeline recomputes seconds from the export.

### 3.7 JSON params instead of pickle

The params are plain JSON: kind, feature set version, contract version, what they were fitted on,
the feature names, the settings, the medians, the caps and the categories.

- Unpickling runs code chosen by whoever wrote the file. A params file is configuration and must not
  be able to execute anything.
- JSON can be read, diffed in a review and hashed in the manifest.
- `from_json()` refuses anything else: another kind or feature set version, other feature names,
  missing or extra medians or caps, non-numbers, bad categories, incomplete settings.

The service loads the file at start-up; an invalid file stops the start with a `ConfigError` naming
the setting, never the content.

## 4. The params of dataset v2 (`transformer-params.json`)

The params were fitted on train (16 697 rows, all normal; train.csv SHA-256 `97f2b1c2…`).

**Medians:**

| Field                              | Median |
| ---------------------------------- | ------ |
| `org_distinct_credentials_1h`      | 2      |
| `org_seconds_since_last_session`   | 85     |
| `device_unrecognised`              | 0      |
| `credential_distinct_verifiers_1h` | 1      |
| `org_unrecognised_device_1h`       | 0      |
| `request_fetch_count`              | 1      |

**Caps:**

| Field                              | Cap |
| ---------------------------------- | --- |
| `org_sessions_1h`                  | 9   |
| `org_distinct_credentials_1h`      | 8   |
| `credential_distinct_verifiers_1h` | 1   |
| `org_wrong_nonce_1h`               | 1   |
| `org_status_stale_1h`              | 1   |
| `org_unrecognised_device_1h`       | 3   |
| `request_fetch_count`              | 2   |

The seconds cap is the fixed 86 400.

**Categories:** `employment` = `urn:univault:vct:EmploymentCredential:1`, `kyc` =
`urn:univault:vct:KYCCredential:1`.

## 5. Live use (`/score`)

`AI_SERVICE_FEATURE_PARAMS` sets the params file:

- **Unset:** `data/features-v1/transformer-params.json` if it exists.
- **`none`:** off.
- **A path:** relative to `ai-service/`; it must exist, or the service does not start.

When a transformer is loaded, `/score` computes the request's `FeatureVector` and passes it to the
scorer (`Scorer.score(request, features)`).

`baseline-0` ignores the vector, so scores are unchanged with or without it (a test compares). The
Isolation Forest will read it. The vector is never logged or returned.

## 6. Distinct credentials: an approximation of "distinct holders"

`org_distinct_credentials_1h` (contract 1.2) counts the distinct credential activity hashes of the
organisation in the previous hour, (t − 1 h, t], this presentation included. They are taken from
`credential_activity` by `orgContextOf()` in `verification-events.ts`. Only the count leaves the
table.

- **What it counts:** distinct credentials, not people. One holder with two credentials counts
  twice. A credential presented on both sides of 00:00 UTC counts twice too, because its hash uses a
  daily key (Decision 071). Holders who never get to an identified presentation (refused before the
  issuer signature passed) do not count.
- **Why not holder identity:** the backend has no holder identity at verification time, and must not
  build one.
  - Linking presentations to a person, or a credential across verifiers, is the tracking that
    Decision 062 and the event model exclude.
  - The keyed daily hash already limits linkage to one day and is purged after 24 h (Decision 071).
- Details: [credential-activity.md](../security/credential-activity.md).

## 7. Dataset v2

Dataset v2 is dataset v1's generator with contract 1.2 columns. See
[dataset-v1.md §10](dataset-v1.md#10-dataset-v2-contract-12). It has the same seed (20261209), the
same organisations, scenarios and split rule, and the same signatures.

- `org_seconds_since_last_session` is recomputed for every row, real ones included.
- `org_distinct_credentials_1h` is recomputed for synthetic rows from the generator's hidden
  credential id. Real rows keep the backend's stored count.

## 8. Findings of the feature report (dataset v2)

These come from `data/features-v1/feature-report.md` and its charts.

**Shapes:** train 16 697 × 24, validation 6 966 × 24, test 7 434 × 24. The CSVs total 5.9 MB, so
they are committed (the limit is 20 MB).

**Constant on train** (an Isolation Forest can never split on these):

- `cred_other` (no other type in train);
- `log_credential_distinct_verifiers_1h`;
- `log_seconds_since_last_missing`;
- `log_org_unrecognised_device_1h_missing`.

**Near-constant (≥ 99 % one value)**, rare-event features as intended:

- `is_first_session`;
- `device_unrecognised`;
- `log_org_wrong_nonce_1h`;
- `log_org_status_stale_1h`;
- `log_org_distinct_credentials_1h_missing`.

**Correlation:** no pair has |r| > 0.9.

- The largest are `log_org_sessions_1h` / `log_org_distinct_credentials_1h` (about 0.8) and
  `log_seconds_since_last` / `log_request_fetch_count` (about −0.8).
- The second pair comes from the event type: a `session_created` event has fetch count 0 and is the
  session whose gap is measured.

**Separation (single-feature AUC, validation):** every required scenario has a feature far from 0.5.

| Scenario            | Feature                           | AUC   |
| ------------------- | --------------------------------- | ----- |
| burst_sessions      | `failure_ratio_1h`                | 0.019 |
| burst_sessions      | `log_org_sessions_1h`             | 0.954 |
| burst_sessions      | `log_seconds_since_last`          | 0.176 |
| burst_sessions      | `log_org_distinct_credentials_1h` | 0.754 |
| odd_hour_activity   | `hour_cos`                        | 1.000 |
| repeated_failures   | `failure_ratio_1h`                | 0.954 |
| unrecognised_device | `log_org_unrecognised_device_1h`  | 0.984 |
| fetch_limit_abuse   | `log_request_fetch_count`         | 0.920 |
| stale_status_spike  | `log_org_status_stale_1h`         | 0.971 |

The new 1.2 inputs add separation for bursts: `log_seconds_since_last` gives 0.176 and
`log_org_distinct_credentials_1h` gives 0.754.

**`credential_multi_verifier` is NOT separated** (the best feature is `hour_cos` at 0.239, an
accident of when the episodes were placed).

- The cause is the learned cap. In normal-only train every identified credential is seen by exactly
  one verifier, so the cap of `credential_distinct_verifiers_1h` is 1. The anomaly's 4–7 verifiers
  are then capped to 1, the same as normal.
- **TODO (feature set v2):** a fixed domain cap for this count (for example 10, like the seconds),
  or a floor above 1 for caps learned from a constant train column. Then measure again.

Single-feature AUCs say little about the Isolation Forest, which combines features. And a feature
that separates the synthetic data may only mirror how the generator was written
([dataset-v1.md §9](dataset-v1.md#9-limitations)).

## 9. Limitations and TODO

- **24 h failure counts:** they are not in the contract (section 3.2). Contract 1.3 should add them.
- **The `credential_multi_verifier` cap:** see section 8.
- **Learned caps hide volume anomalies (found by the model, 13 Dec):** the p99.5 caps of normal-only
  train (`org_sessions_1h` 9, `org_wrong_nonce_1h` 1, `org_status_stale_1h` 1) put 91.6 % of burst
  rows exactly on the train maximum, where about 1 % of normal rows also sit, so iforest-v1 cannot
  isolate a burst (recall 0; [model-iforest-v1.md §8](model-iforest-v1.md)). **TODO feature set v2:**
  fixed domain caps instead of train percentiles.
- **Real rows before event schema 4** have no distinct count; there were 2 such rows in the export
  of 12 Dec. Their flag is set, and the dataset validation checks them as the 1.1 requests they were
  (fact `real_rows_before_distinct_count`).
- **The backend does not yet call `/score`** (integration task). Until then, the live path is proven
  by tests and by the service's own `/score`.
- **Feature selection:** the four constant features stay in v1 to keep the contract-to-feature
  mapping complete. The model may drop them; a change of the list is feature set v2.
