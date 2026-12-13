"""Validation of a dataset: any error fails the run (docs/ai/dataset-v1.md §6).

- every row is a valid request of the dataset's contract version (1.1 or 1.2; the service's own
  pydantic models, which
  tests/test_contract_parity.py holds equal to the JSON Schemas) plus label rules;
- no duplicate rows; labels consistent (anomaly_type and episode_id exactly on anomalies);
- every required scenario has at least the configured episodes and rows, and appears in validation
  and test;
- the anomaly share is inside the configured band;
- point in time: a sample of rows recomputed NAIVELY (a plain filter over the whole event frame, no
  sliding window) must equal the features the pipeline computed;
- real vs synthetic: summary statistics and the two-sample Kolmogorov-Smirnov statistic per key
  feature (a report, not a pass / fail: real traffic is tiny and not representative yet).
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from pydantic import ValidationError

from app.schemas import ContractVersion, ScoreRequest
from pipeline.common import (
    COMPUTED_CONTEXT_FIELDS,
    DAY_MS,
    HOUR_MS,
    REQUIRED_SCENARIOS,
    contract_context_fields,
    contract_event_fields,
    dataset_columns,
)


class Report:
    """Errors (fail the run) and facts (go to validation-report.md)."""

    def __init__(self) -> None:
        self.errors: list[str] = []
        self.facts: dict[str, Any] = {}

    def error(self, message: str) -> None:
        self.errors.append(message)

    @property
    def ok(self) -> bool:
        return not self.errors


def request_of(row: dict[str, Any], version: ContractVersion = "1.1") -> dict[str, Any]:
    """A dataset row as a score request of that contract version."""
    event = {name: row[name] for name in contract_event_fields(version)}
    codes = event["reason_codes"]
    event["reason_codes"] = list(codes) if isinstance(codes, list | tuple) else []
    return {
        "contract_version": version,
        "event": event,
        "context": {name: row[name] for name in contract_context_fields(version)},
    }


def check_contract(dataset: pd.DataFrame, report: Report, version: ContractVersion = "1.1") -> None:
    invalid = 0
    first: str | None = None
    columns = list(dataset_columns(version))
    records: list[dict[str, Any]] = dataset[columns].to_dict("records")  # type: ignore[assignment]
    older = 0
    for position, row in enumerate(records):
        problem: str | None = None
        # A real event recorded before event schema version 4 has no stored distinct-credential
        # count (the credential hashes never leave the backend, so it cannot be recomputed): it is
        # the 1.1 request it was, and the feature transformer treats the count as missing, exactly
        # as it does for a live 1.1 request (docs/ai/features-v1.md §5).
        as_version: ContractVersion = version
        if (
            version == "1.2"
            and row.get("source") == "real"
            and row["org_distinct_credentials_1h"] is None
        ):
            as_version = "1.1"
            older += 1
        try:
            ScoreRequest.model_validate(request_of(row, as_version))
        except ValidationError as exc:
            where = ".".join(str(p) for p in exc.errors()[0]["loc"]) or "(row)"
            problem = f"{where} ({exc.errors()[0]['type']})"
        else:
            # the backend's guarantee the schema cannot express
            cv, cd = row["credential_verifications_1h"], row["credential_distinct_verifiers_1h"]
            if (cv is None) != (cd is None) or (cv is not None and cd > cv):
                problem = "credential counts inconsistent"
        if problem is not None:
            invalid += 1
            first = first or f"row {position + 1}: {problem}"
    report.facts["contract_invalid_rows"] = invalid
    if version == "1.2":
        report.facts["real_rows_before_distinct_count"] = older
    if invalid:
        report.error(f"{invalid} rows are not valid contract {version} requests; first: {first}")


def check_labels(dataset: pd.DataFrame, report: Report) -> None:
    columns = [str(c) for c in dataset.columns if not str(c).startswith("_")]
    hashable = dataset[columns].copy()
    hashable["reason_codes"] = ["|".join(c) if c else "" for c in hashable["reason_codes"]]
    duplicates = int(hashable.duplicated().sum())
    report.facts["duplicate_rows"] = duplicates
    if duplicates:
        report.error(f"{duplicates} duplicate rows")
    for column in ("occurred_at", "source", "is_anomaly"):
        if dataset[column].isna().any():
            report.error(f"null values in {column}")
    bad = dataset[
        (dataset["is_anomaly"] & (dataset["anomaly_type"].isna() | dataset["episode_id"].isna()))
        | (
            ~dataset["is_anomaly"]
            & (dataset["anomaly_type"].notna() | dataset["episode_id"].notna())
        )
    ]
    if len(bad):
        report.error(f"{len(bad)} rows with labels that do not match is_anomaly")
    if not set(dataset["source"]).issubset({"real", "synthetic"}):
        report.error("unknown source values")


def check_scenarios(dataset: pd.DataFrame, config: dict[str, Any], report: Report) -> None:
    rules = config["validation"]
    anomalies = dataset[dataset["is_anomaly"]]
    per: dict[str, dict[str, int]] = {}
    for name, group in anomalies.groupby("anomaly_type"):
        per[str(name)] = {"episodes": int(group["episode_id"].nunique()), "rows": len(group)}
    report.facts["scenarios"] = per
    for name in REQUIRED_SCENARIOS:
        got = per.get(name, {"episodes": 0, "rows": 0})
        if got["episodes"] < int(rules["min_episodes_per_scenario"]):
            report.error(f"{name}: {got['episodes']} episodes, fewer than the minimum")
        if got["rows"] < int(rules["min_rows_per_scenario"]):
            report.error(f"{name}: {got['rows']} rows, fewer than the minimum")
    share = len(anomalies) / len(dataset) if len(dataset) else 0.0
    report.facts["anomaly_share"] = round(share, 4)
    low, high = rules["anomaly_share"]
    if not low <= share <= high:
        report.error(f"anomaly share {share:.4f} outside [{low}, {high}]")


def check_splits(splits: dict[str, pd.DataFrame], config: dict[str, Any], report: Report) -> None:
    minimum = int(config["validation"]["min_episodes_per_split"])
    seen: dict[str, str] = {}
    for split, frame in splits.items():
        for episode in frame.loc[frame["is_anomaly"], "episode_id"].unique():
            if episode in seen and seen[episode] != split:
                report.error(f"episode {episode} is in two splits")
            seen[str(episode)] = split
        if split == "train" and float(config["splits"].get("train_contamination", 0.0)) == 0.0:
            if frame["is_anomaly"].any():
                report.error("train holds anomalies while train_contamination is 0")
            continue
        if split in ("validation", "test"):
            for name in REQUIRED_SCENARIOS:
                episodes = frame.loc[frame["anomaly_type"] == name, "episode_id"].nunique()
                if episodes < minimum:
                    report.error(f"{name}: {episodes} episodes in {split}, fewer than {minimum}")


# --- point in time --------------------------------------------------------------------------------


def naive_features(events: pd.DataFrame, position: int) -> dict[str, Any]:
    """The context of one event by brute force: filter the whole frame (same source) to the
    event's past, (occurred_at, seq) <= its own, inside each window. Independent of
    features_context's sliding windows."""
    row = events.iloc[position]
    t, seq = int(row["_t"]), int(row["seq"])
    same = events[events["source"] == row["source"]]
    same = same[(same["_t"] > t - 24 * HOUR_MS) & (same["_t"] <= t)]
    past = same[(same["_t"] < t) | ((same["_t"] == t) & (same["seq"] <= seq))]
    hour = past[past["_t"] > t - HOUR_MS]
    day = past[past["_t"] > t - 24 * HOUR_MS]
    out: dict[str, Any] = {}
    org = row["org"]
    if org is None:
        for name in COMPUTED_CONTEXT_FIELDS:
            out[name] = 0
        out["org_failure_rate_24h"] = 0.0
        out["org_seconds_since_last_session"] = None
    else:
        # the latest session_created of the organisation strictly before the event (any age)
        created = events[
            (events["source"] == row["source"])
            & (events["org"] == org)
            & (events["event_type"] == "session_created")
        ]
        before = created[(created["_t"] < t) | ((created["_t"] == t) & (created["seq"] < seq))]
        out["org_seconds_since_last_session"] = (
            min((t - int(before["_t"].max())) // 1000, 315_360_000) if len(before) else None
        )
        own = hour[hour["org"] == org]
        own_day = day[day["org"] == org]
        rejected = own[own["event_type"] == "rejected"]
        out["org_sessions_1h"] = int((own["event_type"] == "session_created").sum())
        out["org_failures_1h"] = len(rejected)
        out["org_refusals_1h"] = int((own["event_type"] == "submission_refused").sum())
        r24 = int((own_day["event_type"] == "rejected").sum())
        v24 = int((own_day["event_type"] == "verified").sum())
        out["org_failure_rate_24h"] = round(r24 / (r24 + v24), 4) if r24 + v24 else 0.0
        out["org_wrong_nonce_1h"] = int(sum("wrong_nonce" in c for c in rejected["reason_codes"]))
        out["org_status_stale_1h"] = int(sum("status_stale" in c for c in rejected["reason_codes"]))
        out["org_fetch_limit_exceeded_1h"] = int(
            (own["event_type"] == "request_fetch_limit_exceeded").sum()
        )
        out["org_distinct_network_hints_1h"] = int(own["network_hint"].dropna().nunique())
        out["org_unrecognised_device_1h"] = int(sum(v is True for v in own["device_unrecognised"]))
    hint = row["network_hint"]
    if hint is None:
        out["network_hint_sessions_1h"] = None
    else:
        day_start = (t // DAY_MS) * DAY_MS
        with_hint = hour[(hour["network_hint"] == hint) & (hour["_t"] >= day_start)]
        out["network_hint_sessions_1h"] = int(with_hint["session"].dropna().nunique())
    return out


def point_in_time_check(
    events: pd.DataFrame, config: dict[str, Any], report: Report, seed: int
) -> None:
    sample_size = min(int(config["validation"]["point_in_time_sample"]), len(events))
    rng = np.random.Generator(np.random.PCG64(seed))
    positions = sorted(int(p) for p in rng.choice(len(events), size=sample_size, replace=False))
    mismatches = 0
    for position in positions:
        expected = naive_features(events, position)
        row = events.iloc[position]
        for name, value in expected.items():
            got = row[name]
            got = None if got is None or (isinstance(got, float) and math.isnan(got)) else got
            if got != value:
                mismatches += 1
                break
    report.facts["point_in_time"] = {"sampled": sample_size, "mismatches": mismatches}
    if mismatches:
        report.error(f"point in time: {mismatches} of {sample_size} sampled rows differ")


# --- real vs synthetic ----------------------------------------------------------------------------


def ks_statistic(a: np.ndarray, b: np.ndarray) -> float:
    """Two-sample Kolmogorov-Smirnov D = max |F_a - F_b| (no SciPy needed)."""
    a, b = np.sort(a), np.sort(b)
    values = np.concatenate([a, b])
    fa = np.searchsorted(a, values, side="right") / len(a)
    fb = np.searchsorted(b, values, side="right") / len(b)
    return float(np.max(np.abs(fa - fb)))


def ks_p_value(d: float, n: int, m: int) -> float:
    """Asymptotic p-value of D (Kolmogorov distribution, Stephens' small-sample correction)."""
    en = math.sqrt(n * m / (n + m))
    lam = (en + 0.12 + 0.11 / en) * d
    if lam < 1e-3:
        return 1.0
    total = sum(2 * (-1) ** (k - 1) * math.exp(-2 * k * k * lam * lam) for k in range(1, 101))
    return float(min(1.0, max(0.0, total)))


def compare_real_synthetic(dataset: pd.DataFrame, config: dict[str, Any], report: Report) -> None:
    rules = config["validation"]
    normal = dataset[~dataset["is_anomaly"]]
    real, synthetic = normal[normal["source"] == "real"], normal[normal["source"] == "synthetic"]
    rows = []
    for feature in rules["ks_features"]:
        a = pd.to_numeric(real[feature], errors="coerce").dropna().to_numpy(dtype=float)
        b = pd.to_numeric(synthetic[feature], errors="coerce").dropna().to_numpy(dtype=float)
        entry: dict[str, Any] = {"feature": feature, "real_n": len(a), "synthetic_n": len(b)}
        for label, values in (("real", a), ("synthetic", b)):
            if len(values):
                entry[f"{label}_mean"] = round(float(values.mean()), 2)
                entry[f"{label}_median"] = round(float(np.median(values)), 2)
                entry[f"{label}_p95"] = round(float(np.percentile(values, 95)), 2)
        if len(a) >= int(rules["ks_min_rows"]) and len(b) >= int(rules["ks_min_rows"]):
            d = ks_statistic(a, b)
            entry["ks_d"] = round(d, 4)
            entry["ks_p"] = round(ks_p_value(d, len(a), len(b)), 4)
        rows.append(entry)
    report.facts["real_vs_synthetic"] = rows
