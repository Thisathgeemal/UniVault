"""training-report.md, its charts, threshold-sweep.csv and model-card.md (offline, matplotlib Agg).

Deterministic: no clock (trained_at stays in the manifest only), no paths, PNGs without the Software
tag. Colours: the palette of features/report.py (the dataviz reference palette, already validated):
iforest-v1 = categorical slot 1 (blue), baseline-0 = slot 2 (orange), normal rows = neutral grey,
anomaly types = their slots 1-7. One y-axis per panel; legends for two series.
"""

from __future__ import annotations

import io
from collections.abc import Sequence
from typing import TYPE_CHECKING, Any, Final

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402 (after the backend is chosen)
import numpy as np  # noqa: E402

from features.report import INK, NORMAL_COLOUR, SCENARIO_COLOURS, SECONDARY  # noqa: E402
from model.metrics import (  # noqa: E402
    BoolArray,
    FloatArray,
    Sweep,
    choose_threshold,
    confusion_at,
    roc_points,
    sweep,
)

if TYPE_CHECKING:
    from model.train import GridResult

IFOREST_COLOUR: Final = "#257de0"
BASELINE_COLOUR: Final = "#f47230"
GRID_COLOUR: Final = "#e6e6e6"
TARGET_COLOUR: Final = "#666666"
FPR_LEVELS: Final = (0.001, 0.005, 0.01, 0.02, 0.05, 0.1)


def _png(figure: Any) -> bytes:
    buffer = io.BytesIO()
    figure.savefig(buffer, format="png", dpi=110, metadata={"Software": None})
    plt.close(figure)
    return buffer.getvalue()


def _style(axis: Any) -> None:
    for side in ("top", "right"):
        axis.spines[side].set_visible(False)
    axis.tick_params(colors=SECONDARY, labelsize=8)
    axis.grid(color=GRID_COLOUR, linewidth=0.6)
    axis.set_axisbelow(True)


def _table(header: Sequence[str], rows: Sequence[Sequence[Any]]) -> str:
    lines = ["| " + " | ".join(header) + " |", "|" + "|".join("---" for _ in header) + "|"]
    lines += ["| " + " | ".join(str(v) for v in row) + " |" for row in rows]
    return "\n".join(lines)


def _p(value: float) -> str:
    return f"{value:.4f}"


# --- charts --------------------------------------------------------------------------------------


def threshold_sweep_png(s: Sweep, threshold: float, fpr_target: float) -> bytes:
    figure, (top, bottom) = plt.subplots(2, 1, figsize=(8, 6.4), sharex=True)
    top.plot(s.thresholds, s.recall, color=IFOREST_COLOUR, linewidth=2, label="recall")
    top.plot(s.thresholds, s.precision, color=BASELINE_COLOUR, linewidth=2, label="precision")
    top.set_ylabel("recall / precision", color=SECONDARY, fontsize=9)
    top.set_ylim(0, 1.02)
    top.legend(frameon=False, fontsize=8, loc="lower left")
    fpr = np.maximum(s.fpr, 1e-5)
    bottom.plot(s.thresholds, fpr, color=IFOREST_COLOUR, linewidth=2, label="FPR (normal rows)")
    bottom.axhline(fpr_target, color=TARGET_COLOUR, linestyle="--", linewidth=1)
    bottom.text(
        s.thresholds[0], fpr_target * 1.15, f"target {fpr_target:g}", color=SECONDARY, fontsize=8
    )
    bottom.set_yscale("log")
    bottom.set_ylabel("false positive rate (log)", color=SECONDARY, fontsize=9)
    bottom.set_xlabel("threshold on the score (flag when score >= threshold)", fontsize=9)
    for axis in (top, bottom):
        axis.axvline(threshold, color=INK, linewidth=1)
        _style(axis)
    top.text(threshold, 1.0, f"  chosen {threshold:.4f}", color=INK, fontsize=8, va="top")
    figure.suptitle("Threshold sweep on validation (iforest-v1)", fontsize=10, color=INK)
    figure.tight_layout()
    return _png(figure)


