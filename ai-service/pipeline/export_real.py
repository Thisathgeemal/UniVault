"""Real verification events: read the backend's export (npm run analytics:export, CSV or JSONL).

The pipeline never opens the backend's database: its only input is the export file (pseudonymised
per export by default; raw ids only with --keep-org-ids). Older exports (event schema version 1 or
2, before migration 0026) have no credential counts and no device_unrecognised: the counts stay null
(unknown) and device_unrecognised is derived from device_platform / wallet_version with the
backend's release list, exactly as recordEvent() would have (wallet-releases.ts). Exports before
schema version 4 (migration 0027) have no org_distinct_credentials_1h: null (unknown; the
credential hashes never leave the backend, so it cannot be recomputed).

Exports from event schema version 5 (migration 0028, Decision 083) also hold anomaly_scored
rows: the backend's record of an anomaly SCORE of another event, not a verification event. They
are dropped here (never a dataset row, never counted in a context feature) and their anomaly_*
columns ignored.

Labels: source = real; is_anomaly only for events inside a configured labelled window (deliberate
attack or demo runs, config real.labelled_windows: UTC from inclusive, to exclusive, optional raw
org ids), with that window's anomaly_type and one episode id per window.
"""

from __future__ import annotations

import csv
import json
from datetime import datetime
from pathlib import Path
from typing import Any

import pandas as pd

from pipeline.common import EVENT_COLUMNS, SERVICE_DIR, PipelineError, to_ms

# The backend's record of a score (Decision 083): not a verification event, never a dataset row
SCORE_EVENT_TYPE = "anomaly_scored"

# What every export has (schema version 1); the rest is optional
REQUIRED: tuple[str, ...] = (
    "occurred_at",
    "event_type",
    "org",
    "session",
    "template_id",
    "template_version",
    "credential_type",
    "outcome",
    "reason_codes",
    "status_result",
    "status_age_seconds",
    "fetch_after_create_ms",
    "response_after_fetch_ms",
    "verification_duration_ms",
    "request_fetch_count",
    "device_platform",
    "wallet_version",
    "network_hint",
    "schema_version",
)
INTEGERS = {
    "template_version",
    "status_age_seconds",
    "fetch_after_create_ms",
    "response_after_fetch_ms",
    "verification_duration_ms",
    "request_fetch_count",
    "credential_verifications_1h",
    "credential_distinct_verifiers_1h",
    "org_distinct_credentials_1h",
    "schema_version",
}


def _text(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value)
    return text if text != "" else None


def _integer(value: Any) -> int | None:
    text = _text(value)
    if text is None:
        return None
    try:
        number = float(text)
    except ValueError:
        raise PipelineError("real export: a number column holds text") from None
    if not number.is_integer():
        raise PipelineError("real export: an integer column holds a fraction")
    return int(number)


def _boolean(value: Any) -> bool | None:
    if isinstance(value, bool) or value is None:
        return value
    text = str(value).strip().lower()
    if text == "":
        return None
    if text in ("true", "false"):
        return text == "true"
    raise PipelineError("real export: device_unrecognised is not a boolean")


def _codes(value: Any) -> tuple[str, ...]:
    if value is None:
        return ()
    if isinstance(value, list):
        return tuple(str(v) for v in value)
    text = str(value)
    return tuple(code for code in text.split("|") if code)


def read_records(path: Path) -> list[dict[str, Any]]:
    """The export's rows as dictionaries (CSV: header row; JSONL: one object per line)."""
    if not path.is_file():
        raise PipelineError(f"real export not found: {path.name}")
    if path.suffix == ".jsonl":
        with path.open(encoding="utf-8") as handle:
            return [json.loads(line) for line in handle if line.strip()]
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def load_wallet_releases(config: dict[str, Any]) -> dict[str, list[str]]:
    path = (SERVICE_DIR / str(config["backend_wallet_releases"])).resolve()
    data = json.loads(path.read_text(encoding="utf-8"))
    return {"android": list(data["android"]), "ios": list(data["ios"])}


def device_unrecognised(
    platform: str | None, version: str | None, releases: dict[str, list[str]]
) -> bool | None:
    """recordEvent()'s rule (Decision 072): null without a wallet contact."""
    if platform is None:
        return None
    if platform == "unknown" or version is None:
        return True
    return version not in releases.get(platform, [])


def _labels(row: dict[str, Any], windows: list[dict[str, Any]]) -> tuple[str, str] | None:
    at = row["occurred_at"]
    for n, window in enumerate(windows):
        start = datetime.fromisoformat(str(window["from"]).replace("Z", "+00:00"))
        end = datetime.fromisoformat(str(window["to"]).replace("Z", "+00:00"))
        orgs = window.get("orgs")
        if start <= at < end and (not orgs or row["org"] in orgs):
            return str(window["anomaly_type"]), f"ep-real-{n + 1:03d}"
    return None


def load_real(path: Path, config: dict[str, Any]) -> pd.DataFrame:
    """The export as an event frame (EVENT_COLUMNS + labels + seq + _t), oldest first."""
    records = read_records(path)
    if records:
        missing = [c for c in REQUIRED if c not in records[0]]
        if missing:
            raise PipelineError(f"real export: missing columns {', '.join(missing)}")
    releases = load_wallet_releases(config)
    windows = list(config.get("real", {}).get("labelled_windows") or [])
    rows: list[dict[str, Any]] = []
    for record in records:
        if _text(record.get("event_type")) == SCORE_EVENT_TYPE:
            continue
        row: dict[str, Any] = {}
        for column in EVENT_COLUMNS:
            value = record.get(column)
            if column == "occurred_at":
                text = _text(value)
                if text is None:
                    raise PipelineError("real export: occurred_at is empty")
                row[column] = datetime.fromisoformat(text.replace("Z", "+00:00"))
            elif column == "reason_codes":
                row[column] = _codes(value)
            elif column == "device_unrecognised":
                row[column] = _boolean(value)
            elif column in INTEGERS:
                row[column] = _integer(value)
            else:
                row[column] = _text(value)
        schema = _integer(record.get("schema_version")) or 1
        if schema < 3:
            row["device_unrecognised"] = device_unrecognised(
                row["device_platform"], row["wallet_version"], releases
            )
            row["credential_verifications_1h"] = None
            row["credential_distinct_verifiers_1h"] = None
        if schema < 4:
            row["org_distinct_credentials_1h"] = None
        label = _labels(row, windows)
        row["source"] = "real"
        row["is_anomaly"] = label is not None
        row["anomaly_type"] = label[0] if label else None
        row["episode_id"] = label[1] if label else None
        row["_t"] = to_ms(row["occurred_at"])
        rows.append(row)
    rows.sort(key=lambda r: r["_t"])  # stable: the export's own order within a millisecond
    for seq, row in enumerate(rows):
        row["seq"] = seq
    columns = [*EVENT_COLUMNS, "source", "is_anomaly", "anomaly_type", "episode_id", "_t", "seq"]
    return pd.DataFrame(rows, columns=columns, dtype=object)
