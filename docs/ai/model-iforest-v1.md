# Isolation Forest model `iforest-v1`

**Sprint:** 4 (Sun 13 Dec 2026) · **Requirement:** FR-VER-04 · **Decisions:** 077 (normal-only training), 078 (threshold by FPR target
on validation), 079 (joblib with hash verification), 080 (start-up behaviour) · **Inputs:** feature set v1 ([features-v1.md](features-v1.md))
on dataset v2 · **Generated:** [training-report.md](../../ai-service/models/iforest-v1/training-report.md),
[model-card.md](../../ai-service/models/iforest-v1/model-card.md), [latency.md](../../ai-service/models/iforest-v1/latency.md) ·
**Security:** [docs/security/ai-service.md §7](../security/ai-service.md)

`iforest-v1` replaces the placeholder `baseline-0` behind the same contract (1.0–1.2, no change). It is an unsupervised scikit-learn
`IsolationForest` fitted on normal verification events only. The service scores each request's feature set v1 vector and flags it for
the verifier's review when the score reaches a threshold tuned on validation. It is advisory only and never rejects anything
(Decision 069).

## 1. Commands (PowerShell, from `ai-service/`, venv active)

```powershell
python -m model.train --config model/config/iforest-v1.yaml     # grid search, threshold, models/iforest-v1/ (about 45 s)
python -m model.latency --calls 1000 --out models/iforest-v1/latency.md   # p50 / p95 of /score in-process
$env:AI_MODEL_DIR = "models/iforest-v1"                           # optional: this is the default when the folder exists
waitress-serve --host 127.0.0.1 --port 5001 wsgi:app              # loads and verifies the model at start-up
```

Training never reads the test split: `model/data.py` refuses any file named like `X_test*`, `y_test*` or `test.csv`, and
`tests/test_model_train.py` records every file opened during a training run and checks that none of them is a test file.

## 2. Concepts

### 2.1 Isolation and path length

