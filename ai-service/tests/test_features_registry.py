"""The feature registry: one entry per feature, a fixed order, complete metadata (registry.py)."""

from __future__ import annotations

import pytest

from features.registry import (
    CAPPED_COUNTS,
    FEATURE_NAMES,
    FEATURE_SET_VERSION,
    FEATURES,
    FLAGGED,
    IMPUTED,
    NEVER_NULL,
    RAW_COLUMNS,
    REGISTRY,
    credential_family,
)
from pipeline.common import ALL_SCENARIOS, contract_context_fields, contract_event_fields

# THE column order of feature set v1 (a change is a new feature set version)
EXPECTED_ORDER = (
    "log_org_sessions_1h",
    "hour_sin",
    "hour_cos",
    "is_working_hours",
    "log_org_distinct_credentials_1h",
    "failure_ratio_1h",
    "failure_ratio_24h",
    "log_seconds_since_last",
    "is_first_session",
    "device_unrecognised",
    "cred_employment",
    "cred_kyc",
    "cred_other",
    "log_credential_distinct_verifiers_1h",
    "log_org_wrong_nonce_1h",
    "log_org_status_stale_1h",
    "log_org_unrecognised_device_1h",
    "log_request_fetch_count",
    "log_org_distinct_credentials_1h_missing",
    "log_seconds_since_last_missing",
    "device_unrecognised_missing",
    "log_credential_distinct_verifiers_1h_missing",
    "log_org_unrecognised_device_1h_missing",
    "log_request_fetch_count_missing",
)


def test_the_feature_order_is_fixed() -> None:
    assert FEATURE_SET_VERSION == "1"
    assert FEATURE_NAMES == EXPECTED_ORDER
    assert len(set(FEATURE_NAMES)) == len(FEATURE_NAMES) == 24
    assert tuple(spec.name for spec in REGISTRY) == FEATURE_NAMES


@pytest.mark.parametrize("spec", REGISTRY, ids=lambda s: s.name)
def test_every_entry_is_complete(spec: object) -> None:
    from features.registry import FeatureSpec

    assert isinstance(spec, FeatureSpec)
    for text in (spec.name, spec.description, spec.formula, spec.missing, spec.transform):
        assert text.strip()
    assert spec.dtype == "float64"
    assert spec.sources and set(spec.sources) <= set(RAW_COLUMNS)
    assert spec.scenarios and set(spec.scenarios) <= {"all", *ALL_SCENARIOS}


def test_raw_columns_are_contract_1_2_fields() -> None:
    fields = {*contract_event_fields("1.2"), *contract_context_fields("1.2")}
    assert set(RAW_COLUMNS) <= fields
    used = {source for spec in FEATURES for source in spec.sources}
    assert used == set(RAW_COLUMNS)


def test_missing_flags_exist_exactly_for_the_features_that_can_be_missing() -> None:
    assert set(FLAGGED.values()) == set(IMPUTED)
    assert not set(IMPUTED) & NEVER_NULL
    flagged = [name for name in FEATURE_NAMES if name.endswith("_missing")]
    assert flagged == [f"{feature}_missing" for feature in FLAGGED]
    # features from never-null columns have no flag
    for spec in FEATURES:
        if set(spec.sources) <= NEVER_NULL:
            assert f"{spec.name}_missing" not in FEATURE_NAMES
    assert set(CAPPED_COUNTS) <= set(RAW_COLUMNS)


@pytest.mark.parametrize(
    ("credential_type", "family"),
    [
        ("urn:univault:vct:EmploymentCredential:1", "employment"),
        ("urn:univault:vct:KYCCredential:2", "kyc"),
        ("urn:univault:vct:DrivingLicenceCredential:1", "drivinglicence"),
        ("urn:other:vct:EmploymentCredential:1", None),
        ("EmploymentCredential", None),
    ],
)
def test_credential_family(credential_type: str, family: str | None) -> None:
    assert credential_family(credential_type) == family
