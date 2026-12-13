"""Combine real and synthetic events into dataset rows, and the privacy scan.

Privacy (docs/ai/dataset-v1.md §5): the dataset keeps the contract fields of its version (1.1 for
dataset v1, 1.2 for dataset v2), occurred_at, the
labels and an organisation pseudonym; it drops the session id, the network hint (raw or hashed), the
wallet version, the issuer and every other id. Organisations become org_001, org_002, … in sorted
order of (source, id): stable for the same input and dataset version, meaningless outside it (an
export's own per-export pseudonyms are replaced as well). pii_scan() searches the written text for
anything that looks like personal data or a secret; the run fails on a hit.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any, Final

import pandas as pd

from app.schemas import ContractVersion
from pipeline.common import (
    contract_context_fields,
    contract_event_fields,
    dataset_columns,
    hour_and_weekday,
    iso_ms,
)

# Deny-list: what must never appear in a dataset file (each a regex, searched in the whole text)
PII_PATTERNS: Final[dict[str, re.Pattern[str]]] = {
    "email": re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
    "nic_old": re.compile(r"\b\d{9}[VvXx]\b"),
    "nic_new": re.compile(r"\b(?:19|20)\d{10}\b"),
    "jwt": re.compile(r"eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}"),
    "hex_hash": re.compile(r"\b[0-9a-fA-F]{24,}\b"),
    "uuid": re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b"),
    "ipv4": re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"),
    "ipv6": re.compile(r"\b(?:[0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{1,4}\b"),
    "phone": re.compile(r"\+94\d{9}\b|\b0[7]\d{8}\b"),
    "claim_name": re.compile(
        r"\b(?:full_name|given_name|family_name|nic|nic_number|date_of_birth|birthdate|"
        r"employee_id|designation|department|portrait|mobile_number|address|occupation|"
        r"nationality|email)\b"
    ),
    "secret_word": re.compile(r"\b(?:nonce|vp_token|Bearer|password|private_key)\b"),
}


def pii_scan(texts: Iterable[tuple[str, str]]) -> list[dict[str, Any]]:
    """Every deny-list hit as {file, pattern, line} (never the matched text itself), in file,
    line and pattern order."""
    hits: list[dict[str, Any]] = []
    for name, text in texts:
        found: set[tuple[int, str]] = set()
        for pattern, regex in PII_PATTERNS.items():
            for match in regex.finditer(text):
                found.add((text.count("\n", 0, match.start()) + 1, pattern))
        order = list(PII_PATTERNS)
        for line, pattern in sorted(found, key=lambda f: (f[0], order.index(f[1]))):
            hits.append({"file": name, "pattern": pattern, "line": line})
    return hits


def org_pseudonyms(frame: pd.DataFrame) -> dict[tuple[str, str], str]:
    pairs = sorted(
        {
            (str(s), str(o))
            for s, o in zip(frame["source"], frame["org"], strict=True)
            if o is not None
        }
    )
    return {pair: f"org_{n + 1:03d}" for n, pair in enumerate(pairs)}


def contract_parts(
    row: dict[str, Any], offset: Any, version: ContractVersion = "1.1"
) -> tuple[dict[str, Any], dict[str, Any]]:
    """The contract event and context of one featured row (plain Python values)."""
    hour, weekday = hour_and_weekday(row["occurred_at"], offset)
    event: dict[str, Any] = {}
    for name in contract_event_fields(version):
        if name == "hour_of_day":
            event[name] = hour
        elif name == "day_of_week":
            event[name] = weekday
        elif name == "reason_codes":
            event[name] = list(row["reason_codes"])
        else:
            event[name] = _plain(row[name])
    context = {name: _plain(row[name]) for name in contract_context_fields(version)}
    return event, context


def _plain(value: Any) -> Any:
    """numpy scalars and pandas missing values as plain Python."""
    if value is None:
        return None
    if isinstance(value, float) and value != value:  # NaN
        return None
    item = getattr(value, "item", None)
    return item() if callable(item) else value


def combine(featured: pd.DataFrame, offset: Any, version: ContractVersion = "1.1") -> pd.DataFrame:
    """Dataset rows (dataset_columns(version)) from the featured event frame, oldest first per
    source."""
    pseudonyms = org_pseudonyms(featured)
    rows: list[dict[str, Any]] = []
    records: list[dict[str, Any]] = featured.to_dict("records")  # type: ignore[assignment]
    for row in records:
        event, context = contract_parts(row, offset, version)
        org = row["org"]
        rows.append(
            {
                "occurred_at": iso_ms(row["occurred_at"]),
                "org_pseudonym": pseudonyms[(str(row["source"]), str(org))]
                if org is not None
                else None,
                **event,
                **context,
                "source": row["source"],
                "is_anomaly": bool(row["is_anomaly"]),
                "anomaly_type": row["anomaly_type"],
                "episode_id": row["episode_id"],
                "_session": row["session"],
                "_t": int(row["_t"]),
                "_seq": int(row["seq"]),
            }
        )
    # object columns: pandas 3 would infer a string dtype and turn None into NaN
    columns = [*dataset_columns(version), "_session", "_t", "_seq"]
    frame = pd.DataFrame(rows, columns=columns, dtype=object)
    frame["is_anomaly"] = frame["is_anomaly"].astype(bool)
    frame["_t"] = frame["_t"].astype("int64")
    frame["_seq"] = frame["_seq"].astype("int64")
    return frame


def _cell(value: Any) -> str:
    value = _plain(value)
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, list | tuple):
        return "|".join(str(v) for v in value)
    if isinstance(value, float):
        return f"{value:.4f}".rstrip("0").rstrip(".") if value != int(value) else str(int(value))
    text = str(value)
    if any(ch in text for ch in ',"\n\r'):
        return '"' + text.replace('"', '""') + '"'
    return text


def public_columns(frame: pd.DataFrame) -> list[str]:
    """The dataset columns of a combined frame (its hidden _session, _t, _seq left out)."""
    return [str(c) for c in frame.columns if not str(c).startswith("_")]


def csv_lines(frame: pd.DataFrame) -> pd.Series:
    """One CSV line (no line end) per row, indexed like the frame."""
    lines = [
        ",".join(_cell(v) for v in row)
        for row in frame[public_columns(frame)].itertuples(index=False, name=None)
    ]
    return pd.Series(lines, index=frame.index, dtype=object)


def to_csv_text(frame: pd.DataFrame, lines: pd.Series | None = None) -> str:
    """THE file format: the dataset columns, reason_codes joined with |, booleans true/false, null
    empty, LF line ends. Written by hand so the bytes never depend on a pandas default. `lines` =
    csv_lines() of a frame this one is a subset of (no second formatting)."""
    body = (lines if lines is not None else csv_lines(frame)).loc[frame.index]
    return "\n".join([",".join(public_columns(frame)), *body]) + "\n"
