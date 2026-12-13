"""Shared fixtures: a testing app with a known token, its client, the contract's example files."""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from flask import Flask
from flask.testing import FlaskClient

from app import create_app
from app.config import ServiceConfig
from app.logging import LOGGER_NAME

# A throwaway token for tests only (32+ printable characters)
TOKEN = "test-token-0123456789abcdefghijklmnopqrstuvwxyz"
TOKEN_HEADER = "X-UniVault-Service-Token"

CONTRACT_DIR = Path(__file__).resolve().parents[2] / "docs" / "api" / "ai-service"
EXAMPLES_DIR = CONTRACT_DIR / "examples"


def example_names(prefix: str) -> list[str]:
    """Example names (file stems without the schema part) for e.g. 'score-request.valid'."""
    return sorted(
        p.name[len(prefix) + 1 : -len(".json")] for p in EXAMPLES_DIR.glob(f"{prefix}.*.json")
    )


def load_example(name: str) -> Any:
    return json.loads((EXAMPLES_DIR / f"{name}.json").read_text(encoding="utf-8"))


def load_schema(name: str) -> Any:
    return json.loads((CONTRACT_DIR / f"{name}.schema.json").read_text(encoding="utf-8"))


@pytest.fixture
def config() -> ServiceConfig:
    return ServiceConfig(token=TOKEN, testing=True)


@pytest.fixture
def app(config: ServiceConfig) -> Flask:
    return create_app(config)


@pytest.fixture
def client(app: Flask) -> FlaskClient:
    return app.test_client()


@pytest.fixture
def logs(caplog: pytest.LogCaptureFixture) -> Iterator[pytest.LogCaptureFixture]:
    """The service logger does not propagate (one JSON handler): attach caplog's handler."""
    logger = logging.getLogger(LOGGER_NAME)
    logger.addHandler(caplog.handler)
    caplog.set_level(logging.DEBUG, logger=LOGGER_NAME)
    try:
        yield caplog
    finally:
        logger.removeHandler(caplog.handler)


def post_score(
    client: FlaskClient,
    body: Any,
    *,
    token: str | None = TOKEN,
    content_type: str = "application/json",
    headers: dict[str, str] | None = None,
) -> Any:
    all_headers = dict(headers or {})
    if token is not None:
        all_headers[TOKEN_HEADER] = token
    data = body if isinstance(body, bytes | str) else json.dumps(body)
    return client.post("/score", data=data, content_type=content_type, headers=all_headers)


# --- the dataset pipeline (docs/ai/dataset-v1.md) -------------------------------------------------

PIPELINE_CONFIG = Path(__file__).resolve().parents[1] / "pipeline" / "config" / "dataset-v1.yaml"


def small_config_data() -> dict[str, Any]:
    """dataset-v1.yaml shrunk for tests: 10 days from Friday 20 Nov 2026 (a Saturday, a Sunday and
    the Poya day of 24 Nov inside), 7 verifiers, 4 episodes per scenario (2 per extra)."""
    import yaml

    data: dict[str, Any] = yaml.safe_load(PIPELINE_CONFIG.read_text(encoding="utf-8"))
    data["seed"] = 7
    data["period"] = {"start": "2026-11-20", "days": 10}
    data["organisations"] = {"recruiter": 3, "bank": 2, "retailer": 2}
    for spec in data["anomalies"]["scenarios"].values():
        spec["episodes"] = 4
    for spec in data["anomalies"]["extras"].values():
        spec["episodes"] = 2
    data["validation"].update(
        {
            "min_episodes_per_scenario": 4,
            "min_rows_per_scenario": 20,
            "anomaly_share": [0.03, 0.5],
            "point_in_time_sample": 150,
        }
    )
    data["backend_wallet_releases"] = str(
        Path(__file__).resolve().parents[2] / "backend" / "config" / "wallet-releases.json"
    )
    return data


def small_v2_config_data() -> dict[str, Any]:
    """The small config as a dataset-v2 (contract 1.2) build, like dataset-v2.yaml."""
    data = small_config_data()
    data["version"] = "dataset-v2"
    data["contract_version"] = "1.2"
    data["validation"]["ks_features"] = [
        *data["validation"]["ks_features"],
        "org_seconds_since_last_session",
        "org_distinct_credentials_1h",
    ]
    return data


def write_config(directory: Path, data: dict[str, Any], name: str = "config.yaml") -> Path:
    import yaml

    path = directory / name
    path.write_text(yaml.safe_dump(data, sort_keys=False), encoding="utf-8", newline="\n")
    return path


