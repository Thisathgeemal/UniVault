"""HTTP endpoints (blueprints) and access to the app's services."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, cast

from flask import current_app

from app.config import ServiceConfig
from app.scoring import Scorer
from features.transformer import FeatureTransformer

EXTENSION_KEY: Final = "univault_ai"


@dataclass(frozen=True)
class Services:
    config: ServiceConfig
    scorer: Scorer
    # The fitted feature transformer (from config.feature_params), or None
    transformer: FeatureTransformer | None = None


def services() -> Services:
    return cast(Services, current_app.extensions[EXTENSION_KEY])
