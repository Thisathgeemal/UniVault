"""Test-set metrics with uncertainty (docs/ai/evaluation.md §3-§5; numpy and the standard library).

Convention (as model/metrics.py): a row is flagged when `score >= threshold`; label True = anomaly.

- confusion() / rates(): TP, FP, FN, TN; FPR = FP / (FP + TN) (normal rows only), detection rate
  (TPR, recall) = TP / (TP + FN), precision, F1, specificity = 1 - FPR. A rate whose denominator is
  0 is None (never a made-up 0).
- PR-AUC (average precision) and ROC-AUC: model/metrics.py (already tested against scikit-learn),
  here also for subsets where one class may be missing (then None).
- wilson_ci(): the Wilson score interval for a proportion k / n (Wilson 1927), good at rates near 0
  such as an FPR of 1 %, where the normal-approximation interval goes below 0.
- bootstrap_ci(): percentile intervals from B resamples with a FIXED seed. Episode-aware: normal
  rows are resampled one by one, anomaly rows by WHOLE EPISODE (cluster bootstrap), because the rows
  of one episode are not independent; the number of normal rows and of episodes is kept.
- mcnemar_exact(): McNemar's exact test (two-sided binomial on the discordant pairs) for two
  classifiers' paired predictions on the same rows.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

import numpy as np
import numpy.typing as npt

from model.metrics import MetricsError, average_precision, roc_auc

FloatArray = npt.NDArray[np.float64]
BoolArray = npt.NDArray[np.bool_]
IntArray = npt.NDArray[np.int64]

Z_95: Final = 1.959963984540054  # the 97.5th percentile of the standard normal
BOOTSTRAP_SEED: Final = 20261213
BOOTSTRAP_RESAMPLES: Final = 2000


@dataclass(frozen=True)
class Confusion:
    tp: int
    fp: int
    fn: int
    tn: int

    @property
    def positives(self) -> int:
        return self.tp + self.fn

    @property
    def negatives(self) -> int:
        return self.fp + self.tn


def _ratio(num: int, den: int) -> float | None:
    return num / den if den else None


def confusion(flagged: BoolArray, labels: BoolArray) -> Confusion:
    if flagged.shape != labels.shape or flagged.ndim != 1:
        raise MetricsError("predictions and labels must be 1-D and of one length")
    return Confusion(
        tp=int((flagged & labels).sum()),
        fp=int((flagged & ~labels).sum()),
        fn=int((~flagged & labels).sum()),
        tn=int((~flagged & ~labels).sum()),
    )


def rates(c: Confusion) -> dict[str, float | None]:
    """FPR, detection rate (TPR), precision, F1, specificity; None where undefined."""
    fpr = _ratio(c.fp, c.negatives)
    tpr = _ratio(c.tp, c.positives)
    precision = _ratio(c.tp, c.tp + c.fp)
    if precision is None or tpr is None:
        f1 = None
    else:
        f1 = 2 * precision * tpr / (precision + tpr) if precision + tpr else 0.0
    return {
        "fpr": fpr,
        "tpr": tpr,
        "precision": precision,
        "f1": f1,
        "specificity": None if fpr is None else 1.0 - fpr,
    }


def f1_at(scores: FloatArray, labels: BoolArray, threshold: float) -> float:
    value = rates(confusion(scores >= threshold, labels))["f1"]
    return 0.0 if value is None else value


def pr_auc(scores: FloatArray, labels: BoolArray) -> float | None:
    """Average precision; None without both classes."""
    if not labels.any() or labels.all():
        return None
    return average_precision(scores, labels)


def auc_roc(scores: FloatArray, labels: BoolArray) -> float | None:
    """ROC-AUC (Mann-Whitney); None without both classes."""
    if not labels.any() or labels.all():
        return None
    return roc_auc(scores, labels)


def wilson_ci(k: int, n: int, z: float = Z_95) -> tuple[float, float] | None:
    """The Wilson score interval of k successes in n trials; None when n = 0."""
    if n < 0 or k < 0 or k > n:
        raise MetricsError("wilson_ci needs 0 <= k <= n")
    if n == 0:
        return None
    p = k / n
    denominator = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denominator
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denominator
    low = 0.0 if k == 0 else max(0.0, centre - half)  # exact at the edges (no float noise)
    high = 1.0 if k == n else min(1.0, centre + half)
    return low, high


def proportion(k: int, n: int) -> dict[str, Any]:
    """{k, n, p, ci_low, ci_high} with the Wilson 95 % interval (None values when n = 0)."""
    ci = wilson_ci(k, n)
    return {
        "k": k,
        "n": n,
        "p": _ratio(k, n),
        "ci_low": None if ci is None else ci[0],
        "ci_high": None if ci is None else ci[1],
    }


def cluster_ids(labels: BoolArray, episodes: Sequence[str | None]) -> IntArray:
    """A cluster per row for the bootstrap: each anomaly episode is one cluster, each normal row is
    its own. Ids are row-order stable (deterministic)."""
    if len(episodes) != len(labels):
        raise MetricsError("episodes and labels differ in length")
    ids = np.empty(len(labels), dtype=np.int64)
    seen: dict[str, int] = {}
    for i, (label, episode) in enumerate(zip(labels.tolist(), episodes, strict=True)):
        if label:
            if episode is None:
                raise MetricsError("an anomaly row without an episode id")
            ids[i] = seen.setdefault(episode, len(seen))
        else:
            ids[i] = -1
    return ids


def resample_indices(labels: BoolArray, clusters: IntArray, rng: np.random.Generator) -> IntArray:
    """One stratified cluster resample: normal rows one by one (as many as there are), anomaly
    episodes whole (as many episodes as there are)."""
    normal = np.flatnonzero(~labels)
    picked_normal = normal[rng.integers(0, len(normal), len(normal))] if len(normal) else normal
    anomaly_rows = np.flatnonzero(labels)
    if not len(anomaly_rows):
        return np.asarray(picked_normal, dtype=np.int64)
    episode_of = clusters[anomaly_rows]
    order = np.argsort(episode_of, kind="mergesort")
    sorted_rows = anomaly_rows[order]
    unique, starts, counts = np.unique(episode_of[order], return_index=True, return_counts=True)
    chosen = rng.integers(0, len(unique), len(unique))
    parts = [sorted_rows[starts[c] : starts[c] + counts[c]] for c in chosen]
    return np.concatenate([picked_normal, *parts]).astype(np.int64)


def bootstrap_ci(
    statistics: Callable[[IntArray], Mapping[str, float | None]],
    labels: BoolArray,
    clusters: IntArray,
    *,
    resamples: int = BOOTSTRAP_RESAMPLES,
    seed: int = BOOTSTRAP_SEED,
) -> dict[str, dict[str, float | None]]:
    """Percentile 95 % intervals of every statistic `statistics(indices)` returns, over `resamples`
    episode-aware resamples drawn from one PCG64 generator seeded with `seed` (same inputs, same
    intervals). A statistic that is None in a resample is skipped there; `valid` counts the rest."""
    if resamples < 1:
        raise MetricsError("resamples must be at least 1")
    rng = np.random.Generator(np.random.PCG64(seed))
    collected: dict[str, list[float]] = {}
    for _ in range(resamples):
        values = statistics(resample_indices(labels, clusters, rng))
        for name, value in values.items():
            bucket = collected.setdefault(name, [])
            if value is not None:
                bucket.append(float(value))
    out: dict[str, dict[str, float | None]] = {}
    for name, kept in collected.items():
        if kept:
            low, high = np.percentile(np.array(kept), [2.5, 97.5])
            out[name] = {"ci_low": float(low), "ci_high": float(high), "valid": float(len(kept))}
        else:
            out[name] = {"ci_low": None, "ci_high": None, "valid": 0.0}
    return out


def mcnemar_exact(correct_a: BoolArray, correct_b: BoolArray) -> dict[str, Any]:
    """McNemar's exact test on paired correctness. b = A right and B wrong, c = A wrong and B
    right; under H0 (equal error rates) b ~ Binomial(b + c, 0.5); two-sided
    p = min(1, 2 P(X <= min(b, c)))."""
    if correct_a.shape != correct_b.shape or correct_a.ndim != 1:
        raise MetricsError("paired predictions must be 1-D and of one length")
    both = int((correct_a & correct_b).sum())
    b = int((correct_a & ~correct_b).sum())
    c = int((~correct_a & correct_b).sum())
    neither = int((~correct_a & ~correct_b).sum())
    n = b + c
    if n == 0:
        p = 1.0
    else:
        tail = sum(math.comb(n, k) for k in range(min(b, c) + 1)) / 2**n
        p = min(1.0, 2 * tail)
    return {
        "both_correct": both,
        "a_only_correct": b,
        "b_only_correct": c,
        "both_wrong": neither,
        "discordant": n,
        "p_value": p,
    }


def summary(scores: FloatArray, labels: BoolArray, threshold: float) -> dict[str, Any]:
    """Everything at one threshold: confusion counts, rates, AUCs, Wilson CIs of FPR and TPR."""
    c = confusion(scores >= threshold, labels)
    return {
        "threshold": threshold,
        "tp": c.tp,
        "fp": c.fp,
        "fn": c.fn,
        "tn": c.tn,
        **rates(c),
        "pr_auc": pr_auc(scores, labels),
        "roc_auc": auc_roc(scores, labels),
        "fpr_ci": proportion(c.fp, c.negatives),
        "tpr_ci": proportion(c.tp, c.positives),
    }
