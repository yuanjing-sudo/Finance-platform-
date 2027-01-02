"""Optional high-capability tabular challenger tier.

The core 16-model suite remains dependency-light and always available. This
module adds AutoGluon-orchestrated RealMLP, TabM, TabICLv2 and a weighted
ensemble, plus an explicitly licensed TabPFN-3.5 research adapter.

All validation is chronological. AutoGluon receives an internal historical
training/tuning split; the outer validation rows are never passed to fit().
"""
from __future__ import annotations

import importlib.metadata
import os
import shutil
import tempfile
from collections import Counter
from datetime import datetime, timezone

CHALLENGER_ROLES = {
    "autogluon_realmlp": {
        "bestFor": "Strong pre-tuned tabular neural-network challenger.",
        "advantage": "A distinct neural inductive bias can complement boosted trees.",
        "watchout": "More compute-intensive; performance can vary by sample size and regime.",
    },
    "autogluon_tabm": {
        "bestFor": "Parameter-efficient ensemble of neural networks for tabular data.",
        "advantage": "Learns a neural ensemble with substantial parameter sharing.",
        "watchout": "GPU/compute requirements and tuning can be material.",
    },
    "autogluon_tabicl_v2": {
        "bestFor": "Open in-context tabular foundation-model challenger.",
        "advantage": "Uses pretrained synthetic-data priors and scales beyond classic small-table limits.",
        "watchout": "Inference cost and hardware requirements need explicit budgeting.",
    },
    "autogluon_weighted_ensemble": {
        "bestFor": "Validation-weighted combination of heterogeneous AutoGluon specialists.",
        "advantage": "Learns a blend across GBDT, neural and foundation-model families.",
        "watchout": "Weights are fitted on an internal historical tuning window and can overfit it.",
    },
    "tabpfn_35": {
        "bestFor": "Tabular foundation-model challenger for supported research datasets.",
        "advantage": "Pretrained prior-fitted network can be highly competitive on tabular tasks.",
        "watchout": "Model weights carry a non-commercial license; commercial use requires separate rights.",
    },
}


def enabled() -> bool:
    return os.getenv("TABULAR_CHALLENGER_ENABLE", "").strip() == "1"


def _utc_day(row, field="asOf"):
    value = row.get(field)
    if not isinstance(value, str):
        raise ValueError("Challenger " + field + " timestamps must be timezone-aware ISO strings.")
    value = value.replace("Z", "+00:00")
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError("Challenger timestamps must include timezone offsets.")
    return parsed.astimezone(timezone.utc).date()


def split_historical_tuning(rows, minimum_rows=20):
    """Split by as-of date and purge fit labels not yet available at tuning start."""
    if not isinstance(rows, list) or len(rows) > 100_000:
        raise ValueError("AutoGluon inner split requires a list of at most 100,000 rows.")
    asof_days = sorted({_utc_day(row) for row in rows})
    if len(asof_days) < 6:
        raise ValueError("At least six distinct dates are required for the AutoGluon inner split.")
    for row in rows:
        asof_day = _utc_day(row)
        label_day = _utc_day(row, "labelAvailableAt")
        if label_day <= asof_day:
            raise ValueError("Every challenger labelAvailableAt must be later than its feature asOf date.")
        if row.get("target") not in (0, 1):
            raise ValueError("Challenger targets must be binary labels.")
    boundary = max(1, min(len(asof_days) - 1, int(len(asof_days) * 0.8)))
    tuning_start = asof_days[boundary]
    # A row whose feature snapshot predates tuning but whose forward label
    # arrives on/after tuning start is purged from the fit partition.
    fit_rows = [
        row for row in rows
        if _utc_day(row) < tuning_start and _utc_day(row, "labelAvailableAt") < tuning_start
    ]
    tuning_rows = [row for row in rows if _utc_day(row) >= tuning_start]
    if len(fit_rows) < minimum_rows or len(tuning_rows) < minimum_rows:
        raise ValueError("The purged chronological AutoGluon fit/tuning partitions are too small.")
    if len({row["target"] for row in fit_rows}) < 2 or len({row["target"] for row in tuning_rows}) < 2:
        raise ValueError("Both classes must appear in the AutoGluon fit and tuning partitions.")
    if max(_utc_day(row) for row in fit_rows) >= min(_utc_day(row) for row in tuning_rows):
        raise RuntimeError("AutoGluon fit and tuning feature dates overlap.")
    if max(_utc_day(row, "labelAvailableAt") for row in fit_rows) >= min(_utc_day(row) for row in tuning_rows):
        raise RuntimeError("AutoGluon fit labels overlap the tuning feature period.")
    return fit_rows, tuning_rows, tuning_start.isoformat()


