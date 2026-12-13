"""The evaluation end to end on the small fixture: integrity, the frozen model, outputs, the CLI."""

from __future__ import annotations

import json
import re
import shutil
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from evaluation import report as report_module
from evaluation.data import (
    REPO_DIR,
    EvalPaths,
    FrozenModel,
    FrozenModelError,
    IntegrityError,
    assert_unchanged,
    fingerprint,
    load_frozen,
    load_test,
    verify_features,
    verify_stress,
)
from evaluation.report import EVAL_END, EVAL_START, FIGURES, update_model_card, write_all
from evaluation.run import evaluate, main, results_json
from pipeline.common import SERVICE_DIR, load_config
from pipeline.stress import org_profiles

EVAL_DIR = SERVICE_DIR / "evaluation"
TABLES = (
    "tab-ai-01-headline-metrics",
    "tab-ai-02-per-scenario",
    "tab-ai-03-episode-level",
    "tab-ai-04-baseline-vs-iforest",
    "tab-ai-05-threshold-sensitivity",
    "tab-ai-06-top-false-positives",
    "tab-ai-07-top-false-negatives",
    "tab-ai-08-stress-results",
)


def _paths(path: Path, **changes: Any) -> EvalPaths:
    return replace(EvalPaths.from_json(path), **changes)


@pytest.fixture(scope="module")
def small_evaluation(small_eval_paths: Path) -> Any:
    return evaluate(_paths(small_eval_paths))


# --- integrity ------------------------------------------------------------------------------------


def _copy_features(src: Path, tmp_path: Path) -> Path:
    out = tmp_path / "features"
    shutil.copytree(src, out)
    return out


def test_integrity_passes_and_returns_the_verified_hashes(
    small_v2_features: Path, small_v2_dataset: Path
) -> None:
    hashes = verify_features(small_v2_features, small_v2_dataset)
    manifest = json.loads((small_v2_features / "manifest.json").read_text(encoding="utf-8"))
    assert hashes["X_test.csv"] == manifest["files"]["X_test.csv"]
    assert hashes["y_test.csv"] == manifest["files"]["y_test.csv"]
    assert {"dataset_test.csv", "features_manifest", "dataset_manifest"} <= set(hashes)


@pytest.mark.parametrize("name", ["X_test.csv", "y_test.csv", "transformer-params.json"])
def test_integrity_fails_on_a_changed_file(
    small_v2_features: Path, small_v2_dataset: Path, tmp_path: Path, name: str
) -> None:
    features = _copy_features(small_v2_features, tmp_path)
    path = features / name
    path.write_bytes(path.read_bytes() + b"\n")
    with pytest.raises(IntegrityError, match=re.escape(name)):
        verify_features(features, small_v2_dataset)


