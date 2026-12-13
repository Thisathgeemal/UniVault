"""model.train and model.data: the test-split guard, grid selection, determinism, the outputs."""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from sklearn.ensemble import IsolationForest

from conftest import small_model_config, write_config
from model import data as model_data
from model.core import anomaly_scores
from model.data import TrainingDataError, guard_path, load_inputs, read_labels, read_matrix
from model.metrics import choose_threshold, confusion_at, sweep
from model.train import (
    GridPoint,
    GridResult,
    TrainConfigError,
    evaluate_grid,
    load_config,
    main,
    select_best,
    train,
)

MODEL_DIR = Path(__file__).resolve().parents[1] / "model"


# --- the test split is never read ----------------------------------------------------------------


@pytest.mark.parametrize(
    "name",
    ["X_test.csv", "y_test.csv", "test.csv", "TEST.CSV", "x_test.csv", "old_X_test_copy.csv"],
)
def test_the_guard_refuses_every_test_split_file(tmp_path: Path, name: str) -> None:
    path = tmp_path / name
    path.write_text("a\n1\n", encoding="utf-8")
    with pytest.raises(TrainingDataError, match="TEST split"):
        guard_path(path)
    with pytest.raises(TrainingDataError, match="TEST split"):
        read_matrix(path)
    with pytest.raises(TrainingDataError, match="TEST split"):
        read_labels(path)
    with pytest.raises(TrainingDataError, match="TEST split"):
        model_data.sha256_of(path)


@pytest.mark.parametrize("name", ["X_train.csv", "X_validation.csv", "y_validation.csv", "x.csv"])
def test_the_guard_lets_the_other_files_through(tmp_path: Path, name: str) -> None:
    assert guard_path(tmp_path / name) == tmp_path / name


def test_a_config_pointing_at_the_test_split_is_refused(tmp_path: Path) -> None:
    data = small_model_config(tmp_path, tmp_path, tmp_path / "out")
    data["inputs"]["features_dir"] = str(tmp_path / "X_test")
    with pytest.raises(TrainingDataError, match="TEST split"):
        load_config(write_config(tmp_path, data))


