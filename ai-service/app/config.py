"""Settings of the AI service, from environment variables only (Decision 070).

An empty value means "not set" (the repository's convention). The service refuses to start without a
service token unless it runs in tests, and it binds to a loopback address only: the backend on the
same host is its only client.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from dotenv import load_dotenv

LOOPBACK_HOSTS: Final = frozenset({"127.0.0.1", "localhost", "::1"})
LOG_LEVELS: Final = ("DEBUG", "INFO", "WARNING", "ERROR")
MIN_TOKEN_LENGTH: Final = 32
MAX_TOKEN_LENGTH: Final = 256
# The request body limit (16 KB): a score request is about 1 KB
MAX_BODY_BYTES: Final = 16 * 1024
SERVICE_DIR: Final = Path(__file__).resolve().parent.parent
DEFAULT_ENV_FILE: Final = SERVICE_DIR / ".env"
# The fitted feature transformer (Decision 076), used when the file exists; "none" turns it off
DEFAULT_FEATURE_PARAMS: Final = SERVICE_DIR / "data" / "features-v1" / "transformer-params.json"
FEATURE_PARAMS_OFF: Final = "none"
# The trained model (Decisions 077-080): used when its manifest exists; "none" = baseline-0
DEFAULT_MODEL_DIR: Final = SERVICE_DIR / "models" / "iforest-v1"
MODEL_MANIFEST: Final = "model-manifest.json"
MODEL_OFF: Final = "none"


class ConfigError(ValueError):
    """Invalid settings. The message names the variables, never a value."""


@dataclass(frozen=True)
class ServiceConfig:
    token: str | None
    host: str = "127.0.0.1"
    port: int = 5001
    threshold: float = 0.7
    log_level: str = "INFO"
    testing: bool = False
    max_body_bytes: int = MAX_BODY_BYTES
    # The feature transformer's JSON params (features/transformer.py); None = no features computed
    feature_params: Path | None = None
    # The model folder (inside ai-service/models/, model/loader.py); None = baseline-0 (development)
    model_dir: Path | None = None

    def __post_init__(self) -> None:
        problems: list[str] = []
        if self.token is None:
            if not self.testing:
                problems.append("AI_SERVICE_TOKEN: is required (the shared service token)")
        elif not (MIN_TOKEN_LENGTH <= len(self.token) <= MAX_TOKEN_LENGTH) or not all(
            "!" <= ch <= "~" for ch in self.token
        ):
            problems.append(
                f"AI_SERVICE_TOKEN: must be {MIN_TOKEN_LENGTH}-{MAX_TOKEN_LENGTH} printable "
                "ASCII characters without spaces"
            )
        if self.host not in LOOPBACK_HOSTS:
            problems.append(
                "AI_SERVICE_HOST: must be a loopback address (127.0.0.1, localhost, ::1)"
            )
        if not 1 <= self.port <= 65535:
            problems.append("AI_SERVICE_PORT: must be a port number from 1 to 65535")
        if not 0 < self.threshold < 1:
            problems.append("AI_SERVICE_ANOMALY_THRESHOLD: must be between 0 and 1 (exclusive)")
        if self.log_level not in LOG_LEVELS:
            problems.append(f"AI_SERVICE_LOG_LEVEL: must be one of {', '.join(LOG_LEVELS)}")
        if self.max_body_bytes < 1:
            problems.append("max_body_bytes: must be positive")
        if self.feature_params is not None and not self.feature_params.is_file():
            problems.append(
                f"AI_SERVICE_FEATURE_PARAMS: must name an existing file (or '{FEATURE_PARAMS_OFF}')"
            )
        if self.model_dir is not None and not (self.model_dir / MODEL_MANIFEST).is_file():
            problems.append(
                f"AI_MODEL_DIR: must name a model folder with {MODEL_MANIFEST} (or '{MODEL_OFF}')"
            )
        if problems:
            raise ConfigError("Invalid AI service settings:\n  " + "\n  ".join(problems))

    @classmethod
    def from_env(cls, env: Mapping[str, str]) -> ServiceConfig:
        """Settings from the environment. Never TESTING: only tests construct a testing config."""

        def get(name: str) -> str | None:
            value = env.get(name, "").strip()
            return value or None

        problems: list[str] = []

        def number[T: (int, float)](name: str, kind: type[T], default: T) -> T:
            raw = get(name)
            if raw is None:
                return default
            try:
                return kind(raw)
            except ValueError:
                problems.append(f"{name}: must be a number")
                return default

        port = number("AI_SERVICE_PORT", int, 5001)
        threshold = number("AI_SERVICE_ANOMALY_THRESHOLD", float, 0.7)
        if problems:
            raise ConfigError("Invalid AI service settings:\n  " + "\n  ".join(problems))
        return cls(
            token=get("AI_SERVICE_TOKEN"),
            host=get("AI_SERVICE_HOST") or "127.0.0.1",
            port=port,
            threshold=threshold,
            log_level=(get("AI_SERVICE_LOG_LEVEL") or "INFO").upper(),
            feature_params=feature_params_of(get("AI_SERVICE_FEATURE_PARAMS")),
            model_dir=model_dir_of(get("AI_MODEL_DIR")),
        )


def feature_params_of(raw: str | None, default: Path = DEFAULT_FEATURE_PARAMS) -> Path | None:
    """AI_SERVICE_FEATURE_PARAMS: unset = the default file if it exists, "none" = off, else a path
    (relative to ai-service/)."""
    if raw is None:
        return default if default.is_file() else None
    if raw.lower() == FEATURE_PARAMS_OFF:
        return None
    path = Path(raw)
    return path if path.is_absolute() else SERVICE_DIR / path


def model_dir_of(raw: str | None, default: Path = DEFAULT_MODEL_DIR) -> Path | None:
    """AI_MODEL_DIR: unset = the default folder if it holds a model, "none" = off (baseline-0),
    else a path (relative to ai-service/). Operator configuration only, never request input."""
    if raw is None:
        return default if (default / MODEL_MANIFEST).is_file() else None
    if raw.lower() == MODEL_OFF:
        return None
    path = Path(raw)
    return path if path.is_absolute() else SERVICE_DIR / path


def load_environment(env_file: Path = DEFAULT_ENV_FILE) -> Mapping[str, str]:
    """The process environment; ai-service/.env fills in variables that are not set."""
    load_dotenv(env_file, override=False)
    return os.environ