def pr_png(model: Sweep, baseline: Sweep, model_ap: float, base_ap: float) -> bytes:
    figure, axis = plt.subplots(figsize=(6, 5))
    axis.step(
        model.recall,
        model.precision,
        where="post",
        color=IFOREST_COLOUR,
        linewidth=2,
        label=f"iforest-v1 (PR-AUC {model_ap:.3f})",
    )
    axis.step(
        baseline.recall,
        baseline.precision,
        where="post",
        color=BASELINE_COLOUR,
        linewidth=2,
        label=f"baseline-0 (PR-AUC {base_ap:.3f})",
    )
    prevalence = model.positives / (model.positives + model.negatives)
    axis.axhline(prevalence, color=TARGET_COLOUR, linestyle="--", linewidth=1)
    axis.text(0.02, prevalence + 0.01, f"chance {prevalence:.3f}", color=SECONDARY, fontsize=8)
    axis.set_xlabel("recall", fontsize=9)
    axis.set_ylabel("precision", fontsize=9)
    axis.set_xlim(0, 1.01)
    axis.set_ylim(0, 1.02)
    axis.legend(frameon=False, fontsize=8, loc="lower left")
    axis.set_title("Precision-recall on validation", fontsize=10, color=INK)
    _style(axis)
    figure.tight_layout()
    return _png(figure)


def roc_png(model: Sweep, baseline: Sweep, model_auc: float, base_auc: float) -> bytes:
    figure, axis = plt.subplots(figsize=(6, 5))
    for s, colour, label in (
        (model, IFOREST_COLOUR, f"iforest-v1 (ROC-AUC {model_auc:.3f})"),
        (baseline, BASELINE_COLOUR, f"baseline-0 (ROC-AUC {base_auc:.3f})"),
    ):
        fpr, tpr = roc_points(s)
        axis.plot(fpr, tpr, color=colour, linewidth=2, label=label, drawstyle="steps-post")
    axis.plot([0, 1], [0, 1], color=TARGET_COLOUR, linestyle="--", linewidth=1)
    axis.set_xlabel("false positive rate", fontsize=9)
    axis.set_ylabel("true positive rate (recall)", fontsize=9)
    axis.legend(frameon=False, fontsize=8, loc="lower right")
    axis.set_title("ROC on validation", fontsize=10, color=INK)
    _style(axis)
    figure.tight_layout()
    return _png(figure)


