"""The dataset command: determinism, manifest hashes, failing runs write nothing (run.py)."""

from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
from typing import Any

import pytest
from test_pipeline_export_real import export_rows, write_csv

from conftest import small_config_data, write_config
from pipeline import run
from pipeline.run import CSV_FILES, main, source_commit, write

OUTPUTS = {*CSV_FILES, "manifest.json", "datasheet.md", "validation-report.md"}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture(scope="module")
def two_runs(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Path, Path]:
    """The small config, with a real export, run twice into two folders."""
    base = tmp_path_factory.mktemp("runs")
    config = write_config(base, small_config_data())
    real = write_csv(base / "events.csv", export_rows())
    first, second = base / "first", base / "second"
    for out in (first, second):
        args = ["--config", str(config), "--real", str(real), "--out", str(out)]
        assert main(args) == 0
    return first, second, real


def test_same_config_and_input_give_identical_files(two_runs: tuple[Path, Path, Path]) -> None:
    first, second, _ = two_runs
    assert {p.name for p in first.iterdir()} == OUTPUTS
    one = json.loads((first / "manifest.json").read_text(encoding="utf-8"))
    two = json.loads((second / "manifest.json").read_text(encoding="utf-8"))
    assert one["files"] == two["files"]
    for name in OUTPUTS - {"manifest.json"}:
        assert (first / name).read_bytes() == (second / name).read_bytes()


def test_manifest_hashes_and_counts_match_the_files(two_runs: tuple[Path, Path, Path]) -> None:
    first, _, real = two_runs
    manifest = json.loads((first / "manifest.json").read_text(encoding="utf-8"))
    assert set(manifest["files"]) == OUTPUTS - {"manifest.json"}
    for name, digest in manifest["files"].items():
        assert sha256(first / name) == digest
    assert manifest["version"] == "dataset-v1" and manifest["contract_version"] == "1.1"
    assert manifest["seed"] == 7
    assert manifest["real_input_sha256"] == sha256(real)
    counts = manifest["counts"]
    assert counts["by_source"]["real"] == 4
    assert counts["rows"] == sum(counts["by_split"].values()) + counts["excluded_anomaly_rows"]
    assert counts["rows"] == sum(counts["by_scenario"].values())
    data_lines = (first / "dataset.csv").read_bytes().count(b"\n") - 1
    assert data_lines == counts["rows"]
    assert manifest["csv_committed"] is True and not (first / ".gitignore").exists()
    report = (first / "validation-report.md").read_text(encoding="utf-8")
    assert "Result: **PASSED**" in report and "| real | 4 | 0 |" in report
    assert b"\r" not in (first / "dataset.csv").read_bytes()


def test_a_failed_validation_writes_nothing(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    data = small_config_data()
    data["validation"]["min_episodes_per_scenario"] = 99
    out = tmp_path / "out"
    assert main(["--config", str(write_config(tmp_path, data)), "--out", str(out)]) == 1
    assert not out.exists()
    err = capsys.readouterr().err
    assert "fewer than the minimum" in err and "NOT written" in err


def test_a_pii_hit_writes_nothing(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
    small_build: dict[str, Any],
) -> None:
    built = dict(small_build)
    built["pii_hits"] = [{"file": "train.csv", "pattern": "email", "line": 3}]
    monkeypatch.setattr(run, "build", lambda config, real: built)
    out = tmp_path / "out"
    data = small_config_data()
    assert main(["--config", str(write_config(tmp_path, data)), "--out", str(out)]) == 1
    assert not out.exists()
    assert "PII scan: email in train.csv line 3" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("args", "message"),
    [
        (["--real", "missing.csv"], "--real: no such file"),
        (["--config-override"], None),
    ],
)
def test_bad_arguments(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], args: list[str], message: str | None
) -> None:
    config = write_config(tmp_path, small_config_data())
    if message is None:
        with pytest.raises(SystemExit):
            main(["--config", str(config), *args])
        return
    assert main(["--config", str(config), *args]) == 1
    assert message in capsys.readouterr().err


def test_a_bad_config_is_refused(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    changes: list[tuple[dict[str, Any], str]] = [
        ({"contract_version": "1.0"}, "contract_version must be 1.1"),
        ({"seed": "x"}, "seed must be an integer"),
        ({"splits": {"train": 0.5, "validation": 0.2, "test": 0.2}}, "add up to 1"),
    ]
    for change, message in changes:
        data = {**small_config_data(), **change}
        assert main(["--config", str(write_config(tmp_path, data))]) == 1
        assert message in capsys.readouterr().err
    data = small_config_data()
    del data["profiles"]
    assert main(["--config", str(write_config(tmp_path, data))]) == 1
    assert "'profiles' is missing" in capsys.readouterr().err
    (tmp_path / "list.yaml").write_text("- 1\n", encoding="utf-8")
    assert main(["--config", str(tmp_path / "list.yaml")]) == 1
    assert "not a mapping" in capsys.readouterr().err


def test_large_csvs_are_git_ignored(
    tmp_path: Path, small_config: dict[str, Any], small_build: dict[str, Any]
) -> None:
    config = copy.deepcopy(small_config)
    config["output"]["commit_limit_mb"] = 0.01
    manifest = write(tmp_path, config, None, small_build)
    assert manifest["csv_committed"] is False
    assert (tmp_path / ".gitignore").read_text(encoding="utf-8").endswith("*.csv\n")
    # under the limit again: the ignore file goes away
    manifest = write(tmp_path, small_config, None, small_build)
    assert manifest["csv_committed"] is True and not (tmp_path / ".gitignore").exists()


def test_source_commit(monkeypatch: pytest.MonkeyPatch) -> None:
    assert source_commit() != ""
    monkeypatch.setattr("pipeline.run.shutil.which", lambda name: None)
    assert source_commit() == "unknown"
