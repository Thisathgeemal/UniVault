"""Breakdowns of a frozen model's test results (docs/ai/evaluation.md §6, §7).

- per_group(): FPR on the group's normal rows and detection rate on its anomaly rows, each with a
  Wilson 95 % interval (per scenario, per source real / synthetic, per intensity, per day type).
- episode_table() / episode_summary(): an episode is DETECTED when at least one of its events is
  flagged; time to first detection = the 1-based position of the first flagged event in the episode
  (time order) and the minutes from the episode's first event to it.
- threshold_sensitivity(): thresholds for several FPR targets, each derived from the VALIDATION
  scores with the training rule (model.metrics.choose_threshold), then applied to the test scores.
  Descriptive only: the evaluated operating point stays the manifest threshold.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, Final

import numpy as np

from model.metrics import choose_threshold, sweep

from .metrics import BoolArray, FloatArray, confusion, proportion, rates

FPR_TARGETS: Final = (0.005, 0.01, 0.02, 0.05)
COLOMBO: Final = timedelta(minutes=330)
HOUR_BANDS: Final = (
    (0, 7, "00-06 night"),
    (7, 9, "07-08 early"),
    (9, 18, "09-17 working"),
    (18, 24, "18-23 evening"),
)


def hour_band(hour: int | None) -> str:
    if hour is None:
        return "unknown"
    for low, high, name in HOUR_BANDS:
        if low <= hour < high:
            return name
    return "unknown"


def is_month_end(ms: int, last_days: int = 3) -> bool:
    """The Colombo calendar day of `ms` is one of the month's last `last_days` days."""
    local = datetime.fromtimestamp(ms / 1000, UTC) + COLOMBO
    return (local + timedelta(days=last_days)).month != local.month


def per_group(
    flagged: BoolArray, labels: BoolArray, groups: Sequence[Any], order: Sequence[Any] | None = None
) -> list[dict[str, Any]]:
    """One row per group: rows, normal / anomaly rows, FP / TP, FPR and DR with Wilson CIs."""
    values = np.array([str(g) for g in groups], dtype=object)
    names = [str(g) for g in order] if order is not None else sorted({str(g) for g in groups})
    out: list[dict[str, Any]] = []
    for name in names:
        mask = values == name
        c = confusion(flagged[mask], labels[mask])
        out.append(
            {
                "group": name,
                "rows": int(mask.sum()),
                "normal": c.negatives,
                "anomalies": c.positives,
                "fp": c.fp,
                "tp": c.tp,
                "fpr": proportion(c.fp, c.negatives),
                "tpr": proportion(c.tp, c.positives),
                "precision": rates(c)["precision"],
            }
        )
    return out


def episode_table(
    times_ms: np.ndarray,
    flagged: BoolArray,
    episodes: Sequence[str | None],
    types: Sequence[str | None],
    intensity: Sequence[float | None] | None = None,
) -> list[dict[str, Any]]:
    """One row per episode (sorted by id): rows, flagged rows, detected, events and minutes to the
    first flagged event (None when never detected), duration."""
    rows_of: dict[str, list[int]] = {}
    for i, episode in enumerate(episodes):
        if episode is not None:
            rows_of.setdefault(episode, []).append(i)
    out: list[dict[str, Any]] = []
    for episode in sorted(rows_of):
        idx = np.array(rows_of[episode], dtype=np.int64)
        idx = idx[np.argsort(times_ms[idx], kind="mergesort")]
        hits = np.flatnonzero(flagged[idx])
        start = int(times_ms[idx[0]])
        first = int(hits[0]) if len(hits) else None
        out.append(
            {
                "episode_id": episode,
                "anomaly_type": types[idx[0]],
                "intensity": None if intensity is None else intensity[idx[0]],
                "rows": len(idx),
                "flagged": len(hits),
                "detected": first is not None,
                "events_to_detection": None if first is None else first + 1,
                "minutes_to_detection": None
                if first is None
                else (int(times_ms[idx[first]]) - start) / 60_000,
                "duration_minutes": (int(times_ms[idx[-1]]) - start) / 60_000,
            }
        )
    return out


def _median(values: list[float]) -> float | None:
    return float(np.median(values)) if values else None


def episode_summary(table: list[dict[str, Any]], key: str = "anomaly_type") -> list[dict[str, Any]]:
    """Per value of `key` (and an "all" row): episodes, detected with a Wilson CI over episodes,
    median / max events and minutes to first detection among the detected ones."""
    groups: dict[str, list[dict[str, Any]]] = {}
    for row in table:
        groups.setdefault(str(row[key]), []).append(row)
    ordered = sorted(groups, key=lambda g: (float(g) if key == "intensity" else 0, g))
    out: list[dict[str, Any]] = []
    for name, rows in [*((g, groups[g]) for g in ordered), ("all", table)]:
        detected = [r for r in rows if r["detected"]]
        events = [float(r["events_to_detection"]) for r in detected]
        minutes = [float(r["minutes_to_detection"]) for r in detected]
        out.append(
            {
                "group": name,
                "episodes": len(rows),
                "detected": proportion(len(detected), len(rows)),
                "median_events": _median(events),
                "median_minutes": _median(minutes),
                "max_minutes": max(minutes) if minutes else None,
                "median_duration_minutes": _median([float(r["duration_minutes"]) for r in rows]),
            }
        )
    return out


def threshold_sensitivity(
    validation_scores: FloatArray,
    validation_labels: BoolArray,
    test_scores: FloatArray,
    test_labels: BoolArray,
    test_episodes: Sequence[str | None],
    targets: Sequence[float] = FPR_TARGETS,
) -> list[dict[str, Any]]:
    """For each FPR target: the VALIDATION-derived threshold (training rule), its validation FPR /
    TPR, and the test FPR (Wilson CI), TPR, precision and episodes detected at it."""
    s = sweep(validation_scores, validation_labels)
    out: list[dict[str, Any]] = []
    for target in targets:
        threshold = choose_threshold(s, target)
        v = rates(confusion(validation_scores >= threshold, validation_labels))
        flagged = test_scores >= threshold
        c = confusion(flagged, test_labels)
        detected = {e for e, f in zip(test_episodes, flagged.tolist(), strict=True) if e and f}
        total = {e for e in test_episodes if e}
        out.append(
            {
                "fpr_target": target,
                "threshold": threshold,
                "validation_fpr": v["fpr"],
                "validation_tpr": v["tpr"],
                "test_fpr": proportion(c.fp, c.negatives),
                "test_tpr": proportion(c.tp, c.positives),
                "test_precision": rates(c)["precision"],
                "episodes_detected": proportion(len(detected), len(total)),
            }
        )
    return out
