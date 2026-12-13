"""THE feature registry of feature set v1 (docs/ai/features-v1.md, Decision 076).

One entry per output column, in the fixed column order of the matrices and of /score: its name,
meaning, the raw source columns (contract 1.2 field names = dataset v2 columns), the exact formula,
dtype, missing policy, transform and the anomaly scenarios it is meant to expose. FeatureTransformer
(transformer.py) implements exactly these formulas; tests/test_features_registry.py checks the two
agree (names, order, every source a raw column).

Settings that are NOT learned (the working-hours window, the seconds cap, the count-cap rule) are
here and are copied into every params file, so a params file is self-contained.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Final

FEATURE_SET_VERSION: Final = "1"
# the newest contract the feature set reads (older requests: the fields they lack are "missing")
CONTRACT_VERSION: Final = "1.2"

# --- settings (not learned; recorded in the params) -----------------------------------------------
# is_working_hours: hour_of_day in [start, end) on the Colombo clock. The dataset's working day is
# 08:30-17:30 (pipeline/config, working_hours); with whole hours the window keeps both partial
# hours.
WORKING_HOURS: Final = (8, 18)
# org_seconds_since_last_session is capped at one day before log1p (a fixed cap, not learned)
SECONDS_CAP: Final = 86_400
# count caps are learned on train: the 99.5th percentile (an observed value: method "higher"), and
# never below 1 (a cap of 0 would make a rare count constant and erase it)
COUNT_CAP_QUANTILE: Final = 0.995
COUNT_CAP_FLOOR: Final = 1.0
# the credential families with their own one-hot column (others and unseen types: cred_other)
CREDENTIAL_FAMILIES: Final = ("employment", "kyc")

# The raw columns the transformer reads (contract field names), in contract order
RAW_COLUMNS: Final = (
    "credential_type",
    "hour_of_day",
    "request_fetch_count",
    "device_unrecognised",
    "org_sessions_1h",
    "org_failures_1h",
    "org_failure_rate_24h",
    "org_wrong_nonce_1h",
    "org_status_stale_1h",
    "credential_distinct_verifiers_1h",
    "org_unrecognised_device_1h",
    "org_distinct_credentials_1h",
    "org_seconds_since_last_session",
)
# raw columns that are never null in a request of their version: a null is an error, not imputed
NEVER_NULL: Final = frozenset(
    {
        "hour_of_day",
        "org_sessions_1h",
        "org_failures_1h",
        "org_failure_rate_24h",
        "org_wrong_nonce_1h",
        "org_status_stale_1h",
    }
)
# count columns capped at a learned cap before log1p
CAPPED_COUNTS: Final = (
    "org_sessions_1h",
    "org_distinct_credentials_1h",
    "credential_distinct_verifiers_1h",
    "org_wrong_nonce_1h",
    "org_status_stale_1h",
    "org_unrecognised_device_1h",
    "request_fetch_count",
)
# raw columns that can be missing (null, or absent from an older contract version / export): the
# train median replaces them and a <feature>_missing flag says so
IMPUTED: Final = (
    "org_distinct_credentials_1h",
    "org_seconds_since_last_session",
    "device_unrecognised",
    "credential_distinct_verifiers_1h",
    "org_unrecognised_device_1h",
    "request_fetch_count",
)


@dataclass(frozen=True)
class FeatureSpec:
    name: str
    description: str
    sources: tuple[str, ...]
    formula: str
    missing: str
    transform: str
    scenarios: tuple[str, ...]
    dtype: str = "float64"


_ALL = ("all",)

FEATURES: Final[tuple[FeatureSpec, ...]] = (
    FeatureSpec(
        "log_org_sessions_1h",
        "How many sessions the organisation created in the last hour (volume).",
        ("org_sessions_1h",),
        "log1p(min(org_sessions_1h, cap))",
        "never missing (a null is an error)",
        "cap (train p99.5, >= 1) + log1p",
        ("burst_sessions", "odd_hour_activity"),
    ),
    FeatureSpec(
        "hour_sin",
        "Hour of the day on a circle (sine part): 23:00 and 00:00 are neighbours.",
        ("hour_of_day",),
        "sin(2*pi*hour_of_day/24)",
        "never missing",
        "cyclical encoding",
        ("odd_hour_activity",),
    ),
    FeatureSpec(
        "hour_cos",
        "Hour of the day on a circle (cosine part).",
        ("hour_of_day",),
        "cos(2*pi*hour_of_day/24)",
        "never missing",
        "cyclical encoding",
        ("odd_hour_activity",),
    ),
    FeatureSpec(
        "is_working_hours",
        "1 inside the working-hours window (Colombo clock), else 0.",
        ("hour_of_day",),
        "1 if 8 <= hour_of_day < 18 else 0 (window from the params)",
        "never missing",
        "indicator",
        ("odd_hour_activity",),
    ),
    FeatureSpec(
        "log_org_distinct_credentials_1h",
        "Distinct credentials (keyed day hashes) the organisation saw in the last hour: an "
        "approximation of distinct holders (contract 1.2).",
        ("org_distinct_credentials_1h",),
        "log1p(min(org_distinct_credentials_1h, cap))",
        "missing (1.0 / 1.1 request, export before schema 4) -> train median + flag",
        "cap (train p99.5, >= 1) + log1p",
        ("burst_sessions", "repeated_failures", "unrecognised_device", "stale_status_spike"),
    ),
    FeatureSpec(
        "failure_ratio_1h",
        "Rejected presentations per session created in the last hour, Laplace-smoothed.",
        ("org_failures_1h", "org_sessions_1h"),
        "(org_failures_1h + 1) / (org_sessions_1h + 2)",
        "never missing",
        "Laplace smoothing (0/0 -> 0.5); not capped (can exceed 1: sessions created over an "
        "hour ago may fail now)",
        ("repeated_failures", "stale_status_spike", "unrecognised_device"),
    ),
    FeatureSpec(
        "failure_ratio_24h",
        "The organisation's share of rejected answers in the last 24 hours.",
        ("org_failure_rate_24h",),
        "clip(org_failure_rate_24h, 0, 1): the contract sends the rate rejected / (verified + "
        "rejected), already 0 for 0/0, and no 24 h counts, so it cannot be re-smoothed",
        "never missing",
        "identity (bounded ratio)",
        ("repeated_failures", "stale_status_spike"),
    ),
    FeatureSpec(
        "log_seconds_since_last",
        "Seconds since the organisation's previous session was created (contract 1.2).",
        ("org_seconds_since_last_session",),
        "log1p(min(org_seconds_since_last_session, 86400)); null (first session) -> log1p(86400)",
        "null = first session -> the cap + is_first_session; absent (1.0 / 1.1) -> train "
        "median + flag",
        "fixed cap 86400 s + log1p",
        ("burst_sessions", "odd_hour_activity"),
    ),
    FeatureSpec(
        "is_first_session",
        "1 when the organisation had no earlier session (the seconds value is null).",
        ("org_seconds_since_last_session",),
        "1 if org_seconds_since_last_session is null else 0",
        "absent (1.0 / 1.1) -> 0",
        "indicator",
        _ALL,
    ),
    FeatureSpec(
        "device_unrecognised",
        "The client was not a released UniVault wallet (Decision 072).",
        ("device_unrecognised",),
        "1 if true, 0 if false",
        "null (no wallet contact) or absent (1.0) -> train median + flag",
        "indicator",
        ("unrecognised_device", "fetch_limit_abuse"),
    ),
    FeatureSpec(
        "cred_employment",
        "The presented credential is an Employment credential type seen in train.",
        ("credential_type",),
        "1 if credential_type in the train categories of family 'employment' else 0",
        "null (no identified credential) -> all three cred_* 0",
        "one-hot (categories learned on train)",
        ("credential_multi_verifier",),
    ),
    FeatureSpec(
        "cred_kyc",
        "The presented credential is a KYC credential type seen in train.",
        ("credential_type",),
        "1 if credential_type in the train categories of family 'kyc' else 0",
        "null -> 0",
        "one-hot (categories learned on train)",
        ("credential_multi_verifier",),
    ),
    FeatureSpec(
        "cred_other",
        "A credential type of another family, or one never seen in train.",
        ("credential_type",),
        "1 if credential_type is not null and in no learned family list else 0",
        "null -> 0",
        "one-hot (unseen -> other)",
        ("credential_multi_verifier",),
    ),
    FeatureSpec(
        "log_credential_distinct_verifiers_1h",
        "Distinct verifier organisations the same credential was shown to in the last hour.",
        ("credential_distinct_verifiers_1h",),
        "log1p(min(credential_distinct_verifiers_1h, cap))",
        "null (not an identified presentation) or absent (1.0) -> train median + flag",
        "cap (train p99.5, >= 1) + log1p",
        ("credential_multi_verifier",),
    ),
    FeatureSpec(
        "log_org_wrong_nonce_1h",
        "Rejections with wrong_nonce at the organisation in the last hour (replays).",
        ("org_wrong_nonce_1h",),
        "log1p(min(org_wrong_nonce_1h, cap))",
        "never missing",
        "cap (train p99.5, >= 1) + log1p",
        ("repeated_failures",),
    ),
    FeatureSpec(
        "log_org_status_stale_1h",
        "Rejections with status_stale at the organisation in the last hour.",
        ("org_status_stale_1h",),
        "log1p(min(org_status_stale_1h, cap))",
        "never missing",
        "cap (train p99.5, >= 1) + log1p",
        ("stale_status_spike",),
    ),
    FeatureSpec(
        "log_org_unrecognised_device_1h",
        "Events from unrecognised clients at the organisation in the last hour.",
        ("org_unrecognised_device_1h",),
        "log1p(min(org_unrecognised_device_1h, cap))",
        "absent (1.0) -> train median + flag",
        "cap (train p99.5, >= 1) + log1p",
        ("unrecognised_device", "fetch_limit_abuse"),
    ),
    FeatureSpec(
        "log_request_fetch_count",
        "How often the session's request object had been fetched.",
        ("request_fetch_count",),
        "log1p(min(request_fetch_count, cap))",
        "null (session unknown) -> train median + flag",
        "cap (train p99.5, >= 1) + log1p",
        ("fetch_limit_abuse",),
    ),
)

# feature -> the raw column whose missing value its flag reports
FLAGGED: Final[dict[str, str]] = {
    "log_org_distinct_credentials_1h": "org_distinct_credentials_1h",
    "log_seconds_since_last": "org_seconds_since_last_session",
    "device_unrecognised": "device_unrecognised",
    "log_credential_distinct_verifiers_1h": "credential_distinct_verifiers_1h",
    "log_org_unrecognised_device_1h": "org_unrecognised_device_1h",
    "log_request_fetch_count": "request_fetch_count",
}

MISSING_FLAGS: Final[tuple[FeatureSpec, ...]] = tuple(
    FeatureSpec(
        f"{feature}_missing",
        f"1 when {raw} was missing and {feature} holds the train median.",
        (raw,),
        f"1 if {raw} is "
        + (
            "absent (older contract)"
            if raw == "org_seconds_since_last_session"
            else "null or absent"
        )
        + " else 0",
        "never missing",
        "missing indicator",
        _ALL,
    )
    for feature, raw in FLAGGED.items()
)

REGISTRY: Final[tuple[FeatureSpec, ...]] = FEATURES + MISSING_FLAGS
# THE column order of every matrix and of /score
FEATURE_NAMES: Final[tuple[str, ...]] = tuple(spec.name for spec in REGISTRY)

_FAMILY = re.compile(r"^urn:univault:vct:([A-Za-z]+)Credential:")


def credential_family(credential_type: str) -> str | None:
    """'employment' for urn:univault:vct:EmploymentCredential:<n>, 'kyc' for KYCCredential, ...;
    None for a type outside the urn:univault:vct:<Name>Credential:<n> scheme."""
    match = _FAMILY.match(credential_type)
    return match.group(1).lower() if match else None
