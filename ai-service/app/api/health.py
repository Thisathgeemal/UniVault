"""GET /health: liveness and versions. No token (nothing sensitive in it)."""

from __future__ import annotations

from flask import Blueprint, Response, jsonify

from app.api import services
from app.schemas import HealthResponse
from app.version import CONTRACT_VERSION, SERVICE_NAME, SERVICE_VERSION

bp = Blueprint("health", __name__)


@bp.get("/health", provide_automatic_options=False)
def health() -> Response:
    body = HealthResponse(
        status="ok",
        service=SERVICE_NAME,
        service_version=SERVICE_VERSION,
        model_version=services().scorer.model_version,
        contract_version=CONTRACT_VERSION,
    )
    return jsonify(body.model_dump(mode="json"))
