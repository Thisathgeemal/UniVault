"""load_model(): the ONLY way the service loads a trained model (Decision 079).

joblib files are pickles: loading one runs whatever code it names, so a swapped or tampered file is
code execution. The defence, in this order, all BEFORE joblib.load:

1. The folder must resolve inside ai-service/models/ (the operator's AI_MODEL_DIR; never a path from
   a request) and the model file is always `model.joblib` in it (the manifest cannot redirect it).
2. model-manifest.json must be complete and well-typed (version, threshold in (0, 1), reason stats).
3. SHA-256 of the file's bytes == the manifest's `model_sha256` (hmac.compare_digest); else refuse.
4. scikit-learn: another MAJOR version than the one that trained it -> refuse; another minor ->
   a warning log (pickled trees are tied to sklearn's internals; retrain on an upgrade).
5. The manifest's feature_names == the transformer's (feature set v1), and the transformer params
   file's SHA-256 == the one the model was trained with.

Then joblib.load reads the SAME bytes that were hashed (from memory: no second read of the file, so
nothing can swap it in between), and the object must be an IsolationForest with 24 inputs.
The hash proves the file is the one the manifest names; it does not prove who wrote the manifest:
the folder must be writable only by the operator (docs/security/ai-service.md §7).
"""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import logging
import math
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import joblib
import sklearn
from sklearn.ensemble import IsolationForest

from app.logging import LOGGER_NAME
from features.registry import FEATURE_NAMES, FEATURE_SET_VERSION

SERVICE_DIR: Final = Path(__file__).resolve().parent.parent
MODELS_DIR: Final = SERVICE_DIR / "models"
MODEL_FILE: Final = "model.joblib"
MANIFEST_FILE: Final = "model-manifest.json"
REQUIRED: Final = (
    "model_version",
    "model_sha256",
    "threshold",
    "feature_names",
    "feature_set_version",
    "transformer_params_sha256",
    "reason_stats",
    "versions",
)


class ModelLoadError(ValueError):
    """The model must not be used. The message names the check, never file contents."""


@dataclass(frozen=True)
class LoadedModel:
    estimator: Any
    model_version: str
    threshold: float
    feature_names: tuple[str, ...]
    reason_stats: dict[str, dict[str, float]]
    sha256: str
    manifest: dict[str, Any]


def _major_minor(version: str) -> tuple[int, int]:
    parts = version.split(".")
    try:
        return int(parts[0]), int(parts[1])
    except (IndexError, ValueError):
        raise ModelLoadError("versions.sklearn: not a version number") from None


def check_sklearn_version(trained: str, installed: str = sklearn.__version__) -> str | None:
    """None when compatible; a warning text for another minor; ModelLoadError for another major."""
    t_major, t_minor = _major_minor(trained)
    i_major, i_minor = _major_minor(installed)
    if t_major != i_major:
        raise ModelLoadError(
            f"trained with scikit-learn {trained}, installed {installed}: another major version "
            "(retrain the model)"
        )
    if t_minor != i_minor:
        return f"trained with scikit-learn {trained}, installed {installed} (minor differs)"
    return None


def resolve_model_dir(directory: Path, root: Path | None = None) -> Path:
    """`directory` (relative = to ai-service/) resolved, refused unless it is inside `root`
    (default: ai-service/models/)."""
    root = MODELS_DIR if root is None else root
    path = directory if directory.is_absolute() else SERVICE_DIR / directory
    resolved = path.resolve()
    if not resolved.is_relative_to(root.resolve()):
        raise ModelLoadError("the model folder must be inside ai-service/models/")
    return resolved


