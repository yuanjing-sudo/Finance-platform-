#!/usr/bin/env python3
"""Point-in-time, leakage-aware tree-ensemble research worker.

No orders, position sizing, or trading recommendations are produced here.
The caller owns label semantics, data provenance, and the PIT feature contract.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import sys
from collections import Counter
from datetime import datetime, timezone

MODEL_ROLES = {
    "random_forest": {
        "bestFor": "Robust nonlinear baseline, interaction discovery, and noisy feature sets.",
        "advantage": "Bagging decorrelates trees and reduces variance; useful as a stability benchmark.",
        "watchout": "Can be less effective at smooth extrapolation and may dilute sparse, strong signals.",
    },
    "xgboost": {
        "bestFor": "High-signal tabular numeric features and complex nonlinear interactions.",
        "advantage": "Regularized gradient boosting captures residual structure with strong shrinkage and subsampling.",
        "watchout": "Sensitive to tuning, regime drift and repeated research; needs strict temporal validation.",
    },
    "catboost": {
        "bestFor": "Mixed financial data with meaningful sector, industry, event and business categories.",
        "advantage": "Native categorical processing and ordered boosting avoid large one-hot expansions.",
        "watchout": "Can be slower; category definitions and rare-category coverage must remain point-in-time.",
    },
}

MODEL_ORDER = ("random_forest", "xgboost", "catboost")


def parse_time(value: str) -> datetime:
    if not isinstance(value, str) or not value:
        raise ValueError("Every timestamp must be a non-empty ISO-8601 string.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("Invalid ISO-8601 timestamp: " + value) from exc
    if parsed.tzinfo is None:
        raise ValueError("All model timestamps must include a timezone offset.")
    return parsed.astimezone(timezone.utc)


def row_key(row):
    symbol = row.get("symbol")
    if not isinstance(symbol, str) or not symbol.strip() or len(symbol.strip()) > 20:
        raise ValueError("Every observation requires a non-empty symbol of at most 20 characters.")
    return (symbol.strip().upper(), parse_time(row.get("asOf")).isoformat())


def _feature_value_type(value, feature_name):
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("Boolean feature values are not accepted: " + feature_name)
    if isinstance(value, (int, float)):
        if not math.isfinite(float(value)):
            raise ValueError("Non-finite feature value rejected: " + feature_name)
        return "numeric"
    if isinstance(value, str):
        if len(value) > 120:
            raise ValueError("Categorical feature value exceeds 120 characters: " + feature_name)
        return "categorical"
    raise ValueError("Features may only be numeric, categorical strings or null: " + feature_name)


def validate(payload):
    if not isinstance(payload, dict):
        raise ValueError("Request must be a JSON object.")
    training = payload.get("training")
    prediction = payload.get("prediction")
    if not isinstance(training, list) or not isinstance(prediction, list):
        raise ValueError("training and prediction must be arrays.")
    if len(training) < 100 or len(training) > 10000:
        raise ValueError("Provide 100–10,000 labelled training observations.")
    if len(prediction) < 1 or len(prediction) > 500:
        raise ValueError("Provide 1–500 prediction observations.")
    cutoff = parse_time(payload.get("trainingCutoff"))
    raw_seed = payload.get("seed", 20261226)
    if isinstance(raw_seed, bool) or not isinstance(raw_seed, int):
        raise ValueError("seed must be an integer.")
    seed = raw_seed
    if seed < 0 or seed > 2147483647:
        raise ValueError("seed must be between 0 and 2,147,483,647.")

    seen = set()
    feature_names = None
    feature_types = {}
    for row in training:
        if not isinstance(row, dict):
            raise ValueError("Each training observation must be an object.")
        key = row_key(row)
        if not key[0] or key in seen:
            raise ValueError("Training rows require unique symbol/asOf observations.")
        seen.add(key)
        asof = parse_time(row.get("asOf"))
        available = parse_time(row.get("featureAvailableAt"))
        label_available = parse_time(row.get("labelAvailableAt"))
        if asof > cutoff:
            raise ValueError("Look-ahead rejected: training observation is after trainingCutoff.")
        if available > asof:
            raise ValueError("Look-ahead rejected: a feature became available after its observation timestamp.")
        if label_available <= asof:
            raise ValueError("Forward labels must become available after their feature observation timestamp.")
        if label_available > cutoff:
            raise ValueError("Training label is not yet available at trainingCutoff.")
        if isinstance(row.get("target"), bool) or row.get("target") not in (0, 1):
            raise ValueError("Training target must be binary integer 0 or 1.")
        features = row.get("features")
        if not isinstance(features, dict) or not features:
            raise ValueError("Each row requires a non-empty features object.")
        if len(features) > 100 or any(not isinstance(k, str) or not k or len(k) > 80 for k in features):
            raise ValueError("Feature schema must contain 1–100 named columns (maximum 80 characters each).")
        names = tuple(sorted(features))
        if feature_names is None:
            feature_names = names
        elif names != feature_names:
            raise ValueError("All rows must use the exact same feature columns.")
        for name, value in features.items():
            value_type = _feature_value_type(value, name)
            if value_type is None:
                continue
            previous = feature_types.get(name)
            if previous is not None and previous != value_type:
                raise ValueError("Feature column mixes numeric and categorical values: " + name)
            feature_types[name] = value_type

    if not feature_names:
        raise ValueError("No model features supplied.")
    categorical_cardinality_total = 0
    for name in feature_names:
        if name not in feature_types:
            raise ValueError("Feature column is entirely missing: " + name)
        if feature_types[name] == "categorical":
            cardinality = len({str(r["features"][name]) for r in training if r["features"].get(name) is not None})
            if cardinality > 200:
                raise ValueError("Categorical feature exceeds 200 distinct values: " + name)
            categorical_cardinality_total += cardinality
    if categorical_cardinality_total > 2000:
        raise ValueError("Combined categorical cardinality exceeds the 2,000-category model budget.")

    prediction_seen = set()
    for row in prediction:
        if not isinstance(row, dict):
            raise ValueError("Each prediction observation must be an object.")
        if "target" in row or "labelAvailableAt" in row:
            raise ValueError("Prediction rows must not contain target labels or label-availability timestamps.")
        key = row_key(row)
        if not key[0] or key in seen or key in prediction_seen:
            raise ValueError("Prediction rows must be unique and cannot overlap training symbol/asOf observations.")
        prediction_seen.add(key)
        asof = parse_time(row.get("asOf"))
        if asof < cutoff:
            raise ValueError("Prediction timestamp must be at or after trainingCutoff.")
        if parse_time(row.get("featureAvailableAt")) > asof:
            raise ValueError("Prediction feature became available after its asOf timestamp.")
        features = row.get("features")
        if not isinstance(features, dict) or tuple(sorted(features)) != feature_names:
            raise ValueError("Prediction feature columns must exactly match training columns.")
        for name, value in features.items():
            value_type = _feature_value_type(value, name)
            if value_type is not None and value_type != feature_types[name]:
                raise ValueError("Prediction feature type differs from training schema: " + name)

    return training, prediction, cutoff, seed, list(feature_names), feature_types


def build_purged_temporal_folds(rows, n_splits=3, minimum_train_fraction=0.4):
    """Expanding folds grouped by date; purge labels unavailable at validation start."""
    dates = sorted({parse_time(row["asOf"]) for row in rows})
    if len(dates) < 12:
        raise ValueError("At least 12 distinct observation dates are required for temporal calibration folds.")
    first_validation = max(2, int(len(dates) * minimum_train_fraction))
    remaining = len(dates) - first_validation
    if remaining < n_splits:
        raise ValueError("Insufficient dates for the requested temporal calibration folds.")
    boundaries = [first_validation + (remaining * i) // n_splits for i in range(n_splits + 1)]
    folds = []
    for i in range(n_splits):
        start = dates[boundaries[i]]
        next_start = dates[boundaries[i + 1]] if i + 1 < n_splits else None
        fit = [r for r in rows if parse_time(r["asOf"]) < start and parse_time(r["labelAvailableAt"]) < start]
        valid = [r for r in rows if parse_time(r["asOf"]) >= start and (next_start is None or parse_time(r["asOf"]) < next_start)]
        if len(fit) < 20 or len(valid) < 5:
            continue
        counts = Counter(r["target"] for r in fit)
        if min(counts.get(0, 0), counts.get(1, 0)) < 8:
            continue
        if len({r["target"] for r in valid}) < 2:
            continue
        folds.append({"fit": fit, "valid": valid, "validationStart": start})
    if len(folds) < 2:
        raise ValueError("Insufficient purged chronological folds with both classes; provide more history.")
    return folds


def prepare_frame(rows, feature_names, categorical_names):
    import numpy as np
    import pandas as pd
    data = []
    for row in rows:
        values = {}
        for name in feature_names:
            value = row["features"].get(name)
            if name in categorical_names:
                values[name] = "__MISSING__" if value is None else str(value)
            else:
                values[name] = np.nan if value is None else float(value)
        data.append(values)
    return pd.DataFrame(data, columns=feature_names)


def _make_models(feature_names, categorical_names, y_train, seed):
    from sklearn.compose import ColumnTransformer
    from sklearn.ensemble import RandomForestClassifier
    from sklearn.impute import SimpleImputer
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import OneHotEncoder
    from xgboost import XGBClassifier
    from catboost import CatBoostClassifier

    numeric = [name for name in feature_names if name not in categorical_names]
    categorical = [name for name in feature_names if name in categorical_names]
    transformers = []
    if numeric:
        transformers.append(("numeric", SimpleImputer(strategy="median", add_indicator=True), numeric))
    if categorical:
        cat_pipe = Pipeline([
            ("imputer", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
            ("onehot", OneHotEncoder(handle_unknown="ignore", min_frequency=5)),
        ])
        transformers.append(("categorical", cat_pipe, categorical))
    preprocessor = ColumnTransformer(transformers, remainder="drop", sparse_threshold=0.3)

    from sklearn.base import clone
    fast_mode = os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1"
    rf = Pipeline([
        ("preprocess", clone(preprocessor)),
        ("model", RandomForestClassifier(
            n_estimators=40 if fast_mode else 600, max_features="sqrt", min_samples_leaf=5,
            max_depth=12, max_samples=0.85, class_weight="balanced_subsample",
            bootstrap=True, n_jobs=2, random_state=seed,
        )),
    ])
    xgb = Pipeline([
        ("preprocess", clone(preprocessor)),
        ("model", XGBClassifier(
            n_estimators=50 if fast_mode else 450, max_depth=3, learning_rate=0.025,
            subsample=0.8, colsample_bytree=0.75, min_child_weight=10,
            reg_alpha=0.5, reg_lambda=10.0, gamma=0.1, max_delta_step=1,
            objective="binary:logistic", eval_metric="logloss",
            tree_method="hist", n_jobs=2, random_state=seed,
            scale_pos_weight=max(1.0, float((y_train == 0).sum()) / max(1, int((y_train == 1).sum()))),
        )),
    ])
    models = {"random_forest": rf, "xgboost": xgb}
    # CatBoost deliberately receives original categorical columns without one-hot expansion.
    cat = CatBoostClassifier(
        iterations=60 if fast_mode else 600, depth=5, learning_rate=0.025, loss_function="Logloss",
        eval_metric="AUC", l2_leaf_reg=8.0, random_seed=seed,
        boosting_type="Ordered", verbose=False, allow_writing_files=False,
        auto_class_weights="Balanced", thread_count=2, random_strength=0.8,
    )
    models["catboost"] = cat
    return models, numeric, categorical


def fit_and_predict(train_rows, test_rows, feature_names, categorical_names, seed):
    import numpy as np
    x_train = prepare_frame(train_rows, feature_names, categorical_names)
    x_test = prepare_frame(test_rows, feature_names, categorical_names)
    y_train = np.asarray([r["target"] for r in train_rows], dtype=int)
    models, _, categorical = _make_models(feature_names, categorical_names, y_train, seed)
    cat_train = x_train.copy()
    cat_test = x_test.copy()
    for name in categorical:
        cat_train[name] = cat_train[name].astype(str)
        cat_test[name] = cat_test[name].astype(str)
    predictions = {}
    for name, model in models.items():
        if name == "catboost":
            model.fit(cat_train, y_train, cat_features=categorical)
            probabilities = model.predict_proba(cat_test)[:, 1]
        else:
            model.fit(x_train, y_train)
            probabilities = model.predict_proba(x_test)[:, 1]
        predictions[name] = [float(v) for v in probabilities]
    return predictions


def _logit(probabilities):
    import numpy as np
    p = np.clip(np.asarray(probabilities, dtype=float), 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p)).reshape(-1, 1)


def fit_calibrators(oof_predictions, oof_labels):
    from sklearn.linear_model import LogisticRegression
    import numpy as np
    labels = np.asarray(oof_labels, dtype=int)
    if len(labels) < 30 or len(set(labels)) != 2:
        raise ValueError("At least 30 out-of-fold observations with both classes are required for probability calibration.")
    calibrators = {}
    for name, probabilities in oof_predictions.items():
        calibrator = LogisticRegression(C=1.0, solver="lbfgs", max_iter=1000)
        calibrator.fit(_logit(probabilities), labels)
        calibrators[name] = calibrator
    return calibrators


def calibrate(calibrator, probabilities):
    import numpy as np
    return [float(v) for v in calibrator.predict_proba(_logit(probabilities))[:, 1]]


def metrics(y_true, probabilities):
    import numpy as np
    from sklearn.metrics import (roc_auc_score, average_precision_score, brier_score_loss,
                                 log_loss, balanced_accuracy_score)
    p = np.clip(np.asarray(probabilities, dtype=float), 1e-7, 1 - 1e-7)
    y = np.asarray(y_true, dtype=int)
    predicted = (p >= 0.5).astype(int)
    bins = np.linspace(0, 1, 11)
    ece = 0.0
    for lower, upper in zip(bins[:-1], bins[1:]):
        mask = (p >= lower) & (p < upper if upper < 1 else p <= upper)
        if mask.any():
            ece += float(mask.mean()) * abs(float(y[mask].mean()) - float(p[mask].mean()))
    return {
        "observations": int(len(y)),
        "positiveRatePct": round(float(y.mean() * 100), 4),
        "rocAuc": round(float(roc_auc_score(y, p)), 6) if len(set(y)) == 2 else None,
        "averagePrecision": round(float(average_precision_score(y, p)), 6) if len(set(y)) == 2 else None,
        "brierScore": round(float(brier_score_loss(y, p)), 6),
        "logLoss": round(float(log_loss(y, p, labels=[0, 1])), 6),
        "balancedAccuracyAt50Pct": round(float(balanced_accuracy_score(y, predicted)), 6),
        "expectedCalibrationError10Bins": round(float(ece), 6),
    }


def block_bootstrap_intervals(y_true, probabilities, dates, seed, iterations=300):
    """Circular moving-block bootstrap over dates, preserving short-range dependence."""
    import numpy as np
    y = np.asarray(y_true, dtype=int)
    p = np.asarray(probabilities, dtype=float)
    unique_dates = sorted(set(dates))
    if len(unique_dates) < 8:
        return {"status": "not_available", "reason": "Fewer than eight distinct holdout dates."}
    rng = np.random.default_rng(seed)
    date_to_indices = {}
    for i, date in enumerate(dates):
        date_to_indices.setdefault(date, []).append(i)
    block = max(2, int(math.sqrt(len(unique_dates))))
    samples = {"rocAuc": [], "brierScore": [], "logLoss": []}
    for _ in range(iterations):
        chosen = []
        while len(chosen) < len(unique_dates):
            start = int(rng.integers(0, len(unique_dates)))
            for offset in range(block):
                chosen.append(unique_dates[(start + offset) % len(unique_dates)])
                if len(chosen) >= len(unique_dates):
                    break
        idx = [j for date in chosen for j in date_to_indices[date]]
        by, bp = y[idx], p[idx]
        if len(set(by)) < 2:
            continue
        from sklearn.metrics import roc_auc_score, brier_score_loss, log_loss
        samples["rocAuc"].append(float(roc_auc_score(by, bp)))
        samples["brierScore"].append(float(brier_score_loss(by, bp)))
        samples["logLoss"].append(float(log_loss(by, np.clip(bp, 1e-7, 1 - 1e-7), labels=[0, 1])))
    result = {}
    for key, values in samples.items():
        if len(values) < 50:
            result[key] = None
        else:
            result[key] = {
                "lower95": round(float(np.quantile(values, 0.025)), 6),
                "upper95": round(float(np.quantile(values, 0.975)), 6),
                "validBootstrapSamples": len(values),
            }
    return {"method": "300-iteration circular moving-block bootstrap clustered by observation date", "blockLengthDates": block, "intervals": result}


def run(payload):
    import numpy as np
    import sklearn
    import pandas
    import xgboost
    import catboost

    training, prediction, cutoff, seed, feature_names, feature_types = validate(payload)
    ordered = sorted(training, key=lambda r: (parse_time(r["asOf"]), r["symbol"].upper()))
    unique_dates = sorted({parse_time(r["asOf"]) for r in ordered})
    if len(unique_dates) < 20:
        raise ValueError("At least 20 distinct training dates are required for a meaningful temporal holdout.")
    split_index = max(1, min(len(unique_dates) - 1, int(len(unique_dates) * 0.8)))
    holdout_start = unique_dates[split_index]
    fit_rows = [r for r in ordered if parse_time(r["asOf"]) < holdout_start
                and parse_time(r["labelAvailableAt"]) < holdout_start]
    holdout_rows = [r for r in ordered if parse_time(r["asOf"]) >= holdout_start]
    if len(fit_rows) < 60 or len(holdout_rows) < 20:
        raise ValueError("Insufficient purged chronological holdout observations; provide more history.")
    fit_counts = Counter(r["target"] for r in fit_rows)
    holdout_counts = Counter(r["target"] for r in holdout_rows)
    if min(fit_counts.get(0, 0), fit_counts.get(1, 0)) < 20:
        raise ValueError("Purged training sample requires at least 20 examples of each class.")
    if min(holdout_counts.get(0, 0), holdout_counts.get(1, 0)) < 5:
        raise ValueError("Chronological holdout requires at least five examples of each class.")

    categorical = [name for name, kind in feature_types.items() if kind == "categorical"]
    folds = build_purged_temporal_folds(fit_rows, n_splits=3)
    oof_predictions = {name: [] for name in MODEL_ORDER}
    oof_labels = []
    fold_diagnostics = []
    for fold_index, fold in enumerate(folds):
        fold_predictions = fit_and_predict(fold["fit"], fold["valid"], feature_names, categorical, seed + fold_index)
        labels = [r["target"] for r in fold["valid"]]
        oof_labels.extend(labels)
        for name in MODEL_ORDER:
            oof_predictions[name].extend(fold_predictions[name])
        fold_diagnostics.append({
            "fold": fold_index + 1,
            "validationStart": fold["validationStart"].isoformat(),
            "trainingObservations": len(fold["fit"]),
            "validationObservations": len(fold["valid"]),
            "trainingLabelAvailabilityPurged": True,
        })
    calibrators = fit_calibrators(oof_predictions, oof_labels)

    holdout_raw = fit_and_predict(fit_rows, holdout_rows, feature_names, categorical, seed + 100)
    holdout_labels = [r["target"] for r in holdout_rows]
    holdout_dates = [parse_time(r["asOf"]).date().isoformat() for r in holdout_rows]
    evaluation = {}
    oof_evaluation = {name: metrics(oof_labels, oof_predictions[name]) for name in MODEL_ORDER}
    for name in MODEL_ORDER:
        calibrated = calibrate(calibrators[name], holdout_raw[name])
        evaluation[name] = {
            "raw": metrics(holdout_labels, holdout_raw[name]),
            "calibrated": metrics(holdout_labels, calibrated),
            "calibratedConfidenceIntervals": block_bootstrap_intervals(
                holdout_labels, calibrated, holdout_dates, seed + 1000 + MODEL_ORDER.index(name),
                iterations=60 if os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1" else 300,
            ),
            "calibration": {
                "method": "logistic sigmoid fitted only on purged expanding-window out-of-fold predictions",
                "intercept": round(float(calibrators[name].intercept_[0]), 6),
                "slope": round(float(calibrators[name].coef_[0][0]), 6),
            },
        }

    final_counts = Counter(r["target"] for r in training)
    if min(final_counts.get(0, 0), final_counts.get(1, 0)) < 20:
        raise ValueError("Final training sample requires at least 20 examples of each class.")
    final_raw = fit_and_predict(training, prediction, feature_names, categorical, seed + 200)
    results = []
    for i, row in enumerate(prediction):
        models = {}
        for name in MODEL_ORDER:
            models[name] = {
                "rawProbability": round(final_raw[name][i], 6),
                "calibratedProbability": round(calibrate(calibrators[name], [final_raw[name][i]])[0], 6),
                "role": MODEL_ROLES[name],
            }
        results.append({"symbol": row["symbol"].upper(), "asOf": row["asOf"], "models": models})

    fingerprint_payload = json.dumps(training, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    prediction_fingerprint_payload = json.dumps(prediction, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    fingerprint = hashlib.sha256(fingerprint_payload).hexdigest()
    prediction_fingerprint = hashlib.sha256(prediction_fingerprint_payload).hexdigest()
    fast_mode = os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1"
    return {
        "modelVersion": "tree-ensembles-2.0.0",
        "modelConfiguration": {
            "random_forest": {"nEstimators": 40 if fast_mode else 600, "maxFeatures": "sqrt", "minSamplesLeaf": 5, "maxDepth": 12, "bootstrap": True, "maxSamples": 0.85, "classWeight": "balanced_subsample"},
            "xgboost": {"nEstimators": 50 if fast_mode else 450, "maxDepth": 3, "learningRate": 0.025, "subsample": 0.8, "columnSubsample": 0.75, "minChildWeight": 10, "l1": 0.5, "l2": 10.0, "gamma": 0.1, "maxDeltaStep": 1},
            "catboost": {"iterations": 60 if fast_mode else 600, "depth": 5, "learningRate": 0.025, "l2LeafRegularization": 8.0, "boostingType": "Ordered", "classWeights": "Balanced", "nativeCategoricalFeatures": True},
            "categoricalPreprocessing": {"randomForestAndXGBoost": "one-hot with min_frequency=5 and unknown-category ignore", "catboost": "native categorical features"},
            "calibration": "logistic sigmoid trained on purged expanding-window out-of-fold predictions",
            "randomSeed": seed,
            "seedSchedule": {"oofFoldOffset": "fold index", "holdoutOffset": 100, "finalFitOffset": 200, "bootstrapOffset": "1000 + model index"},
            "testFastMode": fast_mode,
        },
        "models": list(MODEL_ORDER),
        "modelRoles": MODEL_ROLES,
        "evaluation": {
            "method": "chronological 80/20 date holdout; expanding purged temporal OOF calibration; holdout untouched by calibration",
            "trainingCutoff": cutoff.isoformat(),
            "holdoutStart": holdout_start.isoformat(),
            "trainingObservations": len(fit_rows),
            "holdoutObservations": len(holdout_rows),
            "calibrationObservations": len(oof_labels),
            "temporalCalibrationFolds": fold_diagnostics,
            "outOfFoldCalibrationMetrics": oof_evaluation,
            "metrics": evaluation,
        },
        "predictions": results,
        "dataLineage": {
            "trainingRowsSha256": fingerprint,
            "predictionRowsSha256": prediction_fingerprint,
            "trainingRows": len(training),
            "predictionRows": len(prediction),
            "distinctTrainingDates": len(unique_dates),
            "featureColumns": feature_names,
            "categoricalColumns": categorical,
            "numericColumns": [name for name in feature_names if name not in categorical],
            "trainingCutoff": cutoff.isoformat(),
        },
        "runtimeVersions": {
            "numpy": np.__version__,
            "pandas": pandas.__version__,
            "scikitLearn": sklearn.__version__,
            "xgboost": xgboost.__version__,
            "catboost": catboost.__version__,
        },
        "warnings": [
            "Calibrated outputs estimate the caller-defined binary label, not a probability of profit unless that label explicitly represents profit.",
            "The final chronological holdout is evaluated after calibration fitted only on earlier purged OOF predictions.",
            "Confidence intervals use date-clustered moving blocks; they do not remove selection bias from repeated experimentation.",
            "The caller must ensure point-in-time universe membership, delisted securities, corporate actions, feature provenance and label horizon correctness.",
            "No model is universally superior. Compare calibrated and raw metrics, uncertainty intervals, stability, and independent walk-forward results.",
            "This endpoint performs research inference only; it does not place orders, size positions or generate personalized investment recommendations.",
        ],
    }


if __name__ == "__main__":
    try:
        request = json.load(sys.stdin)
        print(json.dumps(run(request), allow_nan=False, separators=(",", ":")))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}))
        sys.exit(1)
