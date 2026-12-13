"""Training / serving equivalence: a dataset row and the equivalent /score request give IDENTICAL
feature vectors, through the same transformer loaded from its JSON params (serving.py, the app)."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from app import create_app
from app.config import ConfigError, ServiceConfig, feature_params_of
from app.schemas import ScoreRequest
from app.scoring import ScoreResult
from conftest import TOKEN, example_names, load_example, post_score
from features.data import read_split
from features.registry import FEATURE_NAMES, FEATURE_SET_VERSION
from features.serving import FeatureVector, raw_row, request_features
from features.transformer import ABSENT, FeatureTransformer
from pipeline.validate import request_of


class Capturing:
    """A scorer that keeps the feature vectors it was given."""

    model_version = "capture-1"

    def __init__(self) -> None:
        self.seen: list[FeatureVector | None] = []

    def score(self, request: ScoreRequest, features: FeatureVector | None = None) -> ScoreResult:
        self.seen.append(features)
        return ScoreResult(score=0.1, reasons=())


@pytest.fixture(scope="module")
def params_path(small_v2_features: Path) -> Path:
    return small_v2_features / "transformer-params.json"


@pytest.fixture(scope="module")
def transformer(params_path: Path) -> FeatureTransformer:
    return FeatureTransformer.from_json(params_path.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def validation(small_v2_dataset: Path) -> dict[str, list[Any]]:
    return read_split(small_v2_dataset / "validation.csv")


def row_at(columns: dict[str, list[Any]], i: int) -> dict[str, Any]:
    return {name: values[i] for name, values in columns.items()}


def as_request(row: dict[str, Any], version: str) -> ScoreRequest:
    """The row as the backend would send it: JSON text, parsed by the service's own model."""
    return ScoreRequest.model_validate_json(json.dumps(request_of(row, version)))  # type: ignore[arg-type]


def test_every_validation_row_and_its_1_2_request_give_identical_vectors(
    transformer: FeatureTransformer, validation: dict[str, list[Any]]
) -> None:
    matrix = transformer.transform(validation)
    rows = len(validation["hour_of_day"])
    assert rows > 1000
    for i in range(rows):
        served = request_features(as_request(row_at(validation, i), "1.2"), transformer)
        assert served.values.tobytes() == matrix[i].tobytes(), i
        assert served.names == FEATURE_NAMES
        assert served.feature_set_version == FEATURE_SET_VERSION


