"""Golden fixtures of the feature parity between the backend and the pipeline (Decision 084).

docs/api/ai-service/golden/<name>.json: a small sequence of verification events, written exactly as
the backend's analytics export writes them (with --keep-org-ids), and the contract 1.2 score request
THIS pipeline builds for each event: load_real() -> add_context() -> contract_parts(). The backend's
feature builder (backend/src/services/ai-features.ts) must build the same requests from the same
events stored in its database (backend/test/ai-features-parity.test.ts); this module's test
(tests/test_pipeline_golden.py) checks the committed files are what the pipeline builds today.

Each sequence is in the export's order (occurred_at, chain_key, chain_seq): the backend test inserts
the events in file order, numbering each chain (org:<id> or platform) 1, 2, 3, ...

Regenerating is a deliberate step, after a change of the feature definitions on BOTH sides:
    cd ai-service; .venv/Scripts/python.exe -m pipeline.golden
then review the diff and run both parity tests. A sequence that changes is a feature change: a new
feature set version (Decision 076), not a silent fixture update.
"""

from __future__ import annotations

import argparse
import json
import tempfile
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Final

from app.schemas import ScoreRequest
from pipeline.combine import contract_parts
from pipeline.common import SERVICE_DIR, PipelineError
from pipeline.export_real import REQUIRED, SCORE_EVENT_TYPE, load_real
from pipeline.features_context import add_context

GOLDEN_DIR: Final = SERVICE_DIR.parent / "docs" / "api" / "ai-service" / "golden"
CONTRACT_VERSION: Final = "1.2"
COLOMBO: Final = timedelta(hours=5, minutes=30)
# the backend's release list: what device_unrecognised of an older export is derived from (unused
# here: every golden event is schema version 5 and carries its own device_unrecognised)
CONFIG: Final = {"backend_wallet_releases": "../backend/config/wallet-releases.json"}

# Monday 7 Dec 2026, 08:30 in Colombo
T0: Final = datetime(2026, 12, 7, 3, 0, tzinfo=UTC)
HOUR: Final = timedelta(hours=1)
MS: Final = timedelta(milliseconds=1)
HINT_A: Final = "a" * 32
HINT_B: Final = "b" * 32
TEMPLATE: Final = ("employment-verification", 1)
VCT: Final = "urn:univault:vct:EmploymentCredential:1"

# the export's columns (backend/src/analytics/dataset.ts), schema version 5
COLUMNS: Final = (
    "occurred_at",
    "event_type",
    "org",
    "session",
    "template_id",
    "template_version",
    "credential_type",
    "issuer_org",
    "outcome",
    "reason_codes",
    "status_result",
    "status_age_seconds",
    "fetch_after_create_ms",
    "response_after_fetch_ms",
    "verification_duration_ms",
    "handling_ms",
    "request_object_ms",
    "request_fetch_count",
    "device_platform",
    "wallet_version",
    "network_hint",
    "credential_verifications_1h",
    "credential_distinct_verifiers_1h",
    "device_unrecognised",
    "org_distinct_credentials_1h",
    "org_seconds_since_last_session",
    "event",
    "scored_event",
    "anomaly_status",
    "anomaly_label",
    "anomaly_score",
    "anomaly_threshold",
    "anomaly_model_version",
    "anomaly_contract_version",
    "anomaly_reasons",
    "anomaly_not_scored_reason",
    "anomaly_latency_ms",
    "anomaly_scored_at",
    "schema_version",
)
OUTCOMES: Final = {
    "verified": "accepted",
    "rejected": "rejected",
    "declined": "declined",
    "expired": "expired",
    "cancelled": "cancelled",
    "submission_refused": "refused",
}
# what a released wallet's header gives (wallet-releases.json lists 0.1.0)
WALLET: Final = {
    "device_platform": "android",
    "wallet_version": "0.1.0",
    "device_unrecognised": False,
}
OLD_WALLET: Final = {
    "device_platform": "ios",
    "wallet_version": "0.0.9",
    "device_unrecognised": True,
}
NO_WALLET_HEADER: Final = {
    "device_platform": "unknown",
    "wallet_version": None,
    "device_unrecognised": True,
}


