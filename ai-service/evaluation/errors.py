"""Error analysis: the worst false positives and false negatives, and where errors concentrate.

- top_errors(): the N false positives with the HIGHEST scores (normal events the model is most
  sure about) and the N false negatives with the LOWEST scores (anomalies it is most sure are
  normal), ties by row order. Each with its raw contract fields, its 24 engineered features, the
  score and the APPROXIMATE reasons of model/core.py (robust z against the train medians; not
  the forest's own explanation, docs/ai/model-iforest-v1.md §2.8).
- patterns(): every FP (or FN) counted by template, event type, hour band, organisation profile,
  scenario, intensity and (FP) whether the organisation had an anomaly episode in the hour before,
  with the share of that value among ALL normal (or anomaly) rows: a value whose error share is
  well above its base share is where the errors concentrate (lift > 1).
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping, Sequence
from typing import Any, Final, Literal

import numpy as np

from features.registry import FEATURE_NAMES
from model.core import robust_reasons

from .breakdowns import hour_band
from .data import EvalSet
from .metrics import BoolArray, FloatArray

Kind = Literal["fp", "fn"]
LABEL_FIELDS: Final = ("source", "is_anomaly", "anomaly_type", "episode_id")
PATTERN_KEYS: Final = (
    "template_id",
    "event_type",
    "hour_band",
    "org_profile",
    "anomaly_type",
    "org_in_episode",
)
# the context windows of the contract are one hour: an org's counts carry an episode for that long
EPISODE_WINDOW_MS: Final = 3_600_000


def org_in_episode(evalset: EvalSet, window_ms: int = EPISODE_WINDOW_MS) -> BoolArray:
    """True for a row whose organisation had an anomaly event in the `window_ms` before it (or at
    the same time). A normal event there shares the org-level context counts (failures, stale
    statuses, sessions in the last hour) with the episode, so it can look anomalous."""
    orgs = [str(o) for o in evalset.rows["org_pseudonym"]]
    times = evalset.times_ms
    by_org: dict[str, list[int]] = {}
    for i in np.flatnonzero(evalset.labels).tolist():
        by_org.setdefault(orgs[i], []).append(int(times[i]))
    sorted_times = {o: np.sort(np.array(v, dtype=np.int64)) for o, v in by_org.items()}
    out = np.zeros(len(evalset), dtype=np.bool_)
    for i, org in enumerate(orgs):
        anomaly_times = sorted_times.get(org)
        if anomaly_times is None:
            continue
        t = int(times[i])
        k = int(np.searchsorted(anomaly_times, t, side="right"))
        out[i] = k > 0 and t - int(anomaly_times[k - 1]) <= window_ms
    return out


def _mask(evalset: EvalSet, flagged: BoolArray, kind: Kind) -> BoolArray:
    out: BoolArray = (flagged & ~evalset.labels) if kind == "fp" else (~flagged & evalset.labels)
    return out


def reasons_text(reasons: Sequence[tuple[str, float]]) -> str:
    return (
        "; ".join(f"{field} {share:.2f}" for field, share in reasons) or "(none: all within 1 IQR)"
    )


def top_errors(
    evalset: EvalSet,
    scores: FloatArray,
    flagged: BoolArray,
    kind: Kind,
    n: int,
    reason_stats: Mapping[str, Mapping[str, float]],
) -> list[dict[str, Any]]:
    idx = np.flatnonzero(_mask(evalset, flagged, kind))
    key = -scores[idx] if kind == "fp" else scores[idx]
    chosen = idx[np.lexsort((idx, key))][:n]
    raw_fields = [c for c in evalset.rows if c not in LABEL_FIELDS]
    out: list[dict[str, Any]] = []
    for rank, i in enumerate(chosen.tolist(), start=1):
        hour = evalset.rows["hour_of_day"][i]
        reasons = robust_reasons(FEATURE_NAMES, evalset.matrix[i], reason_stats)
        row: dict[str, Any] = {
            "rank": rank,
            "row": i,
            "score": float(scores[i]),
            "anomaly_type": evalset.types[i] or "normal",
            "episode_id": evalset.episodes[i] or "",
            "intensity": None if evalset.intensity is None else evalset.intensity[i],
            "org_profile": evalset.org_profile[i],
            "hour_band": hour_band(hour),
            "reasons": reasons_text(reasons),
            "top_reason": reasons[0][0] if reasons else "",
        }
        for name in raw_fields:
            value = evalset.rows[name][i]
            row[name] = "|".join(value) if isinstance(value, tuple) else value
        for j, name in enumerate(FEATURE_NAMES):
            row[f"f_{name}"] = float(evalset.matrix[i, j])
        out.append(row)
    return out


def _values(evalset: EvalSet, key: str) -> list[str]:
    if key == "hour_band":
        return [hour_band(h) for h in evalset.rows["hour_of_day"]]
    if key == "org_profile":
        return list(evalset.org_profile)
    if key == "anomaly_type":
        return [t or "normal" for t in evalset.types]
    if key == "intensity":
        return ["" if v is None else str(v) for v in evalset.intensity or []]
    if key == "org_in_episode":
        return ["yes" if v else "no" for v in org_in_episode(evalset).tolist()]
    return [str(v) for v in evalset.rows[key]]


def patterns(evalset: EvalSet, flagged: BoolArray, kind: Kind) -> dict[str, list[dict[str, Any]]]:
    """Per key: [{value, errors, error_share, base_share, lift}] sorted by errors (then value)."""
    errors = _mask(evalset, flagged, kind)
    base = ~evalset.labels if kind == "fp" else evalset.labels
    keys = [*PATTERN_KEYS]
    if kind == "fp":
        keys.remove("anomaly_type")
    else:
        keys.remove("org_in_episode")
    if evalset.intensity is not None and kind == "fn":
        keys.append("intensity")
    total_errors = int(errors.sum())
    total_base = int(base.sum())
    out: dict[str, list[dict[str, Any]]] = {}
    for key in keys:
        values = _values(evalset, key)
        err = Counter(v for v, e in zip(values, errors.tolist(), strict=True) if e)
        all_ = Counter(v for v, b in zip(values, base.tolist(), strict=True) if b)
        rows = []
        for value in sorted(all_, key=lambda v: (-err.get(v, 0), v)):
            e_share = err.get(value, 0) / total_errors if total_errors else 0.0
            b_share = all_[value] / total_base if total_base else 0.0
            rows.append(
                {
                    "value": value,
                    "errors": err.get(value, 0),
                    "error_share": e_share,
                    "base_share": b_share,
                    "lift": e_share / b_share if b_share else None,
                }
            )
        out[key] = rows
    return out


def reason_counts(
    evalset: EvalSet,
    flagged: BoolArray,
    kind: Kind,
    reason_stats: Mapping[str, Mapping[str, float]],
) -> list[dict[str, Any]]:
    """How often each request field is the TOP approximate reason among all FPs (or FNs)."""
    idx = np.flatnonzero(_mask(evalset, flagged, kind))
    counts: Counter[str] = Counter()
    for i in idx.tolist():
        reasons = robust_reasons(FEATURE_NAMES, evalset.matrix[i], reason_stats)
        counts[reasons[0][0] if reasons else "(none)"] += 1
    total = len(idx)
    return [
        {"field": f, "count": c, "share": c / total if total else 0.0}
        for f, c in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
