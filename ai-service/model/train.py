"""Train iforest-v1: grid search on validation, the decision threshold, the saved model + reports.

    python -m model.train --config model/config/iforest-v1.yaml          (from ai-service/, venv)

1. Inputs (model/data.py): X_train (normal rows only), X_validation + y_validation, each checked
   against the features manifest; dataset v2's validation.csv for baseline-0. NEVER the test split.
2. Grid: every combination of the config's grid, IsolationForest(bootstrap=False, n_jobs=1,
   random_state) fitted on X_train; score = -score_samples on X_validation (model/core.py); PR-AUC,
   ROC-AUC, recall / precision at the threshold rule, per-scenario recall (model/metrics.py).
3. Selection: the best PR-AUC; results within tie_tolerance of it are ties -> the smaller model.
4. Threshold: on the selected model's validation scores, the lowest threshold with FPR <= target.
5. baseline-0 on the same validation rows, with the same metrics, for comparison.
6. Output (config output.dir): model.joblib (the fitted estimator only), model-manifest.json
   (its SHA-256, hyperparameters, threshold, metrics, features, input hashes, versions),
   grid-results.csv, training-report.md + charts/*.png, model-card.md.

contamination ONLY sets sklearn's offset_ (used by predict / decision_function); the scores and so
every metric here are identical for "auto" and 0.01. UniVault never calls predict(): it flags with
the tuned threshold on the [0, 1] score. Deterministic: the same config and inputs give the same
scores, metrics and files (only trained_at differs).
"""

from __future__ import annotations

import argparse
import hashlib
import io
import itertools
import json
import platform
import sys
from dataclasses import dataclass
from datetime import UTC, datetime
from importlib.metadata import version as package_version
from pathlib import Path
from typing import Any, Final

import joblib
import numpy as np
import sklearn
import yaml
from sklearn.ensemble import IsolationForest

from app.schemas import ScoreRequest
from app.scoring.baseline import BaselineScorer
from features.registry import FEATURE_NAMES, FEATURE_SET_VERSION
from model.core import SCORE_DECIMALS, anomaly_scores, reason_stats
from model.data import Inputs, TrainingDataError, guard_path, load_inputs, read_json
from model.metrics import (
    BoolArray,
    FloatArray,
    MetricsError,
    choose_threshold,
    confusion_at,
    evaluate,
    per_scenario_recall,
    sweep,
)
from pipeline.common import SERVICE_DIR
from pipeline.validate import request_of

MODEL_FILE: Final = "model.joblib"
MANIFEST_FILE: Final = "model-manifest.json"
IGNORE_FILE: Final = ".gitignore"
IGNORE_TEXT: Final = (
    "# Written by model.train: model.joblib is over the commit limit, so it is not committed.\n"
    "# Regenerate it: python -m model.train --config model/config/iforest-v1.yaml\n"
    "# (docs/ai/model-iforest-v1.md; the manifest's model_sha256 says whether it matches).\n"
    "model.joblib\n"
)
SELECTION_METRICS: Final = ("pr_auc", "roc_auc")
THRESHOLD_RULE: Final = "lowest_threshold_with_fpr_at_most_target"
BASELINE_DEFAULT_THRESHOLD: Final = 0.7


class TrainConfigError(ValueError):
    """An invalid training config. Names the key."""


@dataclass(frozen=True)
class GridPoint:
    n_estimators: int
    max_samples: int
    max_features: float
    contamination: str | float

    @property
    def params(self) -> dict[str, Any]:
        return {
            "n_estimators": self.n_estimators,
            "max_samples": self.max_samples,
            "max_features": self.max_features,
            "contamination": self.contamination,
        }

    def size_key(self) -> tuple[float, ...]:
        """Smaller first: trees x samples, trees, samples, features, contamination "auto" first."""
        contamination = -1.0 if self.contamination == "auto" else float(self.contamination)
        return (
            float(self.n_estimators * self.max_samples),
            float(self.n_estimators),
            float(self.max_samples),
            self.max_features,
            contamination,
        )


