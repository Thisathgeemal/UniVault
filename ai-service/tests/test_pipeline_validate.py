"""Validation fails the run on bad rows (validate.py)."""

from __future__ import annotations

import copy
from typing import Any

import numpy as np
import pandas as pd
import pytest

from pipeline.split import SPLITS, assign
from pipeline.validate import (
    Report,
    check_contract,
    check_labels,
    check_scenarios,
    check_splits,
    compare_real_synthetic,
    ks_p_value,
    ks_statistic,
    point_in_time_check,
    request_of,
)


@pytest.fixture
def dataset(small_build: dict[str, Any]) -> pd.DataFrame:
    frame: pd.DataFrame = small_build["dataset"]
    return frame.copy()


def test_the_small_build_passes(small_build: dict[str, Any]) -> None:
    report: Report = small_build["report"]
    assert report.errors == []
    assert report.facts["contract_invalid_rows"] == 0
    assert report.facts["point_in_time"]["mismatches"] == 0


@pytest.mark.parametrize(
    ("column", "value"),
    [
        ("org_sessions_1h", -1),
        ("hour_of_day", 24),
        ("event_type", "made_up"),
        ("device_unrecognised", "yes"),
        ("credential_verifications_1h", 0),
        ("org_unrecognised_device_1h", None),
        ("template_version", 1.5),
    ],
)
def test_contract_check_fails_on_a_bad_row(dataset: pd.DataFrame, column: str, value: Any) -> None:
    dataset.at[dataset.index[3], column] = value
    report = Report()
    check_contract(dataset, report)
    assert not report.ok
    assert report.facts["contract_invalid_rows"] == 1
    assert "row 4" in report.errors[0]


def test_contract_check_fails_on_inconsistent_credential_counts(dataset: pd.DataFrame) -> None:
    verified = dataset.index[dataset["credential_verifications_1h"].notna()][0]
    dataset.at[verified, "credential_distinct_verifiers_1h"] = 99
    report = Report()
    check_contract(dataset, report)
    assert "credential counts" in report.errors[0]


def test_request_of_turns_a_row_into_a_contract_request(dataset: pd.DataFrame) -> None:
    request = request_of({str(k): v for k, v in dataset.iloc[0].to_dict().items()})
    assert request["contract_version"] == "1.1"
    assert request["event"]["reason_codes"] == []
    assert "occurred_at" not in request["event"]


def test_label_checks(dataset: pd.DataFrame) -> None:
    normal_rows = dataset.index[~dataset["is_anomaly"]]
    broken = pd.concat([dataset, dataset.loc[[normal_rows[5]]]], ignore_index=True)
    first_anomaly = broken.index[broken["is_anomaly"]][0]
    broken.at[first_anomaly, "anomaly_type"] = None
    normal = broken.index[~broken["is_anomaly"]][0]
    broken.at[normal, "episode_id"] = "ep-x"
    broken.at[broken.index[1], "source"] = "other"
    broken.at[broken.index[2], "occurred_at"] = None
    report = Report()
    check_labels(broken, report)
    assert report.facts["duplicate_rows"] == 1
    assert any("2 rows with labels" in e for e in report.errors)
    assert any("unknown source" in e for e in report.errors)
    assert any("null values in occurred_at" in e for e in report.errors)


def test_scenario_minimums_and_share_band(
    small_config: dict[str, Any], dataset: pd.DataFrame
) -> None:
    without = dataset[dataset["anomaly_type"] != "odd_hour_activity"]
    report = Report()
    check_scenarios(without, small_config, report)
    assert any("odd_hour_activity: 0 episodes" in e for e in report.errors)
    assert any("odd_hour_activity: 0 rows" in e for e in report.errors)
    strict = copy.deepcopy(small_config)
    strict["validation"]["anomaly_share"] = [0.5, 0.9]
    report = Report()
    check_scenarios(dataset, strict, report)
    assert any("anomaly share" in e for e in report.errors)


def test_split_checks(small_config: dict[str, Any], dataset: pd.DataFrame) -> None:
    split = assign(dataset, small_config)
    splits = {name: dataset[split == name] for name in SPLITS}
    report = Report()
    check_splits(splits, small_config, report)
    assert report.ok
    # an anomaly in train, an episode in two splits, a scenario missing from test
    leaked = dict(splits)
    episode = splits["test"][splits["test"]["is_anomaly"]].iloc[[0]]
    leaked["train"] = pd.concat([splits["train"], episode])
    leaked["validation"] = pd.concat([splits["validation"], episode])
    leaked["test"] = splits["test"][splits["test"]["anomaly_type"] != "burst_sessions"]
    report = Report()
    check_splits(leaked, small_config, report)
    assert any("train holds anomalies" in e for e in report.errors)
    assert any("is in two splits" in e for e in report.errors)
    assert any("burst_sessions: 0 episodes in test" in e for e in report.errors)


def test_point_in_time_check_catches_a_feature_from_the_future(
    small_config: dict[str, Any], small_build: dict[str, Any]
) -> None:
    featured: pd.DataFrame = small_build["featured"]
    tampered = featured.copy()
    tampered["org_sessions_1h"] = tampered["org_sessions_1h"] + 1  # as if a later event counted
    report = Report()
    point_in_time_check(tampered, small_config, report, seed=1)
    assert not report.ok and report.facts["point_in_time"]["mismatches"] > 0
    report = Report()
    point_in_time_check(featured, small_config, report, seed=1)
    assert report.ok


def test_ks_statistic_and_p_value() -> None:
    a = np.array([1.0, 2.0, 3.0, 4.0])
    assert ks_statistic(a, a) == 0.0
    assert ks_statistic(a, a + 10) == 1.0
    assert ks_statistic(np.array([1.0, 2.0]), np.array([2.0, 3.0])) == 0.5
    assert ks_p_value(0.0, 100, 100) == 1.0
    assert ks_p_value(1.0, 100, 100) < 1e-6
    # D = 0.2 with n = m = 100: p close to the tabulated 0.03 (verify against SciPy if needed)
    assert 0.02 < ks_p_value(0.2, 100, 100) < 0.05


def test_real_vs_synthetic_comparison(small_config: dict[str, Any], dataset: pd.DataFrame) -> None:
    report = Report()
    compare_real_synthetic(dataset, small_config, report)
    first = report.facts["real_vs_synthetic"][0]
    assert first["real_n"] == 0 and "ks_d" not in first and "synthetic_mean" in first
    real = dataset.copy()
    real["source"] = np.where(np.arange(len(real)) % 2 == 0, "real", "synthetic")
    report = Report()
    compare_real_synthetic(real, small_config, report)
    assert all(0.0 <= e["ks_d"] <= 1.0 for e in report.facts["real_vs_synthetic"])
