"""evaluation/breakdowns.py and evaluation/errors.py on hand-made sequences."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import numpy as np
import pytest

import evaluation.breakdowns as breakdowns
from evaluation.breakdowns import (
    episode_summary,
    episode_table,
    hour_band,
    is_month_end,
    per_group,
    threshold_sensitivity,
)
from evaluation.data import EvalSet
from evaluation.errors import org_in_episode, patterns, reason_counts, reasons_text, top_errors
from features.registry import FEATURE_NAMES
from model.metrics import choose_threshold, sweep

MIN = 60_000


def _ms(text: str) -> int:
    return int(datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp() * 1000)


def test_episode_detection_and_time_to_first_detection() -> None:
    # episode A: 4 events given out of time order, the 3rd in time is the first flagged;
    # episode B: never flagged; a normal row in between is ignored
    t0 = 1_000_000_000
    times = np.array([t0 + 9 * MIN, t0, t0 + 5 * MIN, t0 + 2 * MIN, t0, t0 + MIN], dtype=np.int64)
    flagged = np.array([True, False, True, False, True, False], dtype=np.bool_)
    episodes = ["A", "A", "A", "A", None, "B"]
    types = ["burst", "burst", "burst", "burst", None, "odd"]
    table = episode_table(times, flagged, episodes, types, [1.0, 1.0, 1.0, 1.0, None, 0.5])
    a, b = table
    assert a["episode_id"] == "A" and a["rows"] == 4 and a["flagged"] == 2 and a["detected"]
    assert a["events_to_detection"] == 3  # t0, t0+2, t0+5 (flagged)
    assert a["minutes_to_detection"] == pytest.approx(5.0)
    assert a["duration_minutes"] == pytest.approx(9.0)
    assert a["intensity"] == 1.0
    assert b == {
        "episode_id": "B",
        "anomaly_type": "odd",
        "intensity": 0.5,
        "rows": 1,
        "flagged": 0,
        "detected": False,
        "events_to_detection": None,
        "minutes_to_detection": None,
        "duration_minutes": 0.0,
    }
    no_intensity = episode_table(times, flagged, episodes, types)
    assert no_intensity[0]["intensity"] is None


def test_episode_summary_per_type_intensity_and_all() -> None:
    table = [
        {"anomaly_type": "x", "intensity": 0.5, "detected": True, "events_to_detection": 1,
         "minutes_to_detection": 2.0, "duration_minutes": 10.0},
        {"anomaly_type": "x", "intensity": 1.0, "detected": True, "events_to_detection": 3,
         "minutes_to_detection": 6.0, "duration_minutes": 20.0},
        {"anomaly_type": "y", "intensity": 1.0, "detected": False, "events_to_detection": None,
         "minutes_to_detection": None, "duration_minutes": 4.0},
    ]  # fmt: skip
    by_type = episode_summary(table)
    assert [r["group"] for r in by_type] == ["x", "y", "all"]
    x, y, total = by_type
    assert x["detected"]["k"] == 2 and x["median_events"] == 2.0 and x["median_minutes"] == 4.0
    assert x["max_minutes"] == 6.0
    assert y["detected"]["p"] == 0.0 and y["median_minutes"] is None and y["max_minutes"] is None
    assert total["episodes"] == 3 and total["detected"]["k"] == 2
    by_level = episode_summary(table, "intensity")
    assert [r["group"] for r in by_level] == ["0.5", "1.0", "all"]


def test_per_group_counts_fpr_on_normal_and_dr_on_anomalies() -> None:
    flagged = np.array([True, False, True, True, False, False], dtype=np.bool_)
    labels = np.array([False, False, True, True, True, False], dtype=np.bool_)
    groups = ["a", "a", "a", "b", "b", "c"]
    rows = {r["group"]: r for r in per_group(flagged, labels, groups)}
    assert rows["a"]["fpr"]["k"] == 1 and rows["a"]["fpr"]["n"] == 2
    assert rows["a"]["tpr"]["p"] == 1.0
    assert rows["b"]["tpr"]["k"] == 1 and rows["b"]["normal"] == 0 and rows["b"]["fpr"]["p"] is None
    assert rows["c"]["precision"] is None
    ordered = per_group(flagged, labels, groups, ["real", "c"])
    assert [r["group"] for r in ordered] == ["real", "c"] and ordered[0]["rows"] == 0


def test_hour_bands_and_month_end() -> None:
    assert [hour_band(h) for h in (0, 6, 7, 8, 9, 17, 18, 23)] == [
        "00-06 night", "00-06 night", "07-08 early", "07-08 early",
        "09-17 working", "09-17 working", "18-23 evening", "18-23 evening",
    ]  # fmt: skip
    assert hour_band(None) == "unknown" and hour_band(24) == "unknown"
    # Colombo is UTC+05:30: 2027-01-28 20:00 UTC is already the 29th (one of the last 3 days)
    assert is_month_end(_ms("2027-01-28T20:00:00"))
    assert not is_month_end(_ms("2027-01-28T12:00:00"))
    assert is_month_end(_ms("2027-02-26T12:00:00"))  # February: 26, 27, 28
    assert not is_month_end(_ms("2027-02-01T00:00:00"))


def test_threshold_sensitivity_uses_validation_derived_thresholds_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rng = np.random.default_rng(2)
    val_labels = rng.random(500) < 0.3
    val_scores = np.round(
        np.where(val_labels, rng.normal(0.65, 0.08, 500), rng.normal(0.45, 0.08, 500)), 4
    )
    # test scores shifted up: a threshold tuned on TEST would differ from the validation one
    test_labels = rng.random(400) < 0.3
    test_scores = np.round(
        np.where(test_labels, rng.normal(0.7, 0.08, 400), rng.normal(0.55, 0.08, 400)), 4
    )
    episodes = [f"e{i % 9}" if a else None for i, a in enumerate(test_labels)]
    seen: list[int] = []
    original = breakdowns.sweep  # type: ignore[attr-defined]

    def spy(scores: Any, labels: Any) -> Any:
        seen.append(len(scores))
        return original(scores, labels)

    monkeypatch.setattr(breakdowns, "sweep", spy)
    rows = threshold_sensitivity(val_scores, val_labels, test_scores, test_labels, episodes)
    assert seen == [500]  # one sweep, of the validation scores; never of the test scores
    for row in rows:
        expected = choose_threshold(sweep(val_scores, val_labels), row["fpr_target"])
        assert row["threshold"] == expected
        assert row["threshold"] != choose_threshold(
            sweep(test_scores, test_labels), row["fpr_target"]
        )
        assert row["validation_fpr"] <= row["fpr_target"]
        assert row["episodes_detected"]["n"] == 9
    assert [r["fpr_target"] for r in rows] == [0.005, 0.01, 0.02, 0.05]
    assert rows[0]["threshold"] >= rows[-1]["threshold"]


# --- errors ---------------------------------------------------------------------------------------


def _evalset() -> EvalSet:
    n = 6
    labels = np.array([False, False, True, True, False, False], dtype=np.bool_)
    matrix = np.zeros((n, len(FEATURE_NAMES)))
    matrix[1, FEATURE_NAMES.index("log_org_sessions_1h")] = 5.0  # an unusual value -> a reason
    t0 = 1_700_000_000_000
    times = np.array(
        [t0, t0 + 90 * MIN, t0 + 100 * MIN, t0 + 101 * MIN, t0 + 120 * MIN, t0 + 125 * MIN]
    )
    rows: dict[str, list[Any]] = {
        "occurred_at": ["x"] * n,
        "org_pseudonym": ["org_001", "org_001", "org_001", "org_002", "org_001", "org_002"],
        "template_id": ["kyc", "kyc", "age", "age", "kyc", "age"],
        "event_type": ["verified", "verified", "rejected", "verified", "verified", "verified"],
        "hour_of_day": [10, 22, 2, 3, 10, 11],
        "reason_codes": [(), (), ("wrong_nonce",), (), (), ()],
        "source": ["synthetic"] * n,
        "is_anomaly": labels.tolist(),
        "anomaly_type": [None, None, "odd", "burst", None, None],
        "episode_id": [None, None, "e1", "e2", None, None],
    }
    return EvalSet(
        name="t",
        matrix=matrix,
        labels=labels,
        types=rows["anomaly_type"],
        episodes=rows["episode_id"],
        sources=rows["source"],
        rows=rows,
        times_ms=times,
        org_profile=["bank", "bank", "bank", "telco", "bank", "telco"],
        intensity=[None, None, 0.5, 1.0, None, None],
    )


STATS = {name: {"median": 0.0, "scale": 1.0} for name in FEATURE_NAMES}


def test_top_errors_order_fields_and_reasons() -> None:
    e = _evalset()
    scores = np.array([0.7, 0.9, 0.3, 0.2, 0.7, 0.1])
    flagged = scores >= 0.6
    fps = top_errors(e, scores, flagged, "fp", 5, STATS)
    assert [r["row"] for r in fps] == [1, 0, 4]  # highest score first, ties by row order
    assert fps[0]["rank"] == 1 and fps[0]["score"] == 0.9 and fps[0]["anomaly_type"] == "normal"
    assert fps[0]["top_reason"] == "org_sessions_1h" and fps[0]["hour_band"] == "18-23 evening"
    assert fps[1]["reasons"].startswith("(none") and fps[1]["top_reason"] == ""
    assert "f_log_org_sessions_1h" in fps[0] and "is_anomaly" not in fps[0]
    fns = top_errors(e, scores, flagged, "fn", 1, STATS)
    assert [r["row"] for r in fns] == [3] and fns[0]["intensity"] == 1.0
    assert fns[0]["episode_id"] == "e2"
    rc = top_errors(e, scores, flagged, "fn", 5, STATS)
    assert rc[1]["reason_codes"] == "wrong_nonce"
    assert reasons_text([("a", 0.5), ("b", 0.25)]) == "a 0.50; b 0.25"


def test_org_in_episode_looks_back_one_hour_at_the_same_org() -> None:
    e = _evalset()
    # row 4 (org_001, 20 min after e1's event): yes; row 0 (before any anomaly): no;
    # row 5 (org_002, 24 min after e2): yes; anomaly rows are "in" their own episode
    assert org_in_episode(e).tolist() == [False, False, True, True, True, True]
    assert org_in_episode(e, window_ms=10 * MIN).tolist() == [
        False,
        False,
        True,
        True,
        False,
        False,
    ]


def test_patterns_and_reason_counts() -> None:
    e = _evalset()
    scores = np.array([0.7, 0.9, 0.3, 0.2, 0.7, 0.1])
    flagged = scores >= 0.6
    fp = patterns(e, flagged, "fp")
    assert "anomaly_type" not in fp and "intensity" not in fp
    inside = {p["value"]: p for p in fp["org_in_episode"]}
    assert inside["yes"]["errors"] == 1 and inside["yes"]["base_share"] == pytest.approx(0.5)
    assert inside["no"]["lift"] == pytest.approx((2 / 3) / 0.5)
    fn = patterns(e, flagged, "fn")
    assert "org_in_episode" not in fn
    assert {p["value"] for p in fn["intensity"]} == {"0.5", "1.0"}
    assert fn["anomaly_type"][0]["errors"] == 1
    nothing = patterns(e, np.ones(6, dtype=np.bool_), "fn")
    assert nothing["event_type"][0]["error_share"] == 0.0
    counts = reason_counts(e, flagged, "fp", STATS)
    assert counts[0] == {"field": "(none)", "count": 2, "share": pytest.approx(2 / 3)}
    assert reason_counts(e, np.ones(6, dtype=np.bool_), "fn", STATS) == []
