"""The /score side of the features: a validated contract request -> the transformer's raw columns.

THE training / serving rule (docs/ai/features-v1.md §5): the matrices are built from dataset rows
whose columns ARE the contract's fields (dataset v2 = contract 1.2), and a live request is mapped
here to the same columns, so one FeatureTransformer with one params file produces both. A field the
request's version does not have (a 1.0 or 1.1 request) becomes ABSENT, which the transformer treats
as missing (train median + flag) - never as a real null such as "first session".
tests/test_features_serving.py checks that a dataset row and the equivalent request give IDENTICAL
vectors.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from app.schemas import ScoreRequest
from features.registry import FEATURE_SET_VERSION, RAW_COLUMNS
from features.transformer import ABSENT, FeatureTransformer, FloatMatrix


@dataclass(frozen=True)
class FeatureVector:
    """One request's features: values in `names` order (float64, finite)."""

    feature_set_version: str
    names: tuple[str, ...]
    values: FloatMatrix  # shape (len(names),)


def raw_row(request: ScoreRequest) -> dict[str, Any]:
    """The raw columns of one request; ABSENT for fields its contract version lacks."""
    row: dict[str, Any] = {}
    for name in RAW_COLUMNS:
        for part in (request.event, request.context):
            if name in type(part).model_fields:
                row[name] = getattr(part, name) if name in part.model_fields_set else ABSENT
                break
    return row


def request_features(request: ScoreRequest, transformer: FeatureTransformer) -> FeatureVector:
    """The feature vector /score computes for a request (any supported contract version)."""
    row = raw_row(request)
    matrix = transformer.transform({name: [value] for name, value in row.items()})
    values = np.ascontiguousarray(matrix[0], dtype=np.float64)
    values.setflags(write=False)
    return FeatureVector(FEATURE_SET_VERSION, transformer.feature_names, values)
