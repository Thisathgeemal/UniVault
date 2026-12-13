"""model.loader: SHA-256 before joblib.load, version and feature checks, the models/ folder only."""

from __future__ import annotations

import hashlib
import json
import logging
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pytest

from features.registry import FEATURE_NAMES
from model import loader
from model.core import anomaly_scores
from model.loader import ModelLoadError, check_sklearn_version, load_model, resolve_model_dir
from model.train import model_bytes


@pytest.fixture
def params_sha(small_v2_features: Path) -> str:
    return hashlib.sha256((small_v2_features / "transformer-params.json").read_bytes()).hexdigest()


@pytest.fixture
def copy(small_model_dir: Path, tmp_path: Path) -> Path:
    """A writable copy of the small model under <tmp>/models/m."""
    target = tmp_path / "models" / "m"
    shutil.copytree(small_model_dir, target)
    return target


def load(folder: Path, params_sha: str, **kwargs: Any) -> loader.LoadedModel:
    return load_model(
        folder,
        feature_names=kwargs.pop("feature_names", FEATURE_NAMES),
        transformer_params_sha256=kwargs.pop("transformer_params_sha256", params_sha),
        root=kwargs.pop("root", folder.parent),
        **kwargs,
    )


def edit_manifest(folder: Path, change: Callable[[dict[str, Any]], None]) -> None:
    path = folder / "model-manifest.json"
    manifest = json.loads(path.read_text(encoding="utf-8"))
    change(manifest)
    path.write_text(json.dumps(manifest), encoding="utf-8")


def test_save_then_load_gives_identical_predictions(
    small_model_dir: Path, params_sha: str, tmp_path: Path
) -> None:
    model = load(small_model_dir, params_sha)
    assert model.model_version == "iforest-v1"
    assert 0 < model.threshold < 1
    rows = np.random.default_rng(3).normal(0.5, 1.0, (50, len(FEATURE_NAMES)))
    before = anomaly_scores(model.estimator, rows)
    # save the loaded estimator as training does and load that again: identical predictions (the
    # bytes of a re-saved UNPICKLED object differ; two trainings give identical bytes:
    # test_training_is_deterministic)
    path = tmp_path / "again.joblib"
    path.write_bytes(model_bytes(model.estimator, compress=3))
    again = joblib.load(path)
    np.testing.assert_array_equal(anomaly_scores(again, rows), before)
    np.testing.assert_array_equal(again.score_samples(rows), model.estimator.score_samples(rows))


