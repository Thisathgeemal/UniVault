"""evaluation/metrics.py: against scikit-learn / SciPy and hand-computed values."""

from __future__ import annotations

import math

import numpy as np
import pytest
from scipy.stats import binomtest
from sklearn.metrics import (
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)

from evaluation.metrics import (
    BoolArray,
    IntArray,
    auc_roc,
    bootstrap_ci,
    cluster_ids,
    confusion,
    f1_at,
    mcnemar_exact,
    pr_auc,
    proportion,
    rates,
    resample_indices,
    summary,
    wilson_ci,
)
from model.metrics import MetricsError


def _data(seed: int = 3, n: int = 400) -> tuple[np.ndarray, BoolArray]:
    rng = np.random.default_rng(seed)
    labels = rng.random(n) < 0.3
    scores = np.round(np.where(labels, rng.normal(0.6, 0.1, n), rng.normal(0.45, 0.1, n)), 2)
    return scores, labels


def test_confusion_and_rates_match_sklearn() -> None:
    scores, labels = _data()
    flagged = scores >= 0.55
    c = confusion(flagged, labels)
    tn, fp, fn, tp = confusion_matrix(labels, flagged).ravel()
    assert (c.tp, c.fp, c.fn, c.tn) == (tp, fp, fn, tn)
    r = rates(c)
    assert r["tpr"] == pytest.approx(recall_score(labels, flagged))
    assert r["precision"] == pytest.approx(precision_score(labels, flagged))
    assert r["f1"] == pytest.approx(f1_score(labels, flagged))
    assert r["fpr"] == pytest.approx(fp / (fp + tn))
    assert r["specificity"] == pytest.approx(tn / (fp + tn))
    assert f1_at(scores, labels, 0.55) == pytest.approx(f1_score(labels, flagged))


def test_aucs_match_sklearn_with_ties() -> None:
    scores, labels = _data(7)
    assert pr_auc(scores, labels) == pytest.approx(average_precision_score(labels, scores))
    assert auc_roc(scores, labels) == pytest.approx(roc_auc_score(labels, scores))


def test_undefined_rates_are_none_never_zero() -> None:
    only_normal = np.zeros(5, dtype=np.bool_)
    c = confusion(np.array([True, False, False, False, False]), only_normal)
    r = rates(c)
    assert r["tpr"] is None and r["f1"] is None
    assert r["fpr"] == pytest.approx(0.2)
    assert pr_auc(np.linspace(0, 1, 5), only_normal) is None
    assert auc_roc(np.linspace(0, 1, 5), ~only_normal) is None
    nothing_flagged = rates(confusion(np.zeros(4, dtype=np.bool_), np.array([1, 0, 1, 0], bool)))
    assert nothing_flagged["precision"] is None and nothing_flagged["tpr"] == 0.0
    zero = rates(confusion(np.array([True, False]), np.array([False, True])))
    assert zero["f1"] == 0.0
    assert f1_at(np.array([0.9, 0.1]), np.array([False, True]), 0.5) == 0.0
    assert f1_at(np.array([0.1, 0.2]), np.array([False, True]), 0.5) == 0.0


def test_confusion_refuses_mismatched_shapes() -> None:
    with pytest.raises(MetricsError):
        confusion(np.zeros(3, dtype=np.bool_), np.zeros(4, dtype=np.bool_))


@pytest.mark.parametrize(
    ("k", "n", "low", "high"),
    [  # Newcombe (1998), Statistics in Medicine 17: 857-872, Table I (Wilson score method)
        (81, 263, 0.2553, 0.3662),
        (15, 148, 0.0624, 0.1605),
        (0, 20, 0.0, 0.1611),
        (1, 29, 0.0061, 0.1718),
    ],
)
def test_wilson_known_values(k: int, n: int, low: float, high: float) -> None:
    ci = wilson_ci(k, n)
    assert ci is not None
    assert ci[0] == pytest.approx(low, abs=1e-4)
    assert ci[1] == pytest.approx(high, abs=1e-4)


def test_wilson_edges() -> None:
    assert wilson_ci(0, 0) is None
    full = wilson_ci(10, 10)
    assert full is not None and full[1] == 1.0 and full[0] < 1.0
    for k, n in ((-1, 5), (6, 5)):
        with pytest.raises(MetricsError):
            wilson_ci(k, n)
    assert proportion(0, 0) == {"k": 0, "n": 0, "p": None, "ci_low": None, "ci_high": None}
    p = proportion(53, 5411)
    assert p["ci_low"] < p["p"] < p["ci_high"]


