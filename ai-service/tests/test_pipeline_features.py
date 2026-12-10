"""Point-in-time context features on a hand-made event sequence (features_context.py)."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import numpy as np
import pandas as pd
import pytest

from pipeline.common import EVENT_COLUMNS, HOUR_MS, LABEL_COLUMNS, to_ms
from pipeline.features_context import add_context, credential_counts, window_counts, window_distinct
from pipeline.validate import naive_features

T0 = to_ms(datetime(2026, 12, 1, 4, 0, tzinfo=UTC))  # 09:30 Colombo
MINUTE = 60_000


def frame_of(events: list[dict[str, Any]], source: str = "real") -> pd.DataFrame:
    """Events as the pipeline's event frame; `seq` = list order."""
    rows = []
    for seq, fields in enumerate(events):
        row: dict[str, Any] = dict.fromkeys(EVENT_COLUMNS)
        row.update({"reason_codes": (), "org": "org-a", "session": f"s{seq}"})
        row.update(fields)
        row.update({"source": source, "is_anomaly": False, "anomaly_type": None})
        row.update({"episode_id": None, "seq": seq})
        row["occurred_at"] = datetime.fromtimestamp(row["_t"] / 1000, tz=UTC)
        rows.append(row)
    return pd.DataFrame(rows, columns=[*EVENT_COLUMNS, *LABEL_COLUMNS, "_t", "seq"], dtype=object)


def ev(t: int, event_type: str, **fields: Any) -> dict[str, Any]:
    return {"_t": t, "event_type": event_type, **fields}


def test_window_counts_include_the_event_itself_and_end_the_window_exclusively() -> None:
    t = np.array([0, 10, 10, HOUR_MS, HOUR_MS + 10], dtype=np.int64)
    flags = np.array([True, True, False, True, True])
    # (t - 1 h, t]: the event at 0 is out of the window of HOUR_MS (exclusive start)
    assert window_counts(t, flags, HOUR_MS).tolist() == [1, 2, 2, 2, 2]


def test_window_distinct_ignores_nulls_and_can_stay_in_the_utc_day() -> None:
    day = 86_400_000
    t = np.array([day - 2 * MINUTE, day - MINUTE, day, day + MINUTE], dtype=np.int64)
    keys = ["a", None, "b", "a"]
    assert window_distinct(t, keys, HOUR_MS).tolist() == [1, 1, 2, 2]
    assert window_distinct(t, keys, HOUR_MS, same_utc_day=True).tolist() == [1, 1, 1, 2]


HAND_MADE = [
    ev(T0, "session_created", session="s1"),
    ev(T0 + MINUTE, "request_retrieved", session="s1", network_hint="h1", device_unrecognised=True),
    ev(T0 + 2 * MINUTE, "rejected", session="s1", network_hint="h1", reason_codes=("wrong_nonce",)),
    # two events in the SAME millisecond: the first never sees the second
    ev(T0 + 3 * MINUTE, "session_created", session="s2"),
    ev(T0 + 3 * MINUTE, "session_created", session="s3"),
    ev(T0 + 4 * MINUTE, "verified", session="s2", network_hint="h2", device_unrecognised=False),
    ev(T0 + 5 * MINUTE, "submission_refused", session=None),
    ev(T0 + 6 * MINUTE, "request_fetch_limit_exceeded", session="s3", network_hint="h1"),
    ev(
        T0 + 7 * MINUTE, "rejected", session="s3", network_hint="h1", reason_codes=("status_stale",)
    ),
    # another organisation: never counted for org-a
    ev(T0 + 8 * MINUTE, "session_created", org="org-b", session="s9", network_hint="h1"),
    # no organisation (a refusal before the session was known)
    ev(T0 + 9 * MINUTE, "submission_refused", org=None, session=None),
    # one hour after the first session: s1's events left the 1 h window, not the 24 h one
    ev(T0 + HOUR_MS + 2 * MINUTE, "verified", session="s4", network_hint="h1"),
]


@pytest.fixture
def featured() -> pd.DataFrame:
    return add_context(frame_of(HAND_MADE))