def test_a_tampered_model_file_is_refused_before_it_is_unpickled(
    copy: Path, params_sha: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[Any] = []
    monkeypatch.setattr(joblib, "load", lambda *a, **k: calls.append(a))
    blob = bytearray((copy / "model.joblib").read_bytes())
    blob[-10] ^= 0xFF
    (copy / "model.joblib").write_bytes(bytes(blob))
    with pytest.raises(ModelLoadError, match="SHA-256 does not match"):
        load(copy, params_sha)
    assert calls == []  # joblib.load was never reached


def test_a_replaced_model_with_a_matching_manifest_hash_must_still_be_an_isolation_forest(
    copy: Path, params_sha: str
) -> None:
    joblib.dump({"not": "a model"}, copy / "model.joblib")
    digest = hashlib.sha256((copy / "model.joblib").read_bytes()).hexdigest()
    edit_manifest(copy, lambda m: m.update(model_sha256=digest))
    with pytest.raises(ModelLoadError, match="not an IsolationForest"):
        load(copy, params_sha)


def test_an_unloadable_file_with_a_matching_hash_is_refused(copy: Path, params_sha: str) -> None:
    (copy / "model.joblib").write_bytes(b"not a pickle")
    digest = hashlib.sha256(b"not a pickle").hexdigest()
    edit_manifest(copy, lambda m: m.update(model_sha256=digest))
    with pytest.raises(ModelLoadError, match="cannot be loaded"):
        load(copy, params_sha)


def test_a_model_with_another_feature_count_is_refused(copy: Path, params_sha: str) -> None:
    from sklearn.ensemble import IsolationForest

    joblib.dump(
        IsolationForest(n_estimators=2, random_state=0).fit(np.zeros((4, 3))), copy / "model.joblib"
    )
    digest = hashlib.sha256((copy / "model.joblib").read_bytes()).hexdigest()
    edit_manifest(copy, lambda m: m.update(model_sha256=digest))
    with pytest.raises(ModelLoadError, match="number of features"):
        load(copy, params_sha)


def test_wrong_feature_names_are_refused(copy: Path, params_sha: str) -> None:
    swapped = list(FEATURE_NAMES)
    swapped[0], swapped[1] = swapped[1], swapped[0]
    with pytest.raises(ModelLoadError, match="feature_names"):
        load(copy, params_sha, feature_names=swapped)
    edit_manifest(copy, lambda m: m.update(feature_names=swapped))
    with pytest.raises(ModelLoadError, match="feature_names"):
        load(copy, params_sha)


def test_other_transformer_params_are_refused(copy: Path) -> None:
    with pytest.raises(ModelLoadError, match="transformer params"):
        load(copy, "0" * 64)


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (lambda m: m.pop("threshold"), "missing threshold"),
        (lambda m: m.update(threshold=1.0), "between 0 and 1"),
        (lambda m: m.update(threshold="0.5"), "must be a number"),
        (lambda m: m.update(model_version=""), "model_version"),
        (lambda m: m.update(model_file="../evil.joblib"), "model_file"),
        (lambda m: m.update(feature_set_version="2"), "feature set version"),
        (lambda m: m["reason_stats"].pop("hour_sin"), "reason_stats must name"),
        (lambda m: m["reason_stats"]["hour_sin"].update(scale=0), "scales must be positive"),
        (lambda m: m["reason_stats"]["hour_sin"].update(median="x"), "finite numbers"),
        (lambda m: m.update(versions={}), "versions.sklearn"),
        (lambda m: m["versions"].update(sklearn="2.0.0"), "another major version"),
        (lambda m: m["versions"].update(sklearn="one"), "not a version"),
    ],
)
def test_bad_manifests_are_refused(
    copy: Path, params_sha: str, change: Callable[[dict[str, Any]], None], message: str
) -> None:
    edit_manifest(copy, change)
    with pytest.raises(ModelLoadError, match=message):
        load(copy, params_sha)


@pytest.mark.parametrize("content", [b"", b"[1, 2]", b"{not json"])
def test_a_missing_or_broken_manifest_is_refused(
    copy: Path, params_sha: str, content: bytes
) -> None:
    (copy / "model-manifest.json").write_bytes(content)
    with pytest.raises(ModelLoadError, match="model-manifest.json"):
        load(copy, params_sha)


def test_a_missing_model_file_is_refused(copy: Path, params_sha: str) -> None:
    (copy / "model.joblib").unlink()
    with pytest.raises(ModelLoadError, match="missing or unreadable"):
        load(copy, params_sha)


def test_only_folders_inside_the_models_root_are_loaded(
    copy: Path, params_sha: str, tmp_path: Path
) -> None:
    with pytest.raises(ModelLoadError, match="inside ai-service/models"):
        load(copy, params_sha, root=tmp_path / "elsewhere")
    with pytest.raises(ModelLoadError, match="inside ai-service/models"):
        resolve_model_dir(Path("../../somewhere"))
    assert resolve_model_dir(Path("models/iforest-v1")) == loader.MODELS_DIR / "iforest-v1"


def test_the_sklearn_version_rule() -> None:
    assert check_sklearn_version("1.10.0", "1.10.3") is None
    assert "minor differs" in (check_sklearn_version("1.9.1", "1.10.0") or "")
    with pytest.raises(ModelLoadError, match="major"):
        check_sklearn_version("1.10.0", "2.0.0")


def test_a_minor_version_difference_loads_with_a_warning(
    small_model_dir: Path, params_sha: str, logs: pytest.LogCaptureFixture
) -> None:
    import sklearn

    major = sklearn.__version__.split(".")[0]
    model = load(small_model_dir, params_sha, installed_sklearn=f"{major}.999.0")
    assert model.model_version == "iforest-v1"
    warnings = [r for r in logs.records if r.levelno == logging.WARNING]
    assert any("scikit-learn version differs" in r.getMessage() for r in warnings)
