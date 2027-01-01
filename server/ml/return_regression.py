"""Independent, point-in-time return regression challengers.

All preprocessing is fitted inside the supplied training partition. The caller
must provide matured continuous returns and an untouched chronological test set.
"""
from __future__ import annotations


def fit_return_regressors(train_rows, prediction_rows, feature_names, categorical_names, seed=20261230, fast_mode=False):
    import numpy as np
    import pandas as pd
    from sklearn.compose import ColumnTransformer
    from sklearn.ensemble import ExtraTreesRegressor, HistGradientBoostingRegressor, RandomForestRegressor, GradientBoostingRegressor
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import ElasticNet
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import OneHotEncoder, StandardScaler
    from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

    if not train_rows or not prediction_rows:
        raise ValueError("Return regression requires non-empty train and prediction partitions.")
    if not all("realizedExcessReturn" in row for row in train_rows):
        return {"available": False, "reason": "Continuous realizedExcessReturn labels are unavailable.", "models": {}, "predictions": []}
    numeric = [name for name in feature_names if name not in categorical_names]
    categorical = [name for name in feature_names if name in categorical_names]
    def frame(rows):
        data = []
        for row in rows:
            values = {}
            for name in feature_names:
                value = row["features"].get(name)
                values[name] = ("__MISSING__" if value is None else str(value)) if name in categorical else (np.nan if value is None else float(value))
            data.append(values)
        return pd.DataFrame(data, columns=feature_names)
    x_train, x_pred = frame(train_rows), frame(prediction_rows)
    y = np.asarray([float(row["realizedExcessReturn"]) for row in train_rows], dtype=float)
    if not np.isfinite(y).all():
        raise ValueError("Return regression labels must be finite.")
    lower, upper = np.quantile(y, [0.01, 0.99])
    y_fit = np.clip(y, lower, upper)
    numeric_tree = [("numeric", SimpleImputer(strategy="median", keep_empty_features=True), numeric)] if numeric else []
    category = Pipeline([
        ("imputer", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
        ("onehot", OneHotEncoder(handle_unknown="ignore", min_frequency=5, max_categories=100)),
    ])
    tree_parts = numeric_tree + ([("categorical", category, categorical)] if categorical else [])
    scaled_parts = []
    if numeric:
        scaled_parts.append(("numeric", Pipeline([
            ("imputer", SimpleImputer(strategy="median", keep_empty_features=True)),
            ("scale", StandardScaler()),
        ]), numeric))
    if categorical:
        scaled_parts.append(("categorical", Pipeline([
            ("imputer", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
            ("onehot", OneHotEncoder(handle_unknown="ignore", min_frequency=5, max_categories=100, sparse_output=False)),
        ]), categorical))
    tree_pre = ColumnTransformer(tree_parts, remainder="drop", sparse_threshold=0.0)
    scaled_pre = ColumnTransformer(scaled_parts, remainder="drop", sparse_threshold=0.0)
    n = 30 if fast_mode else 250
    factories = {
        "elastic_net": lambda: Pipeline([("preprocess", scaled_pre), ("model", ElasticNet(alpha=0.01, l1_ratio=0.25, max_iter=5000, random_state=seed))]),
        "random_forest": lambda: Pipeline([("preprocess", tree_pre), ("model", RandomForestRegressor(n_estimators=n, max_depth=10, min_samples_leaf=5, max_features=0.8, n_jobs=2, random_state=seed))]),
        "extra_trees": lambda: Pipeline([("preprocess", tree_pre), ("model", ExtraTreesRegressor(n_estimators=n, max_depth=10, min_samples_leaf=5, max_features=0.9, n_jobs=2, random_state=seed))]),
        "hist_gradient_boosting": lambda: Pipeline([("preprocess", tree_pre), ("model", HistGradientBoostingRegressor(max_iter=60 if fast_mode else 250, learning_rate=0.04, max_leaf_nodes=15, l2_regularization=5.0, random_state=seed))]),
        "gradient_boosting": lambda: Pipeline([("preprocess", tree_pre), ("model", GradientBoostingRegressor(n_estimators=60 if fast_mode else 250, learning_rate=0.025, max_depth=2, min_samples_leaf=8, loss="huber", random_state=seed))]),
    }
    optional = (
        ("xgboost", "xgboost", "XGBRegressor"),
        ("lightgbm", "lightgbm", "LGBMRegressor"),
        ("catboost", "catboost", "CatBoostRegressor"),
    )
    for model_id, module_name, class_name in optional:
        try:
            cls = getattr(__import__(module_name, fromlist=[class_name]), class_name)
            if model_id == "xgboost":
                factories[model_id] = lambda cls=cls: Pipeline([("preprocess", tree_pre), ("model", cls(n_estimators=n, max_depth=3, learning_rate=0.025, subsample=0.8, colsample_bytree=0.8, reg_lambda=10.0, objective="reg:squarederror", tree_method="hist", n_jobs=2, random_state=seed))])
            elif model_id == "lightgbm":
                factories[model_id] = lambda cls=cls: Pipeline([("preprocess", tree_pre), ("model", cls(n_estimators=n, max_depth=4, num_leaves=15, learning_rate=0.025, subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_lambda=10.0, verbosity=-1, n_jobs=2, random_state=seed))])
            else:
                factories[model_id] = lambda cls=cls: Pipeline([("preprocess", tree_pre), ("model", cls(iterations=n, depth=5, learning_rate=0.025, loss_function="RMSE", l2_leaf_reg=8.0, verbose=False, allow_writing_files=False, thread_count=2, random_seed=seed))])
        except Exception:
            continue
    # Nested temporal tuning: every candidate is evaluated only on later
    # validation dates whose forward labels were available before that date.
    def temporal_folds(rows):
        dates = sorted({pd.Timestamp(row["asOf"]).date() for row in rows})
        if len(dates) < 24 or len(rows) < 100:
            return []
        first = max(10, int(len(dates) * 0.4))
        remaining = len(dates) - first
        if remaining < 3:
            return []
        boundaries = [first, first + remaining // 3, first + (2 * remaining) // 3, len(dates)]
        folds = []
        for fold_index in range(3):
            start_day = dates[boundaries[fold_index]]
            end_day = dates[boundaries[fold_index + 1]] if boundaries[fold_index + 1] < len(dates) else None
            start = pd.Timestamp(start_day, tz="UTC")
            end = pd.Timestamp(end_day, tz="UTC") if end_day is not None else None
            fit = [row for row in rows if pd.Timestamp(row["asOf"]).tz_convert("UTC") < start and
                   pd.Timestamp(row["labelAvailableAt"]).tz_convert("UTC") < start]
            valid = [row for row in rows if pd.Timestamp(row["asOf"]).tz_convert("UTC") >= start and
                     (end is None or pd.Timestamp(row["asOf"]).tz_convert("UTC") < end)]
            if len(fit) >= 40 and len(valid) >= 10:
                folds.append((fit, valid))
        return folds if len(folds) == 3 else []

    tuning_grids = {
        "elastic_net": [{"model__alpha": 0.003, "model__l1_ratio": 0.1}, {"model__alpha": 0.01, "model__l1_ratio": 0.25}, {"model__alpha": 0.03, "model__l1_ratio": 0.5}, {"model__alpha": 0.06, "model__l1_ratio": 0.75}],
        "random_forest": [{"model__max_depth": 8, "model__min_samples_leaf": 5}, {"model__max_depth": 10, "model__min_samples_leaf": 5}, {"model__max_depth": 12, "model__min_samples_leaf": 10}, {"model__max_depth": 14, "model__min_samples_leaf": 12}],
        "extra_trees": [{"model__max_depth": 8, "model__min_samples_leaf": 8}, {"model__max_depth": 10, "model__min_samples_leaf": 5}, {"model__max_depth": 12, "model__min_samples_leaf": 5}, {"model__max_depth": 14, "model__min_samples_leaf": 10}],
        "hist_gradient_boosting": [{"model__max_leaf_nodes": 7, "model__l2_regularization": 5.0}, {"model__max_leaf_nodes": 15, "model__l2_regularization": 5.0}, {"model__max_leaf_nodes": 15, "model__l2_regularization": 12.0}, {"model__max_leaf_nodes": 31, "model__l2_regularization": 20.0}],
        "gradient_boosting": [{"model__max_depth": 1, "model__min_samples_leaf": 8}, {"model__max_depth": 2, "model__min_samples_leaf": 8}, {"model__max_depth": 2, "model__min_samples_leaf": 15}, {"model__max_depth": 3, "model__min_samples_leaf": 20}],
        "xgboost": [{"model__max_depth": 2, "model__reg_lambda": 10.0}, {"model__max_depth": 3, "model__reg_lambda": 10.0}, {"model__max_depth": 3, "model__reg_lambda": 15.0}, {"model__max_depth": 4, "model__reg_lambda": 20.0}],
        "lightgbm": [{"model__num_leaves": 7, "model__min_child_samples": 25}, {"model__num_leaves": 15, "model__min_child_samples": 20}, {"model__num_leaves": 15, "model__min_child_samples": 40}, {"model__num_leaves": 31, "model__min_child_samples": 50}],
        "catboost": [{"model__depth": 4, "model__l2_leaf_reg": 8.0}, {"model__depth": 5, "model__l2_leaf_reg": 8.0}, {"model__depth": 5, "model__l2_leaf_reg": 12.0}, {"model__depth": 6, "model__l2_leaf_reg": 15.0}],
    }
    inner_folds = temporal_folds(train_rows)
    tuning = {
        "method": "Three-fold expanding-window nested temporal tuning with forward-label availability purging; robust score combines mean MAE, fold MAE dispersion and RMSE.",
        "innerFoldCount": len(inner_folds), "models": {},
    }
    selected_params = {}
    if not inner_folds:
        tuning["status"] = "INSUFFICIENT_INNER_HISTORY"
        tuning["reason"] = "At least 24 distinct dates and 100 observations are required; fixed regularized defaults are retained."
    else:
        for model_id, factory in factories.items():
            candidates = tuning_grids.get(model_id, [])
            results = []
            for parameters in candidates:
                scores, errors = [], []
                for fold_index, (fold_train, fold_valid) in enumerate(inner_folds):
                    fold_y = np.asarray([float(row["realizedExcessReturn"]) for row in fold_train], dtype=float)
                    if not np.isfinite(fold_y).all():
                        errors.append("Non-finite inner training target.")
                        continue
                    lo, hi = np.quantile(fold_y, [0.01, 0.99])
                    fold_x = frame(fold_train)
                    valid_x = frame(fold_valid)
                    model = factory()
                    try:
                        model.set_params(**parameters)
                        model.fit(fold_x, np.clip(fold_y, lo, hi))
                        forecast = np.asarray(model.predict(valid_x), dtype=float)
                        actual = np.asarray([float(row["realizedExcessReturn"]) for row in fold_valid], dtype=float)
                        if not np.isfinite(forecast).all():
                            raise ValueError("Non-finite inner forecast.")
                        scores.append({
                            "mae": float(mean_absolute_error(actual, forecast)),
                            "rmse": float(np.sqrt(mean_squared_error(actual, forecast))),
                        })
                    except Exception as exc:
                        errors.append("fold " + str(fold_index + 1) + ": " + type(exc).__name__ + ": " + str(exc)[:200])
                mean_mae = float(np.mean([score["mae"] for score in scores])) if scores else None
                std_mae = float(np.std([score["mae"] for score in scores], ddof=1)) if len(scores) > 1 else 0.0
                mean_rmse = float(np.mean([score["rmse"] for score in scores])) if scores else None
                robust_score = mean_mae + 0.15 * std_mae + 0.02 * mean_rmse if mean_mae is not None else None
                results.append({
                    "parameters": parameters,
                    "foldScores": [{key: round(value, 8) for key, value in score.items()} for score in scores],
                    "meanMae": mean_mae, "stdMae": std_mae, "meanRmse": mean_rmse,
                    "robustScore": robust_score,
                    "successfulFolds": len(scores), "errors": errors,
                })
            viable = [item for item in results if item["robustScore"] is not None and item["successfulFolds"] == len(inner_folds)]
            if viable:
                best = min(viable, key=lambda item: (item["robustScore"], item["meanMae"]))
                selected_params[model_id] = best["parameters"]
                tuning["models"][model_id] = {
                    "status": "TUNED", "selectedParameters": best["parameters"],
                    "innerMeanMae": round(best["meanMae"], 8),
                    "innerMaeStd": round(best["stdMae"], 8),
                    "innerMeanRmse": round(best["meanRmse"], 8),
                    "selectedRobustScore": round(best["robustScore"], 8),
                    "candidates": results,
                }
            elif candidates:
                tuning["models"][model_id] = {"status": "DEFAULTS_RETAINED", "candidates": results}
            else:
                tuning["models"][model_id] = {"status": "NO_TUNING_GRID"}
        tuning["status"] = "COMPLETED" if selected_params else "NO_MODELS_TUNED"
    predictions, failures, diagnostics = {}, {}, {}
    for model_id, factory in factories.items():
        try:
            model = factory()
            if model_id in selected_params:
                model.set_params(**selected_params[model_id])
            model.fit(x_train, y_fit)
            values = np.asarray(model.predict(x_pred), dtype=float)
            if not np.isfinite(values).all():
                raise ValueError("Regressor emitted non-finite forecasts.")
            predictions[model_id] = values
        except Exception as exc:
            failures[model_id] = {"errorType": type(exc).__name__, "message": str(exc)[:500]}
    if not predictions:
        return {"available": False, "reason": "Every independent return regressor failed.", "models": {}, "failures": failures, "predictions": []}
    matrix = np.vstack(list(predictions.values()))
    ensemble = np.median(matrix, axis=0)
    for model_id, values in predictions.items():
        diagnostics[model_id] = {"predictions": [float(v) for v in values]}
    return {
        "available": True,
        "target": "20-session split-and-distribution-adjusted excess return versus SPY",
        "trainingRows": len(train_rows),
        "trainingTargetWinsorization": {"lower1Pct": float(lower), "upper99Pct": float(upper)},
        "trainingMeanBaselineForecast": float(np.mean(y_fit)),
        "ensembleMethod": "equal-weight median across successful independent regressors",
        "nestedTemporalTuning": tuning,
        "models": diagnostics,
        "failures": failures,
        "predictions": [float(v) for v in ensemble],
    }


def evaluate_return_regressors(train_rows, test_rows, feature_names, categorical_names, seed=20261230, fast_mode=False):
    import numpy as np
    from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
    result = fit_return_regressors(train_rows, test_rows, feature_names, categorical_names, seed, fast_mode)
    if not result.get("available"):
        return result
    actual = np.asarray([float(row["realizedExcessReturn"]) for row in test_rows], dtype=float)
    forecasts = np.asarray(result["predictions"], dtype=float)
    baseline_mae = float(np.mean(np.abs(actual)))
    training_mean_forecast = float(result["trainingMeanBaselineForecast"])
    training_mean_baseline_mae = float(np.mean(np.abs(actual - training_mean_forecast)))
    def metrics_for(predicted):
        mae = float(mean_absolute_error(actual, predicted))
        return {
            "observations": int(len(actual)), "mae": mae,
            "rmse": float(np.sqrt(mean_squared_error(actual, predicted))),
            "r2": float(r2_score(actual, predicted)) if len(actual) > 1 else None,
            "zeroForecastMae": baseline_mae,
            "maeSkillVsZero": float(1 - mae / baseline_mae) if baseline_mae > 1e-12 else None,
            "trainingMeanForecast": training_mean_forecast,
            "trainingMeanBaselineMae": training_mean_baseline_mae,
            "maeSkillVsTrainingMean": float(1 - mae / training_mean_baseline_mae) if training_mean_baseline_mae > 1e-12 else None,
            "directionalAccuracy": float(np.mean(np.sign(predicted) == np.sign(actual))),
        }
    result["holdoutMetrics"] = metrics_for(forecasts)
    per_model = {}
    for model_id, detail in result.get("models", {}).items():
        values = np.asarray(detail.get("predictions", []), dtype=float)
        if len(values) == len(actual) and np.isfinite(values).all():
            per_model[model_id] = metrics_for(values)
    result["holdoutMetricsByModel"] = per_model
    result["validationWarnings"] = [
        "All holdout metrics are computed on the untouched chronological holdout.",
        "The zero-return forecast is the naive benchmark; positive MAE skill is required before considering a regression family useful.",
        "Directional accuracy is descriptive and does not account for transaction costs, turnover or portfolio constraints.",
    ]
    return result