An isolation tree splits a random sub-sample of the training rows with random axis-parallel cuts (a random feature, then a random
value between that feature's minimum and maximum in the node) until every point is alone or a depth limit is reached. A point that is
**few and different** ends up alone after few cuts. A point inside a dense normal region needs many. The **path length** `h(x)` is the
number of edges from the root to the leaf where `x` lands, plus a correction `c(size)` for leaves that still hold several points.

### 2.2 The score

Over a forest, `E(h(x))` is the average path length. It is normalised by `c(n)`, the average path length of an unsuccessful search in a
binary search tree of `n` points (Liu, Ting and Zhou 2008):

```
c(n) = 2 H(n − 1) − 2 (n − 1) / n        H(i) ≈ ln(i) + 0.5772156649 (Euler's constant)
s(x) = 2^( −E(h(x)) / c(n) )             n = max_samples
```

- `E(h(x)) → 0` gives `s → 1`: isolated almost at once, so an anomaly.
- `E(h(x)) = c(n)` gives `s = 0.5`: as hard to isolate as an average point.
- `E(h(x)) → n − 1` gives `s → 0`: deep inside the data.

### 2.3 Why `-score_samples`

scikit-learn's `IsolationForest.score_samples(X)` returns **−s(x)**, the paper's score negated, so that "higher = more normal", as for
its other detectors. UniVault's score is therefore

```
score = round(clip(−score_samples(x), 0, 1), 4)          model/core.py: anomaly_scores()
```

This is the paper's `s(x)` itself: in [0, 1], higher = more anomalous, and with 4 decimals as the contract requires. Training, the threshold
sweep and `/score` all call this one function, so the threshold is applied to exactly the numbers it was tuned on.

### 2.4 Sub-sampling against swamping and masking

Each tree sees only `max_samples` rows (128, 256 or 512 here), drawn **without replacement** (`bootstrap=False`).

- **Masking:** many anomalies close together look like a small normal cluster, which hides them all. A small sample holds few of them,
  so a cluster of anomalies is still isolated quickly.
- **Swamping:** normal points close to anomalies get isolated early and look anomalous. With fewer points per tree, the boundary
  between dense and sparse regions is cleaner.
- Small samples also make the trees cheap: `c(n)` grows with `log n`, and depth is limited to about `log2(max_samples)`.

`max_features` < 1 gives each tree a random subset of the features. This decorrelates the trees and keeps one dominant feature from
deciding every cut.

### 2.5 Contamination vs the threshold

`contamination` (`"auto"` or a fraction) sets only scikit-learn's internal `offset_`, which `predict()` and `decision_function()` use
to turn scores into −1 / +1 labels. **It does not change `score_samples`**, so it changes no tree, no score and no metric. The grid
includes `"auto"` and `0.01` to show this: all 27 pairs have identical results ([training-report.md](../../ai-service/models/iforest-v1/training-report.md)).
UniVault never calls `predict()`. It flags with `is_anomaly = score >= threshold`, and the threshold comes from the rule below (§2.6),
measured on validation. That rule makes the false-positive budget explicit, where `contamination` would only be a guess at the anomaly
share of training data that contains no anomalies at all (Decision 077).

### 2.6 The threshold rule (Decision 078)

On the selected model's validation scores, sweep every distinct score `t` (flag when `score >= t`). FPR is measured on the **normal**
validation events only and falls as `t` rises. The threshold is the **lowest** `t` with `FPR ≤ fpr_target` (0.01). Any lower `t`
breaks the false-positive budget; any higher `t` loses recall for nothing. If not even the highest score qualifies, the threshold sits
one unit (0.0001) above every validation score and flags nothing. `tests/test_model_metrics.py` checks the rule, including that it picks
the lowest qualifying value.

### 2.7 Metric choice

- **Selection: PR-AUC** (average precision: Σ (Rₖ − Rₖ₋₁) Pₖ over thresholds). Flags are useful only if the events ranked highest are
  mostly anomalies. ROC-AUC rewards ranking a little above the mass of normal events, which matters little when the verifier only sees
  the top of the ranking. Ties within 0.001 go to the smaller model (n_estimators × max_samples first): it is faster and simpler, and the
  measured difference is too small to matter.
- **Operating point: FPR**, not precision. FPR is measured on normal events, so it does not depend on the share of anomalies, which is
  about 30 % in validation and far lower in production. Precision at the same threshold will be much lower in production; FPR carries
  over. The focus is false positives (MPR §3.7.5): every flag costs a verifier's attention, and a flag that is usually wrong gets ignored.
- **Per-scenario recall** at the threshold shows which kinds of abuse the model sees and which it misses.
- `model/metrics.py` implements PR-AUC, ROC-AUC and the curves with numpy; `tests/test_model_metrics.py` compares them with
  scikit-learn's `average_precision_score`, `roc_auc_score` and `precision_recall_curve`, ties included.

### 2.8 Reasons (approximate)

An Isolation Forest has no per-feature attribution. `/score`'s `reasons` are a **robust z-score** per feature against the train
matrix: `|x − median| / IQR`, falling back to the standard deviation when the IQR is 0 and to 1 for a constant column. Each feature is
reported as the request field it comes from (registry `sources[0]`), so the contract's meaning of `reasons[].feature`, "a request
field name", holds. A field with several features (`hour_sin`, `hour_cos`, `is_working_hours` → `hour_of_day`) takes the largest z.
Only z ≥ 1 counts, at most 5 fields, and the shares sum to 1. Left out: the `_missing` flags (they report an older contract version or a
null, not behaviour, and their z would drown everything else) and `cred_employment` / `cred_kyc` (traffic mix; an unknown family,
`cred_other`, still counts). The reasons point at what is unusual about the event. They do not explain the forest's decision and can
miss an anomaly that only a combination of features reveals.

## 3. Configuration (`model/config/iforest-v1.yaml`)

| Key            | Value                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `random_state` | 20261213 (every fit; `n_jobs: 1`, `bootstrap: false` fixed)                                                                   |
| `grid`         | n_estimators [100, 200, 300] × max_samples [128, 256, 512] × max_features [0.6, 0.8, 1.0] × contamination ["auto", 0.01] = 54 |
| `selection`    | `pr_auc`, `tie_tolerance` 0.001, ties → smaller model                                                                         |
| `threshold`    | `fpr_target` 0.01, rule `lowest_threshold_with_fpr_at_most_target`                                                            |
| `inputs`       | `data/features-v1` (X_train, X_validation, y_validation, hash-checked) + `data/dataset-v2/validation.csv` (baseline-0 only)   |
| `output`       | `models/iforest-v1`, joblib zlib level 3, committed while ≤ 20 MB                                                             |

## 4. Outputs (`ai-service/models/iforest-v1/`)

| File                                      | What                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model.joblib`                            | `joblib.dump` of the fitted estimator only (587 798 bytes, **committed**: under 20 MB)                                                                                                                                                                                                                                                                                                                                                  |
| `model-manifest.json`                     | model_version, `model_sha256`, hyperparameters, contamination, threshold, fpr_target, validation metrics (model + baseline-0), validation scores SHA-256, feature_names + feature_set_version, transformer params SHA-256, reason stats, input hashes (features + dataset manifests, matrices), data sources, python / sklearn / numpy / scipy / joblib versions, random_state, config SHA-256, trained_at, SHA-256 of every other file |
| `training-report.md` + `charts/*.png`     | Threshold sweep, PR and ROC curves (with baseline-0), score histograms per scenario, per-scenario recall, comparison, grid                                                                                                                                                                                                                                                                                                              |
| `grid-results.csv`, `threshold-sweep.csv` | All 54 grid points; the full sweep (one row per distinct validation score)                                                                                                                                                                                                                                                                                                                                                              |
| `model-card.md`                           | Model card (Mitchell et al. 2019 sections)                                                                                                                                                                                                                                                                                                                                                                                              |
| `latency.md`                              | `python -m model.latency` output (machine-dependent, not in the manifest)                                                                                                                                                                                                                                                                                                                                                               |

Deterministic: two runs give identical scores, metrics, `model.joblib` bytes and report files; only `trained_at` differs.

## 5. Serving (Decision 080)

```mermaid
flowchart LR
  S["start-up"] --> C{"AI_MODEL_DIR"}
  C -- "unset, folder absent / 'none'" --> B["baseline-0 + WARNING log<br/>(development only)"]
  C -- "set or default present" --> L["load_model(): inside models/?<br/>manifest valid? SHA-256 = manifest?<br/>sklearn major same? feature_names +<br/>transformer params match?"]
  L -- "any check fails" --> X["ConfigError: the service does not start"]
  L -- "all pass" --> J["joblib.load(the verified bytes)<br/>IsolationForest, 24 inputs"] --> M["iforest-v1, threshold from the manifest"]
```

`POST /score`: a validated request → `features.serving.request_features()` (the same `FeatureTransformer` and params as training) →
`score = round(clip(−score_samples, 0, 1), 4)` → `is_anomaly = score >= threshold` (the manifest's 0.6421; `AI_SERVICE_ANOMALY_THRESHOLD`
applies to baseline-0 only) → `model_version: "iforest-v1"`, reasons (§2.8). `GET /health` reports `model_version` and
`contract_version`. Latency (1 000 in-process calls, [latency.md](../../ai-service/models/iforest-v1/latency.md)): **p50 4.5 ms, p95
12.0 ms** for the whole request (scorer alone p50 4.0 / p95 10.4 ms), far below the backend's ~300 ms timeout.

## 6. Results (validation, 6 966 rows: 4 886 normal, 2 080 anomalies)

**Selected:** n_estimators 100, max_samples 512, max_features 0.6, contamination "auto" (tied in effect with 0.01), PR-AUC 0.7677,
ROC-AUC 0.8688. The next best grid points (200/512/0.8 at 0.7662, 300/512/0.8 at 0.7644) are larger and not better. Larger samples help
(512 beats 256 and 128 in every row), while more trees do not.

**Threshold 0.6421:** recall **0.1976**, precision 0.8954, FPR **0.0098**, F1 0.3237 (TP 411, FP 48, FN 1 669, TN 4 838). At other FPR
targets: 0.02 → recall 0.309; 0.05 → 0.516; 0.10 → 0.700.

| Anomaly type              | Rows | iforest-v1 recall | baseline-0 recall (same FPR rule) | baseline-0 recall at its fixed 0.7 (FPR 0.036) |
| ------------------------- | ---: | ----------------: | --------------------------------: | ---------------------------------------------: |
| burst_sessions            |  525 |         **0.000** |                             0.000 |                                          0.581 |
| credential_multi_verifier |  214 |         **0.000** |                             0.005 |                                          0.150 |
| fetch_limit_abuse         |   58 |             0.155 |                             0.466 |                                          0.724 |
| odd_hour_activity         |  212 |             0.118 |                             0.000 |                                          0.514 |
| repeated_failures         |  469 |             0.237 |                             0.377 |                                          0.657 |
| stale_status_spike        |  217 |             0.452 |                             0.507 |                                          0.747 |
| unrecognised_device       |  385 |             0.436 |                             0.117 |                                          0.920 |

| Scorer                 | PR-AUC | ROC-AUC | Threshold | Recall | Precision |    FPR |
| ---------------------- | -----: | ------: | --------: | -----: | --------: | -----: |
| iforest-v1             | 0.7677 |  0.8688 |    0.6421 | 0.1976 |    0.8954 | 0.0098 |
| baseline-0 (FPR rule)  | 0.7907 |  0.8921 |    0.9976 | 0.1731 |    0.9326 | 0.0053 |
| baseline-0 (fixed 0.7) | 0.7907 |  0.8921 |    0.7000 | 0.6308 |    0.8805 | 0.0364 |

**Reading the comparison honestly.** At the same false-positive budget (FPR ≤ 1 %) the model finds a little more than the hand-written
rules (recall 0.198 vs 0.173), but its ranking is not better overall (PR-AUC 0.768 vs 0.791). baseline-0's rules were written from the
generator's own parameters, so on this synthetic data it is optimistic by construction. The model learned only from normal traffic. Both
are weak at 1 % FPR, because the normal score distribution has a long upper tail ([score histograms](../../ai-service/models/iforest-v1/charts/score-histograms.png)).

## 7. Step 0 facts (before training)

- Matrices (feature set v1, dataset v2): X_train 16 697 × 24 (normal only), X_validation 6 966 × 24, X_test 7 434 × 24 (not read).
- Validation per group: normal 4 886, burst_sessions 525, repeated_failures 469, unrecognised_device 385, stale_status_spike 217,
  credential_multi_verifier 214, odd_hour_activity 212, fetch_limit_abuse 58.
- Installed and pinned: scikit-learn 1.10.0, joblib 1.6.0 (new in `requirements.txt`; scipy 1.18.1 and threadpoolctl 3.8.0 come with
  them), numpy 2.5.5 (already pinned), Python 3.13.14.
- Before this task, `/score` always used `BaselineScorer` (`create_app(config, scorer)` without a scorer) and the threshold from
  `AI_SERVICE_ANOMALY_THRESHOLD`; the feature vector was computed and ignored.

## 8. Findings and limitations

- **The learned caps of feature set v1 hide the volume anomalies (main finding).** Caps are the 99.5th percentile of normal-only train:
  `org_sessions_1h` 9, `org_wrong_nonce_1h` 1, `org_status_stale_1h` 1. 91.6 % of burst rows sit exactly at the train maximum of
  `log_org_sessions_1h`, where about 1 % of normal train rows also sit. To the forest a 40-session burst looks like the busiest normal
  hour, hence burst recall 0. The same holds for `credential_distinct_verifiers_1h` (cap 1, constant in train), so
  `credential_multi_verifier` scores like normal traffic. **TODO (feature set v2, a new feature set version):** fixed domain caps (for
  example 500 sessions, 50 verifiers) instead of train percentiles, then retrain as `iforest-v2`. A strict `xfail` test
  (`test_a_session_burst_is_flagged`) turns into a failure when this is fixed, as a reminder to update the docs.
- **None of the contract's anomaly examples reaches 0.6421.** Stale, replay, failures, odd-hour and device examples score above every
  normal example (tested); burst, fetch-limit and multi-verifier do not; the edge-maximum example is flagged.
- **Synthetic data:** 99.99 % of the dataset is synthetic (2 real rows). The results show the model separates the generator's
  patterns, not real abuse.
- **Concept drift:** verifier traffic will change; retrain and recalibrate on real events (the model card's maintenance section).
- **Approximate reasons** (§2.8).
- **Older contract versions:** a 1.0 / 1.1 request has missing-value flags the model almost never saw in training (train has 2 real
  pre-1.2 rows); their scores were checked on the contract examples (normal 0.43–0.53) but not evaluated on a dataset.

- **Test-set evaluation (13 Dec, Decision 081, [evaluation.md](evaluation.md)):** test FPR 0.0098 [0.0075, 0.0128] at 0.6421, detection
  rate 0.138, 20 / 31 episodes; baseline-0 makes fewer errors (McNemar p = 0.0048); stress set FPR 0.0051, detection 0.107. 44 of 53
  test false positives come from org-level context spill-over during an episode. The test split is now spent.

## 9. Files

`ai-service/model/`: `core.py` (score, reasons), `metrics.py`, `data.py` (inputs, test guard), `train.py`, `report.py`, `loader.py`,
`latency.py`, `config/iforest-v1.yaml`. Service: `app/scoring/iforest.py`, `app/__init__.py` (`load_scorer`), `app/config.py`
(`AI_MODEL_DIR`). Tests: `tests/test_model_metrics.py`, `test_model_train.py`, `test_model_loader.py`, `test_model_serving.py`.
Alternatives considered: [comparison-notes.md §2.35](../thesis/comparison-notes.md).
