"""HTTP endpoints (blueprints) and access to the app's services."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, cast

from flask import current_app

from app.config import ServiceConfig
from app.scoring import Scorer

EXTENSION_KEY: Final = "univault_ai"


@dataclass(frozen=True)
class Services:
    config: ServiceConfig
    scorer: Scorer


def services() -> Services:
    return cast(Services, current_app.extensions[EXTENSION_KEY])
