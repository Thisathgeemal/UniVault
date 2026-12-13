"""The feature parity golden fixtures (Decision 084): the committed files are exactly what the
pipeline builds today; the backend's test (backend/test/ai-features-parity.test.ts) builds the same
requests from the same events. A failure here means the pipeline's features changed: regenerate
deliberately (python -m pipeline.golden), review the diff, run both parity tests."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.schemas import ScoreRequest
from pipeline import golden
from pipeline.common import PipelineError


def test_the_committed_goldens_are_what_the_pipeline_builds() -> None:
    built = dict(golden.goldens())
    committed = {p.name: p.read_text(encoding="utf-8") for p in golden.GOLDEN_DIR.glob("*.json")}
    assert sorted(committed) == sorted(built), "a golden file is missing or extra"
    for name, text in built.items():
        assert committed[name] == text, f"{name} differs: regenerate with python -m pipeline.golden"


def test_every_expected_request_is_a_valid_contract_request() -> None:
    for path in sorted(golden.GOLDEN_DIR.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        assert data["contract_version"] == "1.2"
        assert len(data["expected"]) == len(data["events"])
        for event, request in zip(data["events"], data["expected"], strict=True):
            if event["event_type"] == "anomaly_scored":
                assert request is None  # a score is never a dataset row
            else:
                ScoreRequest.model_validate(request)
                assert request["event"]["event_type"] == event["event_type"]


def test_the_boundaries_the_goldens_pin() -> None:
    def expected(name: str) -> list[tuple[dict[str, object], dict[str, object]]]:
        data = json.loads((golden.GOLDEN_DIR / f"{name}.json").read_text(encoding="utf-8"))
        return list(zip(data["events"], data["expected"], strict=True))

    rates = {e["org"]: r["context"]["org_failure_rate_24h"] for e, r in expected("rounding")}  # type: ignore[index]
    assert rates == {"alpha": 0.0312, "bravo": 0.0938, "charlie": 0.0063, "delta": 0.6667}
    clock = [(r["event"], r["context"]) for _, r in expected("clock")]
    assert (clock[0][0]["hour_of_day"], clock[0][0]["day_of_week"]) == (23, 6)  # type: ignore[index]
    assert (clock[1][0]["hour_of_day"], clock[1][0]["day_of_week"]) == (0, 0)  # type: ignore[index]
    gaps = [c["org_seconds_since_last_session"] for _, c in clock[:4]]  # type: ignore[index]
    assert gaps == [None, 0, 0, 1]
    windows = expected("windows")
    at_hour = [
        r["context"]["org_sessions_1h"]  # type: ignore[index]
        for e, r in windows
        if str(e["occurred_at"]).endswith("04:00:00.000Z")
    ]
    assert at_hour == [2]  # the session at exactly t - 1 h is outside (t - 1 h, t]


def test_unsorted_events_are_refused() -> None:
    rows = golden.windows().rows
    with pytest.raises(PipelineError, match="order"):
        golden.expected_requests([rows[1], rows[0]])


def test_main_writes_every_file(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert golden.main(["--out", str(tmp_path)]) == 0
    names = sorted(p.name for p in tmp_path.glob("*.json"))
    assert names == sorted(name for name, _ in golden.goldens())
    assert "wrote" in capsys.readouterr().out
