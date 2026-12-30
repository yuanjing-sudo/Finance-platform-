from __future__ import annotations

import hmac
import os
import time
import uuid
from datetime import date, datetime, timezone
from typing import Literal

import numpy as np
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field, model_validator
from sklearn.base import clone
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score, brier_score_loss, log_loss, mean_absolute_error,
    mean_squared_error, r2_score, roc_auc_score,
)
from sklearn.model_selection import TimeSeriesSplit
from sklearn.neural_network import MLPClassifier, MLPRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.dummy import DummyClassifier, DummyRegressor

OPTIONAL_IMPORT_ERRORS = {}
try:
    from catboost import CatBoostClassifier, CatBoostRegressor
except Exception as exc:
    CatBoostClassifier = CatBoostRegressor = None
    OPTIONAL_IMPORT_ERRORS["catboost"] = str(exc)
try:
    from lightgbm import LGBMClassifier, LGBMRegressor
except Exception as exc:
    LGBMClassifier = LGBMRegressor = None
    OPTIONAL_IMPORT_ERRORS["lightgbm"] = str(exc)
try:
    from xgboost import XGBClassifier, XGBRegressor
except Exception as exc:
    XGBClassifier = XGBRegressor = None
    OPTIONAL_IMPORT_ERRORS["xgboost"] = str(exc)
try:
    from interpret.glassbox import ExplainableBoostingClassifier, ExplainableBoostingRegressor
except Exception as exc:
    ExplainableBoostingClassifier = ExplainableBoostingRegressor = None
    OPTIONAL_IMPORT_ERRORS["ebm"] = str(exc)

app = FastAPI(title="Meridian Tabular Model Worker", version="1.0.0")
MAX_ROWS = int(os.getenv("ML_MAX_ROWS", "50000"))
MAX_FEATURES = int(os.getenv("ML_MAX_FEATURES", "80"))
FAMILIES = ("catboost", "lightgbm", "xgboost", "random_forest", "linear", "neural", "ebm")


def _parse_observation_time(value: str) -> datetime:
    if len(value) == 10:
        return datetime.combine(date.fromisoformat(value), datetime.min.time(), tzinfo=timezone.utc)
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("timestamps must be YYYY-MM-DD or timezone-aware ISO datetimes")
    return parsed.astimezone(timezone.utc)


class TrainRequest(BaseModel):
    task: Literal["binary_classification", "regression"]
    dataset_id: str = Field(min_length=3, max_length=120)
    feature_names: list[str] = Field(min_length=1, max_length=MAX_FEATURES)
    rows: list[list[float | None]] = Field(min_length=200, max_length=MAX_ROWS)
    target: list[float] = Field(min_length=200, max_length=MAX_ROWS)
    timestamps: list[str] = Field(min_length=200, max_length=MAX_ROWS)
    model_families: list[Literal["catboost", "lightgbm", "xgboost", "random_forest", "linear", "neural", "ebm"]] = Field(default=list(FAMILIES), min_length=2, max_length=7)
    random_seed: int = Field(default=17, ge=0, le=2**31 - 1)
    purge_gap: int = Field(default=5, ge=1, le=30)
    holdout_fraction: float = Field(default=0.2, gt=0.1, lt=0.35)

    @model_validator(mode="after")
    def validate_dimensions(self):
        if len(self.rows) != len(self.target):
            raise ValueError("rows and target must have equal lengths")
        if len(self.timestamps) != len(self.rows):
            raise ValueError("timestamps and feature rows must have equal lengths")
        parsed_times = [_parse_observation_time(value) for value in self.timestamps]
        if any(parsed_times[i] <= parsed_times[i - 1] for i in range(1, len(parsed_times))):
            raise ValueError("timestamps must be strictly increasing; shuffled or duplicate rows are rejected")
        if any(len(row) != len(self.feature_names) for row in self.rows):
            raise ValueError("every feature row must match feature_names length")
        if len(set(self.feature_names)) != len(self.feature_names):
            raise ValueError("feature_names must be unique")
        if not np.isfinite(np.asarray(self.target, dtype=float)).all():
            raise ValueError("target contains non-finite values")
        if self.task == "binary_classification" and set(self.target) != {0, 1}:
            raise ValueError("binary target must contain both classes encoded as 0 and 1")
        return self