def test_integrity_fails_on_a_changed_dataset_test_split(
    small_v2_features: Path, small_v2_dataset: Path, tmp_path: Path
) -> None:
    dataset = tmp_path / "dataset"
    shutil.copytree(small_v2_dataset, dataset)
    (dataset / "test.csv").write_bytes((dataset / "test.csv").read_bytes()[:-10])
    with pytest.raises(IntegrityError, match="test.csv"):
        verify_features(small_v2_features, dataset)
    manifest = json.loads((dataset / "manifest.json").read_text(encoding="utf-8"))
    shutil.copy(small_v2_dataset / "test.csv", dataset / "test.csv")
    manifest["files"]["test.csv"] = "0" * 64
    (dataset / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(IntegrityError, match="dataset manifest"):
        verify_features(small_v2_features, dataset)


def test_integrity_fails_on_missing_or_broken_manifests(
    small_v2_features: Path, small_v2_dataset: Path, tmp_path: Path
) -> None:
    features = _copy_features(small_v2_features, tmp_path)
    (features / "X_test.csv").unlink()
    with pytest.raises(IntegrityError, match="missing"):
        verify_features(features, small_v2_dataset)
    (features / "manifest.json").write_text("[1]", encoding="utf-8")
    with pytest.raises(IntegrityError, match="not a JSON object"):
        verify_features(features, small_v2_dataset)
    (features / "manifest.json").write_text("{", encoding="utf-8")
    with pytest.raises(IntegrityError, match="not JSON"):
        verify_features(features, small_v2_dataset)


def test_stress_integrity(small_stress_dir: Path, small_v2_features: Path, tmp_path: Path) -> None:
    import hashlib

    params = hashlib.sha256(
        (small_v2_features / "transformer-params.json").read_bytes()
    ).hexdigest()
    assert "stress_X_stress.csv" in verify_stress(small_stress_dir, params)
    with pytest.raises(IntegrityError, match="transformer params"):
        verify_stress(small_stress_dir, "0" * 64)
    copy = tmp_path / "stress-copy"
    shutil.copytree(small_stress_dir, copy)
    (copy / "y_stress.csv").write_text("changed", encoding="utf-8")
    with pytest.raises(IntegrityError, match="y_stress.csv"):
        verify_stress(copy, params)


# --- the frozen model: no refit, no threshold change ----------------------------------------------


def test_the_frozen_model_scores_but_cannot_change(small_eval_paths: Path) -> None:
    model = load_frozen(_paths(small_eval_paths))
    assert isinstance(model, FrozenModel)
    assert not hasattr(model, "fit") and not hasattr(model, "estimator")
    with pytest.raises(FrozenModelError):
        model.threshold = 0.1  # type: ignore[misc]
    with pytest.raises(FrozenModelError):
        model._loaded = None  # type: ignore[assignment]
    manifest = model.manifest
    assert model.threshold == manifest["threshold"] and model.sha256 == manifest["model_sha256"]
    manifest["threshold"] = 0.0  # a copy: the model's own threshold is unaffected
    assert model.threshold != 0.0
    assert set(model.reason_stats) and model.model_version


def test_assert_unchanged_catches_a_changed_threshold_or_model(
    small_model_dir: Path, tmp_path: Path, small_eval_paths: Path
) -> None:
    model = load_frozen(_paths(small_eval_paths))
    before = fingerprint(small_model_dir)
    assert_unchanged(before, small_model_dir, model)
    folder = tmp_path / "models" / "copy"
    shutil.copytree(small_model_dir, folder)
    manifest = json.loads((folder / "model-manifest.json").read_text(encoding="utf-8"))
    manifest["threshold"] = 0.5
    (folder / "model-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(FrozenModelError, match="changed"):
        assert_unchanged(before, folder, model)
    with pytest.raises(FrozenModelError):
        assert_unchanged({**before, "model_sha256": "x"}, small_model_dir, model)


def test_evaluation_never_refits(monkeypatch: pytest.MonkeyPatch, small_eval_paths: Path) -> None:
    """A whole evaluation with every fit method replaced by a failure: none is called."""
    from sklearn.ensemble import IsolationForest

    def refuse(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("the evaluation refitted the model")

    for name in ("fit", "fit_predict"):
        monkeypatch.setattr(IsolationForest, name, refuse)
    paths = _paths(small_eval_paths, resamples=5)
    manifest = json.loads((paths.model_dir / "model-manifest.json").read_text(encoding="utf-8"))
    result = evaluate(paths)
    assert result.results["threshold"] == manifest["threshold"]
    assert result.results["test"]["iforest"]["threshold"] == manifest["threshold"]
    assert result.metadata["model_sha256"] == manifest["model_sha256"]


def test_no_evaluation_module_fits_or_sets_a_threshold() -> None:
    """Static guard: no fit / estimator construction anywhere; the training threshold rule only in
    breakdowns (the descriptive, validation-derived sensitivity table)."""
    for path in EVAL_DIR.glob("*.py"):
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"\.fit\(|\.fit_predict\(|IsolationForest\(|set_params\(", text), path
        sets_threshold = re.search(r"threshold\s*=\s*choose_threshold", text)
        assert not sets_threshold or path.name == "breakdowns.py"
        if path.name != "breakdowns.py":
            assert "choose_threshold" not in text, path.name


def test_a_tampered_validation_score_hash_stops_the_run(
    small_eval_paths: Path, small_model_dir: Path, tmp_path: Path
) -> None:
    folder = tmp_path / "models" / "m"
    shutil.copytree(small_model_dir, folder)
    manifest = json.loads((folder / "model-manifest.json").read_text(encoding="utf-8"))
    manifest["validation_scores_sha256"] = "0" * 64
    (folder / "model-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    paths = _paths(small_eval_paths, model_dir=folder, models_root=folder.parent)
    with pytest.raises(IntegrityError, match="validation scores"):
        evaluate(paths)


# --- results --------------------------------------------------------------------------------------


def test_results_are_complete_and_consistent(small_evaluation: Any) -> None:
    r = small_evaluation.results
    t = r["test"]
    assert t["rows"] == t["normal"] + t["anomalies"]
    m = t["iforest"]
    assert m["tp"] + m["fn"] == t["anomalies"] and m["fp"] + m["tn"] == t["normal"]
    assert m["fpr_ci"]["ci_low"] <= m["fpr"] <= m["fpr_ci"]["ci_high"]
    assert {"top_false_positives", "fp_patterns", "fn_reasons"} <= set(t["errors"])
    assert t["threshold_sensitivity"][1]["fpr_target"] == 0.01
    assert t["episode_summary"][-1]["group"] == "all"
    assert {g["group"] for g in t["per_source"]["iforest"]} == {"real", "synthetic"}
    assert "per_intensity" in r["stress"] and r["stress"]["fpr_by_day_type"]
    assert r["bootstrap"]["resamples"] == 40
    assert set(t["bootstrap"]) >= {"iforest_pr_auc", "baseline_pr_auc", "delta_pr_auc"}
    assert small_evaluation.metadata["evaluated_at"].endswith("+05:30")
    assert small_evaluation.metadata["versions"]["scikit-learn"]


def test_two_runs_give_identical_numbers(small_eval_paths: Path, small_evaluation: Any) -> None:
    again = evaluate(_paths(small_eval_paths))
    assert results_json(again) == results_json(small_evaluation)


def test_without_a_stress_set(small_eval_paths: Path) -> None:
    result = evaluate(_paths(small_eval_paths, stress_dir=None, resamples=5))
    assert "stress" not in result.results and result.stress is None


def test_org_profiles_follow_the_pseudonym_order(small_eval_paths: Path) -> None:
    paths = _paths(small_eval_paths)
    test = load_test(paths)
    config = load_config(paths.dataset_config)
    profiles = org_profiles(config, real_orgs=1)
    # syn-bank-01 sorts first
    assert list(profiles)[0] == "org_002" and profiles["org_002"] == "bank"
    assert len(profiles) == sum(config["organisations"].values())
    assert "unknown" not in set(test.org_profile)
    # a recruiter only runs employment verifications: the mapping must agree with the templates
    for profile, template in zip(test.org_profile, test.rows["template_id"], strict=True):
        if profile == "recruiter":
            assert template == "employment-verification"
        if profile == "retailer":
            assert template in ("age-verification", "kyc-verification")


def test_the_real_dataset_org_profiles_match_the_templates() -> None:
    """dataset v2 itself (committed): its synthetic org pseudonyms map to the right profiles."""
    test = load_test(EvalPaths())
    assert "unknown" not in set(test.org_profile)
    for profile, template in zip(test.org_profile, test.rows["template_id"], strict=True):
        if profile == "recruiter":
            assert template == "employment-verification"


# --- outputs --------------------------------------------------------------------------------------


def test_the_report_writes_every_expected_file(small_evaluation: Any, tmp_path: Path) -> None:
    card = tmp_path / "model-card.md"
    card.write_text("# Model card\n\n## Limitations\n\n- text\n", encoding="utf-8")
    paths = replace(EvalPaths(), out_dir=tmp_path / "out", model_card=card)
    written = {p.name for p in write_all(small_evaluation, paths)}
    expected = {f"{t}.{ext}" for t in TABLES for ext in ("csv", "md")}
    expected |= {f"{name}.{ext}" for name, _, _ in FIGURES for ext in ("png", "svg")}
    expected |= {"evaluation-report.md", "results.json", "run-metadata.json"}
    assert written == expected
    png = (tmp_path / "out" / "fig-ai-04-pr-curve.png").read_bytes()
    assert png.startswith(b"\x89PNG")
    report = (tmp_path / "out" / "evaluation-report.md").read_text(encoding="utf-8")
    for section in ("## 1. Purpose", "## 2. Data and integrity", "## 10. Limitations",
                    "## 11. Conclusion", "Draft results paragraph", "MPR"):  # fmt: skip
        assert section in report
    text = card.read_text(encoding="utf-8")
    assert text.count(EVAL_START) == 1 and text.count(EVAL_END) == 1
    # a second write replaces the section (idempotent) and keeps the rest
    write_all(small_evaluation, paths)
    again = card.read_text(encoding="utf-8")
    assert again == text and "## Limitations" in again


def test_outputs_are_deterministic(small_evaluation: Any, tmp_path: Path) -> None:
    a, b = tmp_path / "a", tmp_path / "b"
    write_all(small_evaluation, replace(EvalPaths(), out_dir=a, model_card=None))
    write_all(small_evaluation, replace(EvalPaths(), out_dir=b, model_card=None))
    for path in a.iterdir():
        if path.name != "run-metadata.json":
            assert path.read_bytes() == (b / path.name).read_bytes(), path.name


def test_update_model_card_keeps_text_after_the_section(tmp_path: Path) -> None:
    card = tmp_path / "card.md"
    card.write_text(f"head\n{EVAL_START}\nold\n{EVAL_END}\ntail\n", encoding="utf-8")
    update_model_card(card, f"{EVAL_START}\nnew\n{EVAL_END}\n")
    assert card.read_text(encoding="utf-8") == f"head\n{EVAL_START}\nnew\n{EVAL_END}\n\ntail\n"
    card.write_text(f"head\n{EVAL_START}\nold\n{EVAL_END}\n", encoding="utf-8")
    update_model_card(card, f"{EVAL_START}\nnew\n{EVAL_END}\n")
    assert card.read_text(encoding="utf-8") == f"head\n{EVAL_START}\nnew\n{EVAL_END}\n"


def test_report_text_helpers() -> None:
    assert report_module.ci_text({"p": None}) == "n/a (n = 0)"
    assert report_module.boot_text(None, None) == "n/a"
    assert report_module.boot_text(0.5, {"ci_low": None}) == "0.5000"
    assert report_module.f4(None) == "n/a"
    mc = {"a_only_correct": 3, "b_only_correct": 3, "p_value": 1.0}
    assert "equally" in report_module._mcnemar_short(mc)
    assert "neither" in report_module._mcnemar_text(mc)
    assert "iforest-v1 is correct more often" in report_module._mcnemar_text(
        {"a_only_correct": 30, "b_only_correct": 3, "p_value": 0.001}
    )
    assert "not significant" in report_module._mcnemar_text(
        {"a_only_correct": 4, "b_only_correct": 3, "p_value": 1.0}
    )


def test_paths_from_json(tmp_path: Path) -> None:
    path = tmp_path / "p.json"
    path.write_text(json.dumps({"resamples": "7", "stress_dir": None}), encoding="utf-8")
    paths = EvalPaths.from_json(path)
    assert paths.resamples == 7 and paths.stress_dir is None
    assert paths.resolve(Path("x")) == (SERVICE_DIR / "x").resolve()
    path.write_text(json.dumps({"nope": 1}), encoding="utf-8")
    with pytest.raises(IntegrityError, match="unknown keys"):
        EvalPaths.from_json(path)
    assert SERVICE_DIR.parent == REPO_DIR


# --- the command ----------------------------------------------------------------------------------


def test_the_command_writes_the_outputs(
    small_eval_paths: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "cli"
    assert (
        main(["--paths", str(small_eval_paths), "--out", str(out), "--resamples", "5", "--no-card"])
        == 0
    )
    printed = capsys.readouterr().out
    assert "FPR" in printed and "STRESS" in printed and "files written" in printed
    assert (out / "evaluation-report.md").is_file()
    results = json.loads((out / "results.json").read_text(encoding="utf-8"))
    assert results["bootstrap"]["resamples"] == 5


def test_the_command_stops_on_a_failed_integrity_check(
    small_eval_paths: Path,
    small_v2_features: Path,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    features = _copy_features(small_v2_features, tmp_path)
    (features / "y_test.csv").write_text("tampered", encoding="utf-8")
    data = json.loads(small_eval_paths.read_text(encoding="utf-8"))
    data["features_dir"] = str(features)
    data["out_dir"] = str(tmp_path / "never")
    path = tmp_path / "paths.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    assert main(["--paths", str(path)]) == 1
    assert "y_test.csv does not match" in capsys.readouterr().err
    assert not (tmp_path / "never").exists()