@dataclass(frozen=True)
class GridResult:
    point: GridPoint
    metrics: dict[str, Any]


@dataclass(frozen=True)
class TrainConfig:
    model_version: str
    random_state: int
    features_dir: Path
    dataset_dir: Path
    grid: tuple[GridPoint, ...]
    metric: str
    tie_tolerance: float
    fpr_target: float
    output_dir: Path
    compress: int
    commit_limit_mb: float
    source_sha256: str


def _resolve(raw: Any, key: str) -> Path:
    if not isinstance(raw, str) or not raw:
        raise TrainConfigError(f"{key}: must be a path")
    path = Path(raw)
    return guard_path(path if path.is_absolute() else SERVICE_DIR / path)


def _list(grid: dict[str, Any], key: str) -> list[Any]:
    values = grid.get(key)
    if not isinstance(values, list) or not values:
        raise TrainConfigError(f"grid.{key}: must be a non-empty list")
    return values


def load_config(path: Path) -> TrainConfig:
    raw_bytes = path.read_bytes()
    data = yaml.safe_load(raw_bytes)
    if not isinstance(data, dict):
        raise TrainConfigError("the config must be a mapping")
    try:
        grid = data["grid"]
        inputs = data["inputs"]
        selection = data["selection"]
        threshold = data["threshold"]
        output = data["output"]
        model_version = data["model_version"]
        random_state = data["random_state"]
    except (KeyError, TypeError) as exc:
        raise TrainConfigError(f"missing section: {exc}") from None
    if not isinstance(random_state, int) or isinstance(random_state, bool):
        raise TrainConfigError("random_state: must be an integer")
    estimators = _list(grid, "n_estimators")
    samples = _list(grid, "max_samples")
    features = _list(grid, "max_features")
    contaminations = _list(grid, "contamination")
    if not all(isinstance(v, int) and not isinstance(v, bool) and v > 0 for v in estimators):
        raise TrainConfigError("grid.n_estimators: positive integers")
    if not all(isinstance(v, int) and not isinstance(v, bool) and v > 1 for v in samples):
        raise TrainConfigError("grid.max_samples: integers above 1")
    if not all(isinstance(v, int | float) and 0 < v <= 1 for v in features):
        raise TrainConfigError("grid.max_features: fractions in (0, 1]")
    if not all(v == "auto" or (isinstance(v, float) and 0 < v <= 0.5) for v in contaminations):
        raise TrainConfigError('grid.contamination: "auto" or a fraction in (0, 0.5]')
    if selection.get("metric") not in SELECTION_METRICS:
        raise TrainConfigError(f"selection.metric: one of {', '.join(SELECTION_METRICS)}")
    tolerance = selection.get("tie_tolerance", 0.0)
    if not isinstance(tolerance, int | float) or tolerance < 0:
        raise TrainConfigError("selection.tie_tolerance: a number >= 0")
    target = threshold.get("fpr_target")
    if not isinstance(target, float) or not 0 < target < 0.5:
        raise TrainConfigError("threshold.fpr_target: a fraction in (0, 0.5)")
    if threshold.get("rule") != THRESHOLD_RULE:
        raise TrainConfigError(f"threshold.rule: must be {THRESHOLD_RULE}")
    points = tuple(
        GridPoint(n, s, float(f), c)
        for n, s, f, c in itertools.product(estimators, samples, features, contaminations)
    )
    return TrainConfig(
        model_version=str(model_version),
        random_state=random_state,
        features_dir=_resolve(inputs.get("features_dir"), "inputs.features_dir"),
        dataset_dir=_resolve(inputs.get("dataset_dir"), "inputs.dataset_dir"),
        grid=points,
        metric=selection["metric"],
        tie_tolerance=float(tolerance),
        fpr_target=target,
        output_dir=_resolve(output.get("dir"), "output.dir"),
        compress=int(output.get("compress", 3)),
        commit_limit_mb=float(output.get("commit_limit_mb", 20)),
        source_sha256=hashlib.sha256(raw_bytes).hexdigest(),
    )


# --- fitting and evaluating ----------------------------------------------------------------------


