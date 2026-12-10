"""Episode-based, time-aware splits (Decision 074, docs/ai/dataset-v1.md §7).

The unit of assignment is a whole episode (every row of one anomaly episode) or, for normal traffic,
a whole session (rows without a session go by their own time). A unit goes to the split whose time
segment holds its FIRST row, so no episode and no session is ever cut in two. Segments: synthetic
rows by the config period's days (train first, then validation, then test: the generator places
anomaly episodes in the validation and test days, and a train_contamination share in train); real
rows by their own time span with the same shares. train keeps normal units only unless
train_contamination > 0; an anomaly unit that falls in train otherwise is left out of every split
(counted in the manifest as excluded).
"""

from __future__ import annotations

from typing import Any

import pandas as pd

from pipeline.common import DAY_MS, period_start, to_ms

SPLITS = ("train", "validation", "test")


def _bounds(config: dict[str, Any], start_ms: int, end_ms: int) -> tuple[int, int]:
    shares = config["splits"]
    span = end_ms - start_ms
    return (
        start_ms + round(span * float(shares["train"])),
        start_ms + round(span * (float(shares["train"]) + float(shares["validation"]))),
    )


def synthetic_bounds(config: dict[str, Any]) -> tuple[int, int]:
    """The generator's own day boundaries (synthesize.Generator.split_days)."""
    days = int(config["period"]["days"])
    start = to_ms(period_start(config))
    train_days = round(days * float(config["splits"]["train"]))
    val_days = round(days * float(config["splits"]["validation"]))
    return start + train_days * DAY_MS, start + (train_days + val_days) * DAY_MS


def assign(dataset: pd.DataFrame, config: dict[str, Any]) -> pd.Series:
    """The split of every row ('train' | 'validation' | 'test' | 'excluded'), by unit."""
    keep_train_anomalies = float(config["splits"].get("train_contamination", 0.0)) > 0
    unit = [
        f"ep:{e}" if a else (f"ses:{src}:{s}" if s is not None else f"row:{src}:{q}")
        for a, e, s, src, q in zip(
            dataset["is_anomaly"],
            dataset["episode_id"],
            dataset["_session"],
            dataset["source"],
            dataset["_seq"],
            strict=True,
        )
    ]
    frame = pd.DataFrame(
        {"unit": unit, "t": dataset["_t"], "source": dataset["source"], "a": dataset["is_anomaly"]}
    )
    first = frame.groupby("unit", sort=False).agg(
        t=("t", "min"), source=("source", "first"), a=("a", "first")
    )
    bounds: dict[str, tuple[int, int]] = {"synthetic": synthetic_bounds(config)}
    real = frame[frame["source"] == "real"]
    if len(real):
        bounds["real"] = _bounds(config, int(real["t"].min()), int(real["t"].max()) + 1)
    chosen: dict[str, str] = {}
    for name, row in first.iterrows():
        train_end, val_end = bounds[str(row["source"])]
        split = "train" if row["t"] < train_end else "validation" if row["t"] < val_end else "test"
        if split == "train" and row["a"] and not keep_train_anomalies:
            split = "excluded"
        chosen[str(name)] = split
    return pd.Series([chosen[u] for u in unit], index=dataset.index, name="split")
