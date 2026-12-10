"""Reading the backend's export (export_real.py): CSV and JSONL, old schema versions, labels."""

from __future__ import annotations

import copy
import csv
import json
from pathlib import Path
from typing import Any

import pytest

from pipeline.common import PipelineError
from pipeline.export_real import REQUIRED, device_unrecognised, load_real, read_records

HEADER = [*REQUIRED, "handling_ms", "request_object_ms", "issuer_org"]
HEADER += ["credential_verifications_1h", "credential_distinct_verifiers_1h"]
HEADER += ["device_unrecognised"]


def export_rows() -> list[dict[str, Any]]:
    """One verified session of schema version 3 and one rejected one of version 2 (as exported)."""
    base = {
        "org": "org_1",
        "template_id": "employment-verification",
        "template_version": "1",
        "schema_version": "3",
    }
    v3 = [
        {**base, "occurred_at": "2026-12-08T04:00:00.000Z", "event_type": "session_created",
         "session": "ses_1", "request_fetch_count": "0"},
        {**base, "occurred_at": "2026-12-08T04:00:20.000Z", "event_type": "request_retrieved",
         "session": "ses_1", "request_fetch_count": "1", "device_platform": "android",
         "wallet_version": "0.1.0", "network_hint": "a" * 64, "device_unrecognised": "false",
         "fetch_after_create_ms": "20000"},
        {**base, "occurred_at": "2026-12-08T04:01:00.000Z", "event_type": "verified",
         "session": "ses_1", "outcome": "accepted", "status_result": "active",
         "status_age_seconds": "0", "request_fetch_count": "1", "device_platform": "android",
         "wallet_version": "0.1.0", "device_unrecognised": "false",
         "credential_type": "urn:univault:vct:EmploymentCredential:1",
         "credential_verifications_1h": "1", "credential_distinct_verifiers_1h": "1",
         "fetch_after_create_ms": "20000", "response_after_fetch_ms": "40000",
         "verification_duration_ms": "7"},
    ]  # fmt: skip
    v2 = [
        {**base, "schema_version": "2", "occurred_at": "2026-12-08T03:00:00.000Z",
         "event_type": "rejected", "session": "ses_0", "outcome": "rejected",
         "reason_codes": "wrong_nonce|status_stale", "device_platform": "ios",
         "wallet_version": "7.0.0", "request_fetch_count": "1"},
    ]  # fmt: skip
    return [{name: row.get(name, "") for name in HEADER} for row in [*v3, *v2]]


def write_csv(path: Path, rows: list[dict[str, Any]]) -> Path:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=HEADER, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    return path


def test_csv_export_is_read_oldest_first(tmp_path: Path, small_config: dict[str, Any]) -> None:
    frame = load_real(write_csv(tmp_path / "events.csv", export_rows()), small_config)
    assert frame["event_type"].tolist() == [
        "rejected",
        "session_created",
        "request_retrieved",
        "verified",
    ]
    assert frame["seq"].tolist() == [0, 1, 2, 3]
    assert (frame["source"] == "real").all() and not frame["is_anomaly"].any()
    old, created, retrieved, verified = frame.to_dict("records")
    # schema version 2: no credential counts; device_unrecognised by the backend's release list
    assert old["reason_codes"] == ("wrong_nonce", "status_stale")
    assert old["credential_verifications_1h"] is None
    assert old["device_unrecognised"] is True
    assert created["device_unrecognised"] is None and created["template_version"] == 1
    assert retrieved["device_unrecognised"] is False
    assert verified["credential_distinct_verifiers_1h"] == 1
    assert verified["status_age_seconds"] == 0 and verified["outcome"] == "accepted"


def test_jsonl_export_gives_the_same_frame(tmp_path: Path, small_config: dict[str, Any]) -> None:
    rows = export_rows()
    path = tmp_path / "events.jsonl"
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        for row in rows:
            out: dict[str, Any] = {k: (None if v == "" else v) for k, v in row.items()}
            out["reason_codes"] = [c for c in str(row["reason_codes"]).split("|") if c]
            out["device_unrecognised"] = {"true": True, "false": False}.get(
                str(row["device_unrecognised"])
            )
            handle.write(json.dumps(out) + "\n")
    from_jsonl = load_real(path, small_config)
    from_csv = load_real(write_csv(tmp_path / "events.csv", rows), small_config)
    assert from_jsonl.to_dict("records") == from_csv.to_dict("records")


def test_labelled_windows_mark_real_attack_runs(
    tmp_path: Path, small_config: dict[str, Any]
) -> None:
    config = copy.deepcopy(small_config)
    config["real"] = {
        "labelled_windows": [
            {"from": "2026-12-08T03:59:00Z", "to": "2026-12-08T04:00:30Z",
             "anomaly_type": "burst_sessions"},
            {"from": "2026-12-08T04:00:30Z", "to": "2026-12-08T05:00:00Z",
             "anomaly_type": "repeated_failures", "orgs": ["someone-else"]},
        ]
    }  # fmt: skip
    frame = load_real(write_csv(tmp_path / "events.csv", export_rows()), config)
    assert frame["is_anomaly"].tolist() == [False, True, True, False]
    assert frame["episode_id"].tolist() == [None, "ep-real-001", "ep-real-001", None]
    assert frame["anomaly_type"].tolist()[1] == "burst_sessions"


def test_an_empty_export_is_an_empty_frame(tmp_path: Path, small_config: dict[str, Any]) -> None:
    assert load_real(write_csv(tmp_path / "events.csv", []), small_config).empty
    (tmp_path / "empty.jsonl").write_text("\n", encoding="utf-8")
    assert read_records(tmp_path / "empty.jsonl") == []


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"request_fetch_count": "many"}, "holds text"),
        ({"request_fetch_count": "1.5"}, "fraction"),
        ({"device_unrecognised": "maybe"}, "not a boolean"),
        ({"occurred_at": ""}, "occurred_at is empty"),
    ],
)
def test_bad_values_are_refused_without_echoing_them(
    tmp_path: Path, small_config: dict[str, Any], change: dict[str, str], message: str
) -> None:
    rows = export_rows()
    rows[2].update(change)
    with pytest.raises(PipelineError, match=message) as error:
        load_real(write_csv(tmp_path / "events.csv", rows), small_config)
    assert "many" not in str(error.value) and "maybe" not in str(error.value)


def test_missing_columns_and_files_are_refused(
    tmp_path: Path, small_config: dict[str, Any]
) -> None:
    path = tmp_path / "events.csv"
    path.write_text("occurred_at,event_type\n2026-12-08T04:00:00.000Z,verified\n", encoding="utf-8")
    with pytest.raises(PipelineError, match="missing columns"):
        load_real(path, small_config)
    with pytest.raises(PipelineError, match="not found: nope.csv"):
        load_real(tmp_path / "nope.csv", small_config)


def test_device_rule_matches_the_backend() -> None:
    releases = {"android": ["0.1.0"], "ios": ["0.1.0"]}
    assert device_unrecognised(None, None, releases) is None
    assert device_unrecognised("unknown", None, releases) is True
    assert device_unrecognised("android", None, releases) is True
    assert device_unrecognised("android", "0.1.0", releases) is False
    assert device_unrecognised("ios", "0.2.0", releases) is True
