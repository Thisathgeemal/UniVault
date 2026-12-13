"""The thesis outputs of the evaluation: figures, tables, evaluation-report.md, model card section.

write_all(evaluation, paths) writes into paths.out_dir (docs/thesis/ai-evaluation/):

- figures fig-ai-01 ... fig-ai-10 as PNG (300 dpi) and SVG: one style, titled, labelled axes, and
  readable in greyscale (iforest-v1 = solid blue, baseline-0 = orange WITH a hatch / dashed line /
  square markers, so the two never differ by colour alone; counts printed on the confusion matrices);
- tables tab-ai-01 ... tab-ai-08 as CSV (full precision, 6 decimals) and Markdown (4 decimals);
- evaluation-report.md (method, integrity hashes, tables, figures, interpretation, limitations,
  conclusion, a draft results paragraph), results.json (every number) and run-metadata.json;
- the "Test-set evaluation" section of the model card (between EVAL_START / EVAL_END markers).

Every table and figure is built from Evaluation.results / its arrays: nothing is computed here that
evaluation/metrics.py or breakdowns.py does not already define. Deterministic (fixed SVG hash salt,
no dates in the files): two runs give identical tables, results.json and model card section.
"""

from __future__ import annotations

import csv
import io
import json
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402 (after the backend is chosen)
import numpy as np  # noqa: E402
from matplotlib.figure import Figure  # noqa: E402

from model.metrics import roc_points, sweep  # noqa: E402

from .data import EvalPaths  # noqa: E402

if TYPE_CHECKING:
    from .run import Evaluation

# the project palette (features/report.py, model/report.py: the validated dataviz reference palette)
IFOREST: Final = "#257de0"
BASELINE: Final = "#f47230"
NORMAL: Final = "#8a8a8a"
INK: Final = "#191919"
SECONDARY: Final = "#666666"
GRID: Final = "#e7e7e7"
TARGET: Final = "#444444"
HATCH: Final = "///"
DPI: Final = 300
EVAL_START: Final = "<!-- evaluation:start (written by python -m evaluation.run; do not edit) -->"
EVAL_END: Final = "<!-- evaluation:end -->"
SHORT: Final = {
    "burst_sessions": "burst sessions",
    "credential_multi_verifier": "multi-verifier",
    "fetch_limit_abuse": "fetch-limit abuse",
    "odd_hour_activity": "odd-hour activity",
    "repeated_failures": "repeated failures",
    "stale_status_spike": "stale-status spike",
    "unrecognised_device": "unrecognised device",
}

plt.rcParams.update(
    {
        "svg.hashsalt": "univault-ai-evaluation",
        "font.size": 9,
        "axes.titlesize": 10,
        "axes.titleweight": "bold",
        "axes.labelsize": 9,
        "axes.edgecolor": SECONDARY,
        "axes.labelcolor": INK,
        "xtick.color": SECONDARY,
        "ytick.color": SECONDARY,
        "legend.frameon": False,
        "legend.fontsize": 8,
        "hatch.linewidth": 0.8,
    }
)


# --- helpers --------------------------------------------------------------------------------------


def _style(axis: Any) -> None:
    for side in ("top", "right"):
        axis.spines[side].set_visible(False)
    axis.grid(color=GRID, linewidth=0.6)
    axis.set_axisbelow(True)


def f4(value: Any) -> str:
    return "n/a" if value is None else f"{float(value):.4f}"


def ci_text(prop: dict[str, Any]) -> str:
    """'0.0098 [0.0075, 0.0128]' for a proportion dict; 'n/a (n = 0)' without rows."""
    if prop.get("p") is None:
        return "n/a (n = 0)"
    return f"{prop['p']:.4f} [{prop['ci_low']:.4f}, {prop['ci_high']:.4f}]"


def boot_text(value: Any, ci: dict[str, Any] | None) -> str:
    if value is None:
        return "n/a"
    if not ci or ci.get("ci_low") is None:
        return f4(value)
    return f"{float(value):.4f} [{ci['ci_low']:.4f}, {ci['ci_high']:.4f}]"


def frac(prop: dict[str, Any]) -> str:
    return f"{prop['k']}/{prop['n']}"


@dataclass(frozen=True)
class Table:
    name: str
    title: str
    header: tuple[str, ...]
    rows: list[list[Any]]  # display rows (strings) for Markdown
    csv_header: tuple[str, ...]
    csv_rows: list[list[Any]]  # full-precision rows for CSV
    note: str = ""

    def markdown(self) -> str:
        lines = [
            "| " + " | ".join(self.header) + " |",
            "|" + "|".join("---" for _ in self.header) + "|",
            *("| " + " | ".join(str(v) for v in row) + " |" for row in self.rows),
        ]
        body = "\n".join(lines)
        return f"**{self.title}**\n\n{body}\n" + (f"\n{self.note}\n" if self.note else "")

    def csv_text(self) -> str:
        buffer = io.StringIO()
        writer = csv.writer(buffer, lineterminator="\n")
        writer.writerow(self.csv_header)
        for row in self.csv_rows:
            writer.writerow(
                ["" if v is None else (round(v, 6) if isinstance(v, float) else v) for v in row]
            )
        return buffer.getvalue()


def _pv(prop: dict[str, Any]) -> list[Any]:
    return [prop["k"], prop["n"], prop["p"], prop["ci_low"], prop["ci_high"]]


# --- tables ---------------------------------------------------------------------------------------


def table_headline(r: dict[str, Any]) -> Table:
    t = r["test"]
    m, b, boot = t["iforest"], t["baseline"], t["bootstrap"]
    spec = [
        ("FPR (primary)", ci_text(m["fpr_ci"]), ci_text(b["fpr_ci"]), "Wilson", m["fpr"], b["fpr"]),
        (
            "Detection rate (TPR)",
            ci_text(m["tpr_ci"]),
            ci_text(b["tpr_ci"]),
            "Wilson",
            m["tpr"],
            b["tpr"],
        ),
        (
            "Detection rate, episode bootstrap",
            boot_text(m["tpr"], boot["iforest_tpr"]),
            "",
            "bootstrap (episodes)",
            m["tpr"],
            None,
        ),
        ("Precision", f4(m["precision"]), f4(b["precision"]), "", m["precision"], b["precision"]),
        (
            "F1",
            boot_text(m["f1"], boot["iforest_f1"]),
            boot_text(b["f1"], boot["baseline_f1"]),
            "bootstrap (episodes)",
            m["f1"],
            b["f1"],
        ),
        (
            "Specificity",
            f4(m["specificity"]),
            f4(b["specificity"]),
            "",
            m["specificity"],
            b["specificity"],
        ),
        (
            "PR-AUC",
            boot_text(m["pr_auc"], boot["iforest_pr_auc"]),
            boot_text(b["pr_auc"], boot["baseline_pr_auc"]),
            "bootstrap (episodes)",
            m["pr_auc"],
            b["pr_auc"],
        ),
        (
            "ROC-AUC",
            boot_text(m["roc_auc"], boot["iforest_roc_auc"]),
            boot_text(b["roc_auc"], boot["baseline_roc_auc"]),
            "bootstrap (episodes)",
            m["roc_auc"],
            b["roc_auc"],
        ),
    ]
    rows = [[name, a, bb, method] for name, a, bb, method, _, _ in spec]
    rows.append(
        [
            "TP / FP / FN / TN",
            f"{m['tp']} / {m['fp']} / {m['fn']} / {m['tn']}",
            f"{b['tp']} / {b['fp']} / {b['fn']} / {b['tn']}",
            "counts",
        ]
    )
    csv_rows: list[list[Any]] = [[name, a, bb] for name, _, _, _, a, bb in spec]
    csv_rows += [[k, m[k], b[k]] for k in ("tp", "fp", "fn", "tn", "threshold")]
    return Table(
        "tab-ai-01-headline-metrics",
        f"Table AI-1. Headline test metrics at the validation-tuned thresholds (iforest-v1 "
        f"{m['threshold']}, baseline-0 {b['threshold']}); 95 % CIs in brackets",
        ("Metric", "iforest-v1", "baseline-0", "CI method"),
        rows,
        ("metric", "iforest_v1", "baseline_0"),
        csv_rows,
        f"Test split: {t['rows']} events ({t['normal']} normal, {t['anomalies']} anomalous in "
        f"{t['episodes']} episodes), all synthetic. Bootstrap: {r['bootstrap']['resamples']} "
        f"resamples, seed {r['bootstrap']['seed']}, normal events resampled singly and anomaly "
        "episodes resampled whole.",
    )


