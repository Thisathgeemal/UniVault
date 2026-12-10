"""GET /health."""

from __future__ import annotations

from flask.testing import FlaskClient
from jsonschema import Draft202012Validator

from conftest import load_schema


def test_health_is_200_without_a_token_and_matches_the_schema(client: FlaskClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    body = response.get_json()
    Draft202012Validator(load_schema("health-response")).validate(body)
    assert body == {
        "status": "ok",
        "service": "univault-ai",
        "service_version": "0.2.0",
        "model_version": "baseline-0",
        "contract_version": "1.1",
    }


def test_health_sends_the_safety_headers(client: FlaskClient) -> None:
    response = client.get("/health", headers={"Origin": "http://localhost:5173"})
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Content-Type"] == "application/json"
    # no CORS: the backend calls the service, never a browser
    assert not any(h.lower().startswith("access-control-") for h, _ in response.headers.items())
