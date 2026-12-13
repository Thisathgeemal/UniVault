"""THE dataset command: export → context features → synthesize → combine → validate → split → save.

    python -m pipeline.run --config pipeline/config/dataset-v1.yaml --real <export.csv|jsonl>

(from ai-service/, with the venv). Without --real the dataset is synthetic only (the manifest says
so). Any validation error or PII hit fails the run (exit 1) and nothing is written. Writes into the
config's output.dir (relative to ai-service/): dataset.csv, train.csv, validation.csv, test.csv,
manifest.json, datasheet.md, validation-report.md. The same config, seed and input give the same
bytes in every file but manifest.json (which also holds generated_at and the source commit).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from pipeline.combine import combine, csv_lines, pii_scan, to_csv_text
from pipeline.common import (
    EVENT_COLUMNS,
    LABEL_COLUMNS,
    SERVICE_DIR,
    PipelineError,
    colombo_offset,
    load_config,
    sha256_file,
)
from pipeline.export_real import load_real
from pipeline.features_context import add_context
from pipeline.report import datasheet, validation_report
from pipeline.split import SPLITS, assign
from pipeline.synthesize import synthesize
from pipeline.validate import (
    Report,
    check_contract,
    check_labels,
    check_scenarios,
    check_splits,
    compare_real_synthetic,
    point_in_time_check,
)

FRAME_COLUMNS = [*EVENT_COLUMNS, *LABEL_COLUMNS, "_t", "seq"]
CSV_FILES = ("dataset.csv", "train.csv", "validation.csv", "test.csv")
IGNORE_FILE = ".gitignore"
IGNORE_TEXT = (
    "# Written by pipeline.run: the CSVs are over output.commit_limit_mb, so they are not\n"
    "# committed.\n"
    "# Regenerate them with the command in docs/ai/dataset-v1.md (byte-identical, manifest.json).\n"
    "*.csv\n"
)


def source_commit() -> str:
    """The repository's commit (+ '-dirty' with uncommitted changes); 'unknown' outside git."""
    git = shutil.which("git")
    if git is None:
        return "unknown"
    try:
        head = subprocess.run(  # noqa: S603 (fixed arguments, no shell)
            [git, "rev-parse", "HEAD"],
            cwd=SERVICE_DIR,
            capture_output=True,
            text=True,
            timeout=10,
        )
        if head.returncode != 0:
            return "unknown"
        dirty = subprocess.run(  # noqa: S603
            [git, "status", "--porcelain"],
            cwd=SERVICE_DIR,
            capture_output=True,
            text=True,
            timeout=30,
        )
        return head.stdout.strip() + ("-dirty" if dirty.stdout.strip() else "")
    except (OSError, subprocess.SubprocessError):
        return "unknown"


def build(config: dict[str, Any], real_path: Path | None) -> dict[str, Any]:
    """Every output in memory (no file written): texts, frames, report and counts."""
    real = load_real(real_path, config) if real_path else pd.DataFrame(columns=FRAME_COLUMNS)
    synthetic, _episodes = synthesize(config)
    parts = [frame[FRAME_COLUMNS] for frame in (real, synthetic) if len(frame)]
    events = pd.concat(parts, ignore_index=True).astype(object)
    events = events.where(pd.notna(events), None)
    featured = add_context(events)
    version = config["contract_version"]
    dataset = combine(featured, colombo_offset(config), version)

    report = Report()
    check_contract(dataset, report, version)
    check_labels(dataset, report)
    check_scenarios(dataset, config, report)
    point_in_time_check(featured, config, report, int(config["seed"]))
    compare_real_synthetic(dataset, config, report)

    split_of = assign(dataset, config)
    splits = {name: dataset[split_of == name] for name in SPLITS}
    check_splits(splits, config, report)
    excluded = int((split_of == "excluded").sum())

    lines = csv_lines(dataset)
    texts = {"dataset.csv": to_csv_text(dataset, lines)}
    texts.update({f"{name}.csv": to_csv_text(frame, lines) for name, frame in splits.items()})
    hits = pii_scan(texts.items())
    texts["validation-report.md"] = validation_report(
        dataset, splits, report, hits, excluded, config=config
    )
    texts["datasheet.md"] = datasheet(config, dataset, splits)
    return {
        "featured": featured,
        "dataset": dataset,
        "splits": splits,
        "report": report,
        "pii_hits": hits,
        "excluded": excluded,
        "texts": texts,
        "real_rows": len(real),
    }