def table_per_scenario(r: dict[str, Any], key: str = "test") -> Table:
    rows, csv_rows = [], []
    for s in r[key]["per_scenario"]:
        rows.append(
            [
                SHORT.get(s["scenario"], s["scenario"]),
                s["rows"],
                ci_text(s["iforest"]),
                ci_text(s["baseline"]),
                frac(s["episodes_detected"]),
            ]
        )
        csv_rows.append(
            [
                s["scenario"],
                s["rows"],
                *_pv(s["iforest"])[2:],
                *_pv(s["baseline"])[2:],
                s["episodes"],
                s["episodes_detected"]["k"],
            ]
        )
    return Table(
        "tab-ai-02-per-scenario",
        "Table AI-2. Event-level detection rate per anomaly scenario (test; Wilson 95 % CIs)",
        ("Scenario", "Events", "iforest-v1 DR", "baseline-0 DR", "Episodes detected (iforest-v1)"),
        rows,
        (
            "scenario",
            "events",
            "iforest_dr",
            "iforest_ci_low",
            "iforest_ci_high",
            "baseline_dr",
            "baseline_ci_low",
            "baseline_ci_high",
            "episodes",
            "episodes_detected_iforest",
        ),
        csv_rows,
        "Wilson intervals treat events as independent; events of one episode are correlated, so these "
        "intervals are optimistic (narrow). The episode columns and Table AI-3 count each episode once.",
    )


def table_episode_level(r: dict[str, Any]) -> Table:
    t = r["test"]
    base = {e["group"]: e for e in t["baseline_episode_summary"]}
    rows, csv_rows = [], []
    for e in t["episode_summary"]:
        b = base[e["group"]]
        name = SHORT.get(e["group"], e["group"])
        rows.append(
            [
                name,
                e["episodes"],
                ci_text(e["detected"]),
                f4(e["median_events"]),
                f4(e["median_minutes"]),
                f4(e["max_minutes"]),
                frac(b["detected"]),
            ]
        )
        csv_rows.append(
            [
                e["group"],
                e["episodes"],
                *_pv(e["detected"]),
                e["median_events"],
                e["median_minutes"],
                e["max_minutes"],
                e["median_duration_minutes"],
                b["detected"]["k"],
            ]
        )
    return Table(
        "tab-ai-03-episode-level",
        "Table AI-3. Episode-level detection (an episode is detected when >= 1 of its events is "
        "flagged) and time to first detection (detected episodes only)",
        (
            "Scenario",
            "Episodes",
            "Detected (iforest-v1) [Wilson CI]",
            "Median events to detection",
            "Median minutes",
            "Max minutes",
            "Detected (baseline-0)",
        ),
        rows,
        (
            "scenario",
            "episodes",
            "detected",
            "n",
            "rate",
            "ci_low",
            "ci_high",
            "median_events",
            "median_minutes",
            "max_minutes",
            "median_duration_minutes",
            "baseline_detected",
        ),
        csv_rows,
        "Events and minutes are counted from the episode's first event in time order. With 3-5 "
        "episodes per scenario the per-scenario intervals are very wide.",
    )


def table_baseline(r: dict[str, Any]) -> Table:
    t = r["test"]
    m, b, d, mc = t["iforest"], t["baseline"], t["baseline_default"], t["mcnemar"]
    delta = t["bootstrap"]["delta_pr_auc"]
    dpr = None if m["pr_auc"] is None or b["pr_auc"] is None else m["pr_auc"] - b["pr_auc"]
    rows = [
        ["Threshold", f4(m["threshold"]), f4(b["threshold"]), f4(d["threshold"])],
        ["FPR", ci_text(m["fpr_ci"]), ci_text(b["fpr_ci"]), ci_text(d["fpr_ci"])],
        ["Detection rate", ci_text(m["tpr_ci"]), ci_text(b["tpr_ci"]), ci_text(d["tpr_ci"])],
        ["Precision", f4(m["precision"]), f4(b["precision"]), f4(d["precision"])],
        ["PR-AUC", f4(m["pr_auc"]), f4(b["pr_auc"]), f4(d["pr_auc"])],
        ["ROC-AUC", f4(m["roc_auc"]), f4(b["roc_auc"]), f4(d["roc_auc"])],
        [
            "Episodes detected",
            frac(t["episode_summary"][-1]["detected"]),
            frac(t["baseline_episode_summary"][-1]["detected"]),
            "",
        ],
        ["Delta PR-AUC (iforest - baseline)", boot_text(dpr, delta), "", ""],
        [
            "McNemar: both correct / only iforest / only baseline / both wrong",
            f"{mc['both_correct']} / {mc['a_only_correct']} / {mc['b_only_correct']} / {mc['both_wrong']}",
            "",
            "",
        ],
        ["McNemar exact p (two-sided)", f"{mc['p_value']:.4g}", "", ""],
    ]
    csv_rows = [
        ["threshold", m["threshold"], b["threshold"], d["threshold"]],
        ["fpr", m["fpr"], b["fpr"], d["fpr"]],
        ["tpr", m["tpr"], b["tpr"], d["tpr"]],
        ["precision", m["precision"], b["precision"], d["precision"]],
        ["pr_auc", m["pr_auc"], b["pr_auc"], d["pr_auc"]],
        ["roc_auc", m["roc_auc"], b["roc_auc"], d["roc_auc"]],
        ["delta_pr_auc", dpr, delta.get("ci_low"), delta.get("ci_high")],
        ["mcnemar_both_correct", mc["both_correct"], "", ""],
        ["mcnemar_only_iforest_correct", mc["a_only_correct"], "", ""],
        ["mcnemar_only_baseline_correct", mc["b_only_correct"], "", ""],
        ["mcnemar_both_wrong", mc["both_wrong"], "", ""],
        ["mcnemar_p_value", mc["p_value"], "", ""],
    ]
    return Table(
        "tab-ai-04-baseline-vs-iforest",
        "Table AI-4. iforest-v1 vs baseline-0 on the same test events (McNemar on paired correctness "
        "at the validation-tuned thresholds)",
        ("Measure", "iforest-v1", "baseline-0 (FPR rule)", "baseline-0 (fixed 0.7)"),
        rows,
        ("measure", "iforest_v1", "baseline_0_fpr_rule", "baseline_0_fixed_0_7"),
        csv_rows,
        "baseline-0's rules were written from the generator's own parameters, so on synthetic data it "
        "is optimistic by construction. McNemar compares the two at their FPR-rule thresholds; the "
        "fixed 0.7 column (FPR above the budget) is for reference only. Delta PR-AUC CI: paired "
        "episode-aware bootstrap.",
    )


