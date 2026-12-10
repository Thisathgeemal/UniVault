"""Synthetic traffic and the anomaly scenario signatures (docs/ai/dataset-v1.md §4)."""

from __future__ import annotations

from typing import Any

import pandas as pd
import pytest

from pipeline.common import ALL_SCENARIOS, REQUIRED_SCENARIOS
from pipeline.synthesize import Generator, synthesize


@pytest.fixture(scope="module")
def dataset(small_build: dict[str, Any]) -> pd.DataFrame:
    frame: pd.DataFrame = small_build["dataset"]
    return frame


def episodes_of(dataset: pd.DataFrame, scenario: str) -> list[pd.DataFrame]:
    rows = dataset[dataset["anomaly_type"] == scenario]
    return [group for _, group in rows.groupby("episode_id")]


def test_synthesis_is_deterministic(small_config: dict[str, Any]) -> None:
    first, episodes = synthesize(small_config)
    second, again = synthesize(small_config)
    pd.testing.assert_frame_equal(first, second)
    assert episodes == again
    assert set(episodes) == set(ALL_SCENARIOS)


def test_another_seed_gives_other_rows(small_config: dict[str, Any]) -> None:
    other = {**small_config, "seed": small_config["seed"] + 1}
    assert len(synthesize(other)[0]) != len(synthesize(small_config)[0])


def test_every_scenario_has_its_episodes(dataset: pd.DataFrame) -> None:
    for scenario in REQUIRED_SCENARIOS:
        assert len(episodes_of(dataset, scenario)) == 4
    for scenario in ("fetch_limit_abuse", "stale_status_spike"):
        assert len(episodes_of(dataset, scenario)) == 2


def test_burst_sessions_signature(dataset: pd.DataFrame) -> None:
    """Many sessions at one verifier within minutes, most never fetched."""
    for episode in episodes_of(dataset, "burst_sessions"):
        assert episode["org_pseudonym"].nunique() == 1
        assert episode["org_sessions_1h"].max() >= 30
        created = episode[episode["event_type"] == "session_created"]
        expired = episode[episode["event_type"] == "expired"]
        assert len(expired) >= 0.5 * len(created)


def test_odd_hour_activity_signature(dataset: pd.DataFrame) -> None:
    """Sessions started between 01:00 and 04:00 Colombo."""
    for episode in episodes_of(dataset, "odd_hour_activity"):
        created = episode[episode["event_type"] == "session_created"]
        assert created["hour_of_day"].between(1, 3).all()
        assert episode["org_pseudonym"].nunique() == 1


def test_credential_multi_verifier_signature(dataset: pd.DataFrame) -> None:
    """One credential verified at several verifiers within the hour."""
    for episode in episodes_of(dataset, "credential_multi_verifier"):
        verified = episode[episode["event_type"] == "verified"]
        assert verified["credential_distinct_verifiers_1h"].max() >= 3
        assert episode["org_pseudonym"].nunique() >= 3


def test_repeated_failures_signature(small_config: dict[str, Any], dataset: pd.DataFrame) -> None:
    """Cryptographic failures piling up at one verifier."""
    codes = set(small_config["anomalies"]["scenarios"]["repeated_failures"]["codes"])
    for episode in episodes_of(dataset, "repeated_failures"):
        final = episode[episode["event_type"].isin(["verified", "rejected"])]
        assert (final["event_type"] == "rejected").all()
        assert all(set(c) <= codes and len(c) == 1 for c in final["reason_codes"])
        assert final["org_failures_1h"].max() >= 10


def test_unrecognised_device_signature(dataset: pd.DataFrame) -> None:
    """Clients that are not a released wallet: device_unrecognised on every row with a device."""
    for episode in episodes_of(dataset, "unrecognised_device"):
        with_device = episode[episode["device_unrecognised"].notna()]
        assert len(with_device) and (with_device["device_unrecognised"] == True).all()  # noqa: E712
        assert episode["org_unrecognised_device_1h"].max() >= 5


def test_extra_signatures(dataset: pd.DataFrame) -> None:
    for episode in episodes_of(dataset, "fetch_limit_abuse"):
        assert episode["org_fetch_limit_exceeded_1h"].max() >= 10
    for episode in episodes_of(dataset, "stale_status_spike"):
        rejected = episode[episode["event_type"] == "rejected"]
        assert all(c == ["status_stale"] for c in rejected["reason_codes"])
        assert (rejected["status_result"] == "stale").all()
        assert episode["org_status_stale_1h"].max() >= 10


def test_normal_traffic_looks_normal(dataset: pd.DataFrame) -> None:
    normal = dataset[~dataset["is_anomaly"]]
    created = normal[normal["event_type"] == "session_created"]
    working = created["hour_of_day"].between(8, 17)
    assert working.mean() > 0.9
    devices = normal["device_platform"].dropna()
    assert (devices == "android").mean() > 0.7
    assert (normal["device_unrecognised"] == True).mean() < 0.02  # noqa: E712
    verifiers = normal["credential_distinct_verifiers_1h"].dropna()
    assert len(verifiers) and (verifiers == 1).mean() > 0.99
    final = normal[normal["event_type"].isin(["verified", "rejected"])]
    assert 0.03 < (final["event_type"] == "rejected").mean() < 0.25


def test_day_factors_weekend_and_poya(dataset: pd.DataFrame) -> None:
    """Saturday lighter, Sunday very light, Poya (24 Nov) lighter than a weekday."""
    normal = dataset[(~dataset["is_anomaly"]) & (dataset["event_type"] == "session_created")]
    local_day = pd.to_datetime(normal["occurred_at"]) + pd.Timedelta(minutes=330)
    per_day = local_day.dt.date.astype(str).value_counts()
    weekday = per_day[["2026-11-20", "2026-11-23", "2026-11-25"]].mean()
    assert per_day["2026-11-21"] < 0.7 * weekday  # Saturday
    assert per_day["2026-11-22"] < 0.2 * weekday  # Sunday
    assert per_day["2026-11-24"] < 0.5 * weekday  # Poya


def test_unknown_scenario_and_unreleased_normal_version_are_refused(
    small_config: dict[str, Any],
) -> None:
    bad = {**small_config, "anomalies": {"scenarios": {"made_up": {"episodes": 1}}}}
    with pytest.raises(ValueError, match="unknown anomaly scenario"):
        Generator(bad).anomalies()
    devices = {**small_config["devices"], "versions": {"5.0.0": 1.0}}
    with pytest.raises(ValueError, match="released versions"):
        Generator({**small_config, "devices": devices}).released_wallet(None)
