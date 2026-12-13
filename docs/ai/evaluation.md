# Evaluation of iforest-v1 on the test split and the stress set

**Status:** done once, 13 Dec 2026 (Decision 081). **Code:** `ai-service/evaluation/` (metrics, breakdowns, errors, report, run),
`ai-service/pipeline/stress.py`. **Outputs:** [docs/thesis/ai-evaluation/](../thesis/ai-evaluation/) (report, figures fig-ai-01…10,
tables tab-ai-01…08, `results.json`, `run-metadata.json`, the notebook's HTML export). **Notebook:**
`ai-service/notebooks/ai-evaluation.ipynb`.

Background: [model-iforest-v1.md](model-iforest-v1.md) (training, the threshold rule, the known limitation in §8),
[features-v1.md](features-v1.md), [dataset-v1.md](dataset-v1.md) (dataset v2 uses the same pipeline with contract 1.2 columns).

## 1. Purpose

Training and tuning (Decisions 077–078) only used the train and validation splits. This step measures the frozen model **once** on
data it has never influenced: the test split of dataset v2 / feature set v1, and a new out-of-distribution stress set. The
**primary metric is the false positive rate (FPR) at the threshold tuned on validation (0.6421)**: MPR §3.7.5 and Table 3.5 ask for
false positives "as low as practically achievable", because every flag costs a verifier's staff time and a holder's patience. The
detection rate (TPR, recall) is reported next to it, never traded against it in this step.

## 2. Test discipline

The test split is used exactly once, by `python -m evaluation.run`, under these rules (each is enforced in code and tested):

| Rule                                   | How                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The data is the committed data         | `verify_features()` recomputes the SHA-256 of `X_test.csv`, `y_test.csv`, the validation files and `transformer-params.json` and compares them with `data/features-v1/manifest.json`, and `test.csv` of dataset v2 with both manifests. Any mismatch stops the run before a score is computed (`EvaluationError`).                                                                                                                        |
| The model is the committed model       | Loaded ONLY through `model.loader.load_model()` (SHA-256 before `joblib.load`, sklearn major, feature names, transformer-params hash).                                                                                                                                                                                                                                                                                                    |
| No refit, no new threshold or settings | `FrozenModel` exposes `scores()` and `flags()` only; it refuses attribute changes (`FrozenModelError`). The threshold is read from the manifest. `fingerprint()` before and `assert_unchanged()` after the run compare the model's parameters and pickle hash. A test patches `IsolationForest.fit` to fail and runs the whole evaluation; a static scan refuses `.fit(` / `choose_threshold(` outside the descriptive sensitivity table. |
| Validation scores are the training's   | The validation scores recomputed by the frozen model must have the manifest's `validation_scores_sha256`.                                                                                                                                                                                                                                                                                                                                 |
| The stress set never trains anything   | `model/data.py` refuses any path whose part starts with `stress` (and `X_stress` / `y_stress` by name), as it refuses the test split.                                                                                                                                                                                                                                                                                                     |
| The run is recorded                    | `run-metadata.json`: the timestamp in +05:30, git commit, model sha256, transformer-params sha256, every input hash, package versions, the bootstrap seed and resamples.                                                                                                                                                                                                                                                                  |

## 3. Confusion matrix and rates

At the threshold t, an event is flagged when its score ≥ t. With TP, FP, TN, FN counted against the labels:

- **FPR** = FP / (FP + TN): the share of normal events flagged. **Specificity** = 1 − FPR.
- **TPR** (detection rate, recall) = TP / (TP + FN). **Precision** = TP / (TP + FP). **F1** = 2PR / (P + R).
- **PR-AUC** (average precision) and **ROC-AUC** do not depend on the threshold; PR-AUC depends on the share of anomalies (27 % in the
  test split), so it is not comparable across sets with different shares (the stress set has 6 %).

An undefined rate (an empty denominator, for example the FPR of real data with no real rows) is reported as "not estimable", never
as 0.

## 4. Confidence intervals

- **Wilson score interval (95 %)** for a proportion k / n (FPR, TPR, episode detection). It stays inside [0, 1] and behaves at k = 0
  and small n, where the normal approximation fails. The edges are exact: 0 when k = 0, 1 when k = n.
- **Bootstrap (95 % percentile, 2 000 resamples, PCG64 seed 20261213)** for PR-AUC, ROC-AUC, F1 and the paired differences. The
  resampling is **episode-aware**: every anomaly episode and every normal session is a cluster, and whole clusters are resampled,
  stratified by label. Events of one episode are not independent (one burst gives dozens of rows), so a row bootstrap would make the
  interval too narrow. The Wilson interval treats rows as independent; the episode bootstrap of the detection rate is reported next
  to it as the honest one.

## 5. Comparison with the baseline

`baseline-0` (the placeholder rules) is scored on the same rows at its own validation-tuned threshold from the manifest (0.9976, the
same FPR ≤ 1 % rule), and at its fixed 0.7 for reference.

- **McNemar's exact test** on the paired correct / incorrect decisions: only the discordant pairs count (b = only iforest-v1 correct,
  c = only baseline-0 correct); the two-sided p-value is the binomial probability of a split as extreme as b : c with p = 0.5. It
  tests "the two make the same number of errors", at their operating points.
