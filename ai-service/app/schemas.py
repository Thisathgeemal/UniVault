"""Pydantic models of contract 1.0, mirroring docs/api/ai-service/*.schema.json field for field.

The JSON Schemas are the source of truth; tests/test_contract_parity.py checks that these models and
the schemas accept and reject the same examples (docs/api/ai-service/examples) and list the same
codes. Strict mode with extra="forbid": no type coercion ("5" is not 5, true is not 1) and no
unknown field, exactly like the schemas.
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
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


class ScoreRequest(_Strict):
    contract_version: Literal["1.0"]
    event: ScoreEvent
    context: ScoreContext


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
    contract_version: Literal["1.0"]


class HealthResponse(_Strict):
    status: Literal["ok"]
    service: Literal["univault-ai"]
    service_version: Annotated[str, StringConstraints(pattern=r"^[0-9]+\.[0-9]+\.[0-9]+$")]
    model_version: ModelVersion
    contract_version: Literal["1.0"]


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