def _frame(rows, feature_names, categorical_names, include_target=False):
    import numpy as np
    import pandas as pd

    values = []
    for row in rows:
        item = {}
        for name in feature_names:
            value = row["features"].get(name)
            item[name] = ("__MISSING__" if value is None else str(value)) if name in categorical_names else (np.nan if value is None else float(value))
        if include_target:
            item["__target__"] = int(row["target"])
        values.append(item)
    return pd.DataFrame(values, columns=list(feature_names) + (["__target__"] if include_target else []))


def _positive_probability(predictor, model_name, frame):
    import numpy as np
    result = predictor.predict_proba(frame, model=model_name)
    if hasattr(result, "columns"):
        for column in result.columns:
            if column == 1 or str(column) == "1":
                values = result[column].to_numpy(dtype=float)
                break
        else:
            values = result.iloc[:, -1].to_numpy(dtype=float)
    else:
        values = np.asarray(result, dtype=float)[:, 1]
    if not np.isfinite(values).all() or (values < 0).any() or (values > 1).any():
        raise ValueError("AutoGluon returned invalid probabilities for " + model_name)
    return [float(value) for value in values]


def _autogluon_predict(train_rows, predict_rows, feature_names, categorical_names, selected_models):
    from autogluon.tabular import TabularPredictor

    fit_rows, tuning_rows, tuning_start = split_historical_tuning(train_rows)
    train_frame = _frame(fit_rows, feature_names, categorical_names, include_target=True)
    tuning_frame = _frame(tuning_rows, feature_names, categorical_names, include_target=True)
    predict_frame = _frame(predict_rows, feature_names, categorical_names, include_target=False)
    time_limit = int(os.getenv("TABULAR_CHALLENGER_TIME_LIMIT_SECONDS", "45"))
    time_limit = max(15, min(time_limit, 600))
    cpus = max(1, min(int(os.getenv("TABULAR_CHALLENGER_CPUS", "2")), 16))
    gpus = max(0, min(int(os.getenv("TABULAR_CHALLENGER_GPUS", "0")), 8))
    path = tempfile.mkdtemp(prefix="finance-tabular-challenger-")
    outputs = {}
    diagnostics = {
        "status": "started",
        "fitRows": len(fit_rows),
        "tuningRows": len(tuning_rows),
        "purgedRows": len(train_rows) - len(fit_rows) - len(tuning_rows),
        "purgeRule": "fit labels must be available strictly before the first tuning feature date",
        "tuningStart": tuning_start,
        "fitTuningDateOverlap": False,
        "timeLimitSeconds": time_limit,
        "numCpus": cpus,
        "numGpus": gpus,
        "weightedEnsembleEnabled": False,
        "fitTuningLabelOverlap": False,
        "baggingDisabledForChronologicalControl": True,
    }
    try:
        predictor = TabularPredictor(
            label="__target__",
            problem_type="binary",
            eval_metric="log_loss",
            path=path,
            verbosity=0,
        )
        # AutoGluon is used as the portfolio orchestrator. The individual
        # GBDT trio is already independently evaluated by the core suite.
        family_map = {
            "autogluon_realmlp": "REALMLP",
            "autogluon_tabm": "TABM",
            "autogluon_tabicl_v2": "TABICL",
        }
        requested = set(selected_models)
        diagnostics["weightedEnsembleEnabled"] = "autogluon_weighted_ensemble" in requested
        if "autogluon_weighted_ensemble" in requested:
            requested.update(("autogluon_realmlp", "autogluon_tabm", "autogluon_tabicl_v2"))
        hyperparameters = {family_map[name]: {} for name in family_map if name in requested}
        if "autogluon_weighted_ensemble" in requested:
            hyperparameters.update({"GBM": {}, "CAT": {}, "XGB": {}})
        if not hyperparameters:
            return {}, {"status": "no_autogluon_family_selected"}
        predictor.fit(
            train_data=train_frame,
            tuning_data=tuning_frame,
            time_limit=time_limit,
            hyperparameters=hyperparameters,
            num_bag_folds=0,
            num_stack_levels=0,
            fit_weighted_ensemble=("autogluon_weighted_ensemble" in requested),
            fit_full_last_level_weighted_ensemble=False,
            dynamic_stacking=False,
            num_cpus=cpus,
            num_gpus=gpus,
            verbosity=0,
        )
        board = predictor.leaderboard(silent=True)
        names = [str(value) for value in board["model"].tolist()] if "model" in board else []
        family_patterns = {
            "autogluon_realmlp": ("REALMLP",),
            "autogluon_tabm": ("TABM",),
            "autogluon_tabicl_v2": ("TABICL",),
        }
        for output_id, patterns in family_patterns.items():
            if output_id not in requested:
                continue
            matches = [name for name in names if any(pattern in name.upper() for pattern in patterns)]
            if matches:
                outputs[output_id] = _positive_probability(predictor, matches[0], predict_frame)
                diagnostics[output_id] = {"status": "available", "selectedModel": matches[0]}
            else:
                diagnostics[output_id] = {"status": "not_trained_or_not_installed"}
        ensembles = [name for name in names if "WEIGHTEDENSEMBLE" in name.upper()]
        if "autogluon_weighted_ensemble" in requested and ensembles:
            outputs["autogluon_weighted_ensemble"] = _positive_probability(predictor, ensembles[0], predict_frame)
            diagnostics["autogluon_weighted_ensemble"] = {"status": "available", "selectedModel": ensembles[0]}
        else:
            diagnostics["autogluon_weighted_ensemble"] = {"status": "not_created"}
        diagnostics["status"] = "completed" if outputs else "no_challenger_models_trained"
        diagnostics["leaderboardModels"] = names
        return outputs, diagnostics
    finally:
        # Model artifacts are temporary until the platform's signed artifact
        # store and retention policy are deployed.
        shutil.rmtree(path, ignore_errors=True)


