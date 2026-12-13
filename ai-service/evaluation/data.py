"""Inputs of the one-time test evaluation: integrity first, a frozen model, typed evaluation sets.

Test discipline (docs/ai/evaluation.md §2):

1. Integrity BEFORE reading: X_test.csv, y_test.csv (and the validation files, the transformer
   params) must have the SHA-256 recorded in data/features-v1/manifest.json, and dataset v2's
   test.csv the one the features were built from; the stress set's files the ones in its own
   manifest. Any mismatch raises IntegrityError and nothing is evaluated.
2. The model is loaded ONLY through model.loader.load_model() (SHA-256 before joblib.load) and
   wrapped in FrozenModel: it can score, nothing else. No fit, no refit, no hyperparameter, and the
   threshold is the manifest's (read-only). assert_unchanged() re-checks the model file and the
   threshold after the run.
3. The validation split is read only to recompute the validation scores (their SHA-256 must equal
   the manifest's validation_scores_sha256) for the descriptive threshold-sensitivity table.
"""

from __future__ import annotations

import csv
import hashlib
import json
from collections.abc import Sequence
from dataclasses import dataclass, field, fields
from datetime import datetime
from pathlib import Path
from typing import Any, Final

import numpy as np

from features.data import read_split
from features.registry import FEATURE_NAMES
from model.core import SCORE_DECIMALS, anomaly_scores
from model.loader import MANIFEST_FILE, MODEL_FILE, LoadedModel, load_model
from pipeline.common import SERVICE_DIR, load_config
from pipeline.stress import org_profiles

from .metrics import BoolArray, FloatArray

REPO_DIR: Final = SERVICE_DIR.parent


class IntegrityError(ValueError):
    """An input that is not the recorded one: the evaluation stops. Names the file, never data."""


class FrozenModelError(RuntimeError):
    """Something tried to change the evaluated model or its threshold."""


def sha256_of(path: Path) -> str:
    if not path.is_file():
        raise IntegrityError(f"{path.name}: missing")
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _json(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_bytes())
    except (OSError, ValueError):
        raise IntegrityError(f"{path.name}: missing or not JSON") from None
    if not isinstance(data, dict):
        raise IntegrityError(f"{path.name}: not a JSON object")
    return data


@dataclass(frozen=True)
class EvalPaths:
    """Where everything is (relative paths = to ai-service/). The notebook and the smoke test pass
    their own through a JSON file (from_json)."""

    features_dir: Path = Path("data/features-v1")
    dataset_dir: Path = Path("data/dataset-v2")
    dataset_config: Path = Path("pipeline/config/dataset-v2.yaml")
    model_dir: Path = Path("models/iforest-v1")
    models_root: Path | None = None
    stress_dir: Path | None = Path("data/stress-v1")
    out_dir: Path = Path("../docs/thesis/ai-evaluation")
    model_card: Path | None = Path("models/iforest-v1/model-card.md")
    resamples: int = 2000
    top_n: int = 15

    def resolve(self, path: Path) -> Path:
        return path if path.is_absolute() else (SERVICE_DIR / path).resolve()

    @classmethod
    def from_json(cls, path: Path) -> EvalPaths:
        data = _json(path)
        known = {f.name for f in fields(cls)}
        unknown = set(data) - known
        if unknown:
            raise IntegrityError(f"{path.name}: unknown keys {', '.join(sorted(unknown))}")
        values: dict[str, Any] = {}
        for key, value in data.items():
            if key in ("resamples", "top_n"):
                values[key] = int(value)
            else:
                values[key] = None if value is None else Path(str(value))
        return cls(**values)


# --- integrity ------------------------------------------------------------------------------------

TEST_FILES: Final = ("X_test.csv", "y_test.csv")
VALIDATION_FILES: Final = ("X_validation.csv", "y_validation.csv", "transformer-params.json")
STRESS_FILES: Final = ("dataset.csv", "X_stress.csv", "y_stress.csv", "episodes.csv")


def verify_features(features_dir: Path, dataset_dir: Path) -> dict[str, str]:
    """SHA-256 of the test (and validation) files == the features manifest; dataset test.csv == the
    file the features were built from. Returns the verified hashes; IntegrityError otherwise."""
    manifest_path = features_dir / "manifest.json"
    manifest = _json(manifest_path)
    recorded: dict[str, str] = manifest.get("files", {})
    hashes: dict[str, str] = {}
    for name in (*TEST_FILES, *VALIDATION_FILES):
        actual = sha256_of(features_dir / name)
        if actual != recorded.get(name):
            raise IntegrityError(
                f"{name} does not match the features manifest (evaluation stopped)"
            )
        hashes[name] = actual
    test_csv = sha256_of(dataset_dir / "test.csv")
    if test_csv != manifest.get("source_dataset", {}).get("files", {}).get("test.csv"):
        raise IntegrityError("dataset test.csv is not the file the features were built from")
    dataset_manifest = _json(dataset_dir / "manifest.json")
    if test_csv != dataset_manifest.get("files", {}).get("test.csv"):
        raise IntegrityError("dataset test.csv does not match the dataset manifest")
    hashes["dataset_test.csv"] = test_csv
    hashes["features_manifest"] = sha256_of(manifest_path)
    hashes["dataset_manifest"] = sha256_of(dataset_dir / "manifest.json")
    return hashes


