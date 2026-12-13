"""POST /score: the anomaly score of one verification event (contract 1.2; 1.0 and 1.1 accepted).

Order of checks: token (401) → Content-Type (415) → body size (413) → validation (400) → score.
The body is parsed and validated in one step by pydantic (strict JSON mode, unknown fields refused);
it is never logged, and its values never appear in an error.
"""

from __future__ import annotations

from flask import Blueprint, Response, jsonify, request
from pydantic import ValidationError

from app.api import services
from app.api.auth import require_service_token
from app.errors import ApiError, validation_error
from app.logging import request_id
from app.schemas import ScoreRequest, ScoreResponse
from features.serving import request_features

bp = Blueprint("score", __name__)


@bp.post("/score", provide_automatic_options=False)
def score() -> Response:
    svc = services()
    require_service_token(svc.config.token)
    if request.mimetype != "application/json":
        raise ApiError("UNSUPPORTED_MEDIA_TYPE")
    raw = request.get_data(cache=False)  # 413 above MAX_CONTENT_LENGTH
    try:
        payload = ScoreRequest.model_validate_json(raw)
    except ValidationError as exc:
        # `from None`: the pydantic error's text quotes the input; it must not travel further
        raise validation_error(exc) from None
    # The same transformer and params as the training matrices (features/serving.py)
    features = request_features(payload, svc.transformer) if svc.transformer else None
    result = svc.scorer.score(payload, features)
    body = ScoreResponse(
        score=result.score,
        is_anomaly=result.score >= svc.config.threshold,
        threshold=svc.config.threshold,
        model_version=svc.scorer.model_version,
        reasons=list(result.reasons),
        request_id=request_id(),
        # the version the caller spoke (README §6)
        contract_version=payload.contract_version,
    )
    return jsonify(body.model_dump(mode="json"))