def _model_catalog(task: str, seed: int):
    classification = task == "binary_classification"
    models = {}
    if CatBoostClassifier is not None:
        models["catboost"] = CatBoostClassifier(iterations=350, depth=6, learning_rate=0.035, loss_function="Logloss", verbose=False, allow_writing_files=False, random_seed=seed, thread_count=2) if classification else CatBoostRegressor(iterations=350, depth=6, learning_rate=0.035, loss_function="RMSE", verbose=False, allow_writing_files=False, random_seed=seed, thread_count=2)
    if LGBMClassifier is not None:
        models["lightgbm"] = LGBMClassifier(n_estimators=350, learning_rate=0.025, num_leaves=24, max_depth=-1, subsample=0.85, subsample_freq=1, colsample_bytree=0.85, reg_lambda=2.0, verbosity=-1, random_state=seed, n_jobs=2) if classification else LGBMRegressor(n_estimators=350, learning_rate=0.025, num_leaves=24, max_depth=-1, subsample=0.85, colsample_bytree=0.85, reg_lambda=2.0, verbosity=-1, random_state=seed, n_jobs=2)
    if XGBClassifier is not None:
        models["xgboost"] = XGBClassifier(n_estimators=350, max_depth=4, learning_rate=0.025, subsample=0.85, colsample_bytree=0.85, reg_lambda=2.0, eval_metric="logloss", tree_method="hist", random_state=seed, n_jobs=2) if classification else XGBRegressor(n_estimators=350, max_depth=4, learning_rate=0.025, subsample=0.85, colsample_bytree=0.85, reg_lambda=2.0, tree_method="hist", random_state=seed, n_jobs=2)
    models["random_forest"] = RandomForestClassifier(n_estimators=400, max_features="sqrt", min_samples_leaf=4, class_weight="balanced_subsample", random_state=seed, n_jobs=2) if classification else RandomForestRegressor(n_estimators=400, max_features=1.0, min_samples_leaf=4, random_state=seed, n_jobs=2)
    if classification:
        models["linear"] = Pipeline([("impute", SimpleImputer(strategy="median", add_indicator=True)), ("scale", StandardScaler()), ("model", LogisticRegression(C=0.2, max_iter=1500, class_weight="balanced", random_state=seed))])
        models["neural"] = Pipeline([("impute", SimpleImputer(strategy="median", add_indicator=True)), ("scale", StandardScaler()), ("model", MLPClassifier(hidden_layer_sizes=(64, 24), alpha=0.01, early_stopping=True, max_iter=500, random_state=seed))])
        if ExplainableBoostingClassifier is not None:
            models["ebm"] = Pipeline([("impute", SimpleImputer(strategy="median", add_indicator=True)), ("model", ExplainableBoostingClassifier(interactions=5, max_bins=128, learning_rate=0.02, max_rounds=800, random_state=seed, n_jobs=2))])
    else:
        models["linear"] = Pipeline([("impute", SimpleImputer(strategy="median", add_indicator=True)), ("scale", StandardScaler()), ("model", Ridge(alpha=10.0))])
        models["neural"] = Pipeline([("impute", SimpleImputer(strategy="median", add_indicator=True)), ("scale", StandardScaler()), ("model", MLPRegressor(hidden_layer_sizes=(64, 24), alpha=0.01, early_stopping=True, max_iter=500, random_state=seed))])
        if ExplainableBoostingRegressor is not None:
            models["ebm"] = Pipeline([("impute", SimpleImputer(strategy="median", add_indicator=True)), ("model", ExplainableBoostingRegressor(interactions=5, max_bins=128, learning_rate=0.02, max_rounds=800, random_state=seed, n_jobs=2))])
    return {k: v for k, v in models.items() if k in FAMILIES}


def _predict(model, X, task):
    if task == "binary_classification":
        if hasattr(model, "predict_proba"):
            return np.asarray(model.predict_proba(X))[:, 1]
        return np.asarray(model.decision_function(X), dtype=float)
    return np.asarray(model.predict(X), dtype=float)


def _expected_calibration_error(y, probabilities, bins=10):
    y = np.asarray(y, dtype=float)
    probabilities = np.clip(np.asarray(probabilities, dtype=float), 0.0, 1.0)
    edges = np.linspace(0.0, 1.0, bins + 1)
    error = 0.0
    for index in range(bins):
        mask = (probabilities >= edges[index]) & (probabilities < edges[index + 1] if index < bins - 1 else probabilities <= edges[index + 1])
        if mask.any():
            error += float(mask.mean()) * abs(float(y[mask].mean()) - float(probabilities[mask].mean()))
    return error


def _metrics(y, pred, task):
    if task == "binary_classification":
        p = np.clip(pred, 1e-6, 1 - 1e-6)
        return {
            "auc": float(roc_auc_score(y, p)) if len(np.unique(y)) == 2 else None,
            "accuracyAtHalf": float(accuracy_score(y, p >= 0.5)),
            "brier": float(brier_score_loss(y, p)),
            "expectedCalibrationError": float(_expected_calibration_error(y, p)),
            "logLoss": float(log_loss(y, p, labels=[0, 1])),
            "positiveRate": float(np.mean(y)),
        }
    return {
        "rmse": float(np.sqrt(mean_squared_error(y, pred))),
        "mae": float(mean_absolute_error(y, pred)),
        "r2": float(r2_score(y, pred)),
    }


