"""The features command: outputs, determinism, manifest hashes, refusals (build.py), the dataset
reader (data.py) and the report's statistics (report.py)."""

from __future__ import annotations

import csv
import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
import pytest

from features import build as build_module
from features.build import main
from features.data import DatasetError, read_split
from features.registry import FEATURE_NAMES
from features.report import auc, average_ranks, correlation, separation, summary_rows

OUTPUTS = {
    "X_train.csv",
    "X_validation.csv",
    "X_test.csv",
    "y_validation.csv",
    "y_test.csv",
    "feature_names.json",
    "transformer-params.json",
    "feature-report.md",
    "manifest.json",
    "charts",
}
CHARTS = {"distributions.png", "correlation.png", "scenario-separation.png"}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rows_of(path: Path) -> list[list[str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.reader(handle))


def test_every_output_is_written(small_v2_features: Path) -> None:
    assert {p.name for p in small_v2_features.iterdir()} == OUTPUTS
    assert {p.name for p in (small_v2_features / "charts").iterdir()} == CHARTS
    for chart in CHARTS:
        assert (small_v2_features / "charts" / chart).read_bytes().startswith(b"\x89PNG")
    names = json.loads((small_v2_features / "feature_names.json").read_text(encoding="utf-8"))
    assert names == list(FEATURE_NAMES)
    assert not (small_v2_features / ".gitignore").exists()


def test_matrices_match_the_splits(small_v2_dataset: Path, small_v2_features: Path) -> None:
    manifest = json.loads((small_v2_features / "manifest.json").read_text(encoding="utf-8"))
    for split in ("train", "validation", "test"):
        source = rows_of(small_v2_dataset / f"{split}.csv")
        matrix = rows_of(small_v2_features / f"X_{split}.csv")
        assert matrix[0] == list(FEATURE_NAMES)
        assert len(matrix) == len(source)
        values = np.array(matrix[1:], dtype=np.float64)
        assert np.isfinite(values).all()
        assert manifest["shapes"][f"X_{split}.csv"] == [len(source) - 1, 24]
    labels = rows_of(small_v2_features / "y_validation.csv")
    assert labels[0] == ["is_anomaly", "anomaly_type", "episode_id", "source"]
    source = rows_of(small_v2_dataset / "validation.csv")
    header = source[0]
    expected = [
        [row[header.index(c)] for c in ("is_anomaly", "anomaly_type", "episode_id", "source")]
        for row in source[1:]
    ]
    assert labels[1:] == expected
    # train is normal-only (dataset v2 keeps the v1 split rule): no y_train
    assert not (small_v2_features / "y_train.csv").exists()


def test_manifest_records_sources_and_hashes(
    small_v2_dataset: Path, small_v2_features: Path
) -> None:
    manifest = json.loads((small_v2_features / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["feature_set_version"] == "1" and manifest["contract_version"] == "1.2"
    assert manifest["feature_count"] == 24
    assert manifest["source_dataset"]["version"] == "dataset-v2"
    # the split files' hashes, never the dataset manifest's (it holds a generation time)
    assert "manifest_sha256" not in manifest["source_dataset"]
    for split in ("train", "validation", "test"):
        digest = manifest["source_dataset"]["files"][f"{split}.csv"]
        assert digest == sha256(small_v2_dataset / f"{split}.csv")
    for name, digest in manifest["files"].items():
        assert sha256(small_v2_features / name) == digest, name
    assert set(manifest["files"]) == {
        *(OUTPUTS - {"manifest.json", "charts"}),
        *(f"charts/{c}" for c in CHARTS),
    }
    assert "generated_at" not in manifest
    params = json.loads((small_v2_features / "transformer-params.json").read_text("utf-8"))
    assert params["fitted_on"]["split"] == "train"
    assert params["fitted_on"]["sha256"] == manifest["source_dataset"]["files"]["train.csv"]


def test_two_runs_give_identical_bytes(
    small_v2_dataset: Path, small_v2_features: Path, tmp_path: Path
) -> None:
    again = tmp_path / "again"
    assert main(["--dataset", str(small_v2_dataset), "--out", str(again)]) == 0
    for path in small_v2_features.rglob("*"):
        if path.is_file():
            relative = path.relative_to(small_v2_features)
            assert (again / relative).read_bytes() == path.read_bytes(), relative


def test_the_report_names_its_findings(small_v2_features: Path) -> None:
    report = (small_v2_features / "feature-report.md").read_text(encoding="utf-8")
    for heading in (
        "## Matrices",
        "## Fitted params",
        "## Summary statistics",
        "## Correlation",
        "## Which features separate each scenario",
    ):
        assert heading in report, heading
    assert "charts/correlation.png" in report and "charts/scenario-separation.png" in report
    assert "constant" in report
    assert "\r" not in report


def test_over_the_size_limit_the_csvs_are_git_ignored(
    small_v2_dataset: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(build_module, "COMMIT_LIMIT_MB", 0)
    out = tmp_path / "big"
    assert main(["--dataset", str(small_v2_dataset), "--out", str(out)]) == 0
    assert "*.csv" in (out / ".gitignore").read_text(encoding="utf-8")
    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["csv_committed"] is False
    monkeypatch.setattr(build_module, "COMMIT_LIMIT_MB", 20)
    assert main(["--dataset", str(small_v2_dataset), "--out", str(out)]) == 0
    assert not (out / ".gitignore").exists()


def test_relative_paths_are_resolved_against_the_service_folder(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, small_v2_dataset: Path
) -> None:
    monkeypatch.setattr(build_module, "SERVICE_DIR", tmp_path)
    shutil.copytree(small_v2_dataset, tmp_path / "data" / "dataset-v2")
    assert main(["--dataset", "data/dataset-v2", "--out", "data/features-v1"]) == 0
    assert (tmp_path / "data" / "features-v1" / "X_train.csv").is_file()


def copy_dataset(source: Path, target: Path) -> Path:
    shutil.copytree(source, target)
    return target


def test_refusals_write_nothing(
    small_v2_dataset: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "out"
    assert main(["--dataset", str(tmp_path / "nothing"), "--out", str(out)]) == 1
    assert "no manifest.json" in capsys.readouterr().err

    tampered = copy_dataset(small_v2_dataset, tmp_path / "tampered")
    lines = (tampered / "test.csv").read_bytes().splitlines(keepends=True)
    (tampered / "test.csv").write_bytes(b"".join([*lines, lines[-1]]))  # one row twice
    assert main(["--dataset", str(tampered), "--out", str(out)]) == 1
    assert "test.csv does not match the dataset manifest" in capsys.readouterr().err

    older = copy_dataset(small_v2_dataset, tmp_path / "older")
    manifest = json.loads((older / "manifest.json").read_text(encoding="utf-8"))
    manifest["contract_version"] = "1.1"
    (older / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    assert main(["--dataset", str(older), "--out", str(out)]) == 1
    assert "needs a contract 1.2 dataset" in capsys.readouterr().err

    v1 = Path(__file__).resolve().parents[1] / "data" / "dataset-v1"
    assert main(["--dataset", str(v1), "--out", str(out)]) == 1
    assert not out.exists()


# --- the dataset reader --------------------------------------------------------------------------


def write(path: Path, text: str) -> Path:
    path.write_text(text, encoding="utf-8", newline="")
    return path


def test_read_split_types_every_column(tmp_path: Path) -> None:
    path = write(
        tmp_path / "s.csv",
        "hour_of_day,device_unrecognised,org_failure_rate_24h,reason_codes,event_type,"
        "org_seconds_since_last_session\n"
        "3,true,0.25,wrong_nonce|status_stale,verified,\n"
        "4,false,1.0,,rejected,90\n"
        "5,,0,,rejected,0\n",
    )
    columns = read_split(path)
    assert columns["hour_of_day"] == [3, 4, 5]
    assert columns["device_unrecognised"] == [True, False, None]
    assert columns["org_failure_rate_24h"] == [0.25, 1.0, 0.0]
    assert columns["reason_codes"] == [("wrong_nonce", "status_stale"), None, None]
    assert columns["event_type"] == ["verified", "rejected", "rejected"]
    assert columns["org_seconds_since_last_session"] == [None, 90, 0]


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("", "empty"),
        ("hour_of_day,event_type\n3\n", "a row has 1 cells"),
        ("device_unrecognised\nyes\n", "device_unrecognised: not true / false"),
        ("hour_of_day\nthree\n", "hour_of_day: not a number"),
        ("org_failure_rate_24h\nhalf\n", "org_failure_rate_24h: not a number"),
    ],
)
def test_read_split_refuses_bad_files(tmp_path: Path, text: str, message: str) -> None:
    with pytest.raises(DatasetError, match=message):
        read_split(write(tmp_path / "s.csv", text))
    with pytest.raises(DatasetError, match="no such dataset file"):
        read_split(tmp_path / "absent.csv")


# --- report statistics ---------------------------------------------------------------------------


def test_average_ranks_share_ties() -> None:
    ranks = average_ranks(np.array([3.0, 1.0, 3.0, 2.0, 3.0]))
    assert ranks.tolist() == [4.0, 1.0, 4.0, 2.0, 4.0]


def test_auc_is_the_mann_whitney_probability() -> None:
    high, low = np.array([5.0, 6.0]), np.array([1.0, 2.0, 3.0])
    assert auc(high, low) == 1.0
    assert auc(low, high) == 0.0
    assert auc(np.array([1.0, 1.0]), np.array([1.0])) == 0.5
    assert auc(np.array([2.0]), np.array([1.0, 2.0, 3.0])) == pytest.approx(0.5)
    assert auc(np.array([]), low) == 0.5


def test_summary_flags_constant_and_near_constant_columns() -> None:
    train = np.zeros((200, 3))
    train[:, 1] = np.arange(200)
    train[0, 2] = 1.0  # 199 of 200 the same: 0.995 >= 0.99
    rows = summary_rows(["a", "b", "c"], train)
    assert [row[-1] for row in rows] == ["constant", "", "near-constant"]
    assert rows[0][0] == "`a`"


def test_correlation_is_zero_for_constant_columns_and_one_on_the_diagonal() -> None:
    x = np.arange(10, dtype=np.float64)
    train = np.column_stack([x, 2 * x + 1, -x, np.ones(10)])
    r = correlation(train)
    assert r[0, 1] == pytest.approx(1.0) and r[0, 2] == pytest.approx(-1.0)
    assert r[0, 3] == 0.0 and r[3, 3] == 1.0
    assert not np.isnan(r).any()


def test_separation_compares_each_scenario_with_normal() -> None:
    validation = np.array([[0.0], [0.0], [1.0], [5.0]])
    groups = ["normal", "normal", "burst_sessions", "burst_sessions"]
    got = separation(["f"], validation, groups)
    assert list(got) == ["burst_sessions"]
    assert got["burst_sessions"] == [("f", 0.0, 3.0, 1.0)]