def iso(at: datetime) -> str:
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"


class Sequence:
    """An event sequence being written, with an event counter for the ids."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.rows: list[dict[str, Any]] = []

    def add(
        self,
        at: datetime,
        event_type: str,
        org: str | None,
        session: str | None,
        **fields: Any,
    ) -> str:
        """Appends an event; returns its id (the export's `event` column)."""
        event_id = f"{self.name}-e{len(self.rows) + 1:03d}"
        row: dict[str, Any] = dict.fromkeys(COLUMNS)
        row.update(
            {
                "occurred_at": iso(at),
                "event_type": event_type,
                "org": org,
                "session": session,
                "outcome": OUTCOMES.get(event_type),
                "reason_codes": [],
                "org_distinct_credentials_1h": 0,
                "event": event_id,
                "schema_version": 5,
            }
        )
        if session is not None and event_type != SCORE_EVENT_TYPE:
            row["template_id"], row["template_version"] = TEMPLATE
        row.update(fields)
        self.rows.append(row)
        return event_id

    def created(self, at: datetime, org: str, session: str) -> str:
        return self.add(at, "session_created", org, session, request_fetch_count=0)

    def checked(
        self,
        at: datetime,
        org: str,
        session: str,
        codes: list[str] | None = None,
        **fields: Any,
    ) -> str:
        """A verified (no codes) or rejected presentation from a released wallet."""
        values: dict[str, Any] = {
            "credential_type": VCT,
            "reason_codes": codes or [],
            "status_result": "active",
            "status_age_seconds": 0,
            "fetch_after_create_ms": 20_000,
            "response_after_fetch_ms": 30_000,
            "verification_duration_ms": 7,
            "request_fetch_count": 1,
            "credential_verifications_1h": 1,
            "credential_distinct_verifiers_1h": 1,
            "org_distinct_credentials_1h": 1,
            **WALLET,
            **fields,
        }
        return self.add(at, "rejected" if codes else "verified", org, session, **values)

    def refused(
        self, at: datetime, org: str | None, session: str | None, code: str, **fields: Any
    ) -> str:
        return self.add(at, "submission_refused", org, session, reason_codes=[code], **fields)


# ------------------------------------------------------------------ the sequences


def windows() -> Sequence:
    """One organisation: the 1 h and 24 h window edges (t - 1 h excluded, t - 1 h + 1 ms included),
    every counted type, wrong_nonce / status_stale, distinct hints, unrecognised devices."""
    s = Sequence("windows")
    s.created(T0, "alpha", "s1")
    s.checked(T0 + timedelta(minutes=1), "alpha", "s1", ["wrong_nonce"], network_hint=HINT_A)
    s.created(T0 + timedelta(minutes=2), "alpha", "s2")
    s.add(
        T0 + timedelta(minutes=3),
        "request_retrieved",
        "alpha",
        "s2",
        request_fetch_count=1,
        network_hint=HINT_B,
        **OLD_WALLET,
    )
    s.add(
        T0 + timedelta(minutes=4),
        "request_fetch_limit_exceeded",
        "alpha",
        "s2",
        request_fetch_count=4,
        network_hint=HINT_B,
        **NO_WALLET_HEADER,
    )
    s.refused(T0 + timedelta(minutes=5), "alpha", "s2", "session_closed", network_hint=HINT_B)
    s.checked(
        T0 + timedelta(minutes=6),
        "alpha",
        "s2",
        ["status_stale", "credential_revoked"],
        status_result="stale",
        status_age_seconds=900,
    )
    # exactly one hour after the first session: T0 is outside (t - 1 h, t]
    s.created(T0 + HOUR, "alpha", "s3")
    # one hour after the wrong_nonce rejection minus 1 ms: still inside
    s.checked(T0 + HOUR + timedelta(minutes=1) - MS, "alpha", "s3")
    s.checked(T0 + HOUR + timedelta(minutes=1), "alpha", "s3")
    # the 24 h rate: the first rejection (T0 + 1 min) leaves at T0 + 24 h + 1 min
    s.created(T0 + timedelta(hours=24, minutes=1) - MS, "alpha", "s4")
    s.checked(T0 + timedelta(hours=24, minutes=1), "alpha", "s4", ["wrong_nonce"])
    s.checked(T0 + timedelta(hours=24, minutes=6), "alpha", "s4")
    s.checked(T0 + timedelta(hours=24, minutes=6, milliseconds=1), "alpha", "s4")
    return s


def ties_and_hints() -> Sequence:
    """Several chains: the same millisecond in org:alpha, org:bravo and platform (order
    occurred_at, chain_key, chain_seq), a network hint shared across organisations, refusals
    without an organisation, the UTC day boundary of hints, an event without a hint."""
    s = Sequence("ties")
    late = datetime(2026, 12, 7, 23, 30, tzinfo=UTC)  # 05:00 Colombo, 8 Dec
    s.created(late, "alpha", "a1")
    s.add(late + timedelta(minutes=1), "request_retrieved", "alpha", "a1",
          request_fetch_count=1, network_hint=HINT_A, **WALLET)  # fmt: skip
    s.created(late + timedelta(minutes=2), "bravo", "b1")
    tie = late + timedelta(minutes=5)
    # the same millisecond in three chains, listed in chain_key order
    s.add(tie, "request_retrieved", "alpha", "a2", request_fetch_count=1, network_hint=HINT_A,
          **WALLET)  # fmt: skip
    s.add(tie, "request_retrieved", "bravo", "b1", request_fetch_count=1, network_hint=HINT_A,
          **WALLET)  # fmt: skip
    s.refused(tie, None, None, "unknown_state", network_hint=HINT_A, **NO_WALLET_HEADER)
    # two in the same chain and millisecond
    s.refused(tie, None, None, "malformed", network_hint=HINT_A, **NO_WALLET_HEADER)
    s.checked(late + timedelta(minutes=10), "bravo", "b1", network_hint=HINT_A)
    s.checked(late + timedelta(minutes=11), "bravo", "b1", ["wrong_nonce"], network_hint=None,
              credential_verifications_1h=3, credential_distinct_verifiers_1h=2)  # fmt: skip
    # 00:00 UTC: the hint's sessions start again
    midnight = datetime(2026, 12, 8, tzinfo=UTC)
    s.add(midnight - MS, "request_retrieved", "bravo", "b2", request_fetch_count=1,
          network_hint=HINT_A, **WALLET)  # fmt: skip
    s.add(midnight, "request_retrieved", "alpha", "a3", request_fetch_count=1,
          network_hint=HINT_A, **WALLET)  # fmt: skip
    s.refused(midnight + MS, "bravo", "b2", "rate_limited", network_hint=HINT_A,
              **NO_WALLET_HEADER)  # fmt: skip
    return s


def colombo_clock() -> Sequence:
    """hour_of_day / day_of_week across midnight in Colombo (18:30 UTC), Saturday to Sunday; the
    seconds since the last session: none, the same millisecond (0), floor of 1.999 s."""
    s = Sequence("clock")
    saturday = datetime(2026, 12, 12, 18, 29, 59, 999000, tzinfo=UTC)  # 23:59:59.999 Sat, Colombo
    s.created(saturday, "alpha", "c1")
    s.created(saturday + MS, "alpha", "c2")  # 00:00:00.000 Sunday 13 Dec
    s.created(saturday + MS, "alpha", "c3")  # the same millisecond: 0 s
    s.created(saturday + MS + timedelta(milliseconds=1999), "alpha", "c4")  # 1.999 s -> 1
    s.add(saturday + timedelta(hours=5), "declined", "alpha", "c4",
          reason_codes=["access_denied"], request_fetch_count=1, **WALLET)  # fmt: skip
    s.add(saturday + timedelta(hours=6), "expired", "alpha", "c1", request_fetch_count=0)
    s.add(saturday + timedelta(hours=7), "cancelled", "alpha", "c2", request_fetch_count=0)
    # an organisation's first session ever, long after another's
    s.created(saturday + timedelta(days=2), "bravo", "c5")
    return s


def rounding() -> Sequence:
    """org_failure_rate_24h = round(rejected / (verified + rejected), 4) as Python rounds: exact
    binary ties go to even (1/32 = 0.03125 -> 0.0312, 3/32 = 0.09375 -> 0.0938), a double just
    above a tie goes up (1/160 -> 0.0063), and 2/3 -> 0.6667."""
    s = Sequence("rounding")
    at = T0
    s.created(at, "alpha", "r1")
    # 1 rejected, then verified until 32 presentations (1/32)
    s.checked(at + timedelta(seconds=1), "alpha", "r1", ["wrong_nonce"])
    for n in range(31):
        s.checked(at + timedelta(seconds=2 + n), "alpha", "r1")
    # 3 rejected and 29 verified: 3/32
    s.created(at, "bravo", "r2")
    for n in range(3):
        s.checked(at + timedelta(seconds=1 + n), "bravo", "r2", ["status_stale"])
    for n in range(29):
        s.checked(at + timedelta(seconds=10 + n), "bravo", "r2")
    # 1/160 in charlie
    s.created(at, "charlie", "r3")
    s.checked(at + timedelta(seconds=1), "charlie", "r3", ["wrong_nonce"])
    for n in range(159):
        s.checked(at + timedelta(seconds=2 + n), "charlie", "r3")
    # 2/3 in delta
    s.created(at, "delta", "r4")
    s.checked(at + timedelta(seconds=1), "delta", "r4", ["wrong_nonce"])
    s.checked(at + timedelta(seconds=2), "delta", "r4", ["wrong_nonce"])
    s.checked(at + timedelta(seconds=3), "delta", "r4")
    s.rows.sort(key=_order_key)
    return s


def scores_are_inert() -> Sequence:
    """anomaly_scored events (Decision 083) in the chains: never a dataset row (the pipeline drops
    them), never counted by the backend (no hint, no device, not a counted type)."""
    s = Sequence("inert")
    first = s.created(T0, "alpha", "i1")
    s.add(T0 + timedelta(seconds=1), SCORE_EVENT_TYPE, "alpha", "i1", scored_event=first,
          anomaly_status="scored", anomaly_label="normal", anomaly_score=0.4213,
          anomaly_threshold=0.6421, anomaly_model_version="iforest-v1",
          anomaly_contract_version="1.2", anomaly_reasons=["org_sessions_1h"],
          anomaly_latency_ms=4, anomaly_scored_at=iso(T0 + timedelta(seconds=1)))  # fmt: skip
    checked = s.checked(T0 + timedelta(minutes=1), "alpha", "i1", network_hint=HINT_A,
                        credential_verifications_1h=2, credential_distinct_verifiers_1h=2,
                        org_distinct_credentials_1h=1)  # fmt: skip
    s.add(T0 + timedelta(minutes=1, seconds=1), SCORE_EVENT_TYPE, "alpha", "i1",
          scored_event=checked, anomaly_status="not_scored", anomaly_not_scored_reason="timeout",
          anomaly_latency_ms=301, anomaly_scored_at=iso(T0 + timedelta(minutes=1, seconds=1)))  # fmt: skip
    refusal = s.refused(T0 + timedelta(minutes=2), None, None, "oversized", **NO_WALLET_HEADER)
    s.add(T0 + timedelta(minutes=2, seconds=1), SCORE_EVENT_TYPE, None, None,
          scored_event=refusal, anomaly_status="not_scored",
          anomaly_not_scored_reason="circuit_open", anomaly_latency_ms=0,
          anomaly_scored_at=iso(T0 + timedelta(minutes=2, seconds=1)))  # fmt: skip
    s.created(T0 + timedelta(minutes=3), "alpha", "i2")
    return s


SEQUENCES: Final = (windows, ties_and_hints, colombo_clock, rounding, scores_are_inert)


# ------------------------------------------------------------------ building the expected requests


def _chain(org: str | None) -> str:
    return "platform" if org is None else f"org:{org}"


def _order_key(row: dict[str, Any]) -> tuple[str, str]:
    # ISO strings of one format sort as the instants do; chain keys as the backend's ORDER BY
    return (row["occurred_at"], _chain(row["org"]))


def check_order(rows: list[dict[str, Any]]) -> None:
    """The sequence must already be in the export's order (the backend inserts it in file order)."""
    keys = [_order_key(r) for r in rows]
    if keys != sorted(keys):
        raise PipelineError("golden: events are not in (occurred_at, chain_key) order")


def expected_requests(rows: list[dict[str, Any]]) -> list[dict[str, Any] | None]:
    """The contract 1.2 request the pipeline builds for each row (None for an anomaly_scored row,
    which the pipeline drops), in file order."""
    check_order(rows)
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "export.jsonl"
        with path.open("w", encoding="utf-8", newline="\n") as handle:
            for row in rows:
                handle.write(json.dumps(row) + "\n")
        frame = load_real(path, CONFIG)
    featured = add_context(frame)
    records: list[dict[str, Any]] = featured.to_dict("records")  # type: ignore[assignment]
    # load_real's stable sort by time keeps the file order: seq = position among the kept rows
    by_seq = {int(r["seq"]): r for r in records}
    out: list[dict[str, Any] | None] = []
    kept = 0
    for row in rows:
        if row["event_type"] == SCORE_EVENT_TYPE:
            out.append(None)
            continue
        event, context = contract_parts(by_seq[kept], COLOMBO, CONTRACT_VERSION)
        kept += 1
        request = {"contract_version": CONTRACT_VERSION, "event": event, "context": context}
        ScoreRequest.model_validate(request)  # every golden request is a valid contract request
        out.append(request)
    return out


def compact(row: dict[str, Any]) -> dict[str, Any]:
    """The row without the null columns an export reader does not require (smaller files; a
    missing column reads as null on both sides)."""
    return {k: v for k, v in row.items() if v is not None or k in REQUIRED}


def golden(sequence: Sequence) -> dict[str, Any]:
    return {
        "name": sequence.name,
        "contract_version": CONTRACT_VERSION,
        "generated_by": "ai-service: python -m pipeline.golden (docs/ai/integration.md §5)",
        "events": [compact(row) for row in sequence.rows],
        "expected": expected_requests([compact(row) for row in sequence.rows]),
    }


def render(data: dict[str, Any]) -> str:
    """JSON with one event / request per line (reviewable diffs, small files)."""
    lines = ["{"]
    items = list(data.items())
    for n, (key, value) in enumerate(items):
        comma = "," if n < len(items) - 1 else ""
        if isinstance(value, list):
            lines.append(f"  {json.dumps(key)}: [")
            for m, item in enumerate(value):
                inner = "," if m < len(value) - 1 else ""
                lines.append(f"    {json.dumps(item, ensure_ascii=False)}{inner}")
            lines.append(f"  ]{comma}")
        else:
            lines.append(f"  {json.dumps(key)}: {json.dumps(value, ensure_ascii=False)}{comma}")
    lines.append("}")
    return "\n".join(lines) + "\n"


def goldens() -> Iterator[tuple[str, str]]:
    """(file name, text) of every golden file."""
    for build in SEQUENCES:
        sequence = build()
        data = golden(sequence)
        data["description"] = " ".join((build.__doc__ or "").split())
        yield f"{sequence.name}.json", render(dict(sorted(data.items())))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Regenerate the feature parity golden fixtures")
    parser.add_argument("--out", type=Path, default=GOLDEN_DIR)
    args = parser.parse_args(argv)
    args.out.mkdir(parents=True, exist_ok=True)
    for name, text in goldens():
        (args.out / name).write_text(text, encoding="utf-8", newline="\n")
        print(f"wrote {args.out / name}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