def verify_stress(stress_dir: Path, transformer_params_sha256: str) -> dict[str, str]:
    """The stress files == its manifest, built with the model's transformer params."""
    manifest_path = stress_dir / "manifest.json"
    manifest = _json(manifest_path)
    if manifest.get("transformer_params_sha256") != transformer_params_sha256:
        raise IntegrityError("the stress set was not built with the model's transformer params")
    recorded: dict[str, str] = manifest.get("files", {})
    hashes: dict[str, str] = {}
    for name in STRESS_FILES:
        actual = sha256_of(stress_dir / name)
        if actual != recorded.get(name):
            raise IntegrityError(f"stress {name} does not match its manifest (evaluation stopped)")
        hashes[f"stress_{name}"] = actual
    hashes["stress_manifest"] = sha256_of(manifest_path)
    return hashes


# --- the frozen model -----------------------------------------------------------------------------


class FrozenModel:
    """A verified model that can only score. No fit, no threshold setter (FrozenModelError)."""

    __slots__ = ("_loaded", "_sealed")
    _loaded: LoadedModel
    _sealed: bool

    def __init__(self, loaded: LoadedModel) -> None:
        object.__setattr__(self, "_loaded", loaded)
        object.__setattr__(self, "_sealed", True)

    def __setattr__(self, name: str, value: Any) -> None:
        raise FrozenModelError(f"the evaluated model is frozen ({name} cannot be set)")

    @property
    def threshold(self) -> float:
        return self._loaded.threshold

    @property
    def sha256(self) -> str:
        return self._loaded.sha256

    @property
    def manifest(self) -> dict[str, Any]:
        return dict(self._loaded.manifest)

    @property
    def model_version(self) -> str:
        return self._loaded.model_version

    @property
    def reason_stats(self) -> dict[str, dict[str, float]]:
        return self._loaded.reason_stats

    def scores(self, matrix: FloatArray) -> FloatArray:
        return anomaly_scores(self._loaded.estimator, matrix)

    def flags(self, matrix: FloatArray) -> BoolArray:
        out: BoolArray = self.scores(matrix) >= self.threshold
        return out


def load_frozen(paths: EvalPaths) -> FrozenModel:
    features_dir = paths.resolve(paths.features_dir)
    params = (features_dir / "transformer-params.json").read_bytes()
    loaded = load_model(
        paths.model_dir,
        feature_names=FEATURE_NAMES,
        transformer_params_sha256=hashlib.sha256(params).hexdigest(),
        root=None if paths.models_root is None else paths.resolve(paths.models_root),
    )
    return FrozenModel(loaded)


def fingerprint(model_dir: Path) -> dict[str, Any]:
    """What must not change during an evaluation: the model file's hash, the manifest threshold."""
    manifest = _json(model_dir / MANIFEST_FILE)
    return {
        "model_sha256": sha256_of(model_dir / MODEL_FILE),
        "manifest_model_sha256": manifest.get("model_sha256"),
        "threshold": manifest.get("threshold"),
        "hyperparameters": manifest.get("hyperparameters"),
    }


def assert_unchanged(before: dict[str, Any], model_dir: Path, model: FrozenModel) -> None:
    after = fingerprint(model_dir)
    if after != before or model.threshold != before["threshold"]:
        raise FrozenModelError(
            "the model, its threshold or hyperparameters changed during evaluation"
        )
    if model.sha256 != before["model_sha256"]:
        raise FrozenModelError("the evaluated model is not the file on disk")


def scores_sha256(scores: FloatArray) -> str:
    """As model.train.scores_sha256: one 4-decimal score per line."""
    text = "\n".join(f"{v:.{SCORE_DECIMALS}f}" for v in scores) + "\n"
    return hashlib.sha256(text.encode("ascii")).hexdigest()


# --- evaluation sets ------------------------------------------------------------------------------