def table_sensitivity(r: dict[str, Any]) -> Table:
    rows, csv_rows = [], []
    for s in r["test"]["threshold_sensitivity"]:
        rows.append(
            [
                f"{s['fpr_target'] * 100:g} %",
                f4(s["threshold"]),
                f4(s["validation_fpr"]),
                f4(s["validation_tpr"]),
                ci_text(s["test_fpr"]),
                ci_text(s["test_tpr"]),
                f4(s["test_precision"]),
                frac(s["episodes_detected"]),
            ]
        )
        csv_rows.append(
            [
                s["fpr_target"],
                s["threshold"],
                s["validation_fpr"],
                s["validation_tpr"],
                *_pv(s["test_fpr"])[2:],
                *_pv(s["test_tpr"])[2:],
                s["test_precision"],
                s["episodes_detected"]["k"],
                s["episodes_detected"]["n"],
            ]
        )
    return Table(
        "tab-ai-05-threshold-sensitivity",
        "Table AI-5. Threshold sensitivity (thresholds derived from VALIDATION scores with the "
        "training rule, applied to test; descriptive only)",
        (
            "FPR target",
            "Threshold",
            "Val. FPR",
            "Val. DR",
            "Test FPR",
            "Test DR",
            "Test precision",
            "Episodes detected",
        ),
        rows,
        (
            "fpr_target",
            "threshold",
            "validation_fpr",
            "validation_tpr",
            "test_fpr",
            "test_fpr_ci_low",
            "test_fpr_ci_high",
            "test_tpr",
            "test_tpr_ci_low",
            "test_tpr_ci_high",
            "test_precision",
            "episodes_detected",
            "episodes",
        ),
        csv_rows,
        "The evaluated operating point stays the manifest threshold (the 1 % row). No threshold was "
        "chosen on test data.",
    )


ERROR_MD: Final = (
    "rank",
    "score",
    "occurred_at",
    "org_profile",
    "template_id",
    "event_type",
    "hour_of_day",
    "outcome",
    "reason_codes",
    "org_sessions_1h",
    "reasons",
)


def table_errors(r: dict[str, Any], kind: str) -> Table:
    key = "top_false_positives" if kind == "fp" else "top_false_negatives"
    items = r["test"]["errors"][key]
    md_cols = list(ERROR_MD)
    if kind == "fn":
        md_cols.insert(2, "anomaly_type")
    csv_cols = list(items[0]) if items else md_cols
    rows = [
        [f4(i[c]) if c == "score" else ("" if i.get(c) is None else i.get(c)) for c in md_cols]
        for i in items
    ]
    name, title, note = (
        (
            "tab-ai-06-top-false-positives",
            "Table AI-6. Top false positives (normal test events with the highest scores)",
            "Reasons are APPROXIMATE (robust z of single features against the train medians, as "
            "request fields with their shares); they are not the forest's own explanation.",
        )
        if kind == "fp"
        else (
            "tab-ai-07-top-false-negatives",
            "Table AI-7. Top false negatives (anomalous test events with the lowest scores)",
            "Ties in score are broken by row order. The CSV holds every raw contract field and all "
            "24 engineered features (prefix f_).",
        )
    )
    return Table(
        name,
        title,
        tuple(md_cols),
        rows,
        tuple(csv_cols),
        [[i.get(c) for c in csv_cols] for i in items],
        note,
    )


def table_stress(r: dict[str, Any]) -> Table:
    s = r["stress"]
    m, b = s["iforest"], s["baseline"]
    rows: list[list[Any]] = [
        [
            "All",
            "",
            s["rows"],
            ci_text(m["fpr_ci"]),
            ci_text(m["tpr_ci"]),
            frac(s["episode_summary"][-1]["detected"]),
            ci_text(b["tpr_ci"]),
        ]
    ]
    csv_rows: list[list[Any]] = [
        [
            "all",
            "",
            s["rows"],
            m["fpr"],
            m["tpr"],
            s["episode_summary"][-1]["detected"]["k"],
            b["tpr"],
        ]
    ]
    pi = s["per_intensity"]
    eps = {e["group"]: e for e in pi["episodes"]}
    for row, brow in zip(pi["rows"], pi["baseline_rows"], strict=True):
        e = eps[row["group"]]
        rows.append(
            [
                "Intensity",
                row["group"],
                row["anomalies"],
                "",
                ci_text(row["tpr"]),
                frac(e["detected"]),
                ci_text(brow["tpr"]),
            ]
        )
        csv_rows.append(
            [
                "intensity",
                row["group"],
                row["anomalies"],
                None,
                row["tpr"]["p"],
                e["detected"]["k"],
                brow["tpr"]["p"],
            ]
        )
    for sc in s["per_scenario"]:
        rows.append(
            [
                "Scenario",
                SHORT.get(sc["scenario"], sc["scenario"]),
                sc["rows"],
                "",
                ci_text(sc["iforest"]),
                frac(sc["episodes_detected"]),
                ci_text(sc["baseline"]),
            ]
        )
        csv_rows.append(
            [
                "scenario",
                sc["scenario"],
                sc["rows"],
                None,
                sc["iforest"]["p"],
                sc["episodes_detected"]["k"],
                sc["baseline"]["p"],
            ]
        )
    for d in s["fpr_by_day_type"]:
        rows.append(
            ["Day type (normal events)", d["group"], d["normal"], ci_text(d["fpr"]), "", "", ""]
        )
        csv_rows.append(["day_type", d["group"], d["normal"], d["fpr"]["p"], None, None, None])
    for o in s["fpr_by_org_profile"]:
        rows.append(
            ["Org profile (normal events)", o["group"], o["normal"], ci_text(o["fpr"]), "", "", ""]
        )
        csv_rows.append(["org_profile", o["group"], o["normal"], o["fpr"]["p"], None, None, None])
    return Table(
        "tab-ai-08-stress-results",
        f"Table AI-8. Stress set (out-of-distribution, synthetic) at the same threshold "
        f"{m['threshold']}: PR-AUC {f4(m['pr_auc'])}, ROC-AUC {f4(m['roc_auc'])}",
        (
            "Slice",
            "Value",
            "Events",
            "FPR (iforest-v1)",
            "DR (iforest-v1)",
            "Episodes detected",
            "DR (baseline-0)",
        ),
        rows,
        ("slice", "value", "events", "fpr", "tpr", "episodes_detected", "baseline_tpr"),
        csv_rows,
        "Never used for training, selection or the threshold. Wilson 95 % CIs.",
    )


def tables(r: dict[str, Any]) -> list[Table]:
    out = [
        table_headline(r),
        table_per_scenario(r),
        table_episode_level(r),
        table_baseline(r),
        table_sensitivity(r),
        table_errors(r, "fp"),
        table_errors(r, "fn"),
    ]
    if "stress" in r:
        out.append(table_stress(r))
    return out


# --- figures --------------------------------------------------------------------------------------


def _confusion(m: dict[str, Any], title: str) -> Figure:
    figure, axis = plt.subplots(figsize=(4.6, 3.9))
    counts = np.array([[m["tn"], m["fp"]], [m["fn"], m["tp"]]], dtype=float)
    shares = counts / counts.sum(axis=1, keepdims=True)
    axis.imshow(shares, cmap="Blues", vmin=0, vmax=1)
    labels = (("TN", "FP"), ("FN", "TP"))
    for i in range(2):
        for j in range(2):
            colour = "white" if shares[i, j] > 0.55 else INK
            axis.text(
                j,
                i,
                f"{labels[i][j]}\n{int(counts[i, j])}\n({shares[i, j] * 100:.1f} % of row)",
                ha="center",
                va="center",
                color=colour,
                fontsize=9,
            )
    axis.set_xticks([0, 1], ["normal", "anomaly"])
    axis.set_yticks([0, 1], ["normal", "anomaly"])
    axis.set_xlabel("Predicted (score >= threshold = anomaly)")
    axis.set_ylabel("Actual label")
    axis.set_title(title)
    figure.tight_layout()
    return figure


def fig_confusion_iforest(ev: Evaluation) -> Figure:
    m = ev.results["test"]["iforest"]
    return _confusion(m, f"iforest-v1 on the test split (threshold {m['threshold']})")


def fig_confusion_baseline(ev: Evaluation) -> Figure:
    m = ev.results["test"]["baseline"]
    return _confusion(m, f"baseline-0 on the test split (threshold {m['threshold']})")