- **ΔPR-AUC** with a paired episode bootstrap (both models scored on the same resample).

## 6. Breakdowns and episode-level detection

- Per scenario, per source (real / synthetic), per stress intensity, by hour band and by day type (month end or not).
- **Episode-level detection:** an episode is detected when at least one of its events is flagged. For each detected episode: the
  number of its events before the first flag and the **time to first detection** in minutes from its first event. Staff review flags,
  so one early flag per episode is what matters operationally.

## 7. Threshold sensitivity (descriptive only)

For FPR targets 0.5 %, 1 %, 2 % and 5 %, the threshold is chosen on **validation** with the training's own rule
(`model.metrics.choose_threshold`), then the test FPR and TPR at that threshold are reported. This shows the trade-off around the
chosen point; it is not a tuning step, and the deployed threshold stays 0.6421.

## 8. Stress set (out of distribution)

`pipeline/config/stress-v1.yaml`, built by `python -m pipeline.stress` with the same pipeline as dataset v2 (`StressGenerator`
extends the generator; contract 1.2 columns, the same contract, label, scenario and point-in-time checks, the same PII scan), then
transformed with the **saved** `transformer-params.json` (no refit; its SHA-256 is checked against the config). What is shifted:

| Shift            | Dataset v2             | stress-v1                                                                            |
| ---------------- | ---------------------- | ------------------------------------------------------------------------------------ |
| Seed             | 20261209               | 20261214                                                                             |
| Period           | Nov – Dec 2026         | 18 Jan 2027, 17 days (crosses a month end)                                           |
| Organisations    | the dataset's profiles | 2 recruiters, 4 banks, 4 retailers, 2 telcos (a profile not in training)             |
| Working hours    | the dataset's          | 09:00–18:00, 8 % outside, a 10:00–11:30 rush with 25 % of the day's sessions         |
| Month end        | none                   | the last 3 days × 1.9 volume                                                         |
| Anomaly strength | full                   | intensity 0.35, 0.5, 0.75, 1.0 per episode in turn (sizes scaled, at least 2 events) |
| Episodes         | 31 in test             | 48 (12 per intensity level)                                                          |

Result: 35 687 rows (33 548 normal, 2 139 anomalous), deterministic (two runs, identical hashes), with a manifest and a datasheet in
`data/stress-v1/`. Sri Lankan poya days are not modelled in it (verify the calendar before adding them).

## 9. Error analysis

`evaluation/errors.py`: the top false positives (highest score) and false negatives (lowest score) with their raw fields, features,
score and **approximate reasons** (robust z-scores against the train medians and IQRs, the same approximation as `/score`: not an
attribution). A pattern summary counts each candidate cause with its lift over the base rate, including **org_in_episode**: the same
organisation had an anomalous event in the previous 60 minutes.

## 10. Results (13 Dec 2026, 2 000 resamples)

Test split: 7 434 rows (5 411 normal, 2 023 anomalous, 31 episodes), **all synthetic** (the 2 real rows are in train).