def fit(point: GridPoint, train: FloatArray, random_state: int) -> IsolationForest:
    if point.max_samples > len(train):
        raise TrainingDataError(f"max_samples {point.max_samples} exceeds the train rows")
    return IsolationForest(
        n_estimators=point.n_estimators,
        max_samples=point.max_samples,
        max_features=point.max_features,
        contamination=point.contamination,
        bootstrap=False,
        n_jobs=1,
        random_state=random_state,
    ).fit(train)


def evaluate_grid(
    points: tuple[GridPoint, ...],
    train: FloatArray,
    validation: FloatArray,
    labels: BoolArray,
    types: list[str | None],
    *,
    random_state: int,
    fpr_target: float,
    progress: Any = None,
) -> list[GridResult]:
    results: list[GridResult] = []
    for i, point in enumerate(points, start=1):
        estimator = fit(point, train, random_state)
        metrics = evaluate(anomaly_scores(estimator, validation), labels, types, fpr_target)
        results.append(GridResult(point, metrics))
        if progress is not None:
            at = metrics["at_threshold"]
            progress(
                f"[{i:2d}/{len(points)}] {point.params} pr_auc {metrics['pr_auc']:.4f} "
                f"roc_auc {metrics['roc_auc']:.4f} recall@fpr {at['recall']:.4f}"
            )
    return results


def select_best(results: list[GridResult], metric: str, tie_tolerance: float) -> GridResult:
    """The best `metric`; every result within tie_tolerance of it ties -> the smallest model."""
    if not results:
        raise TrainConfigError("the grid is empty")
    best = max(r.metrics[metric] for r in results)
    tied = [r for r in results if r.metrics[metric] >= best - tie_tolerance]
    return min(tied, key=lambda r: r.point.size_key())


def baseline_scores(rows: dict[str, list[Any]]) -> FloatArray:
    """baseline-0's score of every validation row, sent as the backend would (contract 1.2; a real
    row from before event schema 4 as the 1.1 request it was, as pipeline/validate.py does)."""
    scorer = BaselineScorer()
    count = len(rows["is_anomaly"])
    out = np.empty(count, dtype=np.float64)
    for i in range(count):
        row = {name: values[i] for name, values in rows.items()}
        older = row.get("source") == "real" and row.get("org_distinct_credentials_1h") is None
        body = request_of(row, "1.1" if older else "1.2")
        request = ScoreRequest.model_validate_json(json.dumps(body))
        out[i] = scorer.score(request).score
    return out


