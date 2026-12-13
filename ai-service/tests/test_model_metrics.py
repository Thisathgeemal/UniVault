"""model/metrics.py against scikit-learn's reference implementations, and THE threshold rule."""

from __future__ import annotations

import numpy as np
import pytest
from sklearn.metrics import average_precision_score, precision_recall_curve, roc_auc_score

from model.metrics import (
    MetricsError,
    average_precision,
    choose_threshold,
    confusion_at,
    evaluate,
    per_scenario_recall,
    roc_auc,
    roc_points,
    sweep,
)


def random_case(seed: int, ties: bool) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    labels = rng.random(400) < 0.3
    scores = rng.normal(0.45, 0.1, 400) + labels * rng.normal(0.15, 0.1, 400)
    if ties:
        scores = np.round(scores, 2)  # many equal scores, as the 4-decimal contract score has
    return scores, labels


@pytest.mark.parametrize("seed", [1, 2, 3])
@pytest.mark.parametrize("ties", [False, True])
def test_pr_auc_and_roc_auc_equal_sklearn(seed: int, ties: bool) -> None:
    scores, labels = random_case(seed, ties)
    assert average_precision(scores, labels) == pytest.approx(
        average_precision_score(labels, scores), abs=1e-12
    )
    assert roc_auc(scores, labels) == pytest.approx(roc_auc_score(labels, scores), abs=1e-12)


def test_the_sweep_matches_sklearn_precision_recall_curve() -> None:
    scores, labels = random_case(4, ties=True)
    s = sweep(scores, labels)
    precision, recall, thresholds = precision_recall_curve(labels, scores)
    # sklearn: ascending thresholds, plus a final (precision 1, recall 0) point
    np.testing.assert_allclose(s.thresholds, thresholds)
    np.testing.assert_allclose(s.precision, precision[:-1])
    np.testing.assert_allclose(s.recall, recall[:-1])
    assert np.all(np.diff(s.fpr) <= 0)  # FPR never rises with the threshold
    fpr, tpr = roc_points(s)
    assert (fpr[0], tpr[0], fpr[-1], tpr[-1]) == (0.0, 0.0, 1.0, 1.0)


def test_the_rule_picks_the_lowest_threshold_with_fpr_at_most_the_target() -> None:
    # 100 normal rows 0.00 .. 0.99, 10 anomalies at 0.95 .. 0.995
    normal = np.arange(100) / 100
    anomaly = 0.95 + np.arange(10) / 200
    scores = np.r_[normal, anomaly]
    labels = np.r_[np.zeros(100, bool), np.ones(10, bool)]
    s = sweep(scores, labels)
    t = choose_threshold(s, 0.02)
    # at 0.975 (an anomaly's score) only the normals 0.98 and 0.99 are flagged: FPR 2 % qualifies;
    # the next lower candidate, 0.97, adds the normal 0.97 (3 %)
    assert t == 0.975
    at = confusion_at(scores, labels, t)
    assert at["fpr"] <= 0.02
    lower = s.thresholds[s.thresholds < t].max()
    assert confusion_at(scores, labels, float(lower))["fpr"] > 0.02  # the next lower one fails
    assert choose_threshold(s, 0.0) == 0.995  # only anomalies above every normal row


def test_every_qualifying_threshold_is_at_or_above_the_chosen_one() -> None:
    scores, labels = random_case(5, ties=True)
    s = sweep(scores, labels)
    t = choose_threshold(s, 0.01)
    assert all(th >= t for th, f in zip(s.thresholds, s.fpr, strict=True) if f <= 0.01)


def test_without_a_qualifying_score_the_threshold_sits_above_every_score() -> None:
    scores = np.array([0.9, 0.9, 0.1])  # the top score is shared by a normal row
    labels = np.array([True, False, False])
    t = choose_threshold(sweep(scores, labels), 0.1)
    assert t == 0.9001
    at = confusion_at(scores, labels, t)
    assert (at["fpr"], at["recall"]) == (0.0, 0.0)
    with pytest.raises(MetricsError, match="fpr_target"):
        choose_threshold(sweep(scores, labels), -0.1)
    with pytest.raises(MetricsError, match="fpr_target"):
        choose_threshold(sweep(scores, labels), 1.0)


@pytest.mark.parametrize(
    ("scores", "labels"),
    [
        (np.array([0.1, 0.2]), np.array([True, True])),
        (np.array([0.1, 0.2]), np.array([False, False])),
        (np.array([0.1, 0.2, 0.3]), np.array([True, False])),
        (np.array([0.1, np.nan]), np.array([True, False])),
    ],
)
def test_unusable_inputs_are_refused(scores: np.ndarray, labels: np.ndarray) -> None:
    with pytest.raises(MetricsError):
        roc_auc(scores, labels)


def test_confusion_counts_and_rates() -> None:
    scores = np.array([0.9, 0.8, 0.7, 0.2, 0.1])
    labels = np.array([True, False, True, True, False])
    at = confusion_at(scores, labels, 0.7)
    assert (at["tp"], at["fp"], at["fn"], at["tn"]) == (2, 1, 1, 1)
    assert at["recall"] == pytest.approx(2 / 3)
    assert at["precision"] == pytest.approx(2 / 3)
    assert at["fpr"] == pytest.approx(0.5)
    assert at["f1"] == pytest.approx(2 / 3)
    none = confusion_at(scores, labels, 0.95)
    assert (none["precision"], none["f1"]) == (0.0, 0.0)


def test_per_scenario_recall_and_evaluate() -> None:
    scores = np.array([0.9, 0.2, 0.8, 0.1, 0.05, 0.3])
    labels = np.array([True, True, True, False, False, False])
    types = ["burst", "burst", "odd", None, None, None]
    per = per_scenario_recall(scores, types, 0.5)
    assert per == {
        "burst": {"rows": 2, "flagged": 1, "recall": 0.5},
        "odd": {"rows": 1, "flagged": 1, "recall": 1.0},
    }
    result = evaluate(scores, labels, types, 0.0)
    assert result["at_threshold"]["fpr"] == 0.0
    assert result["at_threshold"]["threshold"] == 0.8
    assert set(result) == {"pr_auc", "roc_auc", "at_threshold", "per_scenario"}