@pytest.fixture(scope="session")
def small_config_path(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return write_config(tmp_path_factory.mktemp("pipeline-config"), small_config_data())


@pytest.fixture(scope="session")
def small_config(small_config_path: Path) -> dict[str, Any]:
    from pipeline.common import load_config

    return load_config(small_config_path)


@pytest.fixture(scope="session")
def small_build(small_config: dict[str, Any]) -> dict[str, Any]:
    """One synthetic-only build of the small config, shared (read-only) by the pipeline tests."""
    from pipeline.run import build

    return build(small_config, None)


@pytest.fixture(scope="session")
def small_v2_dataset(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A small dataset-v2 folder (real export rows included) written by the pipeline command."""
    from test_pipeline_export_real import export_rows, write_csv

    from pipeline.run import main

    base = tmp_path_factory.mktemp("small-v2")
    config = write_config(base, small_v2_config_data())
    real = write_csv(base / "events.csv", export_rows())
    out = base / "dataset"
    assert main(["--config", str(config), "--real", str(real), "--out", str(out)]) == 0
    return out


@pytest.fixture(scope="session")
def small_v2_features(small_v2_dataset: Path, tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Feature set v1 built from the small dataset-v2 by the features command."""
    from features.build import main

    out = tmp_path_factory.mktemp("small-features") / "features"
    assert main(["--dataset", str(small_v2_dataset), "--out", str(out)]) == 0
    return out


# --- the iforest model (docs/ai/model-iforest-v1.md) ----------------------------------------------


def small_model_config(features: Path, dataset: Path, out: Path) -> dict[str, Any]:
    """iforest-v1.yaml shrunk for tests: 2 x 2 x 1 x 2 = 8 small forests on the small features."""
    import yaml

    path = Path(__file__).resolve().parents[1] / "model" / "config" / "iforest-v1.yaml"
    data: dict[str, Any] = yaml.safe_load(path.read_text(encoding="utf-8"))
    data["inputs"] = {"features_dir": str(features), "dataset_dir": str(dataset)}
    data["grid"] = {
        "n_estimators": [10, 20],
        "max_samples": [16, 32],
        "max_features": [1.0],
        "contamination": ["auto", 0.01],
    }
    data["output"] = {"dir": str(out), "compress": 3, "commit_limit_mb": 20}
    return data


@pytest.fixture(scope="session")
def small_model_dir(
    small_v2_features: Path, small_v2_dataset: Path, tmp_path_factory: pytest.TempPathFactory
) -> Path:
    """A model trained by `python -m model.train` on the small features (<tmp>/models/...)."""
    from model.train import main

    base = tmp_path_factory.mktemp("small-model")
    out = base / "models" / "iforest-small"
    config = write_config(base, small_model_config(small_v2_features, small_v2_dataset, out))
    assert main(["--config", str(config), "--quiet"]) == 0
    return out


# --- the evaluation (docs/ai/evaluation.md) -------------------------------------------------------


def small_stress_config(features: Path) -> dict[str, Any]:
    """The small v2 config as a stress config: another seed, the stress section (two intensity
    levels, month-end and rush peaks), every row one evaluation set, the small features' params."""
    import hashlib

    data = small_v2_config_data()
    data["version"] = "stress-small"
    data["seed"] = 11
    params = features / "transformer-params.json"
    data["stress"] = {
        "intensity_levels": [0.5, 1.0],
        "month_end": {"last_days": 3, "factor": 1.9},
        "rush_hours": {"start": "10:00", "end": "11:30", "share": 0.25},
        "transformer_params": str(params),
        "transformer_params_sha256": hashlib.sha256(params.read_bytes()).hexdigest(),
    }
    data["splits"] = {"train": 0.0, "validation": 0.0, "test": 1.0, "train_contamination": 0.0}
    data["validation"]["min_episodes_per_split"] = 0
    data["validation"]["ks_features"] = []
    return data


@pytest.fixture(scope="session")
def small_stress_dir(small_v2_features: Path, tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A small stress set written by `python -m pipeline.stress` (folder name 'stress-small')."""
    from pipeline.stress import main

    base = tmp_path_factory.mktemp("small-ood")
    config = write_config(base, small_stress_config(small_v2_features))
    out = base / "stress-small"
    assert main(["--config", str(config), "--out", str(out)]) == 0
    return out


def small_eval_paths_data(
    features: Path, dataset: Path, model_dir: Path, stress: Path | None, out: Path
) -> dict[str, Any]:
    return {
        "features_dir": str(features),
        "dataset_dir": str(dataset),
        "dataset_config": str(dataset.parent / "config.yaml"),
        "model_dir": str(model_dir),
        "models_root": str(model_dir.parent),
        "stress_dir": None if stress is None else str(stress),
        "out_dir": str(out),
        "model_card": None,
        "resamples": 40,
        "top_n": 5,
    }


@pytest.fixture(scope="session")
def small_eval_paths(
    small_v2_features: Path,
    small_v2_dataset: Path,
    small_model_dir: Path,
    small_stress_dir: Path,
    tmp_path_factory: pytest.TempPathFactory,
) -> Path:
    """A JSON file of EvalPaths for the small fixture (the CLI's --paths, the notebook's
    AI_EVAL_PATHS)."""
    base = tmp_path_factory.mktemp("small-eval")
    data = small_eval_paths_data(
        small_v2_features, small_v2_dataset, small_model_dir, small_stress_dir, base / "out"
    )
    path = base / "eval-paths.json"
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return path
