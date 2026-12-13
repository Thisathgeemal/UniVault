"""FeatureTransformer: hand-calculated values, missing values and flags, one-hot categories, fit on
train only, JSON params (never pickle), stable columns, no NaN or inf (transformer.py)."""

from __future__ import annotations

import json
import math
from typing import Any

import numpy as np
import pandas as pd
import pytest

from features.registry import FEATURE_NAMES, RAW_COLUMNS, SECONDS_CAP
from features.transformer import ABSENT, FeatureTransformer, FeatureTransformerError

EMPLOYMENT = "urn:univault:vct:EmploymentCredential:1"
KYC = "urn:univault:vct:KYCCredential:1"

BASE: dict[str, Any] = {
    "credential_type": EMPLOYMENT,
    "hour_of_day": 10,
    "request_fetch_count": 1,
    "device_unrecognised": False,
    "org_sessions_1h": 3,
    "org_failures_1h": 1,
    "org_failure_rate_24h": 0.25,
    "org_wrong_nonce_1h": 0,
    "org_status_stale_1h": 0,
    "credential_distinct_verifiers_1h": 1,
    "org_unrecognised_device_1h": 0,
    "org_distinct_credentials_1h": 2,
    "org_seconds_since_last_session": 600,
}


def table(*rows: dict[str, Any]) -> dict[str, list[Any]]:
    """Rows (overrides of BASE) as a column table."""
    full = [{**BASE, **row} for row in rows]
    return {name: [row[name] for row in full] for name in BASE}


def train_table() -> dict[str, list[Any]]:
    """200 rows: sessions 0..199, both credential families, a few missing values."""
    rows: list[dict[str, Any]] = []
    for i in range(200):
        rows.append(
            {
                "org_sessions_1h": i,
                "org_distinct_credentials_1h": i % 10,
                "org_seconds_since_last_session": 60 * (i % 7),
                "credential_type": EMPLOYMENT if i % 2 else KYC,
                "credential_distinct_verifiers_1h": None if i % 5 == 0 else 1,
                "device_unrecognised": None if i == 0 else False,
                "org_wrong_nonce_1h": 0,
            }
        )
    return table(*rows)


@pytest.fixture(scope="module")
def fitted() -> FeatureTransformer:
    return FeatureTransformer().fit(train_table(), dataset_version="test", train_sha256="ab")


def vector(transformer: FeatureTransformer, **row: Any) -> dict[str, float]:
    matrix = transformer.transform(table(row))
    return dict(zip(FEATURE_NAMES, matrix[0].tolist(), strict=True))


# --- learned params ------------------------------------------------------------------------------


def test_params_are_learned_from_train(fitted: FeatureTransformer) -> None:
    params = fitted.params
    assert params["kind"] == "univault-feature-transformer"
    assert params["fitted_on"] == {
        "dataset_version": "test",
        "sha256": "ab",
        "split": "train",
        "rows": 200,
    }
    # p99.5 of 0..199 with method "higher": index 198.005 -> the observed value 199
    assert params["caps"]["org_sessions_1h"] == 199.0
    assert params["caps"]["org_distinct_credentials_1h"] == 9.0
    # a count that is always 0 in train gets the floor 1, never 0
    assert params["caps"]["org_wrong_nonce_1h"] == 1.0
    assert params["medians"]["org_distinct_credentials_1h"] == 4.5
    assert params["medians"]["org_seconds_since_last_session"] == 180.0
    assert params["medians"]["credential_distinct_verifiers_1h"] == 1.0  # nulls left out
    assert params["categories"] == {"employment": [EMPLOYMENT], "kyc": [KYC]}
    assert params["settings"] == {
        "working_hours": [8, 18],
        "seconds_cap": 86_400,
        "count_cap_quantile": 0.995,
        "count_cap_floor": 1.0,
    }


def test_a_column_that_is_never_present_in_train_gets_median_zero() -> None:
    transformer = FeatureTransformer().fit(table({"credential_distinct_verifiers_1h": None}))
    assert transformer.params["medians"]["credential_distinct_verifiers_1h"] == 0.0
    assert transformer.params["caps"]["credential_distinct_verifiers_1h"] == 1.0


# --- hand-calculated values ----------------------------------------------------------------------


