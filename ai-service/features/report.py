"""feature-report.md and its PNG charts (offline only: matplotlib with the headless Agg backend).

Deterministic: no clock, no paths, PNGs written without the Software tag. Sections: the fitted params,
per-feature summary statistics (train), constant / near-constant features, correlations (train;
|r| > 0.9 pairs listed), distributions normal vs each anomaly type (validation), and how well each
feature separates each scenario from normal traffic (validation: medians and the single-feature
ROC AUC). Colours: the dataviz reference palette (categorical slots 1-7 for the anomaly types, a
neutral grey for normal; a blue <-> grey <-> red diverging map), checked with its validator.
"""

from __future__ import annotations

import io
from collections.abc import Sequence
from typing import Any, Final

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402 (after the backend is chosen)
import numpy as np  # noqa: E402
import numpy.typing as npt  # noqa: E402
from matplotlib.colors import LinearSegmentedColormap  # noqa: E402

from pipeline.common import ALL_SCENARIOS  # noqa: E402

NEAR_CONSTANT_SHARE: Final = 0.99
HIGH_CORRELATION: Final = 0.9
NORMAL_COLOUR: Final = "#8a8a8a"
SCENARIO_COLOURS: Final = dict(
    zip(
        ALL_SCENARIOS,
        ("#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2"),
        strict=True,
    )
)
SHORT: Final = {
    "normal": "normal",
    "burst_sessions": "burst",
    "odd_hour_activity": "odd hr",
    "credential_multi_verifier": "multi-v",
    "repeated_failures": "failures",
    "unrecognised_device": "device",
    "fetch_limit_abuse": "fetch",
    "stale_status_spike": "stale",
}
DIVERGING: Final = LinearSegmentedColormap.from_list(
    "univault-diverging", ["#0f4a96", "#6aabf1", "#efefef", "#f08a8b", "#b3292a"]
)
INK: Final = "#191919"
SECONDARY: Final = "#666666"
Matrix = npt.NDArray[np.float64]


def _png(figure: Any) -> bytes:
    buffer = io.BytesIO()
    figure.savefig(buffer, format="png", dpi=110, metadata={"Software": None})
    plt.close(figure)
    return buffer.getvalue()


def _fmt(value: float) -> str:
    return f"{value:.4g}"


def _table(header: Sequence[str], rows: Sequence[Sequence[Any]]) -> str:
    lines = ["| " + " | ".join(header) + " |", "|" + "|".join("---" for _ in header) + "|"]
    lines += ["| " + " | ".join(str(v) for v in row) + " |" for row in rows]
    return "\n".join(lines)


