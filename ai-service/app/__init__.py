"""UniVault AI service: a stateless anomaly scorer for verification events (Decisions 068-070).

create_app(config, scorer) is the only way to build the Flask app (wsgi.py for servers, tests with
their own config). Design: docs/ai/ai-service-design.md; contract: docs/api/ai-service/README.md.
"""

from __future__ import annotations

import hashlib
import logging

from flask import Flask

from app.api import EXTENSION_KEY, Services
from app.api.health import bp as health_bp
from app.api.score import bp as score_bp
from app.config import ConfigError, ServiceConfig, load_environment
from app.errors import register_error_handlers
from app.logging import configure_logging, install_request_hooks
from app.scoring import Scorer
from app.scoring.baseline import BaselineScorer
from features.transformer import FeatureTransformer, FeatureTransformerError
from model.loader import ModelLoadError, load_model


def load_transformer(config: ServiceConfig) -> FeatureTransformer | None:
    """The transformer of config.feature_params (JSON, never pickle; Decision 076), or None."""
    if config.feature_params is None:
        return None
    try:
        return FeatureTransformer.from_json(config.feature_params.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, FeatureTransformerError) as exc:
        raise ConfigError(
            "Invalid AI service settings:\n  AI_SERVICE_FEATURE_PARAMS: not a readable feature "
            f"transformer params file ({type(exc).__name__})"
        ) from None


def load_scorer(
    config: ServiceConfig, transformer: FeatureTransformer | None, logger: logging.Logger
) -> tuple[Scorer, float]:
    """The configured scorer and its threshold. AI_MODEL_DIR set -> the verified model or no start
    (ConfigError); not set -> baseline-0 with AI_SERVICE_ANOMALY_THRESHOLD and a warning."""
    if config.model_dir is None:
        logger.warning(
            "no model configured (AI_MODEL_DIR): baseline-0 placeholder rules, development only"
        )
        return BaselineScorer(), config.threshold
    if transformer is None or config.feature_params is None:
        raise ConfigError(
            "Invalid AI service settings:\n  AI_MODEL_DIR: the model needs the feature transformer "
            "params (AI_SERVICE_FEATURE_PARAMS)"
        )
    params_sha256 = hashlib.sha256(config.feature_params.read_bytes()).hexdigest()
    try:
        model = load_model(
            config.model_dir,
            feature_names=transformer.feature_names,
            transformer_params_sha256=params_sha256,
        )
    except ModelLoadError as exc:
        raise ConfigError(f"Invalid AI service settings:\n  AI_MODEL_DIR: {exc}") from None
    from app.scoring.iforest import IsolationForestScorer

    logger.info(
        "model loaded",
        extra={
            "fields": {
                "model_version": model.model_version,
                "model_sha256": model.sha256,
                "threshold": model.threshold,
            }
        },
    )
    return IsolationForestScorer(model), model.threshold


def create_app(config: ServiceConfig | None = None, scorer: Scorer | None = None) -> Flask:
    """The app. Without a config, settings come from the environment (and ai-service/.env)."""
    config = config or ServiceConfig.from_env(load_environment())
    app = Flask(__name__)
    app.config.update(TESTING=config.testing, MAX_CONTENT_LENGTH=config.max_body_bytes)
    app.json.sort_keys = False  # type: ignore[attr-defined]  # keep the contract's field order
    logger = configure_logging(config.log_level)
    transformer = load_transformer(config)
    if scorer is None:
        scorer, threshold = load_scorer(config, transformer, logger)
    else:  # a scorer handed in (tests): its own threshold if it has one
        threshold = getattr(scorer, "threshold", None) or config.threshold
    app.extensions[EXTENSION_KEY] = Services(
        config=config, scorer=scorer, transformer=transformer, threshold=threshold
    )
    if transformer is not None:
        logger.info(
            "feature transformer loaded",
            extra={"fields": {"feature_set_version": transformer.params["feature_set_version"]}},
        )
    install_request_hooks(app, logger)
    register_error_handlers(app, logger)
    app.register_blueprint(health_bp)
    app.register_blueprint(score_bp)
    return app
