"""The pydantic models and the JSON Schemas (the source of truth) agree.

Same accept / reject decision on every example in docs/api/ai-service/examples, the same codes in
every enum, and the same fields (required and optional) in every object.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, get_args

import pytest
from jsonschema import Draft202012Validator
from pydantic import BaseModel, ValidationError

from app.schemas import (
    DevicePlatform,
    ErrorBody,
    ErrorCode,
    ErrorDetail,
    ErrorEnvelope,
    EventType,
    HealthResponse,
    Outcome,
    Reason,
    ReasonCode,
    ScoreContext,
    ScoreEvent,
    ScoreRequest,
    ScoreResponse,
    StatusResult,
)
from conftest import EXAMPLES_DIR, load_schema

MODELS: dict[str, type[BaseModel]] = {
    "score-request": ScoreRequest,
    "score-response": ScoreResponse,
    "health-response": HealthResponse,
    "error": ErrorEnvelope,
}
EXAMPLES = sorted(EXAMPLES_DIR.glob("*.json"))


def test_the_schemas_are_valid_json_schema_2020_12() -> None:
    for name in MODELS:
        schema = load_schema(name)
        assert schema["$schema"] == "https://json-schema.org/draft/2020-12/schema"
        Draft202012Validator.check_schema(schema)


def test_there_are_valid_and_invalid_examples_for_every_schema() -> None:
    for name in MODELS:
        kinds = {p.name.split(".")[1] for p in EXAMPLES if p.name.split(".")[0] == name}
        assert kinds == {"valid", "invalid"}, name
    assert all(p.name.split(".")[0] in MODELS for p in EXAMPLES)


@pytest.mark.parametrize("path", EXAMPLES, ids=[p.stem for p in EXAMPLES])
def test_pydantic_and_json_schema_decide_alike(path: Path) -> None:
    schema_name, label = path.name.split(".")[:2]
    raw = path.read_bytes()
    schema_ok = Draft202012Validator(load_schema(schema_name)).is_valid(json.loads(raw))
    try:
        MODELS[schema_name].model_validate_json(raw)
        model_ok = True
    except ValidationError:
        model_ok = False
    assert schema_ok == (label == "valid"), "JSON Schema"
    assert model_ok == (label == "valid"), "pydantic"


def _enum(schema: dict[str, Any]) -> set[Any]:
    return set(schema["enum"])


def test_the_enums_are_the_same() -> None:
    request = load_schema("score-request")
    event = request["properties"]["event"]["properties"]
    assert _enum(event["event_type"]) == set(get_args(EventType))
    assert _enum(event["outcome"]) == set(get_args(Outcome)) | {None}
    assert _enum(event["status_result"]) == set(get_args(StatusResult)) | {None}
    assert _enum(event["device_platform"]) == set(get_args(DevicePlatform)) | {None}
    assert _enum(event["reason_codes"]["items"]) == set(get_args(ReasonCode))
    assert len(get_args(ReasonCode)) == 53  # 38 check codes + 6 refusals + 8 wallet errors + 1
    error = load_schema("error")["properties"]["error"]["properties"]
    assert _enum(error["code"]) == set(get_args(ErrorCode))


def _fields(obj: dict[str, Any]) -> tuple[set[str], set[str]]:
    return set(obj["properties"]), set(obj.get("required", []))


def _model_fields(model: type[BaseModel]) -> tuple[set[str], set[str]]:
    fields = model.model_fields
    return set(fields), {name for name, info in fields.items() if info.is_required()}


@pytest.mark.parametrize(
    ("model", "pointer"),
    [
        (ScoreRequest, ("score-request",)),
        (ScoreEvent, ("score-request", "event")),
        (ScoreContext, ("score-request", "context")),
        (ScoreResponse, ("score-response",)),
        (Reason, ("score-response", "reasons", "items")),
        (HealthResponse, ("health-response",)),
        (ErrorEnvelope, ("error",)),
        (ErrorBody, ("error", "error")),
        (ErrorDetail, ("error", "error", "details", "items")),
    ],
)
def test_the_objects_have_the_same_fields(model: type[BaseModel], pointer: tuple[str, ...]) -> None:
    node = load_schema(pointer[0])
    for key in pointer[1:]:
        node = node["items"] if key == "items" else node["properties"][key]
    assert node["additionalProperties"] is False
    assert _fields(node) == _model_fields(model)