def average_ranks(values: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    """Ranks 1..n with ties sharing their average rank."""
    order = np.argsort(values, kind="mergesort")
    ranks = np.empty(len(values), dtype=np.float64)
    sorted_values = values[order]
    start = 0
    while start < len(values):
        end = start
        while end + 1 < len(values) and sorted_values[end + 1] == sorted_values[start]:
            end += 1
        ranks[order[start : end + 1]] = (start + end) / 2 + 1
        start = end + 1
    return ranks


def auc(anomaly: npt.NDArray[np.float64], normal: npt.NDArray[np.float64]) -> float:
    """P(anomaly value > normal value) + 0.5 P(equal): the Mann-Whitney ROC AUC of one feature."""
    if len(anomaly) == 0 or len(normal) == 0:
        return 0.5
    ranks = average_ranks(np.concatenate([anomaly, normal]))
    n_a, n_n = len(anomaly), len(normal)
    return float((ranks[:n_a].sum() - n_a * (n_a + 1) / 2) / (n_a * n_n))


def summary_rows(names: Sequence[str], train: Matrix) -> list[list[Any]]:
    rows = []
    for j, name in enumerate(names):
        column = train[:, j]
        _, counts = np.unique(column, return_counts=True)
        top = counts.max() / len(column)
        flag = (
            "constant"
            if counts.size == 1
            else "near-constant"
            if top >= NEAR_CONSTANT_SHARE
            else ""
        )
        rows.append(
            [
                f"`{name}`",
                _fmt(float(column.mean())),
                _fmt(float(column.std())),
                _fmt(float(column.min())),
                _fmt(float(np.median(column))),
                _fmt(float(np.percentile(column, 99))),
                _fmt(float(column.max())),
                f"{top:.3f}",
                flag,
            ]
        )
    return rows


def correlation(train: Matrix) -> Matrix:
    """Pearson r between every pair of columns; 0 where a column is constant."""
    std = train.std(axis=0)
    centred = train - train.mean(axis=0)
    safe = np.where(std > 0, std, 1.0)
    r = (centred.T @ centred) / len(train) / np.outer(safe, safe)
    r[std == 0, :] = 0.0
    r[:, std == 0] = 0.0
    np.fill_diagonal(r, 1.0)
    clipped: Matrix = np.clip(r, -1.0, 1.0)
    return clipped


def groups_of(labels: Sequence[str | None]) -> list[str]:
    return ["normal" if label is None else label for label in labels]


def separation(
    names: Sequence[str], validation: Matrix, groups: Sequence[str]
) -> dict[str, list[tuple[str, float, float, float]]]:
    """Per scenario: (feature, median normal, median anomaly, AUC) for every feature."""
    group = np.array(groups, dtype=object)
    normal = validation[group == "normal"]
    out: dict[str, list[tuple[str, float, float, float]]] = {}
    for scenario in ALL_SCENARIOS:
        rows = validation[group == scenario]
        if len(rows) == 0:
            continue
        out[scenario] = [
            (
                name,
                float(np.median(normal[:, j])),
                float(np.median(rows[:, j])),
                auc(rows[:, j], normal[:, j]),
            )
            for j, name in enumerate(names)
        ]
    return out


def _distributions_png(names: Sequence[str], validation: Matrix, groups: Sequence[str]) -> bytes:
    order = ["normal", *[s for s in ALL_SCENARIOS if s in set(groups)]]
    colours = [NORMAL_COLOUR, *[SCENARIO_COLOURS[s] for s in order[1:]]]
    group = np.array(groups, dtype=object)
    cols = 4
    rows = -(-len(names) // cols)
    figure, axes = plt.subplots(rows, cols, figsize=(cols * 3.6, rows * 2.4))
    for j, axis in enumerate(np.ravel(axes)):
        if j >= len(names):
            axis.axis("off")
            continue
        data = [validation[group == g, j] for g in order]
        boxes = axis.boxplot(
            data, showfliers=False, patch_artist=True, widths=0.6, medianprops={"color": INK}
        )
        for patch, colour in zip(boxes["boxes"], colours, strict=True):
            patch.set_facecolor(colour)
            patch.set_edgecolor("#ffffff")
        axis.set_title(names[j], fontsize=8, color=INK)
        axis.set_xticks(
            range(1, len(order) + 1), [SHORT[g] for g in order], rotation=60, fontsize=6
        )
        axis.tick_params(axis="y", labelsize=6, colors=SECONDARY)
        axis.tick_params(axis="x", colors=SECONDARY)
        for side in ("top", "right"):
            axis.spines[side].set_visible(False)
        axis.grid(axis="y", color="#e6e6e6", linewidth=0.6)
        axis.set_axisbelow(True)
    figure.suptitle(
        "Feature distributions on validation: normal vs each anomaly type (boxes: quartiles, "
        "whiskers 1.5 IQR, outliers hidden)",
        fontsize=10,
        color=INK,
    )
    figure.tight_layout(rect=(0, 0, 1, 0.97))
    return _png(figure)


def _heatmap_png(
    values: Matrix,
    rows: Sequence[str],
    cols: Sequence[str],
    title: str,
    limit: float,
    annotate: bool,
    colour_label: str,
) -> bytes:
    figure, axis = plt.subplots(figsize=(max(6.0, len(cols) * 0.42 + 2), len(rows) * 0.42 + 2.2))
    image = axis.imshow(values, cmap=DIVERGING, vmin=-limit, vmax=limit, aspect="auto")
    axis.set_xticks(range(len(cols)), cols, rotation=75, fontsize=7, ha="right")
    axis.set_yticks(range(len(rows)), rows, fontsize=7)
    axis.tick_params(colors=SECONDARY)
    if annotate:
        for i in range(len(rows)):
            for j in range(len(cols)):
                axis.text(
                    j, i, f"{values[i, j]:+.2f}", ha="center", va="center", fontsize=5, color=INK
                )
    bar = figure.colorbar(image, ax=axis, shrink=0.8)
    bar.set_label(colour_label, fontsize=8, color=SECONDARY)
    bar.ax.tick_params(labelsize=7, colors=SECONDARY)
    axis.set_title(title, fontsize=10, color=INK)
    figure.tight_layout()
    return _png(figure)


def feature_report(
    *,
    names: Sequence[str],
    train: Matrix,
    validation: Matrix,
    validation_types: Sequence[str | None],
    params: dict[str, Any],
    info: dict[str, Any],
) -> tuple[str, dict[str, bytes]]:
    """(feature-report.md, {chart file name: PNG bytes})."""
    groups = groups_of(validation_types)
    r = correlation(train)
    pairs = [
        [f"`{names[i]}`", f"`{names[j]}`", f"{r[i, j]:+.3f}"]
        for i in range(len(names))
        for j in range(i + 1, len(names))
        if abs(r[i, j]) > HIGH_CORRELATION
    ]
    summary = summary_rows(names, train)
    flagged = [row[0] + f" ({row[-1]})" for row in summary if row[-1]]
    sep = separation(names, validation, groups)
    best_rows = []
    for scenario, entries in sep.items():
        ranked = sorted(entries, key=lambda e: (-abs(e[3] - 0.5), names.index(e[0])))
        for feature, med_n, med_a, value in ranked[:5]:
            best_rows.append([scenario, f"`{feature}`", _fmt(med_n), _fmt(med_a), f"{value:.3f}"])
    auc_matrix = np.array([[e[3] - 0.5 for e in sep[s]] for s in sep], dtype=np.float64)
    charts = {
        "charts/distributions.png": _distributions_png(names, validation, groups),
        "charts/correlation.png": _heatmap_png(
            r, names, names, "Pearson correlation of the features (train)", 1.0, False, "r"
        ),
        "charts/scenario-separation.png": _heatmap_png(
            auc_matrix,
            list(sep),
            names,
            "Single-feature separation of each scenario from normal (validation): AUC - 0.5",
            0.5,
            True,
            "AUC - 0.5 (+: higher in the anomaly, -: lower)",
        ),
    }
    group_counts = [[g, groups.count(g)] for g in ["normal", *sep]]
    medians = [[f"`{k}`", _fmt(float(v))] for k, v in params["medians"].items()]
    caps = [[f"`{k}`", _fmt(float(v))] for k, v in params["caps"].items()]
    categories = [
        [family, ", ".join(f"`{c}`" for c in values) or "(none)"]
        for family, values in params["categories"].items()
    ]
    text = f"""# Feature report: feature set v{params["feature_set_version"]}

Generated by `python -m features.build` from **{info["dataset_version"]}**. Design:
docs/ai/features-v1.md (Decision 076). Fitted on the train split only
({params["fitted_on"]["rows"]} rows, train.csv SHA-256 `{params["fitted_on"]["sha256"]}`);
validation and test are transformed with the same params.

## Matrices

{_table(["file", "rows", "columns"], info["shapes"])}

Validation rows per group: {", ".join(f"{g} {n}" for g, n in group_counts)}.

## Fitted params (transformer-params.json)

Medians (imputation of a missing value; raw units):

{_table(["raw column", "median"], medians)}

Caps (99.5th percentile of train, at least 1; raw units, before log1p) and the fixed seconds cap
{params["settings"]["seconds_cap"]} s; working hours {params["settings"]["working_hours"][0]}:00 to
{params["settings"]["working_hours"][1]}:00 (Colombo):

{_table(["raw column", "cap"], caps)}

Credential categories learned on train (anything else: `cred_other`):

{_table(["family", "credential types"], categories)}

## Summary statistics (train)

"top share" = share of the most frequent value; constant = one value, near-constant = top share
>= {NEAR_CONSTANT_SHARE}. A constant feature cannot be split by an Isolation Forest tree (it only
wastes the random feature choices that land on it).

{_table(["feature", "mean", "std", "min", "median", "p99", "max", "top share", "flag"], summary)}

Constant or near-constant on train: {", ".join(flagged) or "none"}.

## Correlation (train)

![correlation](charts/correlation.png)

Pairs with |r| > {HIGH_CORRELATION}:

{_table(["feature", "feature", "r"], pairs) if pairs else "none"}

## Distributions: normal vs each anomaly type (validation)

![distributions](charts/distributions.png)

## Which features separate each scenario (validation)

AUC = P(feature higher on an anomaly row than on a normal row), ties half: 0.5 = no separation,
1 = always higher, 0 = always lower. The five features furthest from 0.5 per scenario, with the
medians of normal and anomaly rows (feature units):

{_table(["scenario", "feature", "median normal", "median anomaly", "AUC"], best_rows)}

![scenario separation](charts/scenario-separation.png)

Single features only: an Isolation Forest combines them; a scenario no single feature separates can
still be isolated by a combination, and a feature that separates on the synthetic data may only
mirror how the generator was written (docs/ai/dataset-v1.md §9).
"""
    return text, charts
