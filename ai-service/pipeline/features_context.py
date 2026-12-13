"""Point-in-time context features of contracts 1.1 and 1.2, recomputed from the event stream.

THE rule (docs/ai/dataset-v1.md §3): an event's features come from its own past only. Within one
source the events are ordered by (occurred_at, seq) - seq is the order of writing, so two events in
the same millisecond keep the backend's order - and the features of event i read the events j with
(occurred_at_j, seq_j) <= (occurred_at_i, seq_i) inside the window: every earlier event, plus the
event itself, never a later one. "Plus the event itself" is the contract's rule (windows END at
occurred_at, inclusive): the backend computes the features after recording the event, in the same
transaction, so a session_created event counts itself in org_sessions_1h. Nothing after the event -
not even an event in the same millisecond written after it - is ever read;
validate.point_in_time_check() recomputes a sample naively to prove it.

Windows: 1 hour = (t - 1 h, t]; org_failure_rate_24h = (t - 24 h, t]; network_hint_sessions_1h also
stays inside the event's UTC day (a hint's key changes at 00:00 UTC, Decision 063). An event without
an organisation has 0 for every org_* feature; an event without a hint has null
network_hint_sessions_1h.

Contract 1.2 (Decision 075): org_seconds_since_last_session = whole seconds from the organisation's
latest session_created strictly before the event in (occurred_at, seq) order (a session_created
event never counts itself), null without one (the organisation's first session in the stream, or
no organisation); computed here for every source (real rows too: the export's own column is not
read, like every other context feature the pipeline can recompute).

Credential counts: for real events the backend stores them (the credential's keyed hash never leaves
it); for synthetic events credential_counts() computes them the same way from the generator's hidden
credential id, which is dropped before anything is written. The same holds for
org_distinct_credentials_1h (1.2): real rows keep the backend's stored count (null for exports
before event schema version 4), synthetic rows count distinct (credential, UTC day) pairs among the
organisation's identified presentations in (t - 1 h, t], this one included: the backend counts
distinct day hashes, and a credential's hash changes at 00:00 UTC.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Hashable, Sequence

import numpy as np
import numpy.typing as npt
import pandas as pd

from pipeline.common import DAY_MS, HOUR_MS

# org_seconds_since_last_session is capped like the backend's (10 years, the contract's maximum)
MAX_SECONDS_SINCE_LAST = 315_360_000

Int64Array = npt.NDArray[np.int64]


def window_counts(times: Int64Array, flags: npt.NDArray[np.bool_], window_ms: int) -> Int64Array:
    """For each i (times ascending): how many j <= i with times[j] > times[i] - window and
    flags[j]."""
    cumulative = np.cumsum(flags.astype(np.int64))
    starts = np.searchsorted(times, times - window_ms, side="right")
    before = np.where(starts > 0, cumulative[np.maximum(starts - 1, 0)], 0)
    return (cumulative - before).astype(np.int64)


def window_distinct(
    times: Int64Array,
    keys: Sequence[Hashable | None],
    window_ms: int,
    *,
    same_utc_day: bool = False,
) -> Int64Array:
    """For each i: distinct non-null keys among j <= i with times[j] > times[i] - window (and, with
    same_utc_day, times[j] on the UTC day of times[i])."""
    counter: Counter[Hashable] = Counter()
    result = np.zeros(len(times), dtype=np.int64)
    left = 0
    for i in range(len(times)):
        key = keys[i]
        if key is not None:
            counter[key] += 1
        start = times[i] - window_ms  # exclusive
        if same_utc_day:
            start = max(start, (times[i] // DAY_MS) * DAY_MS - 1)
        while times[left] <= start:
            old = keys[left]
            if old is not None:
                counter[old] -= 1
                if counter[old] == 0:
                    del counter[old]
            left += 1
        result[i] = len(counter)
    return result


def seconds_since_last(times: Int64Array, created: npt.NDArray[np.bool_]) -> list[int | None]:
    """For each i (in (time, seq) order): whole seconds from the latest j < i with created[j] to
    times[i], capped at MAX_SECONDS_SINCE_LAST; None when there is no such j. Row i never counts
    itself."""
    out: list[int | None] = []
    last: int | None = None
    for i in range(len(times)):
        at = int(times[i])
        out.append(None if last is None else min((at - last) // 1000, MAX_SECONDS_SINCE_LAST))
        if created[i]:
            last = at
    return out


def _times(frame: pd.DataFrame) -> Int64Array:
    return np.asarray(frame["_t"].to_numpy(), dtype=np.int64)


def _check_order(frame: pd.DataFrame) -> None:
    order = frame[["_t", "seq"]].to_numpy()
    if len(order) > 1:
        t, s = order[:, 0], order[:, 1]
        bad = (t[1:] < t[:-1]) | ((t[1:] == t[:-1]) & (s[1:] <= s[:-1]))
        if bad.any():
            raise ValueError("events must be sorted by (occurred_at, seq) with unique seq")


def _per_group(frame: pd.DataFrame, column: str, compute: object, default: object) -> list[object]:
    """compute(sub_frame) for each non-null value of `column`, results in frame order; `default`
    for the rest."""
    out: list[object] = [default] * len(frame)
    values = frame[column].to_numpy(dtype=object)
    groups: dict[Hashable, list[int]] = {}
    for position, value in enumerate(values):
        if value is not None:
            groups.setdefault(value, []).append(position)
    for idx in groups.values():
        sub = frame.iloc[idx]
        results = compute(sub)  # type: ignore[operator]
        for at, result in zip(idx, results, strict=True):
            out[at] = result
    return out


def add_context(events: pd.DataFrame) -> pd.DataFrame:
    """The frame with the ten computed context columns, per source; sorted by (source, occurred_at,
    seq)."""
    parts = []
    for _, frame in events.groupby("source", sort=True):
        parts.append(_add_context_one_source(frame.sort_values(["_t", "seq"], kind="stable")))
    return pd.concat(parts, ignore_index=True) if parts else events.copy()


def _org_features(sub: pd.DataFrame) -> list[dict[str, object]]:
    t = _times(sub)
    types = sub["event_type"].to_numpy(dtype=object)
    codes = sub["reason_codes"].to_numpy(dtype=object)
    rejected = types == "rejected"
    verified = types == "verified"
    rej24 = window_counts(t, rejected, 24 * HOUR_MS)
    ver24 = window_counts(t, verified, 24 * HOUR_MS)
    with np.errstate(divide="ignore", invalid="ignore"):
        rate = np.where(rej24 + ver24 > 0, rej24 / np.maximum(rej24 + ver24, 1), 0.0)
    wrong_nonce = np.array([r and "wrong_nonce" in c for r, c in zip(rejected, codes, strict=True)])
    stale = np.array([r and "status_stale" in c for r, c in zip(rejected, codes, strict=True)])
    unrecognised = np.array([v is True for v in sub["device_unrecognised"].to_numpy(dtype=object)])
    since_last = seconds_since_last(t, types == "session_created")
    columns = {
        "org_sessions_1h": window_counts(t, types == "session_created", HOUR_MS),
        "org_failures_1h": window_counts(t, rejected, HOUR_MS),
        "org_refusals_1h": window_counts(t, types == "submission_refused", HOUR_MS),
        "org_wrong_nonce_1h": window_counts(t, wrong_nonce, HOUR_MS),
        "org_status_stale_1h": window_counts(t, stale, HOUR_MS),
        "org_fetch_limit_exceeded_1h": window_counts(
            t, types == "request_fetch_limit_exceeded", HOUR_MS
        ),
        "org_distinct_network_hints_1h": window_distinct(
            t, list(sub["network_hint"].to_numpy(dtype=object)), HOUR_MS
        ),
        "org_unrecognised_device_1h": window_counts(t, unrecognised, HOUR_MS),
    }
    rows: list[dict[str, object]] = []
    for i in range(len(sub)):
        row: dict[str, object] = {name: int(values[i]) for name, values in columns.items()}
        row["org_failure_rate_24h"] = round(float(rate[i]), 4)
        row["org_seconds_since_last_session"] = since_last[i]
        rows.append(row)
    return rows


ORG_FEATURES = (
    "org_sessions_1h",
    "org_failures_1h",
    "org_refusals_1h",
    "org_failure_rate_24h",
    "org_wrong_nonce_1h",
    "org_status_stale_1h",
    "org_fetch_limit_exceeded_1h",
    "org_distinct_network_hints_1h",
    "org_unrecognised_device_1h",
)


def _add_context_one_source(frame: pd.DataFrame) -> pd.DataFrame:
    frame = frame.reset_index(drop=True)
    _check_order(frame)
    zeros: dict[str, object] = {name: 0 for name in ORG_FEATURES}
    zeros["org_failure_rate_24h"] = 0.0
    zeros["org_seconds_since_last_session"] = None
    org_rows = _per_group(frame, "org", _org_features, zeros)
    out = frame.copy()
    for name in ORG_FEATURES:
        out[name] = [row[name] for row in org_rows]  # type: ignore[index]
    out["org_seconds_since_last_session"] = pd.Series(  # object: None stays None
        [row["org_seconds_since_last_session"] for row in org_rows],  # type: ignore[index]
        index=out.index,
        dtype=object,
    )

    def hint_sessions(sub: pd.DataFrame) -> list[int]:
        return [
            int(v)
            for v in window_distinct(
                _times(sub), list(sub["session"].to_numpy(dtype=object)), HOUR_MS, same_utc_day=True
            )
        ]

    out["network_hint_sessions_1h"] = pd.Series(  # object: None stays None, not NaN
        _per_group(frame, "network_hint", hint_sessions, None), index=out.index, dtype=object
    )
    return out


def credential_counts(frame: pd.DataFrame) -> pd.DataFrame:
    """Synthetic only: credential_verifications_1h / credential_distinct_verifiers_1h from the
    hidden `_credential` column of identified presentations (`_identified`), per source, the
    backend's way: presentations of the same credential in (t - 1 h, t], this one included, any
    verifier."""
    out = frame.copy()
    verifications: list[object] = [None] * len(out)
    verifiers: list[object] = [None] * len(out)
    identified = out["_identified"].to_numpy(dtype=object)
    credentials = out["_credential"].to_numpy(dtype=object)
    groups: dict[tuple[object, object], list[int]] = {}
    for position, (source, credential, flag) in enumerate(
        zip(out["source"].to_numpy(dtype=object), credentials, identified, strict=True)
    ):
        if flag is True and credential is not None:
            groups.setdefault((source, credential), []).append(position)
    times = np.asarray(out["_t"].to_numpy(), dtype=np.int64)
    orgs = out["org"].to_numpy(dtype=object)
    for idx in groups.values():
        t = times[idx]
        counts = window_counts(t, np.ones(len(idx), dtype=bool), HOUR_MS)
        distinct = window_distinct(t, [orgs[i] for i in idx], HOUR_MS)
        for k, position in enumerate(idx):
            verifications[position] = int(counts[k])
            verifiers[position] = int(distinct[k])
    out["credential_verifications_1h"] = pd.Series(verifications, index=out.index, dtype=object)
    out["credential_distinct_verifiers_1h"] = pd.Series(verifiers, index=out.index, dtype=object)
    out["org_distinct_credentials_1h"] = org_distinct_credentials(out)
    return out


def org_distinct_credentials(frame: pd.DataFrame) -> pd.Series:
    """Synthetic only (contract 1.2): for every event, distinct (credential, UTC day) pairs among
    the organisation's identified presentations (`_identified`: verified, rejected) in
    (t - 1 h, t], the event itself included, per source; 0 without an organisation. The frame
    must be in (_t, seq) order within each source. The backend counts distinct day hashes in
    credential_activity: one credential presented on both sides of 00:00 UTC counts twice, here
    too."""
    counts: list[object] = [0] * len(frame)
    times = np.asarray(frame["_t"].to_numpy(), dtype=np.int64)
    identified = frame["_identified"].to_numpy(dtype=object)
    credentials = frame["_credential"].to_numpy(dtype=object)
    groups: dict[tuple[object, object], list[int]] = {}
    sources = frame["source"].to_numpy(dtype=object)
    orgs = frame["org"].to_numpy(dtype=object)
    for position, (source, org) in enumerate(zip(sources, orgs, strict=True)):
        if org is not None:
            groups.setdefault((source, org), []).append(position)
    for idx in groups.values():
        keys: list[Hashable | None] = [
            (credentials[i], int(times[i]) // DAY_MS)
            if identified[i] is True and credentials[i] is not None
            else None
            for i in idx
        ]
        distinct = window_distinct(times[idx], keys, HOUR_MS)
        for k, position in enumerate(idx):
            counts[position] = int(distinct[k])
    return pd.Series(counts, index=frame.index, dtype=object)
