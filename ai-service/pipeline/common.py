"""What every pipeline step shares: the column sets, the codes, the config and the clock.

The event frame (one row per verification event, before the context features) has EVENT_COLUMNS plus
the label columns LABEL_COLUMNS and `seq` (the order of writing within a source). Values are plain
Python objects (str, int, bool, None; reason_codes a tuple of codes): the contract models are
strict, so a numpy integer never reaches them.
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, Final

import yaml

from app.schemas import CONTRACT_VERSIONS, ContractVersion, fields_of

PIPELINE_DIR: Final = Path(__file__).resolve().parent
SERVICE_DIR: Final = PIPELINE_DIR.parent

# The columns of one event as the backend's export has them (docs/analytics/verification-events.md
# §3), without the identifiers the dataset never keeps (issuer_org), with the three of schema
# version 3 and org_distinct_credentials_1h of version 4 (the backend's own count: the credential
# hashes never leave it). The export's org_seconds_since_last_session is not read: the pipeline
# recomputes it point in time like every other context feature it can (features_context.py).
EVENT_COLUMNS: Final = (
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
    "credential_verifications_1h",
    "credential_distinct_verifiers_1h",
    "device_unrecognised",
    "org_distinct_credentials_1h",
)
LABEL_COLUMNS: Final = ("source", "is_anomaly", "anomaly_type", "episode_id")

# The contract's event fields of 1.0 (docs/api/ai-service/score-request.schema.json), in the
# schema's order; a version's own list adds the fields of later versions (fields_of)
BASE_EVENT_FIELDS: Final = (
    "event_type",
    "template_id",
    "template_version",
    "credential_type",
    "hour_of_day",
    "day_of_week",
    "outcome",
    "reason_codes",
    "status_result",
    "status_age_seconds",
    "request_fetch_count",
    "device_platform",
    "fetch_after_create_ms",
    "response_after_fetch_ms",
    "verification_duration_ms",
)
# context fields the pipeline computes from the event stream (the credential counts and the
# organisation's distinct credentials come from the backend for real events: the credential's hash
# never leaves it)
COMPUTED_CONTEXT_FIELDS: Final = (
    "org_sessions_1h",
    "org_failures_1h",
    "org_refusals_1h",
    "org_failure_rate_24h",
    "org_wrong_nonce_1h",
    "org_status_stale_1h",
    "org_fetch_limit_exceeded_1h",
    "org_distinct_network_hints_1h",
    "network_hint_sessions_1h",
    "org_unrecognised_device_1h",
    "org_seconds_since_last_session",
)
CREDENTIAL_CONTEXT_FIELDS: Final = (
    "credential_verifications_1h",
    "credential_distinct_verifiers_1h",
)
# the contract's context fields of 1.0, in the schema's order
BASE_CONTEXT_FIELDS: Final = COMPUTED_CONTEXT_FIELDS[:-2]


def contract_event_fields(version: ContractVersion) -> tuple[str, ...]:
    """The event fields of a contract version's request, in the schema's order."""
    return (*BASE_EVENT_FIELDS, *fields_of(version, "event"))


def contract_context_fields(version: ContractVersion) -> tuple[str, ...]:
    """The context fields of a contract version's request, in the schema's order."""
    return (*BASE_CONTEXT_FIELDS, *fields_of(version, "context"))


def dataset_columns(version: ContractVersion) -> tuple[str, ...]:
    """THE dataset columns (dataset.csv and the splits) of a dataset in that contract version."""
    return (
        "occurred_at",
        "org_pseudonym",
        *contract_event_fields(version),
        *contract_context_fields(version),
        "source",
        "is_anomaly",
        "anomaly_type",
        "episode_id",
    )


# Dataset v1 (contract 1.1): the columns of data/dataset-v1, kept for tests and old callers
CONTRACT_EVENT_FIELDS: Final = contract_event_fields("1.1")
CONTRACT_CONTEXT_FIELDS: Final = contract_context_fields("1.1")
DATASET_COLUMNS: Final = dataset_columns("1.1")
# the contract versions a dataset config may name (1.0 has no dataset)
DATASET_CONTRACT_VERSIONS: Final = CONTRACT_VERSIONS[1:]

REQUIRED_SCENARIOS: Final = (
    "burst_sessions",
    "odd_hour_activity",
    "credential_multi_verifier",
    "repeated_failures",
    "unrecognised_device",
)
EXTRA_SCENARIOS: Final = ("fetch_limit_abuse", "stale_status_spike")
ALL_SCENARIOS: Final = REQUIRED_SCENARIOS + EXTRA_SCENARIOS

# Reason codes of the first two checks (issuer_signature, credential_integrity): a presentation with
# one of them is NOT identified (no credential_type, no credential counts;
# presentation-verification.ts)
UNIDENTIFIED_CODES: Final = frozenset(
    {
        "malformed_presentation",
        "malformed_credential",
        "unsupported_algorithm",
        "unknown_issuer",
        "unknown_issuer_key",
        "issuer_key_revoked",
        "issuer_key_not_active",
        "invalid_signature",
        "invalid_typ",
        "invalid_disclosure",
        "duplicate_disclosure",
        "missing_vct",
        "credential_expired",
        "credential_not_yet_valid",
        "invalid_issued_at",
    }
)
# What the revocation_status check saw for a code (others: active)
STATUS_OF_CODE: Final = {
    "credential_revoked": "revoked",
    "credential_superseded": "superseded",
    "status_stale": "stale",
    "status_unavailable": "unavailable",
}
OUTCOME_OF: Final = {
    "verified": "accepted",
    "rejected": "rejected",
    "declined": "declined",
    "expired": "expired",
    "cancelled": "cancelled",
    "submission_refused": "refused",
}

HOUR_MS: Final = 3_600_000
DAY_MS: Final = 86_400_000


class PipelineError(Exception):
    """A run that must stop: bad input, a failed validation. The message says what, never a
    value."""


def load_config(path: Path) -> dict[str, Any]:
    """The YAML config, with the few checks every step relies on."""
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise PipelineError("config: not a mapping")
    for key in ("version", "contract_version", "seed", "period", "profiles", "anomalies", "splits"):
        if key not in data:
            raise PipelineError(f"config: '{key}' is missing")
    if data["contract_version"] not in DATASET_CONTRACT_VERSIONS:
        raise PipelineError("config: contract_version must be 1.1 or 1.2")
    if not isinstance(data["seed"], int):
        raise PipelineError("config: seed must be an integer")
    split = data["splits"]
    if abs(split["train"] + split["validation"] + split["test"] - 1.0) > 1e-9:
        raise PipelineError("config: the split shares must add up to 1")
    data["_path"] = str(path)
    data["_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    return data


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def colombo_offset(config: dict[str, Any]) -> timedelta:
    return timedelta(minutes=int(config.get("timezone_offset_minutes", 330)))


def hour_and_weekday(at: datetime, offset: timedelta) -> tuple[int, int]:
    """Hour (0-23) and weekday (0 = Sunday … 6 = Saturday) on the Colombo clock: the contract's
    rule."""
    local = at + offset
    return local.hour, (local.weekday() + 1) % 7


def period_start(config: dict[str, Any]) -> datetime:
    """00:00 Colombo of the first day, as a UTC instant."""
    day = date.fromisoformat(str(config["period"]["start"]))
    return datetime(day.year, day.month, day.day, tzinfo=UTC) - colombo_offset(config)


def to_ms(at: datetime) -> int:
    return int(at.timestamp() * 1000)


def from_ms(ms: int) -> datetime:
    return datetime.fromtimestamp(ms / 1000, tz=UTC)


def iso_ms(at: datetime) -> str:
    """ISO 8601 UTC with milliseconds and Z, as the backend writes occurred_at."""
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"


def canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
