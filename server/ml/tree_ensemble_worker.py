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
from pathlib import Path as FilePath

MODEL_ROLES = {
    "random_forest": {"bestFor": "Bagged nonlinear baseline with robust interaction discovery.", "advantage": "Bootstrap aggregation reduces variance and exposes stable nonlinear structure.", "watchout": "Cannot extrapolate smoothly and can be insensitive to sparse effects."},
    "extra_trees": {"bestFor": "High-variance tabular data and randomized tree-diversity benchmarking.", "advantage": "Stronger split randomization can reduce correlation with other tree ensembles.", "watchout": "Can underfit weak signals; calibration is still required."},
    "xgboost": {"bestFor": "Regularized gradient boosting for nonlinear numeric interactions.", "advantage": "Shrinkage, row/column subsampling and regularization control complexity.", "watchout": "Sensitive to tuning, regime drift and repeated research."},
    "catboost": {"bestFor": "Mixed numeric and categorical company or event features.", "advantage": "Ordered boosting and native categorical handling avoid one-hot leakage patterns.", "watchout": "Category definitions and rare-category coverage must be point-in-time."},
    "lightgbm": {"bestFor": "Efficient gradient boosting on larger tabular datasets.", "advantage": "Histogram-based learning and leaf-wise growth capture nonlinear structure efficiently.", "watchout": "Leaf-wise growth can overfit small datasets without leaf and regularization constraints."},
    "hist_gradient_boosting": {"bestFor": "Robust histogram boosting with nonlinear numeric effects.", "advantage": "Regularized histogram splits and native missing-value handling.", "watchout": "Requires bounded feature complexity and sufficient observations."},
    "gradient_boosting": {"bestFor": "Conservative stage-wise boosting baseline.", "advantage": "Shallow trees and shrinkage provide a useful lower-complexity nonlinear comparator.", "watchout": "Sequential fitting can be slow and sensitive to noisy labels."},
    "adaboost": {"bestFor": "Testing whether reweighted weak learners capture persistent structure.", "advantage": "Provides a distinct boosting hypothesis from gradient-boosted trees.", "watchout": "Can overweight mislabeled or outlier observations."},
    "logistic_ridge": {"bestFor": "Stable linear probability baseline with correlated features.", "advantage": "L2 regularization shrinks unstable coefficients and supports probability estimation.", "watchout": "Cannot represent complex nonlinear interactions without engineered features."},
    "logistic_elasticnet": {"bestFor": "Sparse linear signals with correlated predictors.", "advantage": "Combined L1/L2 regularization can reduce redundant feature influence.", "watchout": "Feature scaling and regularization strength materially affect results."},
    "svm_rbf": {"bestFor": "Smooth nonlinear decision boundaries in compact feature spaces.", "advantage": "Kernel similarity captures nonlinear structure without explicit interaction expansion.", "watchout": "Scaling-sensitive and computationally expensive as sample size grows."},
    "svm_linear": {"bestFor": "Margin-based linear decision boundary benchmark.", "advantage": "A distinct maximum-margin comparator to logistic probability models.", "watchout": "Needs probability calibration and cannot model nonlinear boundaries."},
    "knn": {"bestFor": "Local-neighbour structure and nonlinear similarity checks.", "advantage": "Non-parametric benchmark can expose local clusters missed by global models.", "watchout": "Distance concentration and regime shifts can make neighbours uninformative."},
    "mlp": {"bestFor": "Nonlinear interactions across scaled numeric and encoded categorical inputs.", "advantage": "Learns distributed nonlinear representations beyond tree partitions.", "watchout": "Requires careful regularization, scaling and stable sample sizes."},
    "gaussian_nb": {"bestFor": "Fast probabilistic baseline under a simple conditional-independence assumption.", "advantage": "Low-variance, computationally cheap probability benchmark.", "watchout": "Its conditional-independence and Gaussian assumptions are often unrealistic."},
    "ebm": {"bestFor": "Interpretable additive effects with selected pairwise interactions.", "advantage": "Produces inspectable feature-shape explanations alongside nonlinear learning.", "watchout": "Interpretability does not guarantee causality or predictive skill."},
}
MODEL_ORDER = tuple(MODEL_ROLES.keys())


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
    permanent_id = row.get("permanentId")
    if not isinstance(symbol, str) or not symbol.strip() or len(symbol.strip()) > 20:
        raise ValueError("Every observation requires a non-empty symbol of at most 20 characters.")
    if permanent_id is not None and (not isinstance(permanent_id, str) or not permanent_id.strip() or len(permanent_id) > 120):
        raise ValueError("permanentId must be a non-empty string of at most 120 characters.")
    return ((permanent_id.strip() if permanent_id else symbol.strip().upper()), parse_time(row.get("asOf")).isoformat())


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
        if "realizedExcessReturn" in row:
            value = row.get("realizedExcessReturn")
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
                raise ValueError("realizedExcessReturn must be finite when supplied.")
            if int(row["target"]) != int(float(value) > 0):
                raise ValueError("Binary target must match the sign of realizedExcessReturn.")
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

    return_presence = ["realizedExcessReturn" in row for row in training]
    if any(return_presence) and not all(return_presence):
        raise ValueError("Continuous excess-return labels must be present for every training row or none.")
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
        if "target" in row or "labelAvailableAt" in row or "realizedExcessReturn" in row:
            raise ValueError("Prediction rows must not contain target labels, realized returns or label-availability timestamps.")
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
    # Group by UTC calendar date, not exact ingestion timestamp: all securities
    # observed in one session must stay together in the same fold.
    dates = sorted({parse_time(row["asOf"]).date() for row in rows})
    if len(dates) < 12:
        raise ValueError("At least 12 distinct UTC observation dates are required for temporal calibration folds.")
    first_validation = max(2, int(len(dates) * minimum_train_fraction))
    remaining = len(dates) - first_validation
    if remaining < n_splits:
        raise ValueError("Insufficient dates for the requested temporal calibration folds.")
    boundaries = [first_validation + (remaining * i) // n_splits for i in range(n_splits + 1)]
    folds = []
    for i in range(n_splits):
        start_day = dates[boundaries[i]]
        start = datetime.combine(start_day, datetime.min.time(), tzinfo=timezone.utc)
        next_day = dates[boundaries[i + 1]] if i + 1 < n_splits else None
        next_start = datetime.combine(next_day, datetime.min.time(), tzinfo=timezone.utc) if next_day else None
        fit = [r for r in rows if parse_time(r["asOf"]).date() < start_day and parse_time(r["labelAvailableAt"]) < start]
        valid = [r for r in rows if parse_time(r["asOf"]).date() >= start_day and (next_day is None or parse_time(r["asOf"]).date() < next_day)]
        if len(fit) < 20 or len(valid) < 5:
            continue
        counts = Counter(r["target"] for r in fit)
        if min(counts.get(0, 0), counts.get(1, 0)) < 8:
            continue
        if len({r["target"] for r in valid}) < 2:
            continue
        folds.append({"fit": fit, "valid": valid, "validationStart": start})
    if len(folds) < 3:
        raise ValueError("At least three purged chronological calibration folds with both classes are required; provide more history.")
    return folds


def prepare_frame(rows, feature_names, categorical_names, time_origin_days=None, time_scale_days=1.0):
    """Build a feature frame and a fold-local, shared-scale temporal coordinate.

    The temporal coordinate is used only by the KNN specialist. Its origin and
    scale are supplied from the fitting partition so validation/prediction rows
    cannot change the reference distribution or leak future-window statistics.
    """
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
        if time_origin_days is not None:
            observed_days = parse_time(row["asOf"]).timestamp() / 86400.0
            values["__time_index"] = (observed_days - time_origin_days) / max(float(time_scale_days), 1.0)
        data.append(values)
    columns = list(feature_names) + (["__time_index"] if time_origin_days is not None else [])
    return pd.DataFrame(data, columns=columns)


def _make_models(feature_names, categorical_names, y_train, seed, parameter_overrides=None, selected_models=None):
    """Construct each specialist independently with fold-local preprocessing."""
    from sklearn import __version__ as sklearn_version
    from sklearn.compose import ColumnTransformer
    from sklearn.ensemble import (
        AdaBoostClassifier, ExtraTreesClassifier, GradientBoostingClassifier,
        HistGradientBoostingClassifier, RandomForestClassifier,
    )
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import LogisticRegression
    from sklearn.naive_bayes import GaussianNB
    from sklearn.neighbors import KNeighborsClassifier
    from sklearn.neural_network import MLPClassifier
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import OneHotEncoder, StandardScaler
    from sklearn.svm import SVC
    from sklearn.base import clone

    initial_failures = {}

    def optional_class(module_name, class_name, model_name):
        try:
            module = __import__(module_name, fromlist=[class_name])
            return getattr(module, class_name)
        except Exception as exc:
            initial_failures[model_name] = {
                "status": "INITIALIZATION_FAILED",
                "errorType": type(exc).__name__,
                "message": str(exc)[:500],
            }
            return None

    XGBClassifier = optional_class("xgboost", "XGBClassifier", "xgboost")
    CatBoostClassifier = optional_class("catboost", "CatBoostClassifier", "catboost")
    LGBMClassifier = optional_class("lightgbm", "LGBMClassifier", "lightgbm")
    ExplainableBoostingClassifier = optional_class(
        "interpret.glassbox", "ExplainableBoostingClassifier", "ebm"
    )

    version_parts = tuple(int(part) for part in sklearn_version.split(".")[:2])
    elasticnet_kwargs = {
        "C": 0.12, "l1_ratio": 0.15, "solver": "saga",
        "class_weight": "balanced", "max_iter": 2000, "random_state": seed,
    }
    if version_parts < (1, 8):
        elasticnet_kwargs["penalty"] = "elasticnet"

    numeric = [name for name in feature_names if name not in categorical_names]
    categorical = [name for name in feature_names if name in categorical_names]
    fast_mode = os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1"
    tree_transformers, scaled_transformers, dense_transformers, ebm_transformers = [], [], [], []
    if numeric:
        tree_transformers.append(("numeric", SimpleImputer(
            strategy="median", add_indicator=True, keep_empty_features=True), numeric))
        scaled_transformers.append(("numeric", Pipeline([
            ("imputer", SimpleImputer(strategy="median", add_indicator=True, keep_empty_features=True)),
            ("scale", StandardScaler()),
        ]), numeric))
        dense_transformers.append(("numeric", SimpleImputer(
            strategy="median", add_indicator=True, keep_empty_features=True), numeric))
        ebm_transformers.append(("numeric", SimpleImputer(
            strategy="median", add_indicator=True, keep_empty_features=True), numeric))
    if categorical:
        # EBM receives nominal levels directly rather than arbitrary one-hot columns.
        ebm_transformers.append(("categorical", SimpleImputer(
            strategy="constant", fill_value="__MISSING__"), categorical))
        category_pipe = Pipeline([
            ("imputer", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
            ("onehot", OneHotEncoder(handle_unknown="ignore", min_frequency=5, max_categories=100)),
        ])
        dense_category_pipe = Pipeline([
            ("imputer", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
            ("onehot", OneHotEncoder(handle_unknown="ignore", min_frequency=5,
                                     max_categories=100, sparse_output=False)),
        ])
        tree_transformers.append(("categorical", clone(category_pipe), categorical))
        scaled_transformers.append(("categorical", clone(dense_category_pipe), categorical))
        dense_transformers.append(("categorical", clone(dense_category_pipe), categorical))
    tree_preprocessor = ColumnTransformer(tree_transformers, remainder="drop", sparse_threshold=0.3)
    scaled_preprocessor = ColumnTransformer(scaled_transformers, remainder="drop", sparse_threshold=0.0)
    dense_preprocessor = ColumnTransformer(dense_transformers, remainder="drop", sparse_threshold=0.0)
    knn_transformers = [("numeric", Pipeline([
        ("imputer", SimpleImputer(strategy="median", add_indicator=True, keep_empty_features=True)),
        ("scale", StandardScaler()),
    ]), numeric + ["__time_index"])]
    if categorical:
        knn_transformers.append(("categorical", clone(category_pipe), categorical))
    knn_preprocessor = ColumnTransformer(
        knn_transformers, remainder="drop", sparse_threshold=0.0,
        transformer_weights={"categorical": 2.0} if categorical else None,
    )
    ebm_preprocessor = ColumnTransformer(
        ebm_transformers, remainder="drop", sparse_threshold=0.0,
        verbose_feature_names_out=False,
    ).set_output(transform="pandas")

    def pipe(preprocessor, estimator):
        return Pipeline([("preprocess", clone(preprocessor)), ("model", estimator)])

    n_large = 35 if fast_mode else 500
    n_medium = 25 if fast_mode else 250
    positive = max(1, int((y_train == 1).sum()))
    negative = max(1, int((y_train == 0).sum()))
    imbalance = max(1.0, float(negative) / positive)

    factories = {
        "random_forest": lambda: pipe(tree_preprocessor, RandomForestClassifier(
            n_estimators=n_large, max_features="sqrt", min_samples_leaf=5, max_depth=12,
            max_samples=0.85, class_weight="balanced_subsample", bootstrap=True,
            n_jobs=2, random_state=seed)),
        "extra_trees": lambda: pipe(tree_preprocessor, ExtraTreesClassifier(
            n_estimators=n_large, max_features=0.8, min_samples_leaf=8, max_depth=10,
            class_weight="balanced", n_jobs=2, random_state=seed)),
        "xgboost": lambda: pipe(tree_preprocessor, XGBClassifier(
            n_estimators=n_medium, max_depth=3, learning_rate=0.025, subsample=0.8,
            colsample_bytree=0.75, min_child_weight=10, reg_alpha=0.5, reg_lambda=10.0,
            gamma=0.1, max_delta_step=1, objective="binary:logistic", eval_metric="logloss",
            tree_method="hist", n_jobs=2, random_state=seed, scale_pos_weight=imbalance)),
        "catboost": lambda: CatBoostClassifier(
            iterations=n_large, depth=5, learning_rate=0.025, loss_function="Logloss",
            eval_metric="AUC", l2_leaf_reg=8.0, random_seed=seed, boosting_type="Ordered",
            verbose=False, allow_writing_files=False, auto_class_weights="Balanced",
            thread_count=2, random_strength=0.8),
        "lightgbm": lambda: pipe(tree_preprocessor, LGBMClassifier(
            n_estimators=n_medium, learning_rate=0.025, max_depth=4, num_leaves=15,
            min_child_samples=20, subsample=0.8, subsample_freq=1, colsample_bytree=0.75,
            reg_alpha=0.5, reg_lambda=8.0, class_weight="balanced",
            verbosity=-1, random_state=seed, n_jobs=2)),
        "hist_gradient_boosting": lambda: pipe(dense_preprocessor, HistGradientBoostingClassifier(
            max_iter=n_medium, learning_rate=0.04, max_leaf_nodes=15, l2_regularization=8.0,
            min_samples_leaf=15, random_state=seed)),
        "gradient_boosting": lambda: pipe(dense_preprocessor, GradientBoostingClassifier(
            n_estimators=n_medium, learning_rate=0.025, max_depth=2, min_samples_leaf=8,
            subsample=0.8, max_features=0.8, random_state=seed)),
        "adaboost": lambda: pipe(dense_preprocessor, AdaBoostClassifier(
            n_estimators=n_medium, learning_rate=0.03, random_state=seed)),
        "logistic_ridge": lambda: pipe(scaled_preprocessor, LogisticRegression(
            C=0.15, solver="lbfgs", class_weight="balanced", max_iter=1500, random_state=seed)),
        "logistic_elasticnet": lambda: pipe(scaled_preprocessor, LogisticRegression(
            **elasticnet_kwargs)),
        "svm_rbf": lambda: pipe(scaled_preprocessor, SVC(
            C=0.5, kernel="rbf", gamma="scale", probability=False, class_weight="balanced",
            cache_size=512, random_state=seed)),
        "svm_linear": lambda: pipe(scaled_preprocessor, SVC(
            C=0.15, kernel="linear", probability=False, class_weight="balanced",
            cache_size=512, random_state=seed)),
        "knn": lambda: pipe(knn_preprocessor, KNeighborsClassifier(
            n_neighbors=25, weights="distance", p=2, n_jobs=2)),
        "mlp": lambda: pipe(scaled_preprocessor, MLPClassifier(
            hidden_layer_sizes=(32, 16), activation="relu", solver="adam",
            alpha=0.02, batch_size="auto", learning_rate_init=0.001,
            max_iter=200 if fast_mode else 500, tol=1e-3, early_stopping=False,
            shuffle=True, random_state=seed)),
        "gaussian_nb": lambda: pipe(dense_preprocessor, GaussianNB(var_smoothing=1e-8)),
        "ebm": lambda: pipe(ebm_preprocessor, ExplainableBoostingClassifier(
            max_bins=64, max_interaction_bins=16, interactions=5,
            outer_bags=2 if fast_mode else 8, learning_rate=0.01,
            max_rounds=40 if fast_mode else 400, min_samples_leaf=4,
            n_jobs=2, random_state=seed)),
    }

    models = {}
    selected = set(selected_models) if selected_models is not None else set(MODEL_ORDER)
    for name in MODEL_ORDER:
        if name not in selected or name in initial_failures:
            continue
        try:
            models[name] = factories[name]()
            overrides = (parameter_overrides or {}).get(name, {})
            if overrides:
                models[name].set_params(**overrides)
            initial_failures.pop(name, None)
        except Exception as exc:
            initial_failures[name] = {
                "status": "INITIALIZATION_FAILED",
                "errorType": type(exc).__name__,
                "message": str(exc)[:500],
            }
    return models, numeric, categorical, initial_failures

def fit_and_predict(train_rows, test_rows, feature_names, categorical_names, seed, parameter_overrides=None, selected_models=None):
    """Fit specialists independently; one estimator failure must not erase peers."""
    import numpy as np
    from sklearn.utils.class_weight import compute_sample_weight
    # Fit the KNN temporal coordinate on the training partition only and
    # apply that exact reference to test rows. Do not independently normalize
    # validation/test dates, which would erase temporal separation.
    train_days = [parse_time(row["asOf"]).timestamp() / 86400.0 for row in train_rows]
    time_origin_days = min(train_days)
    time_scale_days = max(1.0, max(train_days) - time_origin_days)
    x_train = prepare_frame(train_rows, feature_names, categorical_names,
                            time_origin_days, time_scale_days)
    x_test = prepare_frame(test_rows, feature_names, categorical_names,
                           time_origin_days, time_scale_days)
    y_train = np.asarray([r["target"] for r in train_rows], dtype=int)
    try:
        built = _make_models(feature_names, categorical_names, y_train, seed,
                              parameter_overrides=parameter_overrides, selected_models=selected_models)
    except TypeError as exc:
        if "unexpected keyword argument" not in str(exc):
            raise
        built = _make_models(feature_names, categorical_names, y_train, seed)
    if len(built) == 4:
        models, _, categorical, initial_failures = built
    else:  # Backward-compatible test doubles and external callers.
        models, _, categorical = built
        initial_failures = {}
    # CatBoost gets only caller-declared features and its native categorical
    # columns; the synthetic temporal coordinate is a KNN-only feature.
    cat_train = x_train.loc[:, feature_names].copy()
    cat_test = x_test.loc[:, feature_names].copy()
    for name in categorical:
        cat_train[name] = cat_train[name].astype(str)
        cat_test[name] = cat_test[name].astype(str)
    balanced_weights = compute_sample_weight(class_weight="balanced", y=y_train)
    weighted_fit_models = {"hist_gradient_boosting", "gradient_boosting", "adaboost", "gaussian_nb", "ebm"}
    balanced_resample_models = {"knn", "mlp"}
    predictions, failures = {}, dict(initial_failures)
    for name, model in models.items():
        try:
            if name == "catboost":
                model.fit(cat_train, y_train, cat_features=categorical)
                probabilities = model.predict_proba(cat_test)[:, 1]
            else:
                fit_kwargs = {"model__sample_weight": balanced_weights} if name in weighted_fit_models else {}
                fit_x, fit_y, predict_x = x_train, y_train, x_test
                if name in balanced_resample_models:
                    # Resample only within the current training fold; no validation rows enter this operation.
                    rng = np.random.default_rng(seed + MODEL_ORDER.index(name))
                    class_indices = [np.flatnonzero(y_train == label) for label in (0, 1)]
                    target_count = max(len(indices) for indices in class_indices)
                    sampled = np.concatenate([
                        rng.choice(indices, size=target_count, replace=len(indices) < target_count)
                        for indices in class_indices
                    ])
                    rng.shuffle(sampled)
                    fit_x, fit_y = fit_x.iloc[sampled], y_train[sampled]
                model.fit(fit_x, fit_y, **fit_kwargs)
                if name in ("svm_rbf", "svm_linear"):
                    margins = np.asarray(model.decision_function(predict_x), dtype=float)
                    probabilities = 1.0 / (1.0 + np.exp(-np.clip(margins, -30.0, 30.0)))
                else:
                    probabilities = model.predict_proba(predict_x)[:, 1]
            values = np.asarray(probabilities, dtype=float)
            if not np.isfinite(values).all() or (values < 0).any() or (values > 1).any():
                raise ValueError("Estimator returned non-finite or out-of-range probabilities.")
            predictions[name] = [float(v) for v in values]
        except Exception as exc:
            failures[name] = {
                "status": "FIT_FAILED",
                "errorType": type(exc).__name__,
                "message": str(exc)[:500],
            }
    if not predictions:
        detail = "; ".join(f"{name}: {item['message']}" for name, item in failures.items())
        raise RuntimeError("All specialist estimators failed independently. " + detail[:2000])
    return predictions, failures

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



def feature_distribution_drift(reference_rows, comparison_rows, feature_names, categorical_names, bins=10):
    """Measure point-in-time feature distribution shift using reference-only binning."""
    import numpy as np

    categorical = set(categorical_names)
    epsilon = 1e-6
    output = {}
    for name in feature_names:
        reference = [row.get("features", {}).get(name) for row in reference_rows]
        comparison = [row.get("features", {}).get(name) for row in comparison_rows]
        reference_missing_rate = sum(value is None for value in reference) / max(1, len(reference))
        comparison_missing_rate = sum(value is None for value in comparison) / max(1, len(comparison))

        if name in categorical:
            counts = Counter(str(value) for value in reference if value is not None)
            vocabulary = [value for value, _ in counts.most_common(30)]
            if not vocabulary:
                output[name] = {"status": "NOT_AVAILABLE", "reason": "No reference categories."}
                continue
            def bucket(values):
                return [str(value) if value is not None and str(value) in vocabulary else "__OTHER_OR_MISSING__"
                        for value in values]
            categories = vocabulary + ["__OTHER_OR_MISSING__"]
            ref_values, cmp_values = bucket(reference), bucket(comparison)
            ref_counts = np.asarray([ref_values.count(category) for category in categories], dtype=float)
            cmp_counts = np.asarray([cmp_values.count(category) for category in categories], dtype=float)
            method = "reference-vocabulary categorical PSI; unseen and missing values grouped"
        else:
            ref_values = np.asarray([
                float(value) for value in reference
                if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))
            ], dtype=float)
            cmp_values = np.asarray([
                float(value) for value in comparison
                if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))
            ], dtype=float)
            if ref_values.size < 2 or cmp_values.size < 2:
                output[name] = {
                    "status": "NOT_AVAILABLE", "reason": "Fewer than two finite observations in either window.",
                    "referenceMissingRate": round(reference_missing_rate, 6),
                    "comparisonMissingRate": round(comparison_missing_rate, 6),
                }
                continue
            quantiles = np.quantile(ref_values, np.linspace(0.0, 1.0, max(3, int(bins) + 1)))
            internal_edges = np.unique(quantiles[1:-1])
            edges = np.concatenate(([-np.inf], internal_edges, [np.inf]))
            ref_counts = np.concatenate((
                np.histogram(ref_values, bins=edges)[0].astype(float),
                [float(len(reference) - ref_values.size)],
            ))
            cmp_counts = np.concatenate((
                np.histogram(cmp_values, bins=edges)[0].astype(float),
                [float(len(comparison) - cmp_values.size)],
            ))
            method = "reference-window quantile-binned numeric PSI with explicit missing-value bin"

        expected = (ref_counts + epsilon) / (ref_counts.sum() + epsilon * len(ref_counts))
        actual = (cmp_counts + epsilon) / (cmp_counts.sum() + epsilon * len(cmp_counts))
        psi = float(np.sum((actual - expected) * np.log(actual / expected)))
        output[name] = {
            "status": "MATERIAL_SHIFT" if psi >= 0.25 else "MODERATE_SHIFT" if psi >= 0.10 else "LOW_SHIFT",
            "method": method,
            "populationStabilityIndex": round(psi, 8),
            "referenceObservations": len(reference),
            "comparisonObservations": len(comparison),
            "referenceMissingRate": round(reference_missing_rate, 6),
            "comparisonMissingRate": round(comparison_missing_rate, 6),
            "missingRateDelta": round(comparison_missing_rate - reference_missing_rate, 6),
        }

    available = [item["populationStabilityIndex"] for item in output.values()
                 if item.get("populationStabilityIndex") is not None]
    return {
        "method": "population stability index with reference-only bins and explicit missing/unseen mass",
        "referenceRows": len(reference_rows),
        "comparisonRows": len(comparison_rows),
        "features": output,
        "availableFeatureCount": len(available),
        "materialShiftFeatureCount": sum(item.get("status") == "MATERIAL_SHIFT" for item in output.values()),
        "maximumFeaturePsi": round(max(available), 8) if available else None,
    }


