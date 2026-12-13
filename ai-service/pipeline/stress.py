"""THE out-of-distribution stress set (evaluation only; docs/ai/evaluation.md §8).

    python -m pipeline.stress --config pipeline/config/stress-v1.yaml          (from ai-service/)

A second synthetic world from the SAME generator (pipeline/synthesize.py) with shifted parameters:
another seed and period, other organisation profiles and volumes, other working hours, legitimate
busy peaks (month-end days, a mid-morning rush) and anomaly episodes at several INTENSITY levels
(each episode's sizes scaled by its level: 0.35 = a subtle episode, 1.0 = dataset v2's size). Every
row goes to one evaluation set: there is no train / validation split, and model/data.py refuses any
path under data/stress-v1/ for training or tuning.

The rows are written in contract 1.2 columns (dataset_columns("1.2"), the same as dataset v2) and
transformed with the SAVED feature params of feature set v1 (data/features-v1/transformer-params.json,
whose SHA-256 must be the model manifest's): nothing is refitted. Writes into output.dir:
dataset.csv, X_stress.csv, y_stress.csv (is_anomaly, anomaly_type, episode_id, source, intensity),
episodes.csv, datasheet.md and manifest.json. Deterministic: the same config and params give the same
bytes in every file but manifest.json (generated_at, source commit).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

import pandas as pd

from features.build import matrix_csv
from features.data import parse_split
from features.registry import FEATURE_NAMES
from features.transformer import FeatureTransformer, FeatureTransformerError
from pipeline.combine import combine, csv_lines, pii_scan, to_csv_text
from pipeline.common import (
    EVENT_COLUMNS,
    LABEL_COLUMNS,
    SERVICE_DIR,
    PipelineError,
    colombo_offset,
    from_ms,
    load_config,
)
from pipeline.features_context import add_context
from pipeline.run import source_commit
from pipeline.synthesize import Generator, synthesize
from pipeline.validate import Report, check_contract, check_labels, check_scenarios
from pipeline.validate import point_in_time_check as pit_check

FRAME_COLUMNS: Final = [*EVENT_COLUMNS, *LABEL_COLUMNS, "_t", "seq"]
Y_COLUMNS: Final = ("is_anomaly", "anomaly_type", "episode_id", "source", "intensity")
# a scaled size below 2 would make e.g. a "multi-verifier" episode of one verifier: not an anomaly
MIN_SCALED: Final = 2


class StressGenerator(Generator):
    """Generator with the stress section of the config (see the module doc)."""

    def __post_init__(self) -> None:
        super().__post_init__()
        stress: dict[str, Any] = self.config.get("stress", {})
        self.levels: tuple[float, ...] = tuple(float(v) for v in stress["intensity_levels"])
        if not self.levels or not all(0 < v <= 2 for v in self.levels):
            raise PipelineError("stress.intensity_levels: fractions in (0, 2]")
        self.month_end: dict[str, Any] = stress.get("month_end", {})
        self.rush: dict[str, Any] = stress.get("rush_hours", {})
        self.current_intensity = 1.0
        self.intensity_of: dict[str, float] = {}

    def is_month_end(self, day: int) -> bool:
        last = int(self.month_end.get("last_days", 0))
        if last <= 0:
            return False
        local = (from_ms(self.colombo(day, 12)) + colombo_offset(self.config)).date()
        following = (from_ms(self.colombo(day + last, 12)) + colombo_offset(self.config)).date()
        return following.month != local.month

    def day_factor(self, day: int) -> float:
        factor = super().day_factor(day)
        if self.is_month_end(day):
            factor *= float(self.month_end.get("factor", 1.0))
        return factor

    def working_time(self) -> float:
        share = float(self.rush.get("share", 0.0))
        if share > 0 and self.chance(share):
            return self.uniform(self._hours(self.rush["start"]), self._hours(self.rush["end"]))
        return super().working_time()

    def episode_days(self, episodes: int) -> list[int]:
        """Any day of the period: the stress set has no splits."""
        return [self.integer(0, self.days - 1) for _ in range(episodes)]

    def scaled(self, bounds: list[int]) -> int:
        intensity = float(self.config["anomalies"].get("intensity", 1.0)) * self.current_intensity
        low, high = (max(MIN_SCALED, round(b * intensity)) for b in bounds)
        return self.integer(low, max(low, high))

    def anomalies(self) -> None:
        cfg = self.config["anomalies"]
        plan = [(name, spec) for name, spec in cfg["scenarios"].items()] + [
            (name, spec) for name, spec in cfg.get("extras", {}).items() if spec.get("enabled")
        ]
        for name, spec in plan:
            self.episodes[name] = []
            for n, day in enumerate(self.episode_days(int(spec["episodes"]))):
                episode = f"ep-{name}-{n + 1:03d}"
                self.current_intensity = self.levels[n % len(self.levels)]
                self.intensity_of[episode] = self.current_intensity
                self.episodes[name].append(episode)
                getattr(self, f"_episode_{name}")(spec, day, (name, episode))
        self.current_intensity = 1.0


def org_profiles(config: dict[str, Any], real_orgs: int = 0) -> dict[str, str]:
    """org_pseudonym -> profile of the synthetic organisations. combine.org_pseudonyms numbers the
    (source, id) pairs in sorted order, so after `real_orgs` real ones come the sorted syn-<profile>-NN
    ids of the config."""
    ids = sorted(
        (f"syn-{profile}-{n + 1:02d}", str(profile))
        for profile, count in config["organisations"].items()
        for n in range(int(count))
    )
    return {f"org_{real_orgs + i + 1:03d}": profile for i, (_, profile) in enumerate(ids)}


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def _lines(header: tuple[str, ...] | list[str], rows: list[list[Any]]) -> str:
    return "\n".join([",".join(header), *(",".join(_cell(v) for v in row) for row in rows)]) + "\n"


def datasheet(config: dict[str, Any], manifest: dict[str, Any]) -> str:
    counts = manifest["counts"]
    scenario_rows = "\n".join(
        f"| {name} | {entry['rows']} | {entry['episodes']} |"
        for name, entry in counts["by_scenario"].items()
    )
    level_rows = "\n".join(
        f"| {level} | {entry['rows']} | {entry['episodes']} |"
        for level, entry in counts["by_intensity"].items()
    )
    stress = config["stress"]
    hours = config["working_hours"]
    orgs = ", ".join(f"{k} {v}" for k, v in config["organisations"].items())
    return f"""# Datasheet: stress set `{config["version"]}` (evaluation only)

