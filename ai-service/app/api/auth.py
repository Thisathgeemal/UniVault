"""Service-to-service authentication: the shared X-UniVault-Service-Token (Decision 070)."""

from __future__ import annotations

import hmac
from typing import Final

from flask import request

from app.errors import ApiError

TOKEN_HEADER: Final = "X-UniVault-Service-Token"  # noqa: S105 - a header name


def require_service_token(expected: str | None) -> None:
    """401 UNAUTHENTICATED unless the header equals the configured token.

    Compared with hmac.compare_digest (constant time for equal lengths), and compared even when the
    header is missing, so a missing and a wrong token take the same path. With no token configured
    (tests only) nothing is accepted.
    """
    provided = request.headers.get(TOKEN_HEADER, "")
    matches = hmac.compare_digest(provided.encode("utf-8"), (expected or "").encode("utf-8"))
    if expected is None or not provided or not matches:
        raise ApiError("UNAUTHENTICATED")