def _tabpfn35_predict(train_rows, predict_rows, feature_names, categorical_names):
    import numpy as np
    import pandas as pd
    from tabpfn import TabPFNClassifier

    max_rows = max(100, min(int(os.getenv("TABPFN_35_MAX_ROWS", "5000")), 100000))
    if len(train_rows) > max_rows:
        raise ValueError(f"Training rows ({len(train_rows)}) exceed the configured TabPFN-3.5 research cap ({max_rows}).")
    X_train = _frame(train_rows, feature_names, categorical_names)
    X_predict = _frame(predict_rows, feature_names, categorical_names)
    y_train = np.asarray([row["target"] for row in train_rows], dtype=int)
    estimator = TabPFNClassifier()
    estimator.fit(X_train, y_train)
    probabilities = np.asarray(estimator.predict_proba(X_predict), dtype=float)[:, 1]
    if not np.isfinite(probabilities).all() or (probabilities < 0).any() or (probabilities > 1).any():
        raise ValueError("TabPFN-3.5 returned invalid probabilities.")
    return [float(value) for value in probabilities]


def _fit_predict(train_rows, predict_rows, feature_names, categorical_names, selected_models):
    outputs = {}
    diagnostics = {"autogluon": {"status": "not_requested"}, "tabpfn35": {"status": "not_requested"}}
    versions = {}
    autogluon_ids = {"autogluon_realmlp", "autogluon_tabm", "autogluon_tabicl_v2", "autogluon_weighted_ensemble"}
    if set(selected_models) & autogluon_ids:
        try:
            import autogluon
            versions["autogluon"] = importlib.metadata.version("autogluon.tabular")
            outputs, diagnostics["autogluon"] = _autogluon_predict(
                train_rows, predict_rows, feature_names, categorical_names, selected_models
            )
        except Exception as exc:
            diagnostics["autogluon"] = {"status": "unavailable_or_failed", "reason": str(exc)[:400]}
    else:
        diagnostics["autogluon"] = {"status": "not_selected"}
    if "tabpfn_35" not in selected_models:
        diagnostics["tabpfn35"] = {"status": "not_selected"}
    elif os.getenv("TABPFN_35_ENABLE", "").strip() != "1":
        diagnostics["tabpfn35"] = {"status": "disabled_by_default"}
    elif os.getenv("TABPFN_35_NONCOMMERCIAL_ACK", "").strip() != "1":
        diagnostics["tabpfn35"] = {
            "status": "blocked_license_acknowledgement_required",
            "reason": "TabPFN-3.5 weights are non-commercial; explicit acknowledgement is required for research-only use.",
        }
    else:
        try:
            versions["tabpfn"] = importlib.metadata.version("tabpfn")
            outputs["tabpfn_35"] = _tabpfn35_predict(train_rows, predict_rows, feature_names, categorical_names)
            diagnostics["tabpfn35"] = {
                "status": "available_research_only",
                "licenseClass": "non-commercial model-weight license",
                "commercialUseAllowed": False,
            }
        except Exception as exc:
            diagnostics["tabpfn35"] = {"status": "unavailable_or_failed", "reason": str(exc)[:400]}
    return outputs, diagnostics, versions