Generated by `python -m pipeline.stress --config pipeline/config/stress-v1.yaml`. Synthetic only: no
real event, no person, no identifier. **Never used for training, model selection or the threshold**
(model/data.py refuses any path under `data/stress-v1/`). Design and use: docs/ai/evaluation.md §8.

## Motivation

The test split of dataset v2 comes from the same generator, seed and parameters as the training data.
This set asks how iforest-v1 behaves when the world shifts: other verifiers, volumes and hours,
legitimate busy peaks, and subtler anomalies. It is out-of-distribution *within the same generator*,
not real traffic.

## Composition

- {counts["rows"]} rows: {counts["normal"]} normal, {counts["anomalies"]} anomalous in
  {counts["episodes"]} episodes; contract {config["contract_version"]} columns (the same as dataset v2).
- Seed {config["seed"]}; period {config["period"]["start"]} for {config["period"]["days"]} days
  (Colombo calendar, UTC+05:30).
- Organisations: {orgs} (profiles and volumes differ from dataset v2; `telco` is new).
- Working hours {hours["start"]}-{hours["end"]}, lunch {hours["lunch"]["start"]}-{hours["lunch"]["end"]},
  {float(hours["outside_hours_share"]) * 100:.0f} % of sessions in the shoulders.
- Busy but legitimate: the last {stress["month_end"]["last_days"]} days of a month carry
  {stress["month_end"]["factor"]}x the sessions; {float(stress["rush_hours"]["share"]) * 100:.0f} %
  of sessions fall in a {stress["rush_hours"]["start"]}-{stress["rush_hours"]["end"]} rush.
