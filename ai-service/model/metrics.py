"""Metrics of an anomaly score on labelled validation rows (numpy only).

Convention: a row is flagged when `score >= threshold`; label True = anomaly (the positive class).

- PR-AUC = average precision, sum over distinct thresholds of (R_k - R_k-1) * P_k: the step-wise
  area under the precision-recall curve (no interpolation; scikit-learn's average_precision_score).
- ROC-AUC = P(score of an anomaly > score of a normal row) + 0.5 P(equal), the Mann-Whitney form.
- The sweep: every distinct score as a threshold, with TP, FP, recall, precision and FPR.
- THE threshold rule (Decision 078): the LOWEST threshold whose FPR on the normal rows is at most
  the target. FPR falls as the threshold rises, so the qualifying thresholds are the top of the
  sweep and the lowest of them keeps the most recall for that false-positive budget.

tests/test_model_metrics.py compares PR-AUC, ROC-AUC and the curves with scikit-learn's.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np
import numpy.typing as npt

FloatArray = npt.NDArray[np.float64]
BoolArray = npt.NDArray[np.bool_]


class MetricsError(ValueError):
    """Unusable scores or labels (no anomaly, no normal row, lengths differ, no threshold)."""


def _check(scores: FloatArray, labels: BoolArray) -> None:
    if scores.shape != labels.shape or scores.ndim != 1:
        raise MetricsError("scores and labels must be 1-D and of one length")
    if not labels.any() or labels.all():
        raise MetricsError("the labels need both anomalies and normal rows")
    if not np.isfinite(scores).all():
        raise MetricsError("the scores must be finite")


@dataclass(frozen=True)
class Sweep:
    """Every distinct score as a threshold, ASCENDING; counts = rows with score >= threshold."""

    thresholds: FloatArray
    tp: npt.NDArray[np.int64]
    fp: npt.NDArray[np.int64]
    positives: int
    negatives: int

    @property
    def recall(self) -> FloatArray:
        out: FloatArray = self.tp / self.positives
        return out

    @property
    def fpr(self) -> FloatArray:
        out: FloatArray = self.fp / self.negatives
        return out

    @property
    def precision(self) -> FloatArray:
        out: FloatArray = self.tp / (self.tp + self.fp)
        return out


def sweep(scores: FloatArray, labels: BoolArray) -> Sweep:
    _check(scores, labels)
    order = np.argsort(-scores, kind="mergesort")
    ordered = scores[order]
    positive = labels[order]
    tp = np.cumsum(positive, dtype=np.int64)
    fp = np.cumsum(~positive, dtype=np.int64)
    # the last row of every group of equal scores (descending order)
    last = np.r_[np.flatnonzero(np.diff(ordered)), len(ordered) - 1]
    return Sweep(
        thresholds=ordered[last][::-1].copy(),
        tp=tp[last][::-1].copy(),
        fp=fp[last][::-1].copy(),
        positives=int(positive.sum()),
        negatives=int((~positive).sum()),
    )


def average_precision(scores: FloatArray, labels: BoolArray) -> float:
    s = sweep(scores, labels)
    # descending thresholds: recall grows from the first step
    recall = s.recall[::-1]
    precision = s.precision[::-1]
    previous = np.r_[0.0, recall[:-1]]
    return float(np.sum((recall - previous) * precision))


def roc_auc(scores: FloatArray, labels: BoolArray) -> float:
    _check(scores, labels)
    _, inverse, counts = np.unique(scores, return_inverse=True, return_counts=True)
    upper = np.cumsum(counts)
    ranks = (upper - (counts - 1) / 2.0)[inverse]
    n_pos = int(labels.sum())
    n_neg = len(labels) - n_pos
    return float((ranks[labels].sum() - n_pos * (n_pos + 1) / 2) / (n_pos * n_neg))


def roc_points(s: Sweep) -> tuple[FloatArray, FloatArray]:
    """(FPR, TPR) from (0, 0) to (1, 1), for the ROC chart."""
    fpr = np.r_[0.0, s.fpr[::-1]]
    tpr = np.r_[0.0, s.recall[::-1]]
    return fpr, tpr


def choose_threshold(s: Sweep, fpr_target: float, step: float = 1e-4) -> float:
    """THE rule: the lowest threshold of the sweep with FPR <= fpr_target. When even the highest
    score flags too many normal rows, the candidate just above every score (highest + `step`, one
    unit of the 4-decimal score) is the answer: it flags nothing (FPR 0, recall 0)."""
    if not 0 <= fpr_target < 1:
        raise MetricsError("fpr_target must be in [0, 1)")
    qualifying = np.flatnonzero(s.fpr <= fpr_target)
    if qualifying.size == 0:
        return round(float(s.thresholds[-1]) + step, 4)
    return float(s.thresholds[qualifying[0]])


def confusion_at(scores: FloatArray, labels: BoolArray, threshold: float) -> dict[str, Any]:
    """Counts and rates when `score >= threshold` flags a row."""
    _check(scores, labels)
    flagged = scores >= threshold
    tp = int((flagged & labels).sum())
    fp = int((flagged & ~labels).sum())
    fn = int((~flagged & labels).sum())
    tn = int((~flagged & ~labels).sum())
    recall = tp / (tp + fn)
    precision = tp / (tp + fp) if tp + fp else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "threshold": threshold,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "recall": recall,
        "precision": precision,
        "fpr": fp / (fp + tn),
        "f1": f1,
    }


def per_scenario_recall(
    scores: FloatArray, types: Sequence[str | None], threshold: float
) -> dict[str, dict[str, float]]:
    """Recall per anomaly type at the threshold (rows, flagged, recall), sorted by type."""
    kinds = np.array(["" if t is None else t for t in types], dtype=object)
    out: dict[str, dict[str, float]] = {}
    for kind in sorted({t for t in types if t is not None}):
        mask = kinds == kind
        flagged = int((scores[mask] >= threshold).sum())
        rows = int(mask.sum())
        out[kind] = {"rows": rows, "flagged": flagged, "recall": flagged / rows}
    return out


def evaluate(
    scores: FloatArray, labels: BoolArray, types: Sequence[str | None], fpr_target: float
) -> dict[str, Any]:
    """PR-AUC, ROC-AUC and everything at the rule's threshold (recall at FPR <= target)."""
    s = sweep(scores, labels)
    threshold = choose_threshold(s, fpr_target)
    return {
        "pr_auc": average_precision(scores, labels),
        "roc_auc": roc_auc(scores, labels),
        "at_threshold": confusion_at(scores, labels, threshold),
        "per_scenario": per_scenario_recall(scores, types, threshold),
    }