def test_the_written_matrix_holds_the_same_vectors(
    small_v2_features: Path, transformer: FeatureTransformer, validation: dict[str, list[Any]]
) -> None:
    lines = (small_v2_features / "X_validation.csv").read_text(encoding="utf-8").splitlines()
    assert lines[0].split(",") == list(FEATURE_NAMES)
    for i in (0, 1, len(lines) // 2, len(lines) - 2):
        served = request_features(as_request(row_at(validation, i), "1.2"), transformer)
        written = np.array([float(v) for v in lines[i + 1].split(",")], dtype=np.float64)
        assert np.array_equal(served.values, written), i


def test_a_real_row_before_event_schema_4_is_its_1_1_request_plus_the_recomputed_seconds(
    transformer: FeatureTransformer, small_v2_dataset: Path
) -> None:
    """Such a row has no stored distinct count (missing: median + flag, as in a 1.1 request), but
    the pipeline recomputes its seconds since the last session from the export: only the three
    seconds features may differ from the live 1.1 request's (whose seconds are absent)."""
    columns = read_split(small_v2_dataset / "dataset.csv")
    real = [i for i, s in enumerate(columns["source"]) if s == "real"]
    assert real
    matrix = transformer.transform(columns)
    seconds = {"log_seconds_since_last", "is_first_session", "log_seconds_since_last_missing"}
    for i in real:
        row = row_at(columns, i)
        assert row["org_distinct_credentials_1h"] is None
        served = request_features(as_request(row, "1.1"), transformer)
        for j, name in enumerate(FEATURE_NAMES):
            if name not in seconds:
                assert served.values[j] == matrix[i, j], name
        named = dict(zip(FEATURE_NAMES, matrix[i].tolist(), strict=True))
        assert named["log_org_distinct_credentials_1h_missing"] == 1.0
        assert named["log_seconds_since_last_missing"] == 0.0


@pytest.mark.parametrize("version", ["1.0", "1.1"])
def test_older_requests_get_the_same_vector_as_a_row_without_their_missing_fields(
    transformer: FeatureTransformer, validation: dict[str, list[Any]], version: str
) -> None:
    row = row_at(validation, 7)
    request = as_request(row, version)
    raw = raw_row(request)
    expected_absent = {"org_distinct_credentials_1h", "org_seconds_since_last_session"}
    if version == "1.0":
        expected_absent |= {
            "device_unrecognised",
            "credential_distinct_verifiers_1h",
            "org_unrecognised_device_1h",
        }
    assert {name for name, value in raw.items() if value is ABSENT} == expected_absent
    table = {name: [ABSENT if name in expected_absent else row[name]] for name in raw}
    served = request_features(request, transformer)
    assert served.values.tobytes() == transformer.transform(table)[0].tobytes()
    named = dict(zip(FEATURE_NAMES, served.values.tolist(), strict=True))
    assert named["log_seconds_since_last_missing"] == 1.0
    assert named["is_first_session"] == 0.0


def test_the_vector_is_read_only(
    transformer: FeatureTransformer, validation: dict[str, list[Any]]
) -> None:
    served = request_features(as_request(row_at(validation, 0), "1.2"), transformer)
    with pytest.raises(ValueError):
        served.values[0] = 1.0


@pytest.mark.parametrize("name", example_names("score-request.valid"))
def test_every_valid_contract_example_has_a_finite_vector(
    transformer: FeatureTransformer, name: str
) -> None:
    request = ScoreRequest.model_validate_json(
        json.dumps(load_example(f"score-request.valid.{name}"))
    )
    served = request_features(request, transformer)
    assert served.values.shape == (len(FEATURE_NAMES),)
    assert np.isfinite(served.values).all()


# --- the app -------------------------------------------------------------------------------------


def test_score_hands_the_scorer_the_same_vector_as_the_matrix(
    params_path: Path, transformer: FeatureTransformer, validation: dict[str, list[Any]]
) -> None:
    scorer = Capturing()
    config = ServiceConfig(token=TOKEN, testing=True, feature_params=params_path)
    client = create_app(config, scorer).test_client()
    matrix = transformer.transform(validation)
    for i in (0, 3, 11):
        response = post_score(client, request_of(row_at(validation, i), "1.2"))
        assert response.status_code == 200
        seen = scorer.seen[-1]
        assert seen is not None
        assert seen.values.tobytes() == matrix[i].tobytes()


def test_without_params_the_baseline_scores_as_before(params_path: Path) -> None:
    example = load_example("score-request.valid.v12-anomaly-burst-sessions")
    plain = create_app(ServiceConfig(token=TOKEN, testing=True)).test_client()
    with_features = create_app(
        ServiceConfig(token=TOKEN, testing=True, feature_params=params_path)
    ).test_client()
    one, two = post_score(plain, example).get_json(), post_score(with_features, example).get_json()
    for key in ("score", "is_anomaly", "reasons", "model_version", "contract_version"):
        assert one[key] == two[key]
    scorer = Capturing()
    create_app(ServiceConfig(token=TOKEN, testing=True), scorer).test_client().post(
        "/score",
        json=example,
        headers={"X-UniVault-Service-Token": TOKEN},
    )
    assert scorer.seen == [None]


def test_the_app_logs_the_loaded_feature_set(
    params_path: Path, logs: pytest.LogCaptureFixture
) -> None:
    logs.set_level(logging.INFO)
    create_app(ServiceConfig(token=TOKEN, testing=True, feature_params=params_path))
    loaded = [r for r in logs.records if r.getMessage() == "feature transformer loaded"]
    assert loaded[0].fields == {"feature_set_version": "1"}  # type: ignore[attr-defined]


@pytest.mark.parametrize("content", ["not json", '{"kind": "pickle"}', b"\xff\xfe"])
def test_bad_params_stop_the_start(tmp_path: Path, content: str | bytes) -> None:
    path = tmp_path / "params.json"
    if isinstance(content, bytes):
        path.write_bytes(content)
    else:
        path.write_text(content, encoding="utf-8")
    with pytest.raises(ConfigError, match="AI_SERVICE_FEATURE_PARAMS: not a readable"):
        create_app(ServiceConfig(token=TOKEN, testing=True, feature_params=path))


def test_the_feature_params_setting(tmp_path: Path) -> None:
    missing = tmp_path / "absent.json"
    present = tmp_path / "params.json"
    present.write_text("{}", encoding="utf-8")
    assert feature_params_of(None, default=missing) is None
    assert feature_params_of(None, default=present) == present
    assert feature_params_of("none", default=present) is None
    assert feature_params_of("NONE", default=present) is None
    assert feature_params_of(str(present)) == present
    relative = feature_params_of("data/features-v1/transformer-params.json")
    assert relative is not None and relative.is_absolute()
    assert relative.parts[-3:] == ("data", "features-v1", "transformer-params.json")
    env = {"AI_SERVICE_TOKEN": TOKEN, "AI_SERVICE_FEATURE_PARAMS": str(present)}
    assert ServiceConfig.from_env(env).feature_params == present
    off = ServiceConfig.from_env({**env, "AI_SERVICE_FEATURE_PARAMS": "none"})
    assert off.feature_params is None
    with pytest.raises(ConfigError, match="AI_SERVICE_FEATURE_PARAMS: must name an existing"):
        ServiceConfig.from_env({**env, "AI_SERVICE_FEATURE_PARAMS": str(missing)})
