"""POST /score over HTTP: happy path, validation, auth, media type, limits, routing, errors."""

from __future__ import annotations

import hmac
import json
import re
from typing import Any

import pytest
from flask import Flask
from flask.testing import FlaskClient
from jsonschema import Draft202012Validator
from werkzeug.exceptions import BadRequest, ImATeapot

from app import create_app
from app.config import ServiceConfig
from app.schemas import ScoreRequest
from app.scoring import ScoreResult
from conftest import TOKEN, example_names, load_example, load_schema, post_score

RESPONSE_SCHEMA = Draft202012Validator(load_schema("score-response"))
ERROR_SCHEMA = Draft202012Validator(load_schema("error"))
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

# Every invalid request example and the field path its 400 must name
INVALID_PATHS = {
    "missing-context-field": "context.org_sessions_1h",
    "missing-event": "event",
    "missing-contract-version": "contract_version",
    "wrong-type-string-number": "event.hour_of_day",
    "wrong-type-boolean": "event.request_fetch_count",
    "wrong-type-float-for-integer": "context.org_sessions_1h",
    "wrong-type-context-array": "context",
    "null-not-allowed": "event.hour_of_day",
    "out-of-range-hour": "event.hour_of_day",
    "out-of-range-day": "event.day_of_week",
    "out-of-range-failure-rate": "context.org_failure_rate_24h",
    "out-of-range-negative-count": "context.org_failures_1h",
    "out-of-range-duration": "event.verification_duration_ms",
    "unknown-event-field": "event.claims",
    "unknown-context-field": "context.network_hint",
    "unknown-top-level-field": "session",
    "bad-enum-device": "event.device_platform",
    "bad-enum-event-type": "event.event_type",
    "bad-enum-reason-code": "event.reason_codes.0",
    "too-many-reason-codes": "event.reason_codes",
    "duplicate-reason-codes": "event.reason_codes",
    "bad-pattern-credential-type": "event.credential_type",
    "bad-pattern-template-id": "event.template_id",
    "wrong-contract-version": "contract_version",
    # contract 1.1 fields: required in 1.1, absent from 1.0, typed and ranged like the rest
    "v11-missing-device-unrecognised": "event.device_unrecognised",
    "v11-missing-credential-verifications": "context.credential_verifications_1h",
    "v11-missing-org-unrecognised-device": "context.org_unrecognised_device_1h",
    "v11-wrong-type-device-unrecognised": "event.device_unrecognised",
    "v11-out-of-range-credential-verifications": "context.credential_verifications_1h",
    "v11-negative-org-unrecognised-device": "context.org_unrecognised_device_1h",
    "v11-null-org-unrecognised-device": "context.org_unrecognised_device_1h",
    "v11-float-distinct-verifiers": "context.credential_distinct_verifiers_1h",
    "v10-with-v11-field": "event.device_unrecognised",
    # contract 1.2 fields (Decision 075): required in 1.2, absent from 1.0 and 1.1
    "v12-missing-org-distinct-credentials": "context.org_distinct_credentials_1h",
    "v12-missing-seconds-since-last-session": "context.org_seconds_since_last_session",
    "v12-negative-org-distinct-credentials": "context.org_distinct_credentials_1h",
    "v12-null-org-distinct-credentials": "context.org_distinct_credentials_1h",
    "v12-float-seconds-since-last-session": "context.org_seconds_since_last_session",
    "v12-out-of-range-seconds-since-last-session": "context.org_seconds_since_last_session",
    "v12-string-seconds-since-last-session": "context.org_seconds_since_last_session",
    "v12-missing-v11-field": "event.device_unrecognised",
    "v11-with-v12-field": "context.org_distinct_credentials_1h",
    "v10-with-v12-field": "context.org_distinct_credentials_1h",
}


