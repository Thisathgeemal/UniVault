"""baseline-0: normal traffic scores low, each synthetic anomaly pattern high, always the same."""

from __future__ import annotations

import math

import pytest

from app.schemas import ScoreRequest
from app.scoring.baseline import BIAS, MAX_REASONS, RULES, BaselineScorer, odd_hour, ramp
from conftest import example_names, load_example

DEFAULT_THRESHOLD = 0.7

# The anomaly examples (one per anomaly_type of the synthetic dataset) and the feature that must
# appear among the reasons
PATTERNS = {
    "anomaly-burst-sessions": "org_sessions_1h",
    "anomaly-high-failure-rate": "org_failures_1h",
    "anomaly-odd-hour-activity": "hour_of_day",
    "anomaly-replay-attempts": "org_wrong_nonce_1h",
    "anomaly-fetch-limit-abuse": "org_fetch_limit_exceeded_1h",
    "anomaly-stale-status-spike": "org_status_stale_1h",
}


def request(name: str) -> ScoreRequest:
    return ScoreRequest.model_validate(load_example(f"score-request.valid.{name}"), strict=False)


def test_every_anomaly_example_has_a_pattern() -> None:
    anomalies = [n for n in example_names("score-request.valid") if n.startswith("anomaly-")]
    assert sorted(PATTERNS) == anomalies


@pytest.mark.parametrize("name", [n for n in example_names("score-request.valid") if "normal" in n])
def test_normal_traffic_scores_low(name: str) -> None:
    result = BaselineScorer().score(request(name))
    assert result.score < 0.1
    assert result.score == round(1 / (1 + math.exp(-BIAS)), 4)  # nothing fired


@pytest.mark.parametrize(("name", "feature"), sorted(PATTERNS.items()))
def test_each_anomaly_pattern_scores_above_the_default_threshold(name: str, feature: str) -> None:
    result = BaselineScorer().score(request(name))
    assert result.score >= DEFAULT_THRESHOLD
    assert feature in [reason.feature for reason in result.reasons]


@pytest.mark.parametrize("rule", RULES, ids=[rule.name for rule in RULES])
def test_every_rule_names_a_request_field(rule: object) -> None:
    fields = set(ScoreRequest.model_fields["event"].annotation.model_fields)  # type: ignore[union-attr]
    fields |= set(ScoreRequest.model_fields["context"].annotation.model_fields)  # type: ignore[union-attr]
    assert rule.feature in fields  # type: ignore[attr-defined]


def test_one_strong_signal_alone_crosses_the_threshold() -> None:
    # the weakest "burst" rule at full strength (weight 5) on otherwise normal traffic
    body = load_example("score-request.valid.normal-verified")
    body["context"]["org_status_stale_1h"] = 5
    result = BaselineScorer().score(ScoreRequest.model_validate(body, strict=False))
    assert result.score >= DEFAULT_THRESHOLD
    assert [(r.feature, r.contribution) for r in result.reasons] == [("org_status_stale_1h", 1.0)]


def test_a_single_odd_hour_event_alone_is_not_an_anomaly() -> None:
    body = load_example("score-request.valid.normal-verified")
    body["event"]["hour_of_day"] = 3
    body["context"]["org_sessions_1h"] = 1
    assert BaselineScorer().score(ScoreRequest.model_validate(body, strict=False)).score < 0.5


def test_reasons_are_at_most_five_largest_first_and_shares_of_the_evidence() -> None:
    result = BaselineScorer().score(request("edge-maximum-values"))
    assert len(result.reasons) == MAX_REASONS
    shares = [reason.contribution for reason in result.reasons]
    assert shares == sorted(shares, reverse=True)
    assert all(0 < share <= 1 for share in shares)
    assert sum(shares) <= 1.0001
    # the same contributions are ranked in RULES order (deterministic ties)
    features = [reason.feature for reason in result.reasons]
    assert features[0] == "org_sessions_1h"


def test_the_scorer_is_deterministic() -> None:
    for name in example_names("score-request.valid"):
        first = BaselineScorer().score(request(name))
        again = [BaselineScorer().score(request(name)) for _ in range(3)]
        assert all(result == first for result in again)


def test_ramp_and_odd_hour() -> None:
    assert [ramp(v, 2, 6) for v in (0, 2, 4, 6, 9)] == [0.0, 0.0, 0.5, 1.0, 1.0]
    assert [odd_hour(h) for h in (0, 1, 4, 5, 6, 12, 23)] == [0.5, 1, 1, 0.5, 0, 0, 0]
