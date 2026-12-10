"""Privacy of the dataset: dropped columns, pseudonyms, the deny-list scan, the CSV format."""

from __future__ import annotations

import csv
from typing import Any

import pandas as pd
import pytest

from pipeline.combine import PII_PATTERNS, csv_lines, org_pseudonyms, pii_scan, to_csv_text
from pipeline.common import DATASET_COLUMNS

# one planted value per deny-list pattern (all made up)
PLANTED = {
    "email": "nimal.perera@example.lk",
    "nic_old": "853400937V",
    "nic_new": "198534000937",
    "jwt": "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0",
    "hex_hash": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    "uuid": "123e4567-e89b-12d3-a456-426614174000",
    "ipv4": "192.168.10.24",
    "ipv6": "2001:db8:85a3:0:0:8a2e:370:7334",
    "phone": "+94771234567",
    "claim_name": "date_of_birth",
    "secret_word": "vp_token",
}


def test_every_pattern_has_a_planted_example() -> None:
    assert set(PLANTED) == set(PII_PATTERNS)


@pytest.mark.parametrize("pattern", sorted(PLANTED))
def test_pii_scan_catches_planted_pii_without_echoing_it(
    small_build: dict[str, Any], pattern: str
) -> None:
    text: str = small_build["texts"]["train.csv"]
    lines = text.split("\n")
    lines[5] = lines[5].replace("synthetic", PLANTED[pattern], 1)
    hits = pii_scan([("train.csv", "\n".join(lines))])
    assert {"file": "train.csv", "pattern": pattern, "line": 6} in hits
    assert PLANTED[pattern] not in repr(hits)


def test_written_dataset_is_clean(small_build: dict[str, Any]) -> None:
    assert small_build["pii_hits"] == []
    csvs = [(n, t) for n, t in small_build["texts"].items() if n.endswith(".csv")]
    assert len(csvs) == 4 and pii_scan(csvs) == []


def test_dataset_columns_drop_identifiers(small_build: dict[str, Any]) -> None:
    header = small_build["texts"]["dataset.csv"].split("\n", 1)[0].split(",")
    assert header == list(DATASET_COLUMNS)
    for dropped in ("session", "org", "network_hint", "wallet_version", "issuer_org", "_t"):
        assert dropped not in header
    pseudonyms = set(small_build["dataset"]["org_pseudonym"].dropna())
    assert pseudonyms == {f"org_{n:03d}" for n in range(1, 8)}


def test_org_pseudonyms_are_sorted_per_source() -> None:
    frame = pd.DataFrame(
        {"source": ["synthetic", "real", "real", "synthetic"], "org": ["b", "z", "a", None]},
        dtype=object,
    )
    assert org_pseudonyms(frame) == {
        ("real", "a"): "org_001",
        ("real", "z"): "org_002",
        ("synthetic", "b"): "org_003",
    }


def test_csv_cells() -> None:
    row: dict[str, Any] = dict.fromkeys(DATASET_COLUMNS)
    row.update(
        {
            "reason_codes": ["wrong_nonce", "status_stale"],
            "is_anomaly": True,
            "org_failure_rate_24h": 0.66666,
            "org_sessions_1h": 3,
            "status_age_seconds": 2.0,
            "template_id": 'a,"b"',
        }
    )
    frame = pd.DataFrame([row], columns=list(DATASET_COLUMNS), dtype=object)
    line = next(csv.reader([csv_lines(frame).iloc[0]]))
    cells = dict(zip(DATASET_COLUMNS, line, strict=True))
    assert cells["reason_codes"] == "wrong_nonce|status_stale"
    assert cells["is_anomaly"] == "true"
    assert cells["org_failure_rate_24h"] == "0.6667"
    assert cells["status_age_seconds"] == "2"
    assert cells["outcome"] == ""
    assert cells["template_id"] == 'a,"b"'
    assert '"a,""b"""' in to_csv_text(frame)
    assert to_csv_text(frame).endswith("\n") and "\r" not in to_csv_text(frame)
