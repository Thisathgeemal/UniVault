"""THE one-time test evaluation of iforest-v1 (docs/ai/evaluation.md).

    python -m evaluation.run                         (from ai-service/, venv; about 1 minute)
    python -m evaluation.run --paths eval-paths.json --out <folder> --no-card

1. Integrity: test / validation / params hashes = the features manifest (data.verify_features); the
   stress set = its manifest (data.verify_stress). A mismatch stops the run (exit 1).
2. The frozen model (load_model: SHA-256 before joblib.load) with the MANIFEST threshold; the
   validation scores are recomputed and must hash to the manifest's validation_scores_sha256.
3. Test: headline metrics with Wilson / bootstrap CIs, per scenario, per source, episode-level
   detection and time to detection, baseline-0 at its own validation-tuned threshold + McNemar,
   threshold sensitivity (validation-derived thresholds), error analysis.
4. Stress set (if present): the same at the same threshold, per intensity and per day type.
5. The model file, threshold and hyperparameters are checked unchanged; report.write_all() writes
   docs/thesis/ai-evaluation/ (figures, tables, evaluation-report.md, results.json) and the model
   card's evaluation section.

Deterministic: results.json (every number) is identical across runs; run-metadata.json holds the
timestamp (+05:30), git commit and versions.
"""

from __future__ import annotations

import argparse
import json
import platform
import sys
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from importlib.metadata import PackageNotFoundError
from importlib.metadata import version as package_version
from pathlib import Path
from typing import Any, Final

import numpy as np

from features.data import DatasetError
from model.loader import ModelLoadError, resolve_model_dir
from model.metrics import MetricsError
from pipeline.common import PipelineError
from pipeline.run import source_commit

from .breakdowns import (
    episode_summary,
    episode_table,
    hour_band,
    is_month_end,
    per_group,
    threshold_sensitivity,
)
from .data import (
    EvalPaths,
    EvalSet,
    FrozenModel,
    FrozenModelError,
    IntegrityError,
    assert_unchanged,
    fingerprint,
    load_frozen,
    load_stress,
    load_test,
    load_validation,
    scores_sha256,
    verify_features,
    verify_stress,
)
from .errors import org_in_episode, patterns, reason_counts, top_errors
from .metrics import (
    BoolArray,
    FloatArray,
    IntArray,
    auc_roc,
    bootstrap_ci,
    cluster_ids,
    confusion,
    f1_at,
    mcnemar_exact,
    pr_auc,
    proportion,
    rates,
    summary,
)

COLOMBO_TZ: Final = timezone(timedelta(hours=5, minutes=30), "+05:30")
BASELINE_DEFAULT_THRESHOLD: Final = 0.7
PACKAGES: Final = (
    "numpy",
    "scikit-learn",
    "scipy",
    "joblib",
    "pandas",
    "matplotlib",
    "nbconvert",
    "nbclient",
    "ipykernel",
)


@dataclass(frozen=True)
class SetScores:
    """The arrays behind one evaluation set (for figures and the notebook)."""

    evalset: EvalSet
    scores: FloatArray
    flagged: BoolArray
    baseline: FloatArray
    baseline_flagged: BoolArray


@dataclass(frozen=True)
class Evaluation:
    results: dict[str, Any]  # every number (deterministic) -> results.json
    metadata: dict[str, Any]  # hashes, commit, timestamp, versions -> run-metadata.json
    test: SetScores
    validation_scores: FloatArray
    validation_labels: BoolArray
    stress: SetScores | None
    model: FrozenModel


def versions() -> dict[str, str]:
    out = {"python": platform.python_version()}
    for name in PACKAGES:
        try:
            out[name] = package_version(name)
        except PackageNotFoundError:
            out[name] = "not installed"
    return out


def baseline_scores(rows: dict[str, list[Any]]) -> FloatArray:
    """baseline-0 on raw contract rows, exactly as training compared it (model.train)."""
    from model.train import baseline_scores as score_rows

    out: FloatArray = score_rows(rows)
    return out