- Intensity levels {", ".join(str(v) for v in stress["intensity_levels"])}: episode sizes are scaled
  by the level (minimum {MIN_SCALED}), assigned in turn to each scenario's episodes.

| anomaly type | rows | episodes |
|---|---|---|
{scenario_rows}

| intensity | anomaly rows | episodes |
|---|---|---|
{level_rows}

## Processing

Context features point in time (pipeline/features_context.py), combined and pseudonymised like dataset
v2 (pipeline/combine.py, PII deny-list scan), validated (contract, labels, scenarios, point in time),
then transformed with the saved feature set v1 params (SHA-256 `{manifest["transformer_params_sha256"]}`).

## Limitations

Same generator family as training (same bias, same anomaly mechanics); synthetic only; intensity
scales sizes, not the kind of signal; month-end and rush peaks are assumptions, not measured Sri Lankan
traffic (verify against real data when it exists).
"""


def build(config: dict[str, Any], params_text: str) -> dict[str, Any]:
    """Every output in memory: {"texts": {name: str}, "report", "pii_hits", "info"}."""
    version = config["contract_version"]
    generator = StressGenerator(config)
    synthetic, episodes = synthesize(config, generator)
    events = synthetic[FRAME_COLUMNS].astype(object)
    events = events.where(pd.notna(events), None)
    featured = add_context(events)
    dataset = combine(featured, colombo_offset(config), version)

    report = Report()
    check_contract(dataset, report, version)
    check_labels(dataset, report)
    check_scenarios(dataset, config, report)
    pit_check(featured, config, report, int(config["seed"]))

    dataset_text = to_csv_text(dataset, csv_lines(dataset))
    table = parse_split(dataset_text, "dataset.csv")
    try:
        transformer = FeatureTransformer.from_json(params_text)
        matrix = transformer.transform(table)
    except FeatureTransformerError as exc:
        raise PipelineError(f"transformer params: {exc}") from None
    intensity = generator.intensity_of
    y_rows = [
        [a, kind, ep, src, intensity.get(ep) if ep else None]
        for a, kind, ep, src in zip(
            table["is_anomaly"],
            table["anomaly_type"],
            table["episode_id"],
            table["source"],
            strict=True,
        )
    ]
    by_episode: dict[str, dict[str, Any]] = {}
    for ep, kind, at, org in zip(
        table["episode_id"],
        table["anomaly_type"],
        table["occurred_at"],
        table["org_pseudonym"],
        strict=True,
    ):
        if ep is None:
            continue
        entry = by_episode.setdefault(
            ep, {"type": kind, "rows": 0, "first": at, "last": at, "orgs": set()}
        )
        entry["rows"] += 1
        entry["last"] = max(entry["last"], at)
        entry["first"] = min(entry["first"], at)
        entry["orgs"].add(org)
    episode_rows = [
        [
            ep,
            e["type"],
            intensity[ep],
            e["rows"],
            "|".join(sorted(e["orgs"])),
            e["first"],
            e["last"],
        ]
        for ep, e in sorted(by_episode.items())
    ]
    texts = {
        "dataset.csv": dataset_text,
        "X_stress.csv": matrix_csv(FEATURE_NAMES, matrix),
        "y_stress.csv": _lines(Y_COLUMNS, y_rows),
        "episodes.csv": _lines(
            ("episode_id", "anomaly_type", "intensity", "rows", "org_pseudonyms", "first", "last"),
            episode_rows,
        ),
    }
    hits = pii_scan([(n, t) for n, t in texts.items() if n in ("dataset.csv", "episodes.csv")])
    by_scenario: dict[str, dict[str, int]] = {}
    by_level: dict[str, dict[str, int]] = {}
    for _, kind, level, rows, *_ in episode_rows:
        s = by_scenario.setdefault(kind, {"rows": 0, "episodes": 0})
        s["rows"] += rows
        s["episodes"] += 1
        lv = by_level.setdefault(str(level), {"rows": 0, "episodes": 0})
        lv["rows"] += rows
        lv["episodes"] += 1
    anomalies = sum(1 for a in table["is_anomaly"] if a)
    info = {
        "rows": len(table["is_anomaly"]),
        "normal": len(table["is_anomaly"]) - anomalies,
        "anomalies": anomalies,
        "episodes": len(episode_rows),
        "by_scenario": dict(sorted(by_scenario.items())),
        "by_intensity": dict(sorted(by_level.items(), key=lambda kv: float(kv[0]))),
        "shape": [int(matrix.shape[0]), int(matrix.shape[1])],
        "episodes_by_scenario": {k: len(v) for k, v in sorted(episodes.items())},
    }
    return {"texts": texts, "report": report, "pii_hits": hits, "info": info}


def manifest_of(
    config: dict[str, Any], params_sha256: str, result: dict[str, Any], hashes: dict[str, str]
) -> dict[str, Any]:
    return {
        "version": config["version"],
        "purpose": "out-of-distribution stress test: evaluation only, never training or tuning",
        "contract_version": config["contract_version"],
        "seed": config["seed"],
        "config_sha256": config["_sha256"],
        "transformer_params_sha256": params_sha256,
        "feature_names": list(FEATURE_NAMES),
        "source_commit": source_commit(),
        "generated_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "counts": {k: v for k, v in result["info"].items() if k != "shape"},
        "shape": {"X_stress.csv": result["info"]["shape"]},
        "intensity_levels": [float(v) for v in config["stress"]["intensity_levels"]],
        "org_profiles": org_profiles(config),
        "files": dict(sorted(hashes.items())),
    }


def write(
    output: Path, config: dict[str, Any], params_sha256: str, result: dict[str, Any]
) -> dict[str, Any]:
    output.mkdir(parents=True, exist_ok=True)
    hashes: dict[str, str] = {}
    for name, text in sorted(result["texts"].items()):
        data = text.encode("utf-8")
        (output / name).write_bytes(data)
        hashes[name] = hashlib.sha256(data).hexdigest()
    draft = manifest_of(config, params_sha256, result, hashes)
    sheet = datasheet(config, draft).encode("utf-8")
    (output / "datasheet.md").write_bytes(sheet)
    hashes["datasheet.md"] = hashlib.sha256(sheet).hexdigest()
    manifest = manifest_of(config, params_sha256, result, hashes)
    (output / "manifest.json").write_bytes((json.dumps(manifest, indent=2) + "\n").encode("utf-8"))
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m pipeline.stress", description=__doc__.splitlines()[0]
    )
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--out", type=Path, default=None, help="default: the config's output.dir")
    args = parser.parse_args(argv)
    try:
        config = load_config(args.config)
        if "stress" not in config:
            raise PipelineError("config: 'stress' is missing (not a stress config)")
        params_path = Path(str(config["stress"]["transformer_params"]))
        if not params_path.is_absolute():
            params_path = SERVICE_DIR / params_path
        params_bytes = params_path.read_bytes()
        params_sha = hashlib.sha256(params_bytes).hexdigest()
        expected = config["stress"].get("transformer_params_sha256")
        if expected != params_sha:
            raise PipelineError("transformer params: SHA-256 differs from the config (refused)")
        result = build(config, params_bytes.decode("utf-8"))
        report: Report = result["report"]
        for hit in result["pii_hits"]:
            print(
                f"PII scan: {hit['pattern']} in {hit['file']} line {hit['line']}", file=sys.stderr
            )
        for error in report.errors:
            print(f"validation: {error}", file=sys.stderr)
        if result["pii_hits"] or not report.ok:
            print("stress set NOT written: fix the errors above", file=sys.stderr)
            return 1
        output = args.out or SERVICE_DIR / str(config["output"]["dir"])
        manifest = write(output, config, params_sha, result)
    except (PipelineError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    counts = manifest["counts"]
    print(f"stress set {manifest['version']} written to {output}")
    print(
        f"rows {counts['rows']} (normal {counts['normal']}, anomalies {counts['anomalies']} in "
        f"{counts['episodes']} episodes)"
    )
    print(
        "intensity "
        + ", ".join(f"{k}: {v['episodes']} ep" for k, v in counts["by_intensity"].items())
    )
    print(f"X_stress.csv sha256 {manifest['files']['X_stress.csv']}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