def test_hand_made_sequence_gives_the_expected_features(featured: pd.DataFrame) -> None:
    columns = [
        "org_sessions_1h",
        "org_failures_1h",
        "org_refusals_1h",
        "org_failure_rate_24h",
        "org_wrong_nonce_1h",
        "org_status_stale_1h",
        "org_fetch_limit_exceeded_1h",
        "org_distinct_network_hints_1h",
        "org_unrecognised_device_1h",
        "network_hint_sessions_1h",
    ]
    got = [[row[c] for c in columns] for row in featured.to_dict("records")]
    assert got == [
        [1, 0, 0, 0.0, 0, 0, 0, 0, 0, None],
        [1, 0, 0, 0.0, 0, 0, 0, 1, 1, 1],
        [1, 1, 0, 1.0, 1, 0, 0, 1, 1, 1],
        [2, 1, 0, 1.0, 1, 0, 0, 1, 1, None],  # s2: does not see s3 (same ms, written later)
        [3, 1, 0, 1.0, 1, 0, 0, 1, 1, None],
        [3, 1, 0, 0.5, 1, 0, 0, 2, 1, 1],
        [3, 1, 1, 0.5, 1, 0, 0, 2, 1, None],
        [3, 1, 1, 0.5, 1, 0, 1, 2, 1, 2],
        [3, 2, 1, 0.6667, 1, 1, 1, 2, 1, 2],
        [1, 0, 0, 0.0, 0, 0, 0, 1, 0, 3],  # org-b: its own window; the hint is shared
        [0, 0, 0, 0.0, 0, 0, 0, 0, 0, None],  # no organisation
        # (T0 + 2 min, T0 + 62 min]: s1's events left the 1 h window (its start is exclusive); the
        # 24 h rate still counts both rejections
        [2, 1, 1, 0.5, 0, 1, 1, 2, 0, 3],
    ]


def test_features_never_read_a_later_event(featured: pd.DataFrame) -> None:
    """Every hand-made row recomputed naively equals the sliding-window value; adding events
    AFTER the sequence changes no earlier row."""
    for position in range(len(featured)):
        expected = naive_features(featured, position)
        row = featured.iloc[position]
        assert {k: row[k] for k in expected} == expected
    longer = add_context(
        frame_of([*HAND_MADE, ev(T0 + HOUR_MS + 3 * MINUTE, "rejected", session="s5")])
    )
    columns = [c for c in featured.columns if c.startswith(("org_", "network_hint_sessions"))]
    pd.testing.assert_frame_equal(
        longer[columns].iloc[: len(featured)].reset_index(drop=True),
        featured[columns].reset_index(drop=True),
    )


def test_unsorted_input_is_sorted_and_duplicate_order_refused() -> None:
    shuffled = frame_of(HAND_MADE).iloc[::-1]
    assert add_context(shuffled)["seq"].tolist() == list(range(len(HAND_MADE)))
    broken = frame_of(HAND_MADE[:2])
    broken["seq"] = [0, 0]
    broken["_t"] = [T0, T0]
    with pytest.raises(ValueError, match="sorted"):
        add_context(broken)


def test_sources_are_featured_separately() -> None:
    both = pd.concat(
        [frame_of(HAND_MADE[:3], "real"), frame_of(HAND_MADE[:3], "synthetic")], ignore_index=True
    )
    featured = add_context(both)
    real = featured[featured["source"] == "real"]["org_sessions_1h"].tolist()
    assert real == featured[featured["source"] == "synthetic"]["org_sessions_1h"].tolist()
    assert real == [1, 1, 1]


def test_credential_counts_count_presentations_of_one_credential_across_verifiers() -> None:
    frame = frame_of(
        [
            ev(T0, "verified", org="org-a"),
            ev(T0 + MINUTE, "verified", org="org-b"),
            ev(T0 + 2 * MINUTE, "rejected", org="org-b"),
            ev(T0 + 3 * MINUTE, "rejected", org="org-c"),  # not identified: no counts
            # (T0 + 1 min, T0 + 61 min]: the first two left the hour (the start is exclusive)
            ev(T0 + HOUR_MS + MINUTE, "verified", org="org-a"),
            ev(T0 + 4 * MINUTE, "verified", org="org-a"),  # another credential
        ]
    )
    frame["_credential"] = ["c1", "c1", "c1", "c1", "c1", "c2"]
    frame["_identified"] = [True, True, True, False, True, True]
    counted = credential_counts(frame)
    assert counted["credential_verifications_1h"].tolist() == [1, 2, 3, None, 2, 1]
    assert counted["credential_distinct_verifiers_1h"].tolist() == [1, 2, 2, None, 2, 1]
