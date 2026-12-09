"""Shared fixtures: a testing app with a known token, its client, the contract's example files."""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from flask import Flask
from flask.testing import FlaskClient

from app import create_app
from app.config import ServiceConfig
from app.logging import LOGGER_NAME

# A throwaway token for tests only (32+ printable characters)
TOKEN = "test-token-0123456789abcdefghijklmnopqrstuvwxyz"
TOKEN_HEADER = "X-UniVault-Service-Token"

CONTRACT_DIR = Path(__file__).resolve().parents[2] / "docs" / "api" / "ai-service"
EXAMPLES_DIR = CONTRACT_DIR / "examples"


def example_names(prefix: str) -> list[str]:
    """Example names (file stems without the schema part) for e.g. 'score-request.valid'."""
    return sorted(
        p.name[len(prefix) + 1 : -len(".json")] for p in EXAMPLES_DIR.glob(f"{prefix}.*.json")
    )


def load_example(name: str) -> Any:
    return json.loads((EXAMPLES_DIR / f"{name}.json").read_text(encoding="utf-8"))


def load_schema(name: str) -> Any:
    return json.loads((CONTRACT_DIR / f"{name}.schema.json").read_text(encoding="utf-8"))


@pytest.fixture
def config() -> ServiceConfig:
    return ServiceConfig(token=TOKEN, testing=True)


@pytest.fixture
def app(config: ServiceConfig) -> Flask:
    return create_app(config)


@pytest.fixture
def client(app: Flask) -> FlaskClient:
    return app.test_client()


@pytest.fixture
def logs(caplog: pytest.LogCaptureFixture) -> Iterator[pytest.LogCaptureFixture]:
    """The service logger does not propagate (one JSON handler): attach caplog's handler."""
    logger = logging.getLogger(LOGGER_NAME)
    logger.addHandler(caplog.handler)
    caplog.set_level(logging.DEBUG, logger=LOGGER_NAME)
    try:
        yield caplog
    finally:
        logger.removeHandler(caplog.handler)


def post_score(
    client: FlaskClient,
    body: Any,
    *,
    token: str | None = TOKEN,
    content_type: str = "application/json",
    headers: dict[str, str] | None = None,
) -> Any:
    all_headers = dict(headers or {})
    if token is not None:
        all_headers[TOKEN_HEADER] = token
    data = body if isinstance(body, bytes | str) else json.dumps(body)
    return client.post("/score", data=data, content_type=content_type, headers=all_headers)
