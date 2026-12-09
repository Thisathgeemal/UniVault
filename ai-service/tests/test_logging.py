"""Structured logs: request id, route template, status, duration; never a payload value or token."""

from __future__ import annotations

import json
import logging

import pytest
from flask.testing import FlaskClient

from app.logging import LOGGER_NAME, JsonFormatter, configure_logging
from conftest import TOKEN, load_example, post_score

MARKERS = ("SECRET-MARKER-CLAIM", "db9c8c999acbedaa24f3e0b8d425ba51", "SECRET-MARKER-PATH")


def _formatted(logs: pytest.LogCaptureFixture) -> str:
    formatter = JsonFormatter()
    return "\n".join(formatter.format(record) for record in logs.records)


def test_a_request_is_logged_with_id_route_status_and_duration(
    client: FlaskClient, logs: pytest.LogCaptureFixture
) -> None:
    response = post_score(client, load_example("score-request.valid.normal-verified"))
    lines = [json.loads(line) for line in _formatted(logs).splitlines()]
    entry = next(line for line in lines if line["msg"] == "request")
    assert entry["request_id"] == response.headers["X-Request-ID"]
    assert (entry["method"], entry["path"], entry["status"], entry["level"]) == (
        "POST",
        "/score",
        200,
        "info",
    )
    assert isinstance(entry["duration_ms"], float)
    assert entry["logger"] == LOGGER_NAME
    assert set(entry) == {
        "ts",
        "level",
        "logger",
        "msg",
        "request_id",
        "method",
        "path",
        "status",
        "duration_ms",
    }


def test_no_payload_value_token_or_raw_path_is_ever_logged(
    client: FlaskClient, logs: pytest.LogCaptureFixture
) -> None:
    valid = load_example("score-request.valid.anomaly-replay-attempts")
    post_score(client, valid)
    invalid = load_example("score-request.valid.normal-verified")
    invalid["event"]["claims"] = {"given_name": "SECRET-MARKER-CLAIM"}
    invalid["context"]["network_hint"] = "db9c8c999acbedaa24f3e0b8d425ba51"
    post_score(client, invalid)
    post_score(client, valid, token="wrong-" + TOKEN)
    client.get("/SECRET-MARKER-PATH?x=1")
    text = _formatted(logs) + logs.text
    for marker in (*MARKERS, TOKEN):
        assert marker not in text
    # nothing from the request body either: not even its field names
    for field in ("org_wrong_nonce_1h", "reason_codes", "wrong_nonce", "claims"):
        assert field not in text
    statuses = [r.fields["status"] for r in logs.records if r.getMessage() == "request"]  # type: ignore[attr-defined]
    assert statuses == [200, 400, 401, 404]
    levels = [r.levelno for r in logs.records if r.getMessage() == "request"]
    assert levels == [logging.INFO, logging.WARNING, logging.WARNING, logging.WARNING]
    unmatched = [r.fields["path"] for r in logs.records if r.getMessage() == "request"][-1]  # type: ignore[attr-defined]
    assert unmatched == "<unmatched>"


def test_configure_logging_is_idempotent() -> None:
    logger = configure_logging("INFO")
    again = configure_logging("WARNING")
    assert logger is again
    assert sum(isinstance(h.formatter, JsonFormatter) for h in logger.handlers) == 1
    assert logger.level == logging.WARNING
    assert logger.propagate is False
    configure_logging("INFO")


def test_the_formatter_writes_one_json_object_without_fields_too() -> None:
    record = logging.LogRecord(LOGGER_NAME, logging.INFO, __file__, 1, "hello", None, None)
    entry = json.loads(JsonFormatter().format(record))
    assert entry["msg"] == "hello"
    assert entry["level"] == "info"


def test_a_request_id_exists_even_before_the_hooks_ran() -> None:
    from flask import Flask

    from app.logging import REQUEST_ID_PATTERN, request_id

    with Flask(__name__).test_request_context():
        first = request_id()
        assert REQUEST_ID_PATTERN.fullmatch(first)
        assert request_id() == first
