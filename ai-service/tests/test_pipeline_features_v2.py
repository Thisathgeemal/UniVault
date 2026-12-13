"""Contract 1.2 inputs in the pipeline (Decision 075): seconds since the organisation's last
session and distinct credentials per organisation and hour, point in time (features_context.py),
and the dataset-v2 build: its config, its contract check and the scenario signatures."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pytest
from test_pipeline_features import HAND_MADE, MINUTE, T0, ev, frame_of

from conftest import small_v2_config_data, write_config
from pipeline.common import DAY_MS, HOUR_MS, dataset_columns, load_config
from pipeline.features_context import (
    MAX_SECONDS_SINCE_LAST,
    add_context,
    org_distinct_credentials,
    seconds_since_last,
)
from pipeline.run import build
from pipeline.validate import Report, check_contract, naive_features, request_of

# --- org_seconds_since_last_session ------------------------------------------------------------


def test_seconds_since_last_session_on_the_hand_made_sequence() -> None:
    featured = add_context(frame_of(HAND_MADE))
    assert featured["org_seconds_since_last_session"].tolist() == [
        None,  # s1 is org-a's first session ever: null, never 0
        60,
        120,
        180,  # s2 is created at T0 + 3 min: s1 at T0 is the previous one, never itself
        0,  # s3 in the same millisecond, written after s2: s2 counts (whole seconds: 0)
        60,
        120,
        180,
        240,
        None,  # org-b: its first session
        None,  # no organisation: no previous session
        3540,  # T0 + 62 min - (T0 + 3 min)
    ]


def test_seconds_since_last_rounds_down_and_is_capped() -> None:
    times = np.array([0, 999, 90_900, 90_900 + 400 * 86_400_000 * 365], dtype=np.int64)
    created = np.array([True, False, True, False])
    assert seconds_since_last(times, created) == [None, 0, 90, MAX_SECONDS_SINCE_LAST]
    assert MAX_SECONDS_SINCE_LAST == 315_360_000  # 10 years, the contract's maximum
    assert seconds_since_last(times, np.zeros(4, dtype=bool)) == [None] * 4


def test_the_naive_recomputation_agrees_including_seconds() -> None:
    featured = add_context(frame_of(HAND_MADE))
    for position in range(len(featured)):
        expected = naive_features(featured, position)
        assert "org_seconds_since_last_session" in expected
        assert (
            expected["org_seconds_since_last_session"]
            == (featured.iloc[position]["org_seconds_since_last_session"])
        )


def test_a_later_session_never_changes_an_earlier_seconds_value() -> None:
    featured = add_context(frame_of(HAND_MADE))
    later = add_context(frame_of([*HAND_MADE, ev(T0 + 2 * HOUR_MS, "session_created")]))
    column = "org_seconds_since_last_session"
    assert later[column].tolist()[: len(featured)] == featured[column].tolist()


# --- org_distinct_credentials_1h ----------------------------------------------------------------


def distinct_frame(events: Sequence[tuple[int, str, str | None, bool, str | None]]) -> pd.DataFrame:
    """(t, event_type, credential, identified, org) rows in time order."""
    frame = frame_of(
        [ev(t, kind, org=org) for t, kind, _, _, org in events],
        source="synthetic",
    )
    frame["_credential"] = [c for _, _, c, _, _ in events]
    frame["_identified"] = [i for _, _, _, i, _ in events]
    return frame


def brute_force_distinct(frame: pd.DataFrame, position: int) -> int:
    """Distinct (credential, UTC day) of the same source and organisation in (t - 1 h, t]."""
    row = frame.iloc[position]
    if row["org"] is None:
        return 0
    keys = set()
    for j in range(position + 1):
        other = frame.iloc[j]
        same = other["org"] == row["org"] and other["source"] == row["source"]
        inside = row["_t"] - HOUR_MS < other["_t"] <= row["_t"]
        if same and inside and bool(other["_identified"]) and other["_credential"] is not None:
            keys.add((other["_credential"], int(other["_t"]) // DAY_MS))
    return len(keys)


def test_distinct_credentials_counts_credentials_not_presentations() -> None:
    day_end = DAY_MS * 20_000  # a UTC midnight
    frame = distinct_frame(
        [
            (day_end - 30 * MINUTE, "session_created", None, False, "org-a"),
            (day_end - 29 * MINUTE, "verified", "c1", True, "org-a"),
            (day_end - 28 * MINUTE, "verified", "c1", True, "org-a"),  # the same credential
            (day_end - 27 * MINUTE, "rejected", "c2", True, "org-a"),  # rejected, identified
            (day_end - 26 * MINUTE, "rejected", "c3", False, "org-a"),  # not identified
            (day_end - 25 * MINUTE, "verified", "c9", True, "org-b"),  # another organisation
            (day_end + MINUTE, "verified", "c1", True, "org-a"),  # a new UTC day: a new hash
            # (day_end - 28 min, day_end + 32 min]: c1 of the first day left (the start is
            # exclusive); c2 and the new day's c1 remain
            (day_end + 32 * MINUTE, "session_created", None, False, "org-a"),
            (day_end + 33 * MINUTE, "submission_refused", None, False, None),  # no organisation
        ]
    )
    counts = org_distinct_credentials(frame).tolist()
    assert counts == [0, 1, 1, 2, 2, 1, 3, 2, 0]
    assert counts == [brute_force_distinct(frame, i) for i in range(len(frame))]


def test_distinct_credentials_match_a_brute_force_count_on_random_events() -> None:
    rng = np.random.default_rng(20261212)
    times = np.sort(rng.integers(0, 6 * HOUR_MS, size=160))
    events = [
        (
            int(t),
            "verified",
            f"c{rng.integers(0, 12)}",
            bool(rng.random() < 0.8),
            ["org-a", "org-b", None][int(rng.integers(0, 3))],
        )
        for t in times
    ]
    frame = distinct_frame(events)
    counts = org_distinct_credentials(frame).tolist()
    assert counts == [brute_force_distinct(frame, i) for i in range(len(frame))]


# --- the dataset-v2 build -----------------------------------------------------------------------


@pytest.fixture(scope="module")
def v2_build(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    path = write_config(tmp_path_factory.mktemp("v2-config"), small_v2_config_data())
    return build(load_config(path), None)


def test_the_v2_config_is_valid_and_v1_stays_1_1() -> None:
    root = Path(__file__).resolve().parents[1] / "pipeline" / "config"
    v1, v2 = load_config(root / "dataset-v1.yaml"), load_config(root / "dataset-v2.yaml")
    assert (v1["version"], v1["contract_version"]) == ("dataset-v1", "1.1")
    assert (v2["version"], v2["contract_version"]) == ("dataset-v2", "1.2")
    assert v2["seed"] == v1["seed"] and v2["output"]["dir"] == "data/dataset-v2"
    for key in ("period", "organisations", "anomalies", "splits"):
        assert v2[key] == v1[key], key


def test_the_v2_build_passes_with_the_new_columns(v2_build: dict[str, Any]) -> None:
    report: Report = v2_build["report"]
    assert report.errors == []
    assert report.facts["contract_invalid_rows"] == 0
    assert report.facts["point_in_time"]["mismatches"] == 0
    dataset: pd.DataFrame = v2_build["dataset"]
    public = [c for c in dataset.columns if not str(c).startswith("_")]
    assert public == list(dataset_columns("1.2"))
    distinct = dataset["org_distinct_credentials_1h"]
    assert distinct.notna().all() and (distinct >= 0).all()
    seconds = dataset["org_seconds_since_last_session"]
    assert seconds.isna().sum() >= 1  # every organisation's first session
    assert (seconds.dropna() >= 0).all()


def test_v2_scenario_signatures_still_hold(v2_build: dict[str, Any]) -> None:
    dataset: pd.DataFrame = v2_build["dataset"]
    normal = dataset[dataset["anomaly_type"].isna()]

    def median(kind: str, column: str) -> float:
        rows = dataset[dataset["anomaly_type"] == kind]
        return float(pd.to_numeric(rows[column]).median())

    seconds = "org_seconds_since_last_session"
    # a burst of sessions: the previous session is seconds away, many credentials in the hour
    assert median("burst_sessions", seconds) < float(pd.to_numeric(normal[seconds]).median())
    assert median("burst_sessions", "org_distinct_credentials_1h") > float(
        pd.to_numeric(normal["org_distinct_credentials_1h"]).median()
    )
    assert median("burst_sessions", "org_sessions_1h") >= 15
    assert median("repeated_failures", "org_failures_1h") >= 4
    assert median("stale_status_spike", "org_status_stale_1h") >= 1
    assert median("unrecognised_device", "org_unrecognised_device_1h") >= 1
    assert median("fetch_limit_abuse", "org_fetch_limit_exceeded_1h") >= 1
    odd = dataset[dataset["anomaly_type"] == "odd_hour_activity"]["hour_of_day"]
    assert odd.between(1, 4).all()


def test_contract_1_2_check_needs_the_distinct_count_of_a_synthetic_row(
    v2_build: dict[str, Any],
) -> None:
    dataset: pd.DataFrame = v2_build["dataset"].copy()
    dataset.at[dataset.index[5], "org_distinct_credentials_1h"] = None
    report = Report()
    check_contract(dataset, report, "1.2")
    assert report.facts["contract_invalid_rows"] == 1
    assert "org_distinct_credentials_1h" in report.errors[0]


def test_a_real_row_before_event_schema_4_is_checked_as_the_1_1_request_it_was(
    v2_build: dict[str, Any],
) -> None:
    dataset: pd.DataFrame = v2_build["dataset"].copy()
    dataset.at[dataset.index[5], "source"] = "real"
    dataset.at[dataset.index[5], "org_distinct_credentials_1h"] = None
    report = Report()
    check_contract(dataset, report, "1.2")
    assert report.errors == []
    assert report.facts["real_rows_before_distinct_count"] == 1
    row = {str(k): v for k, v in dataset.iloc[0].to_dict().items()}
    request = request_of(row, "1.2")
    assert request["contract_version"] == "1.2"
    assert set(request["context"]) >= {
        "org_distinct_credentials_1h",
        "org_seconds_since_last_session",
    }
