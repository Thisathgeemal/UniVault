"""Settings from the environment: token, loopback host, ranges; never a value in a message."""

from __future__ import annotations

from pathlib import Path

import pytest

import app as app_package
from app import create_app
from app.config import (
    ConfigError,
    ServiceConfig,
    feature_params_of,
    load_environment,
    model_dir_of,
)
from conftest import TOKEN


def test_defaults_with_a_token() -> None:
    config = ServiceConfig.from_env({"AI_SERVICE_TOKEN": TOKEN})
    assert config == ServiceConfig(
        token=TOKEN,
        host="127.0.0.1",
        port=5001,
        threshold=0.7,
        log_level="INFO",
        testing=False,
        feature_params=feature_params_of(None),
        model_dir=model_dir_of(None),  # the committed model, when present
    )
    assert config.max_body_bytes == 16 * 1024


def test_every_setting_is_read() -> None:
    config = ServiceConfig.from_env(
        {
            "AI_SERVICE_TOKEN": TOKEN,
            "AI_SERVICE_HOST": "localhost",
            "AI_SERVICE_PORT": "5002",
            "AI_SERVICE_ANOMALY_THRESHOLD": "0.8",
            "AI_SERVICE_LOG_LEVEL": "debug",
        }
    )
    assert (config.host, config.port, config.threshold, config.log_level) == (
        "localhost",
        5002,
        0.8,
        "DEBUG",
    )


def test_it_refuses_to_start_without_a_token_and_empty_means_not_set() -> None:
    for env in ({}, {"AI_SERVICE_TOKEN": ""}, {"AI_SERVICE_TOKEN": "   "}):
        with pytest.raises(ConfigError, match="AI_SERVICE_TOKEN: is required"):
            ServiceConfig.from_env(env)


def test_only_tests_may_run_without_a_token() -> None:
    assert ServiceConfig(token=None, testing=True).token is None


@pytest.mark.parametrize("token", ["short-token", "x" * 257, "has spaces " + "y" * 30, "é" * 40])
def test_a_weak_or_malformed_token_is_refused_and_never_printed(token: str) -> None:
    with pytest.raises(ConfigError) as caught:
        ServiceConfig(token=token)
    assert "AI_SERVICE_TOKEN: must be 32-256 printable ASCII" in str(caught.value)
    assert token not in str(caught.value)


@pytest.mark.parametrize("host", ["0.0.0.0", "192.168.1.10", "::", "example.com"])
def test_only_a_loopback_host_is_allowed(host: str) -> None:
    with pytest.raises(ConfigError, match="AI_SERVICE_HOST: must be a loopback address"):
        ServiceConfig(token=TOKEN, host=host)


def test_every_problem_is_named_at_once() -> None:
    with pytest.raises(ConfigError) as caught:
        ServiceConfig(
            token=None, port=0, threshold=1.0, log_level="LOUD", max_body_bytes=0, host="0.0.0.0"
        )
    message = str(caught.value)
    for name in (
        "AI_SERVICE_TOKEN",
        "AI_SERVICE_HOST",
        "AI_SERVICE_PORT",
        "AI_SERVICE_ANOMALY_THRESHOLD",
        "AI_SERVICE_LOG_LEVEL",
        "max_body_bytes",
    ):
        assert name in message


def test_numbers_must_be_numbers() -> None:
    with pytest.raises(ConfigError) as caught:
        ServiceConfig.from_env(
            {
                "AI_SERVICE_TOKEN": TOKEN,
                "AI_SERVICE_PORT": "abc",
                "AI_SERVICE_ANOMALY_THRESHOLD": "x",
            }
        )
    assert "AI_SERVICE_PORT: must be a number" in str(caught.value)
    assert "AI_SERVICE_ANOMALY_THRESHOLD: must be a number" in str(caught.value)


@pytest.mark.parametrize("threshold", ["0", "1", "-0.1", "1.5"])
def test_the_threshold_is_strictly_between_0_and_1(threshold: str) -> None:
    with pytest.raises(ConfigError, match="AI_SERVICE_ANOMALY_THRESHOLD"):
        ServiceConfig.from_env(
            {"AI_SERVICE_TOKEN": TOKEN, "AI_SERVICE_ANOMALY_THRESHOLD": threshold}
        )


def test_load_environment_fills_in_from_the_env_file_without_overriding(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text("AI_SERVICE_PORT=5009\nAI_SERVICE_LOG_LEVEL=ERROR\n", encoding="utf-8")
    monkeypatch.setenv("AI_SERVICE_LOG_LEVEL", "WARNING")
    monkeypatch.delenv("AI_SERVICE_PORT", raising=False)
    env = load_environment(env_file)
    assert env["AI_SERVICE_PORT"] == "5009"
    assert env["AI_SERVICE_LOG_LEVEL"] == "WARNING"  # the real environment wins
    monkeypatch.delenv("AI_SERVICE_PORT")


def test_create_app_without_a_config_reads_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        app_package,
        "load_environment",
        lambda: {"AI_SERVICE_TOKEN": TOKEN, "AI_SERVICE_ANOMALY_THRESHOLD": "0.9"},
    )
    flask_app = create_app()
    assert flask_app.testing is False
    body = flask_app.test_client().get("/health").get_json()
    assert body["status"] == "ok"


def test_create_app_without_a_token_in_the_environment_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(app_package, "load_environment", lambda: {})
    with pytest.raises(ConfigError, match="AI_SERVICE_TOKEN"):
        create_app()
