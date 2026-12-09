"""Structured (JSON lines) logging and the per-request hooks.

A request log line holds the request id, method, route TEMPLATE (never the raw path or the query),
status and duration. Never a body, a header, a token or any value from a request (Decision 070):
the request payload is not even read here.
"""

from __future__ import annotations

import json
import logging
import re
import time
import uuid
from datetime import UTC, datetime
from typing import Final

from flask import Flask, Response, g, request

LOGGER_NAME: Final = "univault.ai"
REQUEST_ID_HEADER: Final = "X-Request-ID"
# The backend's pattern (backend/src/app.ts REQUEST_ID_PATTERN): a caller's id is reused
# only if it matches
REQUEST_ID_PATTERN: Final = re.compile(r"^[A-Za-z0-9-]{8,64}$")


class JsonFormatter(logging.Formatter):
    """One JSON object per line: time, level, logger, message and the record's `fields` (if any)."""

    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, object] = {
            "ts": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname.lower(),
            "logger": record.name,
            "msg": record.getMessage(),
        }
        fields = getattr(record, "fields", None)
        if isinstance(fields, dict):
            entry.update(fields)
        return json.dumps(entry, separators=(",", ":"))


def configure_logging(level: str) -> logging.Logger:
    """The service logger with one JSON handler on stderr (idempotent: tests create many apps)."""
    logger = logging.getLogger(LOGGER_NAME)
    logger.setLevel(level)
    logger.propagate = False
    if not any(isinstance(h.formatter, JsonFormatter) for h in logger.handlers):
        handler = logging.StreamHandler()
        handler.setFormatter(JsonFormatter())
        logger.addHandler(handler)
    return logger


def request_id() -> str:
    """The current request's id (assigned before anything else runs)."""
    rid = getattr(g, "request_id", None)
    if isinstance(rid, str):
        return rid
    rid = str(uuid.uuid4())
    g.request_id = rid
    return rid


def install_request_hooks(app: Flask, logger: logging.Logger) -> None:
    @app.before_request
    def _start() -> None:
        incoming = request.headers.get(REQUEST_ID_HEADER, "")
        g.request_id = incoming if REQUEST_ID_PATTERN.fullmatch(incoming) else str(uuid.uuid4())
        g.started = time.perf_counter()

    @app.after_request
    def _finish(response: Response) -> Response:
        response.headers[REQUEST_ID_HEADER] = request_id()
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        started = getattr(g, "started", None)
        duration_ms = (
            round((time.perf_counter() - started) * 1000, 2) if isinstance(started, float) else None
        )
        status = response.status_code
        level = (
            logging.ERROR if status >= 500 else logging.WARNING if status >= 400 else logging.INFO
        )
        rule = request.url_rule
        logger.log(
            level,
            "request",
            extra={
                "fields": {
                    "request_id": request_id(),
                    "method": request.method[:16],
                    # the route template: an unmatched path could carry anything
                    "path": rule.rule if rule is not None else "<unmatched>",
                    "status": status,
                    "duration_ms": duration_ms,
                }
            },
        )
        return response
