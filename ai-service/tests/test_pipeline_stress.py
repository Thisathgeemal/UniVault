"""pipeline/stress.py: the out-of-distribution stress set (evaluation only)."""

from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

import pytest

from conftest import small_stress_config, write_config
from features.registry import FEATURE_NAMES
from model.data import TrainingDataError, guard_path
from pipeline.common import PipelineError, load_config
from pipeline.stress import StressGenerator, build, main, org_profiles


def _rows(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def test_the_command_writes_a_complete_stress_set(small_stress_dir: Path) -> None:
    names = {p.name for p in small_stress_dir.iterdir()}
    assert names == {
        "dataset.csv",
        "X_stress.csv",
        "y_stress.csv",
        "episodes.csv",
        "datasheet.md",
        "manifest.json",
    }
    manifest = json.loads((small_stress_dir / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["purpose"].startswith("out-of-distribution")
    assert manifest["feature_names"] == list(FEATURE_NAMES)
    assert manifest["intensity_levels"] == [0.5, 1.0]
    y = _rows(small_stress_dir / "y_stress.csv")
    assert list(y[0]) == ["is_anomaly", "anomaly_type", "episode_id", "source", "intensity"]
    assert all((r["intensity"] != "") == (r["is_anomaly"] == "true") for r in y)
    assert {r["source"] for r in y} == {"synthetic"}
    with (small_stress_dir / "X_stress.csv").open(encoding="utf-8") as handle:
        assert next(csv.reader(handle)) == list(FEATURE_NAMES)
    episodes = _rows(small_stress_dir / "episodes.csv")
    assert {e["intensity"] for e in episodes} == {"0.5", "1.0"}
    assert manifest["counts"]["episodes"] == len(episodes)
    assert "Datasheet" in (small_stress_dir / "datasheet.md").read_text(encoding="utf-8")


def test_the_stress_set_is_deterministic(small_v2_features: Path, tmp_path: Path) -> None:
    config = load_config(write_config(tmp_path, small_stress_config(small_v2_features)))
    params = (small_v2_features / "transformer-params.json").read_text(encoding="utf-8")
    first = build(config, params)
    second = build(config, params)
    assert first["texts"] == second["texts"]
    assert first["report"].ok and not first["pii_hits"]


def test_intensity_levels_are_assigned_in_turn_and_scale_sizes(
    small_stress_config_dict: Any,
) -> None:
    generator = StressGenerator(small_stress_config_dict)
    generator.anomalies()
    for name, episodes in generator.episodes.items():
        levels = [generator.intensity_of[e] for e in episodes]
        assert levels == [[0.5, 1.0][i % 2] for i in range(len(episodes))], name
    assert generator.current_intensity == 1.0
    generator.current_intensity = 0.5
    sizes = {generator.scaled([30, 60]) for _ in range(50)}
    assert min(sizes) >= 15 and max(sizes) <= 30
    generator.current_intensity = 0.01
    assert generator.scaled([3, 4]) == 2  # never below MIN_SCALED


def test_month_end_and_rush_hours(small_stress_config_dict: Any) -> None:
    generator = StressGenerator(small_stress_config_dict)
    # the small period starts Fri 20 Nov 2026: days 8-10 are 28-30 Nov (the last 3 days)
    assert [d for d in range(generator.days) if generator.is_month_end(d)] == [8, 9]
    base = StressGenerator({**small_stress_config_dict, "stress": {
        **small_stress_config_dict["stress"], "month_end": {}, "rush_hours": {}}})  # fmt: skip
    assert not base.is_month_end(8)
    assert generator.day_factor(8) == pytest.approx(base.day_factor(8) * 1.9)
    hours = [generator.working_time() for _ in range(400)]
    rush = sum(10.0 <= h <= 11.5 for h in hours) / len(hours)
    assert rush > 0.25  # the rush share plus the ordinary sessions that fall in that window


def test_bad_intensity_levels_are_refused(small_stress_config_dict: Any) -> None:
    bad = {**small_stress_config_dict, "stress": {"intensity_levels": [0.0]}}
    with pytest.raises(PipelineError, match="intensity_levels"):
        StressGenerator(bad)


def test_org_profiles_after_the_real_organisations() -> None:
    config = {"organisations": {"recruiter": 1, "bank": 2}}
    assert org_profiles(config) == {"org_001": "bank", "org_002": "bank", "org_003": "recruiter"}
    assert list(org_profiles(config, real_orgs=2)) == ["org_003", "org_004", "org_005"]


def test_the_command_refuses_other_params_and_other_configs(
    small_v2_features: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    data = small_stress_config(small_v2_features)
    data["stress"]["transformer_params_sha256"] = "0" * 64
    config = write_config(tmp_path, data)
    assert main(["--config", str(config), "--out", str(tmp_path / "out")]) == 1
    assert "SHA-256 differs" in capsys.readouterr().err
    del data["stress"]
    config = write_config(tmp_path, data, "plain.yaml")
    assert main(["--config", str(config)]) == 1
    assert "not a stress config" in capsys.readouterr().err
    assert not (tmp_path / "out").exists()


def test_a_failed_validation_writes_nothing(
    small_v2_features: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    data = small_stress_config(small_v2_features)
    data["validation"]["min_episodes_per_scenario"] = 99
    config = write_config(tmp_path, data)
    assert main(["--config", str(config), "--out", str(tmp_path / "out")]) == 1
    assert "NOT written" in capsys.readouterr().err
    assert not (tmp_path / "out").exists()


def test_broken_params_are_a_pipeline_error(small_stress_config_dict: Any) -> None:
    with pytest.raises(PipelineError, match="transformer params"):
        build(small_stress_config_dict, '{"kind": "something else"}')


@pytest.mark.parametrize(
    "name",
    [
        "data/stress-v1/X_stress.csv",
        "data/stress-v1/dataset.csv",
        "y_stress.csv",
        "stress-small/x.csv",
    ],
)
def test_training_refuses_the_stress_set(name: str) -> None:
    with pytest.raises(TrainingDataError, match="TEST split|STRESS"):
        guard_path(Path(name))


@pytest.fixture
def small_stress_config_dict(small_v2_features: Path, tmp_path: Path) -> dict[str, Any]:
    return load_config(write_config(tmp_path, small_stress_config(small_v2_features)))