def error_of(response: Any, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status
    body = response.get_json()
    ERROR_SCHEMA.validate(body)
    assert body["error"]["code"] == code
    assert body["error"]["requestId"] == response.headers["X-Request-ID"]
    assert "Traceback" not in response.get_data(as_text=True)
    error: dict[str, Any] = body["error"]
    return error


# --- happy path --------------------------------------------------------------------------------


@pytest.mark.parametrize("name", example_names("score-request.valid"))
def test_every_valid_example_scores_200_and_matches_the_response_schema(
    client: FlaskClient, name: str
) -> None:
    response = post_score(client, load_example(f"score-request.valid.{name}"))
    assert response.status_code == 200
    body = response.get_json()
    RESPONSE_SCHEMA.validate(body)
    assert 0 <= body["score"] <= 1
    assert body["is_anomaly"] == (body["score"] >= body["threshold"])
    assert body["threshold"] == 0.7
    assert body["model_version"] == "baseline-0"
    # the answer speaks the request's version (contract 1.1 accepts 1.0 requests)
    spoken = load_example(f"score-request.valid.{name}")["contract_version"]
    assert body["contract_version"] == spoken
    assert UUID.fullmatch(body["request_id"])
    assert body["request_id"] == response.headers["X-Request-ID"]
    assert response.headers["Cache-Control"] == "no-store"


def test_the_threshold_comes_from_the_config() -> None:
    client = create_app(ServiceConfig(token=TOKEN, testing=True, threshold=0.01)).test_client()
    body = post_score(client, load_example("score-request.valid.normal-verified")).get_json()
    assert body["threshold"] == 0.01
    assert body["is_anomaly"] is True  # 0.018 >= 0.01


def test_is_anomaly_is_exactly_score_at_or_above_the_threshold() -> None:
    class Fixed:
        model_version = "fixed-1"

        def score(self, request: ScoreRequest, features: object = None) -> ScoreResult:
            return ScoreResult(score=0.7, reasons=())

    client = create_app(ServiceConfig(token=TOKEN, testing=True), Fixed()).test_client()
    body = post_score(client, load_example("score-request.valid.normal-verified")).get_json()
    assert (body["score"], body["is_anomaly"], body["model_version"]) == (0.7, True, "fixed-1")


def test_a_well_formed_caller_request_id_is_reused_and_a_bad_one_replaced(
    client: FlaskClient,
) -> None:
    good = post_score(
        client,
        load_example("score-request.valid.normal-verified"),
        headers={"X-Request-ID": "backend-req-0001"},
    )
    assert good.get_json()["request_id"] == "backend-req-0001"
    assert good.headers["X-Request-ID"] == "backend-req-0001"
    bad = post_score(
        client,
        load_example("score-request.valid.normal-verified"),
        headers={"X-Request-ID": "not ok; <script>"},
    )
    assert UUID.fullmatch(bad.get_json()["request_id"])


def test_a_charset_parameter_is_accepted(client: FlaskClient) -> None:
    response = post_score(
        client,
        load_example("score-request.valid.normal-verified"),
        content_type="application/json; charset=utf-8",
    )
    assert response.status_code == 200


# --- validation (400) --------------------------------------------------------------------------


def test_every_invalid_example_has_an_expected_path() -> None:
    assert sorted(INVALID_PATHS) == example_names("score-request.invalid")


@pytest.mark.parametrize("name", sorted(INVALID_PATHS))
def test_every_invalid_example_is_400_with_its_field_path(client: FlaskClient, name: str) -> None:
    response = post_score(client, load_example(f"score-request.invalid.{name}"))
    error = error_of(response, 400, "VALIDATION_ERROR")
    assert error["message"] == "Request validation failed"
    paths = [detail["path"] for detail in error["details"]]
    assert INVALID_PATHS[name] in paths, paths


def test_validation_errors_never_echo_a_value(client: FlaskClient) -> None:
    body = load_example("score-request.valid.normal-verified")
    body["event"]["given_name"] = "SECRET-MARKER-NAME"
    body["event"]["template_id"] = "SECRET MARKER TEMPLATE"
    response = post_score(client, body)
    text = response.get_data(as_text=True)
    assert response.status_code == 400
    assert "SECRET" not in text.replace("event.given_name", "")
    assert "MARKER" not in text.replace("event.given_name", "")


def test_a_literal_error_listing_every_code_gets_a_short_message(client: FlaskClient) -> None:
    response = post_score(client, load_example("score-request.invalid.bad-enum-reason-code"))
    detail = error_of(response, 400, "VALIDATION_ERROR")["details"][0]
    assert detail == {
        "path": "event.reason_codes.0",
        "message": "Input should be one of the allowed values",
        "code": "literal_error",
    }


def test_invalid_json_and_a_non_object_body_are_400(client: FlaskClient) -> None:
    broken = error_of(post_score(client, b'{"contract_version": '), 400, "VALIDATION_ERROR")
    assert broken["details"][0]["path"] == ""
    assert broken["details"][0]["code"] == "json_invalid"
    array = error_of(post_score(client, b"[]"), 400, "VALIDATION_ERROR")
    assert array["details"][0]["path"] == ""
    empty = error_of(post_score(client, b""), 400, "VALIDATION_ERROR")
    assert empty["details"][0]["code"] == "json_invalid"


def test_details_are_capped_and_paths_truncated(client: FlaskClient) -> None:
    body = load_example("score-request.valid.normal-verified")
    for i in range(60):
        body[f"x{i}"] = i
    many = error_of(post_score(client, body), 400, "VALIDATION_ERROR")
    assert len(many["details"]) == 50
    body = load_example("score-request.valid.normal-verified")
    body["k" * 300] = 1
    long = error_of(post_score(client, body), 400, "VALIDATION_ERROR")
    assert len(long["details"][0]["path"]) == 200


# --- authentication (401) ----------------------------------------------------------------------


@pytest.mark.parametrize("token", [None, "", "wrong-token-0123456789abcdefghijklmnop", TOKEN[:-1]])
def test_a_missing_or_wrong_token_is_401(client: FlaskClient, token: str | None) -> None:
    response = post_score(client, load_example("score-request.valid.normal-verified"), token=token)
    error = error_of(response, 401, "UNAUTHENTICATED")
    assert error["message"] == "A valid service token is required"
    assert "details" not in error


def test_the_token_is_checked_before_anything_else(client: FlaskClient) -> None:
    response = post_score(client, b"x" * 20_000, token=None, content_type="text/plain")
    error_of(response, 401, "UNAUTHENTICATED")


@pytest.mark.parametrize("token", [None, "wrong-token-0123456789abcdefghijklmnop", TOKEN])
def test_tokens_are_compared_in_constant_time(
    client: FlaskClient, monkeypatch: pytest.MonkeyPatch, token: str | None
) -> None:
    calls: list[tuple[bytes, bytes]] = []
    real = hmac.compare_digest

    def spy(a: bytes, b: bytes) -> bool:
        calls.append((a, b))
        return real(a, b)

    monkeypatch.setattr(hmac, "compare_digest", spy)  # the module auth uses
    post_score(client, load_example("score-request.valid.normal-verified"), token=token)
    assert len(calls) == 1  # also for a missing header: the same path either way
    assert calls[0][1] == TOKEN.encode()


def test_without_a_configured_token_nothing_is_accepted() -> None:
    client = create_app(ServiceConfig(token=None, testing=True)).test_client()
    response = post_score(client, load_example("score-request.valid.normal-verified"), token="")
    error_of(response, 401, "UNAUTHENTICATED")


# --- media type, size, routing -----------------------------------------------------------------


@pytest.mark.parametrize(
    "content_type", ["text/plain", "application/x-www-form-urlencoded", "application/jsonx", ""]
)
def test_a_body_that_is_not_json_is_415(client: FlaskClient, content_type: str) -> None:
    body = json.dumps(load_example("score-request.valid.normal-verified"))
    response = post_score(client, body, content_type=content_type)
    error_of(response, 415, "UNSUPPORTED_MEDIA_TYPE")


def test_a_body_over_16_kb_is_413_and_exactly_16_kb_is_read(client: FlaskClient) -> None:
    error_of(post_score(client, b"{" + b" " * 16_384 + b"}"), 413, "PAYLOAD_TOO_LARGE")
    compact = json.dumps(load_example("score-request.valid.normal-verified")).encode()
    padded = compact[:-1] + b" " * (16_384 - len(compact)) + b"}"
    assert len(padded) == 16_384
    assert post_score(client, padded).status_code == 200


def test_an_unknown_route_is_404_without_echoing_the_path(client: FlaskClient) -> None:
    response = client.get("/admin/SECRET-PATH?token=abc")
    error = error_of(response, 404, "NOT_FOUND")
    assert error["message"] == "Route not found"
    assert "SECRET" not in response.get_data(as_text=True)


@pytest.mark.parametrize(
    ("method", "path", "allowed"),
    [("GET", "/score", "POST"), ("PUT", "/score", "POST"), ("POST", "/health", "GET")],
)
def test_a_wrong_method_is_405_with_allow(
    client: FlaskClient, method: str, path: str, allowed: str
) -> None:
    response = client.open(path, method=method, headers={"X-UniVault-Service-Token": TOKEN})
    error_of(response, 405, "METHOD_NOT_ALLOWED")
    assert allowed in response.headers["Allow"]


def test_options_is_not_answered_no_cors_preflight(client: FlaskClient) -> None:
    response = client.options("/score", headers={"Origin": "http://evil.example"})
    error_of(response, 405, "METHOD_NOT_ALLOWED")
    assert "Access-Control-Allow-Origin" not in response.headers


# --- unexpected errors (500) -------------------------------------------------------------------


class Exploding:
    model_version = "boom-1"

    def score(self, request: ScoreRequest, features: object = None) -> ScoreResult:
        raise RuntimeError("SECRET-MARKER internal detail")


def test_an_internal_error_is_a_generic_500(logs: pytest.LogCaptureFixture) -> None:
    client = create_app(ServiceConfig(token=TOKEN, testing=True), Exploding()).test_client()
    response = post_score(client, load_example("score-request.valid.normal-verified"))
    error = error_of(response, 500, "INTERNAL_ERROR")
    assert error["message"] == "An unexpected error occurred"
    assert "SECRET-MARKER" not in response.get_data(as_text=True)
    assert "SECRET-MARKER" not in logs.text
    unhandled = [r for r in logs.records if r.getMessage() == "unhandled error"]
    assert unhandled[0].fields["error_class"] == "RuntimeError"  # type: ignore[attr-defined]


def _app_with(route_error: Exception) -> Flask:
    app = create_app(ServiceConfig(token=TOKEN, testing=True))

    def fail() -> str:
        raise route_error

    app.add_url_rule("/fail", "fail", fail)
    return app


def test_other_http_errors_map_into_the_closed_code_list() -> None:
    error_of(_app_with(BadRequest()).test_client().get("/fail"), 400, "VALIDATION_ERROR")
    error_of(_app_with(ImATeapot()).test_client().get("/fail"), 500, "INTERNAL_ERROR")


# --- contract versions 1.0, 1.1 and 1.2 ----------------------------------------------------------


def test_a_1_0_request_and_its_1_1_twin_without_new_signals_score_the_same(
    client: FlaskClient,
) -> None:
    v10 = post_score(client, load_example("score-request.valid.normal-verified")).get_json()
    v11 = post_score(client, load_example("score-request.valid.v11-normal-verified")).get_json()
    assert (v10["contract_version"], v11["contract_version"]) == ("1.0", "1.1")
    assert v10["score"] == v11["score"]
    assert v10["reasons"] == v11["reasons"]


def test_a_1_1_field_missing_is_named_with_the_pydantic_code(client: FlaskClient) -> None:
    body = load_example("score-request.valid.v11-normal-verified")
    del body["context"]["credential_distinct_verifiers_1h"]
    error = error_of(post_score(client, body), 400, "VALIDATION_ERROR")
    assert error["details"] == [
        {
            "path": "context.credential_distinct_verifiers_1h",
            "message": "Field required",
            "code": "missing",
        }
    ]


def test_a_1_1_field_in_a_1_0_request_is_refused_as_extra(client: FlaskClient) -> None:
    body = load_example("score-request.valid.normal-verified")
    body["context"]["org_unrecognised_device_1h"] = 0
    error = error_of(post_score(client, body), 400, "VALIDATION_ERROR")
    assert [(d["path"], d["code"]) for d in error["details"]] == [
        ("context.org_unrecognised_device_1h", "extra_forbidden")
    ]


def test_a_1_2_request_and_its_1_1_twin_score_the_same_with_baseline_0(
    client: FlaskClient,
) -> None:
    # baseline-0 has no rule on the two 1.2 fields: they reach the feature transformer only
    v11 = post_score(client, load_example("score-request.valid.v11-normal-verified")).get_json()
    v12 = post_score(client, load_example("score-request.valid.v12-normal-verified")).get_json()
    assert (v11["contract_version"], v12["contract_version"]) == ("1.1", "1.2")
    assert v11["score"] == v12["score"]


def test_a_first_session_has_a_null_seconds_since_last_session(client: FlaskClient) -> None:
    body = load_example("score-request.valid.v12-first-session")
    assert body["context"]["org_seconds_since_last_session"] is None
    response = post_score(client, body)
    assert response.status_code == 200
    assert response.get_json()["contract_version"] == "1.2"


def test_a_1_2_field_in_a_1_1_request_is_refused_as_extra_naming_its_version(
    client: FlaskClient,
) -> None:
    body = load_example("score-request.valid.v11-normal-verified")
    body["context"]["org_seconds_since_last_session"] = 5
    error = error_of(post_score(client, body), 400, "VALIDATION_ERROR")
    assert error["details"] == [
        {
            "path": "context.org_seconds_since_last_session",
            "message": "Extra inputs are not permitted (a contract 1.2 field)",
            "code": "extra_forbidden",
        }
    ]


@pytest.mark.parametrize("version", ["1.3", "2.0", "1", 1.1, 1.2])
def test_other_contract_versions_are_refused(client: FlaskClient, version: object) -> None:
    body = load_example("score-request.valid.v11-normal-verified")
    body["contract_version"] = version
    error = error_of(post_score(client, body), 400, "VALIDATION_ERROR")
    assert "contract_version" in [d["path"] for d in error["details"]]
