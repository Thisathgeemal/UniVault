"""UniVault AI service: a stateless anomaly scorer for verification events (Decisions 068-070).

create_app(config, scorer) is the only way to build the Flask app (wsgi.py for servers, tests with
their own config). Design: docs/ai/ai-service-design.md; contract: docs/api/ai-service/README.md.
"""

from __future__ import annotations

from flask import Flask

from app.api import EXTENSION_KEY, Services
from app.api.health import bp as health_bp
from app.api.score import bp as score_bp
from app.config import ServiceConfig, load_environment
from app.errors import register_error_handlers
from app.logging import configure_logging, install_request_hooks
from app.scoring import Scorer
from app.scoring.baseline import BaselineScorer


def create_app(config: ServiceConfig | None = None, scorer: Scorer | None = None) -> Flask:
    """The app. Without a config, settings come from the environment (and ai-service/.env)."""
    config = config or ServiceConfig.from_env(load_environment())
    app = Flask(__name__)
    app.config.update(TESTING=config.testing, MAX_CONTENT_LENGTH=config.max_body_bytes)
    app.json.sort_keys = False  # type: ignore[attr-defined]  # keep the contract's field order
    logger = configure_logging(config.log_level)
    app.extensions[EXTENSION_KEY] = Services(config=config, scorer=scorer or BaselineScorer())
    install_request_hooks(app, logger)
    register_error_handlers(app, logger)
    app.register_blueprint(health_bp)
    app.register_blueprint(score_bp)
    return app