def _feature_importance(model, names):
    fitted = model.named_steps["model"] if isinstance(model, Pipeline) else model
    values = None
    if hasattr(fitted, "feature_importances_"):
        values = np.asarray(fitted.feature_importances_, dtype=float)
    elif hasattr(fitted, "coef_"):
        values = np.mean(np.abs(np.atleast_2d(fitted.coef_)), axis=0)
    elif hasattr(fitted, "term_importances"):
        values = np.asarray(fitted.term_importances(), dtype=float)
        names = list(getattr(fitted, "term_names_", names))
    if values is None:
        return []
    # Imputer indicators can add dimensions; preserve only original feature labels when aligned.
    labels = list(names) if len(values) == len(names) else [f"transformed_feature_{i}" for i in range(len(values))]
    total = float(np.sum(np.abs(values)))
    return [{"feature": labels[i], "importance": float(abs(values[i]) / total) if total else 0.0} for i in np.argsort(np.abs(values))[::-1][:30]]


def _ebm_global_explanation(model):
    fitted = model.named_steps["model"] if isinstance(model, Pipeline) else model
    if not hasattr(fitted, "explain_global"):
        return None
    explanation = fitted.explain_global()
    importance = np.asarray(fitted.term_importances(), dtype=float)
    terms = []
    for index in np.argsort(importance)[::-1][:10]:
        item = explanation.data(int(index))
        if not item:
            continue
        terms.append({
            "term": item.get("name"),
            "type": item.get("type"),
            "importance": float(importance[index]),
            "names": item.get("names", [])[:80] if isinstance(item.get("names"), list) else [],
            "scores": np.asarray(item.get("scores", []), dtype=float).reshape(-1)[:80].tolist(),
            "lowerBounds": np.asarray(item.get("lower_bounds", []), dtype=float).reshape(-1)[:80].tolist(),
            "upperBounds": np.asarray(item.get("upper_bounds", []), dtype=float).reshape(-1)[:80].tolist(),
        })
    return {"method": "Explainable Boosting additive term functions", "terms": terms, "causal": False}


@app.get("/health")
def health():
    return {"status": "ok", "version": app.version, "availableFamilies": list(_model_catalog("binary_classification", 1)), "optionalImportErrors": OPTIONAL_IMPORT_ERRORS}