def _bootstrap(s: SetScores, threshold: float, base_threshold: float, resamples: int) -> Any:
    labels = s.evalset.labels
    clusters = cluster_ids(labels, s.evalset.episodes)

    def stats(idx: IntArray) -> dict[str, float | None]:
        y = labels[idx]
        a, b = s.scores[idx], s.baseline[idx]
        ap_a, ap_b = pr_auc(a, y), pr_auc(b, y)
        r = rates(confusion(a >= threshold, y))
        return {
            "iforest_pr_auc": ap_a,
            "iforest_roc_auc": auc_roc(a, y),
            "iforest_f1": f1_at(a, y, threshold),
            "iforest_tpr": r["tpr"],
            "iforest_fpr": r["fpr"],
            "baseline_pr_auc": ap_b,
            "baseline_roc_auc": auc_roc(b, y),
            "baseline_f1": f1_at(b, y, base_threshold),
            "delta_pr_auc": None if ap_a is None or ap_b is None else ap_a - ap_b,
        }

    return bootstrap_ci(stats, labels, clusters, resamples=resamples)


def _scenario_rows(s: SetScores) -> list[dict[str, Any]]:
    types = [t or "normal" for t in s.evalset.types]
    order = sorted({t for t in types if t != "normal"})
    model_rows = per_group(s.flagged, s.evalset.labels, types, order)
    base_rows = per_group(s.baseline_flagged, s.evalset.labels, types, order)
    episodes = episode_summary(
        episode_table(s.evalset.times_ms, s.flagged, s.evalset.episodes, s.evalset.types)
    )
    by_type = {e["group"]: e for e in episodes}
    return [
        {
            "scenario": m["group"],
            "rows": m["anomalies"],
            "iforest": m["tpr"],
            "baseline": b["tpr"],
            "episodes": by_type[m["group"]]["episodes"],
            "episodes_detected": by_type[m["group"]]["detected"],
        }
        for m, b in zip(model_rows, base_rows, strict=True)
    ]


def _set_results(s: SetScores, threshold: float, base_threshold: float) -> dict[str, Any]:
    e = s.evalset
    episodes = episode_table(e.times_ms, s.flagged, e.episodes, e.types, e.intensity)
    base_episodes = episode_table(e.times_ms, s.baseline_flagged, e.episodes, e.types, e.intensity)
    sources = per_group(s.flagged, e.labels, e.sources, ["real", "synthetic"])
    base_sources = per_group(s.baseline_flagged, e.labels, e.sources, ["real", "synthetic"])
    hours = [hour_band(h) for h in e.rows["hour_of_day"]]
    out: dict[str, Any] = {
        "rows": len(e),
        "normal": int((~e.labels).sum()),
        "anomalies": int(e.labels.sum()),
        "episodes": len({x for x in e.episodes if x}),
        "iforest": summary(s.scores, e.labels, threshold),
        "baseline": summary(s.baseline, e.labels, base_threshold),
        "per_scenario": _scenario_rows(s),
        "episode_table": episodes,
        "episode_summary": episode_summary(episodes),
        "baseline_episode_summary": episode_summary(base_episodes),
        "per_source": {"iforest": sources, "baseline": base_sources},
        "fpr_by_hour_band": per_group(s.flagged, e.labels, hours),
        "fpr_by_org_profile": per_group(s.flagged, e.labels, e.org_profile),
        "fpr_by_org_in_episode": per_group(
            s.flagged,
            e.labels,
            [
                "org in episode (last 60 min)" if v else "no episode at the org"
                for v in org_in_episode(e)
            ],
            ["no episode at the org", "org in episode (last 60 min)"],
        ),
        "mcnemar": mcnemar_exact(s.flagged == e.labels, s.baseline_flagged == e.labels),
    }
    if e.intensity is not None:
        levels = ["normal" if v is None else str(v) for v in e.intensity]
        order = sorted({v for v in levels if v != "normal"}, key=float)
        out["per_intensity"] = {
            "rows": per_group(s.flagged, e.labels, levels, order),
            "baseline_rows": per_group(s.baseline_flagged, e.labels, levels, order),
            "episodes": episode_summary(episodes, "intensity"),
            "baseline_episodes": episode_summary(base_episodes, "intensity"),
        }
        day = ["month-end" if is_month_end(int(t)) else "other days" for t in e.times_ms]
        out["fpr_by_day_type"] = per_group(s.flagged, e.labels, day, ["month-end", "other days"])
    return out


