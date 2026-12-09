"""baseline-0: a transparent, deterministic rule scorer. A PLACEHOLDER for the trained model.

It exists so the contract, the security of the service and (later) the backend integration can be
built and tested before the Isolation Forest is trained. The trained model replaces it behind the
same contract (same request, same response, a new model_version); nothing about it is tuned on data.

How it scores (docs/ai/ai-service-design.md §5):

    logit = BIAS + sum(rule.weight * rule.strength(request))      strength in [0, 1]
    score = 1 / (1 + exp(-logit))                                   rounded to 4 decimals

Each rule follows one pattern of the synthetic dataset (docs/analytics/verification-events.md §7).
The ramps start above normal traffic (a verifier has about 1-6 sessions an hour, 12 % rejected) and
reach full strength at the size of the injected anomalies, so one fully matched pattern alone scores
at least 0.73 (above the default threshold 0.7) and normal traffic about 0.02.

Reasons: each rule names the request field it reads; contributions are summed per field and given as
shares of the total, largest first (ties in RULES order), at most 5.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass
from typing import Final

from app.schemas import Reason, ScoreRequest
from app.scoring import ScoreResult

MODEL_VERSION: Final = "baseline-0"
BIAS: Final = -4.0
MAX_REASONS: Final = 5


def ramp(value: float, start: float, full: float) -> float:
    """0 at or below `start`, 1 at or above `full`, linear between."""
    return min(1.0, max(0.0, (value - start) / (full - start)))


def odd_hour(hour: int) -> float:
    """01:00-04:59 Colombo = 1, the hours either side (00 and 05) = 0.5, otherwise 0."""
    if 1 <= hour <= 4:
        return 1.0
    return 0.5 if hour in (0, 5) else 0.0


@dataclass(frozen=True)
class Rule:
    name: str
    feature: str
    weight: float
    strength: Callable[[ScoreRequest], float]


RULES: Final[tuple[Rule, ...]] = (
    # burst_sessions: 30-60 sessions of one verifier within 10 minutes
    Rule(
        "session_burst", "org_sessions_1h", 6.0, lambda r: ramp(r.context.org_sessions_1h, 15, 30)
    ),
    # high_failure_rate: 15-25 sessions in an hour, about 85 % rejected
    Rule("failure_burst", "org_failures_1h", 5.5, lambda r: ramp(r.context.org_failures_1h, 4, 10)),
    Rule(
        "failure_rate_24h",
        "org_failure_rate_24h",
        2.0,
        lambda r: ramp(r.context.org_failure_rate_24h, 0.3, 0.6),
    ),
    # replay_attempts: 6-12 wrong_nonce rejections from one network
    Rule(
        "wrong_nonce_burst",
        "org_wrong_nonce_1h",
        5.0,
        lambda r: ramp(r.context.org_wrong_nonce_1h, 1, 4),
    ),
    Rule(
        "wrong_nonce_event",
        "reason_codes",
        1.0,
        lambda r: float("wrong_nonce" in r.event.reason_codes),
    ),
    Rule(
        "network_concentration",
        "network_hint_sessions_1h",
        3.0,
        lambda r: ramp(r.context.network_hint_sessions_1h or 0, 3, 8),
    ),
    # stale_status_spike: 10-20 status_stale rejections within an hour
    Rule(
        "stale_status_burst",
        "org_status_stale_1h",
        5.0,
        lambda r: ramp(r.context.org_status_stale_1h, 1, 5),
    ),
    Rule(
        "stale_status_event",
        "status_result",
        1.0,
        lambda r: float(r.event.status_result == "stale"),
    ),
    # odd_hour_activity: 8-15 sessions between 01:00 and 04:00 Colombo time
    Rule("odd_hour", "hour_of_day", 3.0, lambda r: odd_hour(r.event.hour_of_day)),
    Rule(
        "odd_hour_volume",
        "hour_of_day",
        3.0,
        lambda r: odd_hour(r.event.hour_of_day) * ramp(r.context.org_sessions_1h, 1, 5),
    ),
    # fetch_limit_abuse: 10-20 fetches beyond the limit from one network, unknown device
    Rule(
        "fetch_limit_burst",
        "org_fetch_limit_exceeded_1h",
        5.0,
        lambda r: ramp(r.context.org_fetch_limit_exceeded_1h, 2, 7),
    ),
    Rule(
        "fetch_limit_event",
        "event_type",
        1.5,
        lambda r: float(r.event.event_type == "request_fetch_limit_exceeded"),
    ),
    Rule(
        "unknown_device",
        "device_platform",
        1.5,
        lambda r: float(r.event.device_platform == "unknown"),
    ),
    # probing: answers refused (malformed, closed session, …) piling up
    Rule("refusal_burst", "org_refusals_1h", 2.5, lambda r: ramp(r.context.org_refusals_1h, 2, 8)),
    # one verifier's traffic from unusually many networks within an hour
    Rule(
        "many_networks",
        "org_distinct_network_hints_1h",
        1.5,
        lambda r: ramp(r.context.org_distinct_network_hints_1h, 20, 40),
    ),
)


class BaselineScorer:
    """The rule scorer. Stateless and deterministic: the same request, the same result."""

    model_version: Final = MODEL_VERSION

    def score(self, request: ScoreRequest) -> ScoreResult:
        by_feature: dict[str, float] = {}
        for rule in RULES:
            contribution = rule.weight * rule.strength(request)
            if contribution > 0:
                by_feature[rule.feature] = by_feature.get(rule.feature, 0.0) + contribution
        logit = BIAS + sum(by_feature.values())
        score = round(1.0 / (1.0 + math.exp(-logit)), 4)
        total = sum(by_feature.values())
        order = {rule.feature: i for i, rule in reversed(list(enumerate(RULES)))}
        ranked = sorted(by_feature.items(), key=lambda item: (-item[1], order[item[0]]))
        reasons = tuple(
            Reason(feature=feature, contribution=round(value / total, 4))
            for feature, value in ranked[:MAX_REASONS]
        )
        return ScoreResult(score=score, reasons=reasons)