def temporal_slice_metrics(y_true, probabilities, dates, slices=3, minimum_observations=10):
    """Report chronological holdout metrics in contiguous date slices."""
    import numpy as np

    y = np.asarray(y_true, dtype=int)
    p = np.asarray(probabilities, dtype=float)
    if len(y) != len(p) or len(y) != len(dates):
        raise ValueError("Temporal stability inputs must have identical lengths.")
    unique_dates = sorted(set(dates))
    if len(unique_dates) < slices:
        return {"status": "INSUFFICIENT_DATES", "slices": []}
    date_groups = np.array_split(np.asarray(unique_dates, dtype=object), slices)
    results = []
    for index, group in enumerate(date_groups):
        selected_dates = set(group.tolist())
        indices = [i for i, date in enumerate(dates) if date in selected_dates]
        if len(indices) < minimum_observations:
            results.append({"slice": index + 1, "status": "INSUFFICIENT_OBSERVATIONS", "observations": len(indices)})
            continue
        results.append({
            "slice": index + 1, "status": "EVALUATED",
            "startDate": min(selected_dates), "endDate": max(selected_dates),
            "observations": len(indices), "metrics": metrics(y[indices], p[indices]),
        })
    evaluated = [item for item in results if item["status"] == "EVALUATED"]
    return {
        "status": "EVALUATED" if evaluated else "INSUFFICIENT_OBSERVATIONS",
        "method": "contiguous chronological date slices; no random shuffling",
        "sliceCount": len(results),
        "evaluatedSliceCount": len(evaluated),
        "slices": results,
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


def _conditional_return_means(rows):
    """Robust class-conditional realized-return means fitted only on training rows."""
    import numpy as np
    grouped = {
        label: np.asarray([float(row["realizedExcessReturn"]) for row in rows if int(row["target"]) == label], dtype=float)
        for label in (0, 1)
    }
    if any(values.size < 10 for values in grouped.values()):
        raise ValueError("Each binary class requires at least ten continuous-return observations.")
    means = {}
    for label, values in grouped.items():
        lower, upper = np.quantile(values, [0.05, 0.95])
        means[label] = float(np.mean(np.clip(values, lower, upper)))
    return means


def _expected_returns(probabilities, conditional_means):
    import numpy as np
    p = np.asarray(probabilities, dtype=float)
    return p * conditional_means[1] + (1.0 - p) * conditional_means[0]


def _optional_distribution_version(metadata_module, distribution_name):
    try:
        return metadata_module.version(distribution_name)
    except metadata_module.PackageNotFoundError:
        return None



SPECIALIST_CANDIDATES = {
    # Four deliberately diverse, multi-parameter configurations per specialist.
    # Search spaces are bounded to control compute and avoid pathological models.
    "random_forest": [
        {"model__min_samples_leaf": 2, "model__max_depth": 10, "model__max_features": "sqrt"},
        {"model__min_samples_leaf": 5, "model__max_depth": 14, "model__max_features": 0.7},
        {"model__min_samples_leaf": 8, "model__max_depth": 8, "model__max_features": 0.9},
        {"model__min_samples_leaf": 3, "model__max_depth": None, "model__max_features": 0.6},
    ],
    "extra_trees": [
        {"model__min_samples_leaf": 2, "model__max_depth": 8, "model__max_features": 0.6},
        {"model__min_samples_leaf": 5, "model__max_depth": 12, "model__max_features": 0.8},
        {"model__min_samples_leaf": 10, "model__max_depth": None, "model__max_features": 0.7},
        {"model__min_samples_leaf": 4, "model__max_depth": 10, "model__max_features": 1.0},
    ],
    "xgboost": [
        {"model__max_depth": 2, "model__learning_rate": 0.015, "model__min_child_weight": 5, "model__reg_lambda": 5.0},
        {"model__max_depth": 3, "model__learning_rate": 0.03, "model__min_child_weight": 10, "model__reg_lambda": 10.0},
        {"model__max_depth": 4, "model__learning_rate": 0.02, "model__min_child_weight": 15, "model__reg_lambda": 15.0},
        {"model__max_depth": 2, "model__learning_rate": 0.05, "model__min_child_weight": 10, "model__reg_lambda": 8.0},
    ],
    "catboost": [
        {"depth": 4, "learning_rate": 0.015, "l2_leaf_reg": 5.0, "random_strength": 0.5},
        {"depth": 5, "learning_rate": 0.025, "l2_leaf_reg": 8.0, "random_strength": 0.8},
        {"depth": 6, "learning_rate": 0.02, "l2_leaf_reg": 12.0, "random_strength": 1.2},
        {"depth": 4, "learning_rate": 0.04, "l2_leaf_reg": 10.0, "random_strength": 1.5},
    ],
    "lightgbm": [
        {"model__num_leaves": 7, "model__max_depth": 3, "model__min_child_samples": 10, "model__reg_lambda": 4.0},
        {"model__num_leaves": 15, "model__max_depth": 4, "model__min_child_samples": 20, "model__reg_lambda": 8.0},
        {"model__num_leaves": 23, "model__max_depth": 5, "model__min_child_samples": 25, "model__reg_lambda": 12.0},
        {"model__num_leaves": 31, "model__max_depth": 5, "model__min_child_samples": 15, "model__reg_lambda": 6.0},
    ],
    "hist_gradient_boosting": [
        {"model__max_leaf_nodes": 7, "model__learning_rate": 0.025, "model__l2_regularization": 4.0, "model__min_samples_leaf": 10},
        {"model__max_leaf_nodes": 15, "model__learning_rate": 0.04, "model__l2_regularization": 8.0, "model__min_samples_leaf": 15},
        {"model__max_leaf_nodes": 23, "model__learning_rate": 0.025, "model__l2_regularization": 12.0, "model__min_samples_leaf": 20},
        {"model__max_leaf_nodes": 7, "model__learning_rate": 0.06, "model__l2_regularization": 6.0, "model__min_samples_leaf": 8},
    ],
    "gradient_boosting": [
        {"model__max_depth": 1, "model__learning_rate": 0.015, "model__min_samples_leaf": 5, "model__subsample": 0.7},
        {"model__max_depth": 2, "model__learning_rate": 0.025, "model__min_samples_leaf": 8, "model__subsample": 0.8},
        {"model__max_depth": 3, "model__learning_rate": 0.02, "model__min_samples_leaf": 12, "model__subsample": 0.7},
        {"model__max_depth": 2, "model__learning_rate": 0.05, "model__min_samples_leaf": 5, "model__subsample": 0.9},
    ],
    "adaboost": [
        {"model__n_estimators": 75, "model__learning_rate": 0.015},
        {"model__n_estimators": 150, "model__learning_rate": 0.03},
        {"model__n_estimators": 250, "model__learning_rate": 0.06},
        {"model__n_estimators": 100, "model__learning_rate": 0.1},
    ],
    "logistic_ridge": [
        {"model__C": 0.03, "model__tol": 1e-4},
        {"model__C": 0.1, "model__tol": 1e-4},
        {"model__C": 0.3, "model__tol": 1e-5},
        {"model__C": 1.0, "model__tol": 1e-4},
    ],
    "logistic_elasticnet": [
        {"model__C": 0.03, "model__l1_ratio": 0.05},
        {"model__C": 0.1, "model__l1_ratio": 0.15},
        {"model__C": 0.3, "model__l1_ratio": 0.35},
        {"model__C": 0.5, "model__l1_ratio": 0.6},
    ],
    "svm_rbf": [
        {"model__C": 0.1, "model__gamma": "scale"},
        {"model__C": 0.3, "model__gamma": 0.01},
        {"model__C": 0.7, "model__gamma": "scale"},
        {"model__C": 1.0, "model__gamma": 0.03},
    ],
    "svm_linear": [
        {"model__C": 0.03, "model__tol": 1e-3},
        {"model__C": 0.1, "model__tol": 1e-4},
        {"model__C": 0.3, "model__tol": 1e-3},
        {"model__C": 0.7, "model__tol": 1e-4},
    ],
    "knn": [
        {"model__n_neighbors": 11, "model__weights": "distance", "model__p": 1},
        {"model__n_neighbors": 21, "model__weights": "distance", "model__p": 2},
        {"model__n_neighbors": 31, "model__weights": "uniform", "model__p": 2},
        {"model__n_neighbors": 41, "model__weights": "distance", "model__p": 2},
    ],
    "mlp": [
        {"model__alpha": 0.005, "model__hidden_layer_sizes": (16, 8), "model__learning_rate_init": 0.0005},
        {"model__alpha": 0.02, "model__hidden_layer_sizes": (32, 16), "model__learning_rate_init": 0.001},
        {"model__alpha": 0.05, "model__hidden_layer_sizes": (32, 16), "model__learning_rate_init": 0.002},
        {"model__alpha": 0.1, "model__hidden_layer_sizes": (48, 24), "model__learning_rate_init": 0.001},
    ],
    "gaussian_nb": [
        {"model__var_smoothing": 1e-10},
        {"model__var_smoothing": 1e-9},
        {"model__var_smoothing": 1e-8},
        {"model__var_smoothing": 1e-7},
    ],
    "ebm": [
        {"model__max_bins": 32, "model__interactions": 0, "model__learning_rate": 0.01},
        {"model__max_bins": 48, "model__interactions": 3, "model__learning_rate": 0.01},
        {"model__max_bins": 64, "model__interactions": 5, "model__learning_rate": 0.015},
        {"model__max_bins": 96, "model__interactions": 8, "model__learning_rate": 0.01},
    ],
}


def tune_specialist_configs(training_rows, feature_names, categorical_names, seed):
    """Select specialist hyperparameters using robust, purged inner-fold scoring."""
    import numpy as np
    from sklearn.metrics import log_loss, roc_auc_score

    selected, diagnostics = {}, {}
    try:
        folds = build_purged_temporal_folds(training_rows, n_splits=3)
    except ValueError as exc:
        reason = "Insufficient purged temporal history: " + str(exc)
        for model_name in MODEL_ORDER:
            selected[model_name] = {}
            diagnostics[model_name] = {
                "status": "BASELINE_FALLBACK",
                "selectedParameters": {},
                "candidateCount": len(SPECIALIST_CANDIDATES[model_name]),
                "completedCandidateCount": 0,
                "failedCandidates": [],
                "reason": reason,
            }
        return selected, {
            "status": "BASELINE_FALLBACK",
            "method": "registered estimator defaults; insufficient purged inner-fold history",
            "objective": "not_evaluated",
            "outerTestUsed": False,
            "tuningRows": len(training_rows),
            "innerFoldCount": 0,
            "candidateCountPerSpecialist": {
                name: len(values) for name, values in SPECIALIST_CANDIDATES.items()
            },
            "totalCandidateFits": 0,
            "specialists": diagnostics,
        }
    for model_index, model_name in enumerate(MODEL_ORDER):
        candidate_results = []
        for candidate_index, parameters in enumerate(SPECIALIST_CANDIDATES[model_name]):
            fold_scores = []
            failure = None
            for fold_index, fold in enumerate(folds):
                try:
                    predicted, failures = fit_and_predict(
                        fold["fit"], fold["valid"], feature_names, categorical_names,
                        seed + model_index * 100003 + candidate_index * 1009 + fold_index,
                        parameter_overrides={model_name: parameters},
                        selected_models=[model_name],
                    )
                    if model_name not in predicted:
                        raise RuntimeError(failures.get(model_name, {}).get("message", "specialist unavailable"))
                    y = np.asarray([row["target"] for row in fold["valid"]], dtype=int)
                    p = np.asarray(predicted[model_name], dtype=float)
                    if len(y) != len(p) or not np.isfinite(p).all():
                        raise ValueError("Invalid inner-fold prediction vector.")
                    if np.any((p < 0.0) | (p > 1.0)):
                        raise ValueError("Inner-fold probabilities must lie in [0, 1].")
                    clipped = np.clip(p, 1e-7, 1.0 - 1e-7)
                    fold_scores.append({
                        "brier": float(np.mean((clipped - y) ** 2)),
                        "logLoss": float(log_loss(y, clipped, labels=[0, 1])),
                        "auc": float(roc_auc_score(y, clipped)),
                    })
                except Exception as exc:
                    failure = {"errorType": type(exc).__name__, "message": str(exc)[:300]}
                    break
            if failure is None and len(fold_scores) == len(folds):
                briers = [score["brier"] for score in fold_scores]
                log_losses = [score["logLoss"] for score in fold_scores]
                aucs = [score["auc"] for score in fold_scores]
                mean_brier = float(np.mean(briers))
                brier_dispersion = float(np.std(briers))
                mean_log_loss = float(np.mean(log_losses))
                mean_auc = float(np.mean(aucs))
                # Penalize fold instability; log-loss penalizes overconfident errors.
                robust_score = mean_brier + 0.15 * brier_dispersion + 0.02 * mean_log_loss
                candidate_results.append({
                    "parameters": dict(parameters), "status": "COMPLETED",
                    "robustScore": robust_score, "meanBrier": mean_brier,
                    "brierStd": brier_dispersion, "meanLogLoss": mean_log_loss,
                    "meanAuc": mean_auc, "foldScores": fold_scores,
                })
            else:
                candidate_results.append({
                    "parameters": dict(parameters), "status": "FAILED",
                    "failure": failure or {"message": "Candidate did not complete every inner fold."},
                })

        completed = [item for item in candidate_results if item["status"] == "COMPLETED"]
        if not completed:
            selected[model_name] = {}
            diagnostics[model_name] = {
                "status": "BASELINE_FALLBACK", "selectedParameters": {},
                "candidateCount": len(SPECIALIST_CANDIDATES[model_name]),
                "completedCandidateCount": 0, "failedCandidates": candidate_results,
                "reason": "No candidate completed every purged inner fold.",
            }
            continue
        completed.sort(key=lambda item: (
            item["robustScore"], -item["meanAuc"],
            json.dumps(item["parameters"], sort_keys=True, separators=(",", ":")),
        ))
        winner = completed[0]
        selected[model_name] = winner["parameters"]
        diagnostics[model_name] = {
            "status": "TUNED", "selectedParameters": winner["parameters"],
            "selectedRobustScore": round(winner["robustScore"], 8),
            "selectedMeanInnerBrier": round(winner["meanBrier"], 8),
            "selectedBrierStd": round(winner["brierStd"], 8),
            "selectedMeanLogLoss": round(winner["meanLogLoss"], 8),
            "selectedMeanAuc": round(winner["meanAuc"], 8),
            "candidateResults": [
                {
                    "parameters": item["parameters"], "status": item["status"],
                    "robustScore": round(item["robustScore"], 8),
                    "meanBrier": round(item["meanBrier"], 8),
                    "brierStd": round(item["brierStd"], 8),
                    "meanLogLoss": round(item["meanLogLoss"], 8),
                    "meanAuc": round(item["meanAuc"], 8),
                    "foldScores": [
                        {key: round(value, 8) for key, value in score.items()}
                        for score in item["foldScores"]
                    ],
                } for item in completed
            ] + [
                {"parameters": item["parameters"], "status": item["status"], "failure": item["failure"]}
                for item in candidate_results if item["status"] == "FAILED"
            ],
            "candidateCount": len(SPECIALIST_CANDIDATES[model_name]),
            "completedCandidateCount": len(completed), "foldCount": len(folds),
        }
    return selected, {
        "method": "per-specialist multi-parameter search; purged expanding-window folds; robust Brier + fold-dispersion + log-loss objective; AUC tie-break",
        "objective": "mean_brier + 0.15 * std_brier + 0.02 * mean_log_loss",
        "outerTestUsed": False, "tuningRows": len(training_rows),
        "innerFoldCount": len(folds),
        "candidateCountPerSpecialist": {name: len(values) for name, values in SPECIALIST_CANDIDATES.items()},
        "totalCandidateFits": sum(len(values) for values in SPECIALIST_CANDIDATES.values()) * len(folds),
        "specialists": diagnostics,
    }


def fit_nested_oof_calibration(training_rows, feature_names, categorical_names, seed):
    """Generate OOF probabilities with hyperparameters selected only inside each fold's fit window.

    Every outer validation block is untouched by both parameter selection and
    estimator fitting. All securities sharing a UTC session date remain in the
    same outer block, and each outer fit is independently purged by label
    availability before the inner search begins.
    """
    import numpy as np

    folds = build_purged_temporal_folds(training_rows, n_splits=3)
    predictions = {name: [] for name in MODEL_ORDER}
    labels = []
    diagnostics = []
    failures = {name: [] for name in MODEL_ORDER}

    for fold_index, fold in enumerate(folds):
        fit_rows = fold["fit"]
        valid_rows = fold["valid"]
        validation_start = fold["validationStart"]

        try:
            tuned_parameters, tuning_diagnostics = tune_specialist_configs(
                fit_rows, feature_names, categorical_names,
                seed + 1000003 * (fold_index + 1),
            )
        except Exception as exc:
            # Explicitly fall back to estimator defaults if this fold does not
            # have enough matured history for a valid inner search. The outer
            # validation remains untouched; the fallback is visible in output.
            tuned_parameters = {name: {} for name in MODEL_ORDER}
            tuning_diagnostics = {
                "status": "BASELINE_FALLBACK",
                "reason": "Insufficient purged temporal history or tuning runtime failure: "
                          + type(exc).__name__ + ": " + str(exc)[:240],
                "tuningRows": len(fit_rows),
                "outerTestUsed": False,
                "specialists": {
                    name: {
                        "status": "BASELINE_FALLBACK",
                        "selectedParameters": {},
                        "reason": "Fold-local inner tuning unavailable; estimator defaults used.",
                    } for name in MODEL_ORDER
                },
            }

        # Defensive boundary assertions: no outer-validation row or label may
        # leak into the fold-local selection sample.
        validation_ids = {id(row) for row in valid_rows}
        if any(id(row) in validation_ids for row in fit_rows):
            raise RuntimeError("Outer OOF validation rows overlap the fold training partition.")
        if any(parse_time(row["labelAvailableAt"]) >= validation_start for row in fit_rows):
            raise RuntimeError("Unmatured labels crossed the outer OOF training boundary.")

        fold_predictions, fold_failures = fit_and_predict(
            fit_rows, valid_rows, feature_names, categorical_names,
            seed + 2000003 * (fold_index + 1),
            parameter_overrides=tuned_parameters,
        )
        for model_name in MODEL_ORDER:
            if model_name in fold_predictions:
                values = np.asarray(fold_predictions[model_name], dtype=float)
                if len(values) != len(valid_rows) or not np.isfinite(values).all():
                    failures[model_name].append({
                        "stage": "nested_oof_fold",
                        "fold": fold_index,
                        "message": "Invalid or misaligned outer-fold probability vector.",
                    })
                else:
                    predictions[model_name].extend(values.tolist())
            else:
                failure = fold_failures.get(model_name, {
                    "errorType": "MissingPrediction",
                    "message": "Specialist did not produce outer-fold predictions.",
                })
                failures[model_name].append({
                    "stage": "nested_oof_fold", "fold": fold_index, **failure,
                })

        labels.extend(int(row["target"]) for row in valid_rows)
        diagnostics.append({
            "fold": fold_index,
            "fitRows": len(fit_rows),
            "validationRows": len(valid_rows),
            "validationStart": validation_start.isoformat(),
            "hyperparameterSelectionScope": "fold_training_only",
            "hyperparameterTuning": tuning_diagnostics,
            "fitFailures": fold_failures,
        })

    # Keep only complete specialist OOF vectors. Partial vectors must never be
    # silently aligned to the full label vector during calibration.
    for model_name in MODEL_ORDER:
        if len(predictions[model_name]) != len(labels):
            if not failures[model_name]:
                failures[model_name].append({
                    "stage": "nested_oof_aggregation",
                    "message": "Specialist did not produce predictions for every outer OOF row.",
                })
    return predictions, labels, diagnostics, failures, folds

def run(payload):
    import numpy as np
    import sklearn
    import pandas
    from importlib import metadata as importlib_metadata

    training, prediction, cutoff, seed, feature_names, feature_types = validate(payload)
    ordered = sorted(training, key=lambda r: (parse_time(r["asOf"]), row_key(r)[0]))
    # The holdout boundary is a UTC session date. Never split securities from
    # one trading session merely because their DB ingestion timestamps differ.
    unique_dates = sorted({parse_time(r["asOf"]).date() for r in ordered})
    if len(unique_dates) < 20:
        raise ValueError("At least 20 distinct UTC training dates are required for a meaningful temporal holdout.")
    split_index = max(1, min(len(unique_dates) - 1, int(len(unique_dates) * 0.8)))
    holdout_start = unique_dates[split_index]
    holdout_cutoff = datetime.combine(holdout_start, datetime.min.time(), tzinfo=timezone.utc)
    fit_rows = [r for r in ordered if parse_time(r["asOf"]).date() < holdout_start
                and parse_time(r["labelAvailableAt"]) < holdout_cutoff]
    holdout_rows = [r for r in ordered if parse_time(r["asOf"]).date() >= holdout_start]
    if len(fit_rows) < 60 or len(holdout_rows) < 20:
        raise ValueError("Insufficient purged chronological holdout observations; provide more history.")
    fit_counts = Counter(r["target"] for r in fit_rows)
    holdout_counts = Counter(r["target"] for r in holdout_rows)
    if min(fit_counts.get(0, 0), fit_counts.get(1, 0)) < 20:
        raise ValueError("Purged training sample requires at least 20 examples of each class.")
    if min(holdout_counts.get(0, 0), holdout_counts.get(1, 0)) < 5:
        raise ValueError("Chronological holdout requires at least five examples of each class.")

    categorical = [name for name, kind in feature_types.items() if kind == "categorical"]
    (oof_predictions, oof_labels, fold_diagnostics, model_failures, folds) = fit_nested_oof_calibration(
        fit_rows, feature_names, categorical, seed + 30000
    )
    # The chronological holdout is never used by this search. Its parameters are
    # selected once on the complete purged fit partition, then reused for final
    # inference so the holdout remains a valid evaluation of the selected pipeline.
    tuned_parameters, holdout_tuning_diagnostics = tune_specialist_configs(
        fit_rows, feature_names, categorical, seed + 60000
    )
    active_models = [name for name in MODEL_ORDER if len(oof_predictions[name]) == len(oof_labels)]
    if not active_models:
        raise RuntimeError("No specialist completed every purged calibration fold; no calibrated outputs can be published.")
    calibrators = fit_calibrators({name: oof_predictions[name] for name in active_models}, oof_labels)

    holdout_raw, holdout_failures = fit_and_predict(
        fit_rows, holdout_rows, feature_names, categorical, seed + 100,
        parameter_overrides=tuned_parameters)
    for name, failure in holdout_failures.items():
        model_failures[name].append({"stage": "chronological_holdout", **failure})
    active_models = [name for name in active_models if name in holdout_raw]
    calibrators = {name: calibrators[name] for name in active_models}
    if not active_models:
        raise RuntimeError("No specialist completed both OOF calibration and chronological holdout evaluation.")
    holdout_labels = [r["target"] for r in holdout_rows]
    holdout_dates = [parse_time(r["asOf"]).date().isoformat() for r in holdout_rows]
    feature_drift = feature_distribution_drift(fit_rows, holdout_rows, feature_names, categorical)
    has_realized_returns = all("realizedExcessReturn" in row for row in training)
    fit_return_means = _conditional_return_means(fit_rows) if has_realized_returns else None
    holdout_realized_returns = [float(row["realizedExcessReturn"]) for row in holdout_rows] if has_realized_returns else None
    try:
        from .return_regression import evaluate_return_regressors, fit_return_regressors
    except ImportError:  # Support direct script execution used by the worker and CI.
        ml_directory = str(FilePath(__file__).resolve().parent)
        if ml_directory not in sys.path:
            sys.path.insert(0, ml_directory)
        from return_regression import evaluate_return_regressors, fit_return_regressors
    return_regression_holdout = evaluate_return_regressors(
        fit_rows, holdout_rows, feature_names, categorical, seed + 700,
        fast_mode=os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1",
    ) if has_realized_returns else {"available": False, "reason": "Continuous realized-return labels are unavailable."}
    evaluation = {}
    oof_evaluation = {name: metrics(oof_labels, oof_predictions[name]) for name in active_models}
    for name in active_models:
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
            "temporalStability": temporal_slice_metrics(
                holdout_labels, calibrated, holdout_dates, slices=3, minimum_observations=10
            ),
        }
        if has_realized_returns:
            expected = _expected_returns(calibrated, fit_return_means)
            errors = expected - np.asarray(holdout_realized_returns, dtype=float)
            baseline_mae = float(np.mean(np.abs(holdout_realized_returns)))
            mae = float(np.mean(np.abs(errors)))
            evaluation[name]["returnForecast"] = {
                "method": "calibrated class probability times winsorized class-conditional excess-return means fitted on the purged training partition",
                "mae": round(mae, 6),
                "rmse": round(float(np.sqrt(np.mean(errors ** 2))), 6),
                "zeroForecastMae": round(baseline_mae, 6),
                "maeSkillVsZero": round(1.0 - mae / baseline_mae, 6) if baseline_mae > 1e-12 else None,
                "conditionalMeanNegative": round(fit_return_means[0], 6),
                "conditionalMeanPositive": round(fit_return_means[1], 6),
            }

    final_counts = Counter(r["target"] for r in training)
    if min(final_counts.get(0, 0), final_counts.get(1, 0)) < 20:
        raise ValueError("Final training sample requires at least 20 examples of each class.")

    # The holdout evaluation above must retain parameters selected without its
    # labels. Once that evaluation is complete, final production-style inference
    # may select parameters using every label matured by trainingCutoff. Do not
    # reuse the smaller fit-only search result for a model trained on all rows.
    final_tuned_parameters, final_tuning_diagnostics = tune_specialist_configs(
        training, feature_names, categorical, seed + 80000
    )
    final_raw, final_failures = fit_and_predict(
        training, prediction, feature_names, categorical, seed + 200,
        parameter_overrides=final_tuned_parameters)
    final_return_means = _conditional_return_means(training) if has_realized_returns else None
    final_return_regression = fit_return_regressors(
        training, prediction, feature_names, categorical, seed + 900,
        fast_mode=os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1",
    ) if has_realized_returns else {"available": False, "models": {}, "predictions": []}
    baseline_probability = float(np.mean([row["target"] for row in training]))
    for name, failure in final_failures.items():
        model_failures[name].append({"stage": "final_inference", **failure})
    active_models = [name for name in active_models if name in final_raw]
    calibrators = {name: calibrators[name] for name in active_models}
    evaluation = {name: evaluation[name] for name in active_models}
    oof_evaluation = {name: oof_evaluation[name] for name in active_models}
    if not active_models:
        raise RuntimeError("No specialist completed final inference; refusing to publish a partial prediction set.")
    results = []
    for i, row in enumerate(prediction):
        models = {}
        for name in active_models:
            models[name] = {
                "rawProbability": round(final_raw[name][i], 6),
                "calibratedProbability": round(calibrate(calibrators[name], [final_raw[name][i]])[0], 6),
                "expectedReturn": round(float(_expected_returns(
                    [calibrate(calibrators[name], [final_raw[name][i]])[0]], final_return_means
                )[0]), 6) if has_realized_returns else None,
                "expectedReturnUnit": "decimal_20_session_excess_return" if has_realized_returns else None,
                "role": MODEL_ROLES[name],
            }
        independent_return = final_return_regression.get("predictions", [])
        independent_models = final_return_regression.get("models", {})
        results.append({
            "permanentId": row.get("permanentId"), "symbol": row["symbol"].upper(), "asOf": row["asOf"],
            "baselineProbability": baseline_probability, "models": models,
            "independentReturnForecast": round(float(independent_return[i]), 6) if i < len(independent_return) else None,
            "independentReturnRegressors": {
                model_id: round(float(values["predictions"][i]), 6)
                for model_id, values in independent_models.items()
                if i < len(values.get("predictions", []))
            },
        })

    fast_mode = os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1"

    # Optional neural/foundation-model challenger tier. The core 16 models
    # remain available if the optional stack is not installed or is disabled.
    import importlib.util
    from pathlib import Path
    challenger_spec = importlib.util.spec_from_file_location(
        "finance_tabular_challenger", Path(__file__).with_name("tabular_challenger.py")
    )
    challenger_module = importlib.util.module_from_spec(challenger_spec)
    challenger_spec.loader.exec_module(challenger_module)
    challenger = challenger_module.run_challenger_suite(
        training=training, prediction=prediction, fit_rows=fit_rows,
        holdout_rows=holdout_rows, folds=folds, feature_names=feature_names,
        feature_types=feature_types, seed=seed, metrics_fn=metrics,
        bootstrap_fn=block_bootstrap_intervals, fast_mode=fast_mode,
    )
    challenger_rows = challenger.get("predictions", [])
    if challenger_rows and len(challenger_rows) != len(results):
        raise RuntimeError("Challenger prediction rows do not align with the core prediction rows.")
    for base_row, challenger_row in zip(results, challenger_rows):
        if base_row["symbol"] != challenger_row["symbol"] or base_row["asOf"] != challenger_row["asOf"]:
            raise RuntimeError("Challenger predictions failed symbol/asOf alignment.")
        base_row["models"].update(challenger_row.get("models", {}))
    all_models = list(active_models) + list(challenger.get("models", []))
    all_model_roles = {**{name: MODEL_ROLES[name] for name in active_models}, **challenger.get("modelRoles", {})}

    fingerprint_payload = json.dumps(ordered, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    prediction_fingerprint_payload = json.dumps(prediction, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    fingerprint = hashlib.sha256(fingerprint_payload).hexdigest()
    prediction_fingerprint = hashlib.sha256(prediction_fingerprint_payload).hexdigest()
    fast_mode = os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1"
    return {
        "modelVersion": "tree-ensembles-3.5.0",
        "modelConfiguration": {
            "specialistCount": len(active_models),
            "nestedHyperparameterTuning": {
                "method": "fold-nested purged temporal selection for OOF calibration; fit-only selection for untouched chronological holdout; full matured-history selection for final inference after holdout evaluation",
                "oofCalibrationFolds": [fold["hyperparameterTuning"] for fold in fold_diagnostics],
                "holdoutEvaluation": holdout_tuning_diagnostics,
                "finalInference": final_tuning_diagnostics,
            },
            "specialistOrder": list(active_models),
            "specialistFailures": {name: failures for name, failures in model_failures.items() if failures},
            "challengerCount": len(challenger.get("models", [])),
            "challengerOrder": list(challenger.get("models", [])),
            "preprocessing": "Fold-local numeric imputation; bounded one-hot encoding for tree and scaled pipelines; EBM receives string categorical columns directly; CatBoost retains native categorical handling.",
            "calibration": "Each specialist is calibrated only on purged expanding-window out-of-fold predictions.",
            "randomSeed": seed,
            "testFastMode": fast_mode,
            "complexityControls": "Regularized shallow tree ensembles, bounded categorical cardinality, fixed model budgets, deterministic seeds and worker thread limits.",
            "expectedReturnForecast": "Calibrated class probability combined with winsorized class-conditional realized excess-return means estimated only on the fit partition." if has_realized_returns else "Unavailable because continuous realized-return labels were not supplied.",
        },
        "models": all_models,
        "modelRoles": all_model_roles,
        "returnRegression": return_regression_holdout,
        "challengerTier": challenger,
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
            "featureDistributionDrift": feature_drift,
            "challengerTier": {"enabled": challenger.get("enabled", False), "status": challenger.get("status"), "metrics": challenger.get("evaluation", {}), "outOfFoldMetrics": challenger.get("outOfFoldMetrics", {})},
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
            "xgboost": _optional_distribution_version(importlib_metadata, "xgboost"),
            "catboost": _optional_distribution_version(importlib_metadata, "catboost"),
            "lightgbm": _optional_distribution_version(importlib_metadata, "lightgbm"),
            "interpret": _optional_distribution_version(importlib_metadata, "interpret"),
            **challenger.get("runtimeVersions", {}),
        },
        "warnings": [
            "Calibrated outputs estimate the caller-defined binary label, not a probability of profit unless that label explicitly represents profit.",
            "The final chronological holdout is evaluated after calibration fitted only on earlier purged OOF predictions.",
            "Confidence intervals use date-clustered moving blocks; they do not remove selection bias from repeated experimentation.",
            "The caller must ensure point-in-time universe membership, delisted securities, corporate actions, feature provenance and label horizon correctness.",
            "No model is universally superior. Compare calibrated and raw metrics, uncertainty intervals, stability, and independent walk-forward results.",
            *(["Expected return is a probability-conditioned class-mean baseline, not an independent feature-rich return regression or a guarantee of realized performance."] if has_realized_returns else []),
            "This endpoint performs research inference only; it does not place orders, size positions or generate personalized investment recommendations.",
        ],
    }


def _require_integer(payload, name, default, minimum, maximum):
    value = payload.get(name, default)
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(name + " must be an integer.")
    if value < minimum or value > maximum:
        raise ValueError(name + " must be between " + str(minimum) + " and " + str(maximum) + ".")
    return value


def run_walk_forward(payload):
    """Repeated, expanding-window, purged OOS evaluation of all 16 specialist models."""
    import numpy as np
    from datetime import timedelta
    if not isinstance(payload, dict):
        raise ValueError("Walk-forward request must be an object.")
    rows = payload.get("observations")
    if not isinstance(rows, list) or len(rows) < 300 or len(rows) > 10000:
        raise ValueError("Provide 300–10,000 labelled point-in-time feature observations.")
    cutoff = parse_time(payload.get("evaluationCutoff"))
    if cutoff > datetime.now(timezone.utc):
        raise ValueError("evaluationCutoff cannot be in the future.")
    target_version = payload.get("targetDefinitionVersion")
    if not isinstance(target_version, str) or not target_version.strip() or len(target_version) > 100:
        raise ValueError("targetDefinitionVersion must be a non-empty versioned target identifier of at most 100 characters.")
    minimum_dates = _require_integer(payload, "minimumTrainingDates", 120, 60, 2000)
    test_dates = _require_integer(payload, "testWindowDates", 20, 10, 126)
    step_dates = _require_integer(payload, "stepDates", test_dates, 1, 252)
    max_folds = _require_integer(payload, "maximumFolds", 3, 3, 4)
    seed = _require_integer(payload, "seed", 20261226, 0, 2147483647)
    if step_dates < test_dates:
        raise ValueError("Walk-forward validation requires 3–4 non-overlapping folds and stepDates >= testWindowDates.")

    seen, feature_names, feature_types = set(), None, {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Every archive observation must be an object.")
        permanent_id = row.get("permanentId")
        if not isinstance(permanent_id, str) or not permanent_id.strip() or len(permanent_id) > 120:
            raise ValueError("Every PIT walk-forward observation requires a reconciled permanentId.")
        key = row_key(row)
        if key in seen:
            raise ValueError("Duplicate permanent-security/asOf observation in feature archive.")
        seen.add(key)
        asof = parse_time(row.get("asOf"))
        available = parse_time(row.get("featureAvailableAt"))
        label_available = parse_time(row.get("labelAvailableAt"))
        if available > asof:
            raise ValueError("Point-in-time violation: feature became available after observation.")
        if label_available <= asof or label_available > cutoff:
            raise ValueError("Every evaluated label must become available after its observation and by evaluationCutoff.")
        if row.get("target") not in (0, 1) or isinstance(row.get("target"), bool):
            raise ValueError("Every archived outcome must have a binary target.")
        if "realizedExcessReturn" in row:
            value = row.get("realizedExcessReturn")
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
                raise ValueError("Every supplied realizedExcessReturn must be finite.")
            if int(row["target"]) != int(float(value) > 0):
                raise ValueError("Binary target must match the sign of realizedExcessReturn.")
        features = row.get("features")
        if not isinstance(features, dict) or not features or len(features) > 100:
            raise ValueError("Each observation requires 1–100 feature columns.")
        names = tuple(sorted(features))
        if feature_names is None:
            feature_names = names
        elif names != feature_names:
            raise ValueError("Feature archive contains mixed schemas; select one featureSchemaVersion.")
        for name, value in features.items():
            if not isinstance(name, str) or not name.strip() or len(name) > 80:
                raise ValueError("Feature names must be non-empty strings of at most 80 characters.")
            kind = _feature_value_type(value, name)
            if kind is not None:
                prior = feature_types.get(name)
                if prior and prior != kind:
                    raise ValueError("Feature column mixes numeric and categorical values: " + name)
                feature_types[name] = kind
    return_presence = ["realizedExcessReturn" in row for row in rows]
    if any(return_presence) and not all(return_presence):
        raise ValueError("Continuous excess-return labels must be present for every walk-forward observation or none.")
    has_realized_returns = bool(return_presence and all(return_presence))
    categorical_names = [name for name, kind in feature_types.items() if kind == "categorical"]
    rows = sorted(rows, key=lambda r: (parse_time(r["asOf"]), row_key(r)[0]))
    dates = sorted({parse_time(r["asOf"]).date() for r in rows})
    if len(dates) < minimum_dates + 2 * test_dates:
        raise ValueError("Insufficient distinct dates for the requested independent walk-forward windows.")
    starts = []
    for candidate_index in range(minimum_dates, len(dates) - test_dates + 1, step_dates):
        candidate_start = dates[candidate_index]
        candidate_cutoff = datetime.combine(candidate_start, datetime.min.time(), tzinfo=timezone.utc)
        eligible_training_dates = {
            parse_time(row["asOf"]).date() for row in rows
            if parse_time(row["asOf"]).date() < candidate_start
            and parse_time(row["labelAvailableAt"]) < candidate_cutoff
        }
        if len(eligible_training_dates) >= minimum_dates:
            starts.append(candidate_index)
    starts = starts[-max_folds:]
    if len(starts) < 3:
        raise ValueError("At least three complete non-overlapping out-of-sample folds with the configured minimum number of post-purge training dates are required.")

    predictions = {}
    return_regression_oos = []
    fold_metrics = {}
    fold_diagnostics = []
    model_configuration = None
    runtime_versions = None
    model_names = None
    model_roles = dict(MODEL_ROLES)
    for fold_index, start_index in enumerate(starts):
        test_start_day = dates[start_index]
        test_end_index = start_index + test_dates
        test_end_day = dates[test_end_index] if test_end_index < len(dates) else cutoff.date() + timedelta(days=1)
        test_start = datetime.combine(test_start_day, datetime.min.time(), tzinfo=timezone.utc)
        test_end = datetime.combine(test_end_day, datetime.min.time(), tzinfo=timezone.utc)
        train = [r for r in rows if parse_time(r["asOf"]).date() < test_start_day and parse_time(r["labelAvailableAt"]) < test_start]
        test = [r for r in rows if test_start_day <= parse_time(r["asOf"]).date() < test_end_day]
        if len(train) < 100 or len(test) < 20:
            raise ValueError("Fold " + str(fold_index + 1) + " has insufficient purged training or test observations.")
        if len({parse_time(r["asOf"]).date() for r in train}) < minimum_dates:
            raise ValueError("Fold " + str(fold_index + 1) + " falls below minimumTrainingDates after label-availability purging.")
        train_counts = Counter(r["target"] for r in train)
        if min(train_counts.get(0, 0), train_counts.get(1, 0)) < 20:
            raise ValueError("Fold " + str(fold_index + 1) + " requires at least 20 examples of each training class.")
        test_counts = Counter(r["target"] for r in test)
        if min(test_counts.get(0, 0), test_counts.get(1, 0)) < 2:
            raise ValueError("Fold " + str(fold_index + 1) + " requires both target classes in its OOS sample.")
        prediction_rows = []
        for row in test:
            prediction_rows.append({k: v for k, v in row.items()
                                    if k not in ("target", "labelAvailableAt", "realizedExcessReturn")})
        fold_cutoff = (test_start - timedelta(microseconds=1)).isoformat()
        fold_seed = (seed + fold_index * 1009) % 2147483647
        fold_baseline_positive_rate = float(np.mean([row["target"] for row in train]))
        fold_result = run({
            "training": train,
            "prediction": prediction_rows,
            "trainingCutoff": fold_cutoff,
            "seed": fold_seed,
        })
        for prediction_record in fold_result.get("predictions", []):
            observed_baseline = prediction_record.get("baselineProbability")
            if observed_baseline is None or not math.isclose(
                float(observed_baseline), fold_baseline_positive_rate, rel_tol=0.0, abs_tol=1e-8
            ):
                raise RuntimeError("Fold prevalence baseline does not match the purged training partition.")
        if model_configuration is None:
            model_configuration = fold_result.get("modelConfiguration")
            runtime_versions = fold_result.get("runtimeVersions")
        current_names = list(fold_result.get("models", model_names or []))
        model_roles.update(fold_result.get("modelRoles", {}))
        if model_names is None:
            model_names = current_names
            predictions = {name: [] for name in model_names}
            fold_metrics = {name: [] for name in model_names}
        else:
            model_names = [name for name in model_names if name in current_names]
        actual_by_key = {row_key(r): int(r["target"]) for r in test}
        actual_return_by_key = {row_key(r): float(r["realizedExcessReturn"]) for r in test} if has_realized_returns else {}
        label_available_by_key = {row_key(r): parse_time(r["labelAvailableAt"]).isoformat() for r in test}
        date_by_key = {row_key(r): parse_time(r["asOf"]).date().isoformat() for r in test}
        prediction_by_key = {}
        for prediction in fold_result["predictions"]:
            # Reuse the canonical identity normalizer used by the archive
            # validator so whitespace/case and timezone offsets cannot break
            # otherwise valid OOS prediction-to-label joins.
            key = row_key(prediction)
            prediction_by_key[key] = prediction
        if set(prediction_by_key) != set(actual_by_key):
            raise ValueError("OOS prediction/label alignment failed in fold " + str(fold_index + 1) + ".")
        labels = []
        fold_dates = []
        per_model = {name: [] for name in model_names}
        for key in sorted(actual_by_key, key=lambda k: (k[1], k[0])):
            labels.append(actual_by_key[key])
            fold_dates.append(date_by_key[key])
            for name in model_names:
                per_model[name].append(float(prediction_by_key[key]["models"][name]["calibratedProbability"]))
                prediction_record = {
                    "fold": fold_index + 1, "permanentId": key[0],
                    "asOf": key[1], "target": actual_by_key[key],
                    "date": date_by_key[key],
                    "baselineProbability": float(prediction_by_key[key]["baselineProbability"]),
                    "rawProbability": float(prediction_by_key[key]["models"][name]["rawProbability"]),
                    "calibratedProbability": float(prediction_by_key[key]["models"][name]["calibratedProbability"]),
                }
                if has_realized_returns:
                    prediction_record.update({
                        "labelAvailableAt": label_available_by_key[key],
                        "expectedReturn": float(prediction_by_key[key]["models"][name]["expectedReturn"]),
                        "realizedReturn": actual_return_by_key[key],
                        "independentReturnForecast": prediction_by_key[key].get("independentReturnForecast"),
                        "independentReturnRegressors": prediction_by_key[key].get("independentReturnRegressors", {}),
                    })
                    return_regression_oos.append({
                        "fold": fold_index + 1, "securityId": key[0], "asOf": key[1],
                        "date": date_by_key[key], "labelAvailableAt": label_available_by_key[key],
                        "realizedReturn": actual_return_by_key[key],
                        "forecast": prediction_by_key[key].get("independentReturnForecast"),
                        "models": prediction_by_key[key].get("independentReturnRegressors", {}),
                    })
                predictions[name].append(prediction_record)
        for name in model_names:
            fold_metrics[name].append(metrics(labels, per_model[name]))
        fold_feature_drift = feature_distribution_drift(train, test, feature_names, categorical_names)
        fold_temporal_stability = {
            name: temporal_slice_metrics(
                labels, per_model[name], fold_dates, slices=3, minimum_observations=10
            )
            for name in model_names
        }
        fold_diagnostics.append({
            "fold": fold_index + 1,
            "seed": fold_seed,
            "trainingCutoff": fold_cutoff,
            "testStart": test_start.isoformat(),
            "testEndExclusive": test_end.isoformat(),
            "trainingRowsAfterLabelPurge": len(train),
            "testRows": len(test),
            "purgedRows": sum(1 for r in rows if parse_time(r["asOf"]) < test_start and parse_time(r["labelAvailableAt"]) >= test_start),
            "distinctTrainingDates": len({parse_time(r["asOf"]).date() for r in train}),
            "labelAvailabilityPurging": True,
            "baselinePositiveRate": round(fold_baseline_positive_rate, 8),
            "baselineEstimationScope": "purged_training_partition_only",
            "calibratorFitOnlyOnEarlierOOF": True,
            "successfulSpecialists": list(current_names),
            "failedSpecialists": fold_result.get("modelConfiguration", {}).get("specialistFailures", {}),
            "featureDistributionDrift": fold_feature_drift,
            "temporalStabilityByModel": fold_temporal_stability,
        })

    all_rows = {name: predictions[name] for name in model_names}
    labels = [row["target"] for row in predictions[model_names[0]]]
    dates_for_metrics = [row["date"] for row in predictions[model_names[0]]]
    baseline_probabilities = [row["baselineProbability"] for row in predictions[model_names[0]]]
    baseline_metrics = metrics(labels, baseline_probabilities)
    baseline_confidence = block_bootstrap_intervals(
        labels, baseline_probabilities, dates_for_metrics, seed + 4999,
        iterations=60 if os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1" else 300,
    )
    calibrated_metrics = {}
    confidence = {}
    raw_metrics = {}
    for model_index, name in enumerate(model_names):
        calibrated = [row["calibratedProbability"] for row in all_rows[name]]
        raw = [row["rawProbability"] for row in all_rows[name]]
        calibrated_metrics[name] = metrics(labels, calibrated)
        raw_metrics[name] = metrics(labels, raw)
        confidence[name] = block_bootstrap_intervals(
            labels, calibrated, dates_for_metrics, seed + 5000 + model_index,
            iterations=60 if os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1" else 300,
        )

    # Paired, date-block bootstrap differences avoid treating same-day securities as IID.
    unique_dates = sorted(set(dates_for_metrics))
    date_indices = {d: [i for i, v in enumerate(dates_for_metrics) if v == d] for d in unique_dates}
    rng = np.random.default_rng(seed + 9000)
    block_length = max(2, int(math.sqrt(len(unique_dates))))
    pairwise = []
    raw_p_values = []
    iterations = 60 if os.environ.get("TREE_ENSEMBLE_TEST_FAST") == "1" else 300
    yy = np.asarray(labels, dtype=int)
    for i in range(len(model_names)):
        for j in range(i + 1, len(model_names)):
            a, b = model_names[i], model_names[j]
            pa = np.asarray([r["calibratedProbability"] for r in all_rows[a]], dtype=float)
            pb = np.asarray([r["calibratedProbability"] for r in all_rows[b]], dtype=float)
            observed = float(np.mean((pa - yy) ** 2) - np.mean((pb - yy) ** 2))
            samples = []
            for _ in range(iterations):
                chosen = []
                while len(chosen) < len(unique_dates):
                    start = int(rng.integers(0, len(unique_dates)))
                    chosen.extend(unique_dates[(start + k) % len(unique_dates)] for k in range(block_length))
                idx = [n for d in chosen[:len(unique_dates)] for n in date_indices[d]]
                samples.append(float(np.mean((pa[idx] - yy[idx]) ** 2) - np.mean((pb[idx] - yy[idx]) ** 2)))
            lower, upper = float(np.quantile(samples, .025)), float(np.quantile(samples, .975))
            pvalue = min(1.0, (1 + 2 * min(
                int(np.sum(np.asarray(samples) <= 0)),
                int(np.sum(np.asarray(samples) >= 0)),
            )) / (len(samples) + 1))
            raw_p_values.append(pvalue)
            pairwise.append({"modelA": a, "modelB": b, "metric": "calibratedBrierDifference(A-B; negative favours A)",
                             "observedDifference": round(observed, 6), "bootstrapCI95": [round(lower, 6), round(upper, 6)],
                             "rawBootstrapPValue": round(pvalue, 6)})

    # Compare every specialist with the fold-specific historical-prevalence
    # benchmark. Its probability is estimated only from that fold's purged
    # training data, so it is a genuine no-feature baseline.
    baseline = np.asarray(baseline_probabilities, dtype=float)
    for name in model_names:
        model_probability = np.asarray([r["calibratedProbability"] for r in all_rows[name]], dtype=float)
        observed = float(np.mean((model_probability - yy) ** 2) - np.mean((baseline - yy) ** 2))
        samples = []
        for _ in range(iterations):
            chosen = []
            while len(chosen) < len(unique_dates):
                start = int(rng.integers(0, len(unique_dates)))
                chosen.extend(unique_dates[(start + k) % len(unique_dates)] for k in range(block_length))
            idx = [n for d in chosen[:len(unique_dates)] for n in date_indices[d]]
            samples.append(float(
                np.mean((model_probability[idx] - yy[idx]) ** 2)
                - np.mean((baseline[idx] - yy[idx]) ** 2)
            ))
        lower, upper = float(np.quantile(samples, .025)), float(np.quantile(samples, .975))
        pvalue = min(1.0, (1 + 2 * min(
            int(np.sum(np.asarray(samples) <= 0)),
            int(np.sum(np.asarray(samples) >= 0)),
        )) / (len(samples) + 1))
        raw_p_values.append(pvalue)
        pairwise.append({
            "modelA": name, "modelB": "historical_prevalence_baseline",
            "metric": "calibratedBrierDifference(model-baseline; negative favours model)",
            "observedDifference": round(observed, 6),
            "bootstrapCI95": [round(lower, 6), round(upper, 6)],
            "rawBootstrapPValue": round(pvalue, 6),
        })
    order = np.argsort(raw_p_values) if raw_p_values else []
    adjusted = [1.0] * len(raw_p_values)
    running = 0.0
    for rank, idx in enumerate(order):
        value = min(1.0, (len(order) - rank) * raw_p_values[int(idx)])
        running = max(running, value)
        adjusted[int(idx)] = running
    for i, row in enumerate(pairwise):
        row["holmAdjustedPValue"] = round(adjusted[i], 6)
        row["statisticallyDistinguishableAt5Pct"] = adjusted[i] < 0.05 and not (row["bootstrapCI95"][0] <= 0 <= row["bootstrapCI95"][1])

    stability = {}
    for name in model_names:
        stability[name] = {}
        for metric_name in ("rocAuc", "averagePrecision", "brierScore", "logLoss", "balancedAccuracyAt50Pct", "expectedCalibrationError10Bins"):
            vals = [m[metric_name] for m in fold_metrics[name] if m[metric_name] is not None]
            stability[name][metric_name] = {
                "foldsAvailable": len(vals),
                "mean": round(float(np.mean(vals)), 6) if vals else None,
                "standardDeviation": round(float(np.std(vals, ddof=1)), 6) if len(vals) > 1 else None,
                "minimum": round(float(np.min(vals)), 6) if vals else None,
                "maximum": round(float(np.max(vals)), 6) if vals else None,
            }

    metric_directions = {"rocAuc": 1, "averagePrecision": 1, "brierScore": -1, "logLoss": -1,
                         "balancedAccuracyAt50Pct": 1, "expectedCalibrationError10Bins": -1}
    ranks = {name: [] for name in model_names}
    for metric_name, direction in metric_directions.items():
        values = [(name, calibrated_metrics[name].get(metric_name)) for name in model_names]
        values = [(name, value) for name, value in values if value is not None]
        ordered = sorted(values, key=lambda x: x[1], reverse=direction == 1)
        for rank, (name, _) in enumerate(ordered, 1):
            ranks[name].append(rank)
    comparison = []
    for name in model_names:
        comparison.append({
            "model": name, "role": model_roles.get(name, {}),
            "meanMetricRank": round(float(np.mean(ranks[name])), 4) if ranks[name] else None,
            "foldStability": stability[name],
            "overallRawMetrics": raw_metrics[name],
            "overallCalibratedMetrics": calibrated_metrics[name],
            "brierSkillVsHistoricalPrevalence": round(
                (baseline_metrics["brierScore"] - calibrated_metrics[name]["brierScore"])
                / baseline_metrics["brierScore"], 6
            ) if baseline_metrics["brierScore"] > 1e-12 else None,
            "calibratedMetricConfidenceIntervals": confidence[name],
        })
    comparison.sort(key=lambda x: (x["meanMetricRank"] if x["meanMetricRank"] is not None else 99, x["model"]))
    fingerprint = hashlib.sha256(json.dumps(rows, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()
    return_regression_summary = {"available": False, "reason": "Continuous realized-return labels are unavailable."}
    if has_realized_returns and return_regression_oos:
        import numpy as np
        from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
        actual = np.asarray([row["realizedReturn"] for row in return_regression_oos], dtype=float)
        forecast = np.asarray([row["forecast"] for row in return_regression_oos], dtype=float)
        valid = np.isfinite(forecast) & np.isfinite(actual)
        if valid.any():
            zero_mae = float(np.mean(np.abs(actual[valid])))
            mae = float(mean_absolute_error(actual[valid], forecast[valid]))
            model_metrics = {}
            model_ids = sorted({model_id for row in return_regression_oos for model_id in row["models"]})
            for model_id in model_ids:
                pairs = [(row["models"].get(model_id), row["realizedReturn"]) for row in return_regression_oos]
                pairs = [(float(pred), float(real)) for pred, real in pairs if pred is not None and math.isfinite(float(pred))]
                if pairs:
                    pred_values = np.asarray([pair[0] for pair in pairs], dtype=float)
                    real_values = np.asarray([pair[1] for pair in pairs], dtype=float)
                    model_mae = float(mean_absolute_error(real_values, pred_values))
                    model_metrics[model_id] = {
                        "observations": len(pairs), "mae": round(model_mae, 6),
                        "rmse": round(float(np.sqrt(mean_squared_error(real_values, pred_values))), 6),
                        "maeSkillVsZero": round(1 - model_mae / float(np.mean(np.abs(real_values))), 6)
                            if float(np.mean(np.abs(real_values))) > 1e-12 else None,
                    }
            return_regression_summary = {
                "available": True,
                "method": "Independent regression families; predictions are generated inside each purged outer training window and evaluated only on untouched OOS observations.",
                "observations": int(valid.sum()), "mae": round(mae, 6),
                "rmse": round(float(np.sqrt(mean_squared_error(actual[valid], forecast[valid]))), 6),
                "r2": round(float(r2_score(actual[valid], forecast[valid])), 6) if valid.sum() > 1 else None,
                "zeroForecastMae": round(zero_mae, 6),
                "maeSkillVsZero": round(1 - mae / zero_mae, 6) if zero_mae > 1e-12 else None,
                "models": model_metrics,
                "oosPredictions": return_regression_oos,
            }
    return {
        "modelVersion": "tree-ensemble-walk-forward-3.3.0",
        "modelConfiguration": model_configuration,
        "runtimeVersions": runtime_versions,
        "models": list(model_names),
        "modelRoles": {name: model_roles.get(name, {}) for name in model_names},
        # Retain aligned, per-specialist OOS rows so downstream audits can
        # inspect every prediction against its matured label and provenance.
        "predictions": {name: all_rows[name][:500] for name in model_names},
        "predictionPayload": {
            "maxRowsPerModel": 500,
            "totalRowsByModel": {name: len(all_rows[name]) for name in model_names},
            "truncated": any(len(all_rows[name]) > 500 for name in model_names),
            "ordering": "Chronological outer-fold order; at most the first 500 OOS observations per specialist are returned.",
        },
        "comparison": comparison,
        "baselineBenchmark": {
            "name": "historical_prevalence_baseline",
            "method": "Each fold's positive-class prevalence estimated only from that fold's purged training partition.",
            "overallCalibratedMetrics": baseline_metrics,
            "confidenceIntervals": baseline_confidence,
            "foldPositiveRates": [
                {"fold": item["fold"], "positiveRate": item["baselinePositiveRate"]}
                for item in fold_diagnostics
            ],
            "interpretation": "A model must improve on this benchmark to demonstrate value beyond the historical class prior; a positive-class probability is not a return forecast.",
        },
        "returnRegression": return_regression_summary,
        "pairwiseTests": pairwise,
        "foldDiagnostics": fold_diagnostics,
        "evaluation": {
            "method": "Expanding-window, non-overlapping outer OOS folds; label-availability purge at each fold boundary; each fold independently refits models and OOF calibrators.",
            "evaluationCutoff": cutoff.isoformat(),
            "outOfSampleObservations": len(labels),
            "outOfSampleDates": len(set(dates_for_metrics)),
            "foldCount": len(fold_diagnostics),
            "minimumTrainingDatesAfterPurge": minimum_dates,
            "testWindowDates": test_dates,
            "stepDates": step_dates,
            "primaryComparisonMetric": "calibrated Brier score; lower is better, compared against a fold-specific historical-prevalence benchmark and across specialists with paired date-block bootstrap and Holm adjustment",
            "pairwiseHypothesisCount": len(pairwise),
            "multipleTestingCorrection": "Holm-Bonferroni across all specialist-vs-specialist and specialist-vs-prevalence-baseline Brier comparisons",
            "ranking": "Descriptive mean rank across six calibration/discrimination metrics; not a model-selection guarantee.",
        },
        "dataLineage": {
            "observations": len(rows), "distinctDates": len(dates),
            "targetDefinitionVersion": target_version,
            "trainingArchiveSha256": fingerprint, "featureColumns": list(feature_names or []),
            "categoricalColumns": [k for k, v in feature_types.items() if v == "categorical"],
            "numericColumns": [k for k, v in feature_types.items() if v == "numeric"],
            "targetDefinitionMustBeVersioned": True,
        },
        "warnings": [
            "Only records whose labels were available by evaluationCutoff are evaluated; each fold additionally purges labels not available before its test start.",
            "Every outer fold is independently fitted and calibrated; test-fold labels are never used for model fitting or calibration.",
            "Paired date-block bootstrap preserves cross-sectional clustering by date; Holm adjustment covers every pairwise comparison in the evaluated model set.",
            "A lower mean rank is descriptive, not proof of superiority. Prefer consistent fold performance and uncertainty intervals over a single winner.",
            "The binary target is caller-defined; a positive class is not automatically a profitable outcome.",
            "Historical validity still depends on complete point-in-time security identifiers, membership, feature availability, corporate-action and source-vintage coverage.",
            "This is research validation only; no orders, position sizing or personalized investment recommendations are produced.",
        ],
    }


if __name__ == "__main__":
    try:
        request = json.load(sys.stdin)
        result = run_walk_forward(request) if request.get("mode") == "walk_forward" else run(request)
        print(json.dumps(result, allow_nan=False, separators=(",", ":")))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}))
        sys.exit(1)