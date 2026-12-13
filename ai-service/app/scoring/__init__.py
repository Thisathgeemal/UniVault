"""Scorers: a model_version and score(request, features) -> ScoreResult (design §5)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Protocol

from app.schemas import Reason, ScoreRequest

if TYPE_CHECKING:
    from features.serving import FeatureVector


@dataclass(frozen=True)
class ScoreResult:
    """A score in [0, 1] (rounded to 4 decimals) and at most 5 reasons, largest first."""

    score: float
    reasons: tuple[Reason, ...]


class Scorer(Protocol):
    @property
    def model_version(self) -> str: ...

    def score(self, request: ScoreRequest, features: FeatureVector | None = None) -> ScoreResult:
        """`features`: the request's feature vector (feature set v1, Decision 076) when the service
        has a fitted transformer, else None. A rule scorer may ignore it; a model needs it."""
        ...
