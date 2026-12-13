"""/score and /health with iforest-v1 (the committed model), start-up rules, reasons, latency."""

from __future__ import annotations

import json
import logging
import shutil
from pathlib import Path

import numpy as np
import pytest
from flask.testing import FlaskClient

from app import create_app
from app.config import (
    DEFAULT_FEATURE_PARAMS,
    DEFAULT_MODEL_DIR,
    ConfigError,
    ServiceConfig,
    model_dir_of,
)
from app.schemas import ScoreRequest, ScoreResponse
from app.scoring.iforest import IsolationForestScorer, ModelInputError
from conftest import TOKEN, example_names, load_example, post_score
from features.registry import FEATURE_NAMES, RAW_COLUMNS
from features.serving import FeatureVector
from model import loader
from model.core import MAX_REASONS, REASON_FIELD, reason_stats, robust_reasons
from model.latency import main as latency_main
from model.latency import measure

MANIFEST = json.loads((DEFAULT_MODEL_DIR / "model-manifest.json").read_text(encoding="utf-8"))
THRESHOLD = MANIFEST["threshold"]
NORMAL = [n for n in example_names("score-request.valid") if "normal" in n or "first-session" in n]
# the anomaly examples of the scenarios iforest-v1 separates on validation (training-report.md)
SEPARATED = [
    "anomaly-high-failure-rate",
    "anomaly-odd-hour-activity",
    "anomaly-replay-attempts",
    "anomaly-stale-status-spike",
    "v11-anomaly-repeated-failures",
    "v11-anomaly-unrecognised-device",
]


def model_config(**changes: object) -> ServiceConfig:
    values: dict[str, object] = {
        "token": TOKEN,
        "testing": True,
        "feature_params": DEFAULT_FEATURE_PARAMS,
        "model_dir": DEFAULT_MODEL_DIR,
    }
    values.update(changes)
    return ServiceConfig(**values)  # type: ignore[arg-type]


@pytest.fixture(scope="module")
def model_client() -> FlaskClient:
    return create_app(model_config()).test_client()


def score_of(client: FlaskClient, name: str) -> dict[str, object]:
    response = post_score(client, load_example(f"score-request.valid.{name}"))
    assert response.status_code == 200
    body: dict[str, object] = response.get_json()
    ScoreResponse.model_validate(body)
    return body


def test_health_names_the_model(model_client: FlaskClient) -> None:
    body = model_client.get("/health").get_json()
    assert (body["model_version"], body["contract_version"]) == ("iforest-v1", "1.2")


def test_a_normal_request_scores_low_with_the_manifest_threshold(model_client: FlaskClient) -> None:
    body = score_of(model_client, "v12-normal-verified")
    assert body["model_version"] == "iforest-v1"
    assert body["threshold"] == THRESHOLD
    assert body["is_anomaly"] is False
    assert isinstance(body["score"], float) and body["score"] < THRESHOLD


@pytest.mark.parametrize("name", SEPARATED)
def test_anomaly_examples_score_above_every_normal_example(
    model_client: FlaskClient, name: str
) -> None:
    highest_normal = max(float(score_of(model_client, n)["score"]) for n in NORMAL)  # type: ignore[arg-type]
    assert float(score_of(model_client, name)["score"]) > highest_normal  # type: ignore[arg-type]


def test_an_extreme_request_is_flagged_with_reasons(model_client: FlaskClient) -> None:
    body = score_of(model_client, "edge-maximum-values")
    assert body["is_anomaly"] is True
    reasons = body["reasons"]
    assert isinstance(reasons, list) and reasons
    assert reasons[0]["feature"] == "org_wrong_nonce_1h"


@pytest.mark.xfail(
    strict=True,
    reason="feature set v1 caps org_sessions_1h at the train p99.5 (9): a burst looks like the "
    "busiest normal hour (docs/ai/model-iforest-v1.md §8; TODO feature set v2)",
)
def test_a_session_burst_is_flagged(model_client: FlaskClient) -> None:
    assert score_of(model_client, "v12-anomaly-burst-sessions")["is_anomaly"] is True


@pytest.mark.parametrize("name", example_names("score-request.valid"))
def test_every_valid_example_gets_a_contract_response(model_client: FlaskClient, name: str) -> None:
    body = score_of(model_client, name)
    assert 0 <= float(body["score"]) <= 1  # type: ignore[arg-type]
    assert body["is_anomaly"] is (float(body["score"]) >= THRESHOLD)  # type: ignore[arg-type]
    reasons = body["reasons"]
    assert isinstance(reasons, list) and len(reasons) <= MAX_REASONS
    for reason in reasons:  # a request field name, as the contract says
        assert reason["feature"] in RAW_COLUMNS
    assert sum(r["contribution"] for r in reasons) <= 1.0001


# --- start-up ------------------------------------------------------------------------------------


def test_without_a_model_the_service_uses_baseline_0_and_warns(
    logs: pytest.LogCaptureFixture,
) -> None:
    client = create_app(ServiceConfig(token=TOKEN, testing=True)).test_client()
    assert client.get("/health").get_json()["model_version"] == "baseline-0"
    body = post_score(client, load_example("score-request.valid.normal-verified")).get_json()
    assert body["threshold"] == 0.7
    assert any(
        "baseline-0" in r.getMessage() and r.levelno == logging.WARNING for r in logs.records
    )


def test_the_model_needs_the_feature_params() -> None:
    with pytest.raises(ConfigError, match="AI_MODEL_DIR: the model needs the feature transformer"):
        create_app(model_config(feature_params=None))