def _err(props: Sequence[dict[str, Any]]) -> np.ndarray:
    p = np.array([x["p"] or 0.0 for x in props])
    lo = np.array([x["ci_low"] if x["ci_low"] is not None else 0.0 for x in props])
    hi = np.array([x["ci_high"] if x["ci_high"] is not None else 0.0 for x in props])
    return np.vstack([p - lo, hi - p])


def fig_by_scenario(ev: Evaluation) -> Figure:
    rows = ev.results["test"]["per_scenario"]
    names = [SHORT.get(r["scenario"], r["scenario"]) for r in rows]
    y = np.arange(len(rows))
    h = 0.38
    figure, axis = plt.subplots(figsize=(7, 4.4))
    a = [r["iforest"] for r in rows]
    b = [r["baseline"] for r in rows]
    axis.barh(
        y - h / 2,
        [x["p"] for x in a],
        h,
        color=IFOREST,
        label="iforest-v1",
        xerr=_err(a),
        error_kw={"ecolor": INK, "capsize": 3, "lw": 1},
    )
    axis.barh(
        y + h / 2,
        [x["p"] for x in b],
        h,
        color=BASELINE,
        hatch=HATCH,
        edgecolor="white",
        label="baseline-0",
        xerr=_err(b),
        error_kw={"ecolor": INK, "capsize": 3, "lw": 1},
    )
    for i, r in enumerate(rows):
        axis.text(
            1.01,
            i,
            f"{r['episodes_detected']['k']}/{r['episodes']} ep.",
            va="center",
            fontsize=7,
            color=SECONDARY,
            transform=axis.get_yaxis_transform(),
        )
    axis.set_yticks(y, names)
    axis.invert_yaxis()
    axis.set_xlim(0, 1)
    axis.set_xlabel("Event-level detection rate (Wilson 95 % CI)")
    axis.set_title("Detection rate by anomaly scenario (test)")
    axis.legend(loc="lower right")
    _style(axis)
    figure.tight_layout()
    return figure


def fig_pr(ev: Evaluation) -> Figure:
    t, r = ev.test, ev.results["test"]
    y = t.evalset.labels
    figure, axis = plt.subplots(figsize=(5.6, 4.6))
    for scores, colour, style, marker, name, key in (
        (t.scores, IFOREST, "-", "o", "iforest-v1", "iforest"),
        (t.baseline, BASELINE, "--", "s", "baseline-0", "baseline"),
    ):
        s = sweep(scores, y)
        recall, precision = s.recall[::-1], s.precision[::-1]
        axis.step(
            np.r_[0, recall],
            np.r_[precision[0], precision],
            where="post",
            color=colour,
            linestyle=style,
            linewidth=2,
            label=f"{name} (PR-AUC {r[key]['pr_auc']:.3f})",
        )
        if r[key]["precision"] is not None:  # undefined when the threshold flags nothing
            axis.plot(
                r[key]["tpr"],
                r[key]["precision"],
                marker=marker,
                color=colour,
                markersize=8,
                markeredgecolor=INK,
                linestyle="none",
            )
    prevalence = float(y.mean())
    axis.axhline(prevalence, color=TARGET, linestyle=":", linewidth=1)
    axis.text(
        0.99,
        prevalence + 0.015,
        f"prevalence {prevalence:.3f}",
        ha="right",
        fontsize=7,
        color=SECONDARY,
    )
    axis.set_xlim(0, 1)
    axis.set_ylim(0, 1.02)
    axis.set_xlabel("Recall (detection rate)")
    axis.set_ylabel("Precision")
    axis.set_title("Precision-recall curve (test); markers = operating points")
    axis.legend(loc="upper right")
    _style(axis)
    figure.tight_layout()
    return figure


def fig_roc(ev: Evaluation) -> Figure:
    t, r = ev.test, ev.results["test"]
    figure, axis = plt.subplots(figsize=(5.6, 4.6))
    for scores, colour, style, marker, name, key in (
        (t.scores, IFOREST, "-", "o", "iforest-v1", "iforest"),
        (t.baseline, BASELINE, "--", "s", "baseline-0", "baseline"),
    ):
        fpr, tpr = roc_points(sweep(scores, t.evalset.labels))
        axis.plot(
            fpr,
            tpr,
            color=colour,
            linestyle=style,
            linewidth=2,
            label=f"{name} (ROC-AUC {r[key]['roc_auc']:.3f})",
        )
        axis.plot(
            r[key]["fpr"],
            r[key]["tpr"],
            marker=marker,
            color=colour,
            markersize=8,
            markeredgecolor=INK,
            linestyle="none",
        )
    axis.plot([0, 1], [0, 1], color=TARGET, linestyle=":", linewidth=1)
    axis.axvline(0.01, color=TARGET, linestyle="-.", linewidth=0.8)
    axis.text(0.012, 0.03, "FPR budget 1 %", fontsize=7, color=SECONDARY)
    axis.set_xlim(0, 1)
    axis.set_ylim(0, 1.02)
    axis.set_xlabel("False positive rate (normal events)")
    axis.set_ylabel("True positive rate (detection rate)")
    axis.set_title("ROC curve (test); markers = operating points")
    axis.legend(loc="lower right")
    _style(axis)
    figure.tight_layout()
    return figure


def fig_scores(ev: Evaluation) -> Figure:
    t = ev.test
    y = t.evalset.labels
    threshold = ev.model.threshold
    figure, (left, right) = plt.subplots(
        1, 2, figsize=(9.5, 4.2), gridspec_kw={"width_ratios": [1, 1.2]}
    )
    bins = np.linspace(min(0.3, float(t.scores.min())), max(0.85, float(t.scores.max())), 50)
    left.hist(t.scores[~y], bins=bins, density=True, color=NORMAL, alpha=0.8, label="normal")
    left.hist(
        t.scores[y],
        bins=bins,
        density=True,
        histtype="step",
        color=IFOREST,
        linewidth=2,
        hatch=HATCH,
        label="anomaly",
    )
    left.axvline(threshold, color=TARGET, linestyle="--", linewidth=1.2)
    left.text(
        threshold + 0.004,
        left.get_ylim()[1] * 0.92,
        f"threshold {threshold}",
        fontsize=7,
        color=SECONDARY,
    )
    left.set_xlabel("iforest-v1 score s(x)")
    left.set_ylabel("Density")
    left.set_title("Score distribution: normal vs anomaly")
    left.legend(loc="upper right")
    _style(left)
    kinds = ["normal", *sorted({k for k in t.evalset.types if k})]
    groups = [
        t.scores[np.array([(k or "normal") == kind for k in t.evalset.types])] for kind in kinds
    ]
    box = right.boxplot(
        groups,
        orientation="horizontal",
        patch_artist=True,
        showfliers=False,
        widths=0.6,
        medianprops={"color": INK},
    )
    for i, patch in enumerate(box["boxes"]):
        patch.set_facecolor(NORMAL if i == 0 else IFOREST)
        patch.set_alpha(0.75)
    right.axvline(threshold, color=TARGET, linestyle="--", linewidth=1.2)
    right.set_yticks(range(1, len(kinds) + 1), [SHORT.get(k, k) for k in kinds])
    right.invert_yaxis()
    right.set_xlabel("iforest-v1 score s(x)")
    right.set_title("Score by scenario (box = IQR, whiskers 1.5 IQR)")
    _style(right)
    figure.tight_layout()
    return figure


