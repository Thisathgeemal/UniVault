"""FeatureTransformer: raw contract columns -> the feature set v1 matrix (docs/ai/features-v1.md).

    transformer = FeatureTransformer().fit(train)      # learns ONLY from the table it is given
    X = transformer.transform(table)                    # float64 (rows, len(FEATURE_NAMES)), finite
    text = transformer.to_json()                        # versioned JSON params, never pickle
    same = FeatureTransformer.from_json(text)           # the service loads this at start-up

A "table" is any mapping-like object with `name in table` and `table[name]` -> an iterable of the
column's values: a dict of lists (data.py, serving.py) or a pandas DataFrame. Values are plain
Python (None / NaN = null) or ABSENT (the field is not part of the request's contract version:
serving.py). Extra columns are ignored; a missing required column is an error naming it.

What fit() learns (and only from its own table): the median of every imputed column (non-missing
values), the cap of every capped count (99.5th percentile, an observed value, at least 1), and the
credential types per family. Nothing else is learned; the settings come from the registry and are
written into the params.
"""

from __future__ import annotations

import json
import math
from collections.abc import Iterable, Sequence
from typing import Any, Final, Protocol, Self

import numpy as np
import numpy.typing as npt

from features.registry import (
    CAPPED_COUNTS,
    CONTRACT_VERSION,
    COUNT_CAP_FLOOR,
    COUNT_CAP_QUANTILE,
    CREDENTIAL_FAMILIES,
    FEATURE_NAMES,
    FEATURE_SET_VERSION,
    FLAGGED,
    IMPUTED,
    NEVER_NULL,
    RAW_COLUMNS,
    SECONDS_CAP,
    WORKING_HOURS,
    credential_family,
)

PARAMS_KIND: Final = "univault-feature-transformer"
FloatMatrix = npt.NDArray[np.float64]


class _Absent:
    """A field the request's contract version does not have (not the same as null)."""

    _instance: _Absent | None = None

    def __new__(cls) -> _Absent:
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance

    def __repr__(self) -> str:
        return "ABSENT"


ABSENT: Final = _Absent()


class FeatureTransformerError(ValueError):
    """Bad input or bad params. The message names columns or keys, never a value."""


class Table(Protocol):
    def __contains__(self, name: object, /) -> bool: ...

    def __getitem__(self, name: str, /) -> Iterable[Any]: ...


def _plain(value: Any) -> Any:
    """numpy scalars as Python; NaN as None."""
    if value is None or value is ABSENT:
        return value
    item = getattr(value, "item", None)
    if callable(item):
        value = item()
    if isinstance(value, float) and math.isnan(value):
        return None
    return value


def _missing(value: Any) -> bool:
    return value is None or value is ABSENT


def _number(value: Any, column: str) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise FeatureTransformerError(f"{column}: not a number")
    return float(value)


def read_columns(table: Table) -> dict[str, list[Any]]:
    """The raw columns of a table as lists of plain values, all of one length."""
    missing = [name for name in RAW_COLUMNS if name not in table]
    if missing:
        raise FeatureTransformerError("missing required columns: " + ", ".join(missing))
    columns = {name: [_plain(v) for v in table[name]] for name in RAW_COLUMNS}
    lengths = {len(values) for values in columns.values()}
    if len(lengths) > 1:
        raise FeatureTransformerError("the raw columns differ in length")
    for name in NEVER_NULL:
        if any(_missing(v) for v in columns[name]):
            raise FeatureTransformerError(f"{name}: null or absent (never imputed)")
    return columns


def _numeric(values: Sequence[Any], column: str) -> list[float | None]:
    """Numbers (booleans as 0 / 1) with None for null or absent."""
    out: list[float | None] = []
    for value in values:
        if _missing(value):
            out.append(None)
        elif isinstance(value, bool):
            out.append(1.0 if value else 0.0)
        else:
            out.append(_number(value, column))
    return out