@app.post("/v1/train")
def train_ensemble(payload: TrainRequest, x_worker_token: str | None = Header(default=None)):
    expected = os.getenv("ML_WORKER_API_TOKEN", "")
    if not expected:
        raise HTTPException(status_code=503, detail="ML_WORKER_API_TOKEN must be configured before training is enabled")
    if not hmac.compare_digest(expected, x_worker_token or ""):
        raise HTTPException(status_code=401, detail="Invalid model-worker token")
    started = time.monotonic()
    X = np.asarray([[np.nan if v is None else float(v) for v in row] for row in payload.rows], dtype=float)
    y = np.asarray(payload.target, dtype=float)
    if not np.isfinite(X[~np.isnan(X)]).all():
        raise HTTPException(status_code=422, detail="features contain non-finite values")
    if np.isnan(X).all(axis=0).any():
        raise HTTPException(status_code=422, detail="at least one feature is entirely missing")
    holdout_start = int(len(y) * (1 - payload.holdout_fraction))
    X_train, X_test, y_train, y_test = X[:holdout_start], X[holdout_start:], y[:holdout_start], y[holdout_start:]
    if len(y_test) < 30:
        raise HTTPException(status_code=422, detail="holdout must contain at least 30 observations")
    catalog = _model_catalog(payload.task, payload.random_seed)
    requested = [name for name in payload.model_families if name in catalog]
    unavailable = [name for name in payload.model_families if name not in catalog]
    if len(requested) < 2:
        raise HTTPException(status_code=503, detail=f"At least two requested model families must be installed; unavailable: {unavailable}")
    splitter = TimeSeriesSplit(n_splits=4, gap=payload.purge_gap)
    oof = {name: np.full(len(y_train), np.nan) for name in requested}
    fold_count = 0
    failures = {}
    for train_idx, valid_idx in splitter.split(X_train):
        if len(np.unique(y_train[train_idx])) < 2 and payload.task == "binary_classification":
            continue
        fold_count += 1
        for name in requested:
            try:
                model = clone(catalog[name])
                model.fit(X_train[train_idx], y_train[train_idx])
                oof[name][valid_idx] = _predict(model, X_train[valid_idx], payload.task)
            except Exception as exc:
                failures[name] = str(exc)[:300]
    requested = [name for name in requested if np.isfinite(oof[name]).sum() >= 50]
    if len(requested) < 2 or fold_count < 2:
        raise HTTPException(status_code=422, detail="Fewer than two model families produced enough purged OOF predictions")
    valid_mask = np.logical_and.reduce([np.isfinite(oof[name]) for name in requested])
    if valid_mask.sum() < 50:
        raise HTTPException(status_code=422, detail="Insufficient purged out-of-fold predictions for a reliable stack")
    fitted, holdout_predictions, base_results = {}, {}, {}
    for name in requested:
        try:
            model = clone(catalog[name])
            model.fit(X_train, y_train)
            prediction = _predict(model, X_test, payload.task)
            fitted[name] = model
            holdout_predictions[name] = prediction
            base_results[name] = {"metrics": _metrics(y_test, prediction, payload.task), "featureImportance": _feature_importance(model, payload.feature_names), "globalExplanation": _ebm_global_explanation(model)}
        except Exception as exc:
            failures[name] = str(exc)[:300]
    surviving = list(holdout_predictions)
    if len(surviving) < 2:
        raise HTTPException(status_code=500, detail=f"Fewer than two base models trained successfully: {failures}")
    stack_valid_mask = np.logical_and.reduce([np.isfinite(oof[name]) for name in surviving])
    if stack_valid_mask.sum() < 50:
        raise HTTPException(status_code=422, detail="Insufficient common purged OOF predictions among successfully fitted base models")
    stack_meta_X = np.column_stack([oof[name][stack_valid_mask] for name in surviving])
    meta_model = LogisticRegression(C=0.2, max_iter=1500, random_state=payload.random_seed) if payload.task == "binary_classification" else Ridge(alpha=10.0)
    meta_model.fit(stack_meta_X, y_train[stack_valid_mask])
    holdout_meta_X = np.column_stack([holdout_predictions[name] for name in surviving])
    stacked = _predict(meta_model, holdout_meta_X, payload.task)
    # A simple equal-weight blend is retained as a transparent comparator to the learned stack.
    blended = np.mean(holdout_meta_X, axis=1)
    stack_metrics = _metrics(y_test, stacked, payload.task)
    blend_metrics = _metrics(y_test, blended, payload.task)
    meta_coefficients = np.asarray(meta_model.coef_).reshape(-1) if hasattr(meta_model, "coef_") else np.zeros(len(surviving))
    meta_weights = [{"baseModel": name, "metaCoefficient": float(meta_coefficients[i])} for i, name in enumerate(surviving)]
    stack_is_best = (stack_metrics.get("auc") is not None and stack_metrics["auc"] >= max((v["metrics"].get("auc") or 0.0) for v in base_results.values())) if payload.task == "binary_classification" else stack_metrics["rmse"] <= min(v["metrics"]["rmse"] for v in base_results.values())
    return {
        "runId": str(uuid.uuid4()), "workerBuildId": os.getenv("ML_WORKER_BUILD_SHA", "").strip() or "unversioned-ml-worker", "datasetId": payload.dataset_id, "task": payload.task,
        "split": {"chronological": True, "trainRows": int(len(y_train)), "holdoutRows": int(len(y_test)), "holdoutStartIndex": int(holdout_start), "firstTrainTimestamp": payload.timestamps[0], "lastTrainTimestamp": payload.timestamps[holdout_start - 1], "firstHoldoutTimestamp": payload.timestamps[holdout_start], "lastHoldoutTimestamp": payload.timestamps[-1], "purgeGap": payload.purge_gap, "oofRows": int(stack_valid_mask.sum()), "oofFolds": fold_count},
        "baseModels": base_results,
        "stacking": {"metaLearner": "LogisticRegression" if payload.task == "binary_classification" else "Ridge", "metrics": stack_metrics, "metaWeights": meta_weights, "isBestOnHoldout": bool(stack_is_best)},
        "equalWeightBlend": {"metrics": blend_metrics},
        "holdout": {"timestamps": payload.timestamps[holdout_start:], "actual": y_test.tolist(), "stackedPrediction": stacked.tolist(), "basePredictions": {k: v.tolist() for k, v in holdout_predictions.items()}},
        "oof": {"timestamps": [payload.timestamps[i] for i in np.flatnonzero(stack_valid_mask)], "actual": y_train[stack_valid_mask].tolist(), "basePredictions": {k: oof[k][stack_valid_mask].tolist() for k in surviving}},
        "modelFamiliesRequested": payload.model_families, "modelFamiliesTrained": surviving, "unavailableFamilies": unavailable, "trainingFailures": failures, "comparisonNote": "The final chronological holdout is a single evaluation window. Repeated model selection against this same holdout can overfit it; reserve a later untouched period for final confirmation.",
        "governance": {"status": "RESEARCH_ONLY", "promotionAllowed": False, "reason": "This worker returns a time-ordered holdout evaluation. Independent PIT lineage, multiple-testing controls, drift monitoring and paper evidence must pass in the platform governance layer before promotion."},
        "runtimeSeconds": round(time.monotonic() - started, 3),
    }
