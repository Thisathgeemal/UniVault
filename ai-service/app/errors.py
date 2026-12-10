"""THE error responses, in the Node backend's shape:
{ "error": { code, message, details?, requestId } }.

Messages are fixed per code; validation details carry field paths, pydantic's error type and its
message (which never contains the input value). Never a stack trace, an exception message or a value
from the request, in the answer or in the log (Decision 070).
"""

from __future__ import annotations

import logging
from typing import Final

from flask import Flask, Response, jsonify
from pydantic import ValidationError
from werkzeug.exceptions import HTTPException

from app.logging import request_id
from app.schemas import ErrorBody, ErrorCode, ErrorDetail, ErrorEnvelope

MAX_DETAILS: Final = 50
MAX_PATH: Final = 200
MAX_DETAIL_MESSAGE: Final = 300

MESSAGES: Final[dict[ErrorCode, str]] = {
    "VALIDATION_ERROR": "Request validation failed",
    "UNAUTHENTICATED": "A valid service token is required",
    "NOT_FOUND": "Route not found",
    "METHOD_NOT_ALLOWED": "Method not allowed on this route",
    "PAYLOAD_TOO_LARGE": "Request body is too large",
    "UNSUPPORTED_MEDIA_TYPE": "Content-Type must be application/json",
    "INTERNAL_ERROR": "An unexpected error occurred",
}
STATUS: Final[dict[ErrorCode, int]] = {
    "VALIDATION_ERROR": 400,
    "UNAUTHENTICATED": 401,
    "NOT_FOUND": 404,
    "METHOD_NOT_ALLOWED": 405,
    "PAYLOAD_TOO_LARGE": 413,
    "UNSUPPORTED_MEDIA_TYPE": 415,
    "INTERNAL_ERROR": 500,
}
_HTTP_TO_CODE: Final[dict[int, ErrorCode]] = {
    400: "VALIDATION_ERROR",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    413: "PAYLOAD_TOO_LARGE",
    415: "UNSUPPORTED_MEDIA_TYPE",
}


class ApiError(Exception):
    """An error answer. Raise it from a view; the handler renders it."""

    def __init__(self, code: ErrorCode, details: list[ErrorDetail] | None = None) -> None:
        super().__init__(code)
        self.code: ErrorCode = code
        self.details = details


def validation_error(exc: ValidationError) -> ApiError:
    """A pydantic error as VALIDATION_ERROR with one detail per problem (paths joined with dots)."""
    details: list[ErrorDetail] = []
    for err in exc.errors(include_url=False, include_input=False, include_context=True)[
        :MAX_DETAILS
    ]:
        message = err["msg"]
        loc: tuple[int | str, ...] = tuple(err["loc"])
        # the version check of ScoreRequest (schemas.VERSION_FIELDS) names its field in ctx["path"];
        # nothing else of a context is used (it can hold limits, never the input, but stays out)
        ctx = err.get("ctx") or {}
        if not loc and isinstance(ctx.get("path"), str):
            loc = tuple(ctx["path"].split("."))
        if len(message) > MAX_DETAIL_MESSAGE:
            # e.g. a Literal error that lists all 53 reason codes
            message = "Input should be one of the allowed values"
        details.append(
            ErrorDetail(
                path=".".join(str(part) for part in loc)[:MAX_PATH],
                message=message,
                code=err["type"],
            )
        )
    return ApiError("VALIDATION_ERROR", details)


def error_response(
    code: ErrorCode, details: list[ErrorDetail] | None = None, headers: dict[str, str] | None = None
) -> Response:
    error = (
        ErrorBody(code=code, message=MESSAGES[code], requestId=request_id())
        if details is None
        else ErrorBody(code=code, message=MESSAGES[code], details=details, requestId=request_id())
    )
    body = ErrorEnvelope(error=error)
    response = jsonify(body.model_dump(mode="json", exclude_none=True))
    response.status_code = STATUS[code]
    for name, value in (headers or {}).items():
        response.headers[name] = value
    return response


def register_error_handlers(app: Flask, logger: logging.Logger) -> None:
    @app.errorhandler(ApiError)
    def _api_error(exc: ApiError) -> Response:
        return error_response(exc.code, exc.details)

    @app.errorhandler(HTTPException)
    def _http_error(exc: HTTPException) -> Response:
        status = exc.code or 500
        code = _HTTP_TO_CODE.get(status)
        if code is None:
            logger.error(
                "unmapped HTTP error",
                extra={"fields": {"request_id": request_id(), "http_status": status}},
            )
            return error_response("INTERNAL_ERROR")
        headers: dict[str, str] = {}
        if status == 405:
            allow = exc.get_response().headers.get("Allow")
            if allow:
                headers["Allow"] = allow
        return error_response(code, headers=headers)

    @app.errorhandler(Exception)
    def _unexpected(exc: Exception) -> Response:
        # the class name only: an exception's message or traceback could quote request data
        logger.error(
            "unhandled error",
            extra={"fields": {"request_id": request_id(), "error_class": type(exc).__name__}},
        )
        return error_response("INTERNAL_ERROR")
