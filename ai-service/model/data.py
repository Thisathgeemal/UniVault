"""The training inputs of iforest-v1: hash-checked, normal-only train, and NEVER the test split.

Every path is passed through guard_path() before it is opened: a file named like the test split
(X_test*, y_test*, test.csv) is refused, so training and threshold tuning cannot touch test data
even by a configuration mistake (the test split is for the final, one-off evaluation only). The
out-of-distribution stress set (data/stress-v1/, X_stress*, y_stress*: evaluation only, docs/ai/
evaluation.md) is refused the same way: any path with a folder or file whose name starts "stress".
Each matrix's SHA-256 must equal the one in data/features-v1/manifest.json, its header must be
FEATURE_NAMES, and the manifest must say that train holds normal rows only (Decision 077).
"""

from __future__ import annotations

import csv
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import numpy as np

from features.data import DatasetError, read_split
from features.registry import FEATURE_NAMES, FEATURE_SET_VERSION
from model.metrics import BoolArray, FloatArray

TEST_MARKERS: Final = ("X_test", "y_test", "X_stress", "y_stress")
TEST_DATASET_FILE: Final = "test.csv"
STRESS_PREFIX: Final = "stress"


class TrainingDataError(ValueError):
    """Inputs that must not or cannot be used. Names the file, never a value."""


def guard_path(path: Path) -> Path:
    """`path`, unless it names the test split (refused with TrainingDataError)."""
    name = path.name.lower()
    if any(marker.lower() in name for marker in TEST_MARKERS) or name == TEST_DATASET_FILE:
        raise TrainingDataError(f"refused: {path.name} is the TEST split (never read here)")
    if any(part.lower().startswith(STRESS_PREFIX) for part in path.parts):
        raise TrainingDataError(f"refused: {path.name} is in the STRESS set (evaluation only)")
    return path


def sha256_of(path: Path) -> str:
    return hashlib.sha256(guard_path(path).read_bytes()).hexdigest()


def read_json(path: Path) -> dict[str, Any]:
    data = json.loads(guard_path(path).read_bytes())
    if not isinstance(data, dict):
        raise TrainingDataError(f"{path.name}: not a JSON object")
    return data


def read_matrix(path: Path) -> FloatArray:
    """A feature matrix CSV (header = FEATURE_NAMES) as float64."""
    guard_path(path)
    with path.open(encoding="utf-8", newline="") as handle:
        header = next(csv.reader(handle), None)
        if header != list(FEATURE_NAMES):
            raise TrainingDataError(f"{path.name}: the header is not feature set v1's columns")
        matrix: FloatArray = np.loadtxt(handle, delimiter=",", dtype=np.float64, ndmin=2)
    if matrix.shape[1] != len(FEATURE_NAMES) or not np.isfinite(matrix).all():
        raise TrainingDataError(f"{path.name}: not a finite {len(FEATURE_NAMES)}-column matrix")
    return matrix


def read_labels(path: Path) -> tuple[BoolArray, list[str | None]]:
    """y_*.csv: (is_anomaly, anomaly_type or None)."""
    guard_path(path)
    labels: list[bool] = []
    types: list[str | None] = []
    with path.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            if row.get("is_anomaly") not in ("true", "false"):
                raise TrainingDataError(f"{path.name}: is_anomaly must be true / false")
            labels.append(row["is_anomaly"] == "true")
            types.append(row.get("anomaly_type") or None)
    return np.array(labels, dtype=np.bool_), types


@dataclass(frozen=True)
class Inputs:
    """What training reads: train (normal only), validation + labels, the raw validation rows."""

    train: FloatArray
    validation: FloatArray
    labels: BoolArray
    types: list[str | None]
    # dataset-v2 validation.csv as typed columns (baseline-0 scores the raw requests)
    validation_rows: dict[str, list[Any]]
    hashes: dict[str, str]
    transformer_params: str


def load_inputs(features_dir: Path, dataset_dir: Path) -> Inputs:
    manifest_path = features_dir / "manifest.json"
    manifest = read_json(manifest_path)
    if manifest.get("feature_set_version") != FEATURE_SET_VERSION:
        raise TrainingDataError("the features manifest is not feature set v1")
    train_groups = manifest.get("rows_by_scenario", {}).get("train", {})
    if set(train_groups) != {"normal"}:
        raise TrainingDataError("X_train must hold normal rows only (Decision 077)")
    recorded: dict[str, str] = manifest.get("files", {})
    names = ("X_train.csv", "X_validation.csv", "y_validation.csv", "transformer-params.json")
    hashes: dict[str, str] = {}
    for name in names:
        path = features_dir / name
        if not path.is_file() or sha256_of(path) != recorded.get(name):
            raise TrainingDataError(f"{name} does not match the features manifest")
        hashes[name] = recorded[name]
    dataset_manifest = dataset_dir / "manifest.json"
    validation_csv = dataset_dir / "validation.csv"
    expected = manifest.get("source_dataset", {}).get("files", {}).get("validation.csv")
    if not validation_csv.is_file() or sha256_of(validation_csv) != expected:
        raise TrainingDataError("the dataset's validation.csv is not the one the features used")
    hashes["features_manifest"] = sha256_of(manifest_path)
    hashes["dataset_manifest"] = sha256_of(dataset_manifest)
    hashes["dataset_validation.csv"] = expected
    train = read_matrix(features_dir / "X_train.csv")
    validation = read_matrix(features_dir / "X_validation.csv")
    labels, types = read_labels(features_dir / "y_validation.csv")
    try:
        rows = read_split(guard_path(validation_csv))
    except DatasetError as exc:
        raise TrainingDataError(f"validation.csv: {exc}") from None
    if not (len(labels) == len(validation) == len(rows["is_anomaly"])):
        raise TrainingDataError("validation matrix, labels and rows differ in length")
    if list(rows["is_anomaly"]) != labels.tolist():
        raise TrainingDataError("validation.csv and y_validation.csv disagree")
    params = guard_path(features_dir / "transformer-params.json").read_text(encoding="utf-8")
    return Inputs(train, validation, labels, types, rows, hashes, params)