def _read_manifest(folder: Path) -> dict[str, Any]:
    try:
        manifest = json.loads((folder / MANIFEST_FILE).read_bytes())
    except (OSError, ValueError):
        raise ModelLoadError(f"{MANIFEST_FILE}: missing or not JSON") from None
    if not isinstance(manifest, dict):
        raise ModelLoadError(f"{MANIFEST_FILE}: not a JSON object")
    missing = [key for key in REQUIRED if key not in manifest]
    if missing:
        raise ModelLoadError(f"{MANIFEST_FILE}: missing {', '.join(missing)}")
    if manifest.get("model_file", MODEL_FILE) != MODEL_FILE:
        raise ModelLoadError(f"{MANIFEST_FILE}: model_file must be {MODEL_FILE}")
    threshold = manifest["threshold"]
    if isinstance(threshold, bool) or not isinstance(threshold, int | float):
        raise ModelLoadError(f"{MANIFEST_FILE}: threshold must be a number")
    if not 0 < threshold < 1:
        raise ModelLoadError(f"{MANIFEST_FILE}: threshold must be between 0 and 1 (exclusive)")
    if not isinstance(manifest["model_version"], str) or not manifest["model_version"]:
        raise ModelLoadError(f"{MANIFEST_FILE}: model_version must be a string")
    stats = manifest["reason_stats"]
    if not isinstance(stats, dict) or set(stats) != set(FEATURE_NAMES):
        raise ModelLoadError(f"{MANIFEST_FILE}: reason_stats must name every feature")
    for entry in stats.values():
        values = [entry.get(k) if isinstance(entry, dict) else None for k in ("median", "scale")]
        if not all(isinstance(v, int | float) and math.isfinite(v) for v in values):
            raise ModelLoadError(f"{MANIFEST_FILE}: reason_stats must hold finite numbers")
        if values[1] <= 0:  # type: ignore[operator]
            raise ModelLoadError(f"{MANIFEST_FILE}: reason_stats scales must be positive")
    return manifest


def load_model(
    directory: Path,
    *,
    feature_names: Sequence[str],
    transformer_params_sha256: str,
    root: Path | None = None,
    installed_sklearn: str = sklearn.__version__,
) -> LoadedModel:
    """The verified model of `directory` (see the module doc for the checks, in order)."""
    folder = resolve_model_dir(directory, root)
    manifest = _read_manifest(folder)
    try:
        blob = (folder / MODEL_FILE).read_bytes()
    except OSError:
        raise ModelLoadError(f"{MODEL_FILE}: missing or unreadable") from None
    digest = hashlib.sha256(blob).hexdigest()
    if not hmac.compare_digest(digest, str(manifest["model_sha256"])):
        raise ModelLoadError(f"{MODEL_FILE}: SHA-256 does not match the manifest (refused)")
    versions = manifest["versions"]
    trained = versions.get("sklearn") if isinstance(versions, dict) else None
    if not isinstance(trained, str):
        raise ModelLoadError(f"{MANIFEST_FILE}: versions.sklearn missing")
    warning = check_sklearn_version(trained, installed_sklearn)
    if warning:
        logging.getLogger(LOGGER_NAME).warning(
            "model scikit-learn version differs", extra={"fields": {"detail": warning}}
        )
    if manifest["feature_set_version"] != FEATURE_SET_VERSION:
        raise ModelLoadError(f"{MANIFEST_FILE}: another feature set version")
    if manifest["feature_names"] != list(feature_names) or list(feature_names) != list(
        FEATURE_NAMES
    ):
        raise ModelLoadError(f"{MANIFEST_FILE}: feature_names differ from the transformer's")
    if not hmac.compare_digest(
        str(manifest["transformer_params_sha256"]), transformer_params_sha256
    ):
        raise ModelLoadError("the transformer params are not the ones the model was trained with")
    try:
        estimator = joblib.load(io.BytesIO(blob))  # the verified bytes, never a second read
    except Exception as exc:  # noqa: BLE001 - any unpickling failure means "do not start"
        raise ModelLoadError(f"{MODEL_FILE}: cannot be loaded ({type(exc).__name__})") from None
    if not isinstance(estimator, IsolationForest):
        raise ModelLoadError(f"{MODEL_FILE}: not an IsolationForest")
    if getattr(estimator, "n_features_in_", None) != len(FEATURE_NAMES):
        raise ModelLoadError(f"{MODEL_FILE}: expects another number of features")
    return LoadedModel(
        estimator=estimator,
        model_version=manifest["model_version"],
        threshold=float(manifest["threshold"]),
        feature_names=tuple(feature_names),
        reason_stats={
            k: {"median": float(v["median"]), "scale": float(v["scale"])}
            for k, v in manifest["reason_stats"].items()
        },
        sha256=digest,
        manifest=manifest,
    )
