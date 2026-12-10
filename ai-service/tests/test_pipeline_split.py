"""Episode-based, time-aware splits (split.py, Decision 074)."""

from __future__ import annotations

import copy
from typing import Any

import pandas as pd

from pipeline.common import REQUIRED_SCENARIOS
from pipeline.split import SPLITS, assign, synthetic_bounds
from pipeline.synthesize import synthesize


def test_no_episode_or_session_is_cut_in_two(
    small_config: dict[str, Any], small_build: dict[str, Any]
) -> None:
    dataset: pd.DataFrame = small_build["dataset"]
    split = assign(dataset, small_config)
    frame = dataset.assign(split=split)
    anomalies = frame[frame["is_anomaly"]]
    assert (anomalies.groupby("episode_id")["split"].nunique() == 1).all()
    sessions = frame[frame["_session"].notna() & ~frame["is_anomaly"]]
    assert (sessions.groupby("_session")["split"].nunique() == 1).all()


def test_splits_are_in_time_order_and_train_is_normal_only(
    small_config: dict[str, Any], small_build: dict[str, Any]
) -> None:
    splits: dict[str, pd.DataFrame] = small_build["splits"]
    assert list(splits) == list(SPLITS)
    assert not splits["train"]["is_anomaly"].any()
    train_end, val_end = synthetic_bounds(small_config)
    # a unit belongs where its FIRST row is: sessions that start before a bound may end after it
    starts = {name: frame.groupby("_session")["_t"].min() for name, frame in splits.items()}
    assert (starts["train"] < train_end).all()
    assert ((starts["validation"] >= train_end) & (starts["validation"] < val_end)).all()
    assert (starts["test"] >= val_end).all()
    for name in ("validation", "test"):
        for scenario in REQUIRED_SCENARIOS:
            assert (splits[name]["anomaly_type"] == scenario).any()
    assert small_build["excluded"] == 0
    total = sum(len(f) for f in splits.values())
    assert total == len(small_build["dataset"])


def test_train_contamination_keeps_anomalies_in_train(small_config: dict[str, Any]) -> None:
    from pipeline.combine import combine
    from pipeline.common import colombo_offset
    from pipeline.features_context import add_context

    config = copy.deepcopy(small_config)
    config["splits"]["train_contamination"] = 0.25
    events, _ = synthesize(config)
    dataset = combine(add_context(events), colombo_offset(config))
    split = assign(dataset, config)
    train = dataset[split == "train"]
    assert train["is_anomaly"].any()
    assert (split != "excluded").all()
    # the same rows with contamination 0: the train anomalies are left out, never kept
    config["splits"]["train_contamination"] = 0.0
    split = assign(dataset, config)
    assert (split == "excluded").sum() == int(train["is_anomaly"].sum())


def test_real_rows_split_by_their_own_time_span(small_config: dict[str, Any]) -> None:
    hours = range(10)
    dataset = pd.DataFrame(
        {
            "is_anomaly": [False] * 10,
            "episode_id": [None] * 10,
            "_session": [f"s{h}" for h in hours],
            "source": ["real"] * 10,
            "_seq": list(hours),
            "_t": [h * 3_600_000 for h in hours],
        }
    )
    split = assign(dataset, small_config)
    assert split.tolist() == ["train"] * 6 + ["validation"] * 2 + ["test"] * 2
    # a row without a session is its own unit
    dataset.loc[0, "_session"] = None
    assert assign(dataset, small_config).iloc[0] == "train"