def test_a_tampered_model_stops_the_start(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    models = tmp_path / "models"
    shutil.copytree(DEFAULT_MODEL_DIR, models / "iforest-v1")
    monkeypatch.setattr(loader, "MODELS_DIR", models)
    target = models / "iforest-v1" / "model.joblib"
    create_app(model_config(model_dir=models / "iforest-v1"))  # the intact copy loads
    target.write_bytes(target.read_bytes()[:-1] + b"\x00")
    with pytest.raises(ConfigError, match="AI_MODEL_DIR: model.joblib: SHA-256 does not match"):
        create_app(model_config(model_dir=models / "iforest-v1"))


def test_a_model_outside_the_models_folder_stops_the_start(tmp_path: Path) -> None:
    shutil.copytree(DEFAULT_MODEL_DIR, tmp_path / "iforest-v1")
    with pytest.raises(ConfigError, match="inside ai-service/models"):
        create_app(model_config(model_dir=tmp_path / "iforest-v1"))


def test_the_model_dir_setting(tmp_path: Path) -> None:
    assert model_dir_of(None) == DEFAULT_MODEL_DIR  # committed: used by default
    assert model_dir_of(None, default=tmp_path / "none-here") is None
    assert model_dir_of("NONE") is None
    assert model_dir_of("models/iforest-v1") == DEFAULT_MODEL_DIR
    assert model_dir_of(str(tmp_path)) == tmp_path
    env = {"AI_SERVICE_TOKEN": TOKEN, "AI_MODEL_DIR": str(tmp_path / "missing")}
    with pytest.raises(ConfigError, match="AI_MODEL_DIR: must name a model folder"):
        ServiceConfig.from_env(env)
    assert (
        ServiceConfig.from_env({"AI_SERVICE_TOKEN": TOKEN, "AI_MODEL_DIR": "none"}).model_dir
        is None
    )


def test_the_scorer_refuses_to_score_without_the_vector() -> None:
    model = loader.load_model(
        DEFAULT_MODEL_DIR,
        feature_names=FEATURE_NAMES,
        transformer_params_sha256=MANIFEST["transformer_params_sha256"],
    )
    scorer = IsolationForestScorer(model)
    request = ScoreRequest.model_validate_json(
        json.dumps(load_example("score-request.valid.v12-normal-verified"))
    )
    with pytest.raises(ModelInputError):
        scorer.score(request, None)
    wrong = FeatureVector("1", ("x",), np.zeros(1))
    with pytest.raises(ModelInputError):
        scorer.score(request, wrong)


# --- reasons -------------------------------------------------------------------------------------


def test_reasons_rank_fields_by_robust_z_and_skip_flags_and_known_families() -> None:
    rng = np.random.default_rng(1)
    train = rng.normal(0.0, 1.0, (400, len(FEATURE_NAMES)))
    stats = reason_stats(FEATURE_NAMES, train)
    values = np.array([stats[n]["median"] for n in FEATURE_NAMES])
    index = {n: i for i, n in enumerate(FEATURE_NAMES)}
    values[index["log_org_wrong_nonce_1h"]] += 9 * stats["log_org_wrong_nonce_1h"]["scale"]
    values[index["hour_sin"]] += 3 * stats["hour_sin"]["scale"]
    values[index["hour_cos"]] += 4 * stats["hour_cos"]["scale"]  # the same field: the larger z
    values[index["device_unrecognised_missing"]] += 50  # a flag: never a reason
    values[index["cred_kyc"]] += 50  # a known family: never a reason
    reasons = robust_reasons(FEATURE_NAMES, values, stats)
    assert [f for f, _ in reasons] == ["org_wrong_nonce_1h", "hour_of_day"]
    assert reasons[0][1] == pytest.approx(9 / 13, abs=1e-4)
    assert sum(s for _, s in reasons) == pytest.approx(1.0, abs=1e-3)
    assert (
        robust_reasons(FEATURE_NAMES, np.array([stats[n]["median"] for n in FEATURE_NAMES]), stats)
        == []
    )


def test_reason_stats_fall_back_when_the_iqr_is_zero() -> None:
    train = np.zeros((10, 2))
    train[0, 1] = 1.0  # IQR 0, standard deviation 0.3
    stats = reason_stats(["a", "b"], train)
    assert stats["a"] == {"median": 0.0, "iqr": 0.0, "scale": 1.0}
    assert stats["b"]["scale"] == pytest.approx(0.3)
    assert "device_unrecognised_missing" not in REASON_FIELD and "cred_other" in REASON_FIELD


# --- latency -------------------------------------------------------------------------------------


def test_scoring_latency_p95_is_far_below_the_backend_timeout() -> None:
    result = measure(DEFAULT_MODEL_DIR, calls=1000)
    assert result["model_version"] == "iforest-v1"
    # generous: the backend waits about 300 ms (Decision 069); typically p95 is about 12 ms
    assert result["http"]["p95_ms"] < 100
    assert result["scorer"]["p95_ms"] < 100


def test_the_latency_command_writes_markdown(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "latency.md"
    assert latency_main(["--calls", "30", "--out", str(out)]) == 0
    assert "| POST /score (in-process) | 30 |" in out.read_text(encoding="utf-8")
    assert '"p95_ms"' in capsys.readouterr().out


def test_a_handed_in_model_scorer_brings_its_own_threshold() -> None:
    model = loader.load_model(
        DEFAULT_MODEL_DIR,
        feature_names=FEATURE_NAMES,
        transformer_params_sha256=MANIFEST["transformer_params_sha256"],
    )
    app = create_app(model_config(model_dir=None), scorer=IsolationForestScorer(model))
    body = post_score(app.test_client(), load_example("score-request.valid.v12-normal-verified"))
    assert body.get_json()["threshold"] == THRESHOLD == IsolationForestScorer(model).threshold
