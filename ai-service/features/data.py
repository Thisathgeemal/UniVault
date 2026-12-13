"""Read a dataset split (pipeline.combine's CSV format) into typed columns: a dict of lists.

The format is the pipeline's own (docs/ai/dataset-v1.md §5): a header row, empty cell = null,
booleans `true` / `false`, reason_codes joined with `|`, LF. Types come from the contract: integer
fields as int, org_failure_rate_24h as float, the booleans as bool, codes as str. No pandas: the
values are exactly what a contract request would hold (serving.py), so training and serving read
the same types.
"""

from __future__ import annotations

import csv
import io
from pathlib import Path
from typing import Any, Final

BOOLEANS: Final = frozenset({"device_unrecognised", "is_anomaly"})
FLOATS: Final = frozenset({"org_failure_rate_24h"})
INTEGERS: Final = frozenset(
    {
        "template_version",
        "hour_of_day",
        "day_of_week",
        "status_age_seconds",
        "request_fetch_count",
        "fetch_after_create_ms",
        "response_after_fetch_ms",
        "verification_duration_ms",
        "org_sessions_1h",
        "org_failures_1h",
        "org_refusals_1h",
        "org_wrong_nonce_1h",
        "org_status_stale_1h",
        "org_fetch_limit_exceeded_1h",
        "org_distinct_network_hints_1h",
        "network_hint_sessions_1h",
        "credential_verifications_1h",
        "credential_distinct_verifiers_1h",
        "org_unrecognised_device_1h",
        "org_distinct_credentials_1h",
        "org_seconds_since_last_session",
    }
)
# the label columns: never features (y files only)
LABEL_COLUMNS: Final = ("is_anomaly", "anomaly_type", "episode_id", "source")


class DatasetError(ValueError):
    """A dataset file that is not in the pipeline's format. Names the column, never a value."""


def _value(column: str, text: str) -> Any:
    if text == "":
        return None
    if column in BOOLEANS:
        if text not in ("true", "false"):
            raise DatasetError(f"{column}: not true / false")
        return text == "true"
    try:
        if column in INTEGERS:
            return int(text)
        if column in FLOATS:
            return float(text)
    except ValueError:
        raise DatasetError(f"{column}: not a number") from None
    if column == "reason_codes":
        return tuple(text.split("|"))
    return text


def parse_split(text: str, name: str = "dataset") -> dict[str, list[Any]]:
    """Every column of one dataset CSV text (the pipeline's format) as a typed list."""
    reader = csv.reader(io.StringIO(text, newline=""))
    header = next(reader, None)
    if not header:
        raise DatasetError(f"{name}: empty")
    columns: dict[str, list[Any]] = {column: [] for column in header}
    for row in reader:
        if len(row) != len(header):
            raise DatasetError(f"{name}: a row has {len(row)} cells")
        for column, text_value in zip(header, row, strict=True):
            columns[column].append(_value(column, text_value))
    return columns


def read_split(path: Path) -> dict[str, list[Any]]:
    """Every column of one dataset CSV as a typed list (a Table for the transformer)."""
    if not path.is_file():
        raise DatasetError(f"no such dataset file: {path.name}")
    return parse_split(path.read_bytes().decode("utf-8"), path.name)