def _logit(values):
    import numpy as np
    clipped = np.clip(np.asarray(values, dtype=float), 1e-6, 1 - 1e-6)
    return np.log(clipped / (1 - clipped)).reshape(-1, 1)


def run_challenger_suite(
    training, prediction, fit_rows, holdout_rows, folds, feature_names, feature_types,
    seed, metrics_fn, bootstrap_fn, fast_mode=False, selected_models=None,
):
    """Train, OOF-calibrate and holdout-evaluate optional challenger families."""
    selected_models = list(selected_models or [])
    if not selected_models:
        return {"enabled": False, "status": "not_selected", "models": [], "modelRoles": {},
                "predictions": [], "evaluation": {}, "availability": {},
                "warnings": ["No neural/foundation/AutoGluon challenger tier was selected."]}
    if not enabled():
        return {
            "enabled": False,
            "status": "disabled",
            "models": [],
            "modelRoles": {},
            "predictions": [],
            "evaluation": {},
            "availability": {
                "autogluon": "Set TABULAR_CHALLENGER_ENABLE=1 after installing requirements-ml-challengers.txt.",
                "tabpfn35": "Disabled by default; non-commercial license acknowledgement is mandatory.",
            },
            "warnings": ["The core 16-specialist suite remains active; optional challengers were not run."],
        }

    categorical = [name for name, kind in feature_types.items() if kind == "categorical"]
    fold_outputs = []
    diagnostics = []
    versions = {}
    for index, fold in enumerate(folds):
        output, detail, runtime = _fit_predict(fold["fit"], fold["valid"], feature_names, categorical, selected_models)
        fold_outputs.append((output, [int(row["target"]) for row in fold["valid"]]))
        diagnostics.append({"fold": index + 1, **detail})
        versions.update(runtime)

    common = set(fold_outputs[0][0]) if fold_outputs else set()
    for output, _ in fold_outputs[1:]:
        common.intersection_update(output)
    common = sorted(common)
    oof_predictions = {name: [] for name in common}
    oof_labels = []
    for output, labels in fold_outputs:
        oof_labels.extend(labels)
        for name in common:
            oof_predictions[name].extend(output[name])

    if len(oof_labels) < 30 or len(set(oof_labels)) < 2:
        common = []
    from sklearn.linear_model import LogisticRegression
    calibrators = {}
    for name in common:
        calibrator = LogisticRegression(C=1.0, solver="lbfgs", max_iter=1000)
        calibrator.fit(_logit(oof_predictions[name]), oof_labels)
        calibrators[name] = calibrator

    holdout_raw, holdout_detail, holdout_versions = _fit_predict(fit_rows, holdout_rows, feature_names, categorical, selected_models)
    versions.update(holdout_versions)
    common = [name for name in common if name in holdout_raw]
    calibrators = {name: calibrators[name] for name in common}
    holdout_labels = [int(row["target"]) for row in holdout_rows]
    holdout_dates = [_utc_day(row).isoformat() for row in holdout_rows]
    evaluation = {}
    for index, name in enumerate(common):
        calibrated = calibrators[name].predict_proba(_logit(holdout_raw[name]))[:, 1].tolist()
        evaluation[name] = {
            "raw": metrics_fn(holdout_labels, holdout_raw[name]),
            "calibrated": metrics_fn(holdout_labels, calibrated),
            "calibratedConfidenceIntervals": bootstrap_fn(
                holdout_labels, calibrated, holdout_dates, seed + 7000 + index,
                iterations=60 if fast_mode else 300,
            ),
            "calibration": {
                "method": "logistic sigmoid fitted only on purged chronological OOF predictions",
                "intercept": round(float(calibrators[name].intercept_[0]), 6),
                "slope": round(float(calibrators[name].coef_[0][0]), 6),
            },
        }

    final_raw, final_detail, final_versions = _fit_predict(training, prediction, feature_names, categorical, selected_models)
    versions.update(final_versions)
    common = [name for name in common if name in final_raw]
    prediction_results = []
    for index, row in enumerate(prediction):
        models = {}
        for name in common:
            calibrated = float(calibrators[name].predict_proba(_logit([final_raw[name][index]]))[0, 1])
            models[name] = {
                "rawProbability": round(float(final_raw[name][index]), 6),
                "calibratedProbability": round(calibrated, 6),
                "role": CHALLENGER_ROLES[name],
                "tier": "challenger",
            }
        prediction_results.append({
            "permanentId": row.get("permanentId"),
            "symbol": row["symbol"].upper(),
            "asOf": row["asOf"],
            "models": models,
        })

    availability = {
        "autogluon": diagnostics[-1].get("autogluon", {}) if diagnostics else {},
        "tabpfn35": diagnostics[-1].get("tabpfn35", {}) if diagnostics else {},
        "foldDiagnostics": diagnostics,
        "holdoutDiagnostics": holdout_detail,
        "finalFitDiagnostics": final_detail,
    }
    return {
        "enabled": True,
        "status": "completed" if common else "no_challenger_passed_availability_and_oof_gates",
        "models": common,
        "modelRoles": {name: CHALLENGER_ROLES[name] for name in common},
        "predictions": prediction_results,
        "evaluation": evaluation,
        "outOfFoldMetrics": {
            name: metrics_fn(oof_labels, oof_predictions[name]) for name in common
        },
        "availability": availability,
        "runtimeVersions": versions,
        "warnings": [
            "Challenger results are included only when a model was available in every purged OOF fold, the chronological holdout and final fit.",
            "AutoGluon uses a date-disjoint inner historical tuning partition; its outer validation and holdout rows are never passed to fit().",
            "The AutoGluon weighted ensemble is a model-level research blend, not a capital allocation.",
            "TabPFN-3.5 weights are non-commercial; do not use this adapter for commercial or production deployment without separately obtaining the necessary rights.",
            "Foundation-model checkpoints may require first-use downloads, GPU memory and significant inference time.",
            "Temporary AutoGluon artifacts are deleted after each run; durable signed artifact storage is not yet implemented.",
            "No model result is a trading recommendation or proof of prospective performance.",
        ],
    }