def fig_sensitivity(ev: Evaluation) -> Figure:
    rows = ev.results["test"]["threshold_sensitivity"]
    x = np.array([s["fpr_target"] * 100 for s in rows])
    figure, (left, right) = plt.subplots(1, 2, figsize=(9.5, 4))
    fpr = [s["test_fpr"] for s in rows]
    left.errorbar(
        x,
        [p["p"] * 100 for p in fpr],
        yerr=_err(fpr) * 100,
        color=IFOREST,
        marker="o",
        markersize=8,
        linewidth=2,
        capsize=3,
        label="test FPR",
    )
    left.plot(
        [0, x.max() * 1.1],
        [0, x.max() * 1.1],
        color=TARGET,
        linestyle=":",
        linewidth=1,
        label="target = observed",
    )
    left.set_xlabel("FPR target on validation (%)")
    left.set_ylabel("Observed test FPR (%)")
    left.set_title("Does the false-positive budget hold on test?")
    left.legend(loc="lower right")
    _style(left)
    tpr = [s["test_tpr"] for s in rows]
    eps = [s["episodes_detected"] for s in rows]
    right.errorbar(
        x,
        [p["p"] for p in tpr],
        yerr=_err(tpr),
        color=IFOREST,
        marker="o",
        markersize=8,
        linewidth=2,
        capsize=3,
        label="event-level detection rate",
    )
    right.errorbar(
        x,
        [p["p"] for p in eps],
        yerr=_err(eps),
        color=BASELINE,
        marker="s",
        markersize=8,
        linewidth=2,
        linestyle="--",
        capsize=3,
        label="episode-level detection rate",
    )
    right.set_ylim(0, 1.02)
    right.set_xlabel("FPR target on validation (%)")
    right.set_ylabel("Detection rate on test")
    right.set_title("Detection at each budget (thresholds from validation)")
    right.legend(loc="lower right")
    _style(right)
    for axis in (left, right):
        axis.axvline(1.0, color=TARGET, linestyle="-.", linewidth=0.8)
    figure.tight_layout()
    return figure


def fig_time_to_detection(ev: Evaluation) -> Figure:
    table = ev.results["test"]["episode_table"]
    kinds = sorted({e["anomaly_type"] for e in table})
    figure, axis = plt.subplots(figsize=(7, 4.2))
    for i, kind in enumerate(kinds):
        rows = [e for e in table if e["anomaly_type"] == kind]
        found = [e["minutes_to_detection"] for e in rows if e["detected"]]
        jitter = np.linspace(-0.15, 0.15, len(found)) if len(found) > 1 else np.zeros(len(found))
        axis.plot(
            found,
            i + jitter,
            marker="o",
            linestyle="none",
            color=IFOREST,
            markersize=8,
            markeredgecolor=INK,
        )
        axis.text(
            1.01,
            i,
            f"{len(found)}/{len(rows)} detected",
            va="center",
            fontsize=7,
            color=SECONDARY,
            transform=axis.get_yaxis_transform(),
        )
    axis.set_yticks(range(len(kinds)), [SHORT.get(k, k) for k in kinds])
    axis.invert_yaxis()
    axis.set_xlabel("Minutes from the episode's first event to its first flagged event")
    axis.set_title("Time to first detection per episode (test; detected episodes)")
    _style(axis)
    figure.tight_layout()
    return figure


def fig_stress_intensity(ev: Evaluation) -> Figure:
    s = ev.results["stress"]["per_intensity"]
    levels = [r["group"] for r in s["rows"]]
    x = np.arange(len(levels))
    w = 0.38
    figure, (left, right) = plt.subplots(1, 2, figsize=(9.5, 4))
    for axis, a, b, ylabel, title in (
        (
            left,
            [r["tpr"] for r in s["rows"]],
            [r["tpr"] for r in s["baseline_rows"]],
            "Event-level detection rate",
            "Events detected by intensity",
        ),
        (
            right,
            [e["detected"] for e in s["episodes"][:-1]],
            [e["detected"] for e in s["baseline_episodes"][:-1]],
            "Episode-level detection rate",
            "Episodes detected by intensity",
        ),
    ):
        axis.bar(
            x - w / 2,
            [p["p"] for p in a],
            w,
            color=IFOREST,
            label="iforest-v1",
            yerr=_err(a),
            error_kw={"ecolor": INK, "capsize": 3, "lw": 1},
        )
        axis.bar(
            x + w / 2,
            [p["p"] for p in b],
            w,
            color=BASELINE,
            hatch=HATCH,
            edgecolor="white",
            label="baseline-0",
            yerr=_err(b),
            error_kw={"ecolor": INK, "capsize": 3, "lw": 1},
        )
        axis.set_xticks(x, levels)
        axis.set_xlabel("Episode intensity (1.0 = dataset v2 size)")
        axis.set_ylabel(ylabel)
        axis.set_ylim(0, 1.02)
        axis.set_title(title)
        axis.legend(loc="upper left")
        _style(axis)
    figure.suptitle(
        "Stress set (out-of-distribution): detection by anomaly intensity",
        fontsize=10,
        fontweight="bold",
    )
    figure.tight_layout()
    return figure


def fig_fpr_sources(ev: Evaluation) -> Figure:
    r = ev.results
    bars: list[tuple[str, dict[str, Any]]] = []
    for g in r["test"]["per_source"]["iforest"]:
        bars.append((f"test: {g['group']}", g["fpr"]))
    if "stress" in r:
        for g in r["stress"]["per_source"]["iforest"]:
            if g["group"] == "synthetic":
                bars.append(("stress: synthetic", g["fpr"]))
        for d in r["stress"]["fpr_by_day_type"]:
            bars.append((f"stress: {d['group']}", d["fpr"]))
    figure, axis = plt.subplots(figsize=(7, 3.8))
    y = np.arange(len(bars))
    present = [b for _, b in bars]
    values = [(p["p"] or 0) * 100 for p in present]
    colours = [IFOREST if p["p"] is not None else "white" for p in present]
    axis.barh(
        y,
        values,
        0.55,
        color=colours,
        xerr=_err(present) * 100,
        error_kw={"ecolor": INK, "capsize": 3, "lw": 1},
    )
    for i, (_, p) in enumerate(bars):
        text = (
            "n = 0 events: not estimable"
            if p["p"] is None
            else f"{p['p'] * 100:.2f} % ({p['k']}/{p['n']})"
        )
        end = (p["ci_high"] * 100) if p["p"] is not None else 0.0
        axis.text(end + 0.04, i, text, va="center", fontsize=7, color=SECONDARY)
    axis.axvline(1.0, color=TARGET, linestyle="--", linewidth=1)
    axis.text(1.02, -0.45, "validation budget 1 %", fontsize=7, color=SECONDARY, va="bottom")
    axis.set_yticks(y, [name for name, _ in bars])
    axis.invert_yaxis()
    highs = [(p["ci_high"] or 0) * 100 for p in present]
    axis.set_xlim(0, max(2.0, max(highs) * 1.5))
    axis.set_ylim(len(bars) - 0.5, -0.8)
    axis.set_xlabel("False positive rate on normal events (%), Wilson 95 % CI")
    axis.set_title("FPR by data source: real vs synthetic (iforest-v1)")
    _style(axis)
    figure.tight_layout()
    return figure


FIGURES: Final = (
    (
        "fig-ai-01-confusion-matrix-iforest",
        fig_confusion_iforest,
        "Confusion matrix, iforest-v1 (test)",
    ),
    (
        "fig-ai-02-confusion-matrix-baseline",
        fig_confusion_baseline,
        "Confusion matrix, baseline-0 (test)",
    ),
    (
        "fig-ai-03-detection-by-scenario",
        fig_by_scenario,
        "Detection rate by scenario with Wilson 95 % CIs",
    ),
    ("fig-ai-04-pr-curve", fig_pr, "Precision-recall curves with operating points"),
    ("fig-ai-05-roc-curve", fig_roc, "ROC curves with operating points"),
    (
        "fig-ai-06-score-distributions",
        fig_scores,
        "Score distributions, normal vs anomaly and by scenario",
    ),
    (
        "fig-ai-07-threshold-sensitivity",
        fig_sensitivity,
        "Threshold sensitivity (validation-derived thresholds)",
    ),
    ("fig-ai-08-time-to-detection", fig_time_to_detection, "Time to first detection per episode"),
    ("fig-ai-09-stress-by-intensity", fig_stress_intensity, "Stress set: detection by intensity"),
    ("fig-ai-10-fpr-real-vs-synthetic", fig_fpr_sources, "FPR by data source (real vs synthetic)"),
)