def histograms_png(scores: FloatArray, types: Sequence[str | None], threshold: float) -> bytes:
    kinds = np.array(["normal" if t is None else t for t in types], dtype=object)
    scenarios = [s for s in SCENARIO_COLOURS if (kinds == s).any()]
    cols = 4
    rows = -(-len(scenarios) // cols)
    figure, axes = plt.subplots(rows, cols, figsize=(cols * 3.4, rows * 2.7), squeeze=False)
    bins = np.linspace(float(scores.min()), float(scores.max()), 41)
    normal = scores[kinds == "normal"]
    for i, axis in enumerate(np.ravel(axes)):
        if i >= len(scenarios):
            axis.axis("off")
            continue
        name = scenarios[i]
        axis.hist(normal, bins=bins, density=True, color=NORMAL_COLOUR, alpha=0.75, label="normal")
        axis.hist(
            scores[kinds == name],
            bins=bins,
            density=True,
            color=SCENARIO_COLOURS[name],
            alpha=0.75,
            label=name,
        )
        axis.axvline(threshold, color=INK, linewidth=1)
        axis.set_title(name, fontsize=8, color=INK)
        axis.legend(frameon=False, fontsize=6, loc="upper left")
        _style(axis)
    figure.suptitle(
        f"Score density on validation: normal vs each anomaly type (line = threshold {threshold:.4f})",
        fontsize=10,
        color=INK,
    )
    figure.tight_layout(rect=(0, 0, 1, 0.95))
    return _png(figure)


def per_scenario_png(model: dict[str, Any], baseline: dict[str, Any]) -> bytes:
    names = list(model)
    figure, axis = plt.subplots(figsize=(7.5, 0.55 * len(names) + 1.4))
    y = np.arange(len(names))
    height = 0.38
    axis.barh(
        y - height / 2,
        [model[n]["recall"] for n in names],
        height=height,
        color=IFOREST_COLOUR,
        label="iforest-v1",
        edgecolor="#ffffff",
    )
    axis.barh(
        y + height / 2,
        [baseline[n]["recall"] for n in names],
        height=height,
        color=BASELINE_COLOUR,
        label="baseline-0",
        edgecolor="#ffffff",
    )
    for i, n in enumerate(names):
        axis.text(
            model[n]["recall"] + 0.01,
            i - height / 2,
            f"{model[n]['recall']:.2f}",
            va="center",
            fontsize=7,
            color=INK,
        )
    axis.set_yticks(y, names, fontsize=8)
    axis.invert_yaxis()
    axis.set_xlim(0, 1.1)
    axis.set_xlabel("recall at each scorer's FPR-target threshold", fontsize=9)
    axis.legend(frameon=False, fontsize=8, loc="lower right")
    axis.set_title("Recall per anomaly type (validation)", fontsize=10, color=INK)
    _style(axis)
    figure.tight_layout()
    return _png(figure)


# --- the report ----------------------------------------------------------------------------------


def sweep_csv(s: Sweep) -> str:
    lines = ["threshold,tp,fp,recall,precision,fpr"]
    for t, tp, fp, r, p, f in zip(
        s.thresholds, s.tp, s.fp, s.recall, s.precision, s.fpr, strict=True
    ):
        lines.append(f"{t:.4f},{tp},{fp},{r:.6f},{p:.6f},{f:.6f}")
    return "\n".join(lines) + "\n"


def _at_row(name: str, m: dict[str, Any], at: dict[str, Any]) -> list[str]:
    return [
        name,
        _p(m["pr_auc"]),
        _p(m["roc_auc"]),
        _p(at["threshold"]),
        _p(at["recall"]),
        _p(at["precision"]),
        _p(at["fpr"]),
        _p(at["f1"]),
        f"{at['tp']} / {at['fp']} / {at['fn']} / {at['tn']}",
    ]


def training_report(
    *,
    manifest: dict[str, Any],
    results: list[GridResult],
    selected: GridResult,
    scores: FloatArray,
    baseline: FloatArray,
    labels: BoolArray,
    types: Sequence[str | None],
) -> tuple[str, dict[str, bytes]]:
    """(training-report.md, {file name: bytes}) - charts and threshold-sweep.csv."""
    m = manifest["validation_metrics"]
    b = manifest["baseline_validation_metrics"]
    threshold = manifest["threshold"]
    target = manifest["fpr_target"]
    s_model = sweep(scores, labels)
    s_base = sweep(baseline, labels)
    at = m["at_threshold"]
    files = {
        "threshold-sweep.csv": sweep_csv(s_model).encode("utf-8"),
        "charts/threshold-sweep.png": threshold_sweep_png(s_model, threshold, target),
        "charts/pr-curve.png": pr_png(s_model, s_base, m["pr_auc"], b["pr_auc"]),
        "charts/roc-curve.png": roc_png(s_model, s_base, m["roc_auc"], b["roc_auc"]),
        "charts/score-histograms.png": histograms_png(scores, types, threshold),
        "charts/per-scenario-recall.png": per_scenario_png(m["per_scenario"], b["per_scenario"]),
    }
    levels = []
    for level in FPR_LEVELS:
        t = choose_threshold(s_model, level)
        c = confusion_at(scores, labels, t)
        levels.append([f"{level:g}", _p(t), _p(c["recall"]), _p(c["precision"]), _p(c["fpr"])])
    grid_rows = []
    for r in sorted(results, key=lambda r: (-r.metrics["pr_auc"], r.point.size_key())):
        p = r.point
        a = r.metrics["at_threshold"]
        grid_rows.append(
            [
                p.n_estimators,
                p.max_samples,
                p.max_features,
                p.contamination,
                _p(r.metrics["pr_auc"]),
                _p(r.metrics["roc_auc"]),
                _p(a["threshold"]),
                _p(a["recall"]),
                _p(a["precision"]),
                "**selected**" if r is selected else "",
            ]
        )
    scenario_rows = [
        [
            name,
            entry["rows"],
            f"{entry['flagged']} ({_p(entry['recall'])})",
            _p(b["per_scenario"][name]["recall"]),
            _p(b["per_scenario_at_default"][name]["recall"]),
        ]
        for name, entry in m["per_scenario"].items()
    ]
    hyper = manifest["hyperparameters"]
    contamination_pairs = sum(
        1
        for r in results
        if r.point.contamination == "auto"
        and any(
            o.point.contamination != "auto"
            and (o.point.n_estimators, o.point.max_samples, o.point.max_features)
            == (r.point.n_estimators, r.point.max_samples, r.point.max_features)
            and o.metrics["pr_auc"] == r.metrics["pr_auc"]
            for o in results
        )
    )
    data = manifest["data"]
    text = f"""# Training report: {manifest["model_version"]}

Generated by `python -m model.train --config model/config/iforest-v1.yaml` (config SHA-256
`{manifest["config_sha256"]}`). Design and concepts: docs/ai/model-iforest-v1.md. Model card:
[model-card.md](model-card.md). Everything below is measured on the **validation** split
({manifest["inputs"]["validation_rows"]} rows); the model was fitted on X_train
({manifest["inputs"]["train_rows"]} rows, normal only). The test split was not read.

## Selected model

| setting | value |
|---|---|
| estimator | `{manifest["estimator"]}` (scikit-learn {manifest["versions"]["sklearn"]}) |
| n_estimators | {hyper["n_estimators"]} |
| max_samples | {hyper["max_samples"]} |
| max_features | {hyper["max_features"]} |
| contamination | {hyper["contamination"]} (offset_ only, see below) |
| bootstrap / n_jobs | {hyper["bootstrap"]} / {hyper["n_jobs"]} |
| random_state | {manifest["random_state"]} |
| model.joblib | {manifest["model_bytes"]} bytes, SHA-256 `{manifest["model_sha256"]}` |
| validation scores SHA-256 | `{manifest["validation_scores_sha256"]}` |

Selection: the best `{manifest["selection"]["metric"]}` of {manifest["selection"]["grid_size"]} grid
points; results within {manifest["selection"]["tie_tolerance"]} of the best count as a tie and the
smaller model wins (n_estimators x max_samples, then trees, samples, features, contamination "auto"
first).

**Contamination.** `score = -score_samples(x)` does not depend on `contamination`: it only sets
sklearn's internal `offset_`, which `predict()` and `decision_function()` use. UniVault never calls
them; it flags with the threshold below on the [0, 1] score. The grid shows it: {contamination_pairs}
of {sum(1 for r in results if r.point.contamination == "auto")} "auto" / fraction pairs (same trees, other contamination) have identical PR-AUC,
because their scores are identical.

## Decision threshold

Rule: the **lowest** score threshold whose false positive rate on the normal validation rows is at
most **{target}**. Score = `round(clip(-score_samples(x), 0, 1), 4)`, the contract's `score`, so
`is_anomaly = score >= {threshold:.4f}` behaves exactly as measured here.

| threshold | recall | precision | FPR | F1 | TP / FP / FN / TN |
|---|---|---|---|---|---|
| **{threshold:.4f}** | {_p(at["recall"])} | {_p(at["precision"])} | {_p(at["fpr"])} | {_p(at["f1"])} | {at["tp"]} / {at["fp"]} / {at["fn"]} / {at["tn"]} |

![threshold sweep](charts/threshold-sweep.png)

The same rule at other FPR targets (the full sweep, one row per distinct score, is
[threshold-sweep.csv](threshold-sweep.csv)):

{_table(["FPR target", "threshold", "recall", "precision", "FPR"], levels)}

Precision depends on the share of anomalies: validation holds about
{100 * s_model.positives / (s_model.positives + s_model.negatives):.0f} % anomalies, production far
fewer, so production precision at the same FPR is much lower. FPR is the stable quantity (it is
measured on normal rows only), which is why the threshold is set by it.

## Curves

![PR curve](charts/pr-curve.png)

![ROC curve](charts/roc-curve.png)

## Score distributions

![score histograms](charts/score-histograms.png)

## Per-scenario recall

At each scorer's own FPR <= {target} threshold (baseline-0 also at its fixed 0.7):

{_table(["anomaly type", "rows", "iforest-v1 flagged (recall)", "baseline-0 recall", "baseline-0 recall @ 0.7"], scenario_rows)}

![per-scenario recall](charts/per-scenario-recall.png)

## baseline-0 vs iforest-v1

baseline-0 scores the same validation rows as contract 1.2 requests (a real row from before event
schema 4 as 1.1). Both scorers' thresholds come from the same rule; baseline-0's rules were
hand-written from the generator's parameters, so it is optimistic on this synthetic data by
construction (docs/ai/ai-service-design.md §5).

{_table(["scorer", "PR-AUC", "ROC-AUC", "threshold", "recall", "precision", "FPR", "F1", "TP / FP / FN / TN"], [_at_row("iforest-v1", m, m["at_threshold"]), _at_row("baseline-0 (FPR rule)", b, b["at_threshold"]), _at_row("baseline-0 (fixed 0.7)", b, b["at_default_threshold"])])}

## Grid results

All {len(results)} grid points, best PR-AUC first (also [grid-results.csv](grid-results.csv)):

{_table(["n_estimators", "max_samples", "max_features", "contamination", "PR-AUC", "ROC-AUC", "threshold", "recall", "precision", ""], grid_rows)}

## Data

Dataset {data["dataset_version"]}: {data["dataset_by_source"]} rows by source (synthetic share
{100 * (data["synthetic_share"] or 0):.2f} %). Validation by source: {data["validation_by_source"]}.
These are **synthetic** results: they show that the model separates the generator's anomaly
patterns, not how it will behave on real verifier traffic.
"""
    return text, files


def model_card(manifest: dict[str, Any]) -> str:
    m = manifest["validation_metrics"]
    b = manifest["baseline_validation_metrics"]
    at = m["at_threshold"]
    hyper = manifest["hyperparameters"]
    data = manifest["data"]
    scenarios = _table(
        ["anomaly type", "validation rows", "recall at the threshold"],
        [[n, e["rows"], _p(e["recall"])] for n, e in m["per_scenario"].items()],
    )
    weakest = min(m["per_scenario"].items(), key=lambda item: item[1]["recall"])
    return f"""# Model card: {manifest["model_version"]}

Following the sections of Mitchell et al., "Model Cards for Model Reporting" (2019). Generated by
`python -m model.train`; numbers from [model-manifest.json](model-manifest.json) and
[training-report.md](training-report.md). Design: docs/ai/model-iforest-v1.md.

## Model details

- **What:** an Isolation Forest (`{manifest["estimator"]}`, scikit-learn
  {manifest["versions"]["sklearn"]}) that scores one verification event for anomalous behaviour of
  the verifier organisation's traffic. Unsupervised: fitted on normal events only.
- **Version:** `{manifest["model_version"]}`; feature set v{manifest["feature_set_version"]}
  ({len(manifest["feature_names"])} features); contract 1.0-1.2 requests.
- **Hyperparameters:** n_estimators {hyper["n_estimators"]}, max_samples {hyper["max_samples"]},
  max_features {hyper["max_features"]}, bootstrap false, random_state {manifest["random_state"]};
  contamination {hyper["contamination"]} (affects sklearn's offset_ only, never the score).
- **Output:** a score in [0, 1] = s(x) = 2^(-E(h(x)) / c(n)) (4 decimals), `is_anomaly` = score >=
  {manifest["threshold"]:.4f}, and up to five approximate reasons.
- **Developer:** UniVault final year project (solo), Sprint 4, December 2026. Decisions 077-080.
- **File:** `model.joblib` ({manifest["model_bytes"]} bytes), SHA-256 `{manifest["model_sha256"]}`,
  verified before loading.

## Intended use

- **Primary use:** an **advisory** flag for the verifier's staff: "this verification happened in
  unusual circumstances; review it" (FR-VER-04). It supports a human decision.
- **Never:** an automatic rejection, a reason to override a cryptographic result (a valid
  presentation stays accepted, Decision 069), a judgement about a holder, or a credit / employment
  decision about a person.
- **Users:** the UniVault backend (the only client) and, through it, verifier staff.
- **Out of scope:** issuer-side events, wallet events, any traffic unlike the synthetic generator's
  until the model is retrained on real data.

## Factors

- **Groups evaluated:** the seven synthetic anomaly types against normal traffic (per-scenario
  recall below). No person-level attributes exist in the data (codes, counts and times only), so
  no demographic factors can be or are evaluated.
- **Relevant factors:** time of day (working hours 08:00-18:00 Colombo), verifier size (volume),
  contract version of the request (a 1.0 / 1.1 request lacks fields; they are imputed and flagged),
  organisations with little history.

## Metrics

- **Selection:** PR-AUC (average precision) on validation, because flags are only useful when the
  events ranked highest are mostly anomalies.
- **Threshold:** set by false positive rate on normal validation events (FPR <= {manifest["fpr_target"]}).
- **Validation results:** PR-AUC {_p(m["pr_auc"])}, ROC-AUC {_p(m["roc_auc"])}; at the threshold
  recall {_p(at["recall"])}, precision {_p(at["precision"])}, FPR {_p(at["fpr"])}, F1 {_p(at["f1"])}.
  baseline-0 (hand-written rules) on the same rows: PR-AUC {_p(b["pr_auc"])}, recall at its own
  FPR-rule threshold {_p(b["at_threshold"]["recall"])}.

{scenarios}

## Evaluation data

Dataset {data["dataset_version"]} validation split ({manifest["inputs"]["validation_rows"]} rows:
{data["validation_groups"]}), a later time period than train with whole anomaly episodes kept in
one split (Decision 074). The test split was **not** used for training, selection or the threshold.

## Training data

X_train of feature set v1: {manifest["inputs"]["train_rows"]} **normal** events (Decision 077).
**Synthetic share:** {100 * (data["synthetic_share"] or 0):.2f} % of the dataset is synthetic
({data["dataset_by_source"]}): generated Sri Lankan verifier traffic (pipeline/config/dataset-v2.yaml),
plus the few real events exported from development. No personal data: codes, counts and times only.

## Threshold rationale

The threshold is the lowest score whose false positive rate on normal validation events is at most
{100 * manifest["fpr_target"]:g} %. The focus is the false positive rate (MPR §3.7.5): every flag
costs a verifier's time, and a flag that is usually wrong teaches staff to ignore it. FPR is
measured on normal events only, so it does not depend on how many anomalies the validation split
happens to contain; precision does, and is much lower in production, where anomalies are rare.

## Quantitative analyses

Charts in [training-report.md](training-report.md): threshold sweep, PR and ROC curves (with
baseline-0), score histograms per anomaly type, per-scenario recall, all {manifest["selection"]["grid_size"]}
grid points. Weakest scenario: `{weakest[0]}` (recall {_p(weakest[1]["recall"])}).

## Limitations

- **Synthetic data.** Nearly every row is generated; the anomalies are the generator's patterns.
  High validation numbers show the model finds those patterns, not that it will find real abuse.
- **Concept drift.** Verifier traffic changes (new verifiers, seasons, Poya days, product launches);
  scores of unchanged behaviour drift and the threshold's FPR stops holding.
- **Approximate reasons.** Reasons are robust z-scores of single features against the train medians
  (|x - median| / IQR), reported as request fields; they are not the forest's own explanation and can
  miss an anomaly that only a combination of features shows.
- **Feature limits:** `credential_multi_verifier` is nearly invisible (the learned cap of
  `credential_distinct_verifiers_1h` is 1 on normal-only train; features-v1.md §9); the 24 h failure
  ratio is not smoothed; new organisations have small counts.
- **Unsupervised:** anything unusual is flagged, including legitimate new behaviour.

## Ethical considerations

- Advisory only and never an auto-reject: a false positive costs a review, not a person's access.
- The verifier is scored, not the holder: no claims, names, identifiers, network hints or device
  identity reach the model (Decisions 062, 070, 072).
- A flag must not be presented to staff as evidence of fraud by the holder; the portal wording
  should say "unusual circumstances, review".
- Biased behaviour is possible for small or unusual (for example night-shift) verifiers, which look
  unusual by construction; monitor flag rates per organisation once real data exists.

## Maintenance and retraining

- Retrain (`python -m model.train --config model/config/iforest-v1.yaml`) on a new dataset version
  when real events are available, when the feature set changes, or when the flag rate on real
  traffic drifts from {100 * manifest["fpr_target"]:g} %; the new model gets a new `model_version`.
- Recalibrate the threshold on a fresh validation split every retraining; evaluate on the untouched
  test split once, at the end.
- The loader refuses a model whose SHA-256, feature names, transformer params or scikit-learn major
  version do not match; a scikit-learn upgrade means retraining (pickled trees are version-bound).
"""