def test_hour_23_and_hour_0_are_neighbours(fitted: FeatureTransformer) -> None:
    late, midnight = vector(fitted, hour_of_day=23), vector(fitted, hour_of_day=0)
    assert late["hour_sin"] == pytest.approx(-math.sin(math.pi / 12))  # -0.2588
    assert late["hour_cos"] == pytest.approx(math.cos(math.pi / 12))  # 0.9659
    assert (midnight["hour_sin"], midnight["hour_cos"]) == (0.0, 1.0)
    gap = math.dist(
        (late["hour_sin"], late["hour_cos"]), (midnight["hour_sin"], midnight["hour_cos"])
    )
    assert gap == pytest.approx(2 * math.sin(math.pi / 24))  # 0.261: one hour apart, not 23
    noon = vector(fitted, hour_of_day=12)
    assert (noon["hour_sin"], noon["hour_cos"]) == pytest.approx((0.0, -1.0))


@pytest.mark.parametrize(("hour", "working"), [(7, 0.0), (8, 1.0), (12, 1.0), (17, 1.0), (18, 0.0)])
def test_working_hours_window(fitted: FeatureTransformer, hour: int, working: float) -> None:
    assert vector(fitted, hour_of_day=hour)["is_working_hours"] == working


def test_laplace_smoothed_failure_ratios(fitted: FeatureTransformer) -> None:
    # (f + 1) / (s + 2): 0 of 0 -> 1/2 (no evidence: the middle), 1 of 1 -> 2/3 (not 1)
    assert vector(fitted, org_failures_1h=0, org_sessions_1h=0)["failure_ratio_1h"] == 0.5
    one = vector(fitted, org_failures_1h=1, org_sessions_1h=1)["failure_ratio_1h"]
    assert one == pytest.approx(2 / 3)
    many = vector(fitted, org_failures_1h=17, org_sessions_1h=20)["failure_ratio_1h"]
    assert many == pytest.approx(18 / 22)
    # the 24 h rate arrives without its counts (contract 1.2): clipped to [0, 1] as it is
    assert vector(fitted, org_failure_rate_24h=0.6667)["failure_ratio_24h"] == 0.6667
    assert vector(fitted, org_failure_rate_24h=0.0)["failure_ratio_24h"] == 0.0


def test_log_transforms_and_learned_caps(fitted: FeatureTransformer) -> None:
    assert vector(fitted, org_sessions_1h=3)["log_org_sessions_1h"] == pytest.approx(math.log1p(3))
    assert vector(fitted, org_sessions_1h=0)["log_org_sessions_1h"] == 0.0
    capped = vector(fitted, org_sessions_1h=5000)["log_org_sessions_1h"]
    assert capped == pytest.approx(math.log1p(199))  # the train cap, never extrapolated
    assert vector(fitted, org_wrong_nonce_1h=6)["log_org_wrong_nonce_1h"] == pytest.approx(
        math.log1p(1)
    )
    assert vector(fitted, request_fetch_count=0)["log_request_fetch_count"] == 0.0


def test_seconds_cap_and_first_session(fitted: FeatureTransformer) -> None:
    at_cap = vector(fitted, org_seconds_since_last_session=SECONDS_CAP)
    beyond = vector(fitted, org_seconds_since_last_session=10**8)
    assert at_cap["log_seconds_since_last"] == pytest.approx(math.log1p(86_400))
    assert beyond["log_seconds_since_last"] == at_cap["log_seconds_since_last"]
    assert vector(fitted, org_seconds_since_last_session=0)["log_seconds_since_last"] == 0.0
    # null = the organisation's first session: "long ago" (the cap) and its own flag, NOT missing
    first = vector(fitted, org_seconds_since_last_session=None)
    assert first["log_seconds_since_last"] == pytest.approx(math.log1p(86_400))
    assert first["is_first_session"] == 1.0
    assert first["log_seconds_since_last_missing"] == 0.0
    assert at_cap["is_first_session"] == 0.0


# --- missing values ------------------------------------------------------------------------------