def manifest_of(
    config: dict[str, Any], real_path: Path | None, result: dict[str, Any], hashes: dict[str, str]
) -> dict[str, Any]:
    dataset: pd.DataFrame = result["dataset"]
    by_scenario: dict[str, int] = {"normal": int((~dataset["is_anomaly"]).sum())}
    for name, group in dataset[dataset["is_anomaly"]].groupby("anomaly_type"):
        by_scenario[str(name)] = len(group)
    csv_bytes = sum(len(result["texts"][name].encode("utf-8")) for name in CSV_FILES)
    limit = float(config["output"]["commit_limit_mb"]) * 1024 * 1024
    return {
        "version": config["version"],
        "contract_version": config["contract_version"],
        "seed": config["seed"],
        "config_sha256": config["_sha256"],
        "real_input_sha256": sha256_file(real_path) if real_path else None,
        "source_commit": source_commit(),
        "generated_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "counts": {
            "rows": len(dataset),
            "by_source": {s: int((dataset["source"] == s).sum()) for s in ("real", "synthetic")},
            "by_scenario": dict(sorted(by_scenario.items())),
            "episodes": int(dataset["episode_id"].dropna().nunique()),
            "by_split": {name: len(frame) for name, frame in result["splits"].items()},
            "excluded_anomaly_rows": result["excluded"],
        },
        "csv_bytes": csv_bytes,
        "csv_committed": csv_bytes <= limit,
        "files": dict(sorted(hashes.items())),
    }


def write(
    output: Path, config: dict[str, Any], real_path: Path | None, result: dict[str, Any]
) -> dict[str, Any]:
    output.mkdir(parents=True, exist_ok=True)
    hashes: dict[str, str] = {}
    for name, text in sorted(result["texts"].items()):
        data = text.encode("utf-8")
        (output / name).write_bytes(data)
        hashes[name] = hashlib.sha256(data).hexdigest()
    manifest = manifest_of(config, real_path, result, hashes)
    ignore = output / IGNORE_FILE
    if manifest["csv_committed"]:
        ignore.unlink(missing_ok=True)
    else:
        ignore.write_bytes(IGNORE_TEXT.encode("utf-8"))
    (output / "manifest.json").write_bytes(
        (json.dumps(manifest, indent=2, sort_keys=False) + "\n").encode("utf-8")
    )
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m pipeline.run", description=__doc__.splitlines()[0]
    )
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument(
        "--real", type=Path, default=None, help="export of npm run analytics:export"
    )
    parser.add_argument(
        "--out", type=Path, default=None, help="output folder (default: output.dir)"
    )
    args = parser.parse_args(argv)
    try:
        config = load_config(args.config)
        if args.real is not None and not args.real.is_file():
            raise PipelineError("--real: no such file")
        result = build(config, args.real)
        report: Report = result["report"]
        for hit in result["pii_hits"]:
            print(
                f"PII scan: {hit['pattern']} in {hit['file']} line {hit['line']}", file=sys.stderr
            )
        for error in report.errors:
            print(f"validation: {error}", file=sys.stderr)
        if result["pii_hits"] or not report.ok:
            print("dataset NOT written: fix the errors above", file=sys.stderr)
            return 1
        output = args.out or SERVICE_DIR / str(config["output"]["dir"])
        manifest = write(output, config, args.real, result)
    except PipelineError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    counts = manifest["counts"]
    print(f"dataset {manifest['version']} written to {output}")
    sources = counts["by_source"]
    print(f"rows {counts['rows']} (real {sources['real']}, synthetic {sources['synthetic']})")
    print("splits " + ", ".join(f"{k} {v}" for k, v in counts["by_split"].items()))
    print("scenarios " + ", ".join(f"{k} {v}" for k, v in counts["by_scenario"].items()))
    where = "committed" if manifest["csv_committed"] else "git-ignored (over the limit)"
    print(f"CSV {manifest['csv_bytes']} bytes: {where}")
    print(f"dataset.csv sha256 {manifest['files']['dataset.csv']}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
