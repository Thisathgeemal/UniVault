"""THE anomaly score of iforest-v1 and its approximate reasons (training and /score share this).

Score (docs/ai/model-iforest-v1.md §2): scikit-learn's IsolationForest.score_samples(x) is the
NEGATED anomaly score of the original paper, -s(x) with s(x) = 2^(-E(h(x)) / c(n)) in (0, 1]. So

    score(x) = round(clip(-score_samples(x), 0, 1), 4)

is s(x) itself: about 0.5 or less for ordinary points, close to 1 for points that are isolated in
few splits. It is the contract's `score` (4 decimals), and the decision threshold is chosen on these
same rounded values, so `is_anomaly = score >= threshold` means exactly what was validated.
`contamination` plays no part: it only moves sklearn's internal offset_ (used by predict()).

Reasons (APPROXIMATE, not an explanation of the forest): for each feature the robust z-score
|x - median| / scale with the median and scale of the TRAIN matrix (scale = IQR, or the standard
deviation when the IQR is 0, or 1 when both are 0). Features are reported as the request field
they come from (registry `sources[0]`, so the contract's meaning "a request field name" holds); a
field with several features takes the largest z. Not reasons: the `_missing` flags (they say a
field was absent - an older contract version, or null - not that behaviour was unusual, and being
almost always 0 in train their z would drown every real signal) and the known credential families
`cred_employment` / `cred_kyc` (which family was shown is traffic mix; an UNKNOWN family,
cred_other, stays a reason). Fields with z >= MIN_REASON_Z, largest first (ties in registry
order), at most MAX_REASONS; contribution = the field's share of the summed z of ALL fields at or
above the minimum (as baseline-0: the shares sum to 1 when at most 5 fields qualify).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

import numpy as np
import numpy.typing as npt

from features.registry import FEATURES

SCORE_DECIMALS: Final = 4
MAX_REASONS: Final = 5
# within one IQR (or one standard deviation) of the train median is not "unusual": no reason
MIN_REASON_Z: Final = 1.0
FloatArray = npt.NDArray[np.float64]
# below this an IQR or standard deviation is float noise of a constant column, i.e. 0
SCALE_EPSILON: Final = 1e-9
NOT_REASONS: Final = frozenset({"cred_employment", "cred_kyc"})

# feature -> the request field (raw column) it is reported as; flags and NOT_REASONS are left out
REASON_FIELD: Final[dict[str, str]] = {
    spec.name: spec.sources[0] for spec in FEATURES if spec.name not in NOT_REASONS
}


def anomaly_scores(estimator: Any, matrix: FloatArray) -> FloatArray:
    """The contract score of every row: s(x) = -score_samples, clipped to [0, 1], 4 decimals."""
    raw = -np.asarray(estimator.score_samples(matrix), dtype=np.float64)
    scores: FloatArray = np.round(np.clip(raw, 0.0, 1.0), SCORE_DECIMALS)
    return scores


def reason_stats(names: Sequence[str], train: FloatArray) -> dict[str, dict[str, float]]:
    """Per feature: the train median, IQR and the scale the reasons divide by."""
    stats: dict[str, dict[str, float]] = {}
    for j, name in enumerate(names):
        column = train[:, j]
        q25, median, q75 = (float(v) for v in np.percentile(column, [25, 50, 75]))
        iqr = q75 - q25
        std = float(column.std())
        scale = iqr if iqr > SCALE_EPSILON else std if std > SCALE_EPSILON else 1.0
        stats[name] = {"median": median, "iqr": iqr, "scale": scale}
    return stats


def robust_reasons(
    names: Sequence[str], values: FloatArray, stats: Mapping[str, Mapping[str, float]]
) -> list[tuple[str, float]]:
    """(request field, share) pairs, largest first, at most MAX_REASONS (see the module doc)."""
    by_field: dict[str, float] = {}
    order: dict[str, int] = {}
    for j, name in enumerate(names):
        field = REASON_FIELD.get(name)
        if field is None:  # a missing-value flag
            continue
        entry = stats[name]
        z = abs(float(values[j]) - entry["median"]) / entry["scale"]
        order.setdefault(field, j)
        if z >= MIN_REASON_Z and z > by_field.get(field, 0.0):
            by_field[field] = z
    if not by_field:
        return []
    total = sum(by_field.values())
    ranked = sorted(by_field.items(), key=lambda item: (-item[1], order[item[0]]))
    return [(field, round(z / total, SCORE_DECIMALS)) for field, z in ranked[:MAX_REASONS]]