| Metric (test)        | iforest-v1 at 0.6421                                                    | baseline-0 at 0.9976 |
| -------------------- | ----------------------------------------------------------------------- | -------------------- |
| **FPR**              | **0.0098 [0.0075, 0.0128]** (53 / 5 411)                                | 0.0094               |
| Detection rate (TPR) | 0.1379 [0.1236, 0.1536] (279 / 2 023); episode bootstrap [0.081, 0.206] | 0.1636               |
| Precision / F1       | 0.840 / 0.237 [0.146, 0.334]                                            |                      |
| PR-AUC / ROC-AUC     | 0.720 [0.634, 0.788] / 0.867 [0.824, 0.904]                             | 0.764 / –            |
| Episodes detected    | 20 / 31 (0.645 [0.469, 0.789])                                          | 14 / 31              |

- **Time to detection:** median 23 events and 18.9 minutes, maximum 70.9 minutes.
- **Per scenario (DR, episodes):** stale-status 0.474 (3 / 3), repeated failures 0.202 (5 / 5), device 0.182 (5 / 5), odd hour 0.097
  (4 / 5), multi-verifier 0.049 (2 / 5), burst 0.005 (1 / 5), fetch-limit 0 (0 / 3). Burst and multi-verifier are the known feature
  set v1 limitation (learned caps; model-iforest-v1.md §8).
- **McNemar:** b = 150, c = 204, p = 0.0048: baseline-0 makes significantly fewer errors at these operating points; ΔPR-AUC
  [−0.084, −0.012]. At its fixed 0.7, baseline-0 has FPR 0.043 (over four times the budget).
- **Sensitivity (validation thresholds → test FPR / TPR):** 0.5 %: 0.6596 → 0.0044 / 0.061; 1 %: 0.6421 → 0.0098 / 0.138; 2 %:
  0.6217 → 0.0185 / 0.258; 5 %: 0.5794 → 0.053 / 0.515.
- **Real data:** FPR not estimable (n = 0 real rows in test).
- **Errors:** 44 of the 53 false positives are at an organisation with an episode in the previous 60 minutes (FPR 0.063 there vs
  0.0019 otherwise): the org-level one-hour context features spill an episode over onto that organisation's normal events. The
  lowest-scoring false negatives are mostly multi-verifier, all within one IQR of normal on every feature.
- **Stress set:** FPR 0.0051 [0.0044, 0.0059], DR 0.107 [0.095, 0.121], PR-AUC 0.334, ROC-AUC 0.822, 23 / 48 episodes; by intensity
  (episodes) 0.35: 3 / 12, 0.5: 3 / 12, 0.75: 8 / 12, 1.0: 9 / 12; month-end FPR 0.0037 vs 0.0055; baseline-0 DR 0.100, McNemar
  p = 0.57; spill-over FPR 0.067 vs 0.0027.

The FPR budget holds on both sets, including a new organisation profile, a rush hour and month-end peaks. Detection is low and
uneven; the full discussion is in [evaluation-report.md](../thesis/ai-evaluation/evaluation-report.md).

## 11. Limitations

- All test rows are synthetic, generated by the same pipeline family as training: the numbers measure the model against our own
  scenario definitions, not against real attacks. The real-data FPR is not estimable.
- Labels are per event; org-level context makes normal events near an episode look anomalous, so part of the "false positives" may
  be reasonable flags for review.
- The Wilson intervals treat events as independent; the episode bootstrap is wider and more honest for detection.
- 31 test episodes (3–5 per scenario) give wide per-scenario intervals.
- The test split is now spent: a new model (iforest-v2) needs a new test split or a new dataset version for an unbiased estimate.

## 12. Commands

```powershell
cd ai-service
.\.venv\Scripts\python.exe -m pipeline.stress --config pipeline/config/stress-v1.yaml     # stress set → data/stress-v1/ (deterministic)
.\.venv\Scripts\python.exe -m evaluation.run                                              # the evaluation → docs/thesis/ai-evaluation/ + model card section (~1-2 min)
.\.venv\Scripts\python.exe -m evaluation.run --no-card --out <folder>                     # without touching the model card
.\.venv\Scripts\python.exe -m jupyter nbconvert --to notebook --execute --inplace --ExecutePreprocessor.kernel_name=python3 --ExecutePreprocessor.timeout=1200 notebooks/ai-evaluation.ipynb
.\.venv\Scripts\python.exe -m jupyter nbconvert --to html --output-dir ../docs/thesis/ai-evaluation --output ai-evaluation notebooks/ai-evaluation.ipynb
```

Two runs give identical `results.json`, tables and figures; only `run-metadata.json` (timestamp) differs.