def figure_bytes(figure: Figure) -> dict[str, bytes]:
    png, svg = io.BytesIO(), io.BytesIO()
    figure.savefig(png, format="png", dpi=DPI, metadata={"Software": None}, facecolor="white")
    figure.savefig(svg, format="svg", metadata={"Date": None, "Creator": None}, facecolor="white")
    plt.close(figure)
    return {"png": png.getvalue(), "svg": svg.getvalue()}


# --- markdown report ------------------------------------------------------------------------------


def _hash_rows(meta: dict[str, Any]) -> str:
    lines = ["| Item | SHA-256 / value |", "|---|---|"]
    lines.append(f"| model.joblib | `{meta['model_sha256']}` |")
    lines.append(f"| transformer-params.json | `{meta['transformer_params_sha256']}` |")
    lines.append(f"| validation scores (reproduced) | `{meta['validation_scores_sha256']}` |")
    for k, v in meta["hashes"].items():
        lines.append(f"| {k} | `{v}` |")
    lines.append(f"| git commit | `{meta['git_commit']}` |")
    lines.append(f"| evaluated at | {meta['evaluated_at']} |")
    lines.append(
        "| versions | " + ", ".join(f"{k} {v}" for k, v in meta["versions"].items()) + " |"
    )
    return "\n".join(lines)


def results_paragraph(r: dict[str, Any]) -> str:
    t = r["test"]
    m, b, mc = t["iforest"], t["baseline"], t["mcnemar"]
    ep = t["episode_summary"][-1]
    boot = t["bootstrap"]
    text = (
        f"On the held-out test split of dataset v2 ({t['rows']} synthetic verification events: "
        f"{t['normal']} normal and {t['anomalies']} anomalous in {t['episodes']} episodes), evaluated "
        f"once at the threshold tuned on validation ({m['threshold']}), iforest-v1 had a false positive "
        f"rate of {m['fpr_ci']['p'] * 100:.2f} % (95 % Wilson CI {m['fpr_ci']['ci_low'] * 100:.2f}-"
        f"{m['fpr_ci']['ci_high'] * 100:.2f} %; {m['fp']} of {m['fpr_ci']['n']} normal events), {'within' if m['fpr'] <= 0.01 else 'above'} "
        f"the 1 % budget set on validation. Its event-level detection rate was "
        f"{m['tpr_ci']['p'] * 100:.1f} % (95 % CI {m['tpr_ci']['ci_low'] * 100:.1f}-"
        f"{m['tpr_ci']['ci_high'] * 100:.1f} %; episode bootstrap "
        f"{boot['iforest_tpr']['ci_low'] * 100:.1f}-{boot['iforest_tpr']['ci_high'] * 100:.1f} %), with "
        f"precision {m['precision']:.2f} and PR-AUC {m['pr_auc']:.3f} (bootstrap 95 % CI "
        f"{boot['iforest_pr_auc']['ci_low']:.3f}-{boot['iforest_pr_auc']['ci_high']:.3f}). At least one "
        f"event was flagged in {ep['detected']['k']} of {ep['detected']['n']} anomaly episodes "
        f"({ep['detected']['p'] * 100:.0f} %, 95 % CI {ep['detected']['ci_low'] * 100:.0f}-"
        f"{ep['detected']['ci_high'] * 100:.0f} %), with a median of {ep['median_minutes']:.0f} minutes "
        f"from an episode's first event to its first flag. Detection was uneven across scenarios: "
        + ", ".join(
            f"{SHORT.get(s['scenario'], s['scenario'])} {s['iforest']['p'] * 100:.0f} %"
            for s in t["per_scenario"]
        )
        + f". The rule-based baseline-0, at its own validation-tuned threshold, reached FPR "
        f"{b['fpr_ci']['p'] * 100:.2f} % and detection rate {b['tpr_ci']['p'] * 100:.1f} %; on paired "
        f"correctness McNemar's exact test gave p = {mc['p_value']:.3g} ({mc['a_only_correct']} events "
        f"only iforest-v1 classified correctly, {mc['b_only_correct']} only baseline-0). "
    )
    if "stress" in r:
        s = r["stress"]["iforest"]
        text += (
            f"On an out-of-distribution stress set from the same generator with shifted parameters, "
            f"FPR was {s['fpr_ci']['p'] * 100:.2f} % (95 % CI {s['fpr_ci']['ci_low'] * 100:.2f}-"
            f"{s['fpr_ci']['ci_high'] * 100:.2f} %) and the detection rate was "
            f"{s['tpr_ci']['p'] * 100:.1f} % and PR-AUC to {s['pr_auc']:.3f}. "
        )
    if not _real_count(t):
        text += (
            "No real test events were available (the dataset's real events are in the training "
            "split), so these figures describe performance on the generator's patterns, not on real "
            "abuse."
        )
    return text


def _episode_counts(t: dict[str, Any]) -> str:
    return ", ".join(
        f"{SHORT.get(s['scenario'], s['scenario'])} {s['episodes']}" for s in t["per_scenario"]
    )


def _real_count(t: dict[str, Any]) -> int:
    return int(next(g["rows"] for g in t["per_source"]["iforest"] if g["group"] == "real"))


def _mcnemar_short(mc: dict[str, Any]) -> str:
    a, b = mc["a_only_correct"], mc["b_only_correct"]
    if a == b:
        return "both correct on equally many discordant events"
    who = "iforest-v1" if a > b else "baseline-0"
    return f"{who} correct on more discordant events, {max(a, b)} vs {min(a, b)}"


def _mcnemar_text(mc: dict[str, Any]) -> str:
    significant = mc["p_value"] < 0.05
    if mc["b_only_correct"] > mc["a_only_correct"]:
        verdict = (
            "The model does **not** outperform the hand-written rules on this synthetic data"
            + (
                " (the difference is significant at 5 %)."
                if significant
                else " (not significant at 5 %)."
            )
        )
    elif mc["a_only_correct"] > mc["b_only_correct"]:
        verdict = "iforest-v1 is correct more often" + (
            " (significant at 5 %)." if significant else " (not significant at 5 %)."
        )
    else:
        verdict = "neither is correct more often."
    return _mcnemar_short(mc) + ". " + verdict


def _spill_text(t: dict[str, Any]) -> str:
    """The context spill-over finding: FPR of normal events with / without an episode at the org."""
    rows = {g["group"]: g for g in t["fpr_by_org_in_episode"]}
    inside = rows["org in episode (last 60 min)"]
    outside = rows["no episode at the org"]
    return (
        "**Context spill-over.** The contract's context fields are per organisation and per hour, so a normal "
        "event at an organisation that is in the middle of an anomaly episode shares the episode's counts "
        "(failures, stale statuses, wrong nonces in the last hour). Normal events within 60 minutes after an "
        f"anomaly event at the same organisation had FPR {ci_text(inside['fpr'])} ({inside['fp']} of "
        f"{inside['normal']}); all other normal events had FPR {ci_text(outside['fpr'])} ({outside['fp']} of "
        f'{outside["normal"]}). Many "false" positives are therefore flags raised while an anomaly episode was '
        "running at the same organisation: wrong for the event, arguably useful for the organisation. The event-level "
        "labels cannot express this, so the reported FPR is conservative in that respect."
    )


def _level(t: dict[str, Any]) -> str:
    worst = sorted(t["per_scenario"], key=lambda s: s["iforest"]["p"])
    return ", ".join(
        f"{SHORT.get(s['scenario'], s['scenario'])} ({s['iforest']['p']:.3f})" for s in worst[:3]
    )


def _pattern_lines(pats: dict[str, list[dict[str, Any]]], keys: Sequence[str], top: int = 3) -> str:
    out = []
    for key in keys:
        rows = [p for p in pats.get(key, []) if p["errors"]][:top]
        if rows:
            parts = ", ".join(
                f"{p['value']} {p['errors']} ({p['error_share'] * 100:.0f} % of errors vs "
                f"{p['base_share'] * 100:.0f} % of rows)"
                for p in rows
            )
            out.append(f"- **{key}:** {parts}")
    return "\n".join(out)