def read_matrix(path: Path) -> FloatArray:
    """A feature matrix CSV (header = FEATURE_NAMES) as float64 (evaluation reads the test split:
    no model.data guard here, the integrity check above comes first)."""
    with path.open(encoding="utf-8", newline="") as handle:
        header = next(csv.reader(handle), None)
        if header != list(FEATURE_NAMES):
            raise IntegrityError(f"{path.name}: the header is not feature set v1's columns")
        matrix: FloatArray = np.loadtxt(handle, delimiter=",", dtype=np.float64, ndmin=2)
    if matrix.shape[1] != len(FEATURE_NAMES) or not np.isfinite(matrix).all():
        raise IntegrityError(f"{path.name}: not a finite {len(FEATURE_NAMES)}-column matrix")
    return matrix


def read_label_rows(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))
    for row in rows:
        if row.get("is_anomaly") not in ("true", "false"):
            raise IntegrityError(f"{path.name}: is_anomaly must be true / false")
    return rows


def _ms(text: str) -> int:
    return int(datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp() * 1000)


@dataclass(frozen=True)
class EvalSet:
    """One labelled evaluation set, row-aligned: matrix, labels, raw contract rows, metadata."""

    name: str
    matrix: FloatArray
    labels: BoolArray
    types: list[str | None]
    episodes: list[str | None]
    sources: list[str]
    rows: dict[str, list[Any]]
    times_ms: np.ndarray
    org_profile: list[str]
    intensity: list[float | None] | None = None
    extra: dict[str, Any] = field(default_factory=dict)

    def __len__(self) -> int:
        return len(self.labels)


def _assemble(
    name: str,
    matrix: FloatArray,
    labels_rows: list[dict[str, str]],
    rows: dict[str, list[Any]],
    profiles: dict[str, str],
    intensity: list[float | None] | None = None,
) -> EvalSet:
    if not (len(matrix) == len(labels_rows) == len(rows["is_anomaly"])):
        raise IntegrityError(f"{name}: matrix, labels and rows differ in length")
    labels = np.array([r["is_anomaly"] == "true" for r in labels_rows], dtype=np.bool_)
    episodes = [r.get("episode_id") or None for r in labels_rows]
    if list(rows["is_anomaly"]) != labels.tolist() or list(rows["episode_id"]) != episodes:
        raise IntegrityError(f"{name}: dataset rows and labels disagree")
    return EvalSet(
        name=name,
        matrix=matrix,
        labels=labels,
        types=[r.get("anomaly_type") or None for r in labels_rows],
        episodes=episodes,
        sources=[r.get("source", "") for r in labels_rows],
        rows=rows,
        times_ms=np.array([_ms(t) for t in rows["occurred_at"]], dtype=np.int64),
        org_profile=[
            profiles.get(str(o), "real" if s == "real" else "unknown")
            for o, s in zip(rows["org_pseudonym"], rows["source"], strict=True)
        ],
        intensity=intensity,
    )


def real_org_count(dataset_csv: Path) -> int:
    """How many real organisations the dataset holds (their pseudonyms come first)."""
    real: set[str] = set()
    with dataset_csv.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            if row["source"] == "real" and row["org_pseudonym"]:
                real.add(row["org_pseudonym"])
    return len(real)


def load_test(paths: EvalPaths) -> EvalSet:
    features_dir = paths.resolve(paths.features_dir)
    dataset_dir = paths.resolve(paths.dataset_dir)
    config = load_config(paths.resolve(paths.dataset_config))
    profiles = org_profiles(config, real_org_count(dataset_dir / "dataset.csv"))
    return _assemble(
        "test",
        read_matrix(features_dir / "X_test.csv"),
        read_label_rows(features_dir / "y_test.csv"),
        read_split(dataset_dir / "test.csv"),
        profiles,
    )


def load_validation(paths: EvalPaths) -> tuple[FloatArray, BoolArray]:
    features_dir = paths.resolve(paths.features_dir)
    labels = read_label_rows(features_dir / "y_validation.csv")
    return (
        read_matrix(features_dir / "X_validation.csv"),
        np.array([r["is_anomaly"] == "true" for r in labels], dtype=np.bool_),
    )


def load_stress(stress_dir: Path) -> EvalSet:
    manifest = _json(stress_dir / "manifest.json")
    labels = read_label_rows(stress_dir / "y_stress.csv")
    intensity = [float(r["intensity"]) if r.get("intensity") else None for r in labels]
    return _assemble(
        "stress",
        read_matrix(stress_dir / "X_stress.csv"),
        labels,
        read_split(stress_dir / "dataset.csv"),
        dict(manifest.get("org_profiles", {})),
        intensity,
    )


def column(evalset: EvalSet, name: str) -> Sequence[Any]:
    return evalset.rows[name]