class FeatureTransformer:
    """Feature set v1. Unfitted until fit() or from_json()."""

    def __init__(self) -> None:
        self._params: dict[str, Any] | None = None

    # --- learning ------------------------------------------------------------------------------

    def fit(
        self,
        table: Table,
        *,
        dataset_version: str | None = None,
        train_sha256: str | None = None,
        split: str = "train",
    ) -> Self:
        """Learn medians, caps and credential categories from `table` (the TRAIN split) only."""
        columns = read_columns(table)
        rows = len(columns[RAW_COLUMNS[0]])
        if rows == 0:
            raise FeatureTransformerError("cannot fit on an empty table")
        medians: dict[str, float] = {}
        for name in IMPUTED:
            present = [v for v in _numeric(columns[name], name) if v is not None]
            medians[name] = float(np.median(present)) if present else 0.0
        caps: dict[str, float] = {}
        for name in CAPPED_COUNTS:
            present = [v for v in _numeric(columns[name], name) if v is not None]
            observed = (
                float(np.quantile(present, COUNT_CAP_QUANTILE, method="higher")) if present else 0.0
            )
            caps[name] = max(observed, COUNT_CAP_FLOOR)
        categories: dict[str, list[str]] = {family: [] for family in CREDENTIAL_FAMILIES}
        for value in sorted({v for v in columns["credential_type"] if isinstance(v, str)}):
            family = credential_family(value)
            if family in categories:
                categories[family].append(value)
        self._params = {
            "kind": PARAMS_KIND,
            "feature_set_version": FEATURE_SET_VERSION,
            "contract_version": CONTRACT_VERSION,
            "fitted_on": {
                "dataset_version": dataset_version,
                "sha256": train_sha256,
                "split": split,
                "rows": rows,
            },
            "feature_names": list(FEATURE_NAMES),
            "settings": {
                "working_hours": list(WORKING_HOURS),
                "seconds_cap": SECONDS_CAP,
                "count_cap_quantile": COUNT_CAP_QUANTILE,
                "count_cap_floor": COUNT_CAP_FLOOR,
            },
            "medians": medians,
            "caps": caps,
            "categories": categories,
        }
        return self

    @property
    def params(self) -> dict[str, Any]:
        if self._params is None:
            raise FeatureTransformerError("the transformer is not fitted")
        return self._params

    @property
    def feature_names(self) -> tuple[str, ...]:
        return FEATURE_NAMES

    # --- applying ------------------------------------------------------------------------------

    def transform(self, table: Table) -> FloatMatrix:
        """The feature matrix (float64, FEATURE_NAMES order); never NaN or inf."""
        params = self.params
        columns = read_columns(table)
        rows = len(columns[RAW_COLUMNS[0]])
        medians: dict[str, float] = params["medians"]
        caps: dict[str, float] = params["caps"]
        start, end = params["settings"]["working_hours"]
        seconds_cap = float(params["settings"]["seconds_cap"])
        family_of = {
            value: family for family, values in params["categories"].items() for value in values
        }
        out: dict[str, list[float]] = {name: [] for name in FEATURE_NAMES}

        def capped_log(name: str, value: float | None) -> float:
            """log1p(min(value, cap)), the median standing in for a missing value."""
            number = medians[name] if value is None else value
            return math.log1p(min(max(number, 0.0), caps[name]))

        numeric = {
            name: _numeric(columns[name], name) for name in RAW_COLUMNS if name != "credential_type"
        }
        for i in range(rows):
            hour = numeric["hour_of_day"][i]
            sessions = numeric["org_sessions_1h"][i]
            failures = numeric["org_failures_1h"][i]
            rate = numeric["org_failure_rate_24h"][i]
            if hour is None or sessions is None or failures is None or rate is None:
                raise FeatureTransformerError("a never-null column is null")  # pragma: no cover
            angle = 2 * math.pi * hour / 24
            out["log_org_sessions_1h"].append(capped_log("org_sessions_1h", sessions))
            out["hour_sin"].append(math.sin(angle))
            out["hour_cos"].append(math.cos(angle))
            out["is_working_hours"].append(1.0 if start <= hour < end else 0.0)
            distinct = numeric["org_distinct_credentials_1h"][i]
            out["log_org_distinct_credentials_1h"].append(
                capped_log("org_distinct_credentials_1h", distinct)
            )
            out["failure_ratio_1h"].append((max(failures, 0.0) + 1) / (max(sessions, 0.0) + 2))
            out["failure_ratio_24h"].append(min(max(rate, 0.0), 1.0))
            seconds_raw = columns["org_seconds_since_last_session"][i]
            if seconds_raw is ABSENT:
                seconds = medians["org_seconds_since_last_session"]
                first = 0.0
            elif seconds_raw is None:
                seconds, first = seconds_cap, 1.0
            else:
                seconds, first = _number(seconds_raw, "org_seconds_since_last_session"), 0.0
            out["log_seconds_since_last"].append(math.log1p(min(max(seconds, 0.0), seconds_cap)))
            out["is_first_session"].append(first)
            device = numeric["device_unrecognised"][i]
            out["device_unrecognised"].append(
                medians["device_unrecognised"] if device is None else device
            )
            vct = columns["credential_type"][i]
            if vct is ABSENT:
                vct = None
            if vct is not None and not isinstance(vct, str):
                raise FeatureTransformerError("credential_type: not a string")
            family = family_of.get(vct) if vct is not None else None
            out["cred_employment"].append(1.0 if family == "employment" else 0.0)
            out["cred_kyc"].append(1.0 if family == "kyc" else 0.0)
            out["cred_other"].append(1.0 if vct is not None and family is None else 0.0)
            for feature, raw in (
                ("log_credential_distinct_verifiers_1h", "credential_distinct_verifiers_1h"),
                ("log_org_wrong_nonce_1h", "org_wrong_nonce_1h"),
                ("log_org_status_stale_1h", "org_status_stale_1h"),
                ("log_org_unrecognised_device_1h", "org_unrecognised_device_1h"),
                ("log_request_fetch_count", "request_fetch_count"),
            ):
                out[feature].append(capped_log(raw, numeric[raw][i]))
            for feature, raw in FLAGGED.items():
                value = columns[raw][i]
                gone = (
                    value is ABSENT if raw == "org_seconds_since_last_session" else _missing(value)
                )
                out[f"{feature}_missing"].append(1.0 if gone else 0.0)
        matrix = np.array([out[name] for name in FEATURE_NAMES], dtype=np.float64).T.reshape(
            rows, len(FEATURE_NAMES)
        )
        if not np.isfinite(matrix).all():
            raise FeatureTransformerError("the matrix holds NaN or inf")  # pragma: no cover
        return np.ascontiguousarray(matrix)

    # --- params as JSON (never pickle) ---------------------------------------------------------

    def to_json(self) -> str:
        """The params as JSON text (deterministic: fixed key order, LF, final newline)."""
        return json.dumps(self.params, indent=2, ensure_ascii=False, allow_nan=False) + "\n"

    @classmethod
    def from_json(cls, text: str) -> FeatureTransformer:
        """A transformer from to_json() text; refuses another kind, feature set or column list."""
        try:
            params = json.loads(text)
        except json.JSONDecodeError:
            raise FeatureTransformerError("params: not JSON") from None
        if not isinstance(params, dict) or params.get("kind") != PARAMS_KIND:
            raise FeatureTransformerError("params: not feature transformer params")
        if params.get("feature_set_version") != FEATURE_SET_VERSION:
            raise FeatureTransformerError("params: another feature set version")
        if params.get("feature_names") != list(FEATURE_NAMES):
            raise FeatureTransformerError("params: feature_names differ from the registry")
        for key, names in (("medians", IMPUTED), ("caps", CAPPED_COUNTS)):
            values = params.get(key)
            if not isinstance(values, dict) or set(values) != set(names):
                raise FeatureTransformerError(f"params: {key} must name exactly the registry's")
            for value in values.values():
                if isinstance(value, bool) or not isinstance(value, int | float):
                    raise FeatureTransformerError(f"params: {key} must be numbers")
                if not math.isfinite(value):  # pragma: no cover - json.loads gives no NaN here
                    raise FeatureTransformerError(f"params: {key} must be finite")
        categories = params.get("categories")
        if (
            not isinstance(categories, dict)
            or set(categories) != set(CREDENTIAL_FAMILIES)
            or not all(
                isinstance(v, list) and all(isinstance(s, str) for s in v)
                for v in categories.values()
            )
        ):
            raise FeatureTransformerError("params: categories must list types per family")
        settings = params.get("settings")
        if not isinstance(settings, dict) or set(settings) != {
            "working_hours",
            "seconds_cap",
            "count_cap_quantile",
            "count_cap_floor",
        }:
            raise FeatureTransformerError("params: settings incomplete")
        transformer = cls()
        transformer._params = params
        return transformer