def _score_set(evalset: EvalSet, model: FrozenModel, base_threshold: float) -> SetScores:
    scores = model.scores(evalset.matrix)
    base = baseline_scores(evalset.rows)
    return SetScores(evalset, scores, scores >= model.threshold, base, base >= base_threshold)


def evaluate(paths: EvalPaths, progress: Any = None) -> Evaluation:
    say = progress or (lambda _msg: None)
    features_dir = paths.resolve(paths.features_dir)
    dataset_dir = paths.resolve(paths.dataset_dir)
    hashes = verify_features(features_dir, dataset_dir)
    say("integrity: test, validation and params hashes match the features manifest")
    root = None if paths.models_root is None else paths.resolve(paths.models_root)
    model_dir = resolve_model_dir(paths.model_dir, root)
    before = fingerprint(model_dir)
    model = load_frozen(paths)
    manifest = model.manifest
    threshold = model.threshold
    base_threshold = float(manifest["baseline_validation_metrics"]["at_threshold"]["threshold"])
    say(f"model {model.model_version} sha256 {model.sha256} threshold {threshold}")

    val_x, val_labels = load_validation(paths)
    val_scores = model.scores(val_x)
    if scores_sha256(val_scores) != manifest.get("validation_scores_sha256"):
        raise IntegrityError(
            "the validation scores differ from the manifest's (not the same model)"
        )
    say("validation scores reproduce the manifest's validation_scores_sha256")

    test = _score_set(load_test(paths), model, base_threshold)
    stress: SetScores | None = None
    stress_dir = None if paths.stress_dir is None else paths.resolve(paths.stress_dir)
    if stress_dir is not None and (stress_dir / "manifest.json").is_file():
        hashes.update(verify_stress(stress_dir, str(manifest["transformer_params_sha256"])))
        stress = _score_set(load_stress(stress_dir), model, base_threshold)
        say("stress set: hashes match its manifest")

    results: dict[str, Any] = {
        "model_version": model.model_version,
        "threshold": threshold,
        "threshold_source": "model-manifest.json (validation-tuned, FPR <= 0.01; unchanged)",
        "baseline_threshold": base_threshold,
        "baseline_threshold_source": "model-manifest.json baseline_validation_metrics (same rule)",
        "bootstrap": {"resamples": paths.resamples, "seed": 20261213, "unit": "episode-aware"},
        "test": _set_results(test, threshold, base_threshold),
    }
    results["test"]["bootstrap"] = _bootstrap(test, threshold, base_threshold, paths.resamples)
    results["test"]["baseline_default"] = summary(
        test.baseline, test.evalset.labels, BASELINE_DEFAULT_THRESHOLD
    )
    results["test"]["threshold_sensitivity"] = threshold_sensitivity(
        val_scores, val_labels, test.scores, test.evalset.labels, test.evalset.episodes
    )
    stats = model.reason_stats
    results["test"]["errors"] = {
        "top_false_positives": top_errors(
            test.evalset, test.scores, test.flagged, "fp", paths.top_n, stats
        ),
        "top_false_negatives": top_errors(
            test.evalset, test.scores, test.flagged, "fn", paths.top_n, stats
        ),
        "fp_patterns": patterns(test.evalset, test.flagged, "fp"),
        "fn_patterns": patterns(test.evalset, test.flagged, "fn"),
        "fp_reasons": reason_counts(test.evalset, test.flagged, "fp", stats),
        "fn_reasons": reason_counts(test.evalset, test.flagged, "fn", stats),
    }
    validation = manifest["validation_metrics"]["at_threshold"]
    results["validation_reference"] = {
        "fpr": validation["fpr"],
        "recall": validation["recall"],
        "pr_auc": manifest["validation_metrics"]["pr_auc"],
        "roc_auc": manifest["validation_metrics"]["roc_auc"],
        "fpr_ci": proportion(int(validation["fp"]), int(validation["fp"] + validation["tn"])),
    }
    if stress is not None:
        results["stress"] = _set_results(stress, threshold, base_threshold)
        results["stress"]["errors"] = {
            "fp_patterns": patterns(stress.evalset, stress.flagged, "fp"),
            "fn_patterns": patterns(stress.evalset, stress.flagged, "fn"),
        }
    assert_unchanged(before, model_dir, model)
    say("model file, threshold and hyperparameters unchanged after the evaluation")

    metadata = {
        "evaluated_at": datetime.now(COLOMBO_TZ).isoformat(timespec="seconds"),
        "git_commit": source_commit(),
        "model_version": model.model_version,
        "model_sha256": model.sha256,
        "transformer_params_sha256": manifest["transformer_params_sha256"],
        "validation_scores_sha256": manifest["validation_scores_sha256"],
        "threshold": threshold,
        "hashes": dict(sorted(hashes.items())),
        "versions": versions(),
    }
    return Evaluation(
        results=_plain(results),
        metadata=metadata,
        test=test,
        validation_scores=val_scores,
        validation_labels=val_labels,
        stress=stress,
        model=model,
    )


