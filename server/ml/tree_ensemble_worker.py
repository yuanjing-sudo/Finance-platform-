#!/usr/bin/env python3
"""Optional, isolated tree-ensemble research worker.

Inputs are point-in-time feature rows and forward binary labels. No order execution,
portfolio sizing, or trade recommendations are produced by this module.
"""
from __future__ import annotations

import json
import math
import sys
from datetime import datetime, timezone

ROLE = {
    "random_forest": "Robust nonlinear baseline and interaction detector; bagging reduces variance.",
    "xgboost": "Regularized gradient boosting for high-signal tabular numeric features and ranking.",
    "catboost": "Native categorical-feature boosting for sector, industry, event and business descriptors.",
}


def parse_time(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("All model timestamps must include a timezone offset.")
    return parsed.astimezone(timezone.utc)


def validate(payload):
    if not isinstance(payload, dict):
        raise ValueError("Request must be a JSON object.")
    training = payload.get("training")
    prediction = payload.get("prediction")
    if not isinstance(training, list) or not isinstance(prediction, list):
        raise ValueError("training and prediction must be arrays.")
    if len(training) < 100 or len(training) > 20000:
        raise ValueError("Provide 100–20,000 labelled training observations.")
    if len(prediction) < 1 or len(prediction) > 1000:
        raise ValueError("Provide 1–1,000 prediction observations.")
    cutoff = parse_time(payload["trainingCutoff"])
    seed = int(payload.get("seed", 20261226))
    if seed < 0 or seed > 2147483647:
        raise ValueError("seed must be between 0 and 2,147,483,647.")
    seen = set()
    feature_names = None
    for row in training:
        key = (str(row.get("symbol", "")).upper(), row.get("asOf"))
        if not key[0] or key in seen:
            raise ValueError("Training rows require unique symbol/asOf pairs.")
        seen.add(key)
        asof = parse_time(row["asOf"])
        available = parse_time(row["featureAvailableAt"])
        label_available = parse_time(row["labelAvailableAt"])
        if asof > cutoff:
            raise ValueError("Look-ahead rejected: training observation is after trainingCutoff.")
        if available > asof:
            raise ValueError("Look-ahead rejected: a feature became available after its observation timestamp.")
        if label_available <= asof:
            raise ValueError("Forward labels must become available after their feature observation timestamp.")
        if label_available > cutoff:
            raise ValueError("Training label is not yet available at trainingCutoff.")
        if row.get("target") not in (0, 1):
            raise ValueError("Training target must be binary 0 or 1.")
        features = row.get("features")
        if not isinstance(features, dict) or not features:
            raise ValueError("Each row requires a non-empty features object.")
        names = tuple(sorted(features))
        if feature_names is None:
            feature_names = names
        elif names != feature_names:
            raise ValueError("All rows must use the exact same feature columns.")
        for value in features.values():
            if value is not None and not isinstance(value, (int, float, str)):
                raise ValueError("Features may only be numeric, categorical strings or null.")
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError("Non-finite feature value rejected.")
    if not feature_names:
        raise ValueError("No model features supplied.")
    for name in feature_names:
        non_null = [r["features"].get(name) for r in training]
        if not any(value is not None for value in non_null):
            raise ValueError("Feature column is entirely missing: " + name)
        if any(isinstance(value, str) for value in non_null):
            cardinality = len({str(value) for value in non_null if value is not None})
            if cardinality > 500:
                raise ValueError("Categorical feature exceeds 500 distinct values: " + name)
    for row in prediction:
        asof = parse_time(row["asOf"])
        key = (str(row.get("symbol", "")).upper(), row.get("asOf"))
        if not key[0] or key in seen:
            raise ValueError("Prediction rows must be unique and cannot overlap training symbol/asOf rows.")
        if parse_time(row["featureAvailableAt"]) > asof or asof < cutoff:
            raise ValueError("Prediction timestamp must be at or after trainingCutoff and its features must be available by asOf.")
        if tuple(sorted(row.get("features", {}))) != feature_names:
            raise ValueError("Prediction feature columns must exactly match training columns.")
        for value in row["features"].values():
            if value is not None and not isinstance(value, (int, float, str)):
                raise ValueError("Prediction features may only be numeric, categorical strings or null.")
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError("Non-finite prediction feature rejected.")
    if len({(str(r["symbol"]).upper(), r["asOf"]) for r in prediction}) != len(prediction):
        raise ValueError("Prediction rows require unique symbol/asOf pairs.")
    return training, prediction, cutoff, seed, list(feature_names)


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


def metrics(y_true, probabilities):
    import numpy as np
    from sklearn.metrics import (roc_auc_score, average_precision_score, brier_score_loss,
                                 log_loss, balanced_accuracy_score)
    p = np.clip(np.asarray(probabilities, dtype=float), 1e-7, 1 - 1e-7)
    y = np.asarray(y_true, dtype=int)
    predicted = (p >= 0.5).astype(int)
    return {
        "observations": int(len(y)),
        "positiveRatePct": round(float(y.mean() * 100), 4),
        "rocAuc": round(float(roc_auc_score(y, p)), 6) if len(set(y)) == 2 else None,
        "averagePrecision": round(float(average_precision_score(y, p)), 6) if len(set(y)) == 2 else None,
        "brierScore": round(float(brier_score_loss(y, p)), 6),
        "logLoss": round(float(log_loss(y, p, labels=[0, 1])), 6),
        "balancedAccuracyAt50Pct": round(float(balanced_accuracy_score(y, predicted)), 6),
    }


def fit_and_predict(train_rows, test_rows, feature_names, categorical_names, seed):
    import numpy as np
    import pandas as pd
    from sklearn.compose import ColumnTransformer
    from sklearn.impute import SimpleImputer
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import OneHotEncoder
    from sklearn.ensemble import RandomForestClassifier
    from xgboost import XGBClassifier
    from catboost import CatBoostClassifier

    numeric = [name for name in feature_names if name not in categorical_names]
    categorical = [name for name in feature_names if name in categorical_names]
    x_train = prepare_frame(train_rows, feature_names, categorical_names)
    x_test = prepare_frame(test_rows, feature_names, categorical_names)
    y_train = np.asarray([r["target"] for r in train_rows], dtype=int)

    transformers = []
    if numeric:
        transformers.append(("numeric", SimpleImputer(strategy="median", add_indicator=True), numeric))
    if categorical:
        cat_pipe = Pipeline([("imputer", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
                             ("onehot", OneHotEncoder(handle_unknown="ignore"))])
        transformers.append(("categorical", cat_pipe, categorical))
    preprocess = ColumnTransformer(transformers, remainder="drop")
    rf = Pipeline([
        ("preprocess", preprocess),
        ("model", RandomForestClassifier(
            n_estimators=500, max_features="sqrt", min_samples_leaf=4,
            max_depth=None, class_weight="balanced_subsample", bootstrap=True,
            n_jobs=2, random_state=seed,
        )),
    ])
    xgb = Pipeline([
        ("preprocess", preprocess),
        ("model", XGBClassifier(
            n_estimators=350, max_depth=3, learning_rate=0.025,
            subsample=0.8, colsample_bytree=0.8, min_child_weight=8,
            reg_alpha=0.25, reg_lambda=8.0, gamma=0.05,
            objective="binary:logistic", eval_metric="logloss",
            tree_method="hist", n_jobs=2, random_state=seed,
            scale_pos_weight=max(1.0, float((y_train == 0).sum()) / max(1, int((y_train == 1).sum()))),
        )),
    ])
    # CatBoost receives categorical columns natively; no one-hot expansion or target leakage.
    cat_train = x_train.copy()
    cat_test = x_test.copy()
    for name in categorical:
        cat_train[name] = cat_train[name].astype(str)
        cat_test[name] = cat_test[name].astype(str)
    cat = CatBoostClassifier(
        iterations=400, depth=5, learning_rate=0.025, loss_function="Logloss",
        eval_metric="AUC", l2_leaf_reg=7.0, random_seed=seed, boosting_type="Ordered",
        verbose=False, allow_writing_files=False, auto_class_weights="Balanced",
        thread_count=2, random_strength=0.8,
    )
    models = {"random_forest": rf, "xgboost": xgb, "catboost": cat}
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


def run(payload):
    from collections import Counter
    training, prediction, cutoff, seed, feature_names = validate(payload)
    # Stable time split. Training labels that were not known before the holdout start
    # are purged; this prevents forward-label overlap from contaminating validation.
    ordered = sorted(training, key=lambda r: (parse_time(r["asOf"]), r["symbol"]))
    unique_dates = sorted({parse_time(r["asOf"]) for r in ordered})
    split_index = max(1, min(len(unique_dates) - 1, int(len(unique_dates) * 0.8)))
    holdout_start = unique_dates[split_index]
    fit_rows = [r for r in ordered if parse_time(r["asOf"]) < holdout_start
                and parse_time(r["labelAvailableAt"]) < holdout_start]
    holdout_rows = [r for r in ordered if parse_time(r["asOf"]) >= holdout_start]
    if len(fit_rows) < 60 or len(holdout_rows) < 20:
        raise ValueError("Insufficient purged chronological holdout observations; provide more history.")
    counts = Counter(r["target"] for r in fit_rows)
    if min(counts.get(0, 0), counts.get(1, 0)) < 20:
        raise ValueError("Purged training sample requires at least 20 examples of each class.")
    holdout_counts = Counter(r["target"] for r in holdout_rows)
    if min(holdout_counts.get(0, 0), holdout_counts.get(1, 0)) < 5:
        raise ValueError("Chronological holdout requires at least five examples of each class.")
    categorical = [name for name in feature_names
                   if any(isinstance(r["features"].get(name), str) for r in training)]
    holdout_predictions = fit_and_predict(fit_rows, holdout_rows, feature_names, categorical, seed)
    holdout_labels = [r["target"] for r in holdout_rows]
    evaluation = {name: metrics(holdout_labels, probabilities)
                  for name, probabilities in holdout_predictions.items()}
    final_counts = Counter(r["target"] for r in training)
    if min(final_counts.get(0, 0), final_counts.get(1, 0)) < 20:
        raise ValueError("Final training sample requires at least 20 examples of each class.")
    final_predictions = fit_and_predict(training, prediction, feature_names, categorical, seed)
    results = []
    for i, row in enumerate(prediction):
        models = {}
        for name in ("random_forest", "xgboost", "catboost"):
            models[name] = {
                "probability": round(final_predictions[name][i], 6),
                "role": ROLE[name],
            }
        results.append({"symbol": row["symbol"].upper(), "asOf": row["asOf"], "models": models})
    return {
        "models": ["random_forest", "xgboost", "catboost"],
        "evaluation": {
            "method": "chronological 80/20 date holdout with label-availability purge",
            "holdoutStart": holdout_start.isoformat(),
            "trainingObservations": len(fit_rows),
            "holdoutObservations": len(holdout_rows),
            "metrics": evaluation,
        },
        "predictions": results,
        "modelRoles": ROLE,
        "featureColumns": feature_names,
        "categoricalColumns": categorical,
        "warnings": [
            "Probabilities are model outputs, not calibrated probabilities of a profitable trade or price increase.",
            "Chronological holdout performance is historical diagnostics; repeated model experimentation still creates multiple-testing bias.",
            "The label definition, forward horizon and feature construction are caller-controlled and must be documented and point-in-time.",
            "Training rows are not automatically purged across overlapping label horizons unless labelAvailableAt correctly reflects each label's end time.",
            "No model is universally superior; compare stability, calibration, class balance, data coverage and regime performance.",
            "No orders, position sizing, or personalized investment recommendations are generated.",
        ],
    }


if __name__ == "__main__":
    try:
        request = json.load(sys.stdin)
        print(json.dumps(run(request), allow_nan=False, separators=(",", ":")))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}))
        sys.exit(1)