def evaluation_report(ev: Evaluation, all_tables: list[Table]) -> str:
    r, meta = ev.results, ev.metadata
    t = r["test"]
    m = t["iforest"]
    v = r["validation_reference"]
    tabs = {tb.name: tb for tb in all_tables}
    errors = t["errors"]
    fp_reasons = ", ".join(f"{x['field']} {x['count']}" for x in errors["fp_reasons"][:4])
    fn_reasons = ", ".join(f"{x['field']} {x['count']}" for x in errors["fn_reasons"][:4])
    figs = "\n".join(
        f"- **{n}** ({n}.png, {n}.svg): {d}"
        for n, _, d in FIGURES
        if "stress" in r or "stress" not in n
    )
    stress_md = ""
    if "stress" in r:
        s = r["stress"]
        sm = s["iforest"]
        day = {d["group"]: d for d in s["fpr_by_day_type"]}
        stress_md = f"""## 9. Stress test (out-of-distribution, secondary)

The stress set (`data/stress-v1/`, `pipeline/config/stress-v1.yaml`, datasheet in that folder) is a second synthetic world
from the same generator with a different seed and a later period. It has other organisation profiles and volumes (including
a new high-volume `telco` profile), working hours of 09:00-18:00 with more shoulder traffic, legitimate busy peaks (the
last 3 days of a month at 1.9x, a 10:00-11:30 rush) and anomaly episodes at intensities 0.35, 0.5, 0.75 and 1.0. It was
transformed with the saved feature params (no refit) and never used for tuning. It has {s["rows"]} events: {s["normal"]} normal
and {s["anomalies"]} anomalous in {s["episodes"]} episodes.

- **FPR {"held" if sm["fpr"] <= 0.01 else "rose above the budget"}:** {ci_text(sm["fpr_ci"])} overall; month-end days {ci_text(day["month-end"]["fpr"])}, other days
  {ci_text(day["other days"]["fpr"])}. {"The busy-but-legitimate peaks did **not** raise false positives" if (day["month-end"]["fpr"]["p"] or 0) <= (day["other days"]["fpr"]["p"] or 0) else "Month-end peaks raised the false positive rate"}. A likely
  factor is the learned cap on `org_sessions_1h` (9), which makes every busy hour look alike to the forest
  (docs/ai/model-iforest-v1.md §8).
- **Detection {"fell" if (sm["tpr"] or 0) < (m["tpr"] or 0) else "did not fall"}:** detection rate {ci_text(sm["tpr_ci"])}, PR-AUC {f4(sm["pr_auc"])} (test {f4(m["pr_auc"])}), with
  {frac(s["episode_summary"][-1]["detected"])} episodes detected. Detection by intensity is in Table AI-8 and
  Figure AI-9. Subtler episodes are expected to be detected less often; the shifted normal traffic (more volume, more
  shoulder-hour sessions) also moves normal events closer to the anomalies.

{tabs["tab-ai-08-stress-results"].markdown()}
"""
    return f"""# AI anomaly detection: one-time test evaluation of `iforest-v1`

Generated by `python -m evaluation.run` (ai-service). Method and concepts: [docs/ai/evaluation.md](../../ai/evaluation.md).
Notebook: [ai-evaluation.html](ai-evaluation.html) (executed copy of `ai-service/notebooks/ai-evaluation.ipynb`). All numbers:
[results.json](results.json). Run details: [run-metadata.json](run-metadata.json).

## 1. Purpose and method

MPR §3.7.5 and Table 3.5 make the **false positive rate the primary metric**, to be kept "as low as practically achievable"
and reported transparently **alongside the detection rate**. This report is the single, final evaluation of `iforest-v1`
on the test split of dataset v2, which was not read during training, model selection or threshold tuning (Decisions
077-078; Decision 081 for this evaluation).

- **Operating point:** the manifest threshold **{r["threshold"]}**, which is the lowest validation score with FPR <= 1 %
  (Decision 078). It was not changed, and nothing was refitted (`evaluation/data.py` FrozenModel, guard tests).
- **Comparator:** baseline-0 (hand-written rules) on the same events, at its own validation-tuned threshold
  {r["baseline_threshold"]} (the same rule).
- **Uncertainty:** Wilson 95 % intervals for proportions (FPR, detection rate, episode detection). The bootstrap uses
  {r["bootstrap"]["resamples"]} resamples with seed {r["bootstrap"]["seed"]}; normal events are resampled singly and
  anomaly episodes are resampled whole, giving 95 % intervals for the AUCs, F1, the detection rate and the PR-AUC
  difference. McNemar's exact test compares paired correctness against baseline-0.
- **Secondary:** an out-of-distribution stress set (§9), episode-level detection and time to detection (§4), and a
  threshold sensitivity table that is descriptive only (§7).

## 2. Data and integrity

The test split holds {t["rows"]} events: {t["normal"]} normal and {t["anomalies"]} anomalous in {t["episodes"]} episodes
({_episode_counts(t)}). **Real events in the test split: {_real_count(t)}**{" (the dataset's real events fell in the train period)" if not _real_count(t) else ""}. Every file was checked
against its manifest before it was read. The validation scores were recomputed and reproduce the manifest's hash, and
the 1 % target applied to them gives back exactly {r["threshold"]}.

{_hash_rows(meta)}

## 3. Headline results

{tabs["tab-ai-01-headline-metrics"].markdown()}

- **FPR {ci_text(m["fpr_ci"])}** on test, compared with {f4(v["fpr"])} on validation (Wilson CI {f4(v["fpr_ci"]["ci_low"])}-{f4(v["fpr_ci"]["ci_high"])}).
  {"The false-positive budget (1 %) held on unseen data." if m["fpr"] <= 0.01 else "The test FPR is above the 1 % budget set on validation."}
- **Detection rate {ci_text(m["tpr_ci"])}** on test, compared with {f4(v["recall"])} on validation; PR-AUC {f4(m["pr_auc"])}
  (validation {f4(v["pr_auc"])}). Detection at this budget is {"lower" if m["tpr"] < v["recall"] else "not lower"} than on validation; most anomalous
  events score inside the upper tail of normal traffic (Figure AI-6).

Figures: fig-ai-01-confusion-matrix-iforest, fig-ai-02-confusion-matrix-baseline.

## 4. Per scenario, episode-level detection and time to detection

{tabs["tab-ai-02-per-scenario"].markdown()}

{tabs["tab-ai-03-episode-level"].markdown()}

The weakest scenarios are {_level(t)}. Burst and multi-verifier episodes are nearly invisible because of the learned
caps of feature set v1 (the known limitation: docs/ai/model-iforest-v1.md §8). Even so, **{frac(t["episode_summary"][-1]["detected"])}
episodes had at least one flagged event**: a reviewer would have been prompted in most episodes, although only for a
minority of their events. Figures: fig-ai-03-detection-by-scenario, fig-ai-08-time-to-detection.

## 5. Real vs synthetic FPR

{"".join(f"- **{g['group']}:** {g['normal']} normal events, FPR {ci_text(g['fpr'])}" + chr(10) for g in t["per_source"]["iforest"])}
**A real-data FPR cannot be estimated from the test split: it holds no real events.** The figure shows the synthetic FPR
of the test and stress sets. Real traffic remains the main open question (§10). Figure: fig-ai-10-fpr-real-vs-synthetic.

## 6. Baseline comparison and McNemar

{tabs["tab-ai-04-baseline-vs-iforest"].markdown()}

At the same false-positive rule, the two scorers differ in which events they get right. McNemar's exact test on the
{t["mcnemar"]["discordant"]} discordant events gives p = {t["mcnemar"]["p_value"]:.4g}: {_mcnemar_text(t["mcnemar"])} Those rules encode the generator's own parameters, while the model learned
only from normal traffic. Its advantages are elsewhere: odd-hour and unrecognised-device episodes, and no hand-tuned
rules to maintain.

## 7. Threshold sensitivity (descriptive)

{tabs["tab-ai-05-threshold-sensitivity"].markdown()}

The validation budgets carry over to test (the observed test FPR is close to each target). Detection rises steeply with
the budget (Figure AI-7). This trade-off is a decision for the verifiers' review capacity; it is not a reason to re-tune
on test.

## 8. Error analysis

{tabs["tab-ai-06-top-false-positives"].markdown()}

{tabs["tab-ai-07-top-false-negatives"].markdown()}

**Where false positives concentrate** ({m["fp"]} in all; top approximate reasons: {fp_reasons}):

{_pattern_lines(errors["fp_patterns"], ("org_in_episode", "event_type", "hour_band", "org_profile", "template_id"))}

{_spill_text(t)}

**Where false negatives concentrate** ({m["fn"]} in all; top approximate reasons: {fn_reasons}):

{_pattern_lines(errors["fn_patterns"], ("anomaly_type", "event_type", "hour_band", "org_profile"))}

{stress_md}
## 10. Limitations and threats to validity

- **Same-generator bias.** Train, validation, test and stress all come from one synthetic generator. Test results show
  that the model separates the generator's patterns; they do not show that it finds real abuse. The stress set shifts the
  generator's parameters but not its mechanics.
- **Synthetic share and small real sample.** 99.99 % of dataset v2 is synthetic. The 2 real events are in train, so the
  test split has none and a real-data FPR is **not estimable**. Every claim about real traffic needs a real labelled
  sample first.
- **Correlated events.** Events within an episode (and within a session) are not independent. Event-level Wilson intervals
  are therefore too narrow. The episode-aware bootstrap and the episode-level tables are the more honest uncertainty, but
  with 31 episodes (3-5 per scenario) per-scenario estimates remain very uncertain.
- **Approximate reasons.** The error-analysis reasons are robust z-scores of single features. They are not the forest's
  own explanation and can miss interactions.
- **Concept drift.** Verifier traffic will change (new verifiers, seasons, volumes). The 1 % budget holds for this
  generator; on real traffic the threshold must be re-checked and the model retrained (model card, maintenance).
- **Baseline optimism.** baseline-0's rules were written from the generator's parameters, so the comparison favours it on
  synthetic data.
- **One-time test.** The test split is now spent. Any future model change must be judged on new data, not on this split
  again.

## 11. Conclusion against the success criterion

MPR Table 3.5 asks for an FPR "as low as practically achievable, reported transparently alongside detection rate".
On unseen test data iforest-v1 had an **FPR of {f4(m["fpr"])} (95 % CI {f4(m["fpr_ci"]["ci_low"])}-{f4(m["fpr_ci"]["ci_high"])})**,
{"within" if m["fpr"] <= 0.01 else "above"} the 1 % budget fixed on validation, with precision {f4(m["precision"])}. The **detection rate at that budget is low: {f4(m["tpr"])} (95 % CI {f4(m["tpr_ci"]["ci_low"])}-{f4(m["tpr_ci"]["ci_high"])})**.
It is very uneven across scenarios, with {frac(t["episode_summary"][-1]["detected"])} episodes flagged at least once;
against the rule baseline: {_mcnemar_short(t["mcnemar"])} (McNemar p = {t["mcnemar"]["p_value"]:.3g}). The FPR part of the criterion is met on synthetic data and reported with its
uncertainty. The detection part is reported transparently as weak, with the known cause (feature set v1's learned caps)
and the next steps: feature set v2 with fixed caps, iforest-v2, and a real labelled sample.

### Draft results paragraph (for the thesis)

> {results_paragraph(r)}

## Figures

{figs}
"""


