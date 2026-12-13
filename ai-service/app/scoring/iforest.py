"""iforest-v1: the trained Isolation Forest behind the contract (Decisions 077-080).

score   = round(clip(-score_samples(x), 0, 1), 4) on the request's feature set v1 vector
          (model/core.py: the same function the threshold was tuned with)
reasons = approximate: robust z-scores against the train medians, as request fields, at most 5
The threshold comes from the model's manifest (create_app hands it to /score).
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.schemas import Reason, ScoreRequest
from app.scoring import ScoreResult
from model.core import anomaly_scores, robust_reasons
from model.loader import LoadedModel

if TYPE_CHECKING:
    from features.serving import FeatureVector


class ModelInputError(RuntimeError):
    """The scorer was called without the feature vector it was trained on (a wiring bug: 500)."""


class IsolationForestScorer:
    def __init__(self, model: LoadedModel) -> None:
        self._model = model

    @property
    def model_version(self) -> str:
        return self._model.model_version

    @property
    def threshold(self) -> float:
        return self._model.threshold

    def score(self, request: ScoreRequest, features: FeatureVector | None = None) -> ScoreResult:
        if features is None or features.names != self._model.feature_names:
            raise ModelInputError("iforest-v1 needs the feature set v1 vector")
        values = features.values.reshape(1, -1)
        score = float(anomaly_scores(self._model.estimator, values)[0])
        reasons = tuple(
            Reason(feature=field, contribution=share)
            for field, share in robust_reasons(
                features.names, features.values, self._model.reason_stats
            )
        )
        return ScoreResult(score=score, reasons=reasons)
