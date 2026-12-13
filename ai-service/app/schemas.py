"""Pydantic models of contract 1.2 (1.0 and 1.1 requests accepted), mirroring docs/api/ai-service.

The JSON Schemas are the source of truth; tests/test_contract_parity.py checks that these models and
the schemas accept and reject the same examples (docs/api/ai-service/examples) and list the same
codes. Strict mode with extra="forbid": no type coercion ("5" is not 5, true is not 1) and no
unknown field, exactly like the schemas.

Contract 1.1 adds four request fields (event.device_unrecognised;
context.credential_verifications_1h,
credential_distinct_verifiers_1h, org_unrecognised_device_1h), contract 1.2 two more
(context.org_distinct_credentials_1h, org_seconds_since_last_session; Decision 075). The schema's
allOf makes a field required in requests of the version that added it and later and absent from
older ones; here they have a default (so older requests validate) and ScoreRequest's version check
enforces presence and absence by `model_fields_set`, naming the field's path in the error
(VERSION_FIELDS).
"""

from __future__ import annotations

from typing import Annotated, Final, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)
from pydantic_core import PydanticCustomError


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True, allow_inf_nan=False)


EventType = Literal[
    "session_created",
    "request_retrieved",
    "request_fetch_limit_exceeded",
    "response_received",
    "verified",
    "rejected",
    "declined",
    "expired",
    "cancelled",
    "submission_refused",
    "result_viewed",
]
Outcome = Literal["accepted", "rejected", "declined", "expired", "cancelled", "refused"]
StatusResult = Literal[
    "active", "revoked", "superseded", "expired", "unknown", "unavailable", "stale"
]
DevicePlatform = Literal["android", "ios", "unknown"]
ContractVersion = Literal["1.0", "1.1", "1.2"]
# Every contract version in order (a field added in one is required in it and every later one)
CONTRACT_VERSIONS: Final[tuple[ContractVersion, ...]] = ("1.0", "1.1", "1.2")
# REASON_CODES (presentation-verification.md §4) + SUBMISSION_REFUSALS
# + WALLET_ERROR_CODES + wallet_error
ReasonCode = Literal[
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
    "key_binding_missing",
    "invalid_key_binding",
    "holder_key_missing",
    "wrong_key_binding_type",
    "invalid_key_binding_signature",
    "sd_hash_mismatch",
    "wrong_audience",
    "wrong_nonce",
    "key_binding_stale",
    "key_binding_from_future",
    "holder_key_deactivated",
    "credential_revoked",
    "credential_superseded",
    "credential_status_unknown",
    "status_unavailable",
    "status_stale",
    "too_many_presentations",
    "unexpected_query",
    "wrong_vct",
    "issuer_not_accepted",
    "missing_claim",
    "extra_claim",
    "claim_value_not_accepted",
    "internal_error",
    "unknown_state",
    "malformed",
    "oversized",
    "unsupported_content_type",
    "rate_limited",
    "session_closed",
    "access_denied",
    "invalid_request",
    "invalid_scope",
    "invalid_client",
    "vp_formats_not_supported",
    "invalid_request_uri_method",
    "invalid_transaction_data",
    "wallet_unavailable",
    "wallet_error",
]
ErrorCode = Literal[
    "VALIDATION_ERROR",
    "UNAUTHENTICATED",
    "NOT_FOUND",
    "METHOD_NOT_ALLOWED",
    "PAYLOAD_TOO_LARGE",
    "UNSUPPORTED_MEDIA_TYPE",
    "INTERNAL_ERROR",
]

Count = Annotated[int, Field(ge=0, le=1_000_000)]
Millis = Annotated[int, Field(ge=0, le=86_400_000)]
TemplateId = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{0,62}$")]
CredentialType = Annotated[str, StringConstraints(pattern=r"^urn:[A-Za-z0-9:._-]{1,190}$")]
ModelVersion = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9._-]{0,63}$")]
RequestId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9-]{8,64}$")]
FeatureName = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,63}$")]
Share = Annotated[float, Field(ge=0, le=1)]
# contract 1.1: at least 1 (the event itself is counted)
CredentialCount = Annotated[int, Field(ge=1, le=1_000_000)]
# contract 1.2: whole seconds, at most 10 years (the backend caps it)
SecondsSince = Annotated[int, Field(ge=0, le=315_360_000)]


def _no_explicit_null(value: object) -> object:
    """A field that may be absent (contract 1.0) but is never null when given."""
    if value is None:
        raise PydanticCustomError("int_type", "Input should be a valid integer")
    return value


