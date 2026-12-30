import os
import sys
from pathlib import Path
from datetime import date, timedelta

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

os.environ["ML_WORKER_API_TOKEN"] = "ci-model-worker-smoke-token"
os.environ["ML_WORKER_BUILD_SHA"] = "ci-smoke-build"

from pydantic import ValidationError

from ml_worker.app import TrainRequest, train_ensemble

n = 320
timestamps = [(date(2024, 1, 1) + timedelta(days=i)).isoformat() for i in range(n)]
rows = []
target = []
for i in range(n):
    x1 = ((i % 37) - 18) / 18
    x2 = ((i % 19) - 9) / 9
    x3 = ((i * 7 % 31) - 15) / 15
    x4 = ((i * 11 % 23) - 11) / 11
    x5 = ((i % 13) - 6) / 6
    rows.append([x1, x2, x3, x4, x5])
    target.append(int(x1 + 0.55 * x2 - 0.25 * x3 + 0.15 * x4 > 0))

request = TrainRequest(
    task="binary_classification",
    dataset_id="ci-chronological-smoke",
    feature_names=["f1", "f2", "f3", "f4", "f5"],
    rows=rows,
    target=target,
    timestamps=timestamps,
    model_families=["catboost", "lightgbm", "xgboost", "random_forest", "linear", "neural", "ebm"],
    random_seed=17,
    purge_gap=3,
    holdout_fraction=0.2,
)
result = train_ensemble(request, x_worker_token="ci-model-worker-smoke-token")
expected = {"catboost", "lightgbm", "xgboost", "random_forest", "linear", "neural", "ebm"}
assert set(result["modelFamiliesTrained"]) == expected, result["trainingFailures"]
assert result["split"]["chronological"] is True
assert result["split"]["firstHoldoutTimestamp"] == timestamps[result["split"]["holdoutStartIndex"]]
assert result["holdout"]["timestamps"][0] == result["split"]["firstHoldoutTimestamp"]
assert result["oof"]["timestamps"][-1] < result["split"]["firstHoldoutTimestamp"]
assert result["stacking"]["metaWeights"]
assert "auc" in result["stacking"]["metrics"]
assert 0 <= result["baseModels"]["catboost"]["metrics"]["expectedCalibrationError"] <= 1
assert result["baseModels"]["ebm"]["globalExplanation"]["terms"]
assert result["workerBuildId"] == "ci-smoke-build"

regression_target = [
    1.8 * row[0] - 0.7 * row[1] + 0.4 * row[2] + 0.2 * row[3] + 0.05 * ((index % 7) - 3)
    for index, row in enumerate(rows)
]
regression_request = TrainRequest(
    task="regression",
    dataset_id="ci-regression-smoke",
    feature_names=["f1", "f2", "f3", "f4", "f5"],
    rows=rows,
    target=regression_target,
    timestamps=timestamps,
    model_families=["catboost", "lightgbm", "xgboost", "random_forest", "linear", "neural", "ebm"],
    random_seed=23,
    purge_gap=3,
    holdout_fraction=0.2,
)
regression_result = train_ensemble(regression_request, x_worker_token="ci-model-worker-smoke-token")
assert set(regression_result["modelFamiliesTrained"]) == expected, regression_result["trainingFailures"]
assert "rmse" in regression_result["stacking"]["metrics"]
assert regression_result["baseModels"]["ebm"]["globalExplanation"]["terms"]

try:
    TrainRequest(
        task="binary_classification",
        dataset_id="ci-invalid-order",
        feature_names=["f1", "f2"],
        rows=[[float(i), float(i + 1)] for i in range(200)],
        target=[i % 2 for i in range(200)],
        timestamps=list(reversed(timestamps[:200])),
        model_families=["linear", "random_forest"],
    )
except ValidationError:
    pass
else:
    raise AssertionError("Shuffled observation timestamps must be rejected")

print("Python ML worker smoke test passed for all seven model families across classification and regression, OOF/holdout timestamp lineage, stacking, calibration metrics, EBM explanations and timestamp validation.")