def test_training_opens_no_test_split_file(
    small_v2_features: Path, small_v2_dataset: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Every file opened during a whole training run is recorded: none is a test file."""
    opened: list[str] = []
    for method in ("open", "read_bytes", "read_text"):
        original = getattr(Path, method)

        def spy(self: Path, *args: Any, _original: Any = original, **kwargs: Any) -> Any:
            opened.append(self.name)
            return _original(self, *args, **kwargs)

        monkeypatch.setattr(Path, method, spy)
    data = small_model_config(small_v2_features, small_v2_dataset, tmp_path / "out")
    train(load_config(write_config(tmp_path, data)))
    assert "X_validation.csv" in opened and "validation.csv" in opened
    assert not [n for n in opened if re.search(r"(?i)x_test|y_test|^test\.csv$", n)]


def test_no_model_module_names_a_test_file_except_the_guard() -> None:
    for path in MODEL_DIR.glob("*.py"):
        text = path.read_text(encoding="utf-8")
        hits = re.findall(r"[Xy]_test|\btest\.csv", text)
        if path.name == "data.py":
            continue  # the guard's own markers and docstring
        assert not hits, path.name


# --- inputs ---------------------------------------------------------------------------------------


def test_inputs_are_checked_against_the_features_manifest(
    small_v2_features: Path, small_v2_dataset: Path, tmp_path: Path
) -> None:
    import shutil

    features = tmp_path / "features"
    shutil.copytree(small_v2_features, features)
    inputs = load_inputs(features, small_v2_dataset)
    assert inputs.train.shape[1] == inputs.validation.shape[1] == 24
    assert len(inputs.labels) == len(inputs.validation) == len(inputs.types)
    path = features / "X_validation.csv"
    path.write_bytes(path.read_bytes() + b"\n")
    with pytest.raises(TrainingDataError, match="X_validation.csv does not match"):
        load_inputs(features, small_v2_dataset)


def test_train_must_be_normal_only(small_v2_features: Path, tmp_path: Path) -> None:
    import shutil

    features = tmp_path / "features"
    shutil.copytree(small_v2_features, features)
    manifest = json.loads((features / "manifest.json").read_text(encoding="utf-8"))
    manifest["rows_by_scenario"]["train"]["burst_sessions"] = 3
    (features / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(TrainingDataError, match="normal rows only"):
        load_inputs(features, tmp_path)


def test_a_matrix_with_another_header_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "X_train.csv"
    path.write_text("a,b\n1,2\n", encoding="utf-8")
    with pytest.raises(TrainingDataError, match="header"):
        read_matrix(path)


def test_bad_labels_are_refused(tmp_path: Path) -> None:
    path = tmp_path / "y_validation.csv"
    path.write_text("is_anomaly,anomaly_type\nmaybe,\n", encoding="utf-8")
    with pytest.raises(TrainingDataError, match="true / false"):
        read_labels(path)


# --- grid selection on a tiny synthetic matrix ---------------------------------------------------


def tiny_data() -> tuple[np.ndarray, np.ndarray, np.ndarray, list[str | None]]:
    rng = np.random.default_rng(0)
    train_rows = rng.normal(0, 1, (300, 3))
    normal = rng.normal(0, 1, (200, 3))
    anomalies = rng.normal(0, 1, (20, 3)) + 8.0  # far from the normal cloud on every axis
    validation = np.vstack([normal, anomalies])
    labels = np.r_[np.zeros(200, bool), np.ones(20, bool)]
    types: list[str | None] = [None] * 200 + ["far"] * 20
    return train_rows, validation, labels, types


def test_the_grid_finds_the_obvious_anomalies_and_contamination_changes_no_score() -> None:
    train_rows, validation, labels, types = tiny_data()
    points = (GridPoint(20, 64, 1.0, "auto"), GridPoint(20, 64, 1.0, 0.01))
    results = evaluate_grid(
        points, train_rows, validation, labels, types, random_state=1, fpr_target=0.05
    )
    assert results[0].metrics == results[1].metrics  # contamination: offset_ only
    assert results[0].metrics["pr_auc"] > 0.95
    assert results[0].metrics["per_scenario"]["far"]["recall"] > 0.9


def fake(point: GridPoint, pr_auc: float) -> GridResult:
    return GridResult(point, {"pr_auc": pr_auc, "roc_auc": 0.5})


def test_select_best_takes_the_best_metric_and_breaks_ties_with_the_smaller_model() -> None:
    big = GridPoint(300, 512, 1.0, "auto")
    small = GridPoint(100, 128, 0.6, "auto")
    medium = GridPoint(100, 256, 0.6, "auto")
    assert select_best([fake(big, 0.90), fake(small, 0.80)], "pr_auc", 0.001).point == big
    # within the tolerance: a tie, the smaller model wins
    tied = [fake(big, 0.9005), fake(medium, 0.9000), fake(small, 0.8999)]
    assert select_best(tied, "pr_auc", 0.001).point == small
    assert select_best(tied, "pr_auc", 0.0).point == big
    # exact tie on size: contamination "auto" first
    auto, fraction = GridPoint(100, 128, 0.6, "auto"), GridPoint(100, 128, 0.6, 0.01)
    assert select_best([fake(fraction, 0.8), fake(auto, 0.8)], "pr_auc", 0.0).point == auto
    with pytest.raises(TrainConfigError):
        select_best([], "pr_auc", 0.0)


def test_max_samples_above_the_train_rows_is_an_error() -> None:
    train_rows, validation, labels, types = tiny_data()
    with pytest.raises(TrainingDataError, match="max_samples"):
        evaluate_grid(
            (GridPoint(5, 1000, 1.0, "auto"),),
            train_rows,
            validation,
            labels,
            types,
            random_state=1,
            fpr_target=0.05,
        )


def test_scores_are_in_0_1_with_4_decimals() -> None:
    train_rows, validation, _, _ = tiny_data()
    model = IsolationForest(n_estimators=10, random_state=0).fit(train_rows)
    scores = anomaly_scores(model, np.vstack([validation, np.full((1, 3), 1e9)]))
    assert scores.min() >= 0.0 and scores.max() <= 1.0
    np.testing.assert_array_equal(scores, np.round(scores, 4))
    np.testing.assert_allclose(
        scores, np.round(-model.score_samples(np.vstack([validation, np.full((1, 3), 1e9)])), 4)
    )


# --- the config ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (lambda d: d.pop("grid"), "missing section"),
        (lambda d: d.update(random_state="x"), "random_state"),
        (lambda d: d["grid"].update(n_estimators=[]), "n_estimators"),
        (lambda d: d["grid"].update(n_estimators=[0]), "n_estimators"),
        (lambda d: d["grid"].update(max_samples=[1]), "max_samples"),
        (lambda d: d["grid"].update(max_features=[1.5]), "max_features"),
        (lambda d: d["grid"].update(contamination=[0.9]), "contamination"),
        (lambda d: d["selection"].update(metric="f1"), "selection.metric"),
        (lambda d: d["selection"].update(tie_tolerance=-1), "tie_tolerance"),
        (lambda d: d["threshold"].update(fpr_target=0.7), "fpr_target"),
        (lambda d: d["threshold"].update(rule="highest"), "threshold.rule"),
        (lambda d: d["inputs"].update(features_dir=""), "features_dir"),
    ],
)
def test_invalid_configs_are_refused(tmp_path: Path, change: Any, message: str) -> None:
    data = small_model_config(tmp_path, tmp_path, tmp_path / "out")
    change(data)
    with pytest.raises(TrainConfigError, match=message):
        load_config(write_config(tmp_path, data))


def test_a_config_that_is_not_a_mapping_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "c.yaml"
    path.write_text("- 1\n", encoding="utf-8")
    with pytest.raises(TrainConfigError, match="mapping"):
        load_config(path)


def test_the_real_config_has_the_planned_grid() -> None:
    config = load_config(MODEL_DIR / "config" / "iforest-v1.yaml")
    assert len(config.grid) == 54
    assert (config.metric, config.fpr_target, config.model_version) == (
        "pr_auc",
        0.01,
        "iforest-v1",
    )


# --- the training command and its output ---------------------------------------------------------


def test_the_command_writes_a_complete_model_folder(small_model_dir: Path) -> None:
    manifest = json.loads((small_model_dir / "model-manifest.json").read_text(encoding="utf-8"))
    for name in (
        "model.joblib",
        "grid-results.csv",
        "threshold-sweep.csv",
        "training-report.md",
        "model-card.md",
        "charts/threshold-sweep.png",
        "charts/pr-curve.png",
        "charts/roc-curve.png",
        "charts/score-histograms.png",
        "charts/per-scenario-recall.png",
    ):
        assert (small_model_dir / name).is_file(), name
        assert manifest["files"][name] == model_data.sha256_of(small_model_dir / name)
    assert manifest["model_sha256"] == manifest["files"]["model.joblib"]
    assert 0 < manifest["threshold"] < 1
    assert manifest["validation_metrics"]["at_threshold"]["fpr"] <= manifest["fpr_target"]
    assert manifest["hyperparameters"]["bootstrap"] is False
    assert set(manifest["versions"]) == {"python", "sklearn", "numpy", "scipy", "joblib"}
    assert manifest["model_committed"] is True
    assert not (small_model_dir / ".gitignore").exists()
    report = (small_model_dir / "training-report.md").read_text(encoding="utf-8")
    assert "test split was not read" in report and "baseline-0" in report
    card = (small_model_dir / "model-card.md").read_text(encoding="utf-8")
    for section in ("Intended use", "Factors", "Metrics", "Threshold rationale", "Limitations",
                    "Ethical considerations", "Maintenance"):  # fmt: skip
        assert f"## {section}" in card


def test_the_threshold_is_the_rule_on_the_validation_scores(
    small_model_dir: Path, small_v2_features: Path, small_v2_dataset: Path
) -> None:
    from model.loader import load_model

    manifest = json.loads((small_model_dir / "model-manifest.json").read_text(encoding="utf-8"))
    params = (small_v2_features / "transformer-params.json").read_bytes()
    import hashlib

    model = load_model(
        small_model_dir,
        feature_names=manifest["feature_names"],
        transformer_params_sha256=hashlib.sha256(params).hexdigest(),
        root=small_model_dir.parent,
    )
    inputs = load_inputs(small_v2_features, small_v2_dataset)
    scores = anomaly_scores(model.estimator, inputs.validation)
    assert choose_threshold(sweep(scores, inputs.labels), 0.01) == manifest["threshold"]
    at = confusion_at(scores, inputs.labels, manifest["threshold"])
    recorded = manifest["validation_metrics"]["at_threshold"]["recall"]
    assert at["recall"] == pytest.approx(recorded, abs=1e-6)  # the manifest keeps 6 decimals


def test_training_is_deterministic(
    small_v2_features: Path, small_v2_dataset: Path, tmp_path: Path
) -> None:
    data = small_model_config(small_v2_features, small_v2_dataset, tmp_path / "out")
    config = load_config(write_config(tmp_path, data))
    first, second = train(config), train(config)
    np.testing.assert_array_equal(first["scores"], second["scores"])
    # joblib output is deterministic here: the same bytes, the same hash
    assert first["manifest"]["model_sha256"] == second["manifest"]["model_sha256"]
    strip = {"trained_at"}
    a = {k: v for k, v in first["manifest"].items() if k not in strip}
    b = {k: v for k, v in second["manifest"].items() if k not in strip}
    assert a == b
    assert first["files"]["training-report.md"] == second["files"]["training-report.md"]


def test_an_oversized_model_is_git_ignored(
    small_v2_features: Path,
    small_v2_dataset: Path,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    out = tmp_path / "out"
    data = small_model_config(small_v2_features, small_v2_dataset, out)
    data["grid"] = {"n_estimators": [10], "max_samples": [16], "max_features": [1.0],
                    "contamination": ["auto"]}  # fmt: skip
    data["output"]["commit_limit_mb"] = 0.000001
    assert main(["--config", str(write_config(tmp_path, data))]) == 0
    assert "model.joblib" in (out / ".gitignore").read_text(encoding="utf-8")
    assert "git-ignored" in capsys.readouterr().out
    data["output"]["commit_limit_mb"] = 20  # back under the limit: the ignore file goes
    assert main(["--config", str(write_config(tmp_path, data)), "--quiet"]) == 0
    assert not (out / ".gitignore").exists()


def test_the_command_reports_errors_without_a_traceback(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["--config", str(tmp_path / "missing.yaml")]) == 1
    assert "error:" in capsys.readouterr().err
    data = small_model_config(tmp_path / "nothing", tmp_path, tmp_path / "out")
    assert main(["--config", str(write_config(tmp_path, data)), "--out", "X_test"]) == 1
    assert "TEST split" in capsys.readouterr().err


# --- defensive input checks (a features folder whose manifest was rewritten to match) ------------


def rehashed_copy(features: Path, dataset: Path, tmp_path: Path) -> tuple[Path, Path]:
    import shutil

    f, d = tmp_path / "features", tmp_path / "dataset"
    shutil.copytree(features, f)
    shutil.copytree(dataset, d)
    return f, d


def rehash(features: Path, dataset: Path) -> None:
    manifest = json.loads((features / "manifest.json").read_text(encoding="utf-8"))
    for name in manifest["files"]:
        if (features / name).is_file() and "test" not in name:
            manifest["files"][name] = hashlib.sha256((features / name).read_bytes()).hexdigest()
    validation = hashlib.sha256((dataset / "validation.csv").read_bytes()).hexdigest()
    manifest["source_dataset"]["files"]["validation.csv"] = validation
    (features / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")


def drop_last_line(path: Path) -> None:
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    path.write_text("".join(lines[:-1]), encoding="utf-8")


@pytest.mark.parametrize(
    ("damage", "message"),
    [
        ("labels_flipped", "disagree"),
        ("labels_short", "differ in length"),
        ("nan_in_matrix", "not a finite"),
        ("bad_dataset_cell", "validation.csv:"),
        ("other_feature_set", "not feature set v1"),
        ("dataset_not_rehashed", "not the one the features used"),
    ],
)
def test_inconsistent_inputs_are_refused(
    small_v2_features: Path, small_v2_dataset: Path, tmp_path: Path, damage: str, message: str
) -> None:
    features, dataset = rehashed_copy(small_v2_features, small_v2_dataset, tmp_path)
    labels = features / "y_validation.csv"
    if damage == "labels_flipped":  # the first row's is_anomaly turned around
        rows = labels.read_text(encoding="utf-8").split("\n")
        label, rest = rows[1].split(",", 1)
        rows[1] = ("false" if label == "true" else "true") + "," + rest
        labels.write_text("\n".join(rows), encoding="utf-8")
    elif damage == "labels_short":
        drop_last_line(labels)
    elif damage == "nan_in_matrix":
        path = features / "X_validation.csv"
        lines = path.read_text(encoding="utf-8").split("\n")
        cells = lines[1].split(",")
        cells[0] = "nan"
        lines[1] = ",".join(cells)
        path.write_text("\n".join(lines), encoding="utf-8")
    elif damage == "bad_dataset_cell":
        path = dataset / "validation.csv"
        lines = path.read_text(encoding="utf-8").split("\n")
        lines[1] = lines[1].replace("true", "maybe", 1).replace("false", "maybe", 1)
        path.write_text("\n".join(lines), encoding="utf-8")
    if damage != "dataset_not_rehashed":
        rehash(features, dataset)
    else:
        (dataset / "validation.csv").write_bytes((dataset / "validation.csv").read_bytes() + b"\n")
    if damage == "other_feature_set":
        manifest = json.loads((features / "manifest.json").read_text(encoding="utf-8"))
        manifest["feature_set_version"] = "2"
        (features / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(TrainingDataError, match=message):
        load_inputs(features, dataset)


def test_a_json_file_that_is_not_an_object_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "manifest.json"
    path.write_text("[1]", encoding="utf-8")
    with pytest.raises(TrainingDataError, match="not a JSON object"):
        model_data.read_json(path)


def test_a_threshold_outside_0_1_stops_training(
    small_v2_features: Path, small_v2_dataset: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from model import train as train_module
    from model.metrics import MetricsError

    data = small_model_config(small_v2_features, small_v2_dataset, tmp_path / "out")
    config = load_config(write_config(tmp_path, data))
    monkeypatch.setattr(train_module, "choose_threshold", lambda s, target: 1.0)
    with pytest.raises(MetricsError, match="strictly between 0 and 1"):
        train(config)


def test_rounding_for_the_json_files() -> None:
    from model.train import _round

    assert _round({"a": [0.12345678, (1, 2.0000001)], "b": "x"}) == {
        "a": [0.123457, [1, 2.0]],
        "b": "x",
    }