def _plain(value: Any) -> Any:
    """JSON-ready: numpy scalars as Python, floats rounded to 6 decimals (stable text)."""
    if isinstance(value, dict):
        return {str(k): _plain(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_plain(v) for v in value]
    if isinstance(value, np.generic):
        value = value.item()
    if isinstance(value, float):
        return round(value, 6)
    return value


def results_json(evaluation: Evaluation) -> str:
    return json.dumps(evaluation.results, indent=2, sort_keys=True) + "\n"


def headline(evaluation: Evaluation) -> list[str]:
    t = evaluation.results["test"]
    m = t["iforest"]
    f, d = m["fpr_ci"], m["tpr_ci"]
    lines = [
        f"TEST ({t['rows']} rows: {t['normal']} normal, {t['anomalies']} anomalies, "
        f"{t['episodes']} episodes) at threshold {m['threshold']}",
        f"  FPR {f['p']:.4f} (95% CI {f['ci_low']:.4f}-{f['ci_high']:.4f}; {f['k']}/{f['n']})",
        f"  detection rate {d['p']:.4f} (95% CI {d['ci_low']:.4f}-{d['ci_high']:.4f}; "
        f"{d['k']}/{d['n']})",
        f"  PR-AUC {m['pr_auc']:.4f} ROC-AUC {m['roc_auc']:.4f} precision {m['precision']:.4f}",
        f"  episodes detected {t['episode_summary'][-1]['detected']['k']}/{t['episodes']}",
        f"  McNemar vs baseline-0: p = {t['mcnemar']['p_value']:.4g}",
    ]
    if "stress" in evaluation.results:
        s = evaluation.results["stress"]["iforest"]
        lines.append(
            f"STRESS: FPR {s['fpr_ci']['p']:.4f}, detection rate {s['tpr_ci']['p']:.4f}, "
            f"PR-AUC {s['pr_auc']:.4f}"
        )
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m evaluation.run", description=__doc__.splitlines()[0]
    )
    parser.add_argument("--paths", type=Path, help="JSON with EvalPaths overrides")
    parser.add_argument(
        "--out", type=Path, help="output folder (default docs/thesis/ai-evaluation)"
    )
    parser.add_argument("--resamples", type=int, help="bootstrap resamples (default 2000)")
    parser.add_argument("--no-card", action="store_true", help="do not update the model card")
    args = parser.parse_args(argv)
    try:
        paths = EvalPaths.from_json(args.paths) if args.paths else EvalPaths()
        if args.out is not None:
            paths = replace(paths, out_dir=args.out)
        if args.resamples is not None:
            paths = replace(paths, resamples=args.resamples)
        if args.no_card:
            paths = replace(paths, model_card=None)
        evaluation = evaluate(paths, progress=print)
        from .report import write_all

        written = write_all(evaluation, paths)
    except (
        IntegrityError,
        FrozenModelError,
        ModelLoadError,
        MetricsError,
        DatasetError,
        PipelineError,
        OSError,
    ) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    for line in headline(evaluation):
        print(line)
    print(f"{len(written)} files written to {paths.resolve(paths.out_dir)}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
