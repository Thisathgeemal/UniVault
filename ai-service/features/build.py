"""THE feature matrices of feature set v1 (docs/ai/features-v1.md, Decision 076).

    python -m features.build --dataset data/dataset-v2 --out data/features-v1

(from ai-service/, with the venv). Fits FeatureTransformer on the dataset's train.csv ONLY, then
writes: X_train.csv, X_validation.csv, X_test.csv (features only, FEATURE_NAMES order),
y_validation.csv, y_test.csv (is_anomaly, anomaly_type, episode_id, source: never features),
feature_names.json, transformer-params.json, feature-report.md + charts/*.png and manifest.json
(SHA-256 of every file, counts, shapes, the source split files' hashes). Deterministic: the same
dataset gives the same bytes in every file but manifest.json's source_commit. The CSVs are
committed while they total at most COMMIT_LIMIT_MB; above it a .gitignore keeps them local.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Final

from features.data import LABEL_COLUMNS, DatasetError, read_split
from features.registry import CONTRACT_VERSION, FEATURE_NAMES, FEATURE_SET_VERSION
from features.report import feature_report
from features.transformer import FeatureTransformer, FeatureTransformerError, FloatMatrix
from pipeline.common import SERVICE_DIR
from pipeline.run import source_commit

SPLITS: Final = ("train", "validation", "test")
COMMIT_LIMIT_MB: Final = 20
IGNORE_FILE: Final = ".gitignore"
IGNORE_TEXT: Final = (
    "# Written by features.build: the CSVs are over the commit limit, so they are not committed.\n"
    "# Regenerate them: docs/ai/features-v1.md (byte-identical, manifest.json).\n"
    "*.csv\n"
)


def number(value: float) -> str:
    """Shortest round-trip text of a float; whole numbers without '.0'."""
    return str(int(value)) if value.is_integer() else repr(value)


def matrix_csv(names: Sequence[str], matrix: FloatMatrix) -> str:
    lines = [",".join(names)]
    lines += [",".join(number(float(v)) for v in row) for row in matrix]
    return "\n".join(lines) + "\n"


def labels_csv(columns: dict[str, list[Any]]) -> str:
    def cell(value: Any) -> str:
        if value is None:
            return ""
        if isinstance(value, bool):
            return "true" if value else "false"
        return str(value)

    rows = zip(*(columns[name] for name in LABEL_COLUMNS), strict=True)
    lines = [",".join(LABEL_COLUMNS), *(",".join(cell(v) for v in row) for row in rows)]
    return "\n".join(lines) + "\n"


def build(dataset_dir: Path) -> dict[str, Any]:
    """Every output in memory: {"files": {name: bytes}, "info": {...}}."""
    manifest_path = dataset_dir / "manifest.json"
    if not manifest_path.is_file():
        raise DatasetError("the dataset folder has no manifest.json")
    manifest = json.loads(manifest_path.read_bytes())
    if manifest.get("contract_version") != CONTRACT_VERSION:
        raise DatasetError(f"feature set v1 needs a contract {CONTRACT_VERSION} dataset")
    for name in SPLITS:  # the files the manifest describes, before anything is read from them
        path = dataset_dir / f"{name}.csv"
        recorded = manifest.get("files", {}).get(f"{name}.csv")
        if not path.is_file() or recorded != hashlib.sha256(path.read_bytes()).hexdigest():
            raise DatasetError(f"{name}.csv does not match the dataset manifest")
    splits = {name: read_split(dataset_dir / f"{name}.csv") for name in SPLITS}
    transformer = FeatureTransformer().fit(
        splits["train"],
        dataset_version=str(manifest["version"]),
        train_sha256=manifest["files"]["train.csv"],
    )
    matrices = {name: transformer.transform(table) for name, table in splits.items()}
    files: dict[str, bytes] = {}
    for name, matrix in matrices.items():
        files[f"X_{name}.csv"] = matrix_csv(FEATURE_NAMES, matrix).encode("utf-8")
    for name in ("validation", "test"):
        files[f"y_{name}.csv"] = labels_csv(splits[name]).encode("utf-8")
    files["feature_names.json"] = (json.dumps(list(FEATURE_NAMES), indent=2) + "\n").encode()
    files["transformer-params.json"] = transformer.to_json().encode("utf-8")
    shapes = [[f"X_{n}.csv", m.shape[0], m.shape[1]] for n, m in matrices.items()]
    info = {
        "dataset_version": manifest["version"],
        "shapes": shapes,
    }
    report, charts = feature_report(
        names=FEATURE_NAMES,
        train=matrices["train"],
        validation=matrices["validation"],
        validation_types=splits["validation"]["anomaly_type"],
        params=transformer.params,
        info=info,
    )
    files["feature-report.md"] = report.encode("utf-8")
    files.update(charts)
    by_scenario: dict[str, dict[str, int]] = {}
    for name in SPLITS:
        counts: dict[str, int] = {}
        for value in splits[name]["anomaly_type"]:
            key = "normal" if value is None else str(value)
            counts[key] = counts.get(key, 0) + 1
        by_scenario[name] = dict(sorted(counts.items()))
    csv_bytes = sum(len(data) for name, data in files.items() if name.endswith(".csv"))
    info.update(
        {
            "csv_bytes": csv_bytes,
            "csv_committed": csv_bytes <= COMMIT_LIMIT_MB * 1024 * 1024,
            "by_scenario": by_scenario,
            "source_files": {f"{n}.csv": manifest["files"][f"{n}.csv"] for n in SPLITS},
        }
    )
    return {"files": files, "info": info, "transformer": transformer, "matrices": matrices}


def manifest_of(result: dict[str, Any]) -> dict[str, Any]:
    info = result["info"]
    return {
        "feature_set_version": FEATURE_SET_VERSION,
        "contract_version": CONTRACT_VERSION,
        "feature_count": len(FEATURE_NAMES),
        "source_dataset": {
            "version": info["dataset_version"],
            "files": info["source_files"],
        },
        "source_commit": source_commit(),
        "shapes": {name: [rows, cols] for name, rows, cols in info["shapes"]},
        "rows_by_scenario": info["by_scenario"],
        "csv_bytes": info["csv_bytes"],
        "csv_committed": info["csv_committed"],
        "files": {
            name: hashlib.sha256(data).hexdigest() for name, data in sorted(result["files"].items())
        },
    }


def write(output: Path, result: dict[str, Any]) -> dict[str, Any]:
    for name, data in result["files"].items():
        path = output / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    manifest = manifest_of(result)
    ignore = output / IGNORE_FILE
    if manifest["csv_committed"]:
        ignore.unlink(missing_ok=True)
    else:
        ignore.write_bytes(IGNORE_TEXT.encode("utf-8"))
    (output / "manifest.json").write_bytes((json.dumps(manifest, indent=2) + "\n").encode())
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m features.build", description=__doc__.splitlines()[0]
    )
    parser.add_argument("--dataset", required=True, type=Path, help="e.g. data/dataset-v2")
    parser.add_argument("--out", required=True, type=Path, help="e.g. data/features-v1")
    args = parser.parse_args(argv)
    dataset = args.dataset if args.dataset.is_absolute() else SERVICE_DIR / args.dataset
    output = args.out if args.out.is_absolute() else SERVICE_DIR / args.out
    try:
        result = build(dataset)
    except (DatasetError, FeatureTransformerError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    manifest = write(output, result)
    print(f"feature set v{FEATURE_SET_VERSION} ({len(FEATURE_NAMES)} features) written to {output}")
    print("shapes " + ", ".join(f"{k} {v[0]}x{v[1]}" for k, v in manifest["shapes"].items()))
    where = "committed" if manifest["csv_committed"] else "git-ignored (over the limit)"
    print(f"CSV {manifest['csv_bytes']} bytes: {where}")
    for name in ("X_train.csv", "X_validation.csv", "X_test.csv", "transformer-params.json"):
        print(f"{name} sha256 {manifest['files'][name]}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