def model_card_section(ev: Evaluation) -> str:
    r = ev.results
    t = r["test"]
    m = t["iforest"]
    lines = [
        EVAL_START,
        "## Test-set evaluation (one-time) and stress test",
        "",
        f"Evaluated once on the untouched test split of dataset v2 at the manifest threshold {r['threshold']} "
        "(no refit, no threshold change; Decision 081). Full report: "
        "[docs/thesis/ai-evaluation/evaluation-report.md](../../../docs/thesis/ai-evaluation/evaluation-report.md).",
        "",
        "| set | events (normal / anomalous) | FPR [95 % CI] | detection rate [95 % CI] | PR-AUC | episodes detected |",
        "|---|---|---|---|---|---|",
        f"| test | {t['normal']} / {t['anomalies']} | {ci_text(m['fpr_ci'])} | {ci_text(m['tpr_ci'])} | "
        f"{f4(m['pr_auc'])} | {frac(t['episode_summary'][-1]['detected'])} |",
    ]
    if "stress" in r:
        s = r["stress"]
        sm = s["iforest"]
        lines.append(
            f"| stress (OOD) | {s['normal']} / {s['anomalies']} | {ci_text(sm['fpr_ci'])} | "
            f"{ci_text(sm['tpr_ci'])} | {f4(sm['pr_auc'])} | {frac(s['episode_summary'][-1]['detected'])} |"
        )
    b = t["baseline"]
    lines += [
        "",
        f"- baseline-0 on the same test events (threshold {b['threshold']}): FPR {ci_text(b['fpr_ci'])}, detection rate "
        f"{ci_text(b['tpr_ci'])}; McNemar exact p = {t['mcnemar']['p_value']:.4g} ("
        + _mcnemar_short(t["mcnemar"])
        + ").",
        "- Per scenario (test detection rate): "
        + ", ".join(
            f"{SHORT.get(s['scenario'], s['scenario'])} {f4(s['iforest']['p'])}"
            for s in t["per_scenario"]
        )
        + ".",
        "- **Real data:** the test split holds no real events, so a real-data FPR is not estimable.",
        "- **Added limitations:** same-generator bias (test and stress come from the generator that made the training "
        "data); correlated events within episodes (event-level CIs are optimistic); the stress set shifts parameters, "
        "not mechanics; the test split is now spent.",
        "",
        "Note: the `files` hash of model-card.md in model-manifest.json is the training-time card; this section was "
        "added afterwards by the evaluation (the model file and threshold are unchanged).",
        EVAL_END,
    ]
    return "\n".join(lines) + "\n"


def update_model_card(path: Path, section: str) -> None:
    text = path.read_text(encoding="utf-8")
    if EVAL_START in text and EVAL_END in text:
        head, rest = text.split(EVAL_START, 1)
        tail = rest.split(EVAL_END, 1)[1].lstrip("\n")
        text = head + section + ("\n" + tail if tail else "")
    else:
        text = text.rstrip("\n") + "\n\n" + section
    path.write_bytes(text.encode("utf-8"))


def write_all(ev: Evaluation, paths: EvalPaths) -> list[Path]:
    out = paths.resolve(paths.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []

    def put(name: str, data: bytes) -> None:
        target = out / name
        target.write_bytes(data)
        written.append(target)

    all_tables = tables(ev.results)
    for table in all_tables:
        put(f"{table.name}.csv", table.csv_text().encode("utf-8"))
        put(f"{table.name}.md", table.markdown().encode("utf-8"))
    for name, build, _ in FIGURES:
        if "stress" in name and ev.stress is None:
            continue
        for ext, data in figure_bytes(build(ev)).items():
            put(f"{name}.{ext}", data)
    put("results.json", (json.dumps(ev.results, indent=2, sort_keys=True) + "\n").encode("utf-8"))
    put("run-metadata.json", (json.dumps(ev.metadata, indent=2) + "\n").encode("utf-8"))
    put("evaluation-report.md", evaluation_report(ev, all_tables).encode("utf-8"))
    if paths.model_card is not None:
        update_model_card(paths.resolve(paths.model_card), model_card_section(ev))
    return written
