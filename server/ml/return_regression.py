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
    tree_pre = ColumnTransformer(tree_parts, remainder="drop", sparse_threshold=0.3)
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
    predictions, failures, diagnostics = {}, {}, {}
    for model_id, factory in factories.items():
        try:
            model = factory()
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
        "ensembleMethod": "equal-weight median across successful independent regressors",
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
    result["holdoutMetrics"] = {
        "observations": int(len(actual)),
        "mae": float(mean_absolute_error(actual, forecasts)),
        "rmse": float(np.sqrt(mean_squared_error(actual, forecasts))),
        "r2": float(r2_score(actual, forecasts)) if len(actual) > 1 else None,
        "zeroForecastMae": baseline_mae,
        "maeSkillVsZero": float(1 - mean_absolute_error(actual, forecasts) / baseline_mae) if baseline_mae > 1e-12 else None,
    }
    return result
