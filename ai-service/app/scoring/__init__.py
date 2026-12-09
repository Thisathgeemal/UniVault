"""Scorers: a model_version and score(request) -> ScoreResult (ai-service-design.md §5)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from app.schemas import Reason, ScoreRequest


@dataclass(frozen=True)
class ScoreResult:
    """A score in [0, 1] (rounded to 4 decimals) and at most 5 reasons, largest first."""

    score: float
    reasons: tuple[Reason, ...]


class Scorer(Protocol):
    @property
    def model_version(self) -> str: ...

    def score(self, request: ScoreRequest) -> ScoreResult: ...