def test_absent_fields_take_the_train_median_and_raise_their_flag(
    fitted: FeatureTransformer,
) -> None:
    got = vector(
        fitted,
        org_distinct_credentials_1h=ABSENT,
        org_seconds_since_last_session=ABSENT,
        device_unrecognised=ABSENT,
        credential_distinct_verifiers_1h=ABSENT,
        org_unrecognised_device_1h=ABSENT,
    )
    assert got["log_org_distinct_credentials_1h"] == pytest.approx(math.log1p(4.5))
    assert got["log_seconds_since_last"] == pytest.approx(math.log1p(180))
    assert got["is_first_session"] == 0.0  # absent is unknown, not "first"
    assert got["device_unrecognised"] == 0.0
    for flag in (
        "log_org_distinct_credentials_1h_missing",
        "log_seconds_since_last_missing",
        "device_unrecognised_missing",
        "log_credential_distinct_verifiers_1h_missing",
        "log_org_unrecognised_device_1h_missing",
    ):
        assert got[flag] == 1.0, flag
    assert got["log_request_fetch_count_missing"] == 0.0


def test_nulls_are_missing_except_for_seconds(fitted: FeatureTransformer) -> None:
    got = vector(fitted, credential_distinct_verifiers_1h=None, device_unrecognised=None)
    assert got["log_credential_distinct_verifiers_1h"] == pytest.approx(math.log1p(1))
    assert got["log_credential_distinct_verifiers_1h_missing"] == 1.0
    assert got["device_unrecognised_missing"] == 1.0
    present = vector(fitted)
    assert all(present[name] == 0.0 for name in FEATURE_NAMES if name.endswith("_missing"))


def test_a_pandas_frame_with_nan_works_like_none(fitted: FeatureTransformer) -> None:
    rows = table({}, {"credential_distinct_verifiers_1h": None, "credential_type": None})
    frame = pd.DataFrame(rows)
    frame["credential_distinct_verifiers_1h"] = frame["credential_distinct_verifiers_1h"].astype(
        float
    )
    assert np.isnan(frame["credential_distinct_verifiers_1h"][1])
    assert np.array_equal(fitted.transform(frame), fitted.transform(rows))


# --- one-hot credential type -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("credential_type", "expected"),
    [
        (EMPLOYMENT, (1.0, 0.0, 0.0)),
        (KYC, (0.0, 1.0, 0.0)),
        ("urn:univault:vct:EmploymentCredential:2", (0.0, 0.0, 1.0)),  # unseen in train: other
        ("urn:univault:vct:PassportCredential:1", (0.0, 0.0, 1.0)),
        (None, (0.0, 0.0, 0.0)),  # no credential type (a refusal, a created session)
        (ABSENT, (0.0, 0.0, 0.0)),
    ],
)
def test_credential_one_hot(
    fitted: FeatureTransformer, credential_type: Any, expected: tuple[float, ...]
) -> None:
    got = vector(fitted, credential_type=credential_type)
    assert (got["cred_employment"], got["cred_kyc"], got["cred_other"]) == expected


def test_categories_come_from_train_only() -> None:
    only_kyc = FeatureTransformer().fit(table({"credential_type": KYC}))
    assert only_kyc.params["categories"] == {"employment": [], "kyc": [KYC]}
    got = vector(only_kyc, credential_type=EMPLOYMENT)
    assert (got["cred_employment"], got["cred_other"]) == (0.0, 1.0)


# --- fit on train only, determinism, shape -----------------------------------------------------


def test_changing_validation_data_changes_neither_params_nor_train_rows() -> None:
    train = train_table()
    transformer = FeatureTransformer().fit(train)
    params = json.dumps(transformer.params, sort_keys=True)
    train_matrix = transformer.transform(train)
    validation = table({"org_sessions_1h": 4}, {"org_sessions_1h": 7})
    changed = table({"org_sessions_1h": 4}, {"org_sessions_1h": 10_000, "hour_of_day": 3})
    first, second = transformer.transform(validation), transformer.transform(changed)
    assert json.dumps(transformer.params, sort_keys=True) == params
    assert np.array_equal(transformer.transform(train), train_matrix)
    # each row depends on its own values only: the unchanged row is identical
    assert np.array_equal(first[0], second[0])
    assert not np.array_equal(first[1], second[1])
    # fitting is what learns: another train set gives other caps
    other = FeatureTransformer().fit(changed)
    assert other.params["caps"]["org_sessions_1h"] == 10_000.0


def test_output_is_float64_in_the_fixed_order_without_nan_or_inf(
    fitted: FeatureTransformer,
) -> None:
    extreme = table(
        {"org_sessions_1h": 10**6, "org_seconds_since_last_session": 315_360_000},
        {"org_failure_rate_24h": 1.0, "credential_type": None, "device_unrecognised": None},
        {"org_seconds_since_last_session": None, "hour_of_day": 0},
    )
    matrix = fitted.transform(extreme)
    assert matrix.dtype == np.float64 and matrix.shape == (3, 24)
    assert np.isfinite(matrix).all()
    assert fitted.feature_names == FEATURE_NAMES
    assert matrix.flags["C_CONTIGUOUS"]