class ScoreEvent(_Strict):
    event_type: EventType
    template_id: TemplateId | None
    template_version: Annotated[int, Field(ge=1, le=1000)] | None
    credential_type: CredentialType | None
    hour_of_day: Annotated[int, Field(ge=0, le=23)]
    day_of_week: Annotated[int, Field(ge=0, le=6)]
    outcome: Outcome | None
    reason_codes: Annotated[list[ReasonCode], Field(max_length=10)]
    status_result: StatusResult | None
    status_age_seconds: Annotated[int, Field(ge=0, le=31_536_000)] | None
    request_fetch_count: Annotated[int, Field(ge=0, le=10)] | None
    device_platform: DevicePlatform | None
    fetch_after_create_ms: Millis | None
    response_after_fetch_ms: Millis | None
    verification_duration_ms: Annotated[int, Field(ge=0, le=600_000)] | None
    # contract 1.1 (Decision 072); null = no wallet contact
    device_unrecognised: bool | None = None

    @field_validator("reason_codes")
    @classmethod
    def _unique(cls, codes: list[ReasonCode]) -> list[ReasonCode]:
        if len(set(codes)) != len(codes):
            raise PydanticCustomError("duplicate_items", "List items must be unique")
        return codes


class ScoreContext(_Strict):
    org_sessions_1h: Count
    org_failures_1h: Count
    org_refusals_1h: Count
    org_failure_rate_24h: Share
    org_wrong_nonce_1h: Count
    org_status_stale_1h: Count
    org_fetch_limit_exceeded_1h: Count
    org_distinct_network_hints_1h: Count
    network_hint_sessions_1h: Count | None
    # contract 1.1 (Decisions 071, 072)
    credential_verifications_1h: CredentialCount | None = None
    credential_distinct_verifiers_1h: CredentialCount | None = None
    org_unrecognised_device_1h: Count | None = None
    # contract 1.2 (Decision 075); org_seconds_since_last_session null = no earlier session
    org_distinct_credentials_1h: Count | None = None
    org_seconds_since_last_session: SecondsSince | None = None

    _org_counts_not_null = field_validator(
        "org_unrecognised_device_1h", "org_distinct_credentials_1h", mode="before"
    )(_no_explicit_null)


# The fields each version added, per part: required in requests of that version and every later
# one, absent from older ones.
VERSION_FIELDS: Final[dict[ContractVersion, dict[str, tuple[str, ...]]]] = {
    "1.1": {
        "event": ("device_unrecognised",),
        "context": (
            "credential_verifications_1h",
            "credential_distinct_verifiers_1h",
            "org_unrecognised_device_1h",
        ),
    },
    "1.2": {
        "event": (),
        "context": ("org_distinct_credentials_1h", "org_seconds_since_last_session"),
    },
}


def fields_of(version: ContractVersion, part: str) -> tuple[str, ...]:
    """Every field `part` ("event" | "context") gained in the versions up to and including
    `version` (in version order): the additive fields a request of that version carries."""
    order = CONTRACT_VERSIONS.index(version)
    return tuple(
        name
        for added, parts in VERSION_FIELDS.items()
        if CONTRACT_VERSIONS.index(added) <= order
        for name in parts[part]
    )


class ScoreRequest(_Strict):
    contract_version: ContractVersion
    event: ScoreEvent
    context: ScoreContext

    @model_validator(mode="after")
    def _fields_of_the_version(self) -> ScoreRequest:
        # ctx["path"] names the field (errors.validation_error() reads it): a model-level error
        # has no location of its own
        spoken = CONTRACT_VERSIONS.index(self.contract_version)
        for added, parts in VERSION_FIELDS.items():
            required = CONTRACT_VERSIONS.index(added) <= spoken
            for part, names in parts.items():
                given = getattr(self, part).model_fields_set
                for name in names:
                    if required and name not in given:
                        raise PydanticCustomError(
                            "missing", "Field required", {"path": f"{part}.{name}"}
                        )
                    if not required and name in given:
                        raise PydanticCustomError(
                            "extra_forbidden",
                            "Extra inputs are not permitted (a contract {version} field)",
                            {"path": f"{part}.{name}", "version": added},
                        )
        return self


class Reason(_Strict):
    feature: FeatureName
    contribution: Share


class ScoreResponse(_Strict):
    score: Share
    is_anomaly: bool
    threshold: Annotated[float, Field(gt=0, lt=1)]
    model_version: ModelVersion
    reasons: Annotated[list[Reason], Field(max_length=5)]
    request_id: RequestId
    contract_version: ContractVersion


class HealthResponse(_Strict):
    status: Literal["ok"]
    service: Literal["univault-ai"]
    service_version: Annotated[str, StringConstraints(pattern=r"^[0-9]+\.[0-9]+\.[0-9]+$")]
    model_version: ModelVersion
    contract_version: ContractVersion


class ErrorDetail(_Strict):
    path: Annotated[str, StringConstraints(max_length=200)]
    message: Annotated[str, StringConstraints(max_length=300)]
    code: Annotated[str, StringConstraints(pattern=r"^[a-z_]{1,64}$")]


class ErrorBody(_Strict):
    code: ErrorCode
    message: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    # absent when there are none (an explicit null is refused, as by the schema)
    details: Annotated[list[ErrorDetail], Field(max_length=50)] | None = None
    requestId: RequestId  # the backend's field name (camelCase in its error shape)

    @field_validator("details", mode="before")
    @classmethod
    def _no_null(cls, value: object) -> object:
        if value is None:
            raise PydanticCustomError("list_type", "Input should be a valid list")
        return value


class ErrorEnvelope(_Strict):
    error: ErrorBody