def test_cluster_ids_one_per_episode_and_normal_rows_alone() -> None:
    labels = np.array([False, True, True, False, True], dtype=np.bool_)
    ids = cluster_ids(labels, [None, "ep-b", "ep-b", None, "ep-a"])
    assert ids.tolist() == [-1, 0, 0, -1, 1]
    with pytest.raises(MetricsError, match="episode id"):
        cluster_ids(labels, [None, None, "x", None, "y"])
    with pytest.raises(MetricsError, match="length"):
        cluster_ids(labels, [None])


def test_resampling_keeps_normal_count_and_whole_episodes() -> None:
    labels = np.array([False] * 6 + [True] * 7, dtype=np.bool_)
    episodes = [None] * 6 + ["e1"] * 2 + ["e2"] * 4 + ["e3"]
    clusters = cluster_ids(labels, episodes)
    rng = np.random.Generator(np.random.PCG64(1))
    for _ in range(20):
        idx = resample_indices(labels, clusters, rng)
        assert int((~labels[idx]).sum()) == 6
        picked = [episodes[i] for i in idx if labels[i]]
        counts = {e: picked.count(e) for e in set(picked)}
        sizes = {"e1": 2, "e2": 4, "e3": 1}
        assert all(c % sizes[str(e)] == 0 for e, c in counts.items())  # whole episodes only
        assert sum(c // sizes[str(e)] for e, c in counts.items()) == 3  # three episodes drawn
    only_normal = np.zeros(4, dtype=np.bool_)
    idx = resample_indices(only_normal, cluster_ids(only_normal, [None] * 4), rng)
    assert len(idx) == 4


def test_bootstrap_is_deterministic_and_seed_dependent() -> None:
    scores, labels = _data(5, 300)
    episodes = [f"e{i % 12}" if a else None for i, a in enumerate(labels)]
    clusters = cluster_ids(labels, episodes)

    def stats(idx: IntArray) -> dict[str, float | None]:
        return {"pr_auc": pr_auc(scores[idx], labels[idx]), "never": None}

    first = bootstrap_ci(stats, labels, clusters, resamples=60, seed=9)
    second = bootstrap_ci(stats, labels, clusters, resamples=60, seed=9)
    other = bootstrap_ci(stats, labels, clusters, resamples=60, seed=10)
    assert first == second
    assert first != other
    point = pr_auc(scores, labels)
    assert first["pr_auc"]["ci_low"] < point < first["pr_auc"]["ci_high"]  # type: ignore[operator]
    assert first["pr_auc"]["valid"] == 60.0
    assert first["never"] == {"ci_low": None, "ci_high": None, "valid": 0.0}
    with pytest.raises(MetricsError):
        bootstrap_ci(stats, labels, clusters, resamples=0)


def _paired(b: int, c: int, both: int = 5, neither: int = 3) -> tuple[BoolArray, BoolArray]:
    a = [True] * both + [True] * b + [False] * c + [False] * neither
    bb = [True] * both + [False] * b + [True] * c + [False] * neither
    return np.array(a, dtype=np.bool_), np.array(bb, dtype=np.bool_)


def test_mcnemar_on_a_hand_made_table() -> None:
    a, b = _paired(10, 2)
    result = mcnemar_exact(a, b)
    assert result["a_only_correct"] == 10 and result["b_only_correct"] == 2
    assert result["both_correct"] == 5 and result["both_wrong"] == 3
    expected = 2 * (math.comb(12, 0) + math.comb(12, 1) + math.comb(12, 2)) / 2**12
    assert result["p_value"] == pytest.approx(expected)  # 158 / 4096 = 0.03857
    assert result["p_value"] == pytest.approx(binomtest(2, 12, 0.5).pvalue)
    assert mcnemar_exact(b, a)["p_value"] == pytest.approx(result["p_value"])


def test_mcnemar_without_discordant_pairs_and_large_tables() -> None:
    a, b = _paired(0, 0)
    assert mcnemar_exact(a, b)["p_value"] == 1.0
    a, b = _paired(7, 7)
    assert mcnemar_exact(a, b)["p_value"] == 1.0
    a, b = _paired(204, 150)
    assert mcnemar_exact(a, b)["p_value"] == pytest.approx(binomtest(150, 354, 0.5).pvalue)
    with pytest.raises(MetricsError):
        mcnemar_exact(a, b[:-1])


def test_summary_holds_everything_at_one_threshold() -> None:
    scores, labels = _data()
    s = summary(scores, labels, 0.55)
    assert s["threshold"] == 0.55
    assert s["tp"] + s["fn"] == int(labels.sum())
    assert s["fpr_ci"]["k"] == s["fp"] and s["tpr_ci"]["n"] == int(labels.sum())
    assert s["pr_auc"] == pytest.approx(average_precision_score(labels, scores))