def test_the_same_input_gives_the_same_bytes() -> None:
    one = FeatureTransformer().fit(train_table())
    two = FeatureTransformer().fit(train_table())
    assert one.to_json() == two.to_json()
    assert one.transform(train_table()).tobytes() == two.transform(train_table()).tobytes()


def test_extra_columns_are_ignored_and_a_missing_one_is_named(fitted: FeatureTransformer) -> None:
    rows = table({})
    extra = {**rows, "claims": ["anything"], "occurred_at": ["2026-12-01T00:00:00Z"]}
    assert np.array_equal(fitted.transform(extra), fitted.transform(rows))
    incomplete = {k: v for k, v in rows.items() if k not in ("hour_of_day", "org_sessions_1h")}
    with pytest.raises(FeatureTransformerError, match="missing required columns: hour_of_day"):
        fitted.transform(incomplete)


@pytest.mark.parametrize(
    ("rows", "message"),
    [
        ({"hour_of_day": [None]}, "hour_of_day: null or absent"),
        ({"org_sessions_1h": [ABSENT]}, "org_sessions_1h: null or absent"),
        ({"org_sessions_1h": ["3"]}, "org_sessions_1h: not a number"),
        ({"credential_type": [7]}, "credential_type: not a string"),
        ({"org_seconds_since_last_session": ["600"]}, "org_seconds_since_last_session: not a"),
        ({"org_sessions_1h": [1, 2]}, "differ in length"),
    ],
)
def test_bad_tables_are_refused(
    fitted: FeatureTransformer, rows: dict[str, list[Any]], message: str
) -> None:
    with pytest.raises(FeatureTransformerError, match=message):
        fitted.transform({**table({}), **rows})


def test_unfitted_and_empty_tables_are_refused() -> None:
    with pytest.raises(FeatureTransformerError, match="not fitted"):
        FeatureTransformer().transform(table({}))
    empty: dict[str, list[Any]] = {name: [] for name in RAW_COLUMNS}
    with pytest.raises(FeatureTransformerError, match="empty"):
        FeatureTransformer().fit(empty)


# --- JSON params ---------------------------------------------------------------------------------


def test_json_round_trip_gives_identical_vectors(fitted: FeatureTransformer) -> None:
    text = fitted.to_json()
    assert text.endswith("}\n") and "NaN" not in text
    loaded = FeatureTransformer.from_json(text)
    assert loaded.to_json() == text
    rows = train_table()
    assert loaded.transform(rows).tobytes() == fitted.transform(rows).tobytes()
    assert json.loads(text)["feature_names"] == list(FEATURE_NAMES)


def broken(change: Any) -> str:
    params = json.loads(
        FeatureTransformer().fit(train_table()).to_json(),
    )
    change(params)
    return json.dumps(params)


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("not json", "not JSON"),
        ("[]", "not feature transformer params"),
        (broken(lambda p: p.update(kind="pickle")), "not feature transformer params"),
        (broken(lambda p: p.update(feature_set_version="2")), "another feature set version"),
        (broken(lambda p: p["feature_names"].reverse()), "feature_names differ"),
        (broken(lambda p: p["medians"].pop("device_unrecognised")), "medians must name"),
        (broken(lambda p: p["caps"].update(extra=1)), "caps must name"),
        (broken(lambda p: p["caps"].update(org_sessions_1h="9")), "caps must be numbers"),
        (broken(lambda p: p["medians"].update(device_unrecognised=True)), "medians must be"),
        (broken(lambda p: p["categories"].pop("kyc")), "categories must list"),
        (broken(lambda p: p["categories"].update(kyc=[1])), "categories must list"),
        (broken(lambda p: p["settings"].pop("seconds_cap")), "settings incomplete"),
    ],
)
def test_from_json_refuses_anything_else(text: str, message: str) -> None:
    with pytest.raises(FeatureTransformerError, match=message):
        FeatureTransformer.from_json(text)


def test_absent_has_one_instance() -> None:
    from features.transformer import _Absent

    assert _Absent() is ABSENT and repr(ABSENT) == "ABSENT"
