"""Leakage-aware inner-loop temporal hyperparameter selection.

This module deliberately accepts only the outer-training partition supplied by
its caller. It has no API for outer-test rows, labels, or metrics.
"""
from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from typing import Callable, Iterable, Sequence


def _utc(value: str) -> datetime:
    if not isinstance(value, str) or not value:
        raise ValueError("Timestamps must be non-empty ISO-8601 strings.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("Invalid ISO-8601 timestamp: " + value) from exc
    if parsed.tzinfo is None:
        raise ValueError("Timestamps must include a timezone offset.")
    return parsed.astimezone(timezone.utc)


def build_purged_inner_folds(
    as_of: Sequence[str],
    label_available_at: Sequence[str],
    *,
    n_splits: int = 3,
    minimum_train_dates: int = 20,
    minimum_validation_dates: int = 5,
) -> list[dict]:
    """Build expanding UTC-date folds; purge labels unavailable at validation start."""
    if len(as_of) != len(label_available_at):
        raise ValueError("as_of and label_available_at must have equal lengths.")
    if n_splits < 2 or n_splits > 5:
        raise ValueError("n_splits must be between 2 and 5.")
    if minimum_train_dates < 5 or minimum_validation_dates < 2:
        raise ValueError("Temporal fold minimums are too small.")

    observed = [_utc(value) for value in as_of]
    available = [_utc(value) for value in label_available_at]
    dates = sorted({stamp.date() for stamp in observed})
    first_validation = max(minimum_train_dates, int(len(dates) * 0.5))
    remaining = len(dates) - first_validation
    if remaining < n_splits * minimum_validation_dates:
        raise ValueError("Insufficient distinct dates for purged inner folds.")

    # Equal-sized, contiguous validation blocks; remainder is assigned to later folds.
    boundaries = [first_validation + (remaining * i) // n_splits for i in range(n_splits + 1)]
    folds = []
    for fold_index in range(n_splits):
        start_day = dates[boundaries[fold_index]]
        end_day = dates[boundaries[fold_index + 1]] if fold_index + 1 < n_splits else None
        start = datetime.combine(start_day, datetime.min.time(), tzinfo=timezone.utc)
        train_idx = [
            i for i, stamp in enumerate(observed)
            if stamp.date() < start_day and available[i] < start
        ]
        validation_idx = [
            i for i, stamp in enumerate(observed)
            if stamp.date() >= start_day and (end_day is None or stamp.date() < end_day)
        ]
        train_dates = {observed[i].date() for i in train_idx}
        validation_dates = {observed[i].date() for i in validation_idx}
        if len(train_dates) < minimum_train_dates or len(validation_dates) < minimum_validation_dates:
            raise ValueError("A purged inner fold falls below its distinct-date minimum.")
        if train_dates & validation_dates:
            raise RuntimeError("A UTC observation date was split across inner-fold partitions.")
        folds.append({
            "fold": fold_index + 1,
            "trainIndices": train_idx,
            "validationIndices": validation_idx,
            "validationStart": start.isoformat(),
            "trainingDates": len(train_dates),
            "validationDates": len(validation_dates),
            "purgedTrainingRows": sum(
                1 for i, stamp in enumerate(observed)
                if stamp.date() < start_day and available[i] >= start
            ),
        })
    return folds


def select_hyperparameters(
    X,
    y,
    as_of: Sequence[str],
    label_available_at: Sequence[str],
    candidates: Sequence[dict],
    estimator_factory: Callable[[dict, int], object],
    *,
    seed: int = 0,
    n_splits: int = 3,
    minimum_train_dates: int = 20,
    minimum_validation_dates: int = 5,
) -> dict:
    """Select by mean inner-fold Brier score; lower is better.

    All data passed to this function must already belong to one outer-training
    window. The outer OOS partition must never be passed to this function.
    Candidate failures are surfaced rather than silently changing the search.
    """
    import numpy as np
    from sklearn.metrics import brier_score_loss

    matrix = np.asarray(X)
    labels = np.asarray(y)
    if matrix.ndim != 2 or len(matrix) != len(labels) or len(labels) != len(as_of):
        raise ValueError("X, y and timestamps must have matching row counts.")
    if len(labels) != len(label_available_at):
        raise ValueError("Label-availability timestamps must match X.")
    if len(set(labels.tolist())) != 2:
        raise ValueError("Inner-loop tuning requires both target classes.")
    if not candidates or len(candidates) > 64:
        raise ValueError("Provide between 1 and 64 parameter candidates.")
    if isinstance(seed, bool) or not isinstance(seed, int) or seed < 0 or seed > 2147483647:
        raise ValueError("seed must be an integer between 0 and 2,147,483,647.")

    folds = build_purged_inner_folds(
        as_of, label_available_at, n_splits=n_splits,
        minimum_train_dates=minimum_train_dates,
        minimum_validation_dates=minimum_validation_dates,
    )
    results = []
    for candidate_index, params in enumerate(candidates):
        if not isinstance(params, dict):
            raise ValueError("Every candidate must be a parameter dictionary.")
        fold_scores = []
        for fold in folds:
            train_idx = fold["trainIndices"]
            valid_idx = fold["validationIndices"]
            estimator = estimator_factory(dict(params), seed + candidate_index * 1009 + fold["fold"])
            estimator.fit(matrix[train_idx], labels[train_idx])
            probabilities = np.asarray(estimator.predict_proba(matrix[valid_idx]))[:, 1]
            if len(probabilities) != len(valid_idx) or not np.isfinite(probabilities).all():
                raise ValueError("Candidate emitted invalid inner-fold probabilities.")
            fold_scores.append(float(brier_score_loss(labels[valid_idx], probabilities)))
        results.append({
            "parameters": dict(params),
            "meanBrier": float(sum(fold_scores) / len(fold_scores)),
            "foldBrier": fold_scores,
            "foldCount": len(fold_scores),
        })

    # Stable tie-break: canonical parameter JSON, never candidate input order.
    results.sort(key=lambda item: (
        item["meanBrier"],
        json.dumps(item["parameters"], sort_keys=True, separators=(",", ":"), allow_nan=False),
    ))
    return {
        "selectedParameters": results[0]["parameters"],
        "selectionMetric": "mean_inner_fold_brier",
        "direction": "minimize",
        "candidateCount": len(results),
        "folds": [
            {key: value for key, value in fold.items() if key not in ("trainIndices", "validationIndices")}
            for fold in folds
        ],
        "candidateResults": results,
        "outerTestUsed": False,
        "warning": "Selection is valid only when inputs are restricted to the current outer-training window.",
    }