def _round(value: Any) -> Any:
    """Floats rounded to 6 decimals for the JSON files (stable text, no noise digits)."""
    if isinstance(value, float):
        return round(value, 6)
    if isinstance(value, dict):
        return {k: _round(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_round(v) for v in value]
    return value


def scores_sha256(scores: FloatArray) -> str:
    text = "\n".join(f"{v:.{SCORE_DECIMALS}f}" for v in scores) + "\n"
    return hashlib.sha256(text.encode("ascii")).hexdigest()


def model_bytes(estimator: IsolationForest, compress: int) -> bytes:
    buffer = io.BytesIO()
    joblib.dump(estimator, buffer, compress=compress)
    return buffer.getvalue()


def grid_csv(results: list[GridResult], selected: GridResult) -> str:
    header = (
        "n_estimators,max_samples,max_features,contamination,"
        "pr_auc,roc_auc,threshold,recall,precision,fpr,selected"
    )
    lines = [header]
    for r in results:
        at = r.metrics["at_threshold"]
        p = r.point
        lines.append(
            f"{p.n_estimators},{p.max_samples},{p.max_features},{p.contamination},"
            f"{r.metrics['pr_auc']:.6f},{r.metrics['roc_auc']:.6f},{at['threshold']:.4f},"
            f"{at['recall']:.6f},{at['precision']:.6f},{at['fpr']:.6f},"
            f"{'yes' if r is selected else ''}"
        )
    return "\n".join(lines) + "\n"


def versions() -> dict[str, str]:
    return {
        "python": platform.python_version(),
        "sklearn": sklearn.__version__,
        "numpy": np.__version__,
        "scipy": package_version("scipy"),
        "joblib": joblib.__version__,
    }


def data_summary(dataset_dir: Path, inputs: Inputs) -> dict[str, Any]:
    """Where the rows come from: real vs synthetic (whole dataset and validation), groups."""
    counts = read_json(dataset_dir / "manifest.json").get("counts", {})
    by_source: dict[str, int] = dict(counts.get("by_source", {}))
    total = sum(by_source.values())
    validation_sources: dict[str, int] = {}
    for value in inputs.validation_rows.get("source", []):
        validation_sources[str(value)] = validation_sources.get(str(value), 0) + 1
    groups: dict[str, int] = {}
    for kind in inputs.types:
        key = kind or "normal"
        groups[key] = groups.get(key, 0) + 1
    return {
        "dataset_version": read_json(dataset_dir / "manifest.json").get("version"),
        "dataset_by_source": by_source,
        "synthetic_share": by_source.get("synthetic", 0) / total if total else None,
        "validation_by_source": dict(sorted(validation_sources.items())),
        "validation_groups": dict(sorted(groups.items())),
    }


def train(config: TrainConfig, progress: Any = None) -> dict[str, Any]:
    """Everything in memory: {"files": {name: bytes}, "manifest": {...}, "estimator", ...}."""
    inputs: Inputs = load_inputs(config.features_dir, config.dataset_dir)
    results = evaluate_grid(
        config.grid,
        inputs.train,
        inputs.validation,
        inputs.labels,
        inputs.types,
        random_state=config.random_state,
        fpr_target=config.fpr_target,
        progress=progress,
    )
    selected = select_best(results, config.metric, config.tie_tolerance)
    estimator = fit(selected.point, inputs.train, config.random_state)
    scores = anomaly_scores(estimator, inputs.validation)
    s = sweep(scores, inputs.labels)
    threshold = choose_threshold(s, config.fpr_target)
    if not 0 < threshold < 1:
        raise MetricsError("the chosen threshold is not strictly between 0 and 1")
    metrics = evaluate(scores, inputs.labels, inputs.types, config.fpr_target)
    base = baseline_scores(inputs.validation_rows)
    baseline = evaluate(base, inputs.labels, inputs.types, config.fpr_target)
    baseline["at_default_threshold"] = confusion_at(base, inputs.labels, BASELINE_DEFAULT_THRESHOLD)
    baseline["per_scenario_at_default"] = per_scenario_recall(
        base, inputs.types, BASELINE_DEFAULT_THRESHOLD
    )
    blob = model_bytes(estimator, config.compress)
    model_sha = hashlib.sha256(blob).hexdigest()
    params_sha = hashlib.sha256(inputs.transformer_params.encode("utf-8")).hexdigest()
    hyper = {**selected.point.params, "bootstrap": False, "n_jobs": 1}
    manifest: dict[str, Any] = {
        "model_version": config.model_version,
        "estimator": "sklearn.ensemble.IsolationForest",
        "model_file": MODEL_FILE,
        "model_sha256": model_sha,
        "model_bytes": len(blob),
        "model_committed": len(blob) <= config.commit_limit_mb * 1024 * 1024,
        "hyperparameters": hyper,
        "contamination": selected.point.contamination,
        "contamination_note": "sets sklearn's offset_ only (predict); UniVault uses threshold",
        "random_state": config.random_state,
        "score": "round(clip(-score_samples(x), 0, 1), 4)",
        "threshold": threshold,
        "fpr_target": config.fpr_target,
        "threshold_rule": THRESHOLD_RULE,
        "selection": {
            "metric": config.metric,
            "tie_tolerance": config.tie_tolerance,
            "grid_size": len(config.grid),
        },
        "validation_metrics": _round(metrics),
        "baseline_validation_metrics": _round(baseline),
        "validation_scores_sha256": scores_sha256(scores),
        "feature_set_version": FEATURE_SET_VERSION,
        "feature_names": list(FEATURE_NAMES),
        "transformer_params_sha256": params_sha,
        "reason_stats": _round(reason_stats(FEATURE_NAMES, inputs.train)),
        "inputs": {
            "features_manifest_sha256": inputs.hashes["features_manifest"],
            "dataset_manifest_sha256": inputs.hashes["dataset_manifest"],
            "X_train.csv": inputs.hashes["X_train.csv"],
            "X_validation.csv": inputs.hashes["X_validation.csv"],
            "y_validation.csv": inputs.hashes["y_validation.csv"],
            "dataset_validation.csv": inputs.hashes["dataset_validation.csv"],
            "train_rows": int(inputs.train.shape[0]),
            "validation_rows": int(inputs.validation.shape[0]),
        },
        "data": data_summary(config.dataset_dir, inputs),
        "config_sha256": config.source_sha256,
        "versions": versions(),
        "trained_at": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    from model.report import model_card, training_report

    report, charts = training_report(
        manifest=manifest,
        results=results,
        selected=selected,
        scores=scores,
        baseline=base,
        labels=inputs.labels,
        types=inputs.types,
    )
    files: dict[str, bytes] = {
        MODEL_FILE: blob,
        "grid-results.csv": grid_csv(results, selected).encode("utf-8"),
        "training-report.md": report.encode("utf-8"),
        "model-card.md": model_card(manifest).encode("utf-8"),
        **charts,
    }
    manifest["files"] = {
        name: hashlib.sha256(data).hexdigest() for name, data in sorted(files.items())
    }
    files[MANIFEST_FILE] = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")
    return {
        "files": files,
        "manifest": manifest,
        "estimator": estimator,
        "scores": scores,
        "results": results,
        "selected": selected,
    }


def write(output: Path, result: dict[str, Any]) -> None:
    for name, data in result["files"].items():
        path = output / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    ignore = output / IGNORE_FILE
    if result["manifest"]["model_committed"]:
        ignore.unlink(missing_ok=True)
    else:
        ignore.write_bytes(IGNORE_TEXT.encode("utf-8"))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m model.train", description=__doc__.splitlines()[0]
    )
    parser.add_argument("--config", required=True, type=Path, help="model/config/iforest-v1.yaml")
    parser.add_argument("--out", type=Path, help="output folder (default: the config's output.dir)")
    parser.add_argument("--quiet", action="store_true", help="no per-grid-point lines")
    args = parser.parse_args(argv)
    config_path = args.config if args.config.is_absolute() else SERVICE_DIR / args.config
    try:
        config = load_config(config_path)
        output = config.output_dir
        if args.out is not None:
            output = guard_path(args.out if args.out.is_absolute() else SERVICE_DIR / args.out)
        result = train(config, progress=None if args.quiet else print)
    except (OSError, TrainConfigError, TrainingDataError, MetricsError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    write(output, result)
    m = result["manifest"]
    v = m["validation_metrics"]
    at = v["at_threshold"]
    print(f"{m['model_version']} written to {output}")
    print(f"selected {m['hyperparameters']}")
    print(f"validation pr_auc {v['pr_auc']:.4f} roc_auc {v['roc_auc']:.4f}")
    print(
        f"threshold {m['threshold']:.4f} (fpr_target {m['fpr_target']}): recall {at['recall']:.4f} "
        f"precision {at['precision']:.4f} fpr {at['fpr']:.4f} f1 {at['f1']:.4f}"
    )
    for name, entry in v["per_scenario"].items():
        print(f"  {name:28s} recall {entry['recall']:.4f} ({entry['flagged']}/{entry['rows']})")
    b = m["baseline_validation_metrics"]
    print(
        f"baseline-0 pr_auc {b['pr_auc']:.4f} roc_auc {b['roc_auc']:.4f} "
        f"recall@fpr {b['at_threshold']['recall']:.4f}"
    )
    where = "committed" if m["model_committed"] else "git-ignored (over the limit)"
    print(f"model.joblib {m['model_bytes']} bytes, sha256 {m['model_sha256']}: {where}")
    print(f"validation scores sha256 {m['validation_scores_sha256']}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
