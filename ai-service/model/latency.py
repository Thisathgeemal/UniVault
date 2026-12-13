"""Scoring latency of /score with the trained model (python -m model.latency, from ai-service/).

    python -m model.latency [--model-dir models/iforest-v1] [--calls 1000]
                            [--out models/iforest-v1/latency.md]

Builds the real app in-process (the configured model, feature params, a throwaway token) and POSTs
the contract's 1.2 examples (normal verified + session burst, alternately) `calls` times through
Flask's test client: validation + features + model + response, without the network. Also times
the scorer alone. Prints p50 / p95 / p99 / max in milliseconds; --out also writes them as Markdown.
Timings vary by machine and load: the file is not part of the model's manifest.
"""

from __future__ import annotations

import argparse
import json
import platform
import secrets
import statistics
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, Final

from app import create_app
from app.api import EXTENSION_KEY, Services
from app.api.auth import TOKEN_HEADER
from app.config import DEFAULT_FEATURE_PARAMS, DEFAULT_MODEL_DIR, SERVICE_DIR, ServiceConfig
from app.schemas import ScoreRequest
from features.serving import request_features

EXAMPLES_DIR: Final = SERVICE_DIR.parent / "docs" / "api" / "ai-service" / "examples"
EXAMPLES: Final = (
    "score-request.valid.v12-normal-verified.json",
    "score-request.valid.v12-anomaly-burst-sessions.json",
)


def percentiles(samples_ms: list[float]) -> dict[str, float]:
    ordered = sorted(samples_ms)
    cuts = statistics.quantiles(ordered, n=100, method="inclusive")
    return {
        "calls": len(ordered),
        "p50_ms": round(cuts[49], 3),
        "p95_ms": round(cuts[94], 3),
        "p99_ms": round(cuts[98], 3),
        "max_ms": round(ordered[-1], 3),
    }


def timed(action: Callable[[int], Any], calls: int) -> list[float]:
    out: list[float] = []
    for i in range(calls):
        start = time.perf_counter()
        action(i)
        out.append((time.perf_counter() - start) * 1000)
    return out


def measure(
    model_dir: Path, calls: int, feature_params: Path = DEFAULT_FEATURE_PARAMS
) -> dict[str, Any]:
    token = secrets.token_urlsafe(32)
    config = ServiceConfig(
        token=token,
        testing=True,
        feature_params=feature_params,
        model_dir=model_dir,
        log_level="WARNING",  # no request line per call
    )
    app = create_app(config)
    client = app.test_client()
    bodies = [(EXAMPLES_DIR / name).read_text(encoding="utf-8") for name in EXAMPLES]
    headers = {TOKEN_HEADER: token}

    def post(i: int) -> None:
        response = client.post(
            "/score", data=bodies[i % 2], content_type="application/json", headers=headers
        )
        if response.status_code != 200:  # pragma: no cover - a broken set-up, not a timing
            raise RuntimeError(f"/score answered {response.status_code}")

    services: Services = app.extensions[EXTENSION_KEY]
    requests = [ScoreRequest.model_validate_json(body) for body in bodies]
    transformer = services.transformer
    if transformer is None:  # pragma: no cover - create_app refuses a model without params
        raise RuntimeError("no feature transformer")
    vectors = [request_features(r, transformer) for r in requests]

    def score_only(i: int) -> None:
        services.scorer.score(requests[i % 2], vectors[i % 2])

    timed(post, 20)  # warm-up (imports, first allocations)
    return {
        "model_version": services.scorer.model_version,
        "http": percentiles(timed(post, calls)),
        "scorer": percentiles(timed(score_only, calls)),
        "machine": f"{platform.system()} {platform.release()}, Python {platform.python_version()}",
    }


def markdown(result: dict[str, Any]) -> str:
    rows = "\n".join(
        f"| {name} | {r['calls']} | {r['p50_ms']} | {r['p95_ms']} | {r['p99_ms']} | {r['max_ms']} |"
        for name, r in (
            ("POST /score (in-process)", result["http"]),
            ("scorer only", result["scorer"]),
        )
    )
    return f"""# Scoring latency: {result["model_version"]}

Measured by `python -m model.latency` on {result["machine"]}. In-process (Flask test client, no
network): validation, feature vector, model and response. Varies by machine and load.

| what | calls | p50 ms | p95 ms | p99 ms | max ms |
|---|---|---|---|---|---|
{rows}
"""


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m model.latency", description=__doc__.splitlines()[0]
    )
    parser.add_argument("--model-dir", type=Path, default=DEFAULT_MODEL_DIR)
    parser.add_argument("--calls", type=int, default=1000)
    parser.add_argument("--out", type=Path, help="also write the result as Markdown")
    args = parser.parse_args(argv)
    model_dir = args.model_dir if args.model_dir.is_absolute() else SERVICE_DIR / args.model_dir
    result = measure(model_dir, args.calls)
    print(json.dumps(result, indent=2))
    if args.out is not None:
        out = args.out if args.out.is_absolute() else SERVICE_DIR / args.out
        out.write_text(markdown(result), encoding="utf-8", newline="\n")
        print(f"written to {out}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
